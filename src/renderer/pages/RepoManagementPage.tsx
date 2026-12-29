import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  Cloud,
  Download,
  ExternalLink,
  FolderGit2,
  FolderOpen,
  FolderSearch,
  GitBranch,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  Users,
  X,
  ArrowDownToLine,
  GitMerge,
} from 'lucide-react';
import { useApp } from '../store';
import type { KnownRepo, SharedWorkspace, TabState } from '../../shared/types';
import { knownRepoWebLink } from '../../shared/repoUrl';
import { relativeTime } from '../utils/format';
import { analyzeRepo } from '../utils/repoActions';
import { openRepoWebLink } from '../utils/repoBrowser';
import {
  DEFAULT_REPO_SORT, groupRepoRows, repoChangedAt, repoDisplayName, repoStatus, sortRepoRows,
  type RepoGroupBy, type RepoLookups, type RepoSortKey, type RepoSortState,
} from '../utils/repoTable';
import { EmptyState, Spinner } from '../components/ui';
import { openWorkspaceForm } from './StartPage';

function errMsg(err: unknown): string {
  const e = err as { message?: string; stderr?: string };
  return `${e?.message ?? String(err)}${e?.stderr ? `\n${e.stderr.split('\n').slice(0, 3).join('\n')}` : ''}`;
}

async function reloadRepoState(): Promise<void> {
  const [knownRepos, workspaces] = await Promise.all([window.atlas.repos.list(), window.atlas.repos.listWorkspaces()]);
  useApp.setState({ knownRepos, workspaces });
}

function parseSharedRepos(text: string): SharedWorkspace['repos'] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const [name, url, branch] = line.split('|').map((x) => x.trim());
    return { name: name || url || 'repo', url: url || undefined, defaultBranch: branch || undefined };
  });
}

const HOSTING_ACCOUNT_KINDS = ['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed', 'bitbucket', 'bitbucket-datacenter', 'azure-devops', 'azure-devops-server'];

