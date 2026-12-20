import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, normalize, resolve } from 'node:path';
import type {
  BranchInfo, FileChange, FileKind, HeadState, LfsState, OperationState, RemoteInfo, RepoSnapshot,
  StashInfo, SubmoduleInfo, TagInfo, WorktreeInfo,
} from '../../shared/types';
import type { GitRunner } from './runner';

export interface ValidatedRepo {
  path: string;
  gitDir: string;
  commonDir: string;
  bare: boolean;
}

export interface ParsedStatus {
  head: HeadState;
  files: FileChange[];
}

function normalizePath(p: string): string {
  const cleaned = p.replace(/\//g, process.platform === 'win32' ? '\\' : '/').trim();
  return normalize(cleaned);
}

function resolveAgainst(base: string, p: string): string {
  if (isAbsolute(p)) return normalizePath(p);
  return normalize(resolve(base, p));
}

export async function validateRepo(runner: GitRunner, inputPath: string): Promise<ValidatedRepo> {
  if (!inputPath || !inputPath.trim()) throw new Error('Repository path is empty');
  const abs = resolve(inputPath);
  if (!existsSync(abs)) throw new Error(`Path does not exist: ${abs}`);
  const stat = statSync(abs);
  if (!stat.isDirectory()) throw new Error(`Path is not a directory: ${abs}`);
  let probe = abs;
  // If the user selected a .git directory, move up to the working tree.
  if (basename(probe) === '.git') probe = resolve(probe, '..');

  const isBareStr = (await runner.text(probe, ['rev-parse', '--is-bare-repository'])).trim();
  const bare = isBareStr === 'true';
  let root = probe;
  if (!bare) {
    try {
      const top = (await runner.text(probe, ['rev-parse', '--show-toplevel'])).trim();
      if (top) root = normalizePath(top);
    } catch {
      root = probe;
    }
  }
  // Canonicalize via realpath for consistent tab/workspace keys.
  try {
    root = realpathSync.native(root);
  } catch {
    /* keep resolved path */
  }
  const gitDirRaw = (await runner.text(root, ['rev-parse', '--git-dir'])).trim();
  const commonDirRaw = (await runner.text(root, ['rev-parse', '--git-common-dir'])).trim();
  const gitDir = resolveAgainst(root, gitDirRaw);
  const commonDir = resolveAgainst(root, commonDirRaw);
  return { path: root, gitDir, commonDir, bare };
}

/** Parse `git status --porcelain=v2 --branch -z --untracked-files=all`. */
export function parsePorcelainV2(stdout: string): ParsedStatus {
  const tokens = stdout.split('\0');
  let oid = '';
  let headName = '';
  let upstream: string | undefined;
  let ahead = 0;
  let behind = 0;
  const files: FileChange[] = [];

  const kindFromXY = (x: string, y: string): FileKind => {
    const xy = x + y;
    if (xy === '??') return 'untracked';
    if (x === 'U' || y === 'U' || xy === 'AA' || xy === 'DD') return 'conflicted';
    if (x === 'R' || y === 'R') return 'renamed';
    if (x === 'C' || y === 'C') return 'copied';
    if (x === 'A' || y === 'A') return 'added';
    if (x === 'D' || y === 'D') return 'deleted';
    if (x === 'T' || y === 'T') return 'typechange';
    return 'modified';
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (!tok) continue;
    if (tok.startsWith('# ')) {
      const rest = tok.slice(2);
      if (rest.startsWith('branch.oid ')) oid = rest.slice('branch.oid '.length).trim();
      else if (rest.startsWith('branch.head ')) headName = rest.slice('branch.head '.length).trim();
      else if (rest.startsWith('branch.upstream ')) upstream = rest.slice('branch.upstream '.length).trim();
      else if (rest.startsWith('branch.ab ')) {
        const m = /\+(\d+) -(\d+)/.exec(rest);
        if (m) {
          ahead = Number(m[1]);
          behind = Number(m[2]);
        }
      }
      continue;
    }
    const type = tok[0];
    if (type === '1') {
      const parts = tok.split(' ');
      const xy = parts[1] ?? '..';
      const x = xy[0] ?? '.';
      const y = xy[1] ?? '.';
      const path = parts.slice(8).join(' ');
      const conflicted = kindFromXY(x, y) === 'conflicted';
      files.push({
        path,
        kind: kindFromXY(x, y),
        indexStatus: x,
        worktreeStatus: y,
        staged: !conflicted && x !== '.',
        unstaged: !conflicted && y !== '.',
        conflicted,
      });
    } else if (type === '2') {
      const parts = tok.split(' ');
      const xy = parts[1] ?? '..';
      const x = xy[0] ?? '.';
      const y = xy[1] ?? '.';
      const path = parts.slice(9).join(' ');
      const origPath = tokens[i + 1];
      i += 1;
      const kind = kindFromXY(x, y);
      const conflicted = kind === 'conflicted';
      files.push({
        path,
        origPath: origPath || undefined,
        kind,
        indexStatus: x,
        worktreeStatus: y,
        staged: !conflicted && x !== '.',
        unstaged: !conflicted && y !== '.',
        conflicted,
      });
    } else if (type === 'u') {
      const parts = tok.split(' ');
      const xy = parts[1] ?? 'UU';
      const path = parts.slice(10).join(' ');
      files.push({
        path,
        kind: 'conflicted',
        indexStatus: xy[0] ?? 'U',
        worktreeStatus: xy[1] ?? 'U',
        staged: false,
        unstaged: false,
        conflicted: true,
      });
    } else if (type === '?') {
      const path = tok.slice(2);
      files.push({ path, kind: 'untracked', indexStatus: '?', worktreeStatus: '?', staged: false, unstaged: true, conflicted: false });
    }
  }

  let head: HeadState;
  if (!oid || oid === '(initial)') {
    head = { type: 'unborn', branch: headName && headName !== '(detached)' ? headName : undefined, ahead: 0, behind: 0 };
  } else if (headName === '(detached)') {
    head = { type: 'detached', sha: oid, ahead, behind, upstream };
  } else {
    head = { type: 'branch', branch: headName, sha: oid, ahead, behind, upstream };
  }
  // Sort conflicted first, then by path for stable UI.
  files.sort((a, b) => Number(b.conflicted) - Number(a.conflicted) || a.path.localeCompare(b.path));
  return { head, files };
}

export function parseRemoteList(stdout: string): RemoteInfo[] {
  const map = new Map<string, { fetchUrl: string; pushUrl: string }>();
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = /^(\S+)\t(.+) \((fetch|push)\)$/.exec(line);
    if (!m) continue;
    const [, name, url, kind] = m;
    const cur = map.get(name) ?? { fetchUrl: '', pushUrl: '' };
    if (kind === 'fetch') cur.fetchUrl = url;
    else cur.pushUrl = url;
    map.set(name, cur);
  }
  return [...map.entries()].map(([name, v]) => ({ name, fetchUrl: v.fetchUrl, pushUrl: v.pushUrl || v.fetchUrl })).sort((a, b) => a.name.localeCompare(b.name));
}

