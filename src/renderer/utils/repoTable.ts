import type { KnownRepo, Workspace } from '../../shared/types';
import { formatDate } from './format';
import { analyzeRepo } from './repoActions';

export type RepoStatusKey = 'conflict' | 'operation' | 'modified' | 'clean' | 'missing';

export interface RepoStatusMeta {
  key: RepoStatusKey;
  label: string;
  tone: 'red' | 'amber' | 'green';
  rank: number;
}

/**
 * Collapses a repository's live Git state into one primary status for display,
 * sorting and grouping. Conflicts and in-progress operations take precedence
 * over the plain modified/clean split so they are always surfaced.
 */
export function repoStatus(r: KnownRepo): RepoStatusMeta {
  const insight = analyzeRepo(r);
  if (insight.missing) return { key: 'missing', label: 'Path missing', tone: 'red', rank: 4 };
  if (insight.conflicted > 0) return { key: 'conflict', label: 'Conflict', tone: 'red', rank: 0 };
  if (insight.operation) return { key: 'operation', label: 'Operation in progress', tone: 'red', rank: 1 };
  if (insight.dirty) return { key: 'modified', label: 'Modified', tone: 'amber', rank: 2 };
  return { key: 'clean', label: 'Clean', tone: 'green', rank: 3 };
}

export type RepoSortKey = 'name' | 'workspace' | 'account' | 'branch' | 'status' | 'modified' | 'lastOpened';
export type SortDir = 'asc' | 'desc';

export interface RepoSortState {
  key: RepoSortKey;
  dir: SortDir;
}

/** Default repository listing order: worked-on/modified repositories first, clean repositories last. */
export const DEFAULT_REPO_SORT: RepoSortState = { key: 'status', dir: 'asc' };

/** Most recent meaningful change signal: working-tree modification time, falling back to last opened. */
export function repoChangedAt(r: KnownRepo): number {
  return (r.lastModifiedAt && r.lastModifiedAt > 0) ? r.lastModifiedAt : (r.lastOpenedAt || 0);
}

export interface RepoLookups {
  workspaces?: Workspace[];
  accountLabels?: Record<string, string>;
}

export type RepoGroupBy = 'none' | 'status' | 'lastOpened' | 'workspace' | 'account';

