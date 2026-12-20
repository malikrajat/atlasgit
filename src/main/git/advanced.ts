import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, normalize, resolve } from 'node:path';
import type { BisectState, HookInfo } from '../../shared/types';
import type { GitRunner } from './runner';
import { validateRepo, type ValidatedRepo } from './repository';
import { resolveCommit, validateBranchName } from './branching';

const READ_ENV = { GIT_OPTIONAL_LOCKS: '0' };

// ---------- Bisect ----------

export function parseBisectLog(logText: string): string[] {
  return logText.split(/\r?\n/).filter((l) => l.trim().length > 0 && !l.startsWith('#'));
}

export async function getBisectState(runner: GitRunner, repoPath: string): Promise<BisectState> {
  const v = await validateRepo(runner, repoPath);
  const logPath = join(v.gitDir, 'BISECT_LOG');
  if (!existsSync(logPath)) return { active: false, log: [] };
  const log = parseBisectLog(readFileSync(logPath, 'utf8'));
  let current: string | undefined;
  try {
    current = (await runner.text(v.path, ['rev-parse', 'HEAD'], { env: READ_ENV })).trim();
  } catch {
    current = undefined;
  }
  return { active: true, log, current };
}

export async function bisectAction(runner: GitRunner, repoPath: string, action: 'start' | 'good' | 'bad' | 'reset' | 'skip', rev?: string): Promise<{ output: string; state: BisectState }> {
  const v = await validateRepo(runner, repoPath);
  const args = ['bisect', action];
  let revSha: string | undefined;
  if (rev && action !== 'reset' && action !== 'skip') revSha = await resolveCommit(runner, v, rev);
  if (revSha) args.push(revSha);
  const res = await runner.run(v.path, args, { timeoutMs: 120000, env: { GIT_EDITOR: 'true' } });
  const output = (res.stdout + res.stderr).trim();
  const state = await getBisectState(runner, v.path);
  return { output, state };
}

// ---------- Notes ----------

export async function addNote(runner: GitRunner, repoPath: string, sha: string, message: string, overwrite = false): Promise<string> {
  const v = await validateRepo(runner, repoPath);
  const resolved = await resolveCommit(runner, v, sha);
  if (!message.trim()) throw new Error('Note message is required');
  const args = ['notes', 'add'];
  if (overwrite) args.push('-f');
  args.push('-m', message, resolved);
  await runner.run(v.path, args, { env: { GIT_EDITOR: 'true' } });
  return resolved;
}

export async function getNote(runner: GitRunner, repoPath: string, sha: string): Promise<string> {
  const v = await validateRepo(runner, repoPath);
  const resolved = await resolveCommit(runner, v, sha);
  try {
    return (await runner.run(v.path, ['notes', 'show', resolved], { env: READ_ENV })).stdout.trimEnd();
  } catch {
    return '';
  }
}

export async function removeNote(runner: GitRunner, repoPath: string, sha: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const resolved = await resolveCommit(runner, v, sha);
  await runner.run(v.path, ['notes', 'remove', resolved]);
}

// ---------- Worktrees ----------

export async function addWorktree(
  runner: GitRunner,
  repoPath: string,
  opts: { path: string; branch?: string; newBranch?: string; startPoint?: string; detach?: boolean },
): Promise<string> {
  const v = await validateRepo(runner, repoPath);
  if (!opts.path.trim()) throw new Error('Worktree path is required');
  const targetPath = isAbsolute(opts.path) ? normalize(opts.path) : resolve(v.path, '..', opts.path);
  const args = ['worktree', 'add'];
  if (opts.newBranch) {
    await validateBranchName(runner, opts.newBranch);
    args.push('-b', opts.newBranch.trim());
  } else if (opts.detach) {
    args.push('--detach');
  }
  args.push(targetPath);
  if (opts.newBranch && opts.startPoint) args.push(await resolveCommit(runner, v, opts.startPoint));
  else if (opts.newBranch && !opts.startPoint) {
    /* start from HEAD */
  } else if (opts.detach) {
    args.push(await resolveCommit(runner, v, opts.startPoint ?? 'HEAD'));
  } else if (opts.branch) {
    if (!(await (async () => {
      try {
        await runner.run(v.path, ['show-ref', '--verify', '--quiet', `refs/heads/${opts.branch}`], { env: READ_ENV });
        return true;
      } catch {
        return false;
      }
    })())) throw new Error(`Local branch not found: ${opts.branch}`);
    args.push(opts.branch);
  }
  const res = await runner.run(v.path, args, { timeoutMs: 180000 });
  return (res.stdout + res.stderr).trim() || targetPath;
}

