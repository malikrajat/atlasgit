import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlertTriangle, ArrowDownToLine, ArrowUpFromLine, ArrowUpRight, CheckCircle2, Clock, Download, ExternalLink, FolderGit2, FolderOpen, FolderSearch,
  GitBranch, GitCommitHorizontal, GitMerge, RefreshCw, Search, Star, Target, X,
} from 'lucide-react';
import { useApp } from '../store';
import type { KnownRepo } from '../../shared/types';
import { GRAPH_PALETTE } from '../../shared/graph';
import { knownRepoWebLink } from '../../shared/repoUrl';
import { colorForSeed, relativeTime } from '../utils/format';
import { analyzeRepo, type RepoInsight } from '../utils/repoActions';
import { repoChangedAt, repoStatus } from '../utils/repoTable';
import { openRepoWebLink } from '../utils/repoBrowser';
import { pullRepoPath, pushActiveRepo } from '../actions';
import { Spinner } from './ui';

type HomeFilter = 'attention' | 'all' | 'commit' | 'push' | 'pull' | 'clean';

interface Row {
  repo: KnownRepo;
  insight: RepoInsight;
}

let lastAutoScanAt = 0;

export function RepoActionCenter() {
  const s = useApp();
  const [filter, setFilter] = useState<HomeFilter>('attention');
  const [search, setSearch] = useState('');
  const [workspaceFilter, setWorkspaceFilter] = useState('all');
  const [scanning, setScanning] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [lastScan, setLastScan] = useState<number | null>(null);

  const scan = async (paths?: string[]): Promise<void> => {
    if (scanning) return;
    setScanning(true);
    try {
      await s.refreshKnownRepos(paths);
      setLastScan(Date.now());
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    if (s.knownRepos.length === 0) return;
    if (Date.now() - lastAutoScanAt < 8000) return;
    lastAutoScanAt = Date.now();
    setScanning(true);
    void s.refreshKnownRepos().finally(() => { setScanning(false); setLastScan(Date.now()); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows: Row[] = useMemo(() => s.knownRepos.map((repo) => ({ repo, insight: analyzeRepo(repo) })), [s.knownRepos]);

  const counts = useMemo(() => {
    const out = { total: rows.length, attention: 0, dirty: 0, push: 0, pull: 0, clean: 0, missing: 0 };
    for (const { insight } of rows) {
      if (insight.missing) { out.missing += 1; continue; }
      if (insight.needsAttention) out.attention += 1;
      if (insight.dirty) out.dirty += 1;
      if (insight.unpushed) out.push += 1;
      if (insight.behind > 0) out.pull += 1;
      if (!insight.needsAttention) out.clean += 1;
    }
    return out;
  }, [rows]);

  const workspacePaths = useMemo(() => {
    if (workspaceFilter === 'all') return null;
    const ws = s.workspaces.find((w) => w.id === workspaceFilter);
    if (!ws) return null;
    const paths = new Set(ws.repoPaths.map((p) => p.replace(/\\/g, '/').toLowerCase()));
    return { id: ws.id, paths };
  }, [workspaceFilter, s.workspaces]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matchesFilter = (r: Row): boolean => {
      if (workspacePaths && r.repo.workspaceId !== workspacePaths.id && !workspacePaths.paths.has(r.repo.path.replace(/\\/g, '/').toLowerCase())) return false;
      if (q) {
        const hay = `${r.repo.alias ?? ''} ${r.repo.name} ${r.repo.path} ${r.repo.currentBranch ?? ''} ${r.insight.label} ${r.insight.summary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      switch (filter) {
        case 'attention': return r.insight.needsAttention;
        case 'commit': return r.insight.dirty || Boolean(r.insight.operation);
        case 'push': return r.insight.unpushed;
        case 'pull': return r.insight.behind > 0;
        case 'clean': return !r.insight.missing && !r.insight.needsAttention;
        default: return true;
      }
    };
    return rows
      .filter(matchesFilter)
      .sort((a, b) => repoStatus(a.repo).rank - repoStatus(b.repo).rank
        || repoChangedAt(b.repo) - repoChangedAt(a.repo)
        || (a.repo.alias || a.repo.name).localeCompare(b.repo.alias || b.repo.name));
  }, [rows, filter, search, workspacePaths]);

  const openRepo = async (r: KnownRepo): Promise<void> => {
    if (r.missing) { s.toast('warning', 'Repository path missing', r.path); return; }
    await s.openRepo(r.path);
  };

  const openForCommit = async (r: KnownRepo): Promise<void> => {
    if (r.missing) return;
    const snap = await s.openRepo(r.path);
    if (!snap) return;
    const st = useApp.getState();
    st.updateLayout({ rightCollapsed: false });
    st.selectWip(r.path);
    window.setTimeout(() => {
      const el = document.querySelector('.composer-summary') as HTMLInputElement | null;
      el?.focus();
    }, 180);
  };

  const pushRepo = async (r: KnownRepo, label: string): Promise<void> => {
    const key = `${r.path}|push`;
    if (busyKey) return;
    setBusyKey(key);
    s.setProgress({ taskId: `push-${r.path}`, label: `Pushing ${label}…` });
    try {
      const res = await pushActiveRepo({ repoPath: r.path, silent: true });
      if (res.ok) s.notify('success', `Pushed ${label}`, `${res.branch ?? 'branch'} → ${res.remote ?? 'remote'}`);
      else s.notify('error', `Push failed — ${label}`, res.error ?? 'Push failed');
    } finally {
      s.setProgress({ taskId: `push-${r.path}`, label: '', done: true });
      await s.refreshKnownRepos([r.path]);
      setBusyKey('');
    }
  };

  const pullRepo = async (r: KnownRepo, _label: string): Promise<void> => {
    const key = `${r.path}|pull`;
    if (busyKey) return;
    setBusyKey(key);
    try {
      await pullRepoPath(r.path, 'ff');
    } finally {
      await s.refreshKnownRepos([r.path]);
      setBusyKey('');
    }
  };

  const toggleBookmark = async (r: KnownRepo): Promise<void> => {
    try {
      const list = await window.atlas.repos.update({ path: r.path, bookmark: !r.bookmark });
      useApp.setState({ knownRepos: list });
    } catch (err) {
      s.toast('error', 'Could not update bookmark', (err as { message?: string }).message ?? String(err));
    }
  };

  const resetFilters = (): void => { setFilter('all'); setSearch(''); setWorkspaceFilter('all'); };
  const goalPct = counts.total === 0 ? 0 : Math.round((counts.clean / counts.total) * 100);
  const goalTitle = counts.total === 0
    ? 'Your goal: a clean tree, in sync with remote'
    : counts.attention === 0
      ? 'All clear — every repository is clean and in sync'
      : `${counts.attention} repositor${counts.attention === 1 ? 'y needs' : 'ies need'} a next step`;
  const goalHint = counts.total === 0
    ? 'Step 1 is simple — open a local project or clone one. AtlasGit turns its status into your next action.'
    : counts.attention === 0
      ? `${counts.clean} of ${counts.total} repositories are clear. Open one when you are ready to start work.`
      : 'Work through the highlighted rows below. Each one has a suggested next action ready to run.';
  const statCards: { id: HomeFilter; label: string; count: number; tone: string; icon: ReactNode }[] = [
    { id: 'attention', label: 'Needs attention', count: counts.attention, tone: 'warn', icon: <AlertTriangle size={17} /> },
    { id: 'commit', label: 'Uncommitted', count: counts.dirty, tone: 'amber', icon: <GitCommitHorizontal size={17} /> },
    { id: 'push', label: 'To push', count: counts.push, tone: 'green', icon: <ArrowUpFromLine size={17} /> },
    { id: 'pull', label: 'To pull', count: counts.pull, tone: 'blue', icon: <ArrowDownToLine size={17} /> },
    { id: 'clean', label: 'Clean', count: counts.clean, tone: 'ok', icon: <CheckCircle2 size={17} /> },
  ];

  const renderRow = ({ repo: r, insight }: Row) => {
    const label = r.alias || r.name;
    const color = r.color || colorForSeed(r.name, GRAPH_PALETTE);
    const workspace = r.workspaceId ? s.workspaces.find((w) => w.id === r.workspaceId) : undefined;
    const pushBusy = busyKey === `${r.path}|push`;
    const pullBusy = busyKey === `${r.path}|pull`;
    const anyBusy = pushBusy || pullBusy;
    const webLink = knownRepoWebLink(r);
    const labelTone = insight.missing ? 'red' : insight.operation ? 'red'
      : insight.label === 'Clean' ? 'green'
        : insight.unpushed && !insight.dirty ? 'blue'
          : insight.dirty ? 'amber' : 'amber';
    // When behind, pull first (pushing a diverged branch fails with non-fast-forward); otherwise
    // highlight an unpushed-only push. Dirty repos always highlight Commit first.
    const primaryPush = insight.canPush && !insight.dirty && !insight.operation && insight.behind === 0;
    const primaryPull = insight.canPull && !insight.dirty && !insight.operation;
    return (
      <div key={r.path} className={`home-repo ${insight.needsAttention ? 'attention' : ''} ${insight.missing ? 'missing' : ''}`}>
        <div className="home-repo-main">
          <div className="home-repo-title">
            <span className="color-dot color-dot-d10" style={{ background: color }} />
            <button className="home-repo-name" onClick={() => void openRepo(r)} title={r.path}>{label}</button>
            {r.bookmark && <Star size={12} color="var(--tag)" fill="var(--tag)" />}
            {workspace && <span className="badge blue">{workspace.name}</span>}
            {!insight.missing && r.currentBranch && <span className="badge"><GitBranch size={10} /> {r.currentBranch}</span>}
            <span className={`badge ${labelTone}`}>{insight.label}</span>
            {insight.missing && <span className="badge red">Path missing</span>}
          </div>
          <div className="home-repo-summary">{insight.summary}</div>
          <div className="home-repo-meta">
            <span className="home-repo-path" title={r.path}><FolderGit2 size={11} /> {r.path}</span>
            {repoChangedAt(r) > 0 && <span title={r.lastModifiedAt ? 'Last modified' : 'Last opened'}><Clock size={11} /> {relativeTime(repoChangedAt(r))}</span>}
          </div>
          {(insight.staged > 0 || insight.unstaged > 0 || insight.untracked > 0 || insight.conflicted > 0 || insight.ahead > 0 || insight.behind > 0 || insight.gone) && !insight.missing && (
            <div className="home-repo-chips">
              {insight.operation && <span className="badge red"><GitMerge size={10} /> {insight.operation} in progress</span>}
              {insight.conflicted > 0 && <span className="badge red">{insight.conflicted} conflicted</span>}
              {insight.staged > 0 && <span className="badge blue"><GitCommitHorizontal size={10} /> {insight.staged} staged</span>}
              {insight.unstaged > 0 && <span className="badge amber">{insight.unstaged} unstaged</span>}
              {insight.untracked > 0 && <span className="badge">{insight.untracked} untracked</span>}
              {insight.ahead > 0 && <span className="badge green"><ArrowUpFromLine size={10} /> {insight.ahead} to push</span>}
              {insight.unpushed && insight.ahead === 0 && !insight.gone && <span className="badge green">branch not pushed yet</span>}
              {insight.gone && <span className="badge amber">upstream branch gone</span>}
              {insight.behind > 0 && <span className="badge amber"><ArrowDownToLine size={10} /> {insight.behind} behind</span>}
              {insight.detached && <span className="badge amber">detached HEAD</span>}
            </div>
          )}
        </div>
        <div className="home-repo-actions">
          {!insight.missing && (
            <>
              {insight.operation && (
                <button className="btn primary sm" onClick={() => void openRepo(r)} title="Open repository to resolve and continue the in-progress operation">
                  <GitMerge size={12} /> Resolve
                </button>
              )}
              {insight.canCommit && (
                <button className="btn primary sm" onClick={() => void openForCommit(r)} title={insight.staged > 0 ? 'Open the commit planner for staged changes' : 'Open changes and commit planner; stage files to commit'}>
                  <GitCommitHorizontal size={12} /> Commit
                </button>
              )}
              {insight.canPush && (
                <button className={`btn sm ${primaryPush ? 'primary' : ''}`} disabled={anyBusy || insight.behind > 0} onClick={() => void pushRepo(r, label)}
                  title={insight.behind > 0 ? 'Pull the newer remote commits first, then push' : insight.ahead > 0 ? `Push ${insight.ahead} local commit${insight.ahead === 1 ? '' : 's'} to the remote` : 'Push this branch and set its upstream'}>
                  {pushBusy ? <Spinner size={11} /> : <ArrowUpFromLine size={12} />} {pushBusy ? 'Pushing…' : insight.ahead > 0 ? `Push ${insight.ahead}` : 'Push'}
                </button>
              )}
              {insight.hasRemote && insight.behind > 0 && !insight.detached && !insight.unborn && (
                <button className={`btn sm ${primaryPull ? 'primary' : ''}`} disabled={anyBusy || insight.dirty || Boolean(insight.operation)}
                  title={insight.dirty ? 'Commit or stash local changes before pulling' : `Pull ${insight.behind} incoming commit${insight.behind === 1 ? '' : 's'}`}
                  onClick={() => void pullRepo(r, label)}>
                  {pullBusy ? <Spinner size={11} /> : <ArrowDownToLine size={12} />} {pullBusy ? 'Pulling…' : 'Pull'}
                </button>
              )}
              <button className="mini-btn" onClick={() => void openRepo(r)} title="Open repository in a tab">
                <FolderOpen size={12} /> Open
              </button>
            </>
          )}
          <button
            className="icon-btn sm"
            disabled={!webLink}
            title={webLink ? `${webLink.label} in browser — ${webLink.url}` : 'Open in browser (no GitHub/GitLab/other remote web URL configured)'}
            onClick={() => void openRepoWebLink(webLink, label)}
          >
            <ExternalLink size={13} />
          </button>
          <button className="icon-btn sm" title={r.bookmark ? 'Remove bookmark' : 'Bookmark repository'} onClick={() => void toggleBookmark(r)}>
            <Star size={13} color={r.bookmark ? 'var(--tag)' : undefined} fill={r.bookmark ? 'var(--tag)' : 'none'} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <section className="start-card home-center focus-center" aria-labelledby="focus-center-title">
      <div className="home-center-head">
        <div className="home-center-title">
          <span className="section-kicker"><Target size={14} /> Today's focus</span>
          <h2 id="focus-center-title">What needs your attention</h2>
          <p className="home-center-sub">
            {counts.total === 0
              ? 'Your Action Center is ready. Once you add a repository, it will show exactly what to commit, push, pull or resolve.'
              : `Scanned ${counts.total} local repositor${counts.total === 1 ? 'y' : 'ies'} and turned each status into one clear next step. Local Git only — nothing is uploaded.`}
          </p>
        </div>
        <div className="home-head-actions">
          {lastScan && <span className="home-scan-time">Scanned {relativeTime(lastScan)}</span>}
          <button className="btn sm" disabled={scanning} onClick={() => void scan()} title="Re-scan all known repositories">
            {scanning ? <Spinner size={13} /> : <RefreshCw size={14} />} {scanning ? 'Scanning…' : 'Scan now'}
          </button>
        </div>
      </div>

      <div className={`focus-goal ${counts.total > 0 && counts.attention === 0 ? 'goal-done' : ''}`}>
        <span className="fg-icon"><Target size={18} /></span>
        <div className="fg-copy">
          <b>{goalTitle}</b>
          <span>{goalHint}</span>
        </div>
        {counts.total > 0 && (
          <div className="fg-progress" aria-label={`${counts.clean} of ${counts.total} repositories clear`}>
            <div className="fg-progress-label"><span>Goal progress</span><b>{counts.clean} / {counts.total} clear</b></div>
            <div className="fg-bar"><span style={{ width: `${goalPct}%` }} /></div>
          </div>
        )}
      </div>

      {counts.total > 0 && (
        <>
          <div className="home-stats">
            {statCards.map((c) => (
              <button key={c.id} className={`home-stat tone-${c.tone} ${filter === c.id ? 'active' : ''}`} onClick={() => setFilter(c.id)} title={`Show ${c.label.toLowerCase()}`}>
                <span className="hs-icon">{c.icon}</span>
                <span className="hs-main">
                  <span className="hs-value">{c.count}</span>
                  <span className="hs-label">{c.label}</span>
                </span>
              </button>
            ))}
          </div>

          <div className="home-toolbar">
            <div className="commit-search home-search">
              <Search size={15} color="var(--text-4)" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search repository, branch or status…" />
              {search && <button className="icon-btn xs" onClick={() => setSearch('')} title="Clear search"><X size={12} /></button>}
            </div>
            <div className="segmented home-filter-tabs">
              {([
                ['attention', `Needs attention (${counts.attention})`],
                ['all', `All (${counts.total})`],
                ['clean', `Clean (${counts.clean})`],
              ] as [HomeFilter, string][]).map(([id, label]) => (
                <button key={id} className={filter === id ? 'active' : ''} onClick={() => setFilter(id)}>{label}</button>
              ))}
            </div>
            {s.workspaces.length > 0 && (
              <select className="select home-group-select" value={workspaceFilter} onChange={(e) => setWorkspaceFilter(e.target.value)}>
                <option value="all">All repo groups</option>
                {s.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.repoPaths.length})</option>)}
              </select>
            )}
            {(search || workspaceFilter !== 'all' || filter === 'pull') && (
              <button className="mini-btn" onClick={resetFilters}><X size={12} /> Clear</button>
            )}
          </div>
        </>
      )}

      {rows.length === 0 ? (
        <div className="focus-empty">
          <div className="focus-empty-main">
            <span className="focus-step-label">Start here</span>
            <h3>Open your first repository</h3>
            <p>Pick a project on this computer or clone one. Once it is open, Today's Focus will always show the single next step that matters: review, commit, pull or push.</p>
            <div className="focus-empty-actions">
              <button className="btn primary" onClick={() => void s.openRepoDialog()}><FolderOpen size={16} /> Open a Repository</button>
              <button className="btn" onClick={() => s.openCustomModal('folder-import')}><FolderSearch size={15} /> Import Folder</button>
              <button className="btn ghost" onClick={() => s.openCustomModal('clone')}><Download size={15} /> Clone</button>
            </div>
          </div>
          <div className="focus-empty-steps" aria-label="How AtlasGit helps">
            <div><span className="fes-num">1</span><span><b>Open</b><small>Choose a local repository or import a folder of projects.</small></span></div>
            <div><span className="fes-num">2</span><span><b>Review &amp; commit</b><small>See changed files, stage them and commit with a clear message.</small></span></div>
            <div><span className="fes-num">3</span><span><b>Sync</b><small>Pull newer commits, then push yours. The goal bar turns green.</small></span></div>
          </div>
        </div>
      ) : shown.length === 0 ? (
        <div className="clean-state focus-clear">
          <span className="focus-clear-icon"><CheckCircle2 size={26} /></span>
          <strong>{filter === 'attention' ? 'All caught up — nothing needs attention' : filter === 'clean' ? 'No clean repositories yet' : 'No repositories match these filters'}</strong>
          <span>
            {filter === 'attention'
              ? `${counts.total} repositor${counts.total === 1 ? 'y is' : 'ies are'} clean and in sync with their remotes. You are ready for the next task.`
              : 'Try a different search, repo group or filter.'}
          </span>
          <div className="row u-mt-4">
            <button className="mini-btn accent" onClick={resetFilters}>Show all repositories</button>
          </div>
        </div>
      ) : (
        <div className="home-repo-list">
          {shown.map(renderRow)}
        </div>
      )}

      {counts.missing > 0 && filter !== 'all' && (
        <div className="field-hint u-mt-8">
          {counts.missing} known repositor{counts.missing === 1 ? 'y is' : 'ies are'} missing on disk. Use <button className="link-btn" onClick={() => setFilter('all')}>All</button> to review or remove them from Repository Management.
        </div>
      )}
      <div className="home-center-foot">
        {counts.total === 0
          ? <span><AlertTriangle size={13} /> Local Git only — nothing is uploaded or fetched during a scan.</span>
          : <span><AlertTriangle size={13} /> Only the current branch is checked. Fetch or pull may reveal more remote commits.</span>}
        <button className="link-btn" onClick={() => s.newTab('repo-management')}>Manage repositories &amp; repo groups <ArrowUpRight size={13} /></button>
      </div>
    </section>
  );
}
