import type { KnownRepo } from '../../shared/types';

export type RepoActionLabel =
  | 'Resolve operation'
  | 'Commit, pull & push'
  | 'Commit & pull'
  | 'Commit & push'
  | 'Pull & push'
  | 'Commit only'
  | 'Push only'
  | 'Pull only'
  | 'Clean'
  | 'Path missing';

export interface RepoInsight {
  label: RepoActionLabel;
  /** Short human sentence describing exactly what is waiting in this repository. */
  summary: string;
  dirty: boolean;
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
  files: number;
  ahead: number;
  behind: number;
  unpushed: boolean;
  noUpstream: boolean;
  gone: boolean;
  hasRemote: boolean;
  detached: boolean;
  unborn: boolean;
  operation: string;
  canCommit: boolean;
  canPush: boolean;
  canPull: boolean;
  needsAttention: boolean;
  priority: number;
  missing: boolean;
}

/**
 * Derives a concrete, actionable status for a repository from the cached fields in KnownRepo.
 * Works with older records that only have `dirty`, `ahead`, `behind` (graceful fallback to 1 file).
 */
export function analyzeRepo(r: KnownRepo): RepoInsight {
  const missing = Boolean(r.missing);
  const operation = (r.operationKind ?? '').trim();
  const files = r.fileCount ?? (r.dirty ? 1 : 0);
  const conflicted = r.conflictedCount ?? 0;
  const staged = r.stagedCount ?? 0;
  const unstaged = r.unstagedCount ?? 0;
  const untracked = r.untrackedCount ?? 0;
  const dirty = Boolean(r.dirty) || files > 0 || conflicted > 0;
  const ahead = r.ahead ?? 0;
  const behind = r.behind ?? 0;
  const headType = r.headType ?? (r.currentBranch === 'detached HEAD' ? 'detached' : r.currentBranch ? 'branch' : 'unborn');
  const detached = headType === 'detached';
  const unborn = headType === 'unborn';
  const hasBranch = Boolean(r.currentBranch) && !detached;
  const hasRemote = r.hasRemote ?? Boolean(r.remoteUrl);
  const gone = Boolean(r.upstreamGone);
  const hasUpstream = Boolean((r.upstream ?? '').trim());
  const noUpstream = hasBranch && !unborn && hasRemote && !hasUpstream && !gone;
  const unpushed = hasBranch && !unborn && hasRemote && (ahead > 0 || noUpstream || gone);
  const canCommit = !missing && !operation && dirty;
  const canPush = !missing && !operation && unpushed;
  const canPull = !missing && !operation && hasBranch && hasRemote && behind > 0;
  const needsAttention = !missing && (Boolean(operation) || dirty || unpushed || behind > 0);

  let label: RepoActionLabel = 'Clean';
  if (missing) label = 'Path missing';
  else if (operation) label = 'Resolve operation';
  else if (dirty && behind > 0 && unpushed) label = 'Commit, pull & push';
  else if (dirty && behind > 0) label = 'Commit & pull';
  else if (dirty && unpushed) label = 'Commit & push';
  else if (unpushed && behind > 0) label = 'Pull & push';
  else if (dirty) label = 'Commit only';
  else if (unpushed) label = 'Push only';
  else if (behind > 0) label = 'Pull only';

  const parts: string[] = [];
  if (operation) {
    parts.push(`${operation} in progress${conflicted > 0 ? ` · ${conflicted} conflict${conflicted === 1 ? '' : 's'}` : ''}`);
  } else if (dirty) {
    const fileBits: string[] = [];
    if (staged > 0) fileBits.push(`${staged} staged`);
    if (unstaged > 0) fileBits.push(`${unstaged} unstaged`);
    if (untracked > 0) fileBits.push(`${untracked} untracked`);
    if (conflicted > 0) fileBits.push(`${conflicted} conflicted`);
    const count = files > 0 ? files : staged + unstaged + untracked + conflicted;
    parts.push(`${count} file${count === 1 ? '' : 's'} changed${fileBits.length ? ` (${fileBits.join(', ')})` : ''}`);
  }
  if (unpushed) {
    if (ahead > 0) parts.push(`${ahead} commit${ahead === 1 ? '' : 's'} to push`);
    else if (gone) parts.push('upstream branch is gone');
    else parts.push('branch not pushed yet');
  }
  if (behind > 0) parts.push(`${behind} commit${behind === 1 ? '' : 's'} behind remote`);
  if (!parts.length) {
    if (missing) parts.push('Folder is missing on disk');
    else if (detached) parts.push('Detached HEAD · working tree clean');
    else if (unborn) parts.push('No commits yet');
    else parts.push('Working tree clean and up to date');
  }
  const summary = parts.join(' · ');

  let priority = 0;
  if (missing) priority = -1;
  else if (operation) priority = 100;
  else if (dirty && behind > 0 && unpushed) priority = 95;
  else if (dirty && unpushed) priority = 90;
  else if (dirty && behind > 0) priority = 85;
  else if (unpushed && behind > 0) priority = 80;
  else if (dirty) priority = 75;
  else if (unpushed) priority = 70;
  else if (behind > 0) priority = 60;

  return {
    label, summary, dirty, staged, unstaged, untracked, conflicted, files, ahead, behind,
    unpushed, noUpstream, gone, hasRemote, detached, unborn, operation,
    canCommit, canPush, canPull, needsAttention, priority, missing,
  };
}
