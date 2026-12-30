import type { GitRunner } from './runner';
import { validateRepo, type ValidatedRepo } from './repository';
import { resolveCommit, validateBranchName, validateTagName } from './branching';
import type { StashOptions, TagOptions } from '../../shared/types';

const READ_ENV = { GIT_OPTIONAL_LOCKS: '0' };

function stashRef(index: number): string {
  if (!Number.isInteger(index) || index < 0) throw new Error('Invalid stash index');
  return `stash@{${index}}`;
}

export async function stashPush(runner: GitRunner, repoPath: string, opts: StashOptions = {}): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const args = ['stash', 'push'];
  if (opts.includeUntracked) args.push('--include-untracked');
  if (opts.keepIndex) args.push('--keep-index');
  if (opts.stagedOnly) args.push('--staged');
  if (opts.message?.trim()) args.push('-m', opts.message.trim());
  if (opts.paths?.length) args.push('--', ...opts.paths);
  await runner.run(v.path, args, { env: { GIT_EDITOR: 'true' }, timeoutMs: 120000 });
}

export async function stashApply(runner: GitRunner, repoPath: string, index: number, pop = false): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const ref = stashRef(index);
  await runner.run(v.path, ['rev-parse', '--verify', '--quiet', ref], { env: READ_ENV });
  await runner.run(v.path, ['stash', pop ? 'pop' : 'apply', ref], { env: { GIT_EDITOR: 'true' }, timeoutMs: 120000 });
}

export async function stashDrop(runner: GitRunner, repoPath: string, index: number): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const ref = stashRef(index);
  await runner.run(v.path, ['rev-parse', '--verify', '--quiet', ref], { env: READ_ENV });
  await runner.run(v.path, ['stash', 'drop', ref]);
}

export async function stashBranch(runner: GitRunner, repoPath: string, index: number, branch: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  await validateBranchName(runner, branch);
  const ref = stashRef(index);
  await runner.run(v.path, ['rev-parse', '--verify', '--quiet', ref], { env: READ_ENV });
  await runner.run(v.path, ['stash', 'branch', branch.trim(), ref], { timeoutMs: 120000, env: { GIT_EDITOR: 'true' } });
}

// ---------- Tags ----------

export async function createTag(runner: GitRunner, repoPath: string, opts: TagOptions): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const name = opts.name.trim();
  await validateTagName(runner, name);
  const target = await resolveCommit(runner, v, opts.target ?? 'HEAD');
  const args = ['tag'];
  if (opts.force) args.push('-f');
  const annotated = Boolean(opts.annotated || opts.message || opts.sign);
  if (opts.sign) {
    args.push('-s', name, '-m', opts.message?.trim() || name, target);
  } else if (annotated) {
    args.push('-a', name, '-m', opts.message?.trim() || name, target);
  } else {
    args.push(name, target);
  }
  await runner.run(v.path, args, { timeoutMs: 180000, env: { GIT_EDITOR: 'true' } });
}

export async function deleteTag(runner: GitRunner, repoPath: string, name: string, remote?: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  await validateTagName(runner, name);
  if (remote) {
    await runner.run(v.path, ['push', remote, '--delete', `refs/tags/${name.trim()}`], { timeoutMs: 300000 });
  } else {
    await runner.run(v.path, ['tag', '-d', name.trim()]);
  }
}

export async function pushTags(runner: GitRunner, repoPath: string, remote?: string): Promise<string> {
  const v = await validateRepo(runner, repoPath);
  const args = ['push'];
  if (remote) args.push(remote);
  else {
    const out = await runner.text(v.path, ['remote'], { env: READ_ENV });
    const first = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
    if (first) args.push(first);
  }
  args.push('--tags');
  const res = await runner.run(v.path, args, { timeoutMs: 300000 });
  return (res.stderr + res.stdout).trim();
}

export async function pushTag(runner: GitRunner, repoPath: string, name: string, remote?: string): Promise<string> {
  const v = await validateRepo(runner, repoPath);
  await validateTagName(runner, name);
  const args = ['push'];
  if (remote?.trim()) {
    args.push(remote.trim());
  } else {
    const remotes = (await runner.text(v.path, ['remote'], { env: { GIT_OPTIONAL_LOCKS: '0' } })).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (remotes[0]) args.push(remotes[0]);
  }
  args.push(`refs/tags/${name.trim()}`);
  const res = await runner.run(v.path, args, { timeoutMs: 300000 });
  return (res.stderr + res.stdout).trim();
}

export async function verifyStashExists(runner: GitRunner, v: ValidatedRepo, index: number): Promise<string> {
  return (await runner.text(v.path, ['rev-parse', '--verify', stashRef(index)], { env: READ_ENV })).trim();
}
