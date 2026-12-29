import { describe, expect, it } from 'vitest';
import type { KnownRepo, Workspace } from '../../src/shared/types';
import { formatDate } from '../../src/renderer/utils/format';
import {
  DEFAULT_REPO_SORT, groupRepoRows, repoChangedAt, repoStatus, sortRepoRows,
  type RepoLookups,
} from '../../src/renderer/utils/repoTable';

const repo = (name: string, over: Partial<KnownRepo> = {}): KnownRepo => ({
  path: `C:\\work\\${name}`,
  name,
  bookmark: false,
  lastOpenedAt: 0,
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

describe('repoStatus', () => {
  it('classifies conflict, operation, modified, clean and missing states', () => {
    expect(repoStatus(repo('conflict', { dirty: true, conflictedCount: 2 })).key).toBe('conflict');
    expect(repoStatus(repo('merge', { dirty: true, operationKind: 'merge' })).key).toBe('operation');
    expect(repoStatus(repo('dirty', { dirty: true, fileCount: 1 })).key).toBe('modified');
    expect(repoStatus(repo('clean')).key).toBe('clean');
    expect(repoStatus(repo('gone', { missing: true, conflictedCount: 1, dirty: true })).key).toBe('missing');
  });
});

describe('sortRepoRows', () => {
  it('sorts by status severity in ascending order and reverses for descending', () => {
    const rows = [
      repo('clean'),
      repo('modified', { dirty: true, fileCount: 1 }),
      repo('missing', { missing: true }),
      repo('conflict', { dirty: true, conflictedCount: 1 }),
      repo('operation', { operationKind: 'rebase' }),
    ];
    expect(sortRepoRows(rows, { key: 'status', dir: 'asc' }).map((r) => r.name)).toEqual([
      'conflict', 'operation', 'modified', 'clean', 'missing',
    ]);
    expect(sortRepoRows(rows, { key: 'status', dir: 'desc' }).map((r) => r.name)).toEqual([
      'missing', 'clean', 'modified', 'operation', 'conflict',
    ]);
  });

  it('defaults to modified repositories first and orders each status group by recent modification', () => {
    const rows = [
      repo('clean-old', { lastOpenedAt: 10 }),
      repo('clean-new', { lastOpenedAt: 90 }),
      repo('modified-old', { dirty: true, fileCount: 1, lastModifiedAt: 100, lastOpenedAt: 500 }),
      repo('modified-new', { dirty: true, fileCount: 2, lastModifiedAt: 300, lastOpenedAt: 50 }),
      repo('conflict', { dirty: true, conflictedCount: 1, lastModifiedAt: 200 }),
    ];
    expect(sortRepoRows(rows, DEFAULT_REPO_SORT).map((r) => r.name)).toEqual([
      'conflict', 'modified-new', 'modified-old', 'clean-new', 'clean-old',
    ]);
    expect(sortRepoRows(rows, { key: 'modified', dir: 'desc' }).map((r) => r.name).slice(0, 3)).toEqual([
      'modified-new', 'conflict', 'modified-old',
    ]);
    expect(repoChangedAt(repo('changed', { lastModifiedAt: 300, lastOpenedAt: 50 }))).toBe(300);
    expect(repoChangedAt(repo('opened', { lastOpenedAt: 50 }))).toBe(50);
  });

  it('sorts by display alias, branch, workspace, account and last opened', () => {
    const workspaces: Workspace[] = [
      { id: 'w1', name: 'Alpha', color: '#000', repoPaths: [], createdAt: 1, updatedAt: 1 },
      { id: 'w2', name: 'Beta', color: '#000', repoPaths: [], createdAt: 1, updatedAt: 1 },
    ];
    const lookups: RepoLookups = { workspaces, accountLabels: { a1: 'GitHub', a2: 'GitLab' } };
    const rows = [
      repo('z', { alias: 'beta-repo', lastOpenedAt: 10, currentBranch: 'main', workspaceId: 'w2', gitAccountId: 'a2' }),
      repo('a', { alias: 'Alpha-repo', lastOpenedAt: 30, currentBranch: 'dev', workspaceId: 'w1', gitAccountId: 'a1' }),
      repo('m', { lastOpenedAt: 20, currentBranch: 'feature', gitAccountId: 'a1' }),
    ];
    expect(sortRepoRows(rows, { key: 'name', dir: 'asc' }, lookups).map((r) => r.name)).toEqual(['a', 'z', 'm']);
    expect(sortRepoRows(rows, { key: 'branch', dir: 'asc' }, lookups).map((r) => r.currentBranch)).toEqual(['dev', 'feature', 'main']);
    expect(sortRepoRows(rows, { key: 'lastOpened', dir: 'desc' }, lookups).map((r) => r.lastOpenedAt)).toEqual([30, 20, 10]);
    expect(sortRepoRows(rows, { key: 'workspace', dir: 'asc' }, lookups).map((r) => r.name)).toEqual(['a', 'z', 'm']);
    expect(sortRepoRows(rows, { key: 'account', dir: 'asc' }, lookups).map((r) => r.name)).toEqual(['a', 'm', 'z']);
  });
});

describe('groupRepoRows', () => {
  it('groups by status in severity order and keeps row order inside groups', () => {
    const rows = [
      repo('b-clean'),
      repo('a-modified', { dirty: true, fileCount: 1 }),
      repo('c-clean'),
      repo('conflict', { dirty: true, conflictedCount: 1 }),
    ];
    const sorted = sortRepoRows(rows, { key: 'name', dir: 'asc' });
    const groups = groupRepoRows(sorted, 'status');
    expect(groups.map((g) => g.label)).toEqual(['Conflict', 'Modified', 'Clean']);
    expect(groups.map((g) => g.rows.length)).toEqual([1, 1, 2]);
    expect(groups[2].rows.map((r) => r.name)).toEqual(['b-clean', 'c-clean']);
  });

  it('groups by last opened calendar day, newest first, with a Never opened group', () => {
    const now = new Date(2026, 11, 20, 12, 0, 0).getTime();
    const today = new Date(2026, 11, 20, 8, 0, 0).getTime();
    const yesterday = new Date(2026, 11, 19, 8, 0, 0).getTime();
    const older = new Date(2026, 11, 15, 8, 0, 0).getTime();
    const rows = [
      repo('never'),
      repo('older', { lastOpenedAt: older }),
      repo('today', { lastOpenedAt: today }),
      repo('yesterday', { lastOpenedAt: yesterday }),
    ];
    const groups = groupRepoRows(rows, 'lastOpened', {}, now);
    expect(groups.map((g) => g.label)).toEqual([
      'Today', 'Yesterday', formatDate(older, 'DD MMM YYYY'), 'Never opened',
    ]);
    expect(groups.map((g) => g.rows.map((r) => r.name))).toEqual([
      ['today'], ['yesterday'], ['older'], ['never'],
    ]);
  });

  it('groups by workspace list order with unassigned last', () => {
    const workspaces: Workspace[] = [
      { id: 'w1', name: 'Alpha', color: '#000', repoPaths: [], createdAt: 1, updatedAt: 1 },
      { id: 'w2', name: 'Beta', color: '#000', repoPaths: [], createdAt: 1, updatedAt: 1 },
    ];
    const rows = [
      repo('none'),
      repo('beta', { workspaceId: 'w2' }),
      repo('alpha', { workspaceId: 'w1' }),
    ];
    const groups = groupRepoRows(rows, 'workspace', { workspaces });
    expect(groups.map((g) => g.label)).toEqual(['Alpha', 'Beta', 'Unassigned']);
  });

  it('returns one unlabeled group when grouping is disabled', () => {
    const rows = [repo('a'), repo('b')];
    expect(groupRepoRows(rows, 'none')).toEqual([{ key: 'all', label: '', rows }]);
    expect(groupRepoRows([], 'none')).toEqual([]);
  });
});
