import { describe, expect, it, vi } from 'vitest';
import type { RepoSnapshot } from '../../src/shared/types';
import { checkoutBranchInRepoAction, createBranchInRepoAction } from '../../src/renderer/actions';
import { useApp } from '../../src/renderer/store';

function snap(partial: Partial<RepoSnapshot> & { branch?: string; files?: unknown[]; stashes?: unknown[] }): RepoSnapshot {
  const { branch = 'main', files = [], stashes = [], ...rest } = partial;
  return {
    path: 'D:/work/demo',
    name: 'demo',
    gitDir: '.git',
    commonDir: '.git',
    bare: false,
    shallow: false,
    head: { type: 'branch', branch, sha: 'abc123' },
    files,
    branches: [],
    remotes: [],
    tags: [],
    stashes,
    worktrees: [],
    submodules: [],
    operation: { kind: null, conflicts: [] },
    lfs: { enabled: false },
    isEmpty: false,
    ahead: 0,
    behind: 0,
    updatedAt: 1,
    ...rest,
  } as unknown as RepoSnapshot;
}

function installFake(git: ReturnType<typeof vi.fn>, choice: string | null) {
  const toast = vi.fn();
  const showError = vi.fn();
  const choiceDialog = vi.fn(async () => choice);
  useApp.setState({
    repoStates: { 'D:/work/demo': snap({ files: [{ path: 'a.txt', kind: 'modified', staged: false, unstaged: true, conflicted: false }] }) },
    git,
    toast,
    showError,
    choiceDialog,
  } as never);
  return { toast, showError, choiceDialog };
}

describe('dirty branch workflow', () => {
  it('offers bring / leave / discard choices and stashes automatically when leaving changes behind', async () => {
    const markerStash = { sha: 'stash1', index: 0, message: 'atlasgit-left:main:1' };
    const git = vi.fn(async (_repo: string, command: string, args?: Record<string, unknown>) => {
      if (command === 'stashPush') return snap({ files: [], stashes: [markerStash], branch: 'main' });
      if (command === 'checkout') {
        expect(args?.target).toBe('feature/new');
        return snap({ files: [], stashes: [markerStash], branch: 'feature/new' });
      }
      throw new Error(`unexpected command ${command}`);
    });
    const { choiceDialog } = installFake(git, 'leave');
    const result = await checkoutBranchInRepoAction('D:/work/demo', 'feature/new');
    expect(result?.leftOn).toBe('main');
    expect(choiceDialog).toHaveBeenCalledTimes(1);
    const spec = choiceDialog.mock.calls[0][0] as { options: { key: string }[] };
    expect(spec.options.map((o) => o.key)).toEqual(['bring', 'leave', 'discard']);
    expect(git.mock.calls.map((c) => c[1])).toEqual(['stashPush', 'checkout']);
  });

  it('stashes, switches and re-applies automatically when bringing changes after a blocked checkout', async () => {
    const stash = { sha: 'stash2', index: 0, message: 'atlasgit-bring:feature:1' };
    let checkoutAttempts = 0;
    const git = vi.fn(async (_repo: string, command: string) => {
      if (command === 'checkout') {
        checkoutAttempts += 1;
        if (checkoutAttempts === 1) {
          throw new Error('error: Your local changes to the following files would be overwritten by checkout: a.txt');
        }
        return snap({ files: [], stashes: [stash], branch: 'feature' });
      }
      if (command === 'stashPush') return snap({ files: [], stashes: [stash], branch: 'main' });
      if (command === 'stashApply') {
        return snap({ files: [{ path: 'a.txt', kind: 'modified', staged: false, unstaged: true, conflicted: false }], stashes: [], branch: 'feature' });
      }
      throw new Error(`unexpected command ${command}`);
    });
    installFake(git, 'bring');
    const result = await checkoutBranchInRepoAction('D:/work/demo', 'feature');
    expect(result?.snap.head.branch).toBe('feature');
    expect(result?.snap.files).toHaveLength(1);
    expect(git.mock.calls.map((c) => c[1])).toEqual(['checkout', 'stashPush', 'checkout', 'stashApply']);
  });

  it('does not discard changes when the target branch is invalid', async () => {
    const git = vi.fn(async (_repo: string, command: string) => {
      if (command === 'checkout') throw new Error('fatal: invalid reference: missing-branch');
      throw new Error(`unexpected command ${command}`);
    });
    const { toast } = installFake(git, 'discard');
    const result = await checkoutBranchInRepoAction('D:/work/demo', 'missing-branch');
    expect(result).toBeNull();
    expect(git.mock.calls.map((c) => c[1])).toEqual(['checkout']);
    expect(toast).toHaveBeenCalledWith('error', expect.stringContaining('Could not switch'), expect.anything());
  });

  it('creates a new branch while leaving changes linked to the previous branch', async () => {
    const stash = { sha: 'stash3', index: 0, message: 'atlasgit-left:main:1' };
    const git = vi.fn(async (_repo: string, command: string) => {
      if (command === 'stashPush') return snap({ files: [], stashes: [stash] });
      if (command === 'createBranch') return snap({ files: [], stashes: [stash], branch: 'feature/new' });
      throw new Error(`unexpected command ${command}`);
    });
    installFake(git, 'leave');
    const result = await createBranchInRepoAction('D:/work/demo', 'feature/new', undefined, true);
    expect(result?.leftOn).toBe('main');
    expect(result?.snap?.head.branch).toBe('feature/new');
    expect(git.mock.calls.map((c) => c[1])).toEqual(['stashPush', 'createBranch']);
  });

  it('restores changes left on a branch automatically when switching back to it', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    });
    try {
      const stash = { sha: 'stash4', index: 0, message: 'atlasgit-left:main:1' };
      const git = vi.fn(async (_repo: string, command: string, args?: Record<string, unknown>) => {
        if (command === 'stashPush') return snap({ files: [], stashes: [stash], branch: 'main' });
        if (command === 'checkout') {
          if (args?.target === 'feature') return snap({ files: [], stashes: [stash], branch: 'feature' });
          return snap({ files: [], stashes: [stash], branch: 'main' });
        }
        if (command === 'stashApply') {
          return snap({
            files: [{ path: 'a.txt', kind: 'modified', staged: false, unstaged: true, conflicted: false }],
            stashes: [], branch: 'main',
          });
        }
        throw new Error(`unexpected command ${command}`);
      });
      installFake(git, 'leave');
      const first = await checkoutBranchInRepoAction('D:/work/demo', 'feature');
      expect(first?.leftOn).toBe('main');
      // Switching back to the original branch is now clean and must restore the linked stash automatically.
      useApp.setState({
        repoStates: { 'D:/work/demo': snap({ files: [], stashes: [stash], branch: 'feature' }) },
        git,
      } as never);
      const second = await checkoutBranchInRepoAction('D:/work/demo', 'main');
      expect(second?.leftOn).toBeUndefined();
      expect(second?.snap.files).toHaveLength(1);
      expect(git.mock.calls.slice(-2).map((c) => c[1])).toEqual(['checkout', 'stashApply']);
      const saved = JSON.parse(store.values().next().value as string) as Record<string, unknown>;
      expect(saved.main).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
