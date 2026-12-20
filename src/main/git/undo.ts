import type { UndoState } from '../../shared/types';
import type { GitRunner } from './runner';
import { validateRepo, getRepoSnapshot, type ValidatedRepo } from './repository';
import type { Store } from '../db/store';

export interface RefSnapshot {
  head:
    | { type: 'branch'; branch: string }
    | { type: 'detached'; sha: string }
    | { type: 'unborn'; branch?: string };
  headSha?: string;
  branches: Record<string, string>;
  tags: Record<string, string>;
}

const READ_ENV = { GIT_OPTIONAL_LOCKS: '0' };

export async function captureRefs(runner: GitRunner, repoPath: string): Promise<RefSnapshot> {
  const v = await validateRepo(runner, repoPath);
  const refsOut = (await runner.run(v.path, ['for-each-ref', '--format=%(refname)%00%(objectname)', 'refs/heads', 'refs/tags'], { env: READ_ENV })).stdout;
  const branches: Record<string, string> = {};
  const tags: Record<string, string> = {};
  for (const line of refsOut.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [ref, sha] = line.split('\0');
    if (!ref || !sha) continue;
    if (ref.startsWith('refs/heads/')) branches[ref] = sha;
    else if (ref.startsWith('refs/tags/')) tags[ref] = sha;
  }
  let headSha: string | undefined;
  try {
    headSha = (await runner.text(v.path, ['rev-parse', '--verify', '--quiet', 'HEAD'], { env: READ_ENV })).trim() || undefined;
  } catch {
    headSha = undefined;
  }
  let head: RefSnapshot['head'];
  const sym = await runner.run(v.path, ['symbolic-ref', '--quiet', 'HEAD'], { env: READ_ENV, allowExitCodes: [0, 1, 128] });
  if (sym.exitCode === 0 && sym.stdout.trim()) {
    const branch = sym.stdout.trim().replace(/^refs\/heads\//, '');
    head = headSha ? { type: 'branch', branch } : { type: 'unborn', branch };
  } else {
    head = headSha ? { type: 'detached', sha: headSha } : { type: 'unborn' };
  }
  return { head, headSha, branches, tags };
}

async function restoreRefIfDifferent(runner: GitRunner, v: ValidatedRepo, ref: string, sha: string): Promise<void> {
  try {
    const cur = (await runner.text(v.path, ['rev-parse', '--verify', '--quiet', ref], { env: READ_ENV })).trim();
    if (cur === sha) return;
  } catch {
    /* missing -> create */
  }
  await runner.run(v.path, ['update-ref', ref, sha]);
}

export async function applyRefSnapshot(runner: GitRunner, repoPath: string, snap: RefSnapshot, mode: 'hard' | 'soft'): Promise<string | undefined> {
  const v = await validateRepo(runner, repoPath);
  const before = await getRepoSnapshot(runner, v.path, v);
  let backupStashMessage: string | undefined;

  if (mode === 'hard' && before.files.length > 0) {
    backupStashMessage = `atlasgit: safety backup before undo (${new Date().toISOString()})`;
    await runner.run(v.path, ['stash', 'push', '--include-untracked', '-m', backupStashMessage], { env: { GIT_EDITOR: 'true' } });
  }

  const curSym = await runner.run(v.path, ['symbolic-ref', '--quiet', 'HEAD'], { env: READ_ENV, allowExitCodes: [0, 1, 128] });
  const curBranch = curSym.exitCode === 0 ? curSym.stdout.trim().replace(/^refs\/heads\//, '') : null;
  const targetSha = snap.headSha;

  if (snap.head.type === 'branch' || snap.head.type === 'unborn') {
    const targetBranch = snap.head.branch;
    if (targetBranch) {
      if (curBranch !== targetBranch) {
        // Move HEAD to the target branch name without running checkout hooks on a dirty tree.
        await runner.run(v.path, ['symbolic-ref', 'HEAD', `refs/heads/${targetBranch}`]);
      }
      if (snap.head.type === 'branch' && targetSha) {
        const ref = `refs/heads/${targetBranch}`;
        if (mode === 'hard') await runner.run(v.path, ['reset', '--hard', targetSha]);
        else await runner.run(v.path, ['reset', '--soft', targetSha]);
        // Ensure the branch ref really is the recorded SHA (reset --soft moved it).
        await runner.run(v.path, ['update-ref', ref, targetSha]);
      } else if (snap.head.type === 'unborn') {
        // Undo back to an unborn branch: remove the branch ref while HEAD stays symbolic to it.
        const ref = `refs/heads/${targetBranch}`;
        await runner.run(v.path, ['update-ref', '-d', ref], { allowExitCodes: [0, 1, 128] });
        if (targetBranch === curBranch) {
          /* HEAD now points at an unborn branch */
        }
      }
    }
  } else if (snap.head.type === 'detached' && snap.head.sha) {
    // Detach HEAD at the recorded commit without touching refs.
    await runner.run(v.path, ['update-ref', '--no-deref', 'HEAD', snap.head.sha]);
    if (mode === 'hard') await runner.run(v.path, ['reset', '--hard', snap.head.sha]);
    else await runner.run(v.path, ['reset', '--soft', snap.head.sha], { allowExitCodes: [0, 1, 128] });
  }

  // Restore / delete local branches (full refs in snapshot).
  const nowRefsOut = (await runner.run(v.path, ['for-each-ref', '--format=%(refname)', 'refs/heads'], { env: READ_ENV })).stdout;
  const nowBranches = nowRefsOut.split(/\r?\n/).filter((r) => r.startsWith('refs/heads/'));
  for (const ref of nowBranches) {
    if (!(ref in snap.branches)) {
      await runner.run(v.path, ['update-ref', '-d', ref]);
    }
  }
  for (const [ref, sha] of Object.entries(snap.branches)) {
    await restoreRefIfDifferent(runner, v, ref, sha);
  }

  // Restore / delete tags.
  const nowTags = (await runner.run(v.path, ['for-each-ref', '--format=%(refname)', 'refs/tags'], { env: READ_ENV })).stdout.split(/\r?\n/).filter((r) => r.startsWith('refs/tags/'));
  for (const ref of nowTags) {
    if (!(ref in snap.tags)) await runner.run(v.path, ['update-ref', '-d', ref]);
  }
  for (const [ref, sha] of Object.entries(snap.tags)) {
    await restoreRefIfDifferent(runner, v, ref, sha);
  }

  if (mode === 'hard' && snap.head.type === 'unborn') {
    // Nothing more to restore; staged entries from the undo target remain if any.
  }
  return backupStashMessage;
}

export class UndoManager {
  constructor(private readonly runner: GitRunner, private readonly store: Store) {}

  async record(repoPath: string, label: string, kind: string, before: RefSnapshot, headMode: 'hard' | 'soft' = 'hard'): Promise<void> {
    const after = await captureRefs(this.runner, repoPath);
    const comparable = (s: RefSnapshot): string => JSON.stringify({ head: s.head, branches: s.branches, tags: s.tags });
    if (comparable(before) === comparable(after)) return;
    this.store.addUndoEntry({ repoPath, label, kind, before, after, headMode });
  }

  async undo(repoPath: string): Promise<{ label: string; backupStash?: string }> {
    const row = this.store.getUndoTop(repoPath);
    if (!row) throw new Error('Nothing to undo');
    const before = JSON.parse(row.before) as RefSnapshot;
    const backup = await applyRefSnapshot(this.runner, repoPath, before, row.head_mode === 'soft' ? 'soft' : 'hard');
    this.store.markUndone(row.id, true);
    return { label: row.label, backupStash: backup };
  }

  async redo(repoPath: string): Promise<{ label: string; backupStash?: string }> {
    const row = this.store.getRedoTop(repoPath);
    if (!row) throw new Error('Nothing to redo');
    const after = JSON.parse(row.after) as RefSnapshot;
    const backup = await applyRefSnapshot(this.runner, repoPath, after, row.head_mode === 'soft' ? 'hard' : 'hard');
    this.store.markUndone(row.id, false);
    return { label: row.label, backupStash: backup };
  }

  getState(repoPath: string): UndoState {
    const undo = this.store.getUndoTop(repoPath);
    const redo = this.store.getRedoTop(repoPath);
    return { canUndo: Boolean(undo), canRedo: Boolean(redo), undoLabel: undo?.label, redoLabel: redo?.label };
  }
}
