import type { GitRunner } from './runner';
import { GitError } from './runner';
import { validateRepo, getRepoSnapshot, type ValidatedRepo } from './repository';
import type { MergeOptions, RebaseOptions, ResetOptions } from '../../shared/types';

const READ_ENV = { GIT_OPTIONAL_LOCKS: '0' };

export async function validateBranchName(runner: GitRunner, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Branch name is required');
  if (trimmed.startsWith('-')) throw new Error('Branch name cannot start with "-"');
  try {
    await runner.run(process.cwd(), ['check-ref-format', '--branch', trimmed]);
  } catch (err) {
    throw new Error(`Invalid branch name: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function validateTagName(runner: GitRunner, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed || trimmed.startsWith('-')) throw new Error('Invalid tag name');
  try {
    await runner.run(process.cwd(), ['check-ref-format', `refs/tags/${trimmed}`]);
  } catch {
    throw new Error(`Invalid tag name: ${trimmed}`);
  }
}

export async function resolveCommit(runner: GitRunner, v: ValidatedRepo, rev: string): Promise<string> {
  const r = rev.trim();
  if (!r || r.startsWith('-')) throw new Error(`Invalid revision: ${rev}`);
  try {
    return (await runner.text(v.path, ['rev-parse', '--verify', '--quiet', `${r}^{commit}`], { env: READ_ENV })).trim();
  } catch {
    throw new Error(`Unknown revision: ${rev}`);
  }
}

export async function localBranchExists(runner: GitRunner, v: ValidatedRepo, name: string): Promise<boolean> {
  if (!name || name.startsWith('-')) return false;
  try {
    await runner.run(v.path, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`], { env: READ_ENV });
    return true;
  } catch {
    return false;
  }
}

async function remoteExists(runner: GitRunner, v: ValidatedRepo, name: string): Promise<boolean> {
  const out = await runner.text(v.path, ['remote'], { env: READ_ENV });
  return out.split(/\r?\n/).map((s) => s.trim()).includes(name);
}

function validateRemoteName(name: string): void {
  if (!name.trim() || /\s/.test(name) || name.startsWith('-')) throw new Error(`Invalid remote name: ${name}`);
}

// ---------- Branches ----------

export async function createBranch(runner: GitRunner, repoPath: string, opts: { name: string; startPoint?: string; checkout?: boolean }): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const name = opts.name.trim();
  await validateBranchName(runner, name);
  const start = opts.startPoint ? await resolveCommit(runner, v, opts.startPoint) : undefined;
  if (opts.checkout) {
    const args = ['switch', '-c', name];
    if (start) args.push(start);
    await runner.run(v.path, args);
  } else {
    const args = ['branch', '--', name];
    if (start) args.push(start);
    await runner.run(v.path, args);
  }
}

export async function deleteBranch(runner: GitRunner, repoPath: string, name: string, force = false): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const status = await getRepoSnapshot(runner, v.path, v);
  if (status.head.type === 'branch' && status.head.branch === name) throw new Error('Cannot delete the currently checked-out branch. Check out another branch first.');
  if (!(await localBranchExists(runner, v, name))) throw new Error(`Local branch not found: ${name}`);
  await runner.run(v.path, ['branch', force ? '-D' : '-d', '--', name]);
}

export async function renameBranch(runner: GitRunner, repoPath: string, oldName: string, newName: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  await validateBranchName(runner, newName);
  if (!(await localBranchExists(runner, v, oldName))) throw new Error(`Local branch not found: ${oldName}`);
  await runner.run(v.path, ['branch', '-m', '--', oldName, newName.trim()]);
}