export function parseTrack(track: string): { ahead: number; behind: number; gone: boolean } {
  if (!track) return { ahead: 0, behind: 0, gone: false };
  if (track.includes('gone')) return { ahead: 0, behind: 0, gone: true };
  const a = /ahead (\d+)/.exec(track);
  const b = /behind (\d+)/.exec(track);
  return { ahead: a ? Number(a[1]) : 0, behind: b ? Number(b[1]) : 0, gone: false };
}

const REF_FORMAT = '%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(HEAD)%00%(contents:subject)%00%(taggerdate:iso-strict)%00%(creatordate:iso-strict)%00';

export function parseRefs(stdout: string, remotes: RemoteInfo[]): { branches: BranchInfo[]; tags: TagInfo[] } {
  const branches: BranchInfo[] = [];
  const tags: TagInfo[] = [];
  const remoteNames = remotes.map((r) => r.name).sort((a, b) => b.length - a.length);
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const f = line.split('\0');
    const [refname, sha, objectType, peeled, upstream, track, headMark, subject, taggerDate, creatorDate] = f;
    if (!refname) continue;
    if (refname.startsWith('refs/heads/')) {
      const name = refname.slice('refs/heads/'.length);
      const isCurrent = headMark === '*';
      const tr = parseTrack(track ?? '');
      branches.push({
        name, ref: refname, sha, isCurrent, isRemote: false,
        upstream: upstream || undefined,
        trackStatus: track || undefined,
        ahead: tr.ahead, behind: tr.behind, isGone: tr.gone || undefined,
        subject: subject || undefined, date: creatorDate || undefined,
      });
    } else if (refname.startsWith('refs/remotes/')) {
      const rest = refname.slice('refs/remotes/'.length);
      if (rest.endsWith('/HEAD')) continue;
      const remote = remoteNames.find((r) => rest === r || rest.startsWith(`${r}/`));
      const remoteBranch = remote ? rest.slice(remote.length + 1) : rest;
      branches.push({
        name: rest, ref: refname, sha, isCurrent: false, isRemote: true,
        remote, remoteBranch: remoteBranch || rest, subject: subject || undefined, date: creatorDate || undefined,
        ahead: 0, behind: 0,
      });
    } else if (refname.startsWith('refs/tags/')) {
      const name = refname.slice('refs/tags/'.length);
      const annotated = objectType === 'tag';
      tags.push({
        name, ref: refname, sha, targetSha: annotated && peeled ? peeled : sha,
        annotated, message: annotated ? (subject || undefined) : undefined,
        tagger: undefined, date: taggerDate || creatorDate || undefined,
      });
    }
  }
  branches.sort((a, b) => {
    if (a.isRemote !== b.isRemote) return a.isRemote ? 1 : -1;
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  tags.sort((a, b) => a.name.localeCompare(b.name));
  return { branches, tags };
}

export function parseStashList(stdout: string): StashInfo[] {
  const stashes: StashInfo[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [selector, sha, ct, gs] = line.split('\0');
    const m = /^stash@\{(\d+)\}$/.exec(selector ?? '');
    if (!m || !sha) continue;
    const index = Number(m[1]);
    const raw = gs ?? '';
    const bm = /^(?:WIP on|On) ([^:]+): (.*)$/.exec(raw);
    stashes.push({
      index, sha,
      branch: bm?.[1],
      description: bm?.[2] ?? raw,
      message: bm?.[2] ?? raw,
      timestamp: ct ? Number(ct) * 1000 : undefined,
    });
  }
  return stashes.sort((a, b) => a.index - b.index);
}

export function parseWorktrees(stdout: string): WorktreeInfo[] {
  const out: WorktreeInfo[] = [];
  let cur: Partial<WorktreeInfo> | null = null;
  let index = 0;
  const push = (): void => {
    if (!cur || !cur.path) return;
    out.push({
      path: cur.path,
      head: cur.head,
      branch: cur.branch,
      bare: Boolean(cur.bare),
      detached: Boolean(cur.detached),
      locked: cur.locked,
      prunable: cur.prunable,
      isMain: index === 0,
      missing: !existsSync(cur.path),
    });
    index += 1;
  };
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line) {
      push();
      cur = null;
      continue;
    }
    if (line.startsWith('worktree ')) cur = { path: normalizePath(line.slice('worktree '.length)) };
    else if (cur) {
      if (line.startsWith('HEAD ')) cur.head = line.slice(5).trim();
      else if (line.startsWith('branch ')) cur.branch = line.slice(7).trim().replace(/^refs\/heads\//, '');
      else if (line === 'bare') cur.bare = true;
      else if (line === 'detached') cur.detached = true;
      else if (line.startsWith('locked')) cur.locked = line.slice(6).trim() || 'locked';
      else if (line.startsWith('prunable')) cur.prunable = line.slice(8).trim() || 'prunable';
    }
  }
  push();
  return out;
}