export async function removeWorktree(runner: GitRunner, repoPath: string, worktreePath: string, force = false): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const abs = normalize(resolve(worktreePath));
  if (normalize(abs).toLowerCase() === normalize(v.path).toLowerCase()) throw new Error('Cannot remove the main worktree');
  const args = ['worktree', 'remove'];
  if (force) args.push('--force');
  args.push(abs);
  await runner.run(v.path, args, { timeoutMs: 120000 });
  await runner.run(v.path, ['worktree', 'prune']).catch(() => undefined);
}

export async function pruneWorktrees(runner: GitRunner, repoPath: string): Promise<string> {
  const v = await validateRepo(runner, repoPath);
  const res = await runner.run(v.path, ['worktree', 'prune', '-v']);
  return (res.stdout + res.stderr).trim();
}

export async function lockWorktree(runner: GitRunner, repoPath: string, worktreePath: string, lock: boolean, reason?: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const abs = normalize(resolve(worktreePath));
  if (lock) {
    const args = ['worktree', 'lock'];
    if (reason?.trim()) args.push('--reason', reason.trim());
    args.push(abs);
    await runner.run(v.path, args);
  } else {
    await runner.run(v.path, ['worktree', 'unlock', abs]);
  }
}

// ---------- Submodules ----------

export async function submoduleAction(
  runner: GitRunner,
  repoPath: string,
  opts: { action: 'init' | 'update' | 'sync' | 'add' | 'deinit'; path?: string; url?: string; branch?: string; recursive?: boolean },
): Promise<string> {
  const v = await validateRepo(runner, repoPath);
  let args: string[];
  if (opts.action === 'add') {
    if (!opts.url?.trim() || opts.url.startsWith('-')) throw new Error('Submodule URL is required');
    if (!opts.path?.trim() || isAbsolute(opts.path) || opts.path.split(/[\\/]/).includes('..')) throw new Error('Submodule path must be repository-relative');
    args = ['submodule', 'add'];
    if (opts.branch) {
      await validateBranchName(runner, opts.branch);
      args.push('-b', opts.branch.trim());
    }
    args.push('--', opts.url.trim(), opts.path.trim());
    // Git 2.38+ blocks local file transport by default; allow it only for an explicitly chosen local path.
    if (existsSync(opts.url.trim())) args.unshift('-c', 'protocol.file.allow=always');
  } else if (opts.action === 'init' || opts.action === 'update') {
    args = ['submodule', 'update', '--init'];
    if (opts.recursive) args.push('--recursive');
    if (opts.path) args.push('--', opts.path);
  } else if (opts.action === 'sync') {
    args = ['submodule', 'sync'];
    if (opts.recursive) args.push('--recursive');
    if (opts.path) args.push('--', opts.path);
  } else {
    if (!opts.path) throw new Error('Select a submodule to deinitialize');
    args = ['submodule', 'deinit', '-f', '--', opts.path];
  }
  const res = await runner.run(v.path, args, { timeoutMs: 600000, env: { GIT_TERMINAL_PROMPT: '0' } });
  return (res.stdout + res.stderr).trim();
}

// ---------- LFS ----------

