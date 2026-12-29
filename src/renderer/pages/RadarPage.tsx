import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BellOff,
  CircleDot,
  Clock,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  Globe,
  Inbox,
  Pin,
  PinOff,
  RefreshCw,
  Radar,
  Search,
  Star,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useApp } from '../store';
import { PROVIDER_META } from '../../shared/defaults';
import type { Issue, RadarItem, ProviderConfig, PullRequest } from '../../shared/types';
import { formatDate, relativeTime } from '../utils/format';
import { EmptyState, Spinner, StatusPill } from '../components/ui';
import { createBranchInRepoAction } from '../actions';

interface RadarRow {
  id: string;
  kind: 'pr' | 'issue' | 'wip';
  title: string;
  status: string;
  state?: 'open' | 'closed' | 'merged';
  repo: string;
  branch?: string;
  targetBranch?: string;
  url?: string;
  author?: string;
  provider?: string;
  providerId?: string;
  number?: number;
  project?: string;
  key?: string;
  path?: string;
  updatedAt?: string;
  detail?: string;
}

type RadarTab = 'pr' | 'issue' | 'wip' | 'all' | 'snoozed';

function prToItem(pr: PullRequest, provider?: ProviderConfig): RadarRow {
  return {
    id: `pr:${pr.providerId}:${pr.repoFullName}#${pr.number}`, kind: 'pr', title: pr.title, status: pr.state, state: pr.state === 'draft' ? 'open' : pr.state,
    repo: pr.repoFullName, branch: pr.sourceBranch, targetBranch: pr.targetBranch, url: pr.url, author: pr.author,
    provider: provider?.label ?? pr.providerKind, providerId: pr.providerId, number: pr.number, updatedAt: pr.updatedAt,
    detail: `#${pr.number}${pr.draft ? ' · draft' : ''}${pr.conflict ? ' · conflicts' : ''}`,
  };
}

function issueToItem(issue: Issue, provider?: ProviderConfig): RadarRow {
  return {
    id: `issue:${issue.providerId}:${issue.key}`, kind: 'issue', title: issue.title, status: issue.status, state: issue.state,
    repo: issue.project || 'Issues', url: issue.url, author: issue.author, provider: provider?.label ?? issue.providerKind,
    providerId: issue.providerId, key: issue.key, project: issue.project, updatedAt: issue.updatedAt,
    detail: `${issue.key}${issue.assignee ? ` · ${issue.assignee}` : ''}`,
  };
}

function isIssueKind(kind: string): boolean {
  return ['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed', 'azure-devops', 'azure-devops-server', 'jira', 'jira-datacenter', 'trello'].includes(kind);
}

