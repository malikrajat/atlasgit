import type { RepoSnapshot } from '../../shared/types';

export interface UnpushedState {
  /** Local commits ahead of the tracked upstream (0 when the branch has never been pushed). */
  ahead: number;
  /** True when the current branch has no upstream branch yet. */
  noUpstream: boolean;
  /** True when the tracked upstream branch no longer exists on the remote. */
  gone: boolean;
}

/**
 * Describe local commits that have not reached the remote yet.
 * Returns null for detached/unborn HEADs, repositories without remotes, and in-sync branches.
 */
export function unpushedState(
  snap: Pick<RepoSnapshot, 'ahead' | 'head' | 'remotes' | 'branches'>,
): UnpushedState | null {
  if (snap.head.type !== 'branch' || !snap.head.sha) return null;
  if (snap.remotes.length === 0) return null;
  const current = snap.branches.find((b) => b.isCurrent && !b.isRemote);
  const gone = Boolean(current?.isGone);
  if (snap.ahead > 0) return { ahead: snap.ahead, noUpstream: !snap.head.upstream, gone };
  if (!snap.head.upstream) return { ahead: 0, noUpstream: true, gone: false };
  if (gone) return { ahead: 0, noUpstream: false, gone: true };
  return null;
}
