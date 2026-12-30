import type {
  AiFeature, BranchInfo, CopilotCommandPlan, CopilotCommandStep, DiffSource, GitCherryEntry, GitCommand,
  OperationState, ProviderConfig, RepoSnapshot, TabSelection, TabState,
} from '../shared/types';
import { useApp } from './store';
import { errText, shortSha } from './store';
import { t } from './i18n';
import { PROVIDER_META } from '../shared/defaults';
import { prScopeFromRemotes, prScopeFromRemoteUrl, providerMatchesLink, selectHostingProvider, type PrScope } from '../shared/prScope';
import { repoWebLinkFromRemotes } from '../shared/repoUrl';
import { suggestReleaseTag } from '../shared/release';

function selectedCommitSha(): string | undefined {
  const s = useApp.getState();
  const selection = s.selections[s.activeTabId];
  return selection?.kind === 'commit' ? selection.sha : undefined;
}

function parseCommitRefs(raw: string): string[] {
  return raw.split(/[\s,]+/).map((value) => value.trim()).filter(Boolean);
}

export function activeRepo(): { repoPath: string; snap: RepoSnapshot; tab: TabState } | null {
  const s = useApp.getState();
  const tab = s.tabs.find((t) => t.id === s.activeTabId);
  if (!tab || tab.kind !== 'repo' || !tab.repoPath) return null;
  const snap = s.repoStates[tab.repoPath];
  if (!snap) return null;
  return { repoPath: tab.repoPath, snap, tab };
}

export function requireRepo(): { repoPath: string; snap: RepoSnapshot; tab: TabState } | null {
  const a = activeRepo();
  if (!a) useApp.getState().toast('info', 'Open a repository first', 'This action needs an active repository tab.');
  return a;
}

function remoteForUpstream(snap: RepoSnapshot, upstream?: string): string | undefined {
  if (!upstream) return undefined;
  return [...snap.remotes].map((r) => r.name).sort((a, b) => b.length - a.length).find((name) => upstream === name || upstream.startsWith(`${name}/`));
}

export async function refreshActiveRepo(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  await useApp.getState().refreshRepo(a.repoPath);
  await useApp.getState().fetchGraph(a.repoPath);
}