export function RepoManagementPage({ tab }: { tab: TabState }) {
  const s = useApp();
  const [selected, setSelected] = useState<string>(typeof tab.data?.workspaceId === 'string' && tab.data.workspaceId ? tab.data.workspaceId : 'all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<RepoSortState | null>(DEFAULT_REPO_SORT);
  const [groupBy, setGroupBy] = useState<RepoGroupBy>('none');
  const [shared, setShared] = useState<SharedWorkspace[]>([]);
  const [sharedLoading, setSharedLoading] = useState(false);
  const [sharedError, setSharedError] = useState('');
  const [bulk, setBulk] = useState<{ label: string; current: number; total: number; repo: string } | null>(null);
  const [bulkResults, setBulkResults] = useState<string[] | null>(null);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const tableTopRailRef = useRef<HTMLDivElement | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const [tableScrollWidth, setTableScrollWidth] = useState(0);
  const [tableOverflows, setTableOverflows] = useState(false);
  const teamConnected = Boolean(s.bootInfo?.teamConnected);

  const loadShared = useCallback(async (): Promise<void> => {
    if (!s.bootInfo?.teamConnected) { setShared([]); return; }
    setSharedLoading(true); setSharedError('');
    try { setShared(await window.atlas.team.invoke('listSharedWorkspaces', {} as never)); }
    catch (err) { setSharedError(errMsg(err)); }
    finally { setSharedLoading(false); }
  }, [s.bootInfo?.teamConnected]);

  useEffect(() => { void loadShared(); }, [loadShared]);
  useEffect(() => { void s.refreshKnownRepos(); }, []);
  useEffect(() => {
    const ws = tab.data?.workspaceId;
    setSelected(typeof ws === 'string' && ws ? ws : 'all');
  }, [tab.data?.workspaceId]);

  const openRepoTabPaths = useMemo(() => new Set(
    s.tabs.filter((t) => t.kind === 'repo' && t.repoPath).map((t) => (t.repoPath as string).replace(/\\/g, '/').toLowerCase()),
  ), [s.tabs]);
  const openRepoTabCount = s.tabs.filter((t) => t.kind === 'repo' && !t.pinned).length;
  const isRepoOpen = (path: string): boolean => openRepoTabPaths.has(path.replace(/\\/g, '/').toLowerCase());

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return s.knownRepos.filter((r) => {
      if (selected === 'unassigned') { if (r.workspaceId) return false; }
      else if (selected !== 'all' && r.workspaceId !== selected) return false;
      if (q) {
        const hay = `${r.alias ?? ''} ${r.name} ${r.path} ${r.currentBranch ?? ''} ${repoStatus(r).label} ${analyzeRepo(r).summary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [s.knownRepos, selected, search]);

  const selectedWs = s.workspaces.find((w) => w.id === selected);
  const scopeLabel = selected === 'all' ? 'all repositories' : selected === 'unassigned' ? 'unassigned repositories' : `repo group “${selectedWs?.name ?? ''}”`;

  const setWorkspace = async (path: string, workspaceId: string | null): Promise<void> => {
    try {
      const knownRepos = await window.atlas.repos.update({ path, workspaceId });
      const workspaces = await window.atlas.repos.listWorkspaces();
      useApp.setState({ knownRepos, workspaces });
    } catch (err) { s.toast('error', 'Could not move repository', errMsg(err)); }
  };

  const gitAccounts = useMemo(() => s.providers.filter((p) => HOSTING_ACCOUNT_KINDS.includes(p.kind)), [s.providers]);
  const accountLabels = useMemo<Record<string, string>>(() => {
    const labels: Record<string, string> = {};
    for (const p of gitAccounts) labels[p.id] = `${p.label}${p.username ? ` · @${p.username}` : ''}${p.isDefault ? ' (default)' : ''}`;
    return labels;
  }, [gitAccounts]);
  const accountOptions = [{ label: 'Auto-detect (owner / default)', value: '' }, ...gitAccounts.map((p) => ({
    label: accountLabels[p.id], value: p.id,
  }))];
  const lookups = useMemo<RepoLookups>(() => ({ workspaces: s.workspaces, accountLabels }), [s.workspaces, accountLabels]);
  const sortedRows = useMemo(() => sortRepoRows(rows, sort ?? DEFAULT_REPO_SORT, lookups), [rows, sort, lookups]);
  const groups = useMemo(() => groupRepoRows(sortedRows, groupBy, lookups), [sortedRows, groupBy, lookups]);
  const syncTableScrollMetrics = useCallback((): void => {
    const scroller = tableScrollRef.current;
    if (!scroller) return;
    const width = scroller.scrollWidth;
    // The scroller's vertical scrollbar makes its client area slightly narrower
    // than the rail above it. Extend the rail's scroll range by the same amount
    // so it reaches the same right edge as the native bottom scrollbar.
    const verticalScrollbar = Math.max(0, scroller.offsetWidth - scroller.clientWidth);
    const railWidth = width + verticalScrollbar;
    setTableScrollWidth((prev) => (prev === railWidth ? prev : railWidth));
    setTableOverflows((prev) => {
      const next = width > scroller.clientWidth + 1;
      return prev === next ? prev : next;
    });
    const rail = tableTopRailRef.current;
    if (rail && Math.abs(rail.scrollLeft - scroller.scrollLeft) > 1) rail.scrollLeft = scroller.scrollLeft;
  }, []);
  useEffect(() => {
    const scroller = tableScrollRef.current;
    if (!scroller) return;
    syncTableScrollMetrics();
    const observer = new ResizeObserver(syncTableScrollMetrics);
    observer.observe(scroller);
    if (tableRef.current) observer.observe(tableRef.current);
    const frame = window.requestAnimationFrame(syncTableScrollMetrics);
    return () => { observer.disconnect(); window.cancelAnimationFrame(frame); };
  }, [groups, syncTableScrollMetrics]);
  const syncTableFromTopRail = (): void => {
    const scroller = tableScrollRef.current;
    const rail = tableTopRailRef.current;
    if (scroller && rail && Math.abs(scroller.scrollLeft - rail.scrollLeft) > 1) scroller.scrollLeft = rail.scrollLeft;
  };
  const syncTopRailFromTable = (): void => {
    const scroller = tableScrollRef.current;
    const rail = tableTopRailRef.current;
    if (scroller && rail && Math.abs(rail.scrollLeft - scroller.scrollLeft) > 1) rail.scrollLeft = scroller.scrollLeft;
  };
  const toggleSort = (key: RepoSortKey): void => {
    setSort((cur) => (cur && cur.key === key && cur.dir === 'asc' ? { key, dir: 'desc' } : { key, dir: 'asc' }));
  };
  const setGitAccount = async (path: string, gitAccountId: string): Promise<void> => {
    try {
      const knownRepos = await window.atlas.repos.update({ path, gitAccountId: gitAccountId || null });
      useApp.setState({ knownRepos });
    } catch (err) { s.toast('error', 'Could not bind Git account', errMsg(err)); }
  };

  const editAlias = async (r: KnownRepo): Promise<void> => {
    const v = await s.openForm({
      title: `Repository settings — ${r.name}`, submitLabel: 'Save', size: 'sm',
      description: r.path,
      fields: [
        { name: 'alias', label: 'Display alias', value: r.alias ?? '', placeholder: 'Shown on tabs and lists instead of the folder name' },
        { name: 'bookmark', label: 'Bookmark (pinned in the repository switcher)', type: 'checkbox', value: Boolean(r.bookmark) },
        { name: 'workspaceId', label: 'Repo Group', type: 'select', value: r.workspaceId ?? '', options: [{ label: 'Unassigned', value: '' }, ...s.workspaces.map((w) => ({ label: w.name, value: w.id }))] },
        { name: 'gitAccountId', label: 'Git account (push/pull token & optional commit identity)', type: 'select', value: r.gitAccountId ?? '', options: accountOptions, hint: 'Auto-detect matches the remote repository owner to a connected account, then uses that provider\'s default account.' },
      ],
      onSubmit: async (val) => {
        const knownRepos = await window.atlas.repos.update({ path: r.path, alias: String(val.alias), bookmark: Boolean(val.bookmark), workspaceId: String(val.workspaceId) || null, gitAccountId: String(val.gitAccountId) || null });
        const workspaces = await window.atlas.repos.listWorkspaces();
        useApp.setState({ knownRepos, workspaces });
      },
    }).catch(() => null);
    void v;
  };

  const removeRepo = async (r: KnownRepo): Promise<void> => {
    const ok = await s.confirmDialog({
      title: `Remove “${r.alias || r.name}” from AtlasGit?`, danger: true, confirmLabel: 'Remove from AtlasGit',
      message: 'Removes this repository from recent lists, tabs and repo groups inside AtlasGit. Nothing on disk is modified or deleted.',
      details: [r.path], onConfirm: async () => { const knownRepos = await window.atlas.repos.remove(r.path); const workspaces = await window.atlas.repos.listWorkspaces(); useApp.setState({ knownRepos, workspaces }); },
    }); void ok;
  };

  const toggleBookmark = async (r: KnownRepo): Promise<void> => {
    try { const knownRepos = await window.atlas.repos.update({ path: r.path, bookmark: !r.bookmark }); useApp.setState({ knownRepos }); } catch (err) { s.toast('error', 'Could not update bookmark', errMsg(err)); }
  };

  const runBulk = async (kind: 'fetch' | 'pull', mode: 'ff' | 'ff-only' | 'rebase' | 'merge' = 'ff'): Promise<void> => {
    const targets = rows.filter((r) => !r.missing);
    if (!targets.length) { s.toast('info', 'Nothing to do', 'No available repositories in the current filter.'); return; }
    setBulk({ label: kind === 'fetch' ? 'Fetching' : `Pulling (${mode})`, current: 0, total: targets.length, repo: '' });
    const lines: string[] = [];
    for (let i = 0; i < targets.length; i += 1) {
      const r = targets[i];
      setBulk({ label: kind === 'fetch' ? 'Fetching' : `Pulling (${mode})`, current: i + 1, total: targets.length, repo: r.alias || r.name });
      try {
        if (kind === 'fetch') {
          const res = await window.atlas.git.invoke(r.path, 'fetch', { all: true, prune: s.prefs.autoPrune });
          const summary = res.summary.trim().split('\n').slice(-1)[0] ?? '';
          lines.push(`✓ ${r.alias || r.name}: fetch complete${summary ? ` — ${summary.slice(0, 100)}` : ''}`);
        } else {
          const snap = await window.atlas.git.invoke(r.path, 'pull', { mode });
          lines.push(snap.operation.kind ? `⚠ ${r.alias || r.name}: ${snap.operation.kind} paused with ${snap.operation.conflicts.length} conflict(s)` : `✓ ${r.alias || r.name}: pull complete (${snap.head.branch ?? 'HEAD'})`);
        }
      } catch (err) {
        lines.push(`✗ ${r.alias || r.name}: ${errMsg(err).split('\n')[0]}`);
      }
    }
    setBulk(null); setBulkResults(lines);
    await s.refreshKnownRepos();
    const active = s.tabs.find((t) => t.id === s.activeTabId);
    if (active?.kind === 'repo' && active.repoPath) await s.refreshRepo(active.repoPath);
  };

  const startPullAll = async (): Promise<void> => {
    const targets = rows.filter((r) => !r.missing).length;
    if (!targets) { s.toast('info', 'Nothing to pull', 'No available repositories in the current filter.'); return; }
    const v = await s.openForm({
      title: `Pull ${targets} repositor${targets === 1 ? 'y' : 'ies'}`, submitLabel: 'Pull now', size: 'sm',
      description: `Runs git pull sequentially in each available repository in ${scopeLabel}. A conflict in one repository does not stop the others; review each paused operation in that repository tab.`,
      fields: [{ name: 'mode', label: 'Pull strategy', type: 'select', value: 'ff', options: [{ label: 'Fast-forward if possible (default)', value: 'ff' }, { label: 'Fast-forward only', value: 'ff-only' }, { label: 'Rebase', value: 'rebase' }, { label: 'Merge', value: 'merge' }] }],
      onSubmit: async (val) => { await runBulk('pull', String(val.mode) as 'ff' | 'ff-only' | 'rebase' | 'merge'); },
    }).catch(() => null);
    void v;
  };

  // Shared repo group forms (team server)
  const sharedForm = async (existing?: SharedWorkspace): Promise<void> => {
    const v = await s.openForm({
      title: existing ? `Edit shared repo group “${existing.name}”` : 'Create shared repo group', submitLabel: existing ? 'Save shared repo group' : 'Create shared repo group', size: 'md',
      description: 'Shared repo groups are stored on your self-hosted AtlasGit Team Server so organization members can see repository provisioning metadata. This requires the admin role on the server.',
      fields: [
        { name: 'name', label: 'Name', value: existing?.name ?? '', required: true },
        { name: 'description', label: 'Description', value: existing?.description ?? '' },
        { name: 'color', label: 'Color', type: 'select', value: existing?.color ?? '#4f9cff', options: ['#4f9cff', '#34d399', '#f59e0b', '#a78bfa', '#fb7185', '#22d3ee'].map((c) => ({ label: c, value: c })) },
        { name: 'repos', label: 'Repositories (one per line)', type: 'textarea', rows: 4, value: (existing?.repos ?? []).map((r) => `${r.name} | ${r.url ?? ''} | ${r.defaultBranch ?? ''}`).join('\n'), placeholder: 'web | https://github.com/acme/web.git | main\napi | git@github.com:acme/api.git | main', hint: 'Format: name | clone URL | default branch' },
      ],
      onSubmit: async (val) => {
        const repos = parseSharedRepos(String(val.repos));
        if (existing) await window.atlas.team.invoke('updateSharedWorkspace', { id: existing.id, name: String(val.name), description: String(val.description), color: String(val.color), repos });
        else await window.atlas.team.invoke('createSharedWorkspace', { name: String(val.name), description: String(val.description), color: String(val.color), repos });
        await loadShared();
      },
    }).catch((err) => { if (err) s.toast('error', 'Shared repo group action failed', errMsg(err)); return null; });
    void v;
  };

  const deleteShared = async (ws: SharedWorkspace): Promise<void> => {
    const ok = await s.confirmDialog({
      title: `Delete shared repo group “${ws.name}”?`, danger: true, confirmLabel: 'Delete on server',
      message: 'Removes the shared repo group from the team server. Local repo groups and repositories on disk are not affected.',
      onConfirm: async () => { try { await window.atlas.team.invoke('deleteSharedWorkspace', { id: ws.id }); await loadShared(); } catch (err) { s.toast('error', 'Delete failed', errMsg(err)); throw err; } },
    }); void ok;
  };

  const sortHeader = (key: RepoSortKey, label: string) => {
    const active = sort?.key === key;
    const dir = active ? sort?.dir : undefined;
    return (
      <th aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button
          type="button"
          className={`th-sort ${active ? 'active' : ''}`}
          onClick={() => toggleSort(key)}
          title={`Sort by ${label.toLowerCase()}`}
        >
          {label}
          {active
            ? (dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)
            : <ArrowUpDown size={11} className="th-sort-idle" />}
        </button>
      </th>
    );
  };

  return (
    <div className="page rm-page">
      <div className="page-inner">
        <div className="page-header">
          <div className="ph-icon"><FolderGit2 size={24} /></div>
          <div>
            <h1>Repositories & Groups</h1>
            <p>Manage known repositories, bookmarks, aliases, local repo groups and organization-shared repo groups. Run multi-repository fetch and pull with per-repository results.</p>
          </div>
          <div className="page-actions">
            <button className="btn" onClick={() => s.newTab('remote-repo')} title="Browse and manage remote GitHub repositories, releases, rules, access, Pages and insights without cloning"><Cloud size={14} /> GitHub Remote</button>
            <button className="btn" onClick={() => s.newTab('github-hub')} title="Open GitHub Hub for notifications, organizations, audit/SSO, Gists, Sponsors, Copilot and Marketplace/Apps"><Users size={14} /> GitHub Hub</button>
            <button className="btn" onClick={() => s.openCustomModal('folder-import')} title="Scan a master folder and import every Git repository inside it at once"><FolderSearch size={14} /> Import Folder</button>
            <button className="btn" disabled={Boolean(bulk)} onClick={() => void s.refreshKnownRepos()}><RefreshCw size={14} className={bulk ? 'spin' : ''} /> Refresh All</button>
            <button className="btn" disabled={Boolean(bulk)} onClick={() => void runBulk('fetch')}><Download size={14} /> Fetch all remotes</button>
            <button className="btn primary" disabled={Boolean(bulk)} onClick={() => void startPullAll()}><ArrowDownToLine size={14} /> Pull All</button>
          </div>
        </div>

        {bulk && (
          <div className="notice info u-mb-14">
            <Spinner size={14} />
            <span><b>{bulk.label}</b> {bulk.current}/{bulk.total}: {bulk.repo}…</span>
          </div>
        )}
        {bulkResults && (
          <div className="card u-mb-14">
            <div className="row between u-mb-8"><h3 className="u-m-0"><Layers size={14} /> Multi-repository operation results</h3><button title="Close details" className="icon-btn sm" onClick={() => setBulkResults(null)}><X size={14} /></button></div>
            <pre className="u-m-0 u-ws-pre-wrap u-font-mono u-fs-11-5 u-lh-1-6 u-color-text-2 u-select-text">{bulkResults.join('\n')}</pre>
          </div>
        )}

        <div className="rm-layout">
          <div className="stack">
            <div className="side-card">
              <h3><FolderGit2 size={13} /> Local Repo Groups <span className="grow" /><button className="icon-btn xs" title="Open the dedicated Repo Groups page" onClick={() => s.newTab('repo-groups')}><Layers size={13} /></button><button className="icon-btn xs" title="New repo group" onClick={() => openWorkspaceForm()}><Plus size={14} /></button></h3>
              <button className={`ws-item ${selected === 'all' ? 'active' : ''}`} onClick={() => setSelected('all')}><Layers size={14} /><span className="ws-name">All Repositories</span><span className="dim">{s.knownRepos.length}</span></button>
              <button className={`ws-item ${selected === 'unassigned' ? 'active' : ''}`} onClick={() => setSelected('unassigned')}><FolderOpen size={14} /><span className="ws-name">Unassigned</span><span className="dim">{s.knownRepos.filter((r) => !r.workspaceId).length}</span></button>
              {s.workspaces.map((ws) => (
                <div key={ws.id} className="row u-gap-2">
                  <button className={`ws-item ${selected === ws.id ? 'active' : ''}`} onClick={() => setSelected(ws.id)} title={ws.description || ws.name}>
                    <span className="color-dot color-dot-d10" style={{ background: ws.color }} /><span className="ws-name">{ws.name}</span><span className="dim">{ws.repoPaths.length}</span>
                  </button>
                  <button className="icon-btn xs" title="Edit repo group" onClick={() => openWorkspaceForm(ws)}><Pencil size={12} /></button>
                  <button className="icon-btn xs" title="Delete repo group" onClick={async () => { const ok = await s.confirmDialog({ title: `Delete repo group “${ws.name}”?`, danger: true, confirmLabel: 'Delete repo group', message: 'Only the grouping is deleted. Repository files are untouched; repositories become unassigned.', onConfirm: async () => { await window.atlas.repos.deleteWorkspace(ws.id); await reloadRepoState(); if (selected === ws.id) setSelected('all'); } }); void ok; }}><Trash2 size={12} /></button>
                </div>
              ))}
              {s.workspaces.length === 0 && <div className="field-hint u-mt-8">Create a repo group to organize repositories for Radar filtering and multi-repository fetch/pull.</div>}
            </div>
            <div className="side-card">
              <h3><Bookmark size={13} /> Bookmarks</h3>
              {s.knownRepos.filter((r) => r.bookmark).length === 0 && <div className="field-hint">Star a repository in the table to pin it to the repository switcher and this section.</div>}
              {s.knownRepos.filter((r) => r.bookmark).map((r) => (
                <button key={r.path} className="ws-item" onClick={() => { if (!r.missing) void s.openRepo(r.path); }} title={r.path}><Star size={13} color="var(--tag)" fill="var(--tag)" /><span className="ws-name">{r.alias || r.name}</span></button>
              ))}
            </div>
          </div>

          <div className="stack">
            <div className="rm-table-wrap">
              <div className="rm-toolbar">
                <div className="commit-search u-flex-1 u-max-w-380 u-h-30">
                  <Search size={13} color="var(--text-4)" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter repositories by name, path, branch or status…" className="u-w-100pct" />
                  {search && <button title="Clear search" className="icon-btn xs" onClick={() => setSearch('')}><X size={12} /></button>}
                </div>
                <label className="row u-gap-4 u-fs-11-5 dim u-ws-nowrap" title="Group repositories by column">
                  <span>Group by</span>
                  <select
                    className="select u-w-auto u-p-6-26-6-8"
                    value={groupBy}
                    onChange={(e) => setGroupBy(e.target.value as RepoGroupBy)}
                    aria-label="Group repositories by"
                  >
                    <option value="none">None</option>
                    <option value="status">Status</option>
                    <option value="lastOpened">Last opened</option>
                    <option value="workspace">Repo Group</option>
                    <option value="account">Git account</option>
                  </select>
                </label>
                <span className="grow" />
                <span className="dim u-fs-11-5">{rows.length} repositor{rows.length === 1 ? 'y' : 'ies'} in {scopeLabel}</span>
                {openRepoTabCount > 0 && (
                  <button className="mini-btn" title="Close every repository tab to tidy the tab bar. Repositories stay listed here and can be reopened anytime." onClick={() => s.closeRepoTabs()}>
                    <X size={12} /> Close {openRepoTabCount} repo tab{openRepoTabCount === 1 ? '' : 's'}
                  </button>
                )}
                <button className="mini-btn" onClick={() => void s.openRepoDialog()}><FolderOpen size={12} /> Open Repo…</button>
              </div>
              {rows.length === 0 ? (
                <EmptyState icon={<FolderGit2 size={22} />} title={s.knownRepos.length === 0 ? 'No repositories yet' : 'No repositories in this view'} actions={<>
                  <button className="btn primary sm" onClick={() => void s.openRepoDialog()}><FolderOpen size={13} /> Open Repository</button>
                  <button className="btn sm" onClick={() => s.openCustomModal('folder-import')}><FolderSearch size={13} /> Import Folder</button>
                </>}>
                  {s.knownRepos.length === 0 ? 'Open, clone, initialize or import a whole folder of Git repositories. They will be listed here with live branch and status information.' : 'Try a different repo group filter or clear the search box.'}
                </EmptyState>
              ) : (
                <>
                  {tableOverflows && (
                    <div
                      ref={tableTopRailRef}
                      className="rm-table-scroll-top"
                      onScroll={syncTableFromTopRail}
                      role="group"
                      aria-label="Scroll repositories table horizontally"
                      title="Drag to scroll the repositories table sideways"
                    >
                      <div style={{ width: `${tableScrollWidth}px` }} />
                    </div>
                  )}
                  <div className="rm-table-scroll" ref={tableScrollRef} onScroll={syncTopRailFromTable}>
                    <table className="data-table" ref={tableRef}>
                  <thead>
                    <tr>
                      <th className="u-w-34" />
                      {sortHeader('name', 'Repository')}
                      {sortHeader('workspace', 'Repo Group')}
                      {sortHeader('account', 'Git account')}
                      {sortHeader('branch', 'Branch')}
                      {sortHeader('status', 'Status')}
                      {sortHeader('modified', 'Last modified')}
                      {sortHeader('lastOpened', 'Last opened')}
                      <th className="u-text-right">Actions</th>
                    </tr>
                  </thead>
                  {groups.map((group) => (
                    <tbody key={group.key}>
                      {groupBy !== 'none' && (
                        <tr className="group-row">
                          <td colSpan={9}>
                            <span className="group-label">{group.label}</span>
                            <span className="badge">{group.rows.length}</span>
                          </td>
                        </tr>
                      )}
                      {group.rows.map((r) => {
                        const insight = analyzeRepo(r);
                        const status = repoStatus(r);
                        const webLink = knownRepoWebLink(r);
                        return (
                          <tr key={r.path}>
                            <td><button className="icon-btn xs" title={r.bookmark ? 'Remove bookmark' : 'Bookmark repository'} onClick={() => void toggleBookmark(r)}><Star size={14} color={r.bookmark ? 'var(--tag)' : undefined} fill={r.bookmark ? 'var(--tag)' : 'none'} /></button></td>
                            <td>
                              <div className="cell-main"><FolderGit2 size={14} color="var(--accent)" /><button onClick={() => { if (r.missing) s.toast('warning', 'Repository path is missing', r.path); else void s.openRepo(r.path); }} className="u-text-left">{repoDisplayName(r)}</button>{r.missing && <span className="badge red">missing</span>}{!r.missing && isRepoOpen(r.path) && <span className="badge blue" title="This repository currently has an open tab">open tab</span>}</div>
                              <div className="cell-sub" title={r.path}>{r.path}</div>
                            </td>
                            <td>
                              <select className="select sm u-min-w-130" value={r.workspaceId ?? ''} onChange={(e) => void setWorkspace(r.path, e.target.value || null)}>
                                <option value="">Unassigned</option>
                                {s.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                              </select>
                            </td>
                            <td>
                              <select className="select sm u-min-w-150" value={r.gitAccountId ?? ''} onChange={(e) => void setGitAccount(r.path, e.target.value)} title="Account used for HTTPS push/pull and optional commit author identity">
                                {accountOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                              </select>
                            </td>
                            <td>{r.currentBranch ? <span className="badge"><GitBranch size={10} /> {r.currentBranch}</span> : <span className="dim">—</span>}</td>
                            <td title={insight.summary}>
                              <div className="row wrap u-gap-4">
                                {status.key === 'missing' ? <span className="badge red">path missing</span>
                                  : status.key === 'conflict' ? <span className="badge red"><GitMerge size={10} /> {insight.conflicted > 1 ? `${insight.conflicted} conflicts` : 'conflict'}</span>
                                    : status.key === 'operation' ? <span className="badge red"><GitMerge size={10} /> {insight.operation} in progress</span>
                                      : status.key === 'modified' ? <span className="badge amber">modified</span>
                                        : <span className="badge green">clean</span>}
                                {status.key === 'conflict' && insight.operation && <span className="badge red">{insight.operation} in progress</span>}
                                {(r.ahead ?? 0) > 0 && <span className="badge green">↑{r.ahead}</span>}
                                {(r.behind ?? 0) > 0 && <span className="badge amber">↓{r.behind}</span>}
                              </div>
                            </td>
                            <td className="dim u-fs-11-5 u-ws-nowrap" title={r.lastModifiedAt ? 'Newest changed file in the working tree' : 'Falls back to last opened time when the working tree is clean'}>{relativeTime(repoChangedAt(r)) || '—'}</td>
                            <td className="dim u-fs-11-5 u-ws-nowrap">{relativeTime(r.lastOpenedAt) || '—'}</td>
                            <td>
                              <div className="cell-actions">
                                <button className="icon-btn sm" title="Open repository" disabled={r.missing} onClick={() => void s.openRepo(r.path)}><FolderOpen size={14} /></button>
                                <button className="icon-btn sm" title={webLink ? `${webLink.label} — ${webLink.url}` : 'Open in browser (no GitHub/GitLab/other remote web URL configured)'} disabled={!webLink} onClick={() => void openRepoWebLink(webLink, repoDisplayName(r))}><ExternalLink size={13} /></button>
                                <button className="icon-btn sm" title="Refresh status" disabled={r.missing} onClick={async () => { await window.atlas.repos.refresh([r.path]); await reloadRepoState(); }}><RefreshCw size={13} /></button>
                                <button className="icon-btn sm" title="Alias, bookmark, repo group & Git account" onClick={() => void editAlias(r)}><Pencil size={13} /></button>
                                <button className="icon-btn sm" title="Remove from AtlasGit (keeps files)" onClick={() => void removeRepo(r)}><Trash2 size={13} /></button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  ))}
                    </table>
                  </div>
                </>
              )}
            </div>

            <div className="card">
              <div className="row between u-mb-8">
                <h3 className="u-m-0"><Cloud size={14} /> Shared repo groups <span className="badge purple">Team Server</span></h3>
                <div className="row u-gap-5">
                  <button className="mini-btn" onClick={() => void loadShared()}><RefreshCw size={12} className={sharedLoading ? 'spin' : ''} /> Refresh</button>
                  <button className="mini-btn accent" disabled={!teamConnected || sharedLoading} onClick={() => void sharedForm()} title={teamConnected ? 'Requires organization admin role on the server' : 'Connect the optional Team Server first'}><Plus size={12} /> New shared repo group</button>
                </div>
              </div>
              {!teamConnected ? (
                <div className="notice"><Users size={15} /><span>Shared repo groups live on your optional self-hosted <b>AtlasGit Team Server</b>. Local repo groups work entirely offline. <button className="link-btn" onClick={() => s.newTab('team')}>Connect team server</button></span></div>
              ) : sharedError ? (
                <div className="notice error"><AlertTriangle size={14} /><span>{sharedError}</span></div>
              ) : shared.length === 0 ? (
                <div className="field-hint">{sharedLoading ? 'Loading shared repo groups…' : 'No shared repo groups on this server yet. Creating or editing them requires the admin or owner role.'}</div>
              ) : (
                <div className="integration-grid">
                  {shared.map((ws) => (
                    <div key={ws.id} className="integration-card">
                      <div className="ic-head"><span className="color-dot color-dot-d11" style={{ background: ws.color || 'var(--accent)' }} /><div className="grow"><div className="ic-name">{ws.name}</div><div className="ic-meta">{ws.repos.length} repositories · updated {relativeTime(ws.updatedAt)}</div></div></div>
                      <div className="ic-desc">{ws.description || 'No description.'}</div>
                      {ws.repos.length > 0 && <div className="row wrap u-gap-4">{ws.repos.map((r, i) => <span key={i} className="chip mono u-fs-10-5"><GitBranch size={10} /> {r.name}{r.defaultBranch ? `:${r.defaultBranch}` : ''}</span>)}</div>}
                      <div className="ic-actions">
                        <button className="mini-btn" onClick={() => void sharedForm(ws)}><Pencil size={12} /> Edit</button>
                        <button className="mini-btn danger" onClick={() => void deleteShared(ws)}><Trash2 size={12} /> Delete</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