export async function lfsAction(
  runner: GitRunner,
  repoPath: string,
  opts: { action: 'install' | 'track' | 'untrack' | 'list' | 'pull' | 'fetch'; patterns?: string[] },
): Promise<{ output: string; files?: { path: string; oid: string; status: string }[] }> {
  const v = await validateRepo(runner, repoPath);
  if (opts.action === 'list') {
    try {
      const res = await runner.run(v.path, ['lfs', 'ls-files', '--long'], { timeoutMs: 60000 });
      const files = res.stdout.split(/\r?\n/).filter(Boolean).map((line) => {
        const m = /^([0-9a-f]{64})\s+([*-])\s+(.+)$/.exec(line);
        if (!m) return { path: line.trim(), oid: '', status: 'unknown' };
        return { oid: m[1], path: m[3].replace(/^\* /, ''), status: m[2] === '*' ? 'downloaded' : 'pointer' };
      });
      return { output: res.stdout, files };
    } catch (err) {
      throw new Error(`Git LFS is not available: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const patterns = opts.patterns?.map((p) => p.trim()).filter(Boolean) ?? [];
  if ((opts.action === 'track' || opts.action === 'untrack') && patterns.length === 0) throw new Error('Enter at least one pattern, e.g. *.psd');
  const args = ['lfs'];
  if (opts.action === 'install') args.push('install', '--local');
  else if (opts.action === 'track') args.push('track', '--', ...patterns);
  else if (opts.action === 'untrack') args.push('untrack', '--', ...patterns);
  else if (opts.action === 'pull') args.push('pull');
  else if (opts.action === 'fetch') args.push('fetch');
  const res = await runner.run(v.path, args, { timeoutMs: 600000, env: { GIT_TERMINAL_PROMPT: '0' } });
  return { output: (res.stdout + res.stderr).trim() };
}

// ---------- Hooks ----------

const STANDARD_HOOKS = [
  'applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit', 'prepare-commit-msg',
  'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'pre-push', 'pre-receive', 'update',
  'proc-receive', 'post-receive', 'post-update', 'reference-transaction', 'push-to-checkout', 'pre-auto-gc',
  'post-rewrite', 'sendemail-validate', 'fsmonitor-watchman', 'post-index-change',
];

export async function getHooks(runner: GitRunner, repoPath: string): Promise<HookInfo[]> {
  const v = await validateRepo(runner, repoPath);
  let hooksDir = join(v.commonDir, 'hooks');
  try {
    const custom = (await runner.text(v.path, ['config', '--get', 'core.hooksPath'], { env: READ_ENV })).trim();
    if (custom) hooksDir = isAbsolute(custom) ? custom : resolve(v.path, custom);
  } catch {
    /* default hooks dir */
  }
  const out: HookInfo[] = [];
  for (const name of STANDARD_HOOKS) {
    const active = join(hooksDir, name);
    const sample = join(hooksDir, `${name}.sample`);
    if (existsSync(active)) {
      out.push({ name, path: active, enabled: true, custom: true, source: 'active' });
    } else if (existsSync(sample)) {
      out.push({ name, path: sample, enabled: false, custom: false, source: 'sample' });
    }
  }
  return out;
}

export async function createHook(runner: GitRunner, repoPath: string, opts: { name: string; content: string; overwrite?: boolean }): Promise<HookInfo[]> {
  const v = await validateRepo(runner, repoPath);
  const name = opts.name.trim();
  if (!STANDARD_HOOKS.includes(name)) throw new Error(`Unknown Git hook name: ${name}`);
  let hooksDir = join(v.commonDir, 'hooks');
  try {
    const custom = (await runner.text(v.path, ['config', '--get', 'core.hooksPath'], { env: READ_ENV })).trim();
    if (custom) hooksDir = isAbsolute(custom) ? custom : resolve(v.path, custom);
  } catch {
    /* default */
  }
  const hookPath = join(hooksDir, name);
  if (existsSync(hookPath) && !opts.overwrite) throw new Error(`Hook already exists: ${hookPath}`);
  const content = opts.content.startsWith('#!') ? opts.content : `#!/bin/sh\n${opts.content}`;
  writeFileSync(hookPath, content.endsWith('\n') ? content : `${content}\n`, 'utf8');
  try {
    chmodSync(hookPath, 0o755);
  } catch {
    /* Windows executability is governed by extension/shebang via Git Bash */
  }
  return getHooks(runner, v.path);
}

// ---------- Config ----------

export async function getConfig(runner: GitRunner, repoPath: string | null, scope: 'local' | 'global', keyPrefix?: string): Promise<{ key: string; value: string; scope: string }[]> {
  let cwd = process.cwd();
  if (scope === 'local') {
    const v = await validateRepo(runner, repoPath ?? '');
    cwd = v.path;
  }
  const res = await runner.run(cwd, ['config', scope === 'global' ? '--global' : '--local', '--get-regexp', '.*'], { env: READ_ENV, allowExitCodes: [0, 1] });
  const out: { key: string; value: string; scope: string }[] = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const idx = line.indexOf(' ');
    const key = idx >= 0 ? line.slice(0, idx) : line;
    const value = idx >= 0 ? line.slice(idx + 1) : '';
    if (keyPrefix && !key.toLowerCase().startsWith(keyPrefix.toLowerCase())) continue;
    out.push({ key, value, scope });
  }
  return out;
}

export async function setConfig(runner: GitRunner, repoPath: string | null, scope: 'local' | 'global', key: string, value: string): Promise<void> {
  if (!/^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/.test(key)) throw new Error(`Invalid Git config key: ${key}`);
  if (value.includes('\0')) throw new Error('Config value cannot contain NUL');
  let cwd = process.cwd();
  if (scope === 'local') {
    const v = await validateRepo(runner, repoPath ?? '');
    cwd = v.path;
  }
  await runner.run(cwd, ['config', scope === 'global' ? '--global' : '--local', key, value]);
}

// ---------- Patches ----------

export async function createPatch(runner: GitRunner, repoPath: string, target: string, outputPath: string): Promise<string> {
  const v = await validateRepo(runner, repoPath);
  let patch = '';
  let resolved: string | null = null;
  try {
    resolved = await resolveCommit(runner, v, target);
  } catch {
    resolved = null;
  }
  if (resolved) {
    patch = (await runner.run(v.path, ['format-patch', '-1', '--stdout', resolved], { env: READ_ENV })).stdout;
  } else {
    // Treat target as a repository-relative file path.
    patch = (await runner.run(v.path, ['diff', '--no-color', '--no-ext-diff', '-M', '--', target], { env: READ_ENV })).stdout;
    if (!patch.trim()) {
      // Untracked file: produce a complete add patch.
      const abs = resolve(v.path, target);
      if (existsSync(abs)) {
        const { buildAddedFileDiff } = await import('../../shared/diff');
        const { buildPatchForHunks } = await import('../../shared/diff');
        const fd = buildAddedFileDiff(target, readFileSync(abs, 'utf8'));
        patch = buildPatchForHunks(fd, fd.hunks.map((h) => ({ hunkIndex: h.index })));
      }
    }
  }
  if (!patch.trim()) throw new Error('Nothing to export as a patch');
  writeFileSync(outputPath, patch, 'utf8');
  return outputPath;
}

export async function applyPatch(runner: GitRunner, repoPath: string, filePath: string): Promise<string> {
  const v = await validateRepo(runner, repoPath);
  if (!existsSync(filePath)) throw new Error(`Patch file not found: ${filePath}`);
  let patch = readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
  // format-patch output ends with a "-- \n<git version>" mail signature that is not part of the diff.
  const sigIdx = patch.lastIndexOf('\n-- \n');
  if (sigIdx >= 0) patch = patch.slice(0, sigIdx) + '\n';
  // Keep only the patch payload if mail headers are present (git apply understands them, but stripping is safer).
  const diffIdx = patch.indexOf('\ndiff --git ');
  const startsWithHeader = patch.startsWith('diff --git ');
  if (!startsWithHeader && diffIdx >= 0) patch = patch.slice(diffIdx + 1);
  if (!patch.trim()) throw new Error('Patch file is empty or has no diff.');
  const res = await runner.run(v.path, ['apply', '--whitespace=nowarn', '--recount', '-'], { input: patch, timeoutMs: 60000 });
  return (res.stdout + res.stderr).trim();
}

export function hooksDirectory(v: ValidatedRepo): string {
  return join(v.commonDir, 'hooks');
}

export function desiredWorktreeName(branch: string): string {
  return basename(branch).replace(/[^A-Za-z0-9._-]+/g, '-');
}
