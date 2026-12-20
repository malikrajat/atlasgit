import { describe, expect, it } from 'vitest';
import { unpushedState } from '../../src/renderer/utils/sync';
import type { BranchInfo, RepoSnapshot } from '../../src/shared/types';

type SyncSnapshot = Pick<RepoSnapshot, 'ahead' | 'head' | 'remotes' | 'branches'>;

const localBranch = (over: Partial<BranchInfo> = {}): BranchInfo => ({
  name: 'main',
  ref: 'refs/heads/main',
  sha: 'a'.repeat(40),
  isCurrent: true,
  isRemote: false,
  ahead: 0,
  behind: 0,
  ...over,
});

const snapshot = (over: Partial<SyncSnapshot> = {}): SyncSnapshot => ({
  ahead: 0,
  head: { type: 'branch', branch: 'main', sha: 'a'.repeat(40), ahead: 0, behind: 0, upstream: 'origin/main' },
  remotes: [{ name: 'origin', fetchUrl: 'https://example.test/repo.git', pushUrl: 'https://example.test/repo.git' }],
  branches: [localBranch({ upstream: 'origin/main' })],
  ...over,
});

describe('unpushedState', () => {
  it('returns null when the branch is in sync with its upstream', () => {
    expect(unpushedState(snapshot())).toBeNull();
  });

  it('reports commits ahead of the tracked upstream', () => {
    const snap = snapshot({
      ahead: 3,
      head: { type: 'branch', branch: 'main', sha: 'b'.repeat(40), ahead: 3, behind: 1, upstream: 'origin/main' },
    });
    expect(unpushedState(snap)).toEqual({ ahead: 3, noUpstream: false, gone: false });
  });

  it('reports a local branch that has never been pushed', () => {
    const snap = snapshot({
      head: { type: 'branch', branch: 'feature/x', sha: 'b'.repeat(40), ahead: 0, behind: 0 },
      branches: [localBranch({ name: 'feature/x' })],
    });
    expect(unpushedState(snap)).toEqual({ ahead: 0, noUpstream: true, gone: false });
  });

  it('reports a deleted upstream branch', () => {
    const snap = snapshot({
      branches: [localBranch({ upstream: 'origin/main', isGone: true })],
    });
    expect(unpushedState(snap)).toEqual({ ahead: 0, noUpstream: false, gone: true });
  });

  it('ignores repositories without remotes, detached HEADs and unborn branches', () => {
    expect(unpushedState(snapshot({ remotes: [] }))).toBeNull();
    expect(unpushedState(snapshot({
      ahead: 2,
      head: { type: 'detached', sha: 'b'.repeat(40), ahead: 2, behind: 0 },
    }))).toBeNull();
    expect(unpushedState(snapshot({
      head: { type: 'unborn', branch: 'main', ahead: 0, behind: 0 },
    }))).toBeNull();
  });
});