export function RadarPage() {
  const s = useApp();
  const [mode, setMode] = useState<'personal' | 'team'>('personal');
  const [tab, setTab] = useState<RadarTab>('all');
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState('all');
  const [workspaceFilter, setWorkspaceFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [items, setItems] = useState<RadarRow[]>([]);
  const [teamItems, setTeamItems] = useState<RadarItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [teamLoading, setTeamLoading] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [lastLoaded, setLastLoaded] = useState<number | null>(null);

  const connected = useMemo(() => s.providers.filter((p) => p.connected), [s.providers]);

  const loadPersonal = useCallback(async () => {
    setLoading(true); setErrors([]);
    const out: RadarRow[] = [];
    const errs: string[] = [];
    // Local WIP items
    for (const r of s.knownRepos.filter((x) => !x.missing)) {
      out.push({
        id: `wip:${r.path}`, kind: 'wip', title: r.alias || r.name, status: r.dirty ? 'uncommitted changes' : 'clean',
        state: 'open', repo: r.name, branch: r.currentBranch, url: undefined, path: r.path, project: r.workspaceId,
        updatedAt: new Date(r.lastModifiedAt || r.lastOpenedAt).toISOString(), author: s.profiles.find((p) => p.id === s.activeProfileId)?.name,
        detail: r.dirty ? `${r.currentBranch ?? 'detached'} · modified` : (r.currentBranch ?? 'clean'),
      });
    }
    const hosting = connected.filter((p) => PROVIDER_META[p.kind]?.category === 'hosting');
    const trackers = connected.filter((p) => PROVIDER_META[p.kind]?.category === 'issues' || (PROVIDER_META[p.kind]?.category === 'hosting' && p.kind !== 'bitbucket' && p.kind !== 'bitbucket-datacenter'));
    const tasks: Promise<void>[] = [];
    for (const p of hosting) {
      tasks.push(window.atlas.providers.invoke('listPullRequests', { id: p.id, state: 'open' }).then((prs) => {
        for (const pr of prs) out.push(prToItem(pr, p));
      }).catch((err) => { errs.push(`${p.label}: ${(err as { message?: string }).message ?? String(err)}`); }));
    }
    for (const p of trackers) {
      if (!isIssueKind(p.kind)) continue;
      tasks.push(window.atlas.providers.invoke('listIssues', { id: p.id, search: undefined }).then((issues) => {
        for (const issue of issues) out.push(issueToItem(issue, p));
      }).catch((err) => { errs.push(`${p.label} issues: ${(err as { message?: string }).message ?? String(err)}`); }));
    }
    await Promise.allSettled(tasks);
    setItems(out); setErrors(errs); setLastLoaded(Date.now()); setLoading(false);
  }, [connected, s.knownRepos, s.profiles, s.activeProfileId]);

  const loadTeam = useCallback(async () => {
    if (!s.bootInfo?.teamConnected) { setTeamItems([]); return; }
    setTeamLoading(true);
    try {
      const list = await window.atlas.team.invoke('teamRadar', {} as never);
      setTeamItems(list);
      setLastLoaded(Date.now());
    } catch (err) {
      setErrors([(err as { message?: string }).message ?? String(err)]);
    } finally { setTeamLoading(false); }
  }, [s.bootInfo?.teamConnected]);

  useEffect(() => { void loadPersonal(); }, [loadPersonal]);
  useEffect(() => { if (mode === 'team') void loadTeam(); }, [mode, loadTeam]);

  useEffect(() => {
    const onPr = (): void => { if (mode === 'personal') void loadPersonal(); else void loadTeam(); };
    window.addEventListener('atlas:pr-created', onPr);
    window.addEventListener('atlas:issue-created', onPr);
    return () => { window.removeEventListener('atlas:pr-created', onPr); window.removeEventListener('atlas:issue-created', onPr); };
  }, [mode, loadPersonal, loadTeam]);

  const prefs = s.radarPrefs;
  const allItems: RadarRow[] = useMemo(() => {
    if (mode === 'team') {
      return teamItems.map((it) => ({
        id: it.id, kind: it.kind, title: it.title, status: it.status, repo: it.repo, branch: it.branch, url: it.url, author: it.author,
        provider: it.provider, updatedAt: it.updatedAt, detail: it.branch ? `${it.branch}` : undefined,
        providerId: String(it.metadata?.providerId ?? ''), number: typeof it.metadata?.number === 'number' ? it.metadata.number : undefined,
      }));
    }
    return items;
  }, [mode, teamItems, items]);

  const withPrefs = useMemo(() => allItems.map((it) => {
    const p = prefs[it.id];
    const server = mode === 'team' ? teamItems.find((x) => x.id === it.id) : undefined;
    return { ...it, pinned: p?.pinned ?? Boolean(server?.pinned), snoozed: p?.snoozed ?? Boolean(server?.snoozed) };
  }), [allItems, prefs, mode, teamItems]);

  const workspaceKeys = useMemo(() => {
    if (workspaceFilter === 'all') return null;
    const ws = s.workspaces.find((w) => w.id === workspaceFilter);
    if (!ws) return null;
    const paths = new Set(ws.repoPaths.map((p) => p.toLowerCase()));
    const names = new Set(ws.repoPaths.map((p) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop()!.toLowerCase()));
    return { paths, names };
  }, [workspaceFilter, s.workspaces]);

  const matchesFilters = useCallback((it: RadarRow & { pinned?: boolean; snoozed?: boolean }, forSnoozed = false): boolean => {
    if (forSnoozed ? !it.snoozed : it.snoozed) return false;
    if (providerFilter !== 'all' && it.providerId !== providerFilter) return false;
    if (statusFilter !== 'all') {
      if (statusFilter === 'dirty' && !(it.kind === 'wip' && it.status !== 'clean')) return false;
      if (statusFilter === 'clean' && !(it.kind === 'wip' && it.status === 'clean')) return false;
      if (!['dirty', 'clean'].includes(statusFilter) && it.status.toLowerCase() !== statusFilter) return false;
    }
    if (workspaceKeys) {
      if (it.kind === 'wip') { if (!it.path || !workspaceKeys.paths.has(it.path.toLowerCase())) return false; }
      else {
        const rep = it.repo.toLowerCase();
        let ok = false;
        for (const n of workspaceKeys.names) if (rep === n || rep.endsWith(`/${n}`)) { ok = true; break; }
        if (!ok) return false;
      }
    }
    if (search.trim()) {
      const hay = `${it.title} ${it.repo} ${it.branch ?? ''} ${it.author ?? ''} ${it.provider ?? ''} ${it.key ?? ''} ${it.status}`.toLowerCase();
      if (!hay.includes(search.trim().toLowerCase())) return false;
    }
    return true;
  }, [providerFilter, workspaceFilter, statusFilter, search, workspaceKeys]);

  const sortItems = (arr: (RadarRow & { pinned?: boolean; snoozed?: boolean })[]): typeof arr => [...arr].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff) return pinDiff;
    // Local repository cards follow the same rule as the repository list: modified repositories first.
    if (a.kind === 'wip' && b.kind === 'wip') {
      const dirtyDiff = Number(a.status === 'clean') - Number(b.status === 'clean');
      if (dirtyDiff) return dirtyDiff;
    }
    return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''));
  });

  const tabItems = (t: RadarTab): (RadarRow & { pinned?: boolean; snoozed?: boolean })[] => {
    const base = t === 'snoozed' ? withPrefs.filter((x) => matchesFilters(x, true)) : withPrefs.filter((x) => matchesFilters(x, false));
    const byKind = t === 'all' || t === 'snoozed' ? base : base.filter((x) => x.kind === t);
    return sortItems(byKind);
  };
  const shown = tabItems(tab);
  const counts: Record<RadarTab, number> = {
    pr: withPrefs.filter((x) => !x.snoozed && x.kind === 'pr').length,
    issue: withPrefs.filter((x) => !x.snoozed && x.kind === 'issue').length,
    wip: withPrefs.filter((x) => !x.snoozed && x.kind === 'wip').length,
    all: withPrefs.filter((x) => !x.snoozed).length,
    snoozed: withPrefs.filter((x) => x.snoozed).length,
  };
  const tabs: [RadarTab, string][] = [['all', 'All'], ['pr', 'Pull requests'], ['issue', 'Issues'], ['wip', 'WIPs'], ['snoozed', 'Postponed']];

  const togglePref = async (id: string, patch: { pinned?: boolean; snoozed?: boolean }): Promise<void> => {
    try {
      await window.atlas.radar.setPref(id, patch);
      await s.refreshRadarPrefs();
    } catch (err) { s.toast('error', 'Could not update Radar item', (err as { message?: string }).message ?? String(err)); }
  };

  const openItem = (it: RadarRow): void => {
    if (it.kind === 'wip' && it.path) { void s.openRepo(it.path); return; }
    if (it.kind === 'pr' && it.url) { void window.atlas.app.openExternalUrl(it.url); return; }
    if (it.kind === 'issue' && it.url) { void window.atlas.app.openExternalUrl(it.url); return; }
  };

  const createBranchFromItem = async (it: RadarRow): Promise<void> => {
    const repoOptions = s.knownRepos.filter((r) => !r.missing).map((r) => ({ label: `${r.alias || r.name} — ${r.path}`, value: r.path }));
    if (!repoOptions.length) { s.toast('info', 'No local repositories', 'Open a local repository before creating a branch from an issue.'); return; }
    const suggested = `feature/${(it.key || String(it.number ?? 'item')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${it.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32)}`.replace(/-+$/, '');
    const v = await s.openForm({
      title: `Create branch from ${it.key ?? it.title}`, submitLabel: 'Create branch', size: 'sm',
      description: `Branch from a local repository for issue “${it.title}”. The branch is checked out and the repository opens in a tab.`,
      fields: [
        { name: 'repo', label: 'Local repository', type: 'select', value: repoOptions[0].value, options: repoOptions },
        { name: 'branch', label: 'Branch name', value: suggested, required: true },
        { name: 'base', label: 'Base branch / revision (optional)', placeholder: 'Defaults to the current HEAD', value: '' },
      ],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!v) return;
    const repoPath = String(v.repo);
    const branch = String(v.branch).trim();
    const result = await createBranchInRepoAction(repoPath, branch, String(v.base).trim() || undefined, true);
    if (!result) return;
    const snap = await s.openRepo(repoPath);
    if (snap) s.toast('success', 'Branch created and checked out', branch);
  };

  const renderCard = (it: RadarRow & { pinned?: boolean; snoozed?: boolean }): ReactNode => {
    const kindIcon = it.kind === 'pr' ? <GitPullRequest size={16} /> : it.kind === 'issue' ? <CircleDot size={16} /> : <GitBranch size={16} />;
    return (
      <div key={it.id} className={`rd-card ${it.pinned ? 'pinned' : ''} ${it.snoozed ? 'snoozed' : ''} ${it.kind === 'wip' && it.status !== 'clean' ? 'dirty' : ''}`}>
        <div className={`rd-kind-icon ${it.kind} ${it.kind === 'pr' && it.state === 'merged' ? 'merged' : ''}`}>{kindIcon}</div>
        <div className="rd-card-main">
          <div className="rd-card-title">
            <button onClick={() => openItem(it)} title={it.kind === 'wip' ? 'Open repository' : 'Open in browser'}>{it.title}</button>
            {it.pinned && <Pin size={12} color="var(--tag)" />}
            {it.snoozed && <BellOff size={12} color="var(--text-4)" />}
          </div>
          <div className="rd-card-meta">
            <StatusPill status={it.kind === 'wip' ? (it.status === 'clean' ? 'clean' : 'dirty') : it.status} />
            {it.kind === 'pr' && it.state && <span className="badge">{it.state}</span>}
            {it.detail && <span>{it.detail}</span>}
            <span><Globe size={11} /> {it.repo}</span>
            {it.branch && <span className="mono u-fs-10-5"><GitBranch size={10} /> {it.branch}{it.targetBranch ? ` → ${it.targetBranch}` : ''}</span>}
            {it.author && <span>by {it.author}</span>}
            {it.provider && <span className="badge">{it.provider}</span>}
            {it.updatedAt && <span title={formatDate(it.updatedAt, s.prefs.dateTimeFormat)}><Clock size={11} /> {relativeTime(it.updatedAt)}</span>}
          </div>
        </div>
        <div className="rd-card-actions">
          {it.kind === 'issue' && <button className="mini-btn accent" title="Create a local branch from this issue" onClick={() => void createBranchFromItem(it)}><GitBranch size={12} /> Branch</button>}
          {it.kind === 'wip' && it.path && <button className="mini-btn accent" title="Open repository" onClick={() => { void s.openRepo(it.path!); }}><ArrowUpRight size={12} /> Open</button>}
          {it.url && <button className="icon-btn sm" title="Open in browser" onClick={() => { void window.atlas.app.openExternalUrl(it.url!); }}><ExternalLink size={14} /></button>}
          <button className={`icon-btn sm ${it.pinned ? 'active' : ''}`} title={it.pinned ? 'Unpin' : 'Pin to top'} onClick={() => void togglePref(it.id, { pinned: !it.pinned })}>{it.pinned ? <PinOff size={14} /> : <Pin size={14} />}</button>
          <button className="icon-btn sm" title={it.snoozed ? 'Move out of Postponed' : 'Postpone (move to Postponed tab)'} onClick={() => void togglePref(it.id, { snoozed: !it.snoozed })}>{it.snoozed ? <BellOff size={14} color="var(--warning)" /> : <BellOff size={14} />}</button>
        </div>
      </div>
    );
  };

  const teamMode = mode === 'team';
  const hasAnySource = connected.length > 0 || s.knownRepos.length > 0;

  return (
    <div className="page">
      <div className="page-inner rd-page">
        <div className="rd-header">
          <div className="page-header u-m-0 u-flex-1 u-ai-center">
            <div className="ph-icon"><Radar size={24} /></div>
            <div>
              <h1>Radar</h1>
              <p>Your cross-repository work queue for pull requests, issues and working-copy status. Personal data stays local; Team mode uses your optional self-hosted server.</p>
            </div>
          </div>
          <div className="segmented">
            <button className={mode === 'personal' ? 'active' : ''} onClick={() => setMode('personal')}><Star size={13} /> Personal</button>
            <button className={mode === 'team' ? 'active' : ''} onClick={() => setMode('team')}><Users size={13} /> Team</button>
          </div>
          <button className="btn" title="Refresh Radar data" onClick={() => { if (teamMode) void loadTeam(); else void loadPersonal(); }} disabled={loading || teamLoading}><RefreshCw size={14} className={loading || teamLoading ? 'spin' : ''} /> Refresh</button>
        </div>

        {!teamMode && (
          <div className="rd-tabs">
            {tabs.map(([id, label]) => (
              <button key={id} className={`rd-tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
                {label}<span className="count">{counts[id]}</span>
              </button>
            ))}
            <span className="u-flex-1" />
            <button className="mini-btn" onClick={() => s.setPreferencesOpen(true, 'Integrations')}><Zap size={12} /> Integrations</button>
          </div>
        )}
        {teamMode && (
          <div className="rd-tabs">
            {tabs.filter(([id]) => id !== 'wip').map(([id, label]) => (
              <button key={id} className={`rd-tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{label}<span className="count">{counts[id]}</span></button>
            ))}
            <span className="u-flex-1" />
            <button className="mini-btn" onClick={() => s.newTab('team')}><Users size={12} /> Team & Organization</button>
          </div>
        )}

        <div className="rd-filters">
          <div className="commit-search u-min-w-250 u-flex-1-1-250 u-h-32">
            <Search size={13} color="var(--text-4)" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search title, repo, branch, author…" className="u-w-100pct" />
            {search && <button title="Clear search" className="icon-btn xs" onClick={() => setSearch('')}><X size={13} /></button>}
          </div>
          <select className="select u-w-auto u-min-w-150 u-p-6-28-6-9" value={providerFilter} onChange={(e) => setProviderFilter(e.target.value)}>
            <option value="all">All providers</option>
            {connected.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          <select className="select u-w-auto u-min-w-160 u-p-6-28-6-9" value={workspaceFilter} onChange={(e) => setWorkspaceFilter(e.target.value)}>
            <option value="all">All repo groups & repos</option>
            {s.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.repoPaths.length})</option>)}
          </select>
          <select className="select u-w-auto u-min-w-130 u-p-6-28-6-9" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">Any status</option>
            <option value="open">Open</option><option value="merged">Merged</option><option value="closed">Closed</option>
            <option value="dirty">WIP modified</option><option value="clean">WIP clean</option>
          </select>
          <button className="mini-btn" onClick={() => { setSearch(''); setProviderFilter('all'); setWorkspaceFilter('all'); setStatusFilter('all'); }}><X size={12} /> Clear filters</button>
          <span className="grow" />
          <button className="mini-btn" onClick={() => s.openCustomModal('issue-create')}><CircleDot size={12} /> New Issue</button>
          <button className="mini-btn accent" onClick={() => s.openCustomModal('pr-create')}><GitPullRequest size={12} /> New Pull Request</button>
        </div>

        {errors.length > 0 && (
          <div className="stack sm u-mb-12">
            {errors.map((e, i) => (
              <div key={i} className="notice warn"><AlertTriangle size={14} /><span className="grow">{e}</span><button title="Close" className="icon-btn xs" onClick={() => setErrors((cur) => cur.filter((_, xi) => xi !== i))}><X size={13} /></button></div>
            ))}
          </div>
        )}

        {teamMode && !s.bootInfo?.teamConnected ? (
          <EmptyState icon={<Users size={24} />} title="Team Radar requires the optional team server"
            actions={<><button className="btn primary" onClick={() => s.newTab('team')}><Users size={14} /> Connect team server</button><button className="btn" onClick={() => setMode('personal')}>Back to Personal Radar</button></>}>
            Personal Radar works offline with your own integrations. Team Radar combines items shared by organization members through your self-hosted AtlasGit Team Server; no vendor account is needed.
          </EmptyState>
        ) : !teamMode && !hasAnySource && connected.length === 0 ? (
          <EmptyState icon={<Radar size={24} />} title="Nothing on your Radar yet"
            actions={<><button className="btn primary" onClick={() => s.setPreferencesOpen(true, 'Integrations')}><Zap size={14} /> Connect an integration</button><button className="btn" onClick={() => void s.openRepoDialog()}><Inbox size={14} /> Open a local repository</button></>}>
            Connect GitHub, GitLab, Bitbucket, Azure DevOps, Jira or Trello with your own tokens to see pull requests and issues here, or open local repositories to track working-copy status. No sign-in or subscription is required.
          </EmptyState>
        ) : (loading || (teamMode && teamLoading)) && shown.length === 0 ? (
          <div className="empty-state"><Spinner size={22} /><p>Aggregating pull requests, issues and work in progress…</p></div>
        ) : shown.length === 0 ? (
          <EmptyState icon={<Inbox size={24} />} title={tab === 'snoozed' ? 'Nothing postponed' : 'Nothing here yet'}
            actions={<button className="btn" onClick={() => { setTab('all'); setSearch(''); setProviderFilter('all'); setWorkspaceFilter('all'); setStatusFilter('all'); }}>Show all items</button>}>
            {connected.length === 0 ? 'Connect a hosting provider or issue tracker in Preferences ▸ Integrations to fill Radar, or open local repositories to track their working copies.'
              : `No ${tab === 'all' ? '' : tab === 'pr' ? 'pull requests' : tab === 'issue' ? 'issues' : tab === 'wip' ? 'work-in-progress items' : 'postponed items'} match the current filters. Use Refresh to fetch the latest data from your providers or team server.`}
          </EmptyState>
        ) : (
          <div className="rd-grid">{shown.map(renderCard)}</div>
        )}
        {lastLoaded && <div className="pref-result u-mt-16">Last refreshed {relativeTime(lastLoaded)} · {teamMode ? 'Team source: self-hosted team server' : `${connected.length} connected provider${connected.length === 1 ? '' : 's'} · ${s.knownRepos.length} local repositor${s.knownRepos.length === 1 ? 'y' : 'ies'} · own-token data`} · no vendor account or subscription used</div>}
      </div>
    </div>
  );
}