export interface RepoGroup {
  key: string;
  label: string;
  rows: KnownRepo[];
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export function repoDisplayName(r: KnownRepo): string {
  return r.alias || r.name;
}

export function repoWorkspaceName(r: KnownRepo, workspaces: Workspace[] = []): string {
  if (!r.workspaceId) return 'Unassigned';
  return workspaces.find((w) => w.id === r.workspaceId)?.name ?? 'Unassigned';
}

export function repoAccountLabel(r: KnownRepo, accountLabels: Record<string, string> = {}): string {
  if (!r.gitAccountId) return 'Auto-detect';
  return accountLabels[r.gitAccountId] ?? r.gitAccountId;
}

export function compareRepoRows(a: KnownRepo, b: KnownRepo, sort: RepoSortState, lookups: RepoLookups = {}): number {
  let diff = 0;
  switch (sort.key) {
    case 'name':
      diff = collator.compare(repoDisplayName(a), repoDisplayName(b));
      break;
    case 'workspace':
      diff = collator.compare(repoWorkspaceName(a, lookups.workspaces), repoWorkspaceName(b, lookups.workspaces));
      break;
    case 'account':
      diff = collator.compare(repoAccountLabel(a, lookups.accountLabels), repoAccountLabel(b, lookups.accountLabels));
      break;
    case 'branch':
      diff = collator.compare(a.currentBranch ?? '', b.currentBranch ?? '');
      break;
    case 'status': {
      const rankDiff = repoStatus(a).rank - repoStatus(b).rank;
      if (rankDiff !== 0) {
        diff = sort.dir === 'desc' ? -rankDiff : rankDiff;
      } else {
        // Inside one status group, recently modified repositories stay at the top.
        const recency = (b.lastModifiedAt || 0) - (a.lastModifiedAt || 0);
        diff = recency !== 0 ? recency : (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0);
      }
      break;
    }
    case 'modified':
      diff = repoChangedAt(a) - repoChangedAt(b);
      break;
    case 'lastOpened':
      diff = (a.lastOpenedAt || 0) - (b.lastOpenedAt || 0);
      break;
  }
  if (sort.key !== 'status' && sort.dir === 'desc') diff = -diff;
  if (diff !== 0) return diff;
  return collator.compare(repoDisplayName(a), repoDisplayName(b)) || collator.compare(a.path, b.path);
}

export function sortRepoRows(rows: KnownRepo[], sort: RepoSortState | null, lookups: RepoLookups = {}): KnownRepo[] {
  if (!sort) return rows;
  return [...rows].sort((a, b) => compareRepoRows(a, b, sort, lookups));
}

interface GroupDef {
  key: string;
  label: string;
  order: number;
}

function groupDefFor(r: KnownRepo, groupBy: Exclude<RepoGroupBy, 'none'>, lookups: RepoLookups, now: number): GroupDef {
  switch (groupBy) {
    case 'status': {
      const status = repoStatus(r);
      return { key: `status-${status.key}`, label: status.label, order: status.rank };
    }
    case 'lastOpened': {
      const ts = r.lastOpenedAt;
      if (!ts || !Number.isFinite(ts)) return { key: 'last-never', label: 'Never opened', order: 8.64e15 };
      const nowDate = new Date(now);
      const today = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
      const opened = new Date(ts);
      const openedDay = new Date(opened.getFullYear(), opened.getMonth(), opened.getDate()).getTime();
      const daysAgo = Math.round((today - openedDay) / 86_400_000);
      const label = daysAgo === 0 ? 'Today' : daysAgo === 1 ? 'Yesterday' : formatDate(ts, 'DD MMM YYYY');
      const key = `last-${opened.getFullYear()}-${opened.getMonth() + 1}-${opened.getDate()}`;
      return { key, label, order: -openedDay };
    }
    case 'workspace': {
      const ws = r.workspaceId ? lookups.workspaces?.find((w) => w.id === r.workspaceId) : undefined;
      if (!ws) return { key: 'ws-unassigned', label: 'Unassigned', order: 1_000_000 };
      const idx = lookups.workspaces?.findIndex((w) => w.id === ws.id) ?? -1;
      return { key: `ws-${ws.id}`, label: ws.name, order: idx >= 0 ? idx : 999_999 };
    }
    case 'account': {
      const label = repoAccountLabel(r, lookups.accountLabels);
      return { key: `acc-${r.gitAccountId ?? 'auto'}`, label, order: r.gitAccountId ? 1 : 0 };
    }
  }
}

/**
 * Groups rows that are already ordered (sorted). Group order is deterministic:
 * status severity, most recent calendar day first, workspace list order, then
 * account name. Rows keep the caller's sort inside each group.
 */
export function groupRepoRows(
  rows: KnownRepo[],
  groupBy: RepoGroupBy,
  lookups: RepoLookups = {},
  now: number = Date.now(),
): RepoGroup[] {
  if (groupBy === 'none') return rows.length ? [{ key: 'all', label: '', rows }] : [];
  const grouped = new Map<string, GroupDef & { rows: KnownRepo[] }>();
  for (const r of rows) {
    const def = groupDefFor(r, groupBy, lookups, now);
    const existing = grouped.get(def.key);
    if (existing) existing.rows.push(r);
    else grouped.set(def.key, { ...def, rows: [r] });
  }
  return [...grouped.values()]
    .sort((a, b) => a.order - b.order || collator.compare(a.label, b.label))
    .map(({ key, label, rows: groupedRows }) => ({ key, label, rows: groupedRows }));
}
