import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, normalize, resolve } from 'node:path';
import type {
  BranchCreateOptions, CloneOptions, CommitOptions, DiffSource, GitArgs, GitCallMap, GitCommand, GitResult,
  GraphOptions, InitOptions, InteractiveRebasePlan, MergeOptions, RebaseOptions, RemoteOptions, RepoSnapshot,
  ResetOptions, StashOptions, TagOptions, UndoState, KnownRepo,
} from '../../shared/types';
import { LICENSE_TEMPLATES } from '../../shared/defaults';
import type { Store } from '../db/store';
import { GitError, GitRunner } from './runner';
import {
  deriveOperation, getRepoSnapshot, parsePorcelainV2, validateRepo, type ValidatedRepo,
} from './repository';
import { getCommitDetails, getGraph } from './graph';
import { compareRefs, getBlame, getDiff, getFileAtRevision, getFileHistory, getReflog, readWorkingFile, resolveRepoPath } from './diff';
import {
  buildCommitMessage, createCommit, createFile, deleteFile, discardAll, discardFiles, discardHunk, readEditorFile, saveFileContent,
  stageHunk, stagePaths, unstagePaths,
} from './staging';
import {
  abortOperation, addRemote, checkout, cherryPick, continueOperation, createBranch, deleteBranch, deleteRemoteBranch,
  fetchRemote, mergeBranch, pruneRemotes, pullBranch, pushBranch, rebaseBranch, removeRemote, renameBranch, renameRemote,
  resetTo, resolveCommit, revertCommit, setRemoteUrl, setUpstream, skipOperation,
} from './branching';
import { stashApply, stashBranch, stashDrop, stashPush, createTag, deleteTag, pushTag, pushTags } from './stash-tags';
import {
  addNote, addWorktree, applyPatch, bisectAction, createHook, createPatch, getBisectState, getCherry, getConfig,
  getGitStatus, getHooks, getNote, getReleaseNotes, getShortlog, getShow, getBisectState as readBisectState,
  lfsAction, lockWorktree, pruneWorktrees, removeNote, removeWorktree, restorePaths, setConfig, submoduleAction,
  unsetConfig,
} from './advanced';
import { cleanupRebasePlan, getInteractiveRebasePlan, runInteractiveRebase } from './rebase';
import {
  abortGitflow, finishGitflow, getGitflowStatus, initGitflow, saveGitflowConfig, startGitflow,
} from './gitflow';
import { applyChoiceToWorkingText, getConflictFile, resolveBinaryConflict, resolveConflict } from './conflict';
import { captureRefs, UndoManager, type RefSnapshot } from './undo';

export interface GitServiceDeps {
  store: Store;
  getGitPath: () => string;
  onChanged?: (repoPath: string, operation: string, snapshot: RepoSnapshot) => void;
  onLog?: (level: 'info' | 'warn' | 'error', message: string, detail?: string) => void;
  openPath?: (absPath: string) => Promise<string>;
}

interface PendingUndo {
  before: RefSnapshot;
  label: string;
  kind: string;
  headMode: 'hard' | 'soft';
}

