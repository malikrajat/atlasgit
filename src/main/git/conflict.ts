import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConflictChoice, ConflictFileData } from '../../shared/types';
import {
  countConflictMarkers, parseConflictMarkers, resolveSegment, serializeSegments, unresolvedCount,
} from '../../shared/conflict';
import type { GitRunner } from './runner';
import { getRepoSnapshot, validateRepo, type ValidatedRepo } from './repository';
import { resolveRepoPath } from './diff';

const READ_ENV = { GIT_OPTIONAL_LOCKS: '0' };

async function showStage(runner: GitRunner, v: ValidatedRepo, stage: number, path: string): Promise<string> {
  try {
    const res = await runner.run(v.path, ['show', `:${stage}:${path.replace(/\\/g, '/')}`], { env: READ_ENV });
    return res.stdout;
  } catch {
    return '';
  }
}

async function commitSubject(runner: GitRunner, v: ValidatedRepo, sha?: string): Promise<string> {
  if (!sha) return '';
  try {
    return (await runner.text(v.path, ['show', '-s', '--format=%s', sha], { env: READ_ENV })).trim();
  } catch {
    return '';
  }
}

function readGitFile(gitDir: string, name: string): string | undefined {
  try {
    const p = join(gitDir, name);
    if (!existsSync(p)) return undefined;
    return readFileSync(p, 'utf8').trim();
  } catch {
    return undefined;
  }
}

export async function getConflictFile(runner: GitRunner, repoPath: string, relPath: string): Promise<ConflictFileData> {
  const v = await validateRepo(runner, repoPath);
  const abs = resolveRepoPath(v.path, relPath);
  const snap = await getRepoSnapshot(runner, v.path, v);
  const [baseText, oursText, theirsText] = await Promise.all([
    showStage(runner, v, 1, relPath),
    showStage(runner, v, 2, relPath),
    showStage(runner, v, 3, relPath),
  ]);
  let workingText = '';
  if (existsSync(abs)) {
    try {
      workingText = readFileSync(abs, 'utf8');
    } catch {
      workingText = '';
    }
  }
  const binary = [baseText, oursText, theirsText, workingText].some((t) => t.includes('\u0000'));
  if (binary) {
    return {
      path: relPath,
      oursLabel: 'Ours',
      theirsLabel: 'Theirs',
      baseLabel: 'Base',
      oursText: '',
      baseText: '',
      theirsText: '',
      workingText: '',
      binary: true,
      hasMarkers: false,
      conflictCount: 0,
      segments: [],
    };
  }
  const oursSha = snap.head.sha;
  const theirsSha = readGitFile(v.gitDir, 'MERGE_HEAD')?.split(/\s+/)[0]
    ?? readGitFile(v.gitDir, 'CHERRY_PICK_HEAD')
    ?? readGitFile(v.gitDir, 'REVERT_HEAD')
    ?? readGitFile(v.gitDir, 'REBASE_HEAD');
  const oursSubject = await commitSubject(runner, v, oursSha);
  const theirsSubject = await commitSubject(runner, v, theirsSha);
  const oursBranch = snap.head.type === 'branch' ? snap.head.branch : snap.operation.rebaseHeadName;
  const theirsName = theirsSha ? `${theirsSha.slice(0, 7)}${theirsSubject ? ` · ${theirsSubject}` : ''}` : 'Incoming';
  const oursName = oursSha ? `${oursSha.slice(0, 7)}${oursSubject ? ` · ${oursSubject}` : ''}` : 'Current';
  const parsed = parseConflictMarkers(workingText);
  return {
    path: relPath,
    oursLabel: `Current${oursBranch ? ` (${oursBranch})` : ''} — ${oursName}`,
    theirsLabel: `Incoming — ${theirsName}`,
    baseLabel: 'Common ancestor (index stage 1)',
    oursCommit: oursSha,
    theirsCommit: theirsSha,
    oursText,
    baseText,
    theirsText,
    workingText,
    binary: false,
    hasMarkers: parsed.hasMarkers,
    conflictCount: parsed.conflictCount,
    segments: parsed.segments,
  };
}

export async function resolveConflict(runner: GitRunner, repoPath: string, relPath: string, content: string, markResolved = true): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const abs = resolveRepoPath(v.path, relPath);
  if (markResolved && countConflictMarkers(content) > 0) {
    throw new Error('Cannot mark the file resolved while conflict markers remain.');
  }
  writeFileSync(abs, content, 'utf8');
  if (markResolved) await runner.run(v.path, ['add', '--', relPath]);
}

export async function resolveBinaryConflict(runner: GitRunner, repoPath: string, relPath: string, choice: 'ours' | 'theirs' | 'base'): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  resolveRepoPath(v.path, relPath);
  if (choice === 'ours') {
    await runner.run(v.path, ['checkout', '--ours', '--', relPath]);
  } else if (choice === 'theirs') {
    await runner.run(v.path, ['checkout', '--theirs', '--', relPath]);
  } else {
    const res = await runner.run(v.path, ['show', `:1:${relPath.replace(/\\/g, '/')}`]);
    writeFileSync(resolveRepoPath(v.path, relPath), res.stdout, 'utf8');
  }
  await runner.run(v.path, ['add', '--', relPath]);
}

/** Apply a choice to the Nth conflict block of a working file that contains markers; returns the new text. */
export function applyChoiceToWorkingText(workingText: string, choice: ConflictChoice | 'both-reverse', conflictOrdinal: number): string {
  const eol = workingText.includes('\r\n') ? '\r\n' : '\n';
  const parsed = parseConflictMarkers(workingText);
  let seen = 0;
  const segments = parsed.segments.map((seg) => {
    if (seg.type !== 'conflict') return seg;
    const idx = seen;
    seen += 1;
    if (idx !== conflictOrdinal) return seg;
    return resolveSegment(seg, choice);
  });
  return serializeSegments(segments, eol);
}

export function conflictSummary(workingText: string): { conflicts: number; unresolved: number } {
  const parsed = parseConflictMarkers(workingText);
  return { conflicts: parsed.conflictCount, unresolved: unresolvedCount(parsed.segments) };
}