export function parseSubmoduleConfig(stdout: string, statusStdout: string): SubmoduleInfo[] {
  const map = new Map<string, SubmoduleInfo>();
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^submodule\.(.+)\.(path|url|branch) (.*)$/.exec(line);
    if (!m) continue;
    const [, name, key, value] = m;
    const cur = map.get(name) ?? { name, path: '', url: '' };
    if (key === 'path') cur.path = value.trim();
    else if (key === 'url') cur.url = value.trim();
    else if (key === 'branch') cur.branch = value.trim();
    map.set(name, cur);
  }
  const list = [...map.values()].filter((s) => s.path);
  for (const line of statusStdout.split(/\r?\n/)) {
    const m = /^([ +\-U])([0-9a-f]{4,}) (.+?)(?: \(.*\))?$/.exec(line.trimEnd());
    if (!m) continue;
    const [, flag, sha, path] = m;
    const item = list.find((s) => s.path === path);
    if (item) {
      item.sha = sha;
      item.status = flag === ' ' ? 'up-to-date' : flag === '+' ? 'different-commit' : flag === '-' ? 'not-initialized' : 'conflict';
    }
  }
  return list.sort((a, b) => a.path.localeCompare(b.path));
}

function readIfExists(path: string): string | undefined {
  try {
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  } catch {
    return undefined;
  }
}