export async function fetchActiveRepo(remote?: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  s.setProgress({ taskId: `fetch-${a.repoPath}`, label: remote ? `Fetching ${remote}…` : 'Fetching all remotes…' });
  try {
    const res = await s.git(a.repoPath, 'fetch', { remote, all: !remote, prune: s.prefs.autoPrune }, { silent: true });
    const out = res.summary.trim();
    s.notify('success', t('Fetch complete'), out && !/already up to date/i.test(out) ? out.split('\n').slice(-4).join('\n') : undefined);
  } catch (err) {
    const e = err as { message?: string; stderr?: string };
    s.notify('error', t('Fetch failed'), `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.split('\n').slice(0, 4).join('\n')}` : ''}`);
  } finally {
    s.setProgress({ taskId: `fetch-${a.repoPath}`, label: '', done: true });
  }
}

export async function pullActiveRepo(mode: 'ff' | 'ff-only' | 'rebase' | 'merge' = 'ff', remote?: string, branch?: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  s.setProgress({ taskId: `pull-${a.repoPath}`, label: `Pulling (${mode})…` });
  try {
    const snap = await s.git(a.repoPath, 'pull', { mode, remote, branch });
    if (snap.operation.kind) {
      s.notify('warning', t('Pull paused'), `${snap.operation.kind} has ${snap.operation.conflicts.length} conflicted file(s). Resolve them in the conflict editor, then continue or abort.`);
    } else {
      s.notify('success', t('Pull complete'), t('Your branch is up to date with its upstream.'));
    }
  } catch {
    /* toast already shown by git helper */
  } finally {
    s.setProgress({ taskId: `pull-${a.repoPath}`, label: '', done: true });
  }
}

/** Pull a specific repository by path (used by the Start page action center) without requiring an open tab. */
export async function pullRepoPath(repoPath: string, mode: 'ff' | 'ff-only' | 'rebase' | 'merge' = 'ff'): Promise<PushOutcome> {
  const s = useApp.getState();
  const taskId = `pull-${repoPath}`;
  s.setProgress({ taskId, label: t('Pulling…') });
  try {
    const snap = await s.git(repoPath, 'pull', { mode }, { silent: true });
    if (snap.operation.kind) {
      s.notify('warning', t('Pull paused'), `${snap.operation.kind} has ${snap.operation.conflicts.length} conflicted file(s). Open the repository to resolve them, then continue or abort.`);
      return { ok: false, error: `${snap.operation.kind} has conflicts` };
    }
    s.notify('success', t('Pull complete'), t('Your branch is up to date with its upstream.'));
    return { ok: true };
  } catch (err) {
    const e = errText(err);
    const error = e.detail ? `${e.message}\n${e.detail}` : e.message;
    s.notify('error', t('Pull failed'), error);
    return { ok: false, error };
  } finally {
    s.setProgress({ taskId, label: '', done: true });
  }
}

export interface PushOutcome {
  ok: boolean;
  remote?: string;
  branch?: string;
  error?: string;
}

export async function pushActiveRepo(opts: { force?: 'lease' | 'force'; tags?: boolean; remote?: string; repoPath?: string; silent?: boolean } = {}): Promise<PushOutcome> {
  let a: { repoPath: string; snap: RepoSnapshot } | null = null;
  if (opts.repoPath) {
    // Explicit repo actions (home dashboard, toast retry) always read fresh state so branch,
    // upstream and remote choices are correct even if the repository is not open in a tab or
    // changed on disk since its tab was closed.
    try {
      const snap = await window.atlas.git.invoke(opts.repoPath, 'getState', undefined);
      a = { repoPath: snap.path || opts.repoPath, snap };
    } catch (err) {
      const e = errText(err);
      if (!opts.silent) useApp.getState().toast('error', t('Push failed'), e.message + (e.detail ? `\n${e.detail}` : ''));
      return { ok: false, error: e.message };
    }
  } else {
    a = requireRepo();
  }
  if (!a) {
    if (!opts.silent) useApp.getState().toast('error', t('Push failed'), 'Repository is not open.');
    return { ok: false, error: 'Repository is not open.' };
  }
  const s = useApp.getState();
  const snap = a.snap;
  if (snap.head.type !== 'branch' || !snap.head.branch) {
    const error = 'Cannot push detached HEAD. Check out a local branch before pushing.';
    if (!opts.silent) s.toast('warning', 'Cannot push detached HEAD', 'Check out a local branch before pushing.');
    return { ok: false, error };
  }
  const branch = snap.head.branch;
  let remote = opts.remote ?? remoteForUpstream(snap, snap.head.upstream);
  // If the local branch tracks a differently named remote branch (e.g. local "fix" tracks
  // origin/bugfix), push to that configured upstream branch rather than creating origin/fix.
  const upstream = snap.head.upstream;
  const remoteBranch = remote && upstream && upstream.startsWith(`${remote}/`) ? upstream.slice(remote.length + 1) : undefined;
  let setUpstream = false;
  if (!remote) {
    const preferred = snap.remotes.find((r) => r.name === 'origin') ?? snap.remotes[0];
    if (!preferred) {
      const error = 'No remote configured. Add a remote before pushing.';
      if (!opts.silent) {
        const go = await s.confirmDialog({
          title: 'No remote configured', message: 'This repository has no remotes. Add a remote before pushing.', confirmLabel: 'Add Remote…',
          onConfirm: () => { void addRemoteAction(); },
        });
        void go;
      }
      return { ok: false, error };
    }
    remote = preferred.name;
    setUpstream = true;
  }
  if (opts.force === 'force') {
    if (opts.silent) return { ok: false, error: 'Force push requires confirmation.' };
    const ok = await s.confirmDialog({
      title: `Force push ${branch} to ${remote}?`, danger: true, confirmLabel: 'Force push',
      message: 'Force push overwrites the remote branch with your local history. Commits that exist only on the remote may be permanently lost for collaborators.',
      details: [`git push --force ${remote} ${branch}`, 'Prefer "Force push with lease" unless you are certain no one else pushed.'],
      onConfirm: async () => { await s.git(a.repoPath, 'push', { remote, branch, remoteBranch, force: 'force' }); s.toast('success', `Force pushed ${branch}`, `to ${remote}`); },
    });
    void ok;
    return { ok: false, error: 'Force push requires confirmation.' };
  }
  try {
    await s.git(a.repoPath, 'push', { remote, branch, remoteBranch, setUpstream, force: opts.force, tags: opts.tags }, opts.silent ? { silent: true } : undefined);
    if (!opts.silent) s.notify('success', t('Push complete'), `${branch} → ${remote}/${remoteBranch ?? branch}`);
    return { ok: true, remote, branch };
  } catch (err) {
    const e = errText(err);
    const error = e.detail ? `${e.message}\n${e.detail}` : e.message;
    return { ok: false, remote, branch, error };
  }
}

/** Execute an action attached to an in-app toast (e.g. "Push now" after a local-only commit). */
export async function runToastAction(actionId: string): Promise<void> {
  if (!actionId) return;
  if (actionId.startsWith('push:')) {
    const repoPath = actionId.slice('push:'.length);
    const s = useApp.getState();
    const taskId = `push-${repoPath}`;
    s.setProgress({ taskId, label: t('Pushing…') });
    try {
      await pushActiveRepo({ repoPath });
    } finally {
      s.setProgress({ taskId, label: '', done: true });
    }
  }
}

export async function undoActive(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const label = s.undoStates[a.repoPath]?.undoLabel ?? 'operation';
  try {
    await s.git(a.repoPath, 'undo', undefined, { silent: true });
    s.toast('success', `Undid: ${label}`, 'Uncommitted changes are protected by an automatic safety stash when needed.');
  } catch (err) {
    s.toast('error', 'Undo failed', (err as { message?: string }).message ?? String(err));
  }
}

export async function redoActive(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const label = s.undoStates[a.repoPath]?.redoLabel ?? 'operation';
  try {
    await s.git(a.repoPath, 'redo', undefined, { silent: true });
    s.toast('success', `Redid: ${label}`);
  } catch (err) {
    s.toast('error', 'Redo failed', (err as { message?: string }).message ?? String(err));
  }
}

// ---------- Branches ----------

type DirtyStrategy = 'bring' | 'leave' | 'discard';
interface BranchWipEntry { marker: string; sha: string; at: number }

function branchWipKey(repoPath: string): string {
  return `atlasgit.branchWip.${repoPath.replace(/\\/g, '/').toLowerCase()}`;
}

function readBranchWip(repoPath: string): Record<string, BranchWipEntry> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(branchWipKey(repoPath));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? parsed as Record<string, BranchWipEntry> : {};
  } catch { return {}; }
}

function writeBranchWip(repoPath: string, map: Record<string, BranchWipEntry>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(branchWipKey(repoPath), JSON.stringify(map));
  } catch { /* storage may be unavailable; stash still exists in Git */ }
}

function saveBranchWip(repoPath: string, branch: string, entry: BranchWipEntry): void {
  const map = readBranchWip(repoPath);
  map[branch] = entry;
  writeBranchWip(repoPath, map);
}

function clearBranchWip(repoPath: string, branch: string): void {
  const map = readBranchWip(repoPath);
  if (!(branch in map)) return;
  delete map[branch];
  writeBranchWip(repoPath, map);
}

async function stashForBranch(repoPath: string, marker: string): Promise<{ sha: string; index: number }> {
  const s = useApp.getState();
  const snap = await s.git(repoPath, 'stashPush', { message: marker, includeUntracked: true }, { silent: true });
  const stash = snap.stashes.find((st) => (st.message || '').includes(marker)) ?? snap.stashes[0];
  if (!stash) throw new Error('Could not save your uncommitted changes to a stash.');
  return { sha: stash.sha, index: stash.index };
}

async function restoreStashByIndex(repoPath: string, index: number): Promise<void> {
  const s = useApp.getState();
  try {
    await s.git(repoPath, 'stashApply', { index, pop: true }, { silent: true });
  } catch { /* best-effort recovery; stash remains in the list */ }
}

async function restoreLeftChanges(repoPath: string, branch: string, snapshot: RepoSnapshot): Promise<RepoSnapshot | null> {
  const s = useApp.getState();
  const map = readBranchWip(repoPath);
  const entry = map[branch];
  if (!entry) return null;
  const idx = snapshot.stashes.findIndex((st) => st.sha === entry.sha || (st.message || '').includes(entry.marker));
  if (idx < 0) { clearBranchWip(repoPath, branch); return null; }
  try {
    const after = await s.git(repoPath, 'stashApply', { index: idx, pop: true }, { silent: true });
    clearBranchWip(repoPath, branch);
    if (after.files.some((f) => f.conflicted)) {
      s.toast('warning', `Restored changes left on ${branch} with conflicts`, 'Resolve the conflicted files in the Merge Tool. The stash was kept until it applies cleanly.');
    } else {
      s.toast('success', `Restored changes left on ${branch}`, 'Your uncommitted changes are back on this branch.');
    }
    return after;
  } catch (err) {
    const e = errText(err);
    s.showError({
      title: `Could not restore changes left on ${branch}`,
      summary: e.message,
      hint: 'Your changes are still saved in the stash list. Apply or pop that stash manually from the left panel after resolving any overlap.',
      details: e.detail,
    });
    return null;
  }
}

const DIRTY_CHECKOUT_ERROR = /would be overwritten|local changes|uncommitted|untracked working tree|overwrite|please commit|please stash|Your local changes/i;

async function askDirtyStrategy(repoPath: string, count: number, currentBranch: string, targetLabel: string, action: 'switch' | 'create'): Promise<DirtyStrategy | null> {
  const s = useApp.getState();
  void repoPath;
  const changes = `${count} uncommitted change${count === 1 ? '' : 's'}`;
  const verb = action === 'create' ? `create and switch to ${targetLabel}` : `switch to ${targetLabel}`;
  const result = await s.choiceDialog({
    title: `You have ${changes}`,
    message: `You are about to ${verb} from ${currentBranch}. Choose what should happen to your edits — AtlasGit handles the stash, switch and restore automatically.`,
    size: 'md',
    options: [
      {
        key: 'bring', icon: 'bring', tone: 'primary', recommended: true,
        label: `Bring changes to ${targetLabel}`,
        description: 'Carry your edits onto the new branch automatically. If Git cannot apply them directly, they are stashed and re-applied for you.',
      },
      {
        key: 'leave', icon: 'leave',
        label: `Leave changes on ${currentBranch}`,
        description: `Keep ${currentBranch} clean by saving your edits in a linked stash. They are restored automatically the next time you switch back.`,
      },
      {
        key: 'discard', icon: 'discard', tone: 'danger',
        label: 'Discard all changes',
        description: `Permanently throw away all ${changes}, including untracked files. This cannot be undone.`,
      },
    ],
    cancelLabel: 'Cancel',
  });
  return (result as DirtyStrategy | null) ?? null;
}

async function performCheckout(repoPath: string, target: string, createFromRemote: boolean, strategy: DirtyStrategy | null, currentBranch: string, fileCount: number): Promise<{ snap: RepoSnapshot; leftOn?: string }> {
  const s = useApp.getState();
  const doSwitch = async (): Promise<RepoSnapshot> => s.git(repoPath, 'checkout', { target, createFromRemote, force: false }, { silent: true });
  if (strategy === 'discard') {
    try {
      // Try switching first so an invalid/missing target never destroys the user's changes.
      await doSwitch();
      return { snap: await s.git(repoPath, 'discardAll', undefined, { silent: true }) };
    } catch (err) {
      const e = errText(err);
      if (!DIRTY_CHECKOUT_ERROR.test(`${e.message}\n${e.detail ?? ''}`)) throw err;
      await s.git(repoPath, 'discardAll', undefined, { silent: true });
      return { snap: await doSwitch() };
    }
  }
  if (strategy === 'leave') {
    const marker = `atlasgit-left:${currentBranch}:${Date.now()}`;
    const stash = await stashForBranch(repoPath, marker);
    saveBranchWip(repoPath, currentBranch, { marker, sha: stash.sha, at: Date.now() });
    try {
      const snap = await doSwitch();
      return { snap, leftOn: currentBranch };
    } catch (err) {
      await restoreStashByIndex(repoPath, stash.index);
      clearBranchWip(repoPath, currentBranch);
      throw err;
    }
  }
  if (strategy === 'bring') {
    try {
      const snap = await doSwitch();
      return { snap };
    } catch (err) {
      const e = errText(err);
      if (!DIRTY_CHECKOUT_ERROR.test(`${e.message}\n${e.detail ?? ''}`)) throw err;
      const marker = `atlasgit-bring:${target}:${Date.now()}`;
      const stash = await stashForBranch(repoPath, marker);
      let snap: RepoSnapshot;
      try {
        snap = await doSwitch();
      } catch (switchErr) {
        await restoreStashByIndex(repoPath, stash.index);
        throw switchErr;
      }
      const idx = snap.stashes.findIndex((st) => st.sha === stash.sha || (st.message || '').includes(marker));
      if (idx >= 0) {
        try {
          const after = await s.git(repoPath, 'stashApply', { index: idx, pop: true }, { silent: true });
          if (after.files.some((f) => f.conflicted)) {
            s.toast('warning', 'Switched branch — some changes need a decision', 'Your changes were re-applied on the new branch with conflicts. Resolve them in the Merge Tool.');
          }
          return { snap: after };
        } catch (popErr) {
          const e2 = errText(popErr);
          s.showError({
            title: `Switched to ${target}, but your changes could not be re-applied`,
            summary: e2.message,
            hint: 'Nothing is lost: your edits are saved in the stash list. Apply that stash manually after resolving any overlapping files.',
            details: e2.detail,
          });
        }
      }
      return { snap };
    }
  }
  void fileCount;
  return { snap: await doSwitch() };
}

async function performCreateBranch(repoPath: string, name: string, startPoint: string | undefined, checkout: boolean, strategy: DirtyStrategy | null, currentBranch: string): Promise<{ snap?: RepoSnapshot; leftOn?: string }> {
  const s = useApp.getState();
  const doCreate = async (): Promise<RepoSnapshot> => s.git(repoPath, 'createBranch', { name, startPoint, checkout }, { silent: true });
  if (!checkout) return { snap: await doCreate() };
  if (strategy === 'discard') {
    try {
      // Validate/create the branch first; discard only once the branch operation can succeed.
      await doCreate();
      return { snap: await s.git(repoPath, 'discardAll', undefined, { silent: true }) };
    } catch (err) {
      const e = errText(err);
      if (!DIRTY_CHECKOUT_ERROR.test(`${e.message}\n${e.detail ?? ''}`)) throw err;
      await s.git(repoPath, 'discardAll', undefined, { silent: true });
      return { snap: await doCreate() };
    }
  }
  if (strategy === 'leave') {
    const marker = `atlasgit-left:${currentBranch}:${Date.now()}`;
    const stash = await stashForBranch(repoPath, marker);
    saveBranchWip(repoPath, currentBranch, { marker, sha: stash.sha, at: Date.now() });
    try {
      const snap = await doCreate();
      return { snap, leftOn: currentBranch };
    } catch (err) {
      await restoreStashByIndex(repoPath, stash.index);
      clearBranchWip(repoPath, currentBranch);
      throw err;
    }
  }
  if (strategy === 'bring') {
    try {
      return { snap: await doCreate() };
    } catch (err) {
      const e = errText(err);
      if (!DIRTY_CHECKOUT_ERROR.test(`${e.message}\n${e.detail ?? ''}`)) throw err;
      const marker = `atlasgit-bring:${name}:${Date.now()}`;
      const stash = await stashForBranch(repoPath, marker);
      let snap: RepoSnapshot;
      try {
        snap = await doCreate();
      } catch (createErr) {
        await restoreStashByIndex(repoPath, stash.index);
        throw createErr;
      }
      const idx = snap.stashes.findIndex((st) => st.sha === stash.sha || (st.message || '').includes(marker));
      if (idx >= 0) {
        try {
          const after = await s.git(repoPath, 'stashApply', { index: idx, pop: true }, { silent: true });
          if (after.files.some((f) => f.conflicted)) {
            s.toast('warning', 'Branch created — some changes need a decision', 'Your changes were re-applied on the new branch with conflicts. Resolve them in the Merge Tool.');
          }
          return { snap: after };
        } catch (popErr) {
          const e2 = errText(popErr);
          s.showError({
            title: `Created ${name}, but your changes could not be re-applied`,
            summary: e2.message,
            hint: 'Nothing is lost: your edits are saved in the stash list. Apply that stash manually if you still need those edits.',
            details: e2.detail,
          });
        }
      }
      return { snap };
    }
  }
  return { snap: await doCreate() };
}

/**
 * Switches (or creates a tracking branch for a remote branch) with the dirty-tree
 * options dialog and automatic stash/switch/restore. Works for open or background repos.
 */
export async function checkoutBranchInRepoAction(
  repoPath: string,
  target: string,
  createFromRemote = false,
): Promise<{ snap: RepoSnapshot; leftOn?: string; count: number } | null> {
  const s = useApp.getState();
  let snap = s.repoStates[repoPath];
  if (!snap) {
    try {
      snap = await window.atlas.git.invoke(repoPath, 'getState', undefined);
    } catch (err) {
      const e = errText(err);
      s.toast('error', `Could not inspect repository before switching to ${target}`, e.message + (e.detail ? `\n${e.detail}` : ''));
      return null;
    }
  }
  const fileCount = snap?.files.length ?? 0;
  const current = snap?.head.branch ?? 'HEAD';
  let strategy: DirtyStrategy | null = null;
  if (fileCount > 0) {
    strategy = await askDirtyStrategy(repoPath, fileCount, current, target, 'switch');
    if (!strategy) return null;
  }
  try {
    const { snap: after, leftOn } = await performCheckout(repoPath, target, createFromRemote, strategy, current, fileCount);
    let finalSnap = after;
    if (strategy !== 'bring') {
      const restored = await restoreLeftChanges(repoPath, after.head.branch ?? target, after);
      if (restored) finalSnap = restored;
    }
    return { snap: finalSnap, leftOn, count: fileCount };
  } catch (err) {
    const e = errText(err);
    s.toast('error', `Could not switch to ${target}`, e.message + (e.detail ? `\n${e.detail}` : ''));
    return null;
  }
}

export async function checkoutBranchAction(target: string, createFromRemote = false): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const result = await checkoutBranchInRepoAction(a.repoPath, target, createFromRemote);
  if (!result) return;
  if (result.leftOn) {
    s.toast('success', `Switched to ${target}`, `Your ${result.count} uncommitted change${result.count === 1 ? '' : 's'} stay safely saved on ${result.leftOn} and will return when you switch back.`);
  } else {
    s.toast('success', 'Checked out', target);
  }
}

/**
 * Creates a branch (optionally checking it out) with the same dirty-workflow
 * choice used by branch switching. Works for both open and background repos.
 * Returns null when the user cancels or the operation fails (failure is shown
 * in the error pop-up).
 */
export async function createBranchInRepoAction(
  repoPath: string,
  name: string,
  startPoint?: string,
  checkout = true,
): Promise<{ snap?: RepoSnapshot; leftOn?: string } | null> {
  const s = useApp.getState();
  let snap = s.repoStates[repoPath];
  if (!snap) {
    try {
      snap = await window.atlas.git.invoke(repoPath, 'getState', undefined);
    } catch (err) {
      const e = errText(err);
      s.toast('error', `Could not inspect repository before creating ${name}`, e.message + (e.detail ? `\n${e.detail}` : ''));
      return null;
    }
  }
  const current = snap?.head.branch ?? 'HEAD';
  let strategy: DirtyStrategy | null = null;
  if (checkout && snap && snap.files.length > 0) {
    strategy = await askDirtyStrategy(repoPath, snap.files.length, current, name, 'create');
    if (!strategy) return null;
  }
  try {
    const result = await performCreateBranch(repoPath, name, startPoint, checkout, strategy, current);
    if (checkout && result.snap && strategy !== 'bring') {
      const restored = await restoreLeftChanges(repoPath, result.snap.head.branch ?? name, result.snap);
      if (restored) return { ...result, snap: restored };
    }
    return result;
  } catch (err) {
    const e = errText(err);
    s.toast('error', `Could not create branch ${name}`, e.message + (e.detail ? `\n${e.detail}` : ''));
    return null;
  }
}

export async function createBranchAction(startPoint?: string, presetName = '', suggestCheckout = true): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const values = await s.openForm<{ name: string; checkout: boolean }>({
    title: 'Create Branch', submitLabel: 'Create Branch', size: 'sm',
    description: startPoint ? `Create a branch starting at ${shortSha(startPoint)}.` : 'Create a branch at the current HEAD.',
    fields: [
      { name: 'name', label: 'Branch name', placeholder: 'feature/my-change', required: true, value: presetName },
      { name: 'checkout', label: 'Check out after creating', type: 'checkbox', value: suggestCheckout },
    ],
    onSubmit: async () => { /* run below after the form closes so the dirty-work dialog can open */ },
  }).catch(() => null);
  if (!values) return;
  const name = String(values.name).trim();
  const checkout = Boolean(values.checkout);
  const result = await createBranchInRepoAction(a.repoPath, name, startPoint, checkout);
  if (!result) return;
  if (result.leftOn) {
    s.toast('success', `Branch created: ${name}`, `Your uncommitted changes stay safely saved on ${result.leftOn} and will return when you switch back.`);
  } else {
    s.toast('success', 'Branch created', checkout ? `Checked out ${name}` : name);
  }
}

export async function renameBranchAction(oldName: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  await s.openForm({
    title: `Rename branch ${oldName}`, submitLabel: 'Rename', size: 'sm',
    fields: [{ name: 'newName', label: 'New branch name', value: oldName, required: true }],
    onSubmit: async (v) => {
      await s.git(a.repoPath, 'renameBranch', { oldName, newName: String(v.newName) });
      s.toast('success', 'Branch renamed', `${oldName} → ${String(v.newName)}`);
    },
  }).catch(() => null);
}

export async function deleteBranchAction(name: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const run = async (force: boolean): Promise<void> => {
    await s.git(a.repoPath, 'deleteBranch', { name, force });
    s.toast('success', 'Branch deleted', name);
  };
  const ok = await s.confirmDialog({
    title: `Delete local branch "${name}"?`, danger: true, confirmLabel: 'Delete branch',
    message: 'The branch pointer is removed from this repository. Its commits may still be recoverable through the reflog for a limited time.',
    onConfirm: async () => { await run(false); },
  }).catch(async (err: unknown) => {
    const msg = (err as { message?: string }).message ?? '';
    if (!/not fully merged/i.test(msg)) { s.toast('error', 'Delete failed', msg); return; }
    const forceOk = await s.confirmDialog({
      title: `"${name}" is not fully merged`, danger: true, confirmLabel: 'Force delete',
      message: 'This branch contains commits that are not merged into another branch. Force deleting may make those commits hard to find.',
      onConfirm: async () => { await run(true); },
    });
    return forceOk;
  });
  void ok;
}

export async function setUpstreamAction(branch: BranchInfo): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const remotes = a.snap.branches.filter((b) => b.isRemote);
  if (branch.upstream) {
    const ok = await s.confirmDialog({
      title: `Unset upstream for ${branch.name}?`, message: `Currently tracking ${branch.upstream}. Push/pull will no longer know which remote branch to use until you set it again.`, confirmLabel: 'Unset upstream',
      onConfirm: async () => { await s.git(a.repoPath, 'setUpstream', { branch: branch.name, upstream: null }); s.toast('success', 'Upstream unset'); },
    });
    void ok;
    return;
  }
  if (!remotes.length) {
    s.toast('info', 'No remote branches', 'Fetch a remote first, then set the upstream branch.');
    return;
  }
  await s.openForm({
    title: `Set upstream for ${branch.name}`, submitLabel: 'Set upstream', size: 'sm',
    fields: [{ name: 'upstream', label: 'Upstream branch', type: 'select', value: remotes.find((r) => r.name.endsWith(`/${branch.name}`))?.name ?? remotes[0].name, options: remotes.map((r) => ({ label: r.name, value: r.name })) }],
    onSubmit: async (v) => { await s.git(a.repoPath, 'setUpstream', { branch: branch.name, upstream: String(v.upstream) }); s.toast('success', 'Upstream set', `${branch.name} → ${String(v.upstream)}`); },
  }).catch(() => null);
}

export async function mergeBranchAction(branch: string, intoCurrent = true): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  if (!intoCurrent) return;
  await s.openForm({
    title: `Merge ${branch} into ${a.snap.head.branch ?? 'current branch'}`, submitLabel: 'Merge', size: 'sm',
    description: 'Creates a merge commit when needed. If both branches changed the same lines, Git pauses and opens the conflict workflow.',
    fields: [
      { name: 'noFf', label: 'Always create a merge commit (--no-ff)', type: 'checkbox', value: true },
      { name: 'ffOnly', label: 'Fast-forward only (--ff-only)', type: 'checkbox', value: false },
      { name: 'squash', label: 'Squash commits (--squash)', type: 'checkbox', value: false },
      { name: 'message', label: 'Merge commit message (optional)', placeholder: `Merge branch '${branch}'`, value: '' },
    ],
    onSubmit: async (v) => {
      const squash = Boolean(v.squash);
      const snap = await s.git(a.repoPath, 'merge', { branch, options: { noFf: Boolean(v.noFf), ffOnly: Boolean(v.ffOnly), squash, message: String(v.message).trim() || undefined } });
      if (snap.operation.kind) s.toast('warning', 'Merge paused with conflicts', `${snap.operation.conflicts.length} conflicted file(s). Open the Merge Tool from the right panel, resolve them, then Continue or Abort.`);
      else if (squash) s.toast('info', 'Squash merge staged', `All changes from ${branch} are staged as one set. Review them and commit with a single commit.`);
      else s.toast('success', 'Merge complete', `${branch} → ${snap.head.branch ?? 'current branch'}`);
    },
  }).catch(() => null);
}

/** Opens the plain-language "Revise on Top" wizard. `target` pre-selects the branch to put on top. */
export function openRebaseWizard(target = ''): void {
  const a = requireRepo();
  if (!a) return;
  useApp.getState().openCustomModal('rebase', { mode: 'wizard', target });
}

/**
 * Plain-language entry point for rebasing the current branch onto another branch.
 * Opens the guided preview instead of asking a cryptic one-line confirmation.
 */
export async function rebaseOntoAction(onto: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  if (onto === a.snap.head.branch) { s.toast('info', 'Already on that branch', `You are already on ${onto}.`); return; }
  s.openCustomModal('rebase', { mode: 'wizard', target: onto });
}

export function openInteractiveRebase(upstream: string, onto?: string, targetLabel?: string): void {
  const a = requireRepo();
  if (!a) return;
  useApp.getState().openCustomModal('rebase', { mode: 'plan', upstream, onto, targetLabel });
}

/** Removes a single commit from the current branch by replaying the remaining commits without it. */
export async function dropCommitAction(sha: string, subject?: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  if (a.snap.operation.kind) { s.toast('warning', 'Finish the current operation first', `A ${a.snap.operation.kind} is in progress. Continue or abort it before dropping commits.`); return; }
  const ok = await s.confirmDialog({
    title: `Drop commit ${shortSha(sha)}${subject ? ` — ${subject}` : ''}?`,
    danger: true, confirmLabel: 'Drop commit',
    message: 'Removes this commit from the current branch and replays any newer commits on top of the previous commit. The dropped changes stay in the reflog temporarily, and you can Undo right after.',
    details: ['Merge conflicts can pause the rewrite; resolve them in the Merge Tool, then Continue or Abort.'],
    onConfirm: async () => {
      try {
        const plan = await window.atlas.git.invoke(a.repoPath, 'getInteractiveRebasePlan', { upstream: `${sha}^` });
        if (!plan.steps.some((st) => st.sha === sha)) {
          s.toast('warning', 'Commit is not on the current branch', 'Check out the branch that contains this commit before dropping it.');
          return;
        }
        const res = await s.git(a.repoPath, 'runInteractiveRebase', {
          upstream: plan.upstream,
          steps: plan.steps.map((st) => ({ sha: st.sha, action: st.sha === sha ? 'drop' as const : 'pick' as const })),
        }, { silent: true });
        if (res.operation.kind === 'rebase') s.toast('warning', 'Drop paused with conflicts', 'Resolve the conflicted files in the Merge Tool, then Continue rebase or Abort.');
        else s.toast('success', 'Commit dropped', `${shortSha(sha)} was removed from the current branch`);
      } catch (err) {
        const e = err as { message?: string; stderr?: string };
        const msg = `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.split('\n').slice(0, 4).join('\n')}` : ''}`;
        if (/conflict/i.test(msg)) return;
        if (/unknown revision|invalid revision|bad revision|not a valid object/i.test(msg)) {
          s.toast('warning', 'Cannot drop the first commit', 'The root commit has no parent to rebuild onto. Use Edit commit message instead, or recreate the repository history.');
        } else {
          s.toast('error', 'Drop commit failed', msg);
        }
      }
    },
  });
  void ok;
}

