import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { CommitOptions, CommitDetails, FileDiff } from '../../shared/types';
import { buildPartialPatch, buildPatchForHunks } from '../../shared/diff';
import type { GitRunner } from './runner';
import { validateRepo, type ValidatedRepo } from './repository';
import { resolveRepoPath } from './diff';
import { getCommitDetails } from './graph';

function assertPaths(paths: string[]): void {
  if (!paths.length) throw new Error('No files selected');
}

async function hasHead(runner: GitRunner, v: ValidatedRepo): Promise<boolean> {
  try {
    await runner.text(v.path, ['rev-parse', '--verify', '--quiet', 'HEAD'], { env: { GIT_OPTIONAL_LOCKS: '0' } });
    return true;
  } catch {
    return false;
  }
}

async function isTrackedInHead(runner: GitRunner, v: ValidatedRepo, path: string): Promise<boolean> {
  try {
    await runner.text(v.path, ['cat-file', '-e', `HEAD:${path.replace(/\\/g, '/')}`], { env: { GIT_OPTIONAL_LOCKS: '0' } });
    return true;
  } catch {
    return false;
  }
}

/** Windows caps a full command line at 32,767 UTF-16 code units, so keep batches safely below it. */
const PATHSPEC_CHAR_BUDGET = 24_000;

function batchPaths(paths: string[]): string[][] {
  const batches: string[][] = [];
  let current: string[] = [];
  let used = 0;
  for (const p of paths) {
    const cost = p.length + 4;
    if (current.length && used + cost > PATHSPEC_CHAR_BUDGET) {
      batches.push(current);
      current = [];
      used = 0;
    }
    current.push(p);
    used += cost;
  }
  if (current.length) batches.push(current);
  return batches;
}

export async function stagePaths(runner: GitRunner, repoPath: string, paths: string[]): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  assertPaths(paths);
  for (const p of paths) resolveRepoPath(v.path, p);
  for (const batch of batchPaths(paths)) {
    await runner.run(v.path, ['add', '--', ...batch]);
  }
}

export async function unstagePaths(runner: GitRunner, repoPath: string, paths: string[], resetToHead = false): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const has = await hasHead(runner, v);
  if (paths.length) {
    for (const p of paths) resolveRepoPath(v.path, p);
    for (const batch of batchPaths(paths)) {
      if (resetToHead && has) await runner.run(v.path, ['reset', '-q', 'HEAD', '--', ...batch]);
      else if (has) await runner.run(v.path, ['reset', '-q', 'HEAD', '--', ...batch]);
      else await runner.run(v.path, ['rm', '--cached', '-r', '-q', '--ignore-unmatch', '--', ...batch]);
    }
  } else if (has) {
    await runner.run(v.path, ['reset', '-q', 'HEAD']);
  } else {
    await runner.run(v.path, ['rm', '--cached', '-r', '-q', '--ignore-unmatch', '.']);
  }
}

async function applyPatchStdin(runner: GitRunner, v: ValidatedRepo, args: string[], patch: string): Promise<void> {
  if (!patch.trim()) throw new Error('Nothing selected to apply');
  await runner.run(v.path, args, { input: patch, timeoutMs: 60000 });
}

/** Stage (or unstage when reverse=true) a hunk or selected changed lines. */
export async function stageHunk(
  runner: GitRunner,
  repoPath: string,
  params: { file: FileDiff; hunkIndex: number; lineIndices?: number[]; reverse?: boolean; untracked?: boolean },
): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  resolveRepoPath(v.path, params.file.path);
  if (params.file.isBinary) throw new Error('Binary files must be staged or unstaged as a whole.');
  if (params.lineIndices && params.lineIndices.length === 0) throw new Error('No lines selected.');
  const patch = buildPartialPatch(params.file, params.hunkIndex, params.lineIndices, Boolean(params.reverse));
  const args = ['apply', '--cached', '--recount', '--whitespace=nowarn'];
  if (params.reverse) args.push('--reverse');
  args.push('-');
  await applyPatchStdin(runner, v, args, patch);
}