export function deriveOperation(gitDir: string, files: FileChange[]): OperationState {
  const conflicts = files.filter((f) => f.conflicted).map((f) => f.path);
  const empty: OperationState = { kind: null, conflicts, totalConflicts: conflicts.length, canContinue: false, canSkip: false, canAbort: false };
  const rebaseMerge = existsSync(join(gitDir, 'rebase-merge'));
  const rebaseApply = existsSync(join(gitDir, 'rebase-apply'));
  const mergeHead = readIfExists(join(gitDir, 'MERGE_HEAD'))?.trim().split(/\s+/)[0];
  const cherryPickHead = readIfExists(join(gitDir, 'CHERRY_PICK_HEAD'))?.trim();
  const revertHead = readIfExists(join(gitDir, 'REVERT_HEAD'))?.trim();
  const bisectLog = existsSync(join(gitDir, 'BISECT_LOG'));
  const sequencerTodo = existsSync(join(gitDir, 'sequencer', 'todo'));

  if (rebaseMerge || rebaseApply) {
    const dir = join(gitDir, rebaseMerge ? 'rebase-merge' : 'rebase-apply');
    const headName = readIfExists(join(dir, 'head-name'))?.trim();
    const onto = readIfExists(join(dir, 'onto'))?.trim();
    const step = Number(readIfExists(join(dir, 'msgnum'))?.trim() || readIfExists(join(dir, 'next'))?.trim() || '0');
    const total = Number(readIfExists(join(dir, 'end'))?.trim() || readIfExists(join(dir, 'last'))?.trim() || '0');
    const msg = readIfExists(join(gitDir, 'MERGE_MSG'))?.split(/\r?\n/)[0];
    const isApply = rebaseApply && !existsSync(join(dir, 'rebasing'));
    return {
      kind: 'rebase',
      conflicts,
      totalConflicts: conflicts.length,
      rebaseHeadName: headName?.replace(/^refs\/heads\//, ''),
      rebaseOnto: onto || undefined,
      rebaseStep: step || undefined,
      rebaseTotal: total || undefined,
      message: msg || (isApply ? 'Rebase/am in progress' : 'Rebase in progress'),
      canContinue: conflicts.length === 0,
      canSkip: true,
      canAbort: true,
    };
  }
  if (mergeHead) {
    const msg = readIfExists(join(gitDir, 'MERGE_MSG'))?.split(/\r?\n/)[0];
    return {
      kind: 'merge', conflicts, totalConflicts: conflicts.length, mergeHead,
      message: msg || 'Merge in progress',
      canContinue: conflicts.length === 0, canSkip: false, canAbort: true,
    };
  }
  if (cherryPickHead) {
    const msg = readIfExists(join(gitDir, 'MERGE_MSG'))?.split(/\r?\n/)[0];
    return {
      kind: 'cherry-pick', conflicts, totalConflicts: conflicts.length, cherryPickHead,
      message: msg || 'Cherry-pick in progress',
      canContinue: conflicts.length === 0 || sequencerTodo, canSkip: true, canAbort: true,
    };
  }
  if (revertHead) {
    const msg = readIfExists(join(gitDir, 'MERGE_MSG'))?.split(/\r?\n/)[0];
    return {
      kind: 'revert', conflicts, totalConflicts: conflicts.length, revertHead,
      message: msg || 'Revert in progress',
      canContinue: conflicts.length === 0 || sequencerTodo, canSkip: true, canAbort: true,
    };
  }
  if (bisectLog) {
    return { ...empty, kind: 'bisect', message: 'Bisect in progress', canContinue: false, canSkip: true, canAbort: true };
  }
  if (sequencerTodo) {
    return { ...empty, kind: 'cherry-pick', message: 'Sequencer in progress', canContinue: conflicts.length === 0, canSkip: true, canAbort: true };
  }
  return { ...empty, canSkip: false };
}

export async function getRepoSnapshot(runner: GitRunner, repoPath: string, preValidated?: ValidatedRepo): Promise<RepoSnapshot> {
  const v = preValidated ?? (await validateRepo(runner, repoPath));
  const env = { GIT_OPTIONAL_LOCKS: '0' };
  const safe = async (args: string[], allowExitCodes = [0]): Promise<string> => {
    try {
      return (await runner.run(v.path, args, { env, allowExitCodes })).stdout;
    } catch {
      return '';
    }
  };

  const [statusOut, refsOut, remotesOut, stashOut, worktreeOut, submoduleCfgOut, submoduleStatusOut, shallowOut, lfsVersionOut, lfsConfigOut, hooksPathOut] = await Promise.all([
    v.bare ? Promise.resolve('') : safe(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']),
    safe(['for-each-ref', `--format=${REF_FORMAT}`, 'refs/heads', 'refs/remotes', 'refs/tags']),
    safe(['remote', '-v']),
    v.bare ? Promise.resolve('') : safe(['stash', 'list', '--format=%gd%x00%H%x00%ct%x00%gs']),
    safe(['worktree', 'list', '--porcelain']),
    safe(['config', '-f', '.gitmodules', '--get-regexp', '^submodule\\..*\\.(path|url|branch)$'], [0, 1, 128]),
    safe(['submodule', 'status', '--recursive'], [0, 1, 128]),
    safe(['rev-parse', '--is-shallow-repository']),
    runner.run(v.path, ['lfs', 'version'], { env, timeoutMs: 5000 }).then((r) => r.stdout.trim()).catch(() => ''),
    safe(['config', '--get', 'filter.lfs.clean']),
    safe(['config', '--get', 'core.hooksPath']),
  ]);

  let head: HeadState;
  let files: FileChange[];
  if (v.bare) {
    const headRef = (await safe(['symbolic-ref', '--quiet', '--short', 'HEAD'])).trim();
    const headSha = (await safe(['rev-parse', '--verify', 'HEAD'])).trim();
    head = headRef && headSha ? { type: 'branch', branch: headRef, sha: headSha, ahead: 0, behind: 0 } : { type: 'unborn', ahead: 0, behind: 0 };
    files = [];
  } else {
    const parsed = parsePorcelainV2(statusOut);
    head = parsed.head;
    files = parsed.files;
  }

  const remotes = parseRemoteList(remotesOut);
  const { branches, tags } = parseRefs(refsOut, remotes);
  // Mark current branch if bare repo HEAD points to a branch.
  if (v.bare && head.type === 'branch' && head.branch) {
    for (const b of branches) b.isCurrent = !b.isRemote && b.name === head.branch;
  }
  if (head.type === 'branch' && head.branch) {
    const cur = branches.find((b) => !b.isRemote && b.name === head.branch);
    if (cur && cur.subject) {
      // current branch metadata already has ahead/behind from for-each-ref
    }
  }
  const stashes = parseStashList(stashOut);
  const worktrees = parseWorktrees(worktreeOut);
  const submodules = parseSubmoduleConfig(submoduleCfgOut, submoduleStatusOut);
  const operation = v.bare ? { kind: null, conflicts: [], totalConflicts: 0, canContinue: false, canSkip: false, canAbort: false } as OperationState : deriveOperation(v.gitDir, files);
  const lfsAvailable = Boolean(lfsVersionOut);
  const installed = Boolean(lfsConfigOut.trim());
  const lfs: LfsState = { available: lfsAvailable, version: lfsVersionOut || undefined, installed };

  if (head.type === 'branch' && head.branch) head.ahead = 0;
  const current = branches.find((b) => b.isCurrent);
  const ahead = current?.ahead ?? 0;
  const behind = current?.behind ?? 0;

  return {
    path: v.path,
    name: basename(v.path),
    gitDir: v.gitDir,
    commonDir: v.commonDir,
    bare: v.bare,
    shallow: shallowOut.trim() === 'true',
    head,
    files,
    branches,
    remotes,
    tags,
    stashes,
    worktrees,
    submodules,
    operation,
    lfs,
    hooksPath: hooksPathOut.trim() || join(v.commonDir, 'hooks'),
    detachedHead: head.type === 'detached' ? head.sha : undefined,
    isEmpty: head.type === 'unborn' && branches.length === 0 && files.length === 0,
    ahead,
    behind,
    updatedAt: Date.now(),
  };
}

/** Get list of conflicted files from current status. */
export async function getConflictedFiles(runner: GitRunner, repoPath: string): Promise<string[]> {
  const out = await runner.text(repoPath, ['diff', '--name-only', '--diff-filter=U', '-z']);
  return out.split('\0').filter(Boolean);
}