function repoPullRequestScope(repoPath: string, snap?: RepoSnapshot | null): PrScope | null {
  const s = useApp.getState();
  const effectiveSnap = snap ?? s.repoStates[repoPath];
  if (effectiveSnap?.remotes?.length) {
    const scoped = prScopeFromRemotes(effectiveSnap.remotes);
    if (scoped) return scoped;
  }
  const known = s.knownRepos.find((r) => r.path.toLowerCase() === repoPath.toLowerCase());
  return known?.remoteUrl ? prScopeFromRemoteUrl(known.remoteUrl) : null;
}

/** Opens the Pull Requests tab scoped to a local repository (auto-detected from its remote). */
export function openPullRequestsForRepo(repoPath?: string): void {
  const s = useApp.getState();
  const a = activeRepo();
  const targetPath = repoPath || a?.repoPath || '';
  const snap = targetPath ? (s.repoStates[targetPath] ?? (a?.repoPath === targetPath ? a.snap : undefined)) : undefined;
  const scope = targetPath ? repoPullRequestScope(targetPath, snap) : null;
  if (!targetPath) {
    s.newTab('pull-requests', { title: 'All Pull Requests', data: { scoped: false } });
    return;
  }
  const hosting = s.providers.filter((p) => PROVIDER_META[p.kind]?.category === 'hosting');
  const provider = scope ? selectHostingProvider(hosting, { link: scope }) : undefined;
  const known = s.knownRepos.find((r) => r.path.toLowerCase() === targetPath.toLowerCase());
  const label = snap?.name || known?.name || targetPath.split(/[\\/]/).filter(Boolean).pop() || 'repository';
  s.newTab('pull-requests', {
    title: `PRs · ${label}`,
    data: {
      scoped: true,
      repoPath: targetPath,
      repoFullName: scope?.repoFullName ?? '',
      repoLabel: scope?.repoFullName || label,
      providerId: provider?.id,
    },
  });
}

/** Opens the Create Pull Request dialog prefilled for a branch in the active repository. */
export function createPullRequestFromBranch(sourceBranch?: string): void {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const source = sourceBranch || a.snap.head.branch || '';
  const scope = repoPullRequestScope(a.repoPath, a.snap);
  const hosting = s.providers.filter((p) => PROVIDER_META[p.kind]?.category === 'hosting');
  const provider = scope ? selectHostingProvider(hosting, { link: scope }) : undefined;
  s.openCustomModal('pr-create', {
    repoPath: a.repoPath,
    repoFullName: scope?.repoFullName,
    providerId: provider?.id,
    sourceBranch: source,
  });
}

export async function autoResolveConflictsAction(strategy: 'safe' | 'ours' | 'theirs' | 'both' = 'safe'): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const conflicts = a.snap.operation.conflicts;
  if (!conflicts.length) { s.toast('info', 'No conflicts to resolve', 'There are no conflicted files in this repository right now.'); return; }
  const description = strategy === 'safe'
    ? 'Resolves only obviously safe blocks: both sides are identical, differ only in whitespace, or only one side changed the block. Ambiguous blocks stay for you to decide. Files with no remaining conflicts are staged.'
    : `Resolves every conflict block in all ${conflicts.length} conflicted file(s) by keeping ${strategy === 'ours' ? 'the current side' : strategy === 'theirs' ? 'the incoming side' : 'both sides'}. Review the result before continuing.`;
  const ok = await s.confirmDialog({
    title: strategy === 'safe' ? 'Resolve obvious conflict blocks?' : `Keep ${strategy === 'ours' ? 'current' : strategy === 'theirs' ? 'incoming' : 'both'} for all conflicts?`,
    confirmLabel: strategy === 'safe' ? 'Resolve obvious blocks' : strategy === 'ours' ? 'Keep current everywhere' : strategy === 'theirs' ? 'Take incoming everywhere' : 'Keep both everywhere',
    danger: strategy !== 'safe',
    message: `${description}\n\nNothing is committed automatically. You can still edit any file and use Undo/Abort if this is not what you wanted.`,
    onConfirm: async () => {
      try {
        const res = await s.git(a.repoPath, 'autoResolveConflicts', { strategy }, { silent: true });
        const out = res.result;
        const resolved = out.resolved ?? [];
        const skipped = out.skipped ?? [];
        const failed = out.failed ?? [];
        if (failed.length) s.toast('error', `${failed.length} file(s) could not be auto-resolved`, failed.map((f) => `${f.path}: ${f.error ?? 'unknown error'}`).slice(0, 3).join('\n'));
        if (resolved.length) {
          const partial = resolved.filter((r) => r.status === 'partial');
          s.toast(partial.length ? 'warning' : 'success', `Resolved ${resolved.length} file(s)`, partial.length
            ? `${partial.map((p) => `${p.path} (${p.remaining ?? 0} remaining)`).slice(0, 3).join(', ')} — finish the remaining blocks in the Merge Tool.`
            : 'Conflicted files are staged. Continue the operation when you are ready.');
        }
        if (skipped.length) s.toast('info', `${skipped.length} file(s) need your review`, skipped.map((f) => `${f.path}: ${f.reason ?? 'needs a manual decision'}`).slice(0, 2).join('\n'));
        if (!resolved.length && !failed.length && skipped.length) {
          const first = skipped[0]?.path;
          if (first) s.openConflict(a.repoPath, first);
        }
      } catch (err) {
        const e = err as { message?: string; stderr?: string };
        s.toast('error', 'Resolving obvious blocks failed', `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.split('\n').slice(0, 4).join('\n')}` : ''}`);
      }
    },
  });
  void ok;
}

export async function continueOperationAction(repoPath: string, kind?: OperationState['kind'] | null): Promise<boolean> {
  const s = useApp.getState();
  const k = kind ?? s.repoStates[repoPath]?.operation.kind;
  if (!k || k === 'bisect') return false;
  try {
    const res = await s.git(repoPath, 'continueOperation', { kind: k }, { silent: true });
    if (res.operation.kind) {
      s.toast('warning', `${k} is still in progress`, res.operation.conflicts.length ? `${res.operation.conflicts.length} conflicted file(s) remain. Open the Merge Tool to resolve them.` : 'The operation stopped again. Review the repository state and try again.');
      return false;
    }
    s.toast('success', k === 'rebase' ? 'Revise complete' : `${k} completed`);
    return true;
  } catch (err) {
    const e = err as { message?: string; stderr?: string };
    s.toast('error', 'Continue failed', `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.split('\n').slice(0, 4).join('\n')}` : ''}`);
    return false;
  }
}