export async function checkout(runner: GitRunner, repoPath: string, target: string, opts: { createFromRemote?: boolean; force?: boolean } = {}): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const t = target.trim();
  if (!t || t.startsWith('-')) throw new Error('Invalid checkout target');
  const local = await localBranchExists(runner, v, t);
  if (local) {
    const args = ['switch'];
    if (opts.force) args.push('-f');
    args.push(t);
    await runner.run(v.path, args);
    return;
  }
  // Remote tracking branch?
  let isRemoteRef = false;
  try {
    await runner.run(v.path, ['show-ref', '--verify', '--quiet', `refs/remotes/${t}`], { env: READ_ENV });
    isRemoteRef = true;
  } catch {
    isRemoteRef = false;
  }
  if (isRemoteRef) {
    const snap = await getRepoSnapshot(runner, v.path, v);
    const remotes = snap.remotes.map((r) => r.name).sort((a, b) => b.length - a.length);
    const remote = remotes.find((r) => t.startsWith(`${r}/`));
    const localName = remote ? t.slice(remote.length + 1) : t.split('/').slice(1).join('/');
    if (!localName) throw new Error(`Cannot derive local branch name from ${t}`);
    if (await localBranchExists(runner, v, localName)) {
      // Local branch already exists: switch to it instead of failing.
      await runner.run(v.path, ['switch', localName]);
      return;
    }
    await runner.run(v.path, ['switch', '-c', localName, '--track', t]);
    return;
  }
  // Commit or tag -> detached HEAD.
  const sha = await resolveCommit(runner, v, t);
  await runner.run(v.path, ['switch', '--detach', ...(opts.force ? ['-f'] : []), sha]);
}

export async function setUpstream(runner: GitRunner, repoPath: string, branch: string, upstream: string | null): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  if (!(await localBranchExists(runner, v, branch))) throw new Error(`Local branch not found: ${branch}`);
  if (upstream === null) {
    await runner.run(v.path, ['branch', '--unset-upstream', '--', branch]);
    return;
  }
  const up = upstream.trim();
  if (!up || up.startsWith('-')) throw new Error('Invalid upstream');
  await runner.run(v.path, ['rev-parse', '--verify', '--quiet', `${up}^{commit}`], { env: READ_ENV });
  await runner.run(v.path, ['branch', `--set-upstream-to=${up}`, '--', branch]);
}

// ---------- Merge / rebase / cherry-pick / revert / reset ----------

export async function mergeBranch(runner: GitRunner, repoPath: string, branch: string, options: MergeOptions = {}): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const sha = await resolveCommit(runner, v, branch);
  const args = ['merge', '--no-edit'];
  if (options.noFf) args.push('--no-ff');
  if (options.ffOnly) args.push('--ff-only');
  if (options.squash) args.push('--squash');
  if (options.message) args.push('-m', options.message);
  args.push(sha);
  await runner.run(v.path, args, { timeoutMs: 180000 });
}

export async function rebaseBranch(runner: GitRunner, repoPath: string, opts: RebaseOptions): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const onto = await resolveCommit(runner, v, opts.onto);
  if (opts.upstream) {
    const upstream = await resolveCommit(runner, v, opts.upstream);
    await runner.run(v.path, ['rebase', '--onto', onto, upstream], { timeoutMs: 300000, env: { GIT_EDITOR: 'true' } });
  } else {
    await runner.run(v.path, ['rebase', onto], { timeoutMs: 300000, env: { GIT_EDITOR: 'true' } });
  }
}

export async function cherryPick(runner: GitRunner, repoPath: string, shas: string[], noCommit = false): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  if (!shas.length) throw new Error('Select at least one commit to cherry-pick');
  const resolved: string[] = [];
  for (const s of shas) resolved.push(await resolveCommit(runner, v, s));
  const args = ['cherry-pick'];
  if (noCommit) args.push('--no-commit');
  args.push(...resolved);
  await runner.run(v.path, args, { timeoutMs: 180000, env: { GIT_EDITOR: 'true' } });
}

export async function revertCommit(runner: GitRunner, repoPath: string, sha: string, mainline?: number, noCommit = false): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const resolved = await resolveCommit(runner, v, sha);
  const args = ['revert', '--no-edit'];
  if (mainline !== undefined) args.push('-m', String(mainline));
  if (noCommit) args.push('--no-commit');
  args.push(resolved);
  await runner.run(v.path, args, { timeoutMs: 180000, env: { GIT_EDITOR: 'true' } });
}

export async function resetTo(runner: GitRunner, repoPath: string, opts: ResetOptions): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const modes = ['soft', 'mixed', 'hard', 'merge', 'keep'];
  if (!modes.includes(opts.mode)) throw new Error(`Invalid reset mode: ${opts.mode}`);
  const target = await resolveCommit(runner, v, opts.target);
  await runner.run(v.path, ['reset', `--${opts.mode}`, target]);
}