/** Apply selected hunks from a parsed file diff relative to the index (used for line selections across hunks). */
export async function stageSelection(
  runner: GitRunner,
  repoPath: string,
  params: { file: FileDiff; selections: { hunkIndex: number; lineIndices?: number[] }[]; reverse?: boolean },
): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  resolveRepoPath(v.path, params.file.path);
  if (params.file.isBinary) throw new Error('Binary files must be staged or unstaged as a whole.');
  const patch = buildPatchForHunks(params.file, params.selections, { reverse: Boolean(params.reverse) });
  const args = ['apply', '--cached', '--recount', '--whitespace=nowarn'];
  if (params.reverse) args.push('--reverse');
  args.push('-');
  await applyPatchStdin(runner, v, args, patch);
}

/** Discard a hunk or selected lines from the working tree by reverse-applying the real patch. */
export async function discardHunk(
  runner: GitRunner,
  repoPath: string,
  params: { file: FileDiff; hunkIndex: number; lineIndices?: number[] },
): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  resolveRepoPath(v.path, params.file.path);
  if (params.file.isBinary) throw new Error('Binary files must be discarded as a whole.');
  const patch = buildPartialPatch(params.file, params.hunkIndex, params.lineIndices, true);
  await applyPatchStdin(runner, v, ['apply', '--reverse', '--recount', '--whitespace=nowarn', '-'], patch);
}

export async function discardFiles(
  runner: GitRunner,
  repoPath: string,
  paths: string[],
  includeUntracked = false,
): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  assertPaths(paths);
  const statusOut = await runner.text(v.path, ['status', '--porcelain=v2', '-z', '--untracked-files=all'], { env: { GIT_OPTIONAL_LOCKS: '0' } });
  // Lazy import to avoid circular init order.
  const { parsePorcelainV2 } = await import('./repository');
  const status = parsePorcelainV2(statusOut);
  for (const p of paths) {
    const abs = resolveRepoPath(v.path, p);
    const change = status.files.find((f) => f.path === p || f.origPath === p);
    if (change?.kind === 'untracked') {
      if (!includeUntracked) throw new Error(`Untracked file requires explicit confirmation: ${p}`);
      rmSync(abs, { recursive: true, force: true });
    } else if (change?.kind === 'added' && !(await isTrackedInHead(runner, v, p))) {
      // Staged new file that does not exist in HEAD: unstage and remove.
      await runner.run(v.path, ['rm', '--cached', '-f', '-q', '--', p]);
      rmSync(abs, { recursive: true, force: true });
    } else if (await isTrackedInHead(runner, v, p)) {
      await runner.run(v.path, ['restore', '--source=HEAD', '--staged', '--worktree', '--', p]);
    } else {
      // File is tracked in index only (e.g. intent-to-add): remove from index and worktree.
      await runner.run(v.path, ['rm', '--cached', '-f', '-q', '--', p]);
      rmSync(abs, { recursive: true, force: true });
    }
  }
}

export async function discardAll(runner: GitRunner, repoPath: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const statusOut = await runner.text(v.path, ['status', '--porcelain=v2', '-z', '--untracked-files=all'], { env: { GIT_OPTIONAL_LOCKS: '0' } });
  const { parsePorcelainV2 } = await import('./repository');
  const status = parsePorcelainV2(statusOut);
  const has = await hasHead(runner, v);
  if (has) await runner.run(v.path, ['reset', '--hard', '-q', 'HEAD']);
  else await runner.run(v.path, ['rm', '--cached', '-r', '-q', '--ignore-unmatch', '.']);
  for (const f of status.files) {
    if (f.kind === 'untracked') {
      try {
        const abs = resolveRepoPath(v.path, f.path);
        rmSync(abs, { recursive: true, force: true });
      } catch {
        /* ignored unsafe path */
      }
    }
  }
  // Clean up empty directories left behind by removed untracked files (best effort, never traverses upward).
  for (const f of status.files) {
    if (f.kind !== 'untracked') continue;
    let dir = dirname(resolve(v.path, f.path));
    while (dir.length > v.path.length && dir.startsWith(v.path)) {
      try {
        if (!statSync(dir).isDirectory()) break;
        const { readdirSync, rmdirSync } = await import('node:fs');
        if (readdirSync(dir).length === 0) rmdirSync(dir);
        else break;
      } catch {
        break;
      }
      dir = dirname(dir);
    }
  }
}