export async function skipOperationAction(repoPath: string, kind?: OperationState['kind'] | null): Promise<void> {
  const s = useApp.getState();
  const k = kind ?? s.repoStates[repoPath]?.operation.kind;
  if (!k || k === 'bisect') return;
  try {
    const res = await s.git(repoPath, 'skipOperation', { kind: k }, { silent: true });
    if (res.operation.kind) s.toast('info', 'Step skipped', res.operation.conflicts.length ? 'More conflicts need resolution in the Merge Tool.' : 'The operation is still in progress.');
    else s.toast('success', 'Step skipped', k === 'rebase' ? 'This commit was left out and the rebase finished.' : 'The current step was skipped.');
  } catch (err) {
    const e = err as { message?: string; stderr?: string };
    s.toast('error', 'Skip failed', `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.split('\n').slice(0, 4).join('\n')}` : ''}`);
  }
}

export async function abortOperationAction(repoPath: string, kind?: OperationState['kind'] | null): Promise<void> {
  const s = useApp.getState();
  const k = kind ?? s.repoStates[repoPath]?.operation.kind;
  if (!k) return;
  if (k === 'bisect') {
    try { await s.git(repoPath, 'bisect', { action: 'reset' }); s.toast('success', 'Bisect reset'); } catch { /* toast shown */ }
    return;
  }
  const friendly = k === 'rebase' ? 'revise (rebase)' : k;
  const ok = await s.confirmDialog({
    title: `Abort ${friendly}?`, danger: true, confirmLabel: k === 'rebase' ? 'Abort rebase' : `Abort ${k}`,
    message: `Stops the in-progress ${friendly} and returns the repository to the state before it started. Any conflict edits or partial resolutions made during the operation are discarded.`,
    details: ['Your branch pointer is restored to where it was before the operation.'],
    onConfirm: async () => {
      try {
        await s.git(repoPath, 'abortOperation', { kind: k }, { silent: true });
        s.toast('success', k === 'rebase' ? 'Rebase aborted' : `${k} aborted`, 'The repository is back to its previous state.');
      } catch (err) {
        const e = err as { message?: string; stderr?: string };
        s.toast('error', 'Abort failed', `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.split('\n').slice(0, 4).join('\n')}` : ''}`);
      }
    },
  });
  void ok;
}

export async function cherryPickAction(shas: string[]): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  if (!shas.length) return;
  try {
    const snap = await s.git(a.repoPath, 'cherryPick', { shas });
    if (snap.operation.kind) s.toast('warning', 'Cherry-pick paused with conflicts', `${snap.operation.conflicts.length} conflicted file(s). Resolve them, then Continue or Abort.`);
    else s.toast('success', 'Cherry-pick complete', `${shas.length} commit(s) applied to ${snap.head.branch ?? 'HEAD'}`);
  } catch { /* toast shown */ }
}

export async function revertCommitAction(sha: string, isMerge = false): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  let mainline: number | undefined;
  if (isMerge) {
    const v = await s.openForm({
      title: 'Revert merge commit', submitLabel: 'Revert', size: 'sm',
      description: 'A merge commit has multiple parents. Choose which parent (mainline) should be treated as the mainline.',
      fields: [{ name: 'mainline', label: 'Mainline parent number', type: 'number', value: 1, min: 1, required: true }],
      onSubmit: async () => undefined,
    }).catch(() => null);
    if (!v) return;
    mainline = Number(v.mainline);
  }
  const ok = await s.confirmDialog({
    title: `Revert ${shortSha(sha)}?`, confirmLabel: 'Revert commit',
    message: 'Creates a new commit that applies the inverse of the selected commit. If later changes conflict, the revert pauses for manual resolution.',
    onConfirm: async () => {
      const snap = await s.git(a.repoPath, 'revert', { sha, mainline });
      if (snap.operation.kind) s.toast('warning', 'Revert paused with conflicts', 'Resolve conflicts, then Continue or Abort.');
      else s.toast('success', 'Revert complete', `Created revert of ${shortSha(sha)}`);
    },
  });
  void ok;
}

export async function resetAction(
  target: string,
  currentBranch?: string | null,
  presetMode?: 'soft' | 'mixed' | 'hard',
): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const label = currentBranch ?? a.snap.head.branch ?? 'HEAD';
  const run = async (mode: 'soft' | 'mixed' | 'hard'): Promise<void> => {
    const gitRun = async (): Promise<void> => {
      await s.git(a.repoPath, 'reset', { mode, target });
      s.toast('success', `Reset (${mode}) complete`, `${label} → ${shortSha(target)}`);
    };
    if (mode === 'hard' && a.snap.files.length > 0) {
      const ok = await s.confirmDialog({
        title: 'Discard all local changes?', danger: true, confirmLabel: 'Hard reset',
        message: `A hard reset will permanently discard ${a.snap.files.length} uncommitted change(s) in the working tree and index. This cannot be undone by Git.`,
        details: ['Use stashing first if you want to keep these changes.'], onConfirm: gitRun,
      });
      void ok;
    } else await gitRun();
  };
  if (presetMode) {
    await run(presetMode);
    return;
  }
  const result = await s.openForm({
    title: `Reset ${label} to ${shortSha(target)}`, submitLabel: 'Reset', danger: true, size: 'sm',
    description: 'Reset moves the current branch pointer and may update the index and working tree depending on the mode.\n\n• Soft: keep all changes staged.\n• Mixed: keep changes in the working directory, unstaged.\n• Hard: discard all changes in the index and working tree.',
    fields: [{ name: 'mode', label: 'Reset mode', type: 'select', value: 'mixed', options: [{ label: 'Soft — keep changes staged', value: 'soft' }, { label: 'Mixed — keep changes unstaged', value: 'mixed' }, { label: 'Hard — discard all changes', value: 'hard' }] }],
    onSubmit: async () => { /* run after the form closes so the hard-reset warning can open */ },
  }).catch(() => null);
  if (result) await run(String(result.mode) as 'soft' | 'mixed' | 'hard');
}

// ---------- Stash / tags ----------

export async function stashPushAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  if (a.snap.files.length === 0) { s.toast('info', 'Nothing to stash', 'The working directory is clean.'); return; }
  await s.openForm({
    title: 'Stash Changes', submitLabel: 'Stash', size: 'sm',
    fields: [
      { name: 'message', label: 'Stash message', placeholder: 'WIP on feature', value: '' },
      { name: 'includeUntracked', label: 'Include untracked files', type: 'checkbox', value: true },
      { name: 'keepIndex', label: 'Keep staged changes in the index', type: 'checkbox', value: false },
      { name: 'stagedOnly', label: 'Stash staged changes only', type: 'checkbox', value: false, hint: 'Uses git stash push --staged.' },
    ],
    onSubmit: async (v) => {
      await s.git(a.repoPath, 'stashPush', { message: String(v.message), includeUntracked: Boolean(v.includeUntracked), keepIndex: Boolean(v.keepIndex), stagedOnly: Boolean(v.stagedOnly) });
      s.toast('success', 'Changes stashed');
    },
  }).catch(() => null);
}

export async function stashApplyAction(index: number, pop = false): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  try {
    const snap = await s.git(a.repoPath, 'stashApply', { index, pop });
    if (snap.files.some((f) => f.conflicted)) s.toast('warning', 'Stash applied with conflicts', 'Resolve the conflicted files. The stash is kept until it applies cleanly or you drop it.');
    else s.toast('success', pop ? 'Stash popped' : 'Stash applied');
  } catch { /* toast shown */ }
}

export async function stashDropAction(index: number): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const ok = await s.confirmDialog({
    title: `Drop stash@{${index}}?`, danger: true, confirmLabel: 'Drop stash',
    message: 'The stash entry is removed from the stash list. Its commits remain in the object database for a while but are no longer easy to find.',
    onConfirm: async () => { await s.git(a.repoPath, 'stashDrop', { index }); s.toast('success', 'Stash dropped'); },
  });
  void ok;
}

export async function stashBranchAction(index: number): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  await s.openForm({
    title: 'Create branch from stash', submitLabel: 'Create & apply', size: 'sm',
    description: 'Creates a new branch at the commit where the stash was created and applies the stash there.',
    fields: [{ name: 'branch', label: 'New branch name', required: true, placeholder: 'feature/from-stash' }],
    onSubmit: async (v) => { await s.git(a.repoPath, 'stashBranch', { index, branch: String(v.branch) }); s.toast('success', 'Branch created from stash', String(v.branch)); },
  }).catch(() => null);
}

export async function createTagAction(target?: string, presetName = ''): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const values = await s.openForm({
    title: target ? `Create tag at ${shortSha(target)}` : 'Create Tag', submitLabel: 'Create tag', size: 'sm',
    fields: [
      { name: 'name', label: 'Tag name', placeholder: 'v1.0.0', value: presetName, required: true },
      { name: 'target', label: 'Tag target', value: target ?? 'HEAD', required: true, hint: 'A commit SHA, branch or tag. Use the selected commit, HEAD, or any other ref.' },
      { name: 'message', label: 'Message', placeholder: 'Leave empty for a lightweight tag', value: '' },
      { name: 'sign', label: 'Sign tag with GPG (-s)', type: 'checkbox', value: s.prefs.signTagsDefault },
      { name: 'push', label: 'Push tag to remote after creating', type: 'checkbox', value: false },
      { name: 'force', label: 'Force overwrite existing tag', type: 'checkbox', value: false },
    ],
    onSubmit: async () => { /* create after the form closes so we can report the resulting tag */ },
  }).catch(() => null);
  if (!values) return;
  const name = String(values.name).trim();
  const annotated = Boolean(String(values.message).trim() || values.sign);
  await s.git(a.repoPath, 'createTag', {
    name,
    target: String(values.target).trim() || target || 'HEAD',
    message: String(values.message).trim() || undefined,
    annotated,
    sign: Boolean(values.sign),
    force: Boolean(values.force),
  });
  if (values.push) {
    try { await s.git(a.repoPath, 'pushTag', { name }, { silent: true }); } catch { /* individual toast shown */ }
  }
  s.toast('success', 'Tag created', name);
}

export async function deleteTagAction(name: string, remote?: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const ok = await s.confirmDialog({
    title: remote ? `Delete ${name} from ${remote}?` : `Delete local tag ${name}?`, danger: true, confirmLabel: 'Delete tag',
    message: remote ? 'This deletes the tag on the remote repository. Other collaborators will lose the tag on their next fetch.' : 'This removes the tag reference locally. The tagged commit is not affected.',
    onConfirm: async () => { await s.git(a.repoPath, 'deleteTag', { name, remote }); s.toast('success', 'Tag deleted', name); },
  });
  void ok;
}

// ---------- Daily Git commands (status, switch, restore, history inspection) ----------

export async function gitStatusAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  try {
    const res = await window.atlas.git.invoke(a.repoPath, 'getStatus', undefined);
    const snap = s.repoStates[a.repoPath] ?? a.snap;
    const lines = [
      '$ git status --short --branch',
      res.output || '(clean working tree)',
      '',
      `Branch: ${snap.head.branch ?? (snap.head.type === 'detached' ? `detached @ ${shortSha(snap.head.sha)}` : 'unborn')}`,
      `Upstream: ${snap.head.upstream ?? '(none)'} · ahead ${snap.ahead} · behind ${snap.behind}`,
      `Working tree: ${res.clean ? 'clean' : `${snap.files.length} changed path(s)`}`,
      snap.operation.kind ? `Operation in progress: ${snap.operation.kind}` : '',
    ].filter((line, index, all) => !(line === '' && all[index - 1] === '' && all[index + 1] === ''));
    showInfoModal(`Git status — ${snap.name}`, lines.join('\n'));
  } catch (err) {
    s.toast('error', 'Could not read Git status', (err as { message?: string }).message ?? String(err));
  }
}

export function openDiffAction(source: 'worktree' | 'staged'): void {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const changed = a.snap.files.filter((file) => source === 'staged' ? file.staged : file.unstaged || file.kind === 'untracked');
  if (changed.length === 0) {
    s.toast('info', source === 'staged' ? 'Nothing staged' : 'No working changes', source === 'staged' ? 'Stage a file to inspect its staged diff.' : 'The working tree is clean.');
    return;
  }
  s.openDiff(a.repoPath, { type: source }, { label: source === 'staged' ? 'Staged changes' : 'Working changes' });
}

export async function compareRefsAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const values = await s.openForm({
    title: 'Compare Refs (git diff)', submitLabel: 'Compare', size: 'sm',
    description: 'Shows the commits and file diff reachable from “to” that are not reachable from “from”. Branches, tags and commit SHAs are accepted.',
    fields: [
      { name: 'from', label: 'From (base)', value: a.snap.head.upstream || a.snap.head.branch || 'HEAD', required: true, placeholder: 'main' },
      { name: 'to', label: 'To (compare)', value: a.snap.head.branch || 'HEAD', required: true, placeholder: 'feature/my-change' },
    ],
    onSubmit: async () => { /* open after the form closes */ },
  }).catch(() => null);
  if (!values) return;
  s.openDiff(a.repoPath, { type: 'range', from: String(values.from).trim(), to: String(values.to).trim() }, { label: `Diff ${String(values.from).trim()}..${String(values.to).trim()}` });
}

export async function switchBranchAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const branches = a.snap.branches.filter((branch) => !branch.isCurrent);
  if (branches.length === 0) {
    s.toast('info', 'No other branches', 'Create a branch first, then use Switch to move between branches.');
    return;
  }
  const values = await s.openForm({
    title: 'Switch Branch (git switch)', submitLabel: 'Switch branch', size: 'sm',
    description: 'Uses git switch under the hood. If you have uncommitted changes, AtlasGit asks whether to bring, leave or discard them before switching.',
    fields: [{
      name: 'branch', label: 'Branch', type: 'select', required: true,
      options: [
        ...branches.filter((b) => !b.isRemote).map((b) => ({ label: `Local · ${b.name}${b.upstream ? ` → ${b.upstream}` : ''}`, value: `local:${b.name}` })),
        ...branches.filter((b) => b.isRemote).map((b) => ({ label: `Remote · ${b.name} (create local tracking branch)`, value: `remote:${b.name}` })),
      ],
    }],
    onSubmit: async () => { /* switch after the form closes so the dirty-tree chooser can open */ },
  }).catch(() => null);
  if (!values) return;
  const value = String(values.branch);
  const remote = value.startsWith('remote:');
  await checkoutBranchAction(value.slice(remote ? 7 : 6), remote);
}