export async function abortOperation(runner: GitRunner, repoPath: string, kind?: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const snap = await getRepoSnapshot(runner, v.path, v);
  const k = kind ?? snap.operation.kind;
  if (!k) throw new Error('No operation is in progress');
  const env = { GIT_EDITOR: 'true' };
  if (k === 'merge') await runner.run(v.path, ['merge', '--abort'], { env });
  else if (k === 'rebase') await runner.run(v.path, ['rebase', '--abort'], { env });
  else if (k === 'cherry-pick') await runner.run(v.path, ['cherry-pick', '--abort'], { env });
  else if (k === 'revert') await runner.run(v.path, ['revert', '--abort'], { env });
  else if (k === 'bisect') await runner.run(v.path, ['bisect', 'reset']);
  else throw new Error(`Cannot abort operation: ${k}`);
}

export async function continueOperation(runner: GitRunner, repoPath: string, kind?: string, message?: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const snap = await getRepoSnapshot(runner, v.path, v);
  const k = kind ?? snap.operation.kind;
  if (!k) throw new Error('No operation is in progress');
  if (snap.operation.conflicts.length > 0) throw new Error('Resolve and stage all conflicted files before continuing.');
  const env = { GIT_EDITOR: 'true' };
  if (k === 'merge') {
    // Merge resolution commits with the prepared merge message (or a custom one).
    if (message) await runner.run(v.path, ['commit', '-F', '-'], { input: message.endsWith('\n') ? message : `${message}\n`, env });
    else await runner.run(v.path, ['commit', '--no-edit'], { env });
  } else if (k === 'rebase') {
    await runner.run(v.path, ['rebase', '--continue'], { env, timeoutMs: 300000 });
  } else if (k === 'cherry-pick') {
    await runner.run(v.path, ['cherry-pick', '--continue'], { env });
  } else if (k === 'revert') {
    await runner.run(v.path, ['revert', '--continue'], { env });
  } else {
    throw new Error(`Cannot continue operation: ${k}`);
  }
}

export async function skipOperation(runner: GitRunner, repoPath: string, kind?: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const snap = await getRepoSnapshot(runner, v.path, v);
  const k = kind ?? snap.operation.kind;
  if (!k) throw new Error('No operation is in progress');
  const env = { GIT_EDITOR: 'true' };
  if (k === 'rebase') await runner.run(v.path, ['rebase', '--skip'], { env, timeoutMs: 300000 });
  else if (k === 'cherry-pick') await runner.run(v.path, ['cherry-pick', '--skip'], { env });
  else if (k === 'revert') await runner.run(v.path, ['revert', '--skip'], { env });
  else if (k === 'bisect') await runner.run(v.path, ['bisect', 'skip']);
  else throw new Error(`Cannot skip ${k}`);
}

// ---------- Remotes ----------

export async function addRemote(runner: GitRunner, repoPath: string, name: string, url: string, pushUrl?: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  validateRemoteName(name);
  if (!url.trim() || url.startsWith('-')) throw new Error('Remote URL is required');
  await runner.run(v.path, ['remote', 'add', name, url.trim()]);
  if (pushUrl?.trim()) await runner.run(v.path, ['remote', 'set-url', '--push', name, pushUrl.trim()]);
}

export async function removeRemote(runner: GitRunner, repoPath: string, name: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  if (!(await remoteExists(runner, v, name))) throw new Error(`Remote not found: ${name}`);
  await runner.run(v.path, ['remote', 'remove', name]);
}

export async function renameRemote(runner: GitRunner, repoPath: string, oldName: string, newName: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  validateRemoteName(newName);
  if (!(await remoteExists(runner, v, oldName))) throw new Error(`Remote not found: ${oldName}`);
  await runner.run(v.path, ['remote', 'rename', oldName, newName]);
}

export async function setRemoteUrl(runner: GitRunner, repoPath: string, name: string, url: string, push = false): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  if (!(await remoteExists(runner, v, name))) throw new Error(`Remote not found: ${name}`);
  if (!url.trim() || url.startsWith('-')) throw new Error('Remote URL is required');
  const args = ['remote', 'set-url'];
  if (push) args.push('--push');
  args.push(name, url.trim());
  await runner.run(v.path, args);
}

