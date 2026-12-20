import { describe, expect, it } from 'vitest';
import { analyzeRepo } from '../../src/renderer/utils/repoActions';
import type { KnownRepo } from '../../src/shared/types';

const repo = (over: Partial<KnownRepo> = {}): KnownRepo => ({
  path: 'C:\\work\\demo',
  name: 'demo',
  bookmark: false,
  lastOpenedAt: 1,
  currentBranch: 'main',
  dirty: false,
  ahead: 0,
  behind: 0,
  missing: false,
  fileCount: 0,
  stagedCount: 0,
  unstagedCount: 0,
  untrackedCount: 0,
  conflictedCount: 0,
  upstream: 'origin/main',
  upstreamGone: false,
  operationKind: '',
  hasRemote: true,
  headType: 'branch',
  ...over,
});

describe('analyzeRepo', () => {
  it('reports clean and in-sync repositories as needing no action', () => {
    const res = analyzeRepo(repo());
    expect(res.label).toBe('Clean');
    expect(res.needsAttention).toBe(false);
    expect(res.canCommit).toBe(false);
    expect(res.canPush).toBe(false);
    expect(res.canPull).toBe(false);
    expect(res.summary).toContain('clean');
  });

  it('recommends commit only for uncommitted work with nothing to push', () => {
    const res = analyzeRepo(repo({ dirty: true, fileCount: 3, stagedCount: 1, unstagedCount: 1, untrackedCount: 1 }));
    expect(res.label).toBe('Commit only');
    expect(res.canCommit).toBe(true);
    expect(res.canPush).toBe(false);
    expect(res.needsAttention).toBe(true);
    expect(res.summary).toContain('1 staged');
    expect(res.summary).toContain('1 unstaged');
    expect(res.summary).toContain('1 untracked');
  });

  it('recommends push only for commits ahead of upstream', () => {
    const res = analyzeRepo(repo({ ahead: 2 }));
    expect(res.label).toBe('Push only');
    expect(res.canPush).toBe(true);
    expect(res.canCommit).toBe(false);
    expect(res.summary).toContain('2 commits to push');
  });

  it('recommends commit and push when both are pending', () => {
    const res = analyzeRepo(repo({ dirty: true, fileCount: 2, unstagedCount: 2, ahead: 1 }));
    expect(res.label).toBe('Commit & push');
    expect(res.canCommit).toBe(true);
    expect(res.canPush).toBe(true);
    expect(res.priority).toBeGreaterThan(75);
  });

  it('treats a branch without an upstream as unpushed when a remote exists', () => {
    const res = analyzeRepo(repo({ upstream: '', ahead: 0, hasRemote: true }));
    expect(res.label).toBe('Push only');
    expect(res.noUpstream).toBe(true);
    expect(res.canPush).toBe(true);
  });

  it('does not offer push when there is no remote', () => {
    const res = analyzeRepo(repo({ upstream: '', hasRemote: false, remoteUrl: '' }));
    expect(res.canPush).toBe(false);
    expect(res.needsAttention).toBe(false);
  });

  it('recommends pull only when behind and disables pull hints when dirty separately', () => {
    const res = analyzeRepo(repo({ behind: 4 }));
    expect(res.label).toBe('Pull only');
    expect(res.canPull).toBe(true);
    const both = analyzeRepo(repo({ behind: 4, ahead: 1 }));
    expect(both.label).toBe('Pull & push');
    expect(both.canPull).toBe(true);
    expect(both.canPush).toBe(true);
  });

  it('prioritizes in-progress operations and reports conflicts', () => {
    const res = analyzeRepo(repo({ operationKind: 'rebase', dirty: true, fileCount: 1, conflictedCount: 1 }));
    expect(res.label).toBe('Resolve operation');
    expect(res.operation).toBe('rebase');
    expect(res.canCommit).toBe(false);
    expect(res.canPush).toBe(false);
    expect(res.summary).toContain('rebase in progress');
    expect(res.priority).toBe(100);
  });

  it('flags missing repositories without offering actions', () => {
    const res = analyzeRepo(repo({ missing: true }));
    expect(res.label).toBe('Path missing');
    expect(res.needsAttention).toBe(false);
    expect(res.canCommit).toBe(false);
    expect(res.canPush).toBe(false);
  });

  it('supports older known-repo records that only have dirty/ahead/behind', () => {
    const legacy: KnownRepo = { path: 'C:\\work\\old', name: 'old', bookmark: false, lastOpenedAt: 1, currentBranch: 'main', dirty: true, ahead: 0, behind: 0, remoteUrl: 'https://example.test/old.git' };
    const res = analyzeRepo(legacy);
    expect(res.files).toBe(1);
    expect(res.canCommit).toBe(true);
    expect(res.dirty).toBe(true);
    expect(res.hasRemote).toBe(true);
  });
});