export async function restorePathsAction(presetPaths?: string[], presetSource?: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const defaultPaths = presetPaths?.length
    ? presetPaths
    : a.snap.files.filter((file) => file.kind !== 'untracked' && !file.conflicted).map((file) => file.path);
  const values = await s.openForm({
    title: presetSource ? `Restore Files from ${shortSha(presetSource)}` : 'Restore Files (git restore)', submitLabel: 'Restore', danger: true, size: 'md',
    description: 'Restores tracked paths from a commit/tag/branch. This can overwrite local edits; untracked and conflicted files are intentionally not prefilled.',
    fields: [
      {
        name: 'paths', label: 'Repository-relative paths (one per line)', type: 'textarea', rows: 5,
        value: defaultPaths.join('\n'), required: true, wide: true,
        hint: 'Only tracked files. Paths must stay inside this repository.',
      },
      { name: 'source', label: 'Restore from (commit, tag, branch)', value: presetSource ?? 'HEAD', required: true, placeholder: 'HEAD' },
      {
        name: 'mode', label: 'Restore target', type: 'select', value: 'worktree',
        options: [
          { label: 'Working tree — discard unstaged changes', value: 'worktree' },
          { label: 'Staged/index — unstage these paths', value: 'staged' },
          { label: 'Both — reset index and working tree', value: 'both' },
        ],
      },
    ],
    validate: (v) => String(v.paths).split(/\r?\n/).map((p) => p.trim()).filter(Boolean).length === 0 ? 'Enter at least one repository-relative path.' : null,
    onSubmit: async () => { /* restore after the form closes so the confirmation can open */ },
  }).catch(() => null);
  if (!values) return;
  const paths = String(values.paths).split(/\r?\n/).map((p) => p.trim()).filter(Boolean);
  const source = String(values.source).trim() || 'HEAD';
  const mode = String(values.mode) as 'worktree' | 'staged' | 'both';
  const run = async (): Promise<void> => {
    await s.git(a.repoPath, 'restore', { paths, source, mode });
    s.toast('success', 'Files restored', `${paths.length === 1 ? paths[0] : `${paths.length} files`} from ${shortSha(source) === source ? source : shortSha(source)}`);
  };
  if (mode === 'staged') { await run(); return; }
  const ok = await s.confirmDialog({
    title: `Overwrite ${paths.length === 1 ? paths[0] : `${paths.length} files`} from ${source}?`, danger: true, confirmLabel: 'Restore files',
    message: mode === 'both' ? 'Restores the index and working tree from the selected commit. Uncommitted changes in these paths are discarded.' : 'Discards uncommitted changes in these paths by restoring them from the selected commit.',
    details: ['Use git stash first if you want to keep those edits.'], onConfirm: run,
  });
  void ok;
}

export async function resetToAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const presetTarget = selectedCommitSha() ?? 'HEAD';
  const values = await s.openForm({
    title: 'Reset Current Branch', submitLabel: 'Continue', danger: true, size: 'sm',
    description: 'Moves the current branch to a commit. Soft keeps changes staged, Mixed keeps them unstaged, Hard discards them.',
    fields: [
      { name: 'target', label: 'Target commit, branch or tag', value: presetTarget, required: true, placeholder: 'HEAD~1' },
      {
        name: 'mode', label: 'Reset mode', type: 'select', value: 'mixed',
        options: [
          { label: 'Soft — move branch, keep changes staged', value: 'soft' },
          { label: 'Mixed — move branch, keep changes unstaged', value: 'mixed' },
          { label: 'Hard — discard index and working changes', value: 'hard' },
        ],
      },
    ],
    onSubmit: async () => { /* reset after the form closes so the hard-reset warning can open */ },
  }).catch(() => null);
  if (values) await resetAction(String(values.target).trim(), a.snap.head.branch, String(values.mode) as 'soft' | 'mixed' | 'hard');
}

export async function revertCommitPickerAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  let graph: Awaited<ReturnType<typeof window.atlas.git.invoke<'getGraph'>>> | null = null;
  try { graph = await window.atlas.git.invoke(a.repoPath, 'getGraph', { limit: 50 }); } catch { /* toast shown */ }
  if (!graph || graph.commits.length === 0) {
    if (!graph) s.toast('error', 'Could not load commits');
    return;
  }
  const selected = selectedCommitSha();
  const values = await s.openForm({
    title: 'Revert a Commit', submitLabel: 'Revert commit', size: 'md',
    description: 'Creates a new commit that applies the inverse of the selected commit. A merge commit asks for its mainline parent.',
    fields: [{
      name: 'sha', label: 'Commit to revert', type: 'select', required: true,
      value: graph.commits.some((c) => c.sha === selected) ? selected : graph.commits[0].sha,
      options: graph.commits.map((c) => ({ value: c.sha, label: `${shortSha(c.sha)} · ${c.subject}${c.parents.length > 1 ? ' · merge' : ''}` })),
    }],
    onSubmit: async () => { /* revert after the form closes */ },
  }).catch(() => null);
  if (!values) return;
  const commit = graph.commits.find((c) => c.sha === String(values.sha));
  if (commit) await revertCommitAction(commit.sha, commit.parents.length > 1);
}

export async function cherryPickPickerAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const selected = selectedCommitSha();
  const values = await s.openForm({
    title: 'Cherry-pick Commits (git cherry-pick)', submitLabel: 'Cherry-pick', size: 'md',
    description: 'Replays the listed commits onto the current branch in order. Each entry can be a commit SHA, branch, tag or range; separate them with spaces, commas or new lines.',
    fields: [{
      name: 'commits', label: 'Commits, oldest first', type: 'textarea', rows: 3, required: true, wide: true,
      value: selected ?? '', placeholder: 'abc1234 feature~2..feature',
      hint: 'A conflict pauses the cherry-pick; resolve it and choose Continue or Abort in the in-progress operation banner.',
    }],
    validate: (v) => parseCommitRefs(String(v.commits)).length === 0 ? 'Enter at least one commit, branch, tag or range.' : null,
    onSubmit: async () => { /* cherry-pick after the form closes */ },
  }).catch(() => null);
  if (values) await cherryPickAction(parseCommitRefs(String(values.commits)));
}

export async function cherryAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const branches = a.snap.branches;
  if (branches.length === 0) {
    s.toast('info', 'No branches to compare', 'git cherry compares the patch identities of commits on two branches.');
    return;
  }
  const current = a.snap.head.branch;
  const upstreamDefault = branches.find((b) => b.name !== current)?.name ?? branches[0].name;
  const headDefault = current ?? 'HEAD';
  const values = await s.openForm({
    title: 'Git Cherry — Find Unapplied Commits', submitLabel: 'Compare', size: 'md',
    description: 'Lists commits on “head” that have no patch-equivalent commit in “upstream”. This compares patch identities; it is different from cherry-pick, which copies commits.',
    fields: [
      { name: 'upstream', label: 'Upstream (comparison base)', type: 'select', required: true, value: upstreamDefault, options: branches.map((b) => ({ value: b.name, label: `${b.name}${b.isRemote ? ' (remote)' : ''}` })) },
      { name: 'head', label: 'Head (commits to inspect)', type: 'select', required: true, value: headDefault, options: [{ value: 'HEAD', label: `HEAD${current ? ` (${current})` : ''}` }, ...branches.map((b) => ({ value: b.name, label: b.name }))] },
    ],
    onSubmit: async () => { /* fetch after the form closes */ },
  }).catch(() => null);
  if (!values) return;
  try {
    const res = await window.atlas.git.invoke(a.repoPath, 'cherry', { upstream: String(values.upstream), head: String(values.head) });
    const lines = res.entries.length === 0
      ? ['No commits differ by patch identity between these refs.']
      : [
        ...res.entries.map((entry: GitCherryEntry) => `${entry.sign} ${shortSha(entry.sha)} ${entry.subject}`),
        '',
        'Legend: + has no equivalent in upstream · - already has an equivalent in upstream',
      ];
    showInfoModal(`Git cherry — ${res.head} against ${res.upstream}`, lines.join('\n'));
  } catch (err) {
    s.toast('error', 'Git cherry failed', (err as { message?: string }).message ?? String(err));
  }
}

export async function createReleaseAction(targetRef?: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const target = targetRef || selectedCommitSha() || a.snap.head.sha || 'HEAD';
  let notesResult: { target: string; targetRef: string; previousTag?: string; notes: string };
  try {
    notesResult = await window.atlas.git.invoke(a.repoPath, 'getReleaseNotes', { target });
  } catch (err) {
    s.toast('error', 'Could not prepare release notes', (err as { message?: string }).message ?? String(err));
    return;
  }
  const suggestion = suggestReleaseTag(a.snap.tags.map((tag) => tag.name));
  const link = repoWebLinkFromRemotes(a.snap.remotes);
  const scope = prScopeFromRemotes(a.snap.remotes);
  const releaseKinds = new Set(['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed']);
  const providers = s.providers.filter((provider: ProviderConfig) => provider.connected && releaseKinds.has(provider.kind) && providerMatchesLink(provider, link));
  const repoFullName = scope?.repoFullName ?? '';
  const remote = a.snap.remotes.find((rem) => {
    const parsed = prScopeFromRemoteUrl(rem.fetchUrl);
    return Boolean(scope && parsed && parsed.repoFullName.toLowerCase() === scope.repoFullName.toLowerCase());
  }) ?? a.snap.remotes[0];
  const publishOptions = [
    { value: '', label: 'Local only — tag and release notes' },
    ...(repoFullName ? providers.map((provider) => ({ value: provider.id, label: `Publish with ${provider.label}` })) : []),
  ];
  const defaultTag = suggestion.name;
  const defaultNotes = notesResult.notes.trim() || `- Release ${defaultTag}`;
  const values = await s.openForm({
    title: targetRef ? `Create Release from ${shortSha(targetRef)}` : 'Create Release', submitLabel: 'Create release', size: 'lg',
    description: `Creates an annotated tag at the selected commit and prepares Markdown release notes${suggestion.latest ? ` from commits after ${suggestion.latest}` : ' from the repository history'}. Choose a connected GitHub/GitLab integration to publish the release.`,
    fields: [
      { name: 'tagName', label: 'Release tag', value: defaultTag, required: true, placeholder: 'v1.2.0' },
      { name: 'target', label: 'Target commit, branch or tag', value: target, required: true, hint: 'This is the commit the tag and release point at.' },
      { name: 'title', label: 'Release title', value: defaultTag, required: true, placeholder: 'v1.0.0 — What changed' },
      { name: 'notes', label: 'Release notes (Markdown)', type: 'textarea', rows: 8, value: defaultNotes, wide: true },
      { name: 'createLocal', label: 'Create annotated tag locally', type: 'checkbox', value: true, hint: 'Existing tags are kept unchanged. Enable Force overwrite on the Create Tag dialog if you need to move a tag.' },
      { name: 'pushRemote', label: remote ? `Push the tag to remote “${remote.name}” after creating it` : 'Push the tag to a remote after creating it', type: 'checkbox', value: false },
      { name: 'publishTo', label: 'Publish to', type: 'select', value: '', options: publishOptions, hint: scope ? `Detected repository: ${scope.repoFullName}${link ? ` · ${link.host}` : ''}` : 'No hosting repository was detected from the remotes; the release stays local.' },
      { name: 'draft', label: 'Draft release on the host', type: 'checkbox', value: false },
      { name: 'prerelease', label: 'Mark as pre-release', type: 'checkbox', value: false },
    ],
    validate: (v) => {
      const tag = String(v.tagName).trim();
      if (!tag) return 'Enter a release tag.';
      const publish = String(v.publishTo);
      if (!publish && !v.createLocal) return 'Enable “Create annotated tag locally” or choose a release integration to publish.';
      if (v.pushRemote && !v.createLocal && !a.snap.tags.some((item) => item.name === tag)) return 'Create the tag locally before pushing it, or turn off “Push the tag”.';
      return null;
    },
    onSubmit: async (v) => {
      const tagName = String(v.tagName).trim();
      const resolvedTarget = String(v.target).trim() || target;
      const title = String(v.title).trim() || tagName;
      const notes = String(v.notes);
      const publishId = String(v.publishTo);
      const tagExists = a.snap.tags.some((item) => item.name === tagName);
      if (v.createLocal && !tagExists) {
        await s.git(a.repoPath, 'createTag', {
          name: tagName, target: resolvedTarget, message: notes.trim() || tagName, annotated: true,
        });
      }
      if (v.pushRemote) {
        if (!remote) throw new Error('No remote is configured for this repository. Add a remote before pushing the tag.');
        await s.git(a.repoPath, 'pushTag', { name: tagName, remote: remote.name }, { silent: true });
      }
      if (publishId) {
        if (!repoFullName) throw new Error('Could not determine the hosting repository name from this repository’s remotes.');
        await window.atlas.providers.invoke('saveRelease', {
          id: publishId, repoFullName, tagName, targetCommitish: resolvedTarget,
          name: title, body: notes, draft: Boolean(v.draft), prerelease: Boolean(v.prerelease),
        });
      }
      const where = publishId ? `Published with ${providers.find((provider) => provider.id === publishId)?.label ?? 'integration'}` : 'Local release tag';
      s.toast('success', publishId ? 'Release published' : 'Release tag created', `${tagName} · ${where}`);
    },
  }).catch(() => null);
  void values;
}