export async function fetchRemote(runner: GitRunner, repoPath: string, opts: { remote?: string; all?: boolean; prune?: boolean } = {}): Promise<string> {
  const v = await validateRepo(runner, repoPath);
  const args = ['fetch'];
  if (opts.all) args.push('--all');
  if (opts.prune) args.push('--prune');
  if (!opts.all && opts.remote) {
    if (!(await remoteExists(runner, v, opts.remote))) throw new Error(`Remote not found: ${opts.remote}`);
    args.push(opts.remote);
  }
  try {
    const res = await runner.run(v.path, args, { timeoutMs: 600000 });
    return (res.stderr + res.stdout).trim();
  } catch (err) {
    if (err instanceof GitError && /no remote repository specified|does not appear to be a git repository/i.test(err.stderr)) throw err;
    throw err;
  }
}

export async function pullBranch(runner: GitRunner, repoPath: string, opts: { mode: 'ff' | 'ff-only' | 'rebase' | 'merge'; remote?: string; branch?: string }): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const flag = opts.mode === 'ff' ? '--ff' : opts.mode === 'ff-only' ? '--ff-only' : opts.mode === 'rebase' ? '--rebase' : '--no-rebase';
  const args = ['pull', flag, '--no-edit'];
  if (opts.remote) {
    if (!(await remoteExists(runner, v, opts.remote))) throw new Error(`Remote not found: ${opts.remote}`);
    args.push(opts.remote);
    if (opts.branch) args.push(opts.branch);
  }
  await runner.run(v.path, args, { timeoutMs: 600000, env: { GIT_EDITOR: 'true' } });
}

export async function pushBranch(runner: GitRunner, repoPath: string, opts: { remote?: string; branch?: string; force?: 'lease' | 'force'; setUpstream?: boolean; tags?: boolean }): Promise<string> {
  const v = await validateRepo(runner, repoPath);
  const args = ['push'];
  if (opts.force === 'lease') args.push('--force-with-lease');
  else if (opts.force === 'force') args.push('--force');
  if (opts.setUpstream) args.push('--set-upstream');
  if (opts.tags) args.push('--tags');
  let remote = opts.remote;
  if (remote) {
    if (!(await remoteExists(runner, v, remote))) throw new Error(`Remote not found: ${remote}`);
    args.push(remote);
  }
  if (opts.branch) args.push(`${opts.branch}:${opts.branch}`);
  else if (!opts.tags && opts.setUpstream) {
    const snap = await getRepoSnapshot(runner, v.path, v);
    if (snap.head.type !== 'branch' || !snap.head.branch) throw new Error('Cannot set upstream on a detached HEAD');
    if (!remote) {
      remote = snap.remotes[0]?.name;
      if (!remote) throw new Error('No remote configured. Add a remote before pushing.');
      args.splice(args.length - (opts.branch ? 1 : 0), 0, remote);
    }
    args.push(snap.head.branch);
  }
  const res = await runner.run(v.path, args, { timeoutMs: 600000 });
  return (res.stderr + res.stdout).trim();
}

export async function deleteRemoteBranch(runner: GitRunner, repoPath: string, remote: string, branch: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  if (!(await remoteExists(runner, v, remote))) throw new Error(`Remote not found: ${remote}`);
  if (!branch.trim() || branch.startsWith('-')) throw new Error('Invalid branch name');
  await runner.run(v.path, ['push', remote, '--delete', branch], { timeoutMs: 300000 });
}

export async function pruneRemotes(runner: GitRunner, repoPath: string, remote?: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  if (remote) {
    if (!(await remoteExists(runner, v, remote))) throw new Error(`Remote not found: ${remote}`);
    await runner.run(v.path, ['remote', 'prune', remote], { timeoutMs: 300000 });
  } else {
    await runner.run(v.path, ['fetch', '--all', '--prune'], { timeoutMs: 600000 });
  }
}

export async function currentBranchName(runner: GitRunner, v: ValidatedRepo): Promise<string | null> {
  try {
    return (await runner.text(v.path, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { env: READ_ENV })).trim() || null;
  } catch {
    return null;
  }
}