function quoteArg(arg: string): string {
  if (/^[A-Za-z0-9_./:=+-]+$/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function parseCommandLine(cmd: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < cmd.length; i += 1) {
    const ch = cmd[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === '\\' && quote === '"' && i + 1 < cmd.length && cmd[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else cur += ch;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur);
        cur = '';
      }
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function spawnDetached(command: string, args: string[], cwd: string): void {
  const lower = command.toLowerCase();
  const isBatch = process.platform === 'win32' && (lower.endsWith('.cmd') || lower.endsWith('.bat'));
  let child;
  if (isBatch) {
    const line = [command, ...args].map(quoteArg).join(' ');
    child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { cwd, detached: true, stdio: 'ignore', windowsHide: false });
  } else {
    child = spawn(command, args, { cwd, detached: true, stdio: 'ignore', windowsHide: false });
  }
  child.on('error', () => undefined);
  child.unref();
}

export class GitService {
  readonly runner: GitRunner;
  readonly undo: UndoManager;

  constructor(private readonly deps: GitServiceDeps) {
    this.runner = new GitRunner(deps.getGitPath);
    this.undo = new UndoManager(this.runner, deps.store);
  }

  private log(level: 'info' | 'warn' | 'error', message: string, err?: unknown): void {
    if (err instanceof GitError) {
      this.deps.onLog?.(level, message, `${err.command} ${err.args.map((a) => (a.length > 80 ? `${a.slice(0, 80)}…` : a)).join(' ')}\n${err.stderr || err.message}`);
    } else if (err) {
      this.deps.onLog?.(level, message, err instanceof Error ? err.stack || err.message : String(err));
    } else {
      this.deps.onLog?.(level, message);
    }
  }

  async snapshot(repoPath: string, preValidated?: ValidatedRepo): Promise<RepoSnapshot> {
    const snap = await getRepoSnapshot(this.runner, repoPath, preValidated);
    try {
      const raw = this.deps.store.getKv(`pinned:${snap.path}`);
      const pinned = raw ? (JSON.parse(raw) as string[]) : [];
      for (const b of snap.branches) if (!b.isRemote) b.isPinned = pinned.includes(b.name);
    } catch {
      /* ignore */
    }
    return snap;
  }

  private emit(snap: RepoSnapshot, operation: string): RepoSnapshot {
    this.deps.store.touchKnownRepo(snap.path, {
      name: snap.name, currentBranch: snap.head.branch, dirty: snap.files.length > 0, ahead: snap.ahead, behind: snap.behind,
      remoteUrl: snap.remotes[0]?.fetchUrl, missing: false,
    });
    this.deps.onChanged?.(snap.path, operation, snap);
    return snap;
  }

  async refresh(repoPath: string, operation = 'refresh'): Promise<RepoSnapshot> {
    const snap = await this.snapshot(repoPath);
    return this.emit(snap, operation);
  }

  private async quietRefresh(repoPath: string, operation: string): Promise<void> {
    try {
      await this.refresh(repoPath, operation);
    } catch {
      /* best effort */
    }
  }

  private pendingUndoKey(repoPath: string): string {
    return `undoPending:${repoPath}`;
  }

  /**
   * Run an undoable mutation and refresh the repository. If Git stops in an in-progress state
   * (conflict, interactive rebase edit stop), the in-progress snapshot is returned instead of an error;
   * genuine failures are rethrown after refreshing.
   */
  private async mutate(
    repoPath: string,
    label: string,
    kind: string,
    headMode: 'hard' | 'soft',
    fn: () => Promise<void>,
    allowInProgress: (import('../../shared/types').OperationState['kind'] | 'conflict')[] = [],
  ): Promise<RepoSnapshot> {
    const key = this.pendingUndoKey(repoPath);
    const existingPending = this.deps.store.getKv(key);
    const before = await captureRefs(this.runner, repoPath).catch(() => null);
    try {
      await fn();
    } catch (err) {
      const snap = await this.snapshot(repoPath).catch(() => null);
      const isGitError = err instanceof GitError && !err.cancelled;
      const conflictNow = Boolean(snap && snap.files.some((f) => f.conflicted));
      const opNow = snap?.operation.kind ?? null;
      const allowed = Boolean(
        snap && isGitError && (
          (opNow !== null && allowInProgress.includes(opNow)) ||
          (conflictNow && allowInProgress.includes('conflict'))
        ),
      );
      if (snap && isGitError && allowed) {
        if (opNow && before && !existingPending) {
          const pending: PendingUndo = { before, label, kind, headMode };
          this.deps.store.setKv(key, JSON.stringify(pending));
        }
        this.emit(snap, label);
        return snap;
      }
      this.log('warn', `${label} failed`, err);
      if (snap) this.emit(snap, `${label} failed`);
      throw err;
    }
    const snap = await this.snapshot(repoPath);
    if (snap.operation.kind && allowInProgress.includes(snap.operation.kind)) {
      // Operation stopped cleanly at a continuation point (e.g., interactive rebase edit).
      if (before && !existingPending) {
        const pending: PendingUndo = { before, label, kind, headMode };
        this.deps.store.setKv(key, JSON.stringify(pending));
      }
      return this.emit(snap, label);
    }
    try {
      let recordBefore: RefSnapshot | null = before;
      if (existingPending) {
        try {
          recordBefore = (JSON.parse(existingPending) as PendingUndo).before;
        } catch {
          recordBefore = before;
        }
      }
      if (recordBefore) await this.undo.record(snap.path, label, kind, recordBefore, headMode);
    } catch (err) {
      this.log('warn', 'Could not record undo entry', err);
    }
    this.deps.store.deleteKv(key);
    cleanupRebasePlan(snap.gitDir);
    return this.emit(snap, label);
  }

  // ---------- Repository discovery / init / clone ----------

  async openRepo(inputPath: string): Promise<RepoSnapshot> {
    const v = await validateRepo(this.runner, inputPath);
    const snap = await this.snapshot(v.path, v);
    this.deps.store.touchKnownRepo(snap.path, {
      name: snap.name, currentBranch: snap.head.branch, dirty: snap.files.length > 0, ahead: snap.ahead, behind: snap.behind,
      remoteUrl: snap.remotes[0]?.fetchUrl, missing: false,
    });
    return snap;
  }

  async refreshKnownRepos(paths?: string[]): Promise<KnownRepo[]> {
    const requested = (paths ?? []).map((p) => String(p).trim()).filter(Boolean);
    const targets = new Map<string, KnownRepo>();
    if (requested.length > 0) {
      // Refresh (and register) only the explicitly requested repositories.
      for (const p of requested) {
        const existing = this.deps.store.getKnownRepo(p);
        targets.set(p, existing ?? { path: p, name: basename(p), bookmark: false, lastOpenedAt: Date.now() });
      }
    } else {
      for (const r of this.deps.store.listKnownRepos()) targets.set(r.path, r);
    }
    const list = [...targets.values()];
    const concurrency = 4;
    let idx = 0;
    const worker = async (): Promise<void> => {
      while (idx < list.length) {
        const current = list[idx];
        idx += 1;
        const base: KnownRepo = { ...current, path: current.path, name: current.name };
        if (!existsSync(base.path)) {
          this.deps.store.touchKnownRepo(base.path, { missing: true });
          continue;
        }
        try {
          const v = await validateRepo(this.runner, base.path);
          const snap = await getRepoSnapshot(this.runner, v.path, v);
          if (snap.path !== base.path) this.deps.store.removeKnownRepo(base.path);
          this.deps.store.touchKnownRepo(snap.path, {
            name: snap.name, alias: base.alias, bookmark: base.bookmark, workspaceId: base.workspaceId,
            currentBranch: snap.head.branch ?? (snap.head.type === 'detached' ? 'detached HEAD' : undefined),
            dirty: snap.files.length > 0, ahead: snap.ahead, behind: snap.behind, remoteUrl: snap.remotes[0]?.fetchUrl, missing: false,
          });
        } catch {
          this.deps.store.touchKnownRepo(base.path, { missing: true });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, list.length)) }, () => worker()));
    return this.deps.store.listKnownRepos();
  }

  async initRepo(opts: InitOptions): Promise<RepoSnapshot> {
    if (!opts.path?.trim()) throw new Error('Repository path is required');
    const target = resolve(opts.path);
    if (existsSync(join(target, '.git'))) throw new Error(`A Git repository already exists at ${target}`);
    mkdirSync(target, { recursive: true });
    const branch = opts.defaultBranch?.trim() || 'main';
    await this.runner.run(target, ['init', '-b', branch], { timeoutMs: 30000 });
    if (opts.lfs) {
      try {
        await this.runner.run(target, ['lfs', 'install', '--local'], { timeoutMs: 30000 });
      } catch (err) {
        throw new Error(`Repository initialized, but Git LFS setup failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    let created = false;
    if (opts.readme) {
      writeFileSync(join(target, 'README.md'), `# ${target.split(/[\\/]/).filter(Boolean).pop() ?? 'Repository'}\n\nProject description.\n`, 'utf8');
      created = true;
    }
    if (opts.gitignoreTemplate) {
      const { GITIGNORE_TEMPLATES } = await import('../../shared/defaults');
      const content = GITIGNORE_TEMPLATES[opts.gitignoreTemplate];
      if (content) {
        writeFileSync(join(target, '.gitignore'), content, 'utf8');
        created = true;
      }
    }
    if (opts.licenseTemplate) {
      const tpl = LICENSE_TEMPLATES[opts.licenseTemplate];
      if (tpl) {
        const profile = this.deps.store.getProfile(this.deps.store.getActiveProfileId());
        let author = profile?.authorName?.trim();
        if (!author) {
          try {
            author = (await this.runner.text(target, ['config', '--global', '--get', 'user.name'])).trim();
          } catch {
            author = '';
          }
        }
        writeFileSync(join(target, 'LICENSE'), tpl.replace(/\{\{author\}\}/g, author || 'Copyright Holder'), 'utf8');
        created = true;
      }
    }
    if (created) {
      try {
        await this.runner.run(target, ['add', '-A'], { timeoutMs: 30000 });
        await this.runner.run(target, ['commit', '-m', 'Initial commit'], { timeoutMs: 30000, env: { GIT_EDITOR: 'true' } });
      } catch (err) {
        this.log('warn', 'Initial commit was not created (check Git identity/hooks)', err);
      }
    }
    const v = await validateRepo(this.runner, target);
    const snap = await this.snapshot(v.path, v);
    this.deps.store.touchKnownRepo(snap.path, { name: snap.name, currentBranch: snap.head.branch, dirty: snap.files.length > 0, missing: false });
    this.deps.onChanged?.(snap.path, 'init', snap);
    return snap;
  }

  async cloneRepo(opts: CloneOptions): Promise<{ path: string; snapshot: RepoSnapshot }> {
    if (!opts.url?.trim()) throw new Error('Repository URL is required');
    if (opts.url.trim().startsWith('-')) throw new Error('Invalid repository URL');
    if (!opts.targetPath?.trim()) throw new Error('Destination path is required');
    const target = resolve(opts.targetPath);
    if (existsSync(target)) {
      const entries = readdirSync(target);
      if (entries.length > 0) throw new Error(`Destination folder is not empty: ${target}`);
    }
    mkdirSync(dirname(target), { recursive: true });
    const args = ['clone'];
    if (opts.shallow) args.push('--depth', String(Math.max(1, opts.depth ?? 1)));
    if (opts.branch?.trim()) args.push('--branch', opts.branch.trim());
    if (opts.sparse) args.push('--sparse');
    args.push('--', opts.url.trim(), target);
    await this.runner.run(dirname(target), args, { timeoutMs: 1800000 });
    if (opts.sparse && opts.sparsePatterns && opts.sparsePatterns.length > 0) {
      await this.runner.run(target, ['sparse-checkout', 'init', '--cone'], { timeoutMs: 60000 });
      await this.runner.run(target, ['sparse-checkout', 'set', ...opts.sparsePatterns], { timeoutMs: 120000 });
    }
    const v = await validateRepo(this.runner, target);
    const snap = await this.snapshot(v.path, v);
    this.deps.store.touchKnownRepo(snap.path, {
      name: snap.name, currentBranch: snap.head.branch, dirty: snap.files.length > 0, ahead: snap.ahead, behind: snap.behind,
      remoteUrl: snap.remotes[0]?.fetchUrl, missing: false,
    });
    this.deps.onChanged?.(snap.path, 'clone', snap);
    return { path: snap.path, snapshot: snap };
  }

  // ---------- External tools ----------

  async openInExternal(args: { tool: 'editor' | 'diff' | 'merge' | 'terminal' | 'default' | 'folder'; path: string; file?: string; rev?: string; otherPath?: string }): Promise<string> {
    const v = await validateRepo(this.runner, args.path);
    const prefs = this.deps.store.getPreferences(this.deps.store.getActiveProfileId());
    const rel = args.file && args.file !== '.' ? args.file : '';
    const abs = rel ? resolveRepoPath(v.path, rel) : v.path;
    if (args.tool === 'default') {
      if (this.deps.openPath) return this.deps.openPath(abs);
      if (process.platform === 'win32') spawnDetached('explorer.exe', [abs], v.path);
      else spawnDetached(process.platform === 'darwin' ? 'open' : 'xdg-open', [abs], v.path);
      return 'Opened in default application';
    }
    if (args.tool === 'folder') {
      if (this.deps.openPath) {
        const isDir = existsSync(abs) && statSync(abs).isDirectory();
        const folder = isDir ? abs : dirname(abs);
        return this.deps.openPath(folder);
      }
      spawnDetached(process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', [existsSync(abs) ? dirname(abs) : v.path], v.path);
      return 'Opened folder';
    }
    if (args.tool === 'terminal') {
      const cwd = rel ? (existsSync(abs) && statSync(abs).isDirectory() ? abs : dirname(abs)) : v.path;
      if (prefs.externalTerminal.trim()) {
        const [cmd, ...rest] = parseCommandLine(prefs.externalTerminal);
        if (!cmd) throw new Error('External terminal command is empty.');
        spawnDetached(cmd, rest, cwd);
        return `Opened ${cmd}`;
      }
      if (process.platform === 'win32') {
        spawnDetached(process.env.ComSpec || 'cmd.exe', ['/K'], cwd);
      } else {
        spawnDetached(process.platform === 'darwin' ? 'open' : 'x-terminal-emulator', process.platform === 'darwin' ? ['-a', 'Terminal', cwd] : [], cwd);
      }
      return 'Opened system terminal';
    }
    if (args.tool === 'editor') {
      if (!prefs.externalEditor.trim()) throw new Error('No external editor configured. Set it in Preferences ▸ Tools & Agents.');
      const [cmd, ...rest] = parseCommandLine(prefs.externalEditor);
      spawnDetached(cmd, [...rest, abs], v.path);
      return `Opened in ${cmd}`;
    }
    if (args.tool === 'merge') {
      const tool = prefs.externalMergeTool.trim();
      if (!tool) throw new Error('No external merge tool configured. Set it in Preferences ▸ Tools & Agents.');
      const [cmd, ...rest] = parseCommandLine(tool);
      const expanded = rest.map((r) => r.replace(/%f/g, abs).replace(/\{file\}/g, abs));
      if (expanded.some((r) => r.includes(abs))) spawnDetached(cmd, expanded, v.path);
      else spawnDetached(cmd, [...expanded, abs], v.path);
      return `Opened in ${cmd}`;
    }
    // diff
    const tool = prefs.externalDiffTool.trim() || prefs.externalMergeTool.trim();
    if (!tool) throw new Error('No external diff tool configured. Set it in Preferences ▸ Tools & Agents.');
    let otherFile = args.otherPath ? resolve(v.path, args.otherPath) : abs;
    let tempFile: string | undefined;
    if (args.rev) {
      const ver = await getFileAtRevision(this.runner, v.path, args.rev, rel);
      // Write temp outside the repository when possible to avoid dirtying status.
      const { tmpdir } = await import('node:os');
      tempFile = join(tmpdir(), `atlasgit-diff-${Date.now()}${args.path.replace(/[\\/]/g, '_')}`);
      writeFileSync(tempFile, ver.content, 'utf8');
      otherFile = tempFile;
    }
    const [cmd, ...rest] = parseCommandLine(tool);
    const expanded = rest.map((r) => r.replace(/%f/g, otherFile).replace(/\{file\}/g, otherFile).replace(/%o/g, abs).replace(/\{other\}/g, abs));
    if (expanded.some((r) => r.includes(otherFile) || r.includes(abs))) spawnDetached(cmd, expanded, v.path);
    else spawnDetached(cmd, [...expanded, otherFile, abs], v.path);
    return `Opened in ${cmd}`;
  }

  // ---------- File content / diffs ----------

  async getDiffForSource(repoPath: string, source: DiffSource): Promise<GitCallMap['getDiff']['result']> {
    return getDiff(this.runner, repoPath, source);
  }

  // ---------- Dispatch ----------

  async invoke<C extends GitCommand>(repoPath: string, command: C, rawArgs: GitArgs<C>): Promise<GitResult<C>> {
    if (repoPath) {
      try {
        repoPath = realpathSync.native(resolve(repoPath));
      } catch {
        /* keep original path so validation produces the proper error */
      }
    }
    const args = rawArgs as unknown;
    switch (command) {
      case 'getState': {
        return (await this.snapshot(repoPath)) as GitResult<C>;
      }
      case 'getStatus': {
        return (await getGitStatus(this.runner, repoPath)) as GitResult<C>;
      }
      case 'getGraph': {
        const snap = await this.snapshot(repoPath);
        const v = await validateRepo(this.runner, snap.path);
        const opts = (args ?? {}) as GraphOptions;
        const data = await getGraph(this.runner, v.path, opts, v);
        if (!data.wip && snap) { /* noop */ }
        // Ensure WIP counts always match the freshest snapshot.
        data.wip.filesChanged = snap.files.length;
        data.wip.operationKind = snap.operation.kind;
        data.wip.parents = snap.head.sha ? [snap.head.sha] : [];
        return data as GitResult<C>;
      }
      case 'getCommitDetails': {
        const a = args as GitCallMap['getCommitDetails']['args'];
        return (await getCommitDetails(this.runner, repoPath, a.sha)) as GitResult<C>;
      }
      case 'gitShow': {
        const a = args as GitCallMap['gitShow']['args'];
        return (await getShow(this.runner, repoPath, a.ref)) as GitResult<C>;
      }
      case 'shortlog': {
        const a = (args ?? {}) as GitCallMap['shortlog']['args'];
        return (await getShortlog(this.runner, repoPath, a)) as GitResult<C>;
      }
      case 'cherry': {
        const a = args as GitCallMap['cherry']['args'];
        return (await getCherry(this.runner, repoPath, a)) as GitResult<C>;
      }
      case 'getReleaseNotes': {
        const a = args as GitCallMap['getReleaseNotes']['args'];
        return (await getReleaseNotes(this.runner, repoPath, a.target)) as GitResult<C>;
      }
      case 'getDiff': {
        const a = args as GitCallMap['getDiff']['args'];
        return (await getDiff(this.runner, repoPath, a.source)) as GitResult<C>;
      }
      case 'getFileContent':
      case 'readEditorFile': {
        const a = args as GitCallMap['readEditorFile']['args'];
        return (await readEditorFile(this.runner, repoPath, a.path, a.rev)) as GitResult<C>;
      }
      case 'writeEditorFile':
      case 'saveFileContent': {
        const a = args as GitCallMap['saveFileContent']['args'];
        await saveFileContent(this.runner, repoPath, a.path, a.content);
        return (await this.refresh(repoPath, 'save-file')) as GitResult<C>;
      }
      case 'getBlame': {
        const a = args as GitCallMap['getBlame']['args'];
        return (await getBlame(this.runner, repoPath, a.path, a.rev)) as GitResult<C>;
      }
      case 'getFileHistory': {
        const a = args as GitCallMap['getFileHistory']['args'];
        return (await getFileHistory(this.runner, repoPath, a.path, a.limit ?? 100)) as GitResult<C>;
      }
      case 'getReflog': {
        const a = (args ?? {}) as GitCallMap['getReflog']['args'];
        return (await getReflog(this.runner, repoPath, a.limit ?? 100)) as GitResult<C>;
      }
      case 'getFileAtRevision': {
        const a = args as GitCallMap['getFileAtRevision']['args'];
        return (await getFileAtRevision(this.runner, repoPath, a.rev, a.path)) as GitResult<C>;
      }
      case 'stage': {
        const a = args as GitCallMap['stage']['args'];
        await stagePaths(this.runner, repoPath, a.paths);
        return (await this.refresh(repoPath, 'stage')) as GitResult<C>;
      }
      case 'unstage': {
        const a = args as GitCallMap['unstage']['args'];
        await unstagePaths(this.runner, repoPath, a.paths, a.resetToHead);
        return (await this.refresh(repoPath, 'unstage')) as GitResult<C>;
      }
      case 'stageAll': {
        const snap = await this.snapshot(repoPath);
        const paths = snap.files.filter((f) => !f.conflicted).map((f) => f.path);
        if (paths.length) await stagePaths(this.runner, repoPath, paths);
        return (await this.refresh(repoPath, 'stage-all')) as GitResult<C>;
      }
      case 'unstageAll': {
        await unstagePaths(this.runner, repoPath, []);
        return (await this.refresh(repoPath, 'unstage-all')) as GitResult<C>;
      }
      case 'stageHunk': {
        const a = args as GitCallMap['stageHunk']['args'];
        await stageHunk(this.runner, repoPath, a);
        return (await this.refresh(repoPath, a.reverse ? 'unstage-hunk' : 'stage-hunk')) as GitResult<C>;
      }
      case 'discardHunk': {
        const a = args as GitCallMap['discardHunk']['args'];
        await discardHunk(this.runner, repoPath, a);
        return (await this.refresh(repoPath, 'discard-hunk')) as GitResult<C>;
      }
      case 'discardFiles': {
        const a = args as GitCallMap['discardFiles']['args'];
        await discardFiles(this.runner, repoPath, a.paths, a.includeUntracked ?? false);
        return (await this.refresh(repoPath, 'discard-files')) as GitResult<C>;
      }
      case 'discardAll': {
        await discardAll(this.runner, repoPath);
        return (await this.refresh(repoPath, 'discard-all')) as GitResult<C>;
      }
      case 'commit': {
        const a = args as CommitOptions;
        buildCommitMessage(a); // validate before capturing undo state
        let sha = '';
        const snap = await this.mutate(repoPath, a.amend ? 'Amend commit' : 'Commit', 'commit', 'soft', async () => {
          const res = await createCommit(this.runner, repoPath, a);
          sha = res.sha;
        });
        return { sha, snapshot: snap } as GitResult<C>;
      }
      case 'createBranch': {
        const a = args as BranchCreateOptions;
        const snap = await this.mutate(repoPath, `Create branch ${a.name}`, 'branch', 'hard', async () => createBranch(this.runner, repoPath, a));
        return snap as GitResult<C>;
      }
      case 'deleteBranch': {
        const a = args as GitCallMap['deleteBranch']['args'];
        if (a.remote) throw new Error('Use deleteRemoteBranch for remote branches');
        const snap = await this.mutate(repoPath, `Delete branch ${a.name}`, 'branch', 'hard', async () => deleteBranch(this.runner, repoPath, a.name, a.force));
        return snap as GitResult<C>;
      }
      case 'renameBranch': {
        const a = args as GitCallMap['renameBranch']['args'];
        const snap = await this.mutate(repoPath, `Rename branch ${a.oldName}`, 'branch', 'hard', async () => renameBranch(this.runner, repoPath, a.oldName, a.newName));
        return snap as GitResult<C>;
      }
      case 'pinBranch': {
        const a = args as GitCallMap['pinBranch']['args'];
        const snap = await this.snapshot(repoPath);
        const key = `pinned:${snap.path}`;
        let pinned: string[] = [];
        try {
          pinned = JSON.parse(this.deps.store.getKv(key) ?? '[]') as string[];
        } catch {
          pinned = [];
        }
        pinned = a.pinned ? [...new Set([...pinned, a.name])] : pinned.filter((n) => n !== a.name);
        this.deps.store.setKv(key, JSON.stringify(pinned));
        return (await this.refresh(repoPath, 'pin-branch')) as GitResult<C>;
      }
      case 'checkout':
      case 'switch': {
        const a = args as GitCallMap['checkout']['args'];
        const snap = await this.mutate(repoPath, `Checkout ${a.target}`, 'checkout', 'hard', async () => checkout(this.runner, repoPath, a.target, a));
        return snap as GitResult<C>;
      }
      case 'setUpstream': {
        const a = args as GitCallMap['setUpstream']['args'];
        const snap = await this.mutate(repoPath, a.upstream ? `Set upstream ${a.upstream}` : 'Unset upstream', 'upstream', 'hard', async () => setUpstream(this.runner, repoPath, a.branch, a.upstream));
        return snap as GitResult<C>;
      }
      case 'merge': {
        const a = args as GitCallMap['merge']['args'];
        const snap = await this.mutate(repoPath, `Merge ${a.branch}`, 'merge', 'hard', async () => mergeBranch(this.runner, repoPath, a.branch, (a.options ?? {}) as MergeOptions), ['merge']);
        return snap as GitResult<C>;
      }
      case 'rebase': {
        const a = args as RebaseOptions;
        const snap = await this.mutate(repoPath, `Rebase onto ${a.onto}`, 'rebase', 'hard', async () => rebaseBranch(this.runner, repoPath, a), ['rebase']);
        return snap as GitResult<C>;
      }
      case 'cherryPick': {
        const a = args as GitCallMap['cherryPick']['args'];
        const snap = await this.mutate(repoPath, `Cherry-pick ${a.shas.length} commit(s)`, 'cherry-pick', 'hard', async () => cherryPick(this.runner, repoPath, a.shas, a.noCommit), ['cherry-pick']);
        return snap as GitResult<C>;
      }
      case 'revert': {
        const a = args as GitCallMap['revert']['args'];
        const snap = await this.mutate(repoPath, `Revert ${a.sha.slice(0, 7)}`, 'revert', 'hard', async () => revertCommit(this.runner, repoPath, a.sha, a.mainline, a.noCommit), ['revert']);
        return snap as GitResult<C>;
      }
      case 'reset': {
        const a = args as ResetOptions;
        const snap = await this.mutate(repoPath, `Reset (${a.mode}) to ${a.target.slice(0, 7)}`, 'reset', 'hard', async () => resetTo(this.runner, repoPath, a));
        return snap as GitResult<C>;
      }
      case 'restore': {
        const a = args as GitCallMap['restore']['args'];
        const label = a.paths.length === 1 ? `Restore ${a.paths[0]} (${a.mode})` : `Restore ${a.paths.length} files (${a.mode})`;
        const snap = await this.mutate(repoPath, label, 'restore', 'hard', async () => restorePaths(this.runner, repoPath, a));
        return snap as GitResult<C>;
      }
      case 'abortOperation': {
        const a = args as GitCallMap['abortOperation']['args'];
        this.deps.store.deleteKv(this.pendingUndoKey(repoPath));
        const snap = await this.mutate(repoPath, `Abort ${a.kind ?? 'operation'}`, 'abort', 'hard', async () => abortOperation(this.runner, repoPath, a.kind ?? undefined));
        return snap as GitResult<C>;
      }
      case 'skipOperation': {
        const a = args as GitCallMap['skipOperation']['args'];
        const snap = await this.mutate(repoPath, `Skip ${a.kind ?? 'operation step'}`, 'skip', 'hard', async () => skipOperation(this.runner, repoPath, a.kind ?? undefined), ['rebase', 'cherry-pick', 'revert']);
        return snap as GitResult<C>;
      }
      case 'continueOperation': {
        const a = args as GitCallMap['continueOperation']['args'];
        const snap = await this.mutate(repoPath, `Continue ${a.kind ?? 'operation'}`, 'continue', 'hard', async () => continueOperation(this.runner, repoPath, a.kind ?? undefined, a.message), ['merge', 'rebase', 'cherry-pick', 'revert']);
        return snap as GitResult<C>;
      }
      case 'getInteractiveRebasePlan': {
        const a = args as GitCallMap['getInteractiveRebasePlan']['args'];
        return (await getInteractiveRebasePlan(this.runner, repoPath, a.upstream, a.onto)) as GitResult<C>;
      }
      case 'runInteractiveRebase': {
        const a = args as InteractiveRebasePlan;
        const snap = await this.mutate(repoPath, 'Interactive rebase', 'rebase', 'hard', async () => runInteractiveRebase(this.runner, repoPath, a), ['rebase']);
        return snap as GitResult<C>;
      }
      case 'stashPush': {
        const a = (args ?? {}) as StashOptions;
        const snap = await this.mutate(repoPath, 'Stash changes', 'stash', 'hard', async () => stashPush(this.runner, repoPath, a));
        return snap as GitResult<C>;
      }
      case 'stashApply': {
        const a = args as GitCallMap['stashApply']['args'];
        const snap = await this.mutate(repoPath, a.pop ? 'Restore stash' : 'Apply stash', 'stash', 'hard', async () => stashApply(this.runner, repoPath, a.index, a.pop), ['conflict']);
        return snap as GitResult<C>;
      }
      case 'stashDrop': {
        const a = args as GitCallMap['stashDrop']['args'];
        const snap = await this.mutate(repoPath, 'Drop stash', 'stash', 'hard', async () => stashDrop(this.runner, repoPath, a.index));
        return snap as GitResult<C>;
      }
      case 'stashBranch': {
        const a = args as GitCallMap['stashBranch']['args'];
        const snap = await this.mutate(repoPath, `Stash to branch ${a.branch}`, 'stash', 'hard', async () => stashBranch(this.runner, repoPath, a.index, a.branch));
        return snap as GitResult<C>;
      }
      case 'createTag': {
        const a = args as TagOptions;
        const snap = await this.mutate(repoPath, `Create tag ${a.name}`, 'tag', 'hard', async () => createTag(this.runner, repoPath, a));
        return snap as GitResult<C>;
      }
      case 'deleteTag': {
        const a = args as GitCallMap['deleteTag']['args'];
        const snap = await this.mutate(repoPath, `Delete tag ${a.name}`, 'tag', 'hard', async () => deleteTag(this.runner, repoPath, a.name, a.remote));
        return snap as GitResult<C>;
      }
      case 'pushTags': {
        const a = args as GitCallMap['pushTags']['args'];
        await pushTags(this.runner, repoPath, a.remote);
        return (await this.refresh(repoPath, 'push-tags')) as GitResult<C>;
      }
      case 'pushTag': {
        const a = args as GitCallMap['pushTag']['args'];
        await pushTag(this.runner, repoPath, a.name, a.remote);
        return (await this.refresh(repoPath, 'push-tag')) as GitResult<C>;
      }
      case 'addRemote': {
        const a = args as RemoteOptions;
        const snap = await this.mutate(repoPath, `Add remote ${a.name}`, 'remote', 'hard', async () => addRemote(this.runner, repoPath, a.name, a.url ?? '', a.pushUrl));
        return snap as GitResult<C>;
      }
      case 'removeRemote': {
        const a = args as GitCallMap['removeRemote']['args'];
        const snap = await this.mutate(repoPath, `Remove remote ${a.name}`, 'remote', 'hard', async () => removeRemote(this.runner, repoPath, a.name));
        return snap as GitResult<C>;
      }
      case 'renameRemote': {
        const a = args as GitCallMap['renameRemote']['args'];
        const snap = await this.mutate(repoPath, `Rename remote ${a.oldName}`, 'remote', 'hard', async () => renameRemote(this.runner, repoPath, a.oldName, a.newName));
        return snap as GitResult<C>;
      }
      case 'setRemoteUrl': {
        const a = args as GitCallMap['setRemoteUrl']['args'];
        const snap = await this.mutate(repoPath, `Update remote ${a.name}`, 'remote', 'hard', async () => setRemoteUrl(this.runner, repoPath, a.name, a.url, a.push));
        return snap as GitResult<C>;
      }
      case 'fetch': {
        const a = (args ?? {}) as GitCallMap['fetch']['args'];
        const summary = await fetchRemote(this.runner, repoPath, a);
        const snapshot = await this.refresh(repoPath, 'fetch');
        return { snapshot, summary } as GitResult<C>;
      }
      case 'pull': {
        const a = args as GitCallMap['pull']['args'];
        const snap = await this.mutate(repoPath, `Pull (${a.mode})`, 'pull', 'hard', async () => pullBranch(this.runner, repoPath, a), ['merge', 'rebase']);
        return snap as GitResult<C>;
      }
      case 'push': {
        const a = args as GitCallMap['push']['args'];
        await pushBranch(this.runner, repoPath, a);
        return (await this.refresh(repoPath, 'push')) as GitResult<C>;
      }
      case 'deleteRemoteBranch': {
        const a = args as GitCallMap['deleteRemoteBranch']['args'];
        await deleteRemoteBranch(this.runner, repoPath, a.remote, a.branch);
        return (await this.refresh(repoPath, 'delete-remote-branch')) as GitResult<C>;
      }
      case 'pruneRemotes': {
        const a = (args ?? {}) as GitCallMap['pruneRemotes']['args'];
        await pruneRemotes(this.runner, repoPath, a.remote);
        return (await this.refresh(repoPath, 'prune')) as GitResult<C>;
      }
      case 'compareRefs': {
        const a = args as GitCallMap['compareRefs']['args'];
        return (await compareRefs(this.runner, repoPath, a.from, a.to)) as GitResult<C>;
      }
      case 'bisect': {
        const a = args as GitCallMap['bisect']['args'];
        if (a.action === 'reset') {
          const res = await bisectAction(this.runner, repoPath, 'reset');
          const snapshot = await this.refresh(repoPath, 'bisect-reset');
          return { snapshot, output: res.output, state: await readBisectState(this.runner, repoPath) } as GitResult<C>;
        }
        const res = await bisectAction(this.runner, repoPath, a.action, a.rev);
        const snapshot = await this.refresh(repoPath, `bisect-${a.action}`);
        return { snapshot, output: res.output, state: res.state } as GitResult<C>;
      }
      case 'getBisectState': {
        return (await getBisectState(this.runner, repoPath)) as GitResult<C>;
      }
      case 'addNote': {
        const a = args as GitCallMap['addNote']['args'];
        return (await addNote(this.runner, repoPath, a.sha, a.message, a.overwrite)) as GitResult<C>;
      }
      case 'getNote': {
        const a = args as GitCallMap['getNote']['args'];
        return (await getNote(this.runner, repoPath, a.sha)) as GitResult<C>;
      }
      case 'removeNote': {
        const a = args as GitCallMap['removeNote']['args'];
        await removeNote(this.runner, repoPath, a.sha);
        return undefined as GitResult<C>;
      }
      case 'addWorktree': {
        const a = args as GitCallMap['addWorktree']['args'];
        await addWorktree(this.runner, repoPath, a);
        return (await this.refresh(repoPath, 'worktree-add')) as GitResult<C>;
      }
      case 'removeWorktree': {
        const a = args as GitCallMap['removeWorktree']['args'];
        await removeWorktree(this.runner, repoPath, a.path, a.force);
        return (await this.refresh(repoPath, 'worktree-remove')) as GitResult<C>;
      }
      case 'pruneWorktrees': {
        await pruneWorktrees(this.runner, repoPath);
        return (await this.refresh(repoPath, 'worktree-prune')) as GitResult<C>;
      }
      case 'lockWorktree': {
        const a = args as GitCallMap['lockWorktree']['args'];
        await lockWorktree(this.runner, repoPath, a.path, a.lock, a.reason);
        return (await this.refresh(repoPath, 'worktree-lock')) as GitResult<C>;
      }
      case 'submoduleAction': {
        const a = args as GitCallMap['submoduleAction']['args'];
        const output = await submoduleAction(this.runner, repoPath, a);
        const snapshot = await this.refresh(repoPath, 'submodule');
        return { snapshot, output } as GitResult<C>;
      }
      case 'lfsAction': {
        const a = args as GitCallMap['lfsAction']['args'];
        if (a.action === 'list') {
          const res = await lfsAction(this.runner, repoPath, a);
          return { output: res.output, files: res.files } as GitResult<C>;
        }
        const res = await lfsAction(this.runner, repoPath, a);
        const snapshot = await this.refresh(repoPath, `lfs-${a.action}`);
        return { snapshot, output: res.output } as GitResult<C>;
      }
      case 'getHooks': {
        return (await getHooks(this.runner, repoPath)) as GitResult<C>;
      }
      case 'createHook': {
        const a = args as GitCallMap['createHook']['args'];
        return (await createHook(this.runner, repoPath, a)) as GitResult<C>;
      }
      case 'getGitflow': {
        return (await getGitflowStatus(this.runner, repoPath)) as GitResult<C>;
      }
      case 'saveGitflow': {
        const a = args as GitCallMap['saveGitflow']['args'];
        await saveGitflowConfig(this.runner, repoPath, a.config);
        return (await getGitflowStatus(this.runner, repoPath)) as GitResult<C>;
      }
      case 'initGitflow': {
        const a = args as GitCallMap['initGitflow']['args'];
        await initGitflow(this.runner, repoPath, a.config);
        return (await this.refresh(repoPath, 'gitflow-init')) as GitResult<C>;
      }
      case 'startGitflow': {
        const a = args as GitCallMap['startGitflow']['args'];
        const snap = await this.mutate(repoPath, `Start Gitflow ${a.type} ${a.name}`, 'gitflow', 'hard', async () => startGitflow(this.runner, repoPath, a.type, a.name));
        return snap as GitResult<C>;
      }
      case 'finishGitflow': {
        const a = args as GitCallMap['finishGitflow']['args'];
        const snap = await this.mutate(repoPath, `Finish Gitflow ${a.type} ${a.name}`, 'gitflow', 'hard', async () => finishGitflow(this.runner, repoPath, a.type, a.name), ['merge', 'rebase']);
        return snap as GitResult<C>;
      }
      case 'abortGitflow': {
        this.deps.store.deleteKv(this.pendingUndoKey(repoPath));
        const snap = await this.mutate(repoPath, 'Abort Gitflow', 'gitflow', 'hard', async () => abortGitflow(this.runner, repoPath));
        return snap as GitResult<C>;
      }
      case 'getConfig': {
        const a = (args ?? {}) as GitCallMap['getConfig']['args'];
        return (await getConfig(this.runner, a.scope === 'local' ? repoPath : null, a.scope, a.key)) as GitResult<C>;
      }
      case 'setConfig': {
        const a = args as GitCallMap['setConfig']['args'];
        await setConfig(this.runner, a.scope === 'local' ? repoPath : null, a.scope, a.key, a.value);
        if (a.scope === 'global') return undefined as GitResult<C>;
        return (await this.refresh(repoPath, 'config')) as GitResult<C>;
      }
      case 'unsetConfig': {
        const a = args as GitCallMap['unsetConfig']['args'];
        await unsetConfig(this.runner, a.scope === 'local' ? repoPath : null, a.scope, a.key);
        if (a.scope === 'global') return undefined as GitResult<C>;
        return (await this.refresh(repoPath, 'config')) as GitResult<C>;
      }
      case 'undo': {
        const res = await this.undo.undo(repoPath);
        const snap = await this.refresh(repoPath, 'undo');
        return snap as GitResult<C>;
      }
      case 'redo': {
        const res = await this.undo.redo(repoPath);
        const snap = await this.refresh(repoPath, 'redo');
        void res;
        return snap as GitResult<C>;
      }
      case 'getUndoState': {
        return this.undo.getState(repoPath) as GitResult<C>;
      }
      case 'createFile': {
        const a = args as GitCallMap['createFile']['args'];
        await createFile(this.runner, repoPath, a.path, a.content ?? '');
        return (await this.refresh(repoPath, 'create-file')) as GitResult<C>;
      }
      case 'deleteFile': {
        const a = args as GitCallMap['deleteFile']['args'];
        await deleteFile(this.runner, repoPath, a.path);
        return (await this.refresh(repoPath, 'delete-file')) as GitResult<C>;
      }
      case 'openInExternal': {
        const a = args as GitCallMap['openInExternal']['args'];
        return (await this.openInExternal(a)) as GitResult<C>;
      }
      case 'createPatch': {
        const a = args as GitCallMap['createPatch']['args'];
        return (await createPatch(this.runner, repoPath, a.target, a.outputPath)) as GitResult<C>;
      }
      case 'runMaintenance': {
        const a = args as GitCallMap['runMaintenance']['args'];
        const v = await validateRepo(this.runner, repoPath);
        let res;
        if (a.action === 'gc') res = await this.runner.run(v.path, ['gc', '--quiet'], { timeoutMs: 300000 });
        else if (a.action === 'fsck') res = await this.runner.run(v.path, ['fsck', '--no-progress', '--no-dangling'], { timeoutMs: 300000 });
        else throw new Error(`Unknown maintenance action: ${String(a.action)}`);
        const output = (res.stdout + res.stderr).trim() || 'Completed without warnings.';
        const snapshot = await this.refresh(repoPath, 'maintenance');
        return { output, snapshot } as GitResult<C>;
      }
      case 'applyPatch': {
        const a = args as GitCallMap['applyPatch']['args'];
        await applyPatch(this.runner, repoPath, a.filePath);
        return (await this.refresh(repoPath, 'apply-patch')) as GitResult<C>;
      }
      case 'resolveConflict': {
        const a = args as GitCallMap['resolveConflict']['args'];
        await resolveConflict(this.runner, repoPath, a.path, a.content, a.markResolved ?? true);
        return (await this.refresh(repoPath, 'resolve-conflict')) as GitResult<C>;
      }
      case 'resolveBinaryConflict': {
        const a = args as GitCallMap['resolveBinaryConflict']['args'];
        await resolveBinaryConflict(this.runner, repoPath, a.path, a.choice);
        return (await this.refresh(repoPath, 'resolve-conflict')) as GitResult<C>;
      }
      case 'getConflictFile': {
        const a = args as GitCallMap['getConflictFile']['args'];
        return (await getConflictFile(this.runner, repoPath, a.path)) as GitResult<C>;
      }
      case 'getConflictFileAtPath': {
        const a = args as GitCallMap['getConflictFileAtPath']['args'];
        return applyChoiceToWorkingText(a.content, a.choice, a.segmentIndex ?? 0) as GitResult<C>;
      }
      case 'refreshKnownRepos': {
        const a = args as GitCallMap['refreshKnownRepos']['args'];
        return (await this.refreshKnownRepos(a.paths)) as GitResult<C>;
      }
      case 'init': {
        return (await this.initRepo(args as InitOptions)) as GitResult<C>;
      }
      case 'clone': {
        return (await this.cloneRepo(args as CloneOptions)) as GitResult<C>;
      }
      default: {
        const never: never = command;
        throw new Error(`Unknown Git command: ${String(never)}`);
      }
    }
  }
}

export { deriveOperation, parsePorcelainV2 };