export async function showCommitAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const values = await s.openForm({
    title: 'Show Commit (git show)', submitLabel: 'Show commit', size: 'sm',
    description: 'Shows the commit metadata, file summary and patch exactly as Git renders them.',
    fields: [{ name: 'ref', label: 'Commit, tag or branch', value: selectedCommitSha() ?? 'HEAD', required: true, placeholder: 'HEAD' }],
    onSubmit: async () => { /* fetch after the form closes */ },
  }).catch(() => null);
  if (!values) return;
  try {
    const res = await window.atlas.git.invoke(a.repoPath, 'gitShow', { ref: String(values.ref).trim() });
    showInfoModal(`git show ${shortSha(res.sha)}${res.truncated ? ' (truncated)' : ''}`, res.output || '(no output)');
  } catch (err) {
    s.toast('error', 'git show failed', (err as { message?: string }).message ?? String(err));
  }
}

export async function shortlogAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const values = await s.openForm({
    title: 'Git Shortlog — Contributors by Commit Count', submitLabel: 'Show shortlog', size: 'sm',
    description: 'Summarizes commit counts per author. Choose all refs or inspect one branch, tag or revision.',
    fields: [
      { name: 'target', label: 'Revision', value: 'HEAD', placeholder: 'HEAD, main, v1.0.0' },
      { name: 'all', label: 'Include all branches and tags (--all)', type: 'checkbox', value: false },
    ],
    onSubmit: async () => { /* fetch after the form closes */ },
  }).catch(() => null);
  if (!values) return;
  try {
    const res = await window.atlas.git.invoke(a.repoPath, 'shortlog', { target: String(values.target).trim() || 'HEAD', all: Boolean(values.all) });
    showInfoModal('Git shortlog', res.output || 'No commits found for this revision.');
  } catch (err) {
    s.toast('error', 'git shortlog failed', (err as { message?: string }).message ?? String(err));
  }
}

export async function blameFileAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const values = await s.openForm({
    title: 'Blame File (git blame)', submitLabel: 'Open blame', size: 'sm',
    description: 'Shows who last changed each line of a tracked file. The file must exist in the selected commit.',
    fields: [{
      name: 'path', label: 'Repository-relative file path', required: true,
      value: a.snap.files.find((file) => file.kind !== 'untracked')?.path ?? '',
      placeholder: 'src/main.ts',
    }],
    onSubmit: async () => { /* open after the form closes */ },
  }).catch(() => null);
  if (values) s.openBlame(a.repoPath, String(values.path).trim());
}

export async function reflogAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  let entries: Awaited<ReturnType<typeof window.atlas.git.invoke<'getReflog'>>>;
  try { entries = await window.atlas.git.invoke(a.repoPath, 'getReflog', { limit: 100 }); } catch (err) {
    s.toast('error', 'Could not read reflog', (err as { message?: string }).message ?? String(err));
    return;
  }
  if (entries.length === 0) {
    s.toast('info', 'Reflog is empty', 'This repository has no recorded HEAD movements.');
    return;
  }
  const values = await s.openForm({
    title: 'Reflog — Recent HEAD Movements', submitLabel: 'Run action', size: 'lg',
    description: 'Pick a reflog entry, then inspect it, open its diff, copy its SHA, check it out, or reset the current branch to it.',
    fields: [
      {
        name: 'entry', label: 'Reflog entry', type: 'select', required: true, value: '0',
        options: entries.map((entry) => ({
          value: String(entry.index),
          label: `${entry.selector} · ${entry.action}${entry.message ? `: ${entry.message}` : ''} · ${shortSha(entry.sha)}`,
        })),
      },
      {
        name: 'action', label: 'Action', type: 'select', required: true, value: 'inspect',
        options: [
          { value: 'inspect', label: 'Inspect with git show' },
          { value: 'diff', label: 'Open this commit diff' },
          { value: 'checkout', label: 'Check out this commit (detached HEAD)' },
          { value: 'reset', label: 'Reset the current branch to this commit…' },
          { value: 'copy', label: 'Copy the commit SHA' },
        ],
      },
    ],
    onSubmit: async () => { /* act after the form closes */ },
  }).catch(() => null);
  if (!values) return;
  const entry = entries.find((item) => String(item.index) === String(values.entry));
  if (!entry) return;
  if (values.action === 'inspect') {
    try {
      const res = await window.atlas.git.invoke(a.repoPath, 'gitShow', { ref: entry.sha });
      showInfoModal(`Reflog ${entry.selector} · ${shortSha(entry.sha)}`, res.output || '(no output)');
    } catch (err) { s.toast('error', 'Could not inspect reflog entry', (err as { message?: string }).message ?? String(err)); }
  } else if (values.action === 'diff') {
    s.openDiff(a.repoPath, { type: 'commit', sha: entry.sha }, { label: `Reflog ${entry.selector}` });
  } else if (values.action === 'checkout') {
    await checkoutBranchAction(entry.sha);
  } else if (values.action === 'reset') {
    await resetAction(entry.sha, a.snap.head.branch);
  } else if (values.action === 'copy') {
    await window.atlas.app.clipboardWrite(entry.sha);
    s.toast('success', 'Commit SHA copied', entry.sha);
  }
}

export function gitConfigAction(tab: 'config' | 'aliases' = 'config'): void {
  if (!requireRepo()) return;
  useApp.getState().openCustomModal('git-config', { tab });
}

// ---------- Remotes / worktrees / patches / bisect ----------

export async function addRemoteAction(presetName = ''): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  await s.openForm({
    title: 'Add Remote', submitLabel: 'Add remote', size: 'sm',
    fields: [
      { name: 'name', label: 'Remote name', value: presetName || (a.snap.remotes.some((r) => r.name === 'origin') ? 'upstream' : 'origin'), required: true },
      { name: 'url', label: 'Remote URL', placeholder: 'https://host/owner/repo.git or git@host:owner/repo.git', required: true },
      { name: 'pushUrl', label: 'Push URL (optional)', placeholder: 'Defaults to the fetch URL', value: '' },
    ],
    onSubmit: async (v) => { await s.git(a.repoPath, 'addRemote', { name: String(v.name), url: String(v.url), pushUrl: String(v.pushUrl).trim() || undefined }); s.toast('success', 'Remote added', String(v.name)); },
  }).catch(() => null);
}

export async function editRemoteUrlAction(name: string, currentUrl: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  await s.openForm({
    title: `Edit remote ${name}`, submitLabel: 'Save URL', size: 'sm',
    fields: [{ name: 'url', label: 'Remote URL', value: currentUrl, required: true }],
    onSubmit: async (v) => { await s.git(a.repoPath, 'setRemoteUrl', { name, url: String(v.url) }); s.toast('success', 'Remote URL updated', name); },
  }).catch(() => null);
}

export async function removeRemoteAction(name: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const ok = await s.confirmDialog({
    title: `Remove remote "${name}"?`, danger: true, confirmLabel: 'Remove remote',
    message: 'Removes the remote configuration and its remote-tracking branches from this repository. The remote server is not changed.',
    onConfirm: async () => { await s.git(a.repoPath, 'removeRemote', { name }); s.toast('success', 'Remote removed', name); },
  });
  void ok;
}

export async function createWorktreeAction(startPoint?: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const parent = a.repoPath.replace(/[\\/][^\\/]+$/, '');
  const sep = a.repoPath.includes('\\') ? '\\' : '/';
  await s.openForm({
    title: 'Create Worktree', submitLabel: 'Create worktree', size: 'md',
    description: 'Checks out a branch in a separate directory so you can work on multiple branches at once.',
    fields: [
      { name: 'path', label: 'Worktree directory', value: `${parent}${sep}${a.snap.name}-worktree`, required: true, hint: 'Must not exist yet, or be an empty directory. Use an absolute path.' },
      { name: 'newBranch', label: 'New branch name', placeholder: 'feature/parallel-work', value: '' },
      { name: 'existingBranch', label: '…or existing local branch', type: 'select', value: '', options: [{ label: '(create new branch above)', value: '' }, ...a.snap.branches.filter((b) => !b.isRemote && !b.isCurrent).map((b) => ({ label: b.name, value: b.name }))] },
      { name: 'startPoint', label: 'Start point (optional)', placeholder: startPoint ?? 'HEAD', value: startPoint ?? '' },
    ],
    validate: (v) => (String(v.newBranch).trim() || String(v.existingBranch)) ? null : 'Enter a new branch name or select an existing branch.',
    onSubmit: async (v) => {
      const existing = String(v.existingBranch);
      await s.git(a.repoPath, 'addWorktree', {
        path: String(v.path), newBranch: existing ? undefined : String(v.newBranch).trim() || undefined,
        branch: existing || undefined, startPoint: String(v.startPoint).trim() || undefined,
      });
      s.toast('success', 'Worktree created', String(v.path));
    },
  }).catch(() => null);
}

export async function removeWorktreeAction(path: string, branch?: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const seemDirty = s.agentSessions.some((x) => x.worktreePath === path && (x.changedFiles ?? 0) > 0);
  const run = async (force: boolean): Promise<void> => {
    await s.git(a.repoPath, 'removeWorktree', { path, force });
    s.toast('success', 'Worktree removed', path);
  };
  const ok = await s.confirmDialog({
    title: `Remove worktree${branch ? ` for ${branch}` : ''}?`, danger: true, confirmLabel: 'Remove worktree',
    message: seemDirty ? 'This worktree appears to have uncommitted changes. Removing it may discard those changes.' : 'The worktree directory and its administrative files are removed. The branch itself is kept.',
    details: ['Stop any coding agent running in this worktree first.'], onConfirm: async () => { await run(false); },
  }).catch(async (err: unknown) => {
    const msg = (err as { message?: string }).message ?? '';
    if (!/modified|untracked|locked|dirty/i.test(msg)) { s.toast('error', 'Remove worktree failed', msg); return false; }
    return s.confirmDialog({ title: 'Worktree has local changes', danger: true, confirmLabel: 'Force remove', message: 'Force removal discards modified and untracked files inside the worktree. This cannot be undone.', onConfirm: async () => { await run(true); } });
  });
  void ok;
}

export async function createPatchAction(target: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const label = /^[0-9a-f]{7,40}$/i.test(target) ? shortSha(target) : target.replace(/[\\/]/g, '-');
  const out = await window.atlas.app.saveFileDialog({ title: 'Save patch', defaultPath: `${a.snap.name}-${label}.patch`, filters: [{ name: 'Patch files', extensions: ['patch', 'diff'] }] });
  if (!out) return;
  try {
    await s.git(a.repoPath, 'createPatch', { target, outputPath: out }, { silent: true });
    s.toast('success', 'Patch created', out);
  } catch (err) {
    s.toast('error', 'Create patch failed', (err as { message?: string }).message ?? String(err));
  }
}

export async function applyPatchAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const file = await window.atlas.app.selectFile({ title: 'Apply patch', filters: [{ name: 'Patch files', extensions: ['patch', 'diff'] }] });
  if (!file) return;
  try {
    await s.git(a.repoPath, 'applyPatch', { filePath: file });
    s.toast('success', 'Patch applied', file);
  } catch { /* toast shown */ }
}

export async function bisectFlow(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const active = a.snap.operation.kind === 'bisect';
  if (active) {
    const v = await s.openForm({
      title: 'Git Bisect in progress', submitLabel: 'Run', size: 'sm',
      description: `Current commit under test: ${a.snap.head.sha ? shortSha(a.snap.head.sha) : 'unknown'}. Mark it good or bad to continue, skip it, or reset bisect.`,
      fields: [{ name: 'action', label: 'Action', type: 'select', value: 'good', options: [{ label: 'Mark current commit GOOD', value: 'good' }, { label: 'Mark current commit BAD', value: 'bad' }, { label: 'Skip current commit', value: 'skip' }, { label: 'Reset bisect', value: 'reset' }] }],
      onSubmit: async (v) => {
        const res = await s.git(a.repoPath, 'bisect', { action: v.action as 'good' | 'bad' | 'skip' | 'reset' });
        showInfoModal('Git Bisect', res.output || 'Bisect updated.');
      },
    }).catch(() => null);
    void v;
    return;
  }
  await s.openForm({
    title: 'Start Git Bisect', submitLabel: 'Start bisect', size: 'sm',
    description: 'Git uses binary search to find the commit that introduced a bug. Start with a known bad revision (usually HEAD), then mark a known good revision.',
    fields: [
      { name: 'bad', label: 'Known bad revision', value: 'HEAD', required: true },
      { name: 'good', label: 'Known good revision (optional now)', placeholder: 'e.g. v1.0.0 or a commit SHA', value: '' },
    ],
    onSubmit: async (v) => {
      const res = await s.git(a.repoPath, 'bisect', { action: 'start', rev: String(v.bad).trim() || 'HEAD' });
      let output = res.output;
      if (String(v.good).trim()) {
        const res2 = await s.git(a.repoPath, 'bisect', { action: 'good', rev: String(v.good).trim() });
        output += `\n${res2.output}`;
      }
      showInfoModal('Git Bisect started', output || 'Bisect started. Check out commits and mark them good or bad from the Command Palette.');
    },
  }).catch(() => null);
}