export function buildCommitMessage(opts: CommitOptions): string {
  const summary = opts.message.replace(/\r\n/g, '\n').split('\n')[0].trim();
  if (!summary) throw new Error('Commit summary is required');
  const extraBody = opts.message.split('\n').slice(1).join('\n').trim();
  const description = [extraBody, (opts.description ?? '').trim()].filter(Boolean).join('\n\n');
  const trailers: string[] = [];
  if (opts.signoff) {
    // Git adds the real Signed-off-by line with --signoff; no manual trailer needed.
  }
  for (const ca of opts.coAuthors ?? []) {
    const name = ca.name.trim().replace(/[\r\n<>]/g, '');
    const email = ca.email.trim().replace(/[\r\n<>]/g, '');
    if (!name || !email.includes('@')) throw new Error('Co-authors need a name and a valid email address');
    trailers.push(`Co-authored-by: ${name} <${email}>`);
  }
  return [summary, description, trailers.join('\n')].filter((s) => s.length > 0).join('\n\n') + '\n';
}

export async function createCommit(runner: GitRunner, repoPath: string, opts: CommitOptions): Promise<{ sha: string; details: CommitDetails }> {
  const v = await validateRepo(runner, repoPath);
  const message = buildCommitMessage(opts);
  const args = ['commit', '-F', '-'];
  if (opts.amend) args.push('--amend');
  if (opts.allowEmpty) args.push('--allow-empty');
  if (opts.sign) args.push('-S');
  if (opts.signoff) args.push('--signoff');
  if (opts.noVerify) args.push('--no-verify');
  try {
    await runner.run(v.path, args, { input: message, timeoutMs: 180000, env: { GIT_EDITOR: 'true' } });
  } catch (err) {
    // Preserve hooks protections: unless --no-verify was explicit, surface hook failure.
    throw err;
  }
  const sha = (await runner.text(v.path, ['rev-parse', 'HEAD'])).trim();
  const details = await getCommitDetails(runner, v.path, sha);
  return { sha, details };
}

export async function saveFileContent(runner: GitRunner, repoPath: string, relPath: string, content: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const abs = resolveRepoPath(v.path, relPath);
  if (!existsSync(abs)) throw new Error(`File does not exist: ${relPath}`);
  writeFileSync(abs, content, 'utf8');
}

export async function createFile(runner: GitRunner, repoPath: string, relPath: string, content = ''): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const abs = resolveRepoPath(v.path, relPath);
  if (existsSync(abs)) throw new Error(`File already exists: ${relPath}`);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

export async function deleteFile(runner: GitRunner, repoPath: string, relPath: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const abs = resolveRepoPath(v.path, relPath);
  if (!existsSync(abs)) throw new Error(`File does not exist: ${relPath}`);
  const st = statSync(abs);
  if (st.isDirectory()) rmSync(abs, { recursive: true, force: true });
  else rmSync(abs, { force: true });
}

/** Read a file from the working tree for the in-app editor (delegates to diff.readWorkingFile). */
export async function readEditorFile(runner: GitRunner, repoPath: string, relPath: string, rev?: string): Promise<{ path: string; content: string; language: string; isBinary: boolean }> {
  const { readWorkingFile, getFileAtRevision, languageFromPath } = await import('./diff');
  const v = await validateRepo(runner, repoPath);
  if (rev) {
    const res = await getFileAtRevision(runner, v.path, rev, relPath);
    return { path: relPath, content: res.content, language: languageFromPath(relPath), isBinary: res.isBinary };
  }
  return readWorkingFile(v, relPath);
}

export function readFileStrict(repoRoot: string, relPath: string): string {
  const abs = resolve(repoRoot, relPath);
  return readFileSync(abs, 'utf8');
}