export async function showRepoInfoAction(): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  try {
    const info = await window.atlas.git.invoke(a.repoPath, 'getRepoInfo', undefined) as unknown as {
      path?: string; gitDir?: string; commonDir?: string; bare?: boolean; shallow?: boolean; isWorktree?: boolean; gitVersion?: string;
      objectFormat?: string; headRef?: string; headSha?: string; worktreeCount?: number; remotes?: { name: string; url: string; direction: string }[];
      config?: { userName?: string | null; userEmail?: string | null; hooksPath?: string | null };
    };
    const p = s.repoStates[a.repoPath] ?? a.snap;
    const lines = [
      `Repository: ${p.name}`,
      `Path: ${info.path ?? a.repoPath}`,
      `Git directory: ${info.gitDir ?? p.gitDir}`,
      `Common directory: ${info.commonDir ?? p.commonDir}`,
      `HEAD: ${info.headRef || (p.head.type === 'detached' ? `detached @ ${shortSha(p.head.sha)}` : p.head.type === 'unborn' ? 'unborn branch' : 'HEAD')} ${info.headSha ? shortSha(info.headSha) : ''}`.trim(),
      `Bare: ${info.bare ? 'yes' : 'no'} · Shallow: ${info.shallow ? 'yes' : 'no'} · Worktree: ${info.isWorktree ? 'linked worktree' : 'main worktree'} (${info.worktreeCount ?? p.worktrees.length} total)`,
      `Git version: ${info.gitVersion || s.bootInfo?.gitVersion || 'unknown'}`,
      `Object format: ${info.objectFormat ?? 'sha1'}`,
      `User: ${info.config?.userName || '(not set)'} <${info.config?.userEmail || '(not set)'}>`,
      `Hooks path: ${info.config?.hooksPath || p.hooksPath || '.git/hooks (default)'}`,
      `Remotes: ${(info.remotes ?? []).filter((r) => r.direction.includes('fetch')).map((r) => `${r.name} → ${r.url}`).join(', ') || '(none)'}`,
      `LFS: ${p.lfs.available ? `available${p.lfs.version ? ` (${p.lfs.version})` : ''}` : 'git-lfs not available'}`,
    ];
    showInfoModal(`Repository info — ${p.name}`, lines.join('\n'));
  } catch (err) {
    s.toast('error', 'Could not read repository info', (err as { message?: string }).message ?? String(err));
  }
}

export async function runMaintenanceAction(action: 'gc' | 'fsck'): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const run = async (): Promise<void> => {
    const taskId = `maintenance-${a.repoPath}`;
    s.setProgress({ taskId, label: action === 'gc' ? 'Running Git maintenance…' : 'Checking repository integrity…' });
    try {
      const res = await s.git(a.repoPath, 'runMaintenance', { action }, { silent: true });
      showInfoModal(action === 'gc' ? 'Git maintenance complete' : 'Repository integrity check', res.output || 'Completed without warnings.');
    } catch (err) {
      s.toast('error', action === 'gc' ? 'Git maintenance failed' : 'Integrity check failed', (err as { message?: string }).message ?? String(err));
    } finally {
      s.setProgress({ taskId, label: '', done: true });
    }
  };
  if (action === 'gc') {
    const ok = await s.confirmDialog({
      title: 'Run Git garbage collection (git gc)?', confirmLabel: 'Run git gc',
      message: 'Packs loose objects and runs a full safe Git garbage collection. It never changes your files, branches or commit history.',
      onConfirm: run,
    });
    void ok;
  } else {
    await run();
  }
}

export function showInfoModal(title: string, text: string): void {
  useApp.getState().openCustomModal('info', { title, text });
}

/** Opens a plain interactive shell tab in the repository's folder (not an agent run or worktree). */
export async function openTerminalTab(repoPath?: string): Promise<void> {
  const s = useApp.getState();
  const a = activeRepo();
  const target = repoPath || a?.repoPath || '';
  if (!target) { s.toast('info', 'Open a repository first', 'Terminals open in the folder of the active repository.'); return; }
  try {
    const sess = await window.atlas.agents.invoke('createTerminal', { repoPath: target });
    s.updateAgentSession(sess);
    s.setTerminal(true, sess.id);
  } catch (err) {
    const e = err as { message?: string; stderr?: string };
    s.toast('error', 'Could not open terminal', `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.split('\n').slice(0, 4).join('\n')}` : ''}`);
  }
}

// ---------- AI helpers ----------

export async function ensureAiReady(): Promise<boolean> {
  const s = useApp.getState();
  const provider = s.aiProviders.find((p) => p.id === s.prefs.ai.activeProviderId && p.configured);
  if (!s.prefs.ai.enabled || !provider) {
    const go = await s.confirmDialog({
      title: 'AI is not configured', confirmLabel: 'Set up AI provider', cancelLabel: 'Not now',
      message: 'Atlas AI is bring-your-own-key and account-free. Choose a provider (OpenAI, Anthropic, OpenCode Go/Console, Gemini, local Ollama or any OpenAI-compatible endpoint) and paste your own API key — no AtlasGit login is needed (OpenCode Go uses your existing Console subscription key).',
      details: ['Click "Set up AI provider" to open the Add AI Provider dialog and enter your API key.', 'No AI request is ever made until you configure a provider and confirm an action.'],
      onConfirm: () => { /* preferences + provider dialog open after this dialog resolves */ },
    });
    if (go) { s.setPreferencesOpen(true, 'AI'); s.requestAiSetup(); }
    return false;
  }
  return true;
}

export function aiFeatureGroup(feature: string): string {
  if (['commit-message', 'commit-composer', 'recompose-commits'].includes(feature)) return 'commit';
  if (['explain-commit', 'explain-commits', 'explain-branch', 'explain-working', 'explain-file', 'code-review', 'pre-commit-review', 'changelog'].includes(feature)) return 'explain';
  if (feature === 'conflict-resolution') return 'conflict';
  if (feature === 'pr-title' || feature === 'pr-description') return 'pr';
  if (feature === 'stash-message') return 'stash';
  if (['repo-brief', 'standup-summary', 'copilot-chat', 'command-plan'].includes(feature)) return 'copilot';
  return 'custom';
}

export async function confirmAiSend(summary: string, feature?: string): Promise<boolean> {
  const s = useApp.getState();
  if (!s.prefs.ai.confirmBeforeSend) return true;
  const ai = s.prefs.ai;
  const group = feature ? aiFeatureGroup(feature) : '';
  const routedId = (group && ai.featureProviders?.[group]) || '';
  const targetId = routedId || ai.activeProviderId;
  const provider = s.aiProviders.find((p) => p.id === targetId);
  const routeNote = routedId && routedId !== ai.activeProviderId ? ' — routed for this feature group' : '';
  return s.confirmDialog({
    title: 'Send this content to your AI provider?', confirmLabel: 'Send to AI', cancelLabel: 'Cancel',
    message: summary,
    details: [`Provider: ${provider?.label ?? 'configured provider'}${provider?.model ? ` (${provider.model})` : ''}${routeNote}`, ai.redactSecrets ? 'Secret redaction is enabled for this request.' : 'Secret redaction is OFF. Avoid sending credentials or sensitive data.', 'The response is shown for review first; AtlasGit never commits, merges or writes files automatically.'],
    onConfirm: () => { /* caller proceeds to send */ },
  });
}

export async function explainAction(feature: 'explain-commit' | 'explain-branch' | 'explain-working' | 'code-review' | 'changelog', payload: Record<string, unknown>, title: string): Promise<void> {
  if (!(await ensureAiReady())) return;
  const a = requireRepo();
  if (!a) return;
  const what = feature === 'explain-commit' ? `the commit message and diff of ${shortSha(String(payload.sha ?? ''))}` : feature === 'explain-working' ? 'your uncommitted working-directory diff' : feature === 'explain-branch' ? `the commits and diff of branch "${String(payload.branch ?? '')}"` : feature === 'code-review' ? 'the selected diff' : 'the selected commit range';
  if (!(await confirmAiSend(`Send ${what} to your AI provider?`, feature))) return;
  const s = useApp.getState();
  try {
    const res = await window.atlas.ai.invoke('generate', { feature, repoPath: a.repoPath, payload });
    s.openCustomModal('ai-result', { title, text: res.text, feature, repoPath: a.repoPath, payload });
  } catch (err) {
    s.toast('error', 'AI request failed', (err as { message?: string }).message ?? String(err));
  }
}

export async function composeCommitsAction(): Promise<void> {
  if (!(await ensureAiReady())) return;
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  if (a.snap.files.length === 0) { s.toast('info', 'Nothing to compose', 'Make some working-directory changes first.'); return; }
  if (!(await confirmAiSend('Send the changed file list and working diff to your AI provider to propose logical commit groups?', 'commit-composer'))) return;
  try {
    const res = await window.atlas.ai.invoke('composeCommits', { repoPath: a.repoPath });
    s.openCustomModal('composer', { groups: res.groups, repoPath: a.repoPath });
  } catch (err) {
    s.toast('error', 'AI commit planner failed', (err as { message?: string }).message ?? String(err));
  }
}

export async function generateCommitMessageAction(repoPath: string, onResult: (summary: string, body: string) => void): Promise<void> {
  if (!(await ensureAiReady())) return;
  const s = useApp.getState();
  const snap = s.repoStates[repoPath];
  if (!snap?.files.some((f) => f.staged || f.conflicted)) {
    s.toast('info', 'Stage changes first', 'AI commit messages are generated from the staged diff.');
    return;
  }
  if (!(await confirmAiSend('Send the staged diff to your AI provider to draft a commit message?', 'commit-message'))) return;
  try {
    const res = await window.atlas.ai.invoke('generate', { feature: 'commit-message', repoPath, payload: {} });
    const lines = res.text.trim().split(/\r?\n/);
    let summary = lines[0]?.replace(/^["'`]+|["'`]+$/g, '').trim() ?? '';
    if (summary.length > 120) summary = summary.slice(0, 117) + '…';
    const body = lines.slice(1).join('\n').trim();
    onResult(summary, body);
    s.notify('success', t('Commit message drafted'), t('Review and edit it before committing.'));
  } catch (err) {
    s.notify('error', t('AI commit message failed'), (err as { message?: string }).message ?? String(err));
  }
}

export async function preCommitReviewAction(): Promise<void> {
  if (!(await ensureAiReady())) return;
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  if (!a.snap.files.some((f) => f.staged || f.conflicted)) {
    s.toast('info', 'Stage changes first', 'Pre-commit review looks only at staged changes.');
    return;
  }
  if (!(await confirmAiSend('Send the staged diff to your AI provider for a pre-commit review?', 'pre-commit-review'))) return;
  try {
    const res = await window.atlas.ai.invoke('generate', { feature: 'pre-commit-review', repoPath: a.repoPath, payload: {} });
    s.openCustomModal('ai-result', { title: 'AI pre-commit review', text: res.text, feature: 'pre-commit-review', repoPath: a.repoPath, payload: {} });
  } catch (err) {
    s.notify('error', t('AI pre-commit review failed'), (err as { message?: string }).message ?? String(err));
  }
}

export async function explainFileAction(path: string, rev?: string, repoPathOverride?: string): Promise<void> {
  if (!(await ensureAiReady())) return;
  const repoPath = repoPathOverride || requireRepo()?.repoPath;
  if (!repoPath) return;
  if (!(await confirmAiSend(`Send the history, diff and content of ${path} to your AI provider for an explanation?`, 'explain-file'))) return;
  const s = useApp.getState();
  try {
    const payload: Record<string, unknown> = { path };
    if (rev) payload.rev = rev;
    const res = await window.atlas.ai.invoke('generate', { feature: 'explain-file', repoPath, payload });
    s.openCustomModal('ai-result', { title: `Summarize ${path}`, text: res.text, feature: 'explain-file', repoPath, payload });
  } catch (err) {
    s.notify('error', t('AI file explanation failed'), (err as { message?: string }).message ?? String(err));
  }
}

export async function suggestBranchNameAction(startPoint?: string): Promise<void> {
  if (!(await ensureAiReady())) return;
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const values = await s.openForm({
    title: 'Suggest Branch Name with AI', submitLabel: 'Suggest name', size: 'sm',
    description: 'Describe what the branch will do, or leave it empty to base the suggestion on your current working changes.',
    fields: [{ name: 'description', label: 'What is this branch for? (optional)', type: 'textarea', rows: 2, value: '', placeholder: 'e.g. Add OAuth login flow for GitHub users' }],
    onSubmit: async () => {},
  }).catch(() => null);
  if (!values) return;
  const description = String(values.description ?? '').trim();
  if (!(await confirmAiSend(description ? 'Send this branch description to your AI provider to suggest a branch name?' : 'Send your working-directory changes to your AI provider to suggest a branch name?', 'branch-name'))) return;
  try {
    const res = await window.atlas.ai.invoke('generate', { feature: 'branch-name', repoPath: a.repoPath, payload: { description } });
    const suggested = res.text.trim();
    if (!suggested) throw new Error('The AI did not return a branch name.');
    s.notify('success', t('Branch name suggested'), suggested);
    await createBranchAction(startPoint ?? a.snap.head.sha, suggested);
  } catch (err) {
    s.notify('error', t('AI branch name failed'), (err as { message?: string }).message ?? String(err));
  }
}

export async function generateGitignoreAction(): Promise<void> {
  if (!(await ensureAiReady())) return;
  const a = requireRepo();
  if (!a) return;
  if (!(await confirmAiSend('Send the repository root file list and manifest hints to your AI provider to draft a .gitignore?', 'gitignore'))) return;
  const s = useApp.getState();
  try {
    const res = await window.atlas.ai.invoke('generate', { feature: 'gitignore', repoPath: a.repoPath, payload: {} });
    s.openCustomModal('ai-result', { title: 'AI .gitignore suggestion', text: res.text, feature: 'gitignore', repoPath: a.repoPath, payload: {}, info: 'Review and edit the suggested .gitignore, then use "Apply to .gitignore" to write it. Nothing is staged or committed automatically.' });
  } catch (err) {
    s.notify('error', t('AI .gitignore generation failed'), (err as { message?: string }).message ?? String(err));
  }
}

export async function stashMessageAiAction(message: string, apply: (message: string) => void): Promise<void> {
  if (!(await ensureAiReady())) return;
  const a = requireRepo();
  if (!a) return;
  if (!(await confirmAiSend('Send the working-directory diff to your AI provider to draft a stash message?', 'stash-message'))) return;
  const s = useApp.getState();
  try {
    const res = await window.atlas.ai.invoke('generate', { feature: 'stash-message', repoPath: a.repoPath, payload: {} });
    apply(res.text.trim().slice(0, 80));
    void message;
  } catch (err) {
    s.toast('error', 'AI stash message failed', (err as { message?: string }).message ?? String(err));
  }
}

export async function openPullRequestDetail(providerId: string, repoFullName: string, number: number, title: string): Promise<void> {
  useApp.getState().newTab('pull-requests', { title: `PR #${number}`, data: { providerId, repoFullName, number, title } });
}

export async function openIssueDetail(providerId: string, project: string, key: string, title: string): Promise<void> {
  useApp.getState().newTab('issues', { title: `Issue ${key}`, data: { providerId, project, key, title } });
}

export async function copyText(text: string, label = 'Copied'): Promise<void> {
  await window.atlas.app.clipboardWrite(text);
  useApp.getState().toast('success', label, text.length > 90 ? `${text.slice(0, 90)}…` : text);
}

export async function explainCommitsAction(shas: string[]): Promise<void> {
  if (!shas.length) return;
  if (!(await ensureAiReady())) return;
  const sorted = [...shas];
  if (!(await confirmAiSend(`Send ${sorted.length} commit${sorted.length === 1 ? '' : 's'} (messages and diffs) to your AI provider for an explanation?`, 'explain-commits'))) return;
  const s = useApp.getState();
  const a = requireRepo();
  if (!a) return;
  try {
    const res = await window.atlas.ai.invoke('generate', { feature: 'explain-commits', repoPath: a.repoPath, payload: { shas: sorted } });
    s.openCustomModal('ai-result', {
      title: sorted.length === 1 ? `Summarize commit ${shortSha(sorted[0])}` : `Summarize ${sorted.length} commits`,
      text: res.text, feature: 'explain-commits', repoPath: a.repoPath, payload: { shas: sorted },
    });
  } catch (err) {
    s.toast('error', 'AI summary failed', (err as { message?: string }).message ?? String(err));
  }
}

export async function recomposeCommitsAction(shas: string[]): Promise<void> {
  if (!shas.length) return;
  if (!(await ensureAiReady())) return;
  const a = requireRepo();
  if (!a) return;
  if (!(await confirmAiSend(`Send ${shas.length} commit${shas.length === 1 ? '' : 's'} (messages and diffs) to your AI provider to propose a cleaner commit structure? AI never changes code; Git rewrites history only after you review and approve the plan.`, 'recompose-commits'))) return;
  const s = useApp.getState();
  s.toast('info', 'Recomposing commits with AI', 'Review the proposed commit structure before applying.');
  try {
    const res = await window.atlas.ai.invoke('recomposePreview', { repoPath: a.repoPath, shas });
    s.openCustomModal('composer', { mode: 'recompose', groups: res.groups, shas: res.shas, repoPath: a.repoPath });
  } catch (err) {
    s.toast('error', 'AI recompose failed', (err as { message?: string }).message ?? String(err));
  }
}

// ---------- Atlas AI (lifecycle assistant) ----------

async function runCopilotTask(title: string, feature: AiFeature, payload: Record<string, unknown>, summary: string): Promise<void> {
  if (!(await ensureAiReady())) return;
  const a = requireRepo();
  if (!a) return;
  if (!(await confirmAiSend(summary, feature))) return;
  const s = useApp.getState();
  s.openCopilot('guide');
  s.setCopilotResult(null);
  s.setCopilotBusy(title);
  try {
    const res = await window.atlas.ai.invoke('generate', { feature, repoPath: a.repoPath, payload });
    s.setCopilotResult({ title, text: res.text, feature, model: res.model, ts: Date.now() });
  } catch (err) {
    s.toast('error', `${title} failed`, (err as { message?: string }).message ?? String(err));
  } finally {
    s.setCopilotBusy('');
  }
}

export async function repoBriefAction(): Promise<void> {
  await runCopilotTask(
    'Project brief',
    'repo-brief',
    {},
    'Send the current repository state (branch, uncommitted files, stashes, branches, recent commits and working diff) to your AI provider for a project brief and suggested next steps?',
  );
}

export async function standupSummaryAction(days?: number): Promise<void> {
  if (!(await ensureAiReady())) return;
  const a = requireRepo();
  if (!a) return;
  let windowDays = days;
  if (!windowDays) {
    const values = await useApp.getState().openForm({
      title: 'AI Standup Summary', submitLabel: 'Generate summary', size: 'sm',
      description: 'Summarize your recent commits and in-progress work from real Git history into a status update you can paste into standup.',
      fields: [{
        name: 'days', label: 'Time window', type: 'select', value: '7',
        options: [
          { label: 'Today (last 1 day)', value: '1' },
          { label: 'Last 3 days', value: '3' },
          { label: 'Last 7 days', value: '7' },
          { label: 'Last 14 days', value: '14' },
        ],
      }],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!values) return;
    windowDays = Number(values.days) || 7;
  }
  await runCopilotTask(
    `Standup summary (last ${windowDays} day${windowDays === 1 ? '' : 's'})`,
    'standup-summary',
    { days: windowDays },
    `Send your commits from the last ${windowDays} day(s), current repository state and working diff to your AI provider to draft a standup update?`,
  );
}

export async function prePushReviewAction(): Promise<void> {
  if (!(await ensureAiReady())) return;
  const a = requireRepo();
  if (!a) return;
  const { snap } = a;
  const branch = snap.head.type === 'branch' ? (snap.head.branch ?? '') : '';
  if (!branch) {
    useApp.getState().toast('info', 'Detached HEAD', 'Check out a local branch before reviewing changes to push.');
    return;
  }
  const upstream = snap.head.upstream && snap.head.upstream !== branch ? snap.head.upstream : '';
  const remoteDefault = ['origin/main', 'origin/master', 'main', 'master'].find((n) => n !== branch && snap.branches.some((b) => b.name === n)) ?? '';
  const base = upstream || remoteDefault;
  if (!base) {
    useApp.getState().toast('info', 'No base branch found', 'Set an upstream for this branch (or create a main/master branch) so the AI can compare what will be pushed.');
    return;
  }
  await runCopilotTask(
    `Pre-push review: ${branch} → ${base}`,
    'code-review',
    { sourceBranch: branch, targetBranch: base },
    `Send the commits and diff for ${branch} → ${base} to your AI provider to review before pushing?`,
  );
}

export async function changelogAction(): Promise<void> {
  if (!(await ensureAiReady())) return;
  const a = requireRepo();
  if (!a) return;
  const latestTag = a.snap.tags.length ? [...a.snap.tags].map((t) => t.name).sort((x, y) => y.localeCompare(x, undefined, { numeric: true }))[0] : '';
  const values = await useApp.getState().openForm({
    title: 'Generate Changelog with AI', submitLabel: 'Generate changelog', size: 'sm',
    description: 'Generate Markdown release notes from real commits between two refs. Nothing is written or tagged automatically.',
    fields: [
      { name: 'from', label: 'From ref (optional)', value: latestTag, placeholder: latestTag ? latestTag : 'e.g. v1.0.0 — leave empty for full history' },
      { name: 'to', label: 'To ref', value: 'HEAD', placeholder: 'HEAD' },
    ],
    onSubmit: async () => {},
  }).catch(() => null);
  if (!values) return;
  const from = String(values.from ?? '').trim();
  const to = String(values.to ?? '').trim() || 'HEAD';
  await runCopilotTask(
    from ? `Changelog ${from}..${to}` : `Changelog ${to}`,
    'changelog',
    { from, to },
    `Send the commit log for ${from ? `${from}..${to}` : to} to your AI provider to generate Markdown release notes?`,
  );
}

export function openCopilotTab(tab: 'guide' | 'ask' | 'do', opts?: { question?: string }): void {
  const s = useApp.getState();
  s.openCopilot(tab);
  window.setTimeout(() => {
    window.dispatchEvent(new CustomEvent('atlas:copilot-focus', { detail: opts ?? {} }));
    if (opts?.question) window.dispatchEvent(new CustomEvent('atlas:copilot-ask', { detail: { question: opts.question } }));
  }, 60);
}

export async function planCopilotCommand(request: string): Promise<CopilotCommandPlan | null> {
  if (!(await ensureAiReady())) return null;
  const a = requireRepo();
  if (!a) return null;
  if (!(await confirmAiSend(`Send your request “${request.slice(0, 160)}” and the repository state to your AI provider to prepare a Git plan? AI only proposes steps — nothing runs until you approve.`, 'command-plan'))) return null;
  return window.atlas.ai.invoke('planCommand', { repoPath: a.repoPath, request });
}

async function runPlanStep(repoPath: string, step: CopilotCommandStep): Promise<void> {
  const s = useApp.getState();
  switch (step.action) {
    case 'create-branch': {
      const res = await createBranchInRepoAction(repoPath, step.name ?? '', undefined, step.checkout !== false);
      if (!res) throw new Error('Branch creation was cancelled or failed.');
      break;
    }
    case 'checkout-branch': {
      const res = await checkoutBranchInRepoAction(repoPath, step.name ?? '', Boolean(step.fromRemote));
      if (!res) throw new Error('Branch switch was cancelled or failed.');
      break;
    }
    case 'stage-files':
      await s.git(repoPath, 'stage', { paths: step.paths ?? [] }, { silent: true });
      break;
    case 'unstage-files':
      await s.git(repoPath, 'unstage', { paths: step.paths ?? [] }, { silent: true });
      break;
    case 'discard-files':
      await s.git(repoPath, 'discardFiles', { paths: step.paths ?? [], includeUntracked: true }, { silent: true });
      break;
    case 'commit':
      await s.git(repoPath, 'commit', { message: step.message ?? '', description: step.description || undefined }, { silent: true });
      break;
    case 'stash-push':
      await s.git(repoPath, 'stashPush', { message: step.message, includeUntracked: step.includeUntracked !== false }, { silent: true });
      break;
    case 'stash-pop':
      await s.git(repoPath, 'stashApply', { index: step.index ?? 0, pop: true }, { silent: true });
      break;
    case 'pull':
      await s.git(repoPath, 'pull', { mode: step.mode ?? 'ff' }, { silent: true });
      break;
    case 'fetch':
      await s.git(repoPath, 'fetch', { all: true, prune: step.prune !== false }, { silent: true });
      break;
    case 'push': {
      const snap = useApp.getState().repoStates[repoPath];
      const branch = snap?.head.branch;
      if (!branch) throw new Error('No local branch is checked out to push.');
      const remote = snap?.remotes.find((r) => r.name === 'origin')?.name ?? snap?.remotes[0]?.name;
      await s.git(repoPath, 'push', { branch, remote, setUpstream: !snap?.head.upstream || undefined }, { silent: true });
      break;
    }
    case 'create-tag':
      await s.git(repoPath, 'createTag', { name: step.name ?? '', target: 'HEAD', message: step.message, annotated: step.annotated }, { silent: true });
      break;
    case 'undo':
      await s.git(repoPath, 'undo', undefined, { silent: true });
      break;
    case 'redo':
      await s.git(repoPath, 'redo', undefined, { silent: true });
      break;
    default:
      throw new Error(`Unsupported plan step: ${String((step as { action?: string }).action)}`);
  }
}

export async function executeCopilotPlan(repoPath: string, plan: CopilotCommandPlan): Promise<{ ok: boolean; completed: number; error?: string }> {
  let completed = 0;
  for (const step of plan.steps) {
    try {
      await runPlanStep(repoPath, step);
      completed++;
    } catch (err) {
      return { ok: false, completed, error: (err as { message?: string }).message ?? String(err) };
    }
  }
  return { ok: true, completed };
}

export async function stashWithAiMessageAction(): Promise<void> {
  const s = useApp.getState();
  const a = requireRepo();
  if (!a) return;
  if (a.snap.files.length === 0) { s.toast('info', 'Nothing to stash', 'No uncommitted changes in the working directory.'); return; }
  if (!(await ensureAiReady())) return;
  if (!(await confirmAiSend('Send the working-directory diff to your AI provider to draft a stash message?', 'stash-message'))) return;
  try {
    const res = await window.atlas.ai.invoke('generate', { feature: 'stash-message', repoPath: a.repoPath, payload: {} });
    const suggested = res.text.trim().slice(0, 80);
    await s.openForm({
      title: 'Stash Changes (AI message)', submitLabel: 'Stash', size: 'sm',
      description: 'Review or edit the AI-drafted stash message, then stash with real Git.',
      fields: [
        { name: 'message', label: 'Stash message', value: suggested, placeholder: `WIP on ${a.snap.head.branch ?? 'HEAD'}` },
        { name: 'includeUntracked', label: 'Include untracked files', type: 'checkbox', value: true },
        { name: 'keepIndex', label: 'Keep staged changes in the index', type: 'checkbox', value: false },
        { name: 'stagedOnly', label: 'Stash staged changes only (--staged)', type: 'checkbox', value: false },
      ],
      onSubmit: async (v) => {
        await s.git(a.repoPath, 'stashPush', { message: String(v.message), includeUntracked: Boolean(v.includeUntracked), keepIndex: Boolean(v.keepIndex), stagedOnly: Boolean(v.stagedOnly) });
        s.toast('success', 'Changes stashed', String(v.message) || 'AI stash message applied');
      },
    });
  } catch (err) {
    s.toast('error', 'AI stash message failed', (err as { message?: string }).message ?? String(err));
  }
}

export type { DiffSource, TabSelection, GitCommand };
