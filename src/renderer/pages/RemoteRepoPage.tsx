import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle, Archive, ArrowUp, BookOpen, Check, ChevronLeft, ChevronRight, CircleDot, Cloud, Copy,
  Download, ExternalLink, FileCode2, Folder, FolderOpen, GitBranch, GitCommitHorizontal, GitCompareArrows,
  GitFork, GitPullRequest, Globe, Layers, Lock, Pencil, Play, Plus, RefreshCw, Rocket, Search, Settings, ShieldCheck, Tag,
  Trash2, Upload, Users, X,
} from 'lucide-react';
import { useApp } from '../store';
import type {
  ProviderRepository, RemoteBranch, RemoteCodeSearchItem, RemoteCollaborator, RemoteCommitFile, RemoteCommitListItem, RemoteCommitSearchItem,
  RemoteCompareResult, RemoteDeployKey, RemoteDirectoryListing, RemoteEnvironment, RemoteGithubAppInstallation,
  RemoteInsights, RemotePagesBuild, RemotePagesConfig, RemoteReadme, RemoteRelease, RemoteReleaseAsset,
  RemoteRepositoryInfo, RemoteRepositoryTeam, RemoteRepoEntry, RemoteRuleset, RemoteSearchRepositoryItem, RemoteTag,
  RemoteWebhook, TabState,
} from '../../shared/types';
import { EmptyState, Field, Spinner, StatusPill } from '../components/ui';
import { GithubActionsPanel, GithubPackagesPanel } from '../components/GithubActionsPanel';
import { GithubDiscussionsPanel, GithubProjectsPanel, GithubSecurityPanel, GithubWikiPanel } from '../components/GithubSecurityPanel';
import { BitbucketAccessPanel, BitbucketDownloadsPanel, BitbucketPipelinesPanel, BitbucketProtectionPanel } from '../components/BitbucketPanels';
import { formatDate, relativeTime } from '../utils/format';
import { parsePrPatch } from '../utils/prDiff';

function errMsg(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { message?: string; stderr?: string };
    return `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.trim().split('\n').slice(0, 5).join('\n')}` : ''}`;
  }
  return String(err);
}

function splitList(value: string): string[] {
  return value.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
}

function fmtBytes(n: number | undefined): string {
  const v = n ?? 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / 1024 / 1024).toFixed(2)} MB`;
}

function openExternal(url: string | undefined): void {
  if (!url) return;
  void window.atlas.app.openExternalUrl(url).catch(() => undefined);
}

function PatchView({ files }: { files: RemoteCommitFile[] }) {
  if (!files.length) return <div className="field-hint">No changed files reported.</div>;
  return (
    <div className="pr-files">
      {files.map((f) => {
        const hunks = parsePrPatch(f.patch);
        return (
          <div key={f.filename} className="pr-file">
            <div className="pr-file-head">
              <FileCode2 size={14} color="var(--accent)" />
              <span className="mono grow">{f.filename}</span>
              {f.previousFilename && <span className="dim u-fs-11">from {f.previousFilename}</span>}
              <span className="badge">{f.status}</span>
              <span className="badge green">+{f.additions}</span>
              <span className="badge red">-{f.deletions}</span>
            </div>
            {f.patch ? (
              <div className="pr-diff">
                {hunks.map((hunk, hi) => (
                  <div key={hi} className="pr-hunk">
                    <div className="pr-hunk-head mono">{hunk.header || `@@ -${hunk.oldStart} +${hunk.newStart} @@`}</div>
                    {hunk.lines.map((ln, li) => (
                      <div key={li} className={`pr-diff-line ${ln.kind}`}>
                        <span className="pr-ln">{ln.kind === 'add' ? '' : ln.oldLine ?? ''}</span>
                        <span className="pr-ln">{ln.kind === 'del' ? '' : ln.newLine ?? ''}</span>
                        <span className="pr-code mono">{ln.kind === 'add' ? '+' : ln.kind === 'del' ? '-' : ln.kind === 'meta' ? '' : ' '}{ln.content}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ) : <div className="field-hint u-p-8">No textual patch available (binary or too large).</div>}
          </div>
        );
      })}
    </div>
  );
}

function Loading({ label }: { label: string }) {
  return <div className="row u-p-12"><Spinner size={15} /> {label}</div>;
}

// ======================= Repository explorer =======================

export function RemoteRepoPage({ tab }: { tab: TabState }) {
  const s = useApp();
  const providers = useMemo(() => s.providers.filter((p) => ['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed', 'bitbucket', 'bitbucket-datacenter', 'azure-devops', 'azure-devops-server'].includes(p.kind)), [s.providers]);
  const initial = tab.data ?? {};
  const [providerId, setProviderId] = useState(String(initial.providerId ?? providers[0]?.id ?? ''));
  const [repos, setRepos] = useState<ProviderRepository[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState('');
  const [repoSearch, setRepoSearch] = useState('');
  const [workspaceProjects, setWorkspaceProjects] = useState<{ key?: string; name?: string }[]>([]);
  const [projectFilter, setProjectFilter] = useState('all');
  const [manualRepo, setManualRepo] = useState(String(initial.repoFullName ?? ''));
  const [selectedName, setSelectedName] = useState(String(initial.repoFullName ?? ''));
  const [repo, setRepo] = useState<RemoteRepositoryInfo | null>(null);
  const [repoLoading, setRepoLoading] = useState(false);
  const [repoError, setRepoError] = useState('');
  const [tabKey, setTabKey] = useState(String(initial.tab ?? 'code'));
  const [refreshTick, setRefreshTick] = useState(0);
  const provider = providers.find((p) => p.id === providerId);

  useEffect(() => {
    if (!providers.length) return;
    if (!providers.some((p) => p.id === providerId)) setProviderId(providers[0].id);
    else if (!providerId) setProviderId(providers[0].id);
  }, [providers, providerId]);

  const loadRepos = useCallback(async (silent = false): Promise<void> => {
    if (!providerId) { setRepos([]); return; }
    if (!silent) setReposLoading(true);
    setReposError('');
    try {
      const list = await window.atlas.providers.invoke('listRepositories', { id: providerId });
      setRepos(list);
    } catch (err) {
      setReposError(errMsg(err));
    } finally {
      setReposLoading(false);
    }
  }, [providerId]);

  useEffect(() => { void loadRepos(); }, [loadRepos]);

  useEffect(() => {
    setWorkspaceProjects([]); setProjectFilter('all');
    if (!providerId || (provider?.kind !== 'bitbucket' && provider?.kind !== 'bitbucket-datacenter')) return;
    let cancelled = false;
    window.atlas.providers.invoke('listWorkspaceProjects', { id: providerId }).then((res) => {
      if (!cancelled) setWorkspaceProjects(res.items.map((p) => ({ key: p.key, name: p.name })).filter((p) => Boolean(p.key)));
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [providerId, provider?.kind]);

  const openRepo = useCallback(async (fullName: string, silent = false): Promise<void> => {
    const name = fullName.trim();
    if (!providerId || !name) { setRepo(null); return; }
    setSelectedName(name);
    if (!silent) setRepoLoading(true);
    setRepoError('');
    try {
      const info = await window.atlas.providers.invoke('getRemoteRepository', { id: providerId, repoFullName: name });
      setRepo(info);
      setManualRepo(info.fullName);
      setRefreshTick((v) => v + 1);
    } catch (err) {
      setRepoError(errMsg(err));
    } finally {
      setRepoLoading(false);
    }
  }, [providerId]);

  useEffect(() => {
    if (providerId && selectedName) void openRepo(selectedName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId]);

  const filteredRepos = useMemo(() => {
    const q = repoSearch.trim().toLowerCase();
    return repos.filter((r) => {
      if (projectFilter !== 'all' && (r.projectKey ?? '') !== projectFilter) return false;
      if (!q) return true;
      return `${r.fullName} ${r.description ?? ''} ${r.owner ?? ''} ${r.projectName ?? ''}`.toLowerCase().includes(q);
    });
  }, [repos, repoSearch, projectFilter]);

  const openNewRepoForm = async (): Promise<void> => {
    if (!providerId) return;
    const isDcProvider = provider?.kind === 'bitbucket-datacenter';
    const result: { repo?: RemoteRepositoryInfo } = {};
    const v = await s.openForm({
      title: isDcProvider ? 'Create Bitbucket Data Center repository' : 'Create GitHub repository', submitLabel: 'Create repository', size: 'lg',
      description: isDcProvider
        ? 'Creates a repository in the selected Bitbucket Data Center project. The repository is not cloned to disk.'
        : 'Creates a repository through the connected GitHub integration. The repository is not cloned to disk.',
      fields: [
        { name: 'organization', label: isDcProvider ? 'Project key' : 'Organization (optional)', required: isDcProvider, placeholder: isDcProvider ? 'PROJ' : 'Leave empty for your personal account' },
        { name: 'name', label: 'Repository name', required: true, placeholder: 'my-project' },
        { name: 'description', label: 'Description', type: 'textarea', rows: 2 },
        { name: 'homepage', label: 'Homepage URL' },
        { name: 'private', label: 'Private repository', type: 'checkbox', value: false },
        { name: 'autoInit', label: 'Initialize with README', type: 'checkbox', value: true },
        { name: 'defaultBranch', label: 'Default branch', placeholder: 'main' },
        { name: 'gitignoreTemplate', label: 'Gitignore template', placeholder: 'Node, Python, Rust …' },
        { name: 'licenseTemplate', label: 'License template', placeholder: 'mit, apache-2.0 …' },
        { name: 'topics', label: 'Topics (comma separated)', placeholder: 'github, git, cli' },
      ],
      onSubmit: async (values) => {
        result.repo = await window.atlas.providers.invoke('createRepository', {
          id: providerId,
          name: String(values.name).trim(),
          organization: String(values.organization).trim() || undefined,
          description: String(values.description).trim() || undefined,
          homepage: String(values.homepage).trim() || undefined,
          private: Boolean(values.private),
          autoInit: Boolean(values.autoInit),
          defaultBranch: String(values.defaultBranch).trim() || undefined,
          gitignoreTemplate: String(values.gitignoreTemplate).trim() || undefined,
          licenseTemplate: String(values.licenseTemplate).trim() || undefined,
          topics: splitList(String(values.topics)),
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Could not create repository', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', 'Repository created', result.repo?.fullName ?? String(v.name));
    await loadRepos(true);
    const full = result.repo?.fullName ?? `${String(v.organization).trim() ? `${String(v.organization).trim()}/` : ''}${String(v.name).trim()}`;
    if (full) await openRepo(full);
  };

  const openForkForm = async (): Promise<void> => {
    if (!providerId) return;
    const target = repo?.fullName || selectedName;
    if (!target) return;
    const isDcProvider = provider?.kind === 'bitbucket-datacenter';
    const result: { repo?: RemoteRepositoryInfo } = {};
    const v = await s.openForm({
      title: `Fork ${target}`, submitLabel: 'Fork repository', size: 'md',
      description: isDcProvider ? 'Forks the repository into another Bitbucket Data Center project without cloning it locally.' : 'Forks the repository into your account or an organization without cloning it locally.',
      fields: [
        { name: 'projectKey', label: isDcProvider ? 'Target project key (optional)' : 'Organization (optional)', placeholder: isDcProvider ? 'PROJ' : 'Leave empty for your personal account' },
        { name: 'name', label: 'Fork name (optional)', placeholder: target.split('/').pop() ?? '' },
        { name: 'defaultBranchOnly', label: 'Copy default branch only', type: 'checkbox', value: false },
      ],
      onSubmit: async (values) => {
        result.repo = await window.atlas.providers.invoke('forkRepository', {
          id: providerId, repoFullName: target,
          projectKey: isDcProvider ? (String(values.projectKey ?? '').trim() || undefined) : undefined,
          organization: isDcProvider ? undefined : (String(values.organization).trim() || undefined),
          name: String(values.name).trim() || undefined,
          defaultBranchOnly: Boolean(values.defaultBranchOnly),
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Fork failed', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', 'Repository forked', result.repo?.fullName ?? target);
    await loadRepos(true);
    const full = result.repo?.fullName;
    if (full) await openRepo(full);
  };

  const openTransferForm = async (): Promise<void> => {
    if (!providerId || !repo) return;
    const target = repo.fullName;
    const v = await s.openForm({
      title: `Transfer ${target}`, submitLabel: 'Transfer repository', size: 'md', danger: true,
      description: 'Transfers the repository to another user or organization. GitHub may require you to confirm the transfer by email.',
      fields: [
        { name: 'newOwner', label: 'New owner', required: true, placeholder: 'new-org-or-user' },
        { name: 'newName', label: 'New name (optional)', placeholder: repo.name },
        { name: 'teamIds', label: 'Team ids (comma separated, optional)', placeholder: '123, 456' },
      ],
      onSubmit: async (values) => {
        const teamIds = splitList(String(values.teamIds)).map(Number).filter((n) => Number.isFinite(n));
        await window.atlas.providers.invoke('transferRepository', {
          id: providerId, repoFullName: target, newOwner: String(values.newOwner).trim(),
          newName: String(values.newName).trim() || undefined, teamIds: teamIds.length ? teamIds : undefined,
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Transfer failed', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', 'Transfer requested', `${target} → ${String(v.newOwner)}`);
    setRepo(null); setSelectedName(''); setManualRepo('');
    await loadRepos(true);
  };

  const deleteRepo = async (): Promise<void> => {
    if (!providerId || !repo) return;
    const target = repo.fullName;
    await s.confirmDialog({
      title: `Delete ${target}?`, danger: true, confirmLabel: 'Delete repository permanently',
      message: 'Deletes the repository on GitHub. This cannot be undone and requires the delete_repo scope / admin permission.',
      details: [target],
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteRepository', { id: providerId, repoFullName: target });
        s.toast('success', 'Repository deleted', target);
        setRepo(null); setSelectedName(''); setManualRepo('');
        await loadRepos(true);
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };

  const isGithub = Boolean(provider?.kind === 'github' || provider?.kind === 'github-enterprise');
  const isBitbucket = Boolean(provider?.kind === 'bitbucket' || provider?.kind === 'bitbucket-datacenter');
  const isBitbucketDc = provider?.kind === 'bitbucket-datacenter';
  const tabs: { id: string; label: string; icon: ReactNode }[] = [
    { id: 'code', label: 'Code', icon: <FileCode2 size={13} /> },
    { id: 'commits', label: 'Commits', icon: <GitCommitHorizontal size={13} /> },
    { id: 'compare', label: 'Compare', icon: <GitCompareArrows size={13} /> },
    ...(isBitbucketDc ? [] : [{ id: 'releases', label: isBitbucket ? 'Downloads' : 'Releases', icon: isBitbucket ? <Upload size={13} /> : <Rocket size={13} /> }]),
    { id: 'settings', label: 'Settings', icon: <Settings size={13} /> },
    { id: 'protection', label: 'Protection', icon: <ShieldCheck size={13} /> },
    { id: 'access', label: 'Access', icon: <Users size={13} /> },
    { id: 'actions', label: (provider?.kind === 'gitlab' || provider?.kind === 'gitlab-self-managed' || isBitbucket) ? 'Pipelines' : 'Actions', icon: <Play size={13} /> },
    { id: 'search', label: 'Search', icon: <Search size={13} /> },
    ...(isGithub ? [
      { id: 'pages', label: 'Pages', icon: <Globe size={13} /> },
      { id: 'insights', label: 'Insights', icon: <Layers size={13} /> },
      { id: 'packages', label: 'Packages', icon: <Archive size={13} /> },
      { id: 'security', label: 'Security', icon: <ShieldCheck size={13} /> },
      { id: 'discussions', label: 'Discussions', icon: <CircleDot size={13} /> },
      { id: 'wiki', label: 'Wiki', icon: <BookOpen size={13} /> },
      { id: 'projects', label: 'Projects', icon: <Layers size={13} /> },
    ] : []),
  ];

  if (providers.length === 0) {
    return (
      <div className="page"><div className="page-inner">
        <div className="page-header">
          <div className="ph-icon"><Cloud size={24} /></div>
          <div><h1>Remote Repositories</h1><p>Browse remote repository files, branches, commits, releases, protections, access and insights without cloning. GitHub, GitLab, Bitbucket and Azure DevOps are supported; provider-specific tabs use that provider's API.</p></div>
          <div className="page-actions"><button className="btn primary" onClick={() => s.setPreferencesOpen(true, 'Integrations')}><Plus size={14} /> Connect Integration</button></div>
        </div>
        <EmptyState icon={<Cloud size={24} />} title="Connect a hosting integration" actions={<button className="btn primary" onClick={() => s.setPreferencesOpen(true, 'Integrations')}>Open Integrations</button>}>
          Connect GitHub, GitLab, Bitbucket or Azure DevOps in Preferences → Integrations.
        </EmptyState>
      </div></div>
    );
  }

  return (
    <div className="split-page remote-repo-page">
      <div className="split-left">
        <div className="subview-top u-wrap-wrap u-gap-6">
          <Cloud size={17} color="var(--accent)" />
          <b className="u-fs-13-5">Remote Repositories</b>
          <span className="grow" />
          <button className="mini-btn accent" title="Create a new repository" onClick={() => void openNewRepoForm()}><Plus size={12} /> New</button>
          <button className="icon-btn sm" title="Refresh repositories" disabled={reposLoading} onClick={() => void loadRepos()}><RefreshCw size={14} className={reposLoading ? 'spin' : ''} /></button>
        </div>
        <div className="u-p-8-10 u-bb-1-solid-border u-d-flex u-fd-column u-gap-7">
          <select className="select sm" value={providerId} onChange={(e) => { setProviderId(e.target.value); setRepo(null); setSelectedName(''); setManualRepo(''); }}>
            {providers.map((p) => <option key={p.id} value={p.id}>{p.label}{p.connected ? '' : ' (not connected)'}</option>)}
          </select>
          <div className="row u-gap-4">
            <input className="input sm u-flex-1" value={manualRepo} onChange={(e) => setManualRepo(e.target.value)} placeholder="owner/repository or GitHub URL" onKeyDown={(e) => { if (e.key === 'Enter' && manualRepo.trim()) { void openRepo(manualRepo.trim()); } }} />
            <button className="btn sm" disabled={!manualRepo.trim() || repoLoading} onClick={() => void openRepo(manualRepo)}>{repoLoading ? <Spinner size={12} /> : <Search size={13} />} Open</button>
          </div>
          <div className="commit-search u-w-100pct u-h-29">
            <Search size={12} color="var(--text-4)" />
            <input className="u-w-100pct" value={repoSearch} onChange={(e) => setRepoSearch(e.target.value)} placeholder="Filter remote repositories…" />
            {repoSearch && <button title="Clear search" className="icon-btn xs" onClick={() => setRepoSearch('')}><X size={12} /></button>}
          </div>
          {isBitbucket && workspaceProjects.length > 0 && (
            <select className="select sm" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} title="Filter repositories by workspace project">
              <option value="all">All projects ({repos.length})</option>
              {workspaceProjects.map((p) => (
                <option key={p.key} value={p.key}>{p.name || p.key} ({repos.filter((r) => r.projectKey === p.key).length})</option>
              ))}
            </select>
          )}
          {reposError && <div className="field-hint u-color-warning">Could not list repositories: {reposError}</div>}
        </div>
        <div className="split-list">
          {reposLoading && <Loading label="Loading repositories…" />}
          {!reposLoading && filteredRepos.length === 0 && !reposError && (
            <EmptyState icon={<Cloud size={22} />} title="No repositories found" actions={<button className="btn sm" onClick={() => void loadRepos()}><RefreshCw size={13} /> Refresh</button>}>
              Enter an owner/repository above or create a new repository.
            </EmptyState>
          )}
          {filteredRepos.map((r) => (
            <button key={`${r.id}:${r.fullName}`} className={`pr-row ${selectedName.toLowerCase() === r.fullName.toLowerCase() ? 'active' : ''}`} onClick={() => void openRepo(r.fullName)}>
              <Cloud size={16} className="pr-icon" />
              <span className="pr-main">
                <span className="pr-title">{r.fullName}</span>
                <span className="pr-sub">
                  <span className="badge">{r.private ? 'Private' : 'Public'}</span>
                  {r.defaultBranch && <span className="badge blue"><GitBranch size={10} /> {r.defaultBranch}</span>}
                  {r.projectName && <span className="badge">{r.projectName}</span>}
                  {r.description && <span className="dim">{r.description}</span>}
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="split-right">
        <div className="detail-pane">
          {repoLoading && !repo && <div className="empty-state"><Spinner size={22} /><p>Loading repository…</p></div>}
          {repoError && !repo && <div className="notice warn"><AlertTriangle size={15} /><span><b>Could not load repository.</b><br />{repoError}</span></div>}
          {!repo && !repoLoading && !repoError && (
            <EmptyState icon={<Cloud size={26} />} title="Choose a remote repository" actions={<button className="btn primary sm" onClick={() => void openNewRepoForm()}><Plus size={13} /> New repository</button>}>
              Select a repository on the left or enter owner/repository. Browse code, branches, commits, releases, rules, collaborators, Pages, insights and provider search — all without cloning.
            </EmptyState>
          )}
          {repo && providerId && (
            <>
              <div className="row wrap u-gap-6 u-mb-8">
                <h2 className="u-m-0 u-mr-4">{repo.fullName}</h2>
                <span className={`badge ${repo.private ? 'amber' : 'green'}`}>{repo.private ? 'Private' : 'Public'}</span>
                {repo.fork && <span className="badge">Fork</span>}
                {repo.archived && <span className="badge red">Archived</span>}
                {repo.visibility && <span className="badge blue">{repo.visibility}</span>}
                <span className="grow" />
                <button className="icon-btn sm" title={`Open on ${provider?.label ?? 'provider'}`} onClick={() => openExternal(repo.htmlUrl)}><ExternalLink size={14} /></button>
                <button className="icon-btn sm" title="Refresh repository" onClick={() => void openRepo(repo.fullName)}><RefreshCw size={14} /></button>
              </div>
              {repo.description && <div className="detail-prose u-mb-8">{repo.description}</div>}
              <div className="row wrap u-gap-6 u-mb-12">
                <span className="badge"><StarCount value={repo.stargazersCount} /> stars</span>
                <span className="badge"><GitFork size={10} /> {repo.forksCount ?? 0} forks</span>
                <span className="badge"><CircleDot size={10} /> {repo.openIssuesCount ?? 0} issues</span>
                {repo.language && <span className="badge blue">{repo.language}</span>}
                {repo.license && <span className="badge">{repo.license}</span>}
                {repo.defaultBranch && <span className="badge"><GitBranch size={10} /> {repo.defaultBranch}</span>}
                {repo.updatedAt && <span className="field-hint">Updated {relativeTime(repo.updatedAt)}</span>}
                <span className="grow" />
                <button className="mini-btn" onClick={() => void openForkForm()}><GitFork size={12} /> Fork</button>
                <button className="mini-btn" onClick={() => { setTabKey('settings'); }}><Settings size={12} /> Edit settings</button>
                {isGithub && <button className="mini-btn" onClick={() => void openTransferForm()}><ArrowUp size={12} /> Transfer</button>}
                <button className="mini-btn danger" onClick={() => void deleteRepo()}><Trash2 size={12} /> Delete</button>
              </div>
              {repo.topics && repo.topics.length > 0 && (
                <div className="row wrap u-gap-4 u-mb-10">{repo.topics.map((t) => <span key={t} className="badge purple">#{t}</span>)}</div>
              )}
              <div className="segmented u-wrap-wrap u-mb-12">
                {tabs.map((t) => (
                  <button key={t.id} className={tabKey === t.id ? 'active' : ''} onClick={() => setTabKey(t.id)}>{t.icon} {t.label}</button>
                ))}
              </div>
              {tabKey === 'code' && <CodeTab key={`code:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />}
              {tabKey === 'commits' && <CommitsTab key={`commits:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />}
              {tabKey === 'compare' && <CompareTab key={`compare:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />}
              {tabKey === 'releases' && (isBitbucket ? <BitbucketDownloadsPanel key={`downloads:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} /> : <ReleasesTab key={`releases:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />)}
              {tabKey === 'settings' && <SettingsTab key={`settings:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} onSaved={() => void openRepo(repo.fullName, true)} />}
              {tabKey === 'protection' && (isBitbucket ? <BitbucketProtectionPanel key={`protection:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} /> : <ProtectionTab key={`protection:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />)}
              {tabKey === 'access' && (isBitbucket ? <BitbucketAccessPanel key={`access:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} /> : <AccessTab key={`access:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />)}
              {tabKey === 'pages' && <PagesTab key={`pages:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />}
              {tabKey === 'insights' && <InsightsTab key={`insights:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />}
              {tabKey === 'actions' && (isBitbucket ? <BitbucketPipelinesPanel key={`pipelines:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} /> : <GithubActionsPanel key={`actions:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />)}
              {tabKey === 'packages' && <GithubPackagesPanel key={`packages:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />}
              {tabKey === 'security' && <GithubSecurityPanel key={`security:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />}
              {tabKey === 'discussions' && <GithubDiscussionsPanel key={`discussions:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />}
              {tabKey === 'wiki' && <GithubWikiPanel key={`wiki:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />}
              {tabKey === 'projects' && <GithubProjectsPanel key={`projects:${providerId}:${repo.fullName}:${refreshTick}`} id={providerId} repo={repo} />}
              {tabKey === 'search' && <SearchTab key={`search:${providerId}:${refreshTick}`} id={providerId} repo={repo} onPickRepo={(full) => void openRepo(full)} />}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function StarCount({ value }: { value: number | undefined }) {
  return <span>{value ?? 0}</span>;
}

// ======================= Code tab =======================

function CodeTab({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const [refName, setRefName] = useState(repo.defaultBranch ?? '');
  const [branches, setBranches] = useState<RemoteBranch[]>([]);
  const [tags, setTags] = useState<RemoteTag[]>([]);
  const [path, setPath] = useState('');
  const [listing, setListing] = useState<RemoteDirectoryListing | null>(null);
  const [readme, setReadme] = useState<RemoteReadme | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showReadme, setShowReadme] = useState(true);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      window.atlas.providers.invoke('listRemoteBranches', { id, repoFullName: repo.fullName, perPage: 100 }),
      window.atlas.providers.invoke('listRemoteTags', { id, repoFullName: repo.fullName, perPage: 100 }),
    ]).then((res) => {
      if (cancelled) return;
      if (res[0].status === 'fulfilled') setBranches(res[0].value.items);
      if (res[1].status === 'fulfilled') setTags(res[1].value.items);
    });
    return () => { cancelled = true; };
  }, [id, repo.fullName]);

  const loadDir = useCallback(async (targetPath: string, ref: string): Promise<void> => {
    setLoading(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('listRemoteFiles', { id, repoFullName: repo.fullName, path: targetPath, ref: ref || undefined });
      setListing(res);
    } catch (err) { setError(errMsg(err)); setListing(null); } finally { setLoading(false); }
  }, [id, repo.fullName]);

  useEffect(() => { void loadDir(path, refName); }, [loadDir, path, refName]);

  const loadReadme = useCallback(async (ref: string): Promise<void> => {
    try {
      const res = await window.atlas.providers.invoke('getRemoteReadme', { id, repoFullName: repo.fullName, ref: ref || undefined });
      setReadme(res);
    } catch { setReadme(null); }
  }, [id, repo.fullName]);

  useEffect(() => { void loadReadme(refName); }, [loadReadme, refName]);

  const openEntry = (entry: RemoteRepoEntry): void => {
    if (entry.type === 'dir') { setPath(entry.path); return; }
    void loadDir(entry.path, refName);
  };

  const crumbs = path ? path.split('/') : [];
  const parentPath = crumbs.slice(0, -1).join('/');

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <Field label="Branch / tag / commit">
            <select className="select sm u-w-300" value={refName} onChange={(e) => { setRefName(e.target.value); setPath(''); }}>
              {repo.defaultBranch && <option value={repo.defaultBranch}>{repo.defaultBranch} (default)</option>}
              {branches.filter((b) => b.name !== repo.defaultBranch).map((b) => <option key={`b:${b.name}`} value={b.name}>{b.name}{b.protected ? ' (protected)' : ''}</option>)}
              {tags.map((t) => <option key={`t:${t.name}`} value={t.name}>tag: {t.name}</option>)}
            </select>
          </Field>
          <Field label="Path">
            <input className="input sm u-w-300" value={path} onChange={(e) => setPath(e.target.value.replace(/^\/+|\/+$/g, ''))} onKeyDown={(e) => { if (e.key === 'Enter') void loadDir(path, refName); }} placeholder="src/components" />
          </Field>
          <button className="btn sm u-mt-18" onClick={() => void loadDir(path, refName)}><RefreshCw size={13} /> Load</button>
          <span className="grow" />
          <button className="mini-btn u-mt-18" onClick={() => { setRefName(repo.defaultBranch ?? ''); setPath(''); }}><FolderOpen size={12} /> Root</button>
        </div>
        <div className="row wrap u-gap-4 u-mb-8">
          <button className="mini-btn" onClick={() => { setPath(''); }}><Folder size={12} /> {repo.name}</button>
          {crumbs.map((c, i) => {
            const p = crumbs.slice(0, i + 1).join('/');
            return (
              <span key={`${c}:${i}`} className="row u-gap-4">
                <ChevronRight size={12} className="dim" />
                <button className="mini-btn" onClick={() => setPath(p)}>{c}</button>
              </span>
            );
          })}
          <span className="grow" />
          {listing?.file && <span className="badge blue">{fmtBytes(listing.file.size)}</span>}
          {listing?.file?.htmlUrl && <button className="mini-btn" onClick={() => openExternal(listing.file?.htmlUrl)}><ExternalLink size={12} /> Open on GitHub</button>}
        </div>
        {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
        {loading && <Loading label="Loading remote files…" />}
        {!loading && listing && !listing.file && (
          listing.entries.length === 0 ? <div className="field-hint">This folder is empty.</div> : (
            <table className="data-table remote-file-table">
              <thead><tr><th>Name</th><th>Type</th><th>Size</th><th>SHA</th></tr></thead>
              <tbody>
                {path && (
                  <tr className="u-cursor-pointer" onClick={() => setPath(parentPath)}>
                    <td><div className="cell-main"><FolderOpen size={14} /> ..</div></td><td>parent</td><td /><td />
                  </tr>
                )}
                {listing.entries.map((entry) => (
                  <tr key={entry.path} className="u-cursor-pointer" onClick={() => openEntry(entry)}>
                    <td><div className="cell-main">{entry.type === 'dir' ? <Folder size={14} color="var(--accent)" /> : <FileCode2 size={14} />} <span>{entry.name}</span></div></td>
                    <td>{entry.type}</td>
                    <td>{entry.type === 'file' ? fmtBytes(entry.size) : '—'}</td>
                    <td className="mono u-fs-11">{entry.sha.slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}
        {!loading && listing?.file && (
          <div>
            <div className="row u-mb-6">
              <b className="mono">{listing.file.path}</b>
              <span className="grow" />
              {listing.file.downloadUrl && <button className="mini-btn" onClick={() => openExternal(listing.file?.downloadUrl)}><Download size={12} /> Download</button>}
              <button className="mini-btn" onClick={() => setPath(parentPath)}><ChevronLeft size={12} /> Back to folder</button>
            </div>
            {listing.file.content !== undefined
              ? <pre className="remote-file-content mono u-m-0">{listing.file.content || '(empty file)'}</pre>
              : <div className="field-hint">File content is not available (binary file or too large).</div>}
          </div>
        )}
      </div>
      <div className="detail-box">
        <div className="row u-mb-6">
          <h3 className="u-m-0"><BookOpen size={13} /> README {refName ? `(${refName})` : ''}</h3>
          <span className="grow" />
          {readme?.htmlUrl && <button className="mini-btn" onClick={() => openExternal(readme.htmlUrl)}><ExternalLink size={12} /> Open</button>}
          <button className="mini-btn" onClick={() => setShowReadme((v) => !v)}>{showReadme ? 'Hide' : 'Show'}</button>
        </div>
        {showReadme && (readme ? <pre className="remote-file-content mono u-m-0">{readme.content || '(empty README)'}</pre> : <div className="field-hint">No README found for this ref.</div>)}
      </div>
    </div>
  );
}

// ======================= Commits tab =======================

function CommitsTab({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [refName, setRefName] = useState(repo.defaultBranch ?? '');
  const [pathFilter, setPathFilter] = useState('');
  const [commits, setCommits] = useState<RemoteCommitListItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [selectedSha, setSelectedSha] = useState('');
  const [commitDetail, setCommitDetail] = useState<{ commit: RemoteCommitListItem; files: RemoteCommitFile[]; stats?: { additions: number; deletions: number; total: number }; htmlUrl?: string } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [branches, setBranches] = useState<RemoteBranch[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    let cancelled = false;
    window.atlas.providers.invoke('listRemoteBranches', { id, repoFullName: repo.fullName, perPage: 100 })
      .then((res) => { if (!cancelled) setBranches(res.items); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [id, repo.fullName]);

  const loadCommits = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    const mySeq = ++seq.current;
    if (append) setLoadingMore(true); else { setLoading(true); setCommits([]); setSelectedSha(''); setCommitDetail(null); }
    setError('');
    try {
      const res = await window.atlas.providers.invoke('listRemoteCommits', {
        id, repoFullName: repo.fullName, ref: refName || undefined, path: pathFilter.trim() || undefined, page: pageArg, perPage: 30,
      });
      if (mySeq !== seq.current) return;
      setCommits((prev) => append ? [...prev, ...res.items.filter((c) => !prev.some((p) => p.sha === c.sha))] : res.items);
      setPage(res.page || pageArg);
      setHasMore(Boolean(res.hasMore));
    } catch (err) { if (mySeq === seq.current) setError(errMsg(err)); } finally {
      if (mySeq === seq.current) { setLoading(false); setLoadingMore(false); }
    }
  }, [id, repo.fullName, refName, pathFilter]);

  useEffect(() => { void loadCommits(1, false); }, [loadCommits]);

  const openCommit = async (sha: string): Promise<void> => {
    setSelectedSha(sha); setDetailLoading(true); setCommitDetail(null);
    try {
      const res = await window.atlas.providers.invoke('getRemoteCommit', { id, repoFullName: repo.fullName, sha });
      setCommitDetail(res);
    } catch (err) { s.toast('error', 'Could not load commit', errMsg(err)); } finally { setDetailLoading(false); }
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <Field label="Ref">
            <select className="select sm u-w-250" value={refName} onChange={(e) => setRefName(e.target.value)}>
              {repo.defaultBranch && <option value={repo.defaultBranch}>{repo.defaultBranch}</option>}
              {branches.filter((b) => b.name !== repo.defaultBranch).map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
            </select>
          </Field>
          <Field label="Path (optional)">
            <input className="input sm u-w-300" value={pathFilter} onChange={(e) => setPathFilter(e.target.value)} placeholder="src/app.ts" onKeyDown={(e) => { if (e.key === 'Enter') void loadCommits(1, false); }} />
          </Field>
          <button className="btn sm u-mt-18" onClick={() => void loadCommits(1, false)}><RefreshCw size={13} /> Load</button>
          {refName && <button className="mini-btn u-mt-18" onClick={() => { setRefName(repo.defaultBranch ?? ''); setPathFilter(''); }}><X size={12} /> Reset</button>}
        </div>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {loading && <div className="detail-box"><Loading label="Loading remote commits…" /></div>}
      {!loading && commits.length === 0 && !error && <div className="detail-box field-hint">No commits found for this ref/path.</div>}
      <div className="detail-box">
        {commits.map((c) => (
          <button key={c.sha} className={`list-row u-w-100pct u-text-left ${selectedSha === c.sha ? 'active' : ''}`} style={{ background: 'transparent', borderLeft: 0, borderRight: 0, borderBottom: 0, cursor: 'pointer' }} onClick={() => void openCommit(c.sha)}>
            <span className="mono accent-text u-fs-11-5 u-mt-2">{c.sha.slice(0, 8)}</span>
            <span className="lrm">
              <span className="lrt">{c.message.split('\n')[0]}</span>
              <span className="lrs">{c.authorName ?? 'unknown'} · {relativeTime(c.authorDate)}</span>
            </span>
          </button>
        ))}
        {hasMore && <div className="row u-mt-8"><button className="btn sm" disabled={loadingMore} onClick={() => void loadCommits(page + 1, true)}>{loadingMore ? <Spinner size={12} /> : <ChevronDownIcon />} Load more commits</button></div>}
      </div>
      {detailLoading && <div className="detail-box"><Loading label="Loading commit details…" /></div>}
      {commitDetail && (
        <div className="detail-box">
          <div className="row wrap u-gap-6 u-mb-8">
            <b className="mono">{commitDetail.commit.sha.slice(0, 12)}</b>
            <span className="grow" />
            {commitDetail.htmlUrl && <button className="mini-btn" onClick={() => openExternal(commitDetail.htmlUrl)}><ExternalLink size={12} /> Open on GitHub</button>}
            <button className="icon-btn sm" title="Close commit" onClick={() => { setCommitDetail(null); setSelectedSha(''); }}><X size={13} /></button>
          </div>
          <pre className="remote-file-content u-mb-8">{commitDetail.commit.message}</pre>
          <div className="row wrap u-gap-6 u-mb-8">
            <span className="badge">{commitDetail.commit.authorName ?? 'Unknown'}</span>
            {commitDetail.commit.authorDate && <span className="badge">{formatDate(commitDetail.commit.authorDate, 'YYYY-MM-DD HH:mm')}</span>}
            {commitDetail.stats && <><span className="badge green">+{commitDetail.stats.additions}</span><span className="badge red">-{commitDetail.stats.deletions}</span><span className="badge">{commitDetail.stats.total} changed</span></>}
          </div>
          <PatchView files={commitDetail.files} />
        </div>
      )}
    </div>
  );
}

function ChevronDownIcon() {
  return <Download size={12} />;
}

// ======================= Compare tab =======================

function CompareTab({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [branches, setBranches] = useState<RemoteBranch[]>([]);
  const [tags, setTags] = useState<RemoteTag[]>([]);
  const [base, setBase] = useState(repo.defaultBranch ?? 'main');
  const [head, setHead] = useState('');
  const [result, setResult] = useState<RemoteCompareResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showPatch, setShowPatch] = useState(true);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      window.atlas.providers.invoke('listRemoteBranches', { id, repoFullName: repo.fullName, perPage: 100 }),
      window.atlas.providers.invoke('listRemoteTags', { id, repoFullName: repo.fullName, perPage: 100 }),
    ]).then((res) => {
      if (cancelled) return;
      if (res[0].status === 'fulfilled') {
        setBranches(res[0].value.items);
        const firstOther = res[0].value.items.find((b) => b.name !== (repo.defaultBranch ?? ''))?.name ?? res[0].value.items[0]?.name ?? '';
        setHead((prev) => prev || firstOther);
      }
      if (res[1].status === 'fulfilled') setTags(res[1].value.items);
    });
    return () => { cancelled = true; };
  }, [id, repo.fullName, repo.defaultBranch]);

  const options = useMemo(() => {
    const list: { value: string; label: string }[] = [];
    const seen = new Set<string>();
    const push = (value: string, label: string) => { if (value && !seen.has(value)) { seen.add(value); list.push({ value, label }); } };
    branches.forEach((b) => push(b.name, `branch: ${b.name}`));
    tags.forEach((t) => push(t.name, `tag: ${t.name}`));
    return list;
  }, [branches, tags]);

  const runCompare = async (): Promise<void> => {
    if (!base.trim() || !head.trim()) { setError('Choose or type both base and head refs.'); return; }
    setLoading(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('compareRemoteRefs', { id, repoFullName: repo.fullName, base: base.trim(), head: head.trim() });
      setResult(res);
    } catch (err) { setError(errMsg(err)); setResult(null); } finally { setLoading(false); }
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <Field label="Base ref">
            <input className="input sm u-w-250" list="remote-compare-refs" value={base} onChange={(e) => setBase(e.target.value)} placeholder="main" />
          </Field>
          <Field label="Head ref">
            <input className="input sm u-w-250" list="remote-compare-refs" value={head} onChange={(e) => setHead(e.target.value)} placeholder="feature/branch" />
          </Field>
          <datalist id="remote-compare-refs">{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</datalist>
          <button className="btn primary sm u-mt-18" disabled={loading} onClick={() => void runCompare()}>{loading ? <Spinner size={12} /> : <GitCompareArrows size={13} />} Compare</button>
          <span className="grow" />
          <button className="mini-btn u-mt-18" onClick={() => { setBase(head); setHead(base); }}><ArrowUp size={12} /> Swap</button>
        </div>
        {error && <div className="notice warn u-mt-8"><AlertTriangle size={14} /><span>{error}</span></div>}
      </div>
      {result && (
        <>
          <div className="detail-box">
            <div className="row wrap u-gap-6">
              <span className="badge blue">{result.status || 'compared'}</span>
              <span className="badge green">{result.aheadBy} ahead</span>
              <span className="badge red">{result.behindBy} behind</span>
              <span className="badge">{result.totalCommits} commits</span>
              <span className="badge">{result.files.length} files</span>
              <span className="grow" />
              {result.htmlUrl && <button className="mini-btn" onClick={() => openExternal(result.htmlUrl)}><ExternalLink size={12} /> Open on provider</button>}
              <button className="mini-btn accent" onClick={() => s.openCustomModal('pr-create', { providerId: id, repoFullName: repo.fullName, sourceBranch: head, targetBranch: base })}><GitPullRequest size={12} /> Create pull request</button>
              <button className="mini-btn" onClick={() => setShowPatch((v) => !v)}>{showPatch ? 'Hide patches' : 'Show patches'}</button>
            </div>
          </div>
          <div className="detail-box">
            <h3><GitCommitHorizontal size={13} /> Commits in comparison ({result.commits.length})</h3>
            {result.commits.length === 0 && <div className="field-hint">No commits between these refs.</div>}
            {result.commits.map((c) => (
              <div key={c.sha} className="list-row">
                <span className="mono accent-text u-fs-11-5 u-mt-2">{c.sha.slice(0, 8)}</span>
                <div className="lrm"><div className="lrt">{c.message.split('\n')[0]}</div><div className="lrs">{c.authorName ?? 'unknown'} · {relativeTime(c.authorDate)}</div></div>
              </div>
            ))}
          </div>
          <div className="detail-box">
            <h3><FileCode2 size={13} /> Changed files ({result.files.length})</h3>
            {showPatch ? <PatchView files={result.files} /> : (
              <table className="data-table">
                <thead><tr><th>File</th><th>Status</th><th>Additions</th><th>Deletions</th></tr></thead>
                <tbody>{result.files.map((f) => (
                  <tr key={f.filename}><td className="mono">{f.filename}</td><td><span className="badge">{f.status}</span></td><td className="u-color-success">+{f.additions}</td><td className="u-color-danger">-{f.deletions}</td></tr>
                ))}</tbody>
              </table>
            )}
          </div>
        </>
      )}
      {!result && !loading && !error && <div className="detail-box field-hint">Choose two branches, tags or commit SHAs to compare on the remote and inspect the diff.</div>}
    </div>
  );
}

// ======================= Releases tab =======================

function ReleasesTab({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [releases, setReleases] = useState<RemoteRelease[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const loadReleases = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    if (append) setLoadingMore(true); else { setLoading(true); setReleases([]); }
    setError('');
    try {
      const res = await window.atlas.providers.invoke('listReleases', { id, repoFullName: repo.fullName, page: pageArg, perPage: 20 });
      setReleases((prev) => append ? [...prev, ...res.items.filter((r) => !prev.some((p) => p.id === r.id))] : res.items);
      setPage(res.page || pageArg);
      setHasMore(Boolean(res.hasMore));
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); setLoadingMore(false); }
  }, [id, repo.fullName]);

  useEffect(() => { void loadReleases(1, false); }, [loadReleases]);

  const openReleaseForm = async (existing?: RemoteRelease): Promise<void> => {
    const v = await s.openForm({
      title: existing ? `Edit release ${existing.tagName}` : 'Create release', submitLabel: existing ? 'Save release' : 'Create release', size: 'lg',
      description: 'Publishes or drafts a GitHub Release. Tags are created by GitHub if they do not exist when targeting a branch.',
      fields: [
        { name: 'tagName', label: 'Tag name', required: true, value: existing?.tagName ?? '', placeholder: 'v1.0.0' },
        { name: 'targetCommitish', label: 'Target branch / commit', value: existing?.targetCommitish ?? repo.defaultBranch ?? '', placeholder: repo.defaultBranch ?? 'main' },
        { name: 'name', label: 'Release title', value: existing?.name ?? '', placeholder: 'v1.0.0 — What changed' },
        { name: 'body', label: 'Release notes', type: 'textarea', rows: 6, value: existing?.body ?? '', placeholder: 'Markdown release notes…', wide: true },
        { name: 'draft', label: 'Draft', type: 'checkbox', value: Boolean(existing?.draft) },
        { name: 'prerelease', label: 'Pre-release', type: 'checkbox', value: Boolean(existing?.prerelease) },
        { name: 'makeLatest', label: 'Make latest', type: 'select', value: existing?.makeLatest ?? '', options: [
          { value: '', label: 'Automatic' }, { value: 'true', label: 'Mark as latest' }, { value: 'false', label: 'Do not mark as latest' }, { value: 'legacy', label: 'Legacy (allow older releases)' },
        ] },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('saveRelease', {
          id, repoFullName: repo.fullName, releaseId: existing?.id,
          tagName: String(values.tagName).trim(), targetCommitish: String(values.targetCommitish).trim() || undefined,
          name: String(values.name).trim() || undefined, body: String(values.body),
          draft: Boolean(values.draft), prerelease: Boolean(values.prerelease),
          makeLatest: String(values.makeLatest) || undefined,
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Could not save release', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', existing ? 'Release updated' : 'Release created', String(v.tagName));
    await loadReleases(1, false);
  };

  const deleteRelease = async (rel: RemoteRelease): Promise<void> => {
    await s.confirmDialog({
      title: `Delete release ${rel.tagName}?`, danger: true, confirmLabel: 'Delete release', message: 'Deletes the GitHub Release and its assets. The underlying git tag is kept.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteRelease', { id, repoFullName: repo.fullName, releaseId: rel.id });
        s.toast('success', 'Release deleted', rel.tagName);
        await loadReleases(1, false);
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete release failed', errMsg(err)); });
  };

  const uploadAsset = async (rel: RemoteRelease): Promise<void> => {
    let filePath = '';
    const v = await s.openForm({
      title: `Upload release asset to ${rel.tagName}`, submitLabel: 'Upload asset', size: 'md',
      description: 'Upload an asset file from disk or provide base64 content. Leave file path empty to use base64.',
      fields: [
        { name: 'filePath', label: 'Local file path', placeholder: 'C:\\path\\to\\artifact.zip' },
        { name: 'name', label: 'Asset name (optional)', placeholder: 'artifact.zip' },
        { name: 'contentType', label: 'Content type (optional)', placeholder: 'application/zip' },
        { name: 'dataBase64', label: 'Base64 content (optional)', type: 'textarea', rows: 4 },
      ],
      validate: (values) => (!String(values.filePath).trim() && !String(values.dataBase64).trim()) ? 'Provide a local file path or base64 content.' : null,
      onSubmit: async (values) => {
        filePath = String(values.filePath).trim();
        await window.atlas.providers.invoke('uploadReleaseAsset', {
          id, repoFullName: repo.fullName, releaseId: rel.id, uploadUrl: rel.uploadUrl,
          filePath: filePath || undefined, name: String(values.name).trim() || undefined,
          contentType: String(values.contentType).trim() || undefined, dataBase64: String(values.dataBase64).trim() || undefined,
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Upload failed', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', 'Asset uploaded', String(v.name) || String(v.filePath) || 'asset');
    await loadReleases(1, false);
  };

  const deleteAsset = async (_rel: RemoteRelease, asset: RemoteReleaseAsset): Promise<void> => {
    await s.confirmDialog({
      title: `Delete asset ${asset.name}?`, danger: true, confirmLabel: 'Delete asset', message: 'Removes this uploaded asset from the release.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteReleaseAsset', { id, repoFullName: repo.fullName, assetId: asset.id });
        s.toast('success', 'Asset deleted', asset.name);
        await loadReleases(1, false);
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete asset failed', errMsg(err)); });
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <h3 className="u-m-0"><Rocket size={13} /> GitHub Releases</h3>
          <span className="grow" />
          <button className="mini-btn accent" onClick={() => void openReleaseForm()}><Plus size={12} /> New release</button>
          <button className="icon-btn sm" title="Refresh releases" disabled={loading} onClick={() => void loadReleases(1, false)}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {loading && <div className="detail-box"><Loading label="Loading releases…" /></div>}
      {!loading && releases.length === 0 && !error && <div className="detail-box field-hint">No releases published yet.</div>}
      {releases.map((rel) => (
        <div key={rel.id} className="detail-box">
          <div className="row wrap u-gap-6 u-mb-6">
            <Tag size={14} color="var(--accent)" />
            <b>{rel.name || rel.tagName}</b>
            <span className="badge blue">{rel.tagName}</span>
            {rel.draft && <span className="badge amber">Draft</span>}
            {rel.prerelease && <span className="badge purple">Pre-release</span>}
            {rel.makeLatest && <span className="badge">latest: {rel.makeLatest}</span>}
            <span className="grow" />
            {rel.htmlUrl && <button className="mini-btn" onClick={() => openExternal(rel.htmlUrl)}><ExternalLink size={12} /> Open</button>}
            <button className="mini-btn" onClick={() => void openReleaseForm(rel)}><Pencil size={12} /> Edit</button>
            <button className="mini-btn danger" onClick={() => void deleteRelease(rel)}><Trash2 size={12} /> Delete</button>
          </div>
          <div className="row wrap u-gap-6 u-mb-6">
            {rel.targetCommitish && <span className="badge"><GitBranch size={10} /> {rel.targetCommitish}</span>}
            {rel.author && <span className="badge">{rel.author}</span>}
            {rel.publishedAt && <span className="field-hint">Published {formatDate(rel.publishedAt, 'YYYY-MM-DD')}</span>}
            {rel.createdAt && <span className="field-hint">Created {relativeTime(rel.createdAt)}</span>}
          </div>
          {rel.body && <pre className="remote-file-content u-mb-8">{rel.body}</pre>}
          <div className="row wrap u-gap-6 u-mb-6">
            <b className="u-fs-12">Assets ({rel.assets.length})</b>
            <span className="grow" />
            <button className="mini-btn accent" onClick={() => void uploadAsset(rel)}><Upload size={12} /> Upload asset</button>
          </div>
          {rel.assets.length === 0 ? <div className="field-hint">No assets attached to this release.</div> : (
            <table className="data-table">
              <thead><tr><th>Asset</th><th>Type</th><th>Size</th><th>Downloads</th><th /></tr></thead>
              <tbody>{rel.assets.map((a) => (
                <tr key={a.id}>
                  <td><div className="cell-main"><FileCode2 size={13} /> {a.name}</div></td>
                  <td className="u-fs-11">{a.contentType || '—'}</td>
                  <td>{fmtBytes(a.size)}</td>
                  <td>{a.downloadCount}</td>
                  <td><div className="cell-actions">
                    {a.browserDownloadUrl && <button title="Download" className="mini-btn" onClick={() => openExternal(a.browserDownloadUrl)}><Download size={12} /></button>}
                    <button title="Delete" className="mini-btn danger" onClick={() => void deleteAsset(rel, a)}><Trash2 size={12} /></button>
                  </div></td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      ))}
      {hasMore && <div className="row"><button className="btn sm" disabled={loadingMore} onClick={() => void loadReleases(page + 1, true)}>{loadingMore ? <Spinner size={12} /> : <ChevronDownIcon />} Load more releases</button></div>}
    </div>
  );
}

// ======================= Settings tab =======================

function SettingsTab({ id, repo, onSaved }: { id: string; repo: RemoteRepositoryInfo; onSaved: () => void }) {
  const s = useApp();
  const [name, setName] = useState(repo.name);
  const [description, setDescription] = useState(repo.description ?? '');
  const [homepage, setHomepage] = useState(repo.homepage ?? '');
  const [isPrivate, setIsPrivate] = useState(repo.private);
  const [visibility, setVisibility] = useState<'public' | 'private' | ''>(repo.visibility === 'public' || repo.visibility === 'private' ? repo.visibility : '');
  const [defaultBranch, setDefaultBranch] = useState(repo.defaultBranch ?? '');
  const [archived, setArchived] = useState(Boolean(repo.archived));
  const [topics, setTopics] = useState((repo.topics ?? []).join(', '));
  const [language, setLanguage] = useState(repo.language ?? '');
  const [forkPolicy, setForkPolicy] = useState('');
  const [projectKey, setProjectKey] = useState(repo.projectKey ?? '');
  const [hasIssues, setHasIssues] = useState(repo.hasIssues ?? true);
  const [hasWiki, setHasWiki] = useState(repo.hasWiki ?? true);
  const [hasProjects, setHasProjects] = useState(repo.hasProjects ?? true);
  const [hasDiscussions, setHasDiscussions] = useState(Boolean(repo.hasDiscussions));
  const [allowSquashMerge, setAllowSquashMerge] = useState(repo.allowSquashMerge ?? true);
  const [allowMergeCommit, setAllowMergeCommit] = useState(repo.allowMergeCommit ?? true);
  const [allowRebaseMerge, setAllowRebaseMerge] = useState(repo.allowRebaseMerge ?? true);
  const [deleteBranchOnMerge, setDeleteBranchOnMerge] = useState(Boolean(repo.deleteBranchOnMerge));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (): Promise<void> => {
    if (!name.trim()) { setError('Repository name is required.'); return; }
    setBusy(true); setError('');
    try {
      const updated = await window.atlas.providers.invoke('updateRemoteRepository', {
        id, repoFullName: repo.fullName,
        name: name.trim(), description, homepage: homepage.trim(), private: isPrivate,
        visibility: visibility || undefined, defaultBranch: defaultBranch.trim() || undefined,
        archived, topics: splitList(topics).map((t) => t.replace(/^#/, '')),
        language: language.trim() || undefined, forkPolicy: forkPolicy.trim() || undefined, projectKey: projectKey.trim() || undefined,
        hasIssues, hasWiki, hasProjects, hasDiscussions,
        allowSquashMerge, allowMergeCommit, allowRebaseMerge, deleteBranchOnMerge,
      });
      s.toast('success', 'Repository updated', updated.fullName || repo.fullName);
      onSaved();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };

  const copyClone = async (url: string | undefined): Promise<void> => {
    if (!url) return;
    await window.atlas.app.clipboardWrite(url);
    s.toast('success', 'Copied to clipboard', url);
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <h3><Settings size={13} /> Repository settings</h3>
        {error && <div className="modal-error">{error}</div>}
        <div className="field-grid">
          <Field label="Repository name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Default branch"><input className="input" value={defaultBranch} onChange={(e) => setDefaultBranch(e.target.value)} placeholder="main" /></Field>
          <Field label="Description" className="span2"><textarea className="textarea" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
          <Field label="Homepage"><input className="input" value={homepage} onChange={(e) => setHomepage(e.target.value)} placeholder="https://example.com" /></Field>
          <Field label="Language"><input className="input" value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="TypeScript" /></Field>
          <Field label="Bitbucket project key (optional)"><input className="input" value={projectKey} onChange={(e) => setProjectKey(e.target.value)} placeholder="PROJ" /></Field>
          <Field label="Bitbucket fork policy (optional)">
            <select className="select" value={forkPolicy} onChange={(e) => setForkPolicy(e.target.value)}>
              <option value="">Keep current</option>
              <option value="allow_forks">Allow forks</option>
              <option value="no_public_forks">No public forks</option>
              <option value="no_forks">No forks</option>
            </select>
          </Field>
          <Field label="Visibility">
            <select className="select" value={visibility} onChange={(e) => { const v = e.target.value as '' | 'public' | 'private'; setVisibility(v); if (v) setIsPrivate(v === 'private'); }}>
              <option value="">Keep current ({repo.private ? 'private' : 'public'})</option>
              <option value="public">Public</option>
              <option value="private">Private</option>
            </select>
          </Field>
          <Field label="Topics (comma separated)" className="span2"><input className="input" value={topics} onChange={(e) => setTopics(e.target.value)} placeholder="git, github, cli" /></Field>
        </div>
        <div className="row wrap u-gap-10 u-mt-10">
          <label className="checkbox"><input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} /><span>Private repository</span></label>
          <label className="checkbox"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /><span>Archived (read-only)</span></label>
        </div>
      </div>
      <div className="detail-box">
        <h3>Features & merge options</h3>
        <div className="row wrap u-gap-10">
          <label className="checkbox"><input type="checkbox" checked={hasIssues} onChange={(e) => setHasIssues(e.target.checked)} /><span>Issues</span></label>
          <label className="checkbox"><input type="checkbox" checked={hasWiki} onChange={(e) => setHasWiki(e.target.checked)} /><span>Wiki</span></label>
          <label className="checkbox"><input type="checkbox" checked={hasProjects} onChange={(e) => setHasProjects(e.target.checked)} /><span>Projects</span></label>
          <label className="checkbox"><input type="checkbox" checked={hasDiscussions} onChange={(e) => setHasDiscussions(e.target.checked)} /><span>Discussions</span></label>
        </div>
        <div className="row wrap u-gap-10 u-mt-8">
          <label className="checkbox"><input type="checkbox" checked={allowSquashMerge} onChange={(e) => setAllowSquashMerge(e.target.checked)} /><span>Allow squash merging</span></label>
          <label className="checkbox"><input type="checkbox" checked={allowMergeCommit} onChange={(e) => setAllowMergeCommit(e.target.checked)} /><span>Allow merge commits</span></label>
          <label className="checkbox"><input type="checkbox" checked={allowRebaseMerge} onChange={(e) => setAllowRebaseMerge(e.target.checked)} /><span>Allow rebase merging</span></label>
          <label className="checkbox"><input type="checkbox" checked={deleteBranchOnMerge} onChange={(e) => setDeleteBranchOnMerge(e.target.checked)} /><span>Delete head branches after merge</span></label>
        </div>
        <div className="row u-mt-12">
          <span className="field-hint grow">Changing visibility, archive state or default branch requires admin permission on the repository.</span>
          <button className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? <Spinner size={13} /> : <Check size={14} />} Save settings</button>
        </div>
      </div>
      <div className="detail-box">
        <h3>Clone URLs</h3>
        <div className="field-grid">
          <Field label="HTTPS"><div className="row u-gap-4"><input className="input mono u-fs-11-5" readOnly value={repo.cloneUrl ?? ''} /><button title="Copy" className="mini-btn" onClick={() => void copyClone(repo.cloneUrl)}><Copy size={12} /></button></div></Field>
          <Field label="SSH"><div className="row u-gap-4"><input className="input mono u-fs-11-5" readOnly value={repo.sshUrl ?? ''} /><button title="Copy" className="mini-btn" onClick={() => void copyClone(repo.sshUrl)}><Copy size={12} /></button></div></Field>
        </div>
        <div className="field-hint u-mt-6">Copy these URLs into Clone Repository when you want a working copy. Remote browsing above works without cloning.</div>
      </div>
    </div>
  );
}

// ======================= Protection tab =======================

interface ProtectionState {
  protected: boolean;
  requiredStatusChecks?: { strict: boolean; contexts: string[] } | null;
  enforceAdmins?: boolean;
  requiredPullRequestReviews?: { dismissStaleReviews?: boolean; requireCodeOwnerReviews?: boolean; requiredApprovingReviewCount?: number } | null;
  requiredLinearHistory?: boolean;
  allowForcePushes?: boolean;
  allowDeletions?: boolean;
  requiredConversationResolution?: boolean;
  lockBranch?: boolean;
}

function ProtectionTab({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [branches, setBranches] = useState<RemoteBranch[]>([]);
  const [branch, setBranch] = useState(repo.defaultBranch ?? '');
  const [protection, setProtection] = useState<ProtectionState | null>(null);
  const [loadingProt, setLoadingProt] = useState(false);
  const [error, setError] = useState('');
  const [contexts, setContexts] = useState('');
  const [strict, setStrict] = useState(false);
  const [reviews, setReviews] = useState(false);
  const [approvals, setApprovals] = useState(1);
  const [dismissStale, setDismissStale] = useState(false);
  const [codeOwners, setCodeOwners] = useState(false);
  const [enforceAdmins, setEnforceAdmins] = useState(false);
  const [allowForcePushes, setAllowForcePushes] = useState(false);
  const [allowDeletions, setAllowDeletions] = useState(false);
  const [linearHistory, setLinearHistory] = useState(false);
  const [convResolution, setConvResolution] = useState(false);
  const [lockBranch, setLockBranch] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rulesets, setRulesets] = useState<RemoteRuleset[]>([]);
  const [rulesetsLoading, setRulesetsLoading] = useState(false);
  const [rulesetsError, setRulesetsError] = useState('');
  const [rulesetsHasMore, setRulesetsHasMore] = useState(false);
  const [rulesetsPage, setRulesetsPage] = useState(1);

  useEffect(() => {
    let cancelled = false;
    window.atlas.providers.invoke('listRemoteBranches', { id, repoFullName: repo.fullName, perPage: 100 })
      .then((res) => { if (!cancelled) setBranches(res.items); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [id, repo.fullName]);

  const applyProtection = (p: ProtectionState): void => {
    setProtection(p);
    setContexts((p.requiredStatusChecks?.contexts ?? []).join(', '));
    setStrict(Boolean(p.requiredStatusChecks?.strict));
    setReviews(Boolean(p.requiredPullRequestReviews));
    setApprovals(p.requiredPullRequestReviews?.requiredApprovingReviewCount ?? 1);
    setDismissStale(Boolean(p.requiredPullRequestReviews?.dismissStaleReviews));
    setCodeOwners(Boolean(p.requiredPullRequestReviews?.requireCodeOwnerReviews));
    setEnforceAdmins(Boolean(p.enforceAdmins));
    setAllowForcePushes(Boolean(p.allowForcePushes));
    setAllowDeletions(Boolean(p.allowDeletions));
    setLinearHistory(Boolean(p.requiredLinearHistory));
    setConvResolution(Boolean(p.requiredConversationResolution));
    setLockBranch(Boolean(p.lockBranch));
  };

  const loadProtection = useCallback(async (targetBranch: string): Promise<void> => {
    if (!targetBranch.trim()) { setProtection(null); return; }
    setLoadingProt(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('getBranchProtection', { id, repoFullName: repo.fullName, branch: targetBranch.trim() });
      applyProtection(res as unknown as ProtectionState);
    } catch (err) { setError(errMsg(err)); setProtection(null); } finally { setLoadingProt(false); }
  }, [id, repo.fullName]);

  useEffect(() => { if (branch) void loadProtection(branch); }, [loadProtection, branch]);

  const loadRulesets = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    setRulesetsLoading(true); setRulesetsError('');
    try {
      const res = await window.atlas.providers.invoke('listRepositoryRulesets', { id, repoFullName: repo.fullName, page: pageArg, perPage: 30 });
      setRulesets((prev) => append ? [...prev, ...res.items.filter((r) => !prev.some((p) => p.id === r.id))] : res.items);
      setRulesetsPage(res.page || pageArg);
      setRulesetsHasMore(Boolean(res.hasMore));
    } catch (err) { setRulesetsError(errMsg(err)); } finally { setRulesetsLoading(false); }
  }, [id, repo.fullName]);

  useEffect(() => { void loadRulesets(1, false); }, [loadRulesets]);

  const saveProtection = async (): Promise<void> => {
    if (!branch.trim()) return;
    setSaving(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('updateBranchProtection', {
        id, repoFullName: repo.fullName, branch: branch.trim(), enabled: true,
        requiredStatusChecks: splitList(contexts), strictStatusChecks: strict,
        pullRequestReviews: reviews, requiredApprovingReviewCount: Math.max(1, approvals),
        dismissStaleReviews: dismissStale, requireCodeOwnerReviews: codeOwners,
        enforceAdmins, allowForcePushes, allowDeletions, requiredLinearHistory: linearHistory,
        requiredConversationResolution: convResolution, lockBranch,
      });
      applyProtection(res as unknown as ProtectionState);
      s.toast('success', 'Branch protection saved', branch);
    } catch (err) { setError(errMsg(err)); } finally { setSaving(false); }
  };

  const removeProtection = async (): Promise<void> => {
    if (!branch.trim()) return;
    await s.confirmDialog({
      title: `Remove branch protection on ${branch}?`, danger: true, confirmLabel: 'Remove protection',
      message: 'Deletes the branch protection rule on GitHub.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteBranchProtection', { id, repoFullName: repo.fullName, branch: branch.trim() });
        s.toast('success', 'Branch protection removed', branch);
        await loadProtection(branch);
      },
    }).catch((err) => { if (err) s.toast('error', 'Could not remove protection', errMsg(err)); });
  };

  const openRulesetForm = async (existing?: RemoteRuleset): Promise<void> => {
    const v = await s.openForm({
      title: existing ? `Edit ruleset ${existing.name}` : 'New repository ruleset', submitLabel: existing ? 'Save ruleset' : 'Create ruleset', size: 'lg',
      description: 'Rulesets are sent as JSON fields. Conditions, rules and bypass actors use GitHub REST formats.',
      fields: [
        { name: 'name', label: 'Ruleset name', required: true, value: existing?.name ?? '' },
        { name: 'target', label: 'Target', type: 'select', value: existing?.target ?? 'branch', options: [{ value: 'branch', label: 'Branch' }, { value: 'tag', label: 'Tag' }, { value: 'push', label: 'Push' }] },
        { name: 'enforcement', label: 'Enforcement', type: 'select', value: existing?.enforcement ?? 'active', options: [{ value: 'active', label: 'Active' }, { value: 'evaluate', label: 'Evaluate (dry run)' }, { value: 'disabled', label: 'Disabled' }] },
        { name: 'conditions', label: 'Conditions JSON', type: 'textarea', rows: 4, wide: true, value: existing?.conditions ? JSON.stringify(existing.conditions, null, 2) : '{\n  "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] }\n}' },
        { name: 'rules', label: 'Rules JSON array', type: 'textarea', rows: 4, wide: true, value: existing?.rules?.length ? JSON.stringify(existing.rules, null, 2) : '[\n  { "type": "deletion" },\n  { "type": "non_fast_forward" }\n]' },
        { name: 'bypassActors', label: 'Bypass actors JSON array', type: 'textarea', rows: 3, wide: true, value: existing?.bypassActors?.length ? JSON.stringify(existing.bypassActors, null, 2) : '[]' },
      ],
      validate: (values) => {
        try { JSON.parse(String(values.conditions)); } catch { return 'Conditions must be valid JSON.'; }
        try { const r = JSON.parse(String(values.rules)); if (!Array.isArray(r)) return 'Rules must be a JSON array.'; } catch { return 'Rules must be valid JSON.'; }
        try { const b = JSON.parse(String(values.bypassActors)); if (!Array.isArray(b)) return 'Bypass actors must be a JSON array.'; } catch { return 'Bypass actors must be valid JSON.'; }
        return null;
      },
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('saveRepositoryRuleset', {
          id, repoFullName: repo.fullName, rulesetId: existing?.id,
          name: String(values.name).trim(), target: String(values.target), enforcement: String(values.enforcement),
          conditions: JSON.parse(String(values.conditions)), rules: JSON.parse(String(values.rules)), bypassActors: JSON.parse(String(values.bypassActors)),
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Could not save ruleset', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', existing ? 'Ruleset updated' : 'Ruleset created', String(v.name));
    await loadRulesets(1, false);
  };

  const deleteRuleset = async (rs: RemoteRuleset): Promise<void> => {
    await s.confirmDialog({
      title: `Delete ruleset ${rs.name}?`, danger: true, confirmLabel: 'Delete ruleset', message: 'Deletes this repository ruleset on GitHub.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteRepositoryRuleset', { id, repoFullName: repo.fullName, rulesetId: rs.id });
        s.toast('success', 'Ruleset deleted', rs.name);
        await loadRulesets(1, false);
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete ruleset failed', errMsg(err)); });
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <h3><ShieldCheck size={13} /> Branch protection</h3>
        <div className="row wrap u-gap-6 u-mb-8">
          <Field label="Branch">
            <input className="input sm u-w-250" list="remote-prot-branches" value={branch} onChange={(e) => setBranch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void loadProtection(branch); }} placeholder={repo.defaultBranch ?? 'main'} />
            <datalist id="remote-prot-branches">{branches.map((b) => <option key={b.name} value={b.name} />)}</datalist>
          </Field>
          <button className="btn sm u-mt-18" disabled={!branch.trim() || loadingProt} onClick={() => void loadProtection(branch)}>{loadingProt ? <Spinner size={12} /> : <RefreshCw size={13} />} Load</button>
          <span className="grow" />
          {protection?.protected && <button className="mini-btn danger u-mt-18" onClick={() => void removeProtection()}><Trash2 size={12} /> Remove protection</button>}
        </div>
        {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
        {loadingProt && <Loading label="Loading branch protection…" />}
        {protection && !loadingProt && (
          <>
            <div className="row wrap u-gap-6 u-mb-8">
              <span className={`badge ${protection.protected ? 'green' : ''}`}>{protection.protected ? 'Protected' : 'Not protected'}</span>
              {protection.protected && protection.requiredStatusChecks && <span className="badge blue">{protection.requiredStatusChecks.contexts.length} status checks</span>}
              {protection.protected && protection.requiredPullRequestReviews && <span className="badge purple">{protection.requiredPullRequestReviews.requiredApprovingReviewCount ?? 1} approvals</span>}
            </div>
            <div className="field-grid">
              <Field label="Required status checks (comma separated)" className="span2"><input className="input" value={contexts} onChange={(e) => setContexts(e.target.value)} placeholder="ci/test, build" /></Field>
              <Field label="Required approving reviews"><input className="input" type="number" min={1} max={10} value={approvals} onChange={(e) => setApprovals(Math.max(1, Number(e.target.value) || 1))} /></Field>
              <div className="field"><label>Rules</label><div className="row wrap u-gap-8">
                <label className="checkbox"><input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} /><span>Require branches up to date</span></label>
                <label className="checkbox"><input type="checkbox" checked={reviews} onChange={(e) => setReviews(e.target.checked)} /><span>Require pull request reviews</span></label>
                <label className="checkbox"><input type="checkbox" checked={dismissStale} onChange={(e) => setDismissStale(e.target.checked)} /><span>Dismiss stale reviews</span></label>
                <label className="checkbox"><input type="checkbox" checked={codeOwners} onChange={(e) => setCodeOwners(e.target.checked)} /><span>Require code owner reviews</span></label>
                <label className="checkbox"><input type="checkbox" checked={enforceAdmins} onChange={(e) => setEnforceAdmins(e.target.checked)} /><span>Include administrators</span></label>
                <label className="checkbox"><input type="checkbox" checked={allowForcePushes} onChange={(e) => setAllowForcePushes(e.target.checked)} /><span>Allow force pushes</span></label>
                <label className="checkbox"><input type="checkbox" checked={allowDeletions} onChange={(e) => setAllowDeletions(e.target.checked)} /><span>Allow deletions</span></label>
                <label className="checkbox"><input type="checkbox" checked={linearHistory} onChange={(e) => setLinearHistory(e.target.checked)} /><span>Require linear history</span></label>
                <label className="checkbox"><input type="checkbox" checked={convResolution} onChange={(e) => setConvResolution(e.target.checked)} /><span>Require conversation resolution</span></label>
                <label className="checkbox"><input type="checkbox" checked={lockBranch} onChange={(e) => setLockBranch(e.target.checked)} /><span>Lock branch</span></label>
              </div></div>
            </div>
            <div className="row u-mt-10"><span className="field-hint grow">Saving applies protection to the selected branch.</span><button className="btn primary" disabled={saving || !branch.trim()} onClick={() => void saveProtection()}>{saving ? <Spinner size={13} /> : <Check size={14} />} Save protection</button></div>
          </>
        )}
      </div>
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <h3 className="u-m-0"><Lock size={13} /> Repository rulesets</h3>
          <span className="grow" />
          <button className="mini-btn accent" onClick={() => void openRulesetForm()}><Plus size={12} /> New ruleset</button>
          <button className="icon-btn sm" title="Refresh rulesets" disabled={rulesetsLoading} onClick={() => void loadRulesets(1, false)}><RefreshCw size={13} className={rulesetsLoading ? 'spin' : ''} /></button>
        </div>
        {rulesetsError && <div className="notice warn"><AlertTriangle size={14} /><span>{rulesetsError}</span></div>}
        {rulesetsLoading && <Loading label="Loading rulesets…" />}
        {!rulesetsLoading && rulesets.length === 0 && !rulesetsError && <div className="field-hint">No repository rulesets defined.</div>}
        {rulesets.map((rs) => (
          <div key={rs.id} className="pr-inline-card u-mb-6">
            <div className="row wrap u-gap-6">
              <b>{rs.name}</b>
              <span className="badge blue">{rs.target || 'branch'}</span>
              <span className={`badge ${rs.enforcement === 'active' ? 'green' : rs.enforcement === 'disabled' ? 'red' : 'amber'}`}>{rs.enforcement}</span>
              <span className="badge">{(rs.rules ?? []).length} rules</span>
              <span className="grow" />
              <button className="mini-btn" onClick={() => void openRulesetForm(rs)}><Pencil size={12} /> Edit</button>
              <button title="Delete" className="mini-btn danger" onClick={() => void deleteRuleset(rs)}><Trash2 size={12} /></button>
            </div>
            {rs.sourceType && <div className="field-hint u-mt-4">Source: {rs.sourceType}{rs.source ? ` · ${rs.source}` : ''}</div>}
          </div>
        ))}
        {rulesetsHasMore && <div className="row u-mt-6"><button className="btn sm" disabled={rulesetsLoading} onClick={() => void loadRulesets(rulesetsPage + 1, true)}>Load more rulesets</button></div>}
      </div>
    </div>
  );
}

// ======================= Access tab =======================

function AccessTab({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [section, setSection] = useState('collaborators');
  const [collaborators, setCollaborators] = useState<RemoteCollaborator[]>([]);
  const [teams, setTeams] = useState<RemoteRepositoryTeam[]>([]);
  const [deployKeys, setDeployKeys] = useState<RemoteDeployKey[]>([]);
  const [webhooks, setWebhooks] = useState<RemoteWebhook[]>([]);
  const [apps, setApps] = useState<RemoteGithubAppInstallation[]>([]);
  const [environments, setEnvironments] = useState<RemoteEnvironment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);

  const load = useCallback(async (pageArg = 1, append = false): Promise<void> => {
    setLoading(true); setError('');
    try {
      if (section === 'collaborators') {
        const res = await window.atlas.providers.invoke('listCollaborators', { id, repoFullName: repo.fullName, page: pageArg, perPage: 50 });
        setCollaborators((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.id === x.id))] : res.items);
        setHasMore(Boolean(res.hasMore)); setPage(res.page || pageArg);
      } else if (section === 'teams') {
        const res = await window.atlas.providers.invoke('listRepositoryTeams', { id, repoFullName: repo.fullName, page: pageArg, perPage: 50 });
        setTeams((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.slug === x.slug))] : res.items);
        setHasMore(Boolean(res.hasMore)); setPage(res.page || pageArg);
      } else if (section === 'keys') {
        const res = await window.atlas.providers.invoke('listDeployKeys', { id, repoFullName: repo.fullName, page: pageArg, perPage: 50 });
        setDeployKeys((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.id === x.id))] : res.items);
        setHasMore(Boolean(res.hasMore)); setPage(res.page || pageArg);
      } else if (section === 'webhooks') {
        const res = await window.atlas.providers.invoke('listWebhooks', { id, repoFullName: repo.fullName, page: pageArg, perPage: 50 });
        setWebhooks((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.id === x.id))] : res.items);
        setHasMore(Boolean(res.hasMore)); setPage(res.page || pageArg);
      } else if (section === 'apps') {
        setApps(await window.atlas.providers.invoke('listGithubApps', { id, repoFullName: repo.fullName }));
        setHasMore(false);
      } else if (section === 'environments') {
        const res = await window.atlas.providers.invoke('listEnvironments', { id, repoFullName: repo.fullName, page: pageArg, perPage: 50 });
        setEnvironments((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.name === x.name))] : res.items);
        setHasMore(Boolean(res.hasMore)); setPage(res.page || pageArg);
      }
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  }, [id, repo.fullName, section]);

  useEffect(() => { void load(1, false); }, [load]);

  const addCollaborator = async (): Promise<void> => {
    const v = await s.openForm({
      title: 'Add collaborator', submitLabel: 'Send invitation', size: 'sm',
      description: 'Invites a GitHub user to this repository. They will receive an invitation if they do not already have access.',
      fields: [
        { name: 'username', label: 'Username', required: true },
        { name: 'permission', label: 'Permission', type: 'select', value: 'push', options: [
          { value: 'pull', label: 'Pull (read)' }, { value: 'triage', label: 'Triage' }, { value: 'push', label: 'Push (write)' }, { value: 'maintain', label: 'Maintain' }, { value: 'admin', label: 'Admin' },
        ] },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('addCollaborator', { id, repoFullName: repo.fullName, username: String(values.username).trim(), permission: String(values.permission) });
      },
    }).catch((err) => { if (err) s.toast('error', 'Could not add collaborator', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', 'Collaborator invited', String(v.username));
    await load(1, false);
  };

  const addTeam = async (): Promise<void> => {
    const v = await s.openForm({
      title: 'Add repository team', submitLabel: 'Add team', size: 'sm',
      description: 'Grants an organization team access to this repository.',
      fields: [
        { name: 'teamSlug', label: 'Team slug', required: true, placeholder: 'platform-team' },
        { name: 'permission', label: 'Permission', type: 'select', value: 'push', options: [
          { value: 'pull', label: 'Pull (read)' }, { value: 'triage', label: 'Triage' }, { value: 'push', label: 'Push (write)' }, { value: 'maintain', label: 'Maintain' }, { value: 'admin', label: 'Admin' },
        ] },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('addRepositoryTeam', { id, repoFullName: repo.fullName, teamSlug: String(values.teamSlug).trim(), permission: String(values.permission) });
      },
    }).catch((err) => { if (err) s.toast('error', 'Could not add team', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', 'Team access updated', String(v.teamSlug));
    await load(1, false);
  };

  const addDeployKey = async (): Promise<void> => {
    const v = await s.openForm({
      title: 'Add deploy key', submitLabel: 'Add key', size: 'md',
      description: 'Adds an SSH public key that grants access to this repository only.',
      fields: [
        { name: 'title', label: 'Title', required: true, placeholder: 'CI server' },
        { name: 'key', label: 'SSH public key', type: 'textarea', rows: 3, required: true, placeholder: 'ssh-ed25519 AAAA…' },
        { name: 'readOnly', label: 'Read-only', type: 'checkbox', value: true },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('addDeployKey', { id, repoFullName: repo.fullName, title: String(values.title).trim(), key: String(values.key).trim(), readOnly: Boolean(values.readOnly) });
      },
    }).catch((err) => { if (err) s.toast('error', 'Could not add deploy key', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', 'Deploy key added', String(v.title));
    await load(1, false);
  };

  const openWebhookForm = async (existing?: RemoteWebhook): Promise<void> => {
    const v = await s.openForm({
      title: existing ? `Edit webhook ${existing.name || existing.id}` : 'Add webhook', submitLabel: existing ? 'Save webhook' : 'Create webhook', size: 'lg',
      description: 'Webhooks deliver repository events to an HTTP endpoint. Secret is used to sign payloads.',
      fields: [
        { name: 'name', label: 'Name (optional)', value: existing?.name ?? '', placeholder: 'CI trigger' },
        { name: 'url', label: 'Payload URL', required: true, value: existing?.config?.url ?? '', placeholder: 'https://example.com/webhook' },
        { name: 'contentType', label: 'Content type', type: 'select', value: existing?.config?.contentType ?? 'json', options: [{ value: 'json', label: 'application/json' }, { value: 'form', label: 'application/x-www-form-urlencoded' }] },
        { name: 'secret', label: 'Secret (optional)', placeholder: 'Leave empty to keep existing' },
        { name: 'events', label: 'Events (comma separated)', value: (existing?.events ?? ['push']).join(', '), placeholder: 'push, pull_request, issues' },
        { name: 'active', label: 'Active', type: 'checkbox', value: existing ? existing.active : true },
      ],
      validate: (values) => String(values.url).trim() ? null : 'Payload URL is required.',
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('saveWebhook', {
          id, repoFullName: repo.fullName, hookId: existing?.id,
          name: String(values.name).trim() || undefined,
          config: { url: String(values.url).trim(), contentType: String(values.contentType), secret: String(values.secret).trim() || undefined },
          events: splitList(String(values.events)), active: Boolean(values.active),
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Could not save webhook', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', existing ? 'Webhook updated' : 'Webhook created', String(v.url));
    await load(1, false);
  };

  const saveEnvironment = async (existing?: RemoteEnvironment): Promise<void> => {
    const v = await s.openForm({
      title: existing ? `Edit environment ${existing.name}` : 'New environment', submitLabel: 'Save environment', size: 'md',
      description: 'Creates or updates a deployment environment. Protection rules are managed on GitHub.',
      fields: [
        { name: 'name', label: 'Environment name', required: true, value: existing?.name ?? '', placeholder: 'production' },
        { name: 'waitTimer', label: 'Wait timer (minutes)', type: 'number', value: 0, min: 0, max: 43200 },
        { name: 'preventSelfReview', label: 'Prevent self-review', type: 'checkbox', value: false },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('saveEnvironment', {
          id, repoFullName: repo.fullName, name: String(values.name).trim(),
          waitTimer: Number(values.waitTimer) || undefined, preventSelfReview: Boolean(values.preventSelfReview),
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Could not save environment', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', 'Environment saved', String(v.name));
    await load(1, false);
  };

  return (
    <div className="stack">
      <div className="segmented u-wrap-wrap">
        {[['collaborators', 'Collaborators'], ['teams', 'Teams'], ['keys', 'Deploy keys'], ['webhooks', 'Webhooks'], ['apps', 'GitHub Apps'], ['environments', 'Environments']].map(([key, label]) => (
          <button key={key} className={section === key ? 'active' : ''} onClick={() => setSection(key)}>{label}</button>
        ))}
        <span className="grow" />
        <button className="icon-btn sm" title="Refresh" disabled={loading} onClick={() => void load(1, false)}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {loading && <div className="detail-box"><Loading label="Loading access settings…" /></div>}

      {section === 'collaborators' && !loading && (
        <div className="detail-box">
          <div className="row u-mb-8"><h3 className="u-m-0"><Users size={13} /> Collaborators ({collaborators.length})</h3><span className="grow" /><button className="mini-btn accent" onClick={() => void addCollaborator()}><Plus size={12} /> Add collaborator</button></div>
          {collaborators.length === 0 && <div className="field-hint">No collaborators returned. You may need push access or organization permissions.</div>}
          {collaborators.map((c) => (
            <div key={`${c.id}:${c.login}`} className="list-row">
              <div className="lrm">
                <div className="lrt">{c.login} {c.type && <span className="badge">{c.type}</span>} {c.roleName && <span className="badge blue">{c.roleName}</span>}</div>
                <div className="lrs">{Object.entries(c.permissions ?? {}).filter(([, v]) => v).map(([k]) => k).join(', ') || 'permissions not listed'}</div>
              </div>
              {c.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(c.htmlUrl)}><ExternalLink size={12} /></button>}
              <button className="mini-btn danger" title="Remove collaborator" onClick={async () => {
                await s.confirmDialog({ title: `Remove ${c.login}?`, danger: true, confirmLabel: 'Remove collaborator', message: 'Removes this collaborator from the repository.', onConfirm: async () => {
                  await window.atlas.providers.invoke('removeCollaborator', { id, repoFullName: repo.fullName, username: c.login }); await load(1, false);
                } }).catch((err) => { if (err) s.toast('error', 'Remove failed', errMsg(err)); });
              }}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}

      {section === 'teams' && !loading && (
        <div className="detail-box">
          <div className="row u-mb-8"><h3 className="u-m-0"><Users size={13} /> Teams ({teams.length})</h3><span className="grow" /><button className="mini-btn accent" onClick={() => void addTeam()}><Plus size={12} /> Add team</button></div>
          {teams.length === 0 && <div className="field-hint">No teams have access to this repository (or the token cannot read organization teams).</div>}
          {teams.map((t) => (
            <div key={`${t.id}:${t.slug}`} className="list-row">
              <div className="lrm"><div className="lrt">{t.name || t.slug} <span className="badge">{t.slug}</span> {t.permission && <span className="badge blue">{t.permission}</span>}</div>{t.description && <div className="lrs">{t.description}</div>}</div>
              {t.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(t.htmlUrl)}><ExternalLink size={12} /></button>}
              <button title="Delete" className="mini-btn danger" onClick={async () => {
                await s.confirmDialog({ title: `Remove team ${t.slug}?`, danger: true, confirmLabel: 'Remove team', message: 'Removes this team from the repository.', onConfirm: async () => {
                  await window.atlas.providers.invoke('removeRepositoryTeam', { id, repoFullName: repo.fullName, teamSlug: t.slug }); await load(1, false);
                } }).catch((err) => { if (err) s.toast('error', 'Remove failed', errMsg(err)); });
              }}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}

      {section === 'keys' && !loading && (
        <div className="detail-box">
          <div className="row u-mb-8"><h3 className="u-m-0"><Lock size={13} /> Deploy keys ({deployKeys.length})</h3><span className="grow" /><button className="mini-btn accent" onClick={() => void addDeployKey()}><Plus size={12} /> Add deploy key</button></div>
          {deployKeys.length === 0 && <div className="field-hint">No deploy keys configured.</div>}
          {deployKeys.map((k) => (
            <div key={k.id} className="list-row">
              <div className="lrm">
                <div className="lrt">{k.title || 'Deploy key'} {k.readOnly && <span className="badge">read-only</span>} {k.verified && <span className="badge green">verified</span>}</div>
                <div className="lrs mono u-ws-anywhere">{k.key}</div>
                {k.createdAt && <div className="lrs">Added {relativeTime(k.createdAt)}</div>}
              </div>
              <button title="Delete" className="mini-btn danger" onClick={async () => {
                await s.confirmDialog({ title: `Remove deploy key ${k.title}?`, danger: true, confirmLabel: 'Remove key', message: 'Revokes this SSH key from the repository.', onConfirm: async () => {
                  await window.atlas.providers.invoke('removeDeployKey', { id, repoFullName: repo.fullName, keyId: k.id }); await load(1, false);
                } }).catch((err) => { if (err) s.toast('error', 'Remove failed', errMsg(err)); });
              }}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}

      {section === 'webhooks' && !loading && (
        <div className="detail-box">
          <div className="row u-mb-8"><h3 className="u-m-0"><Globe size={13} /> Webhooks ({webhooks.length})</h3><span className="grow" /><button className="mini-btn accent" onClick={() => void openWebhookForm()}><Plus size={12} /> Add webhook</button></div>
          {webhooks.length === 0 && <div className="field-hint">No webhooks configured.</div>}
          {webhooks.map((w) => (
            <div key={w.id} className="pr-inline-card u-mb-6">
              <div className="row wrap u-gap-6">
                <b>{w.name || `Hook ${w.id}`}</b>
                <span className={`badge ${w.active ? 'green' : 'red'}`}>{w.active ? 'Active' : 'Inactive'}</span>
                <span className="grow" />
                <button className="mini-btn" onClick={async () => { try { const r = await window.atlas.providers.invoke('pingWebhook', { id, repoFullName: repo.fullName, hookId: w.id }); s.toast('success', 'Webhook pinged', r.message ?? ''); } catch (err) { s.toast('error', 'Ping failed', errMsg(err)); } }}><Play size={12} /> Ping</button>
                <button title="Edit" className="mini-btn" onClick={() => void openWebhookForm(w)}><Pencil size={12} /></button>
                <button title="Delete" className="mini-btn danger" onClick={async () => {
                  await s.confirmDialog({ title: `Delete webhook ${w.name || w.id}?`, danger: true, confirmLabel: 'Delete webhook', message: 'Deletes the webhook from GitHub.', onConfirm: async () => {
                    await window.atlas.providers.invoke('deleteWebhook', { id, repoFullName: repo.fullName, hookId: w.id }); await load(1, false);
                  } }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
                }}><Trash2 size={12} /></button>
              </div>
              <div className="field-hint mono u-mt-4 u-ws-anywhere">{w.config?.url}</div>
              <div className="row wrap u-gap-4 u-mt-4">{w.events.map((ev) => <span key={ev} className="badge blue">{ev}</span>)}</div>
              {w.lastResponse && <div className="field-hint u-mt-4">Last response: {w.lastResponse.status || '—'} ({w.lastResponse.code ?? '—'}){w.lastResponse.elapsed !== undefined ? ` · ${w.lastResponse.elapsed}ms` : ''}</div>}
            </div>
          ))}
        </div>
      )}

      {section === 'apps' && !loading && (
        <div className="detail-box">
          <h3><Layers size={13} /> GitHub Apps ({apps.length})</h3>
          {apps.length === 0 && <div className="field-hint">No GitHub App installations were found for this token/repository.</div>}
          {apps.map((a) => (
            <div key={a.id} className="list-row">
              <div className="lrm">
                <div className="lrt">{a.appName || a.appSlug || `App ${a.appId || a.id}`} {a.suspendedAt && <span className="badge red">suspended</span>}</div>
                <div className="lrs">{a.accountLogin ? `${a.accountType || 'Account'}: ${a.accountLogin}` : ''}{a.repositorySelection ? ` · ${a.repositorySelection}` : ''}</div>
                <div className="row wrap u-gap-4 u-mt-4">{(a.events ?? []).map((ev) => <span key={ev} className="badge">{ev}</span>)}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {section === 'environments' && !loading && (
        <div className="detail-box">
          <div className="row u-mb-8"><h3 className="u-m-0"><Layers size={13} /> Environments ({environments.length})</h3><span className="grow" /><button className="mini-btn accent" onClick={() => void saveEnvironment()}><Plus size={12} /> New environment</button></div>
          {environments.length === 0 && <div className="field-hint">No deployment environments configured.</div>}
          {environments.map((env) => (
            <div key={env.name} className="list-row">
              <div className="lrm">
                <div className="lrt">{env.name} <span className="badge">{(env.protectionRules ?? []).length} protection rules</span></div>
                {env.createdAt && <div className="lrs">Created {formatDate(env.createdAt, 'YYYY-MM-DD')}</div>}
              </div>
              {env.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(env.htmlUrl)}><ExternalLink size={12} /></button>}
              <button title="Edit" className="mini-btn" onClick={() => void saveEnvironment(env)}><Pencil size={12} /></button>
              <button title="Delete" className="mini-btn danger" onClick={async () => {
                await s.confirmDialog({ title: `Delete environment ${env.name}?`, danger: true, confirmLabel: 'Delete environment', message: 'Deletes the deployment environment and its protection rules.', onConfirm: async () => {
                  await window.atlas.providers.invoke('deleteEnvironment', { id, repoFullName: repo.fullName, name: env.name }); await load(1, false);
                } }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
              }}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}

      {hasMore && <div className="row"><button className="btn sm" disabled={loading} onClick={() => void load(page + 1, true)}>Load more</button></div>}
    </div>
  );
}

// ======================= Pages tab =======================

function PagesTab({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [config, setConfig] = useState<RemotePagesConfig | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [buildType, setBuildType] = useState('legacy');
  const [sourceBranch, setSourceBranch] = useState(repo.defaultBranch ?? '');
  const [sourcePath, setSourcePath] = useState('/');
  const [cname, setCname] = useState('');
  const [httpsEnforced, setHttpsEnforced] = useState(false);
  const [isPublic, setIsPublic] = useState(false);
  const [create, setCreate] = useState(true);
  const [saving, setSaving] = useState(false);
  const [builds, setBuilds] = useState<RemotePagesBuild[]>([]);
  const [buildsLoading, setBuildsLoading] = useState(false);
  const [buildsError, setBuildsError] = useState('');
  const [buildsHasMore, setBuildsHasMore] = useState(false);
  const [buildsPage, setBuildsPage] = useState(1);

  const loadConfig = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('getPagesConfig', { id, repoFullName: repo.fullName });
      setConfig(res);
      if (res) {
        if (res.buildType) setBuildType(res.buildType);
        if (res.source?.branch) setSourceBranch(res.source.branch);
        if (res.source?.path) setSourcePath(res.source.path);
        if (res.cname) setCname(res.cname);
        setHttpsEnforced(Boolean(res.httpsEnforced));
        setIsPublic(Boolean(res.public));
        setCreate(false);
      } else setCreate(true);
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  }, [id, repo.fullName]);

  const loadBuilds = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    setBuildsLoading(true); setBuildsError('');
    try {
      const res = await window.atlas.providers.invoke('listPagesBuilds', { id, repoFullName: repo.fullName, page: pageArg, perPage: 20 });
      setBuilds((prev) => append ? [...prev, ...res.items.filter((b) => !prev.some((p) => p.id === b.id))] : res.items);
      setBuildsPage(res.page || pageArg);
      setBuildsHasMore(Boolean(res.hasMore));
    } catch (err) { setBuildsError(errMsg(err)); } finally { setBuildsLoading(false); }
  }, [id, repo.fullName]);

  useEffect(() => { void loadConfig(); void loadBuilds(1, false); }, [loadConfig, loadBuilds]);

  const save = async (): Promise<void> => {
    setSaving(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('configurePages', {
        id, repoFullName: repo.fullName, create, buildType,
        sourceBranch: sourceBranch.trim() || undefined, sourcePath: sourcePath.trim() || undefined,
        cname: buildType === 'legacy' && cname.trim() ? cname.trim() : undefined,
        httpsEnforced: buildType === 'legacy' ? httpsEnforced : undefined,
        public: buildType === 'legacy' ? isPublic : undefined,
      });
      setConfig(res);
      setCreate(false);
      s.toast('success', 'Pages configuration saved', res.htmlUrl || res.url || repo.fullName);
    } catch (err) { setError(errMsg(err)); } finally { setSaving(false); }
  };

  const requestBuild = async (): Promise<void> => {
    try {
      const res = await window.atlas.providers.invoke('requestPagesBuild', { id, repoFullName: repo.fullName });
      s.toast('success', res.message || 'Pages build requested', res.build?.status || '');
      await loadBuilds(1, false);
    } catch (err) { s.toast('error', 'Could not request Pages build', errMsg(err)); }
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <h3 className="u-m-0"><Globe size={13} /> GitHub Pages</h3>
          {config && <span className="badge blue">{config.status || 'configured'}</span>}
          {config?.public && <span className="badge green">public</span>}
          <span className="grow" />
          {config?.htmlUrl && <button className="mini-btn" onClick={() => openExternal(config.htmlUrl)}><ExternalLink size={12} /> Open site</button>}
          {config && <button className="mini-btn accent" onClick={() => void requestBuild()}><Rocket size={12} /> Request build</button>}
          <button className="icon-btn sm" title="Refresh Pages" disabled={loading} onClick={() => { void loadConfig(); void loadBuilds(1, false); }}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
        {loading && <Loading label="Loading Pages configuration…" />}
        {!loading && (
          <>
            {!config && <div className="field-hint u-mb-8">GitHub Pages is not configured for this repository. Choose a source branch and build type to enable it.</div>}
            <div className="field-grid">
              <Field label="Build type">
                <select className="select" value={buildType} onChange={(e) => setBuildType(e.target.value)}>
                  <option value="legacy">Legacy (branch source)</option>
                  <option value="workflow">GitHub Actions workflow</option>
                </select>
              </Field>
              <Field label="Source branch / ref"><input className="input" value={sourceBranch} onChange={(e) => setSourceBranch(e.target.value)} placeholder={repo.defaultBranch ?? 'main'} /></Field>
              {buildType === 'legacy' && <>
                <Field label="Source folder"><input className="input" value={sourcePath} onChange={(e) => setSourcePath(e.target.value)} placeholder="/ or /docs" /></Field>
                <Field label="Custom domain"><input className="input" value={cname} onChange={(e) => setCname(e.target.value)} placeholder="docs.example.com" /></Field>
              </>}
            </div>
            <div className="row wrap u-gap-10 u-mt-10">
              {!config && <label className="checkbox"><input type="checkbox" checked={create} onChange={(e) => setCreate(e.target.checked)} /><span>Create Pages site if missing</span></label>}
              {buildType === 'legacy' && <>
                <label className="checkbox"><input type="checkbox" checked={httpsEnforced} onChange={(e) => setHttpsEnforced(e.target.checked)} /><span>Enforce HTTPS</span></label>
                <label className="checkbox"><input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} /><span>Public Pages site</span></label>
              </>}
            </div>
            <div className="row u-mt-10">
              <span className="field-hint grow">{config?.url ? `Site URL: ${config.url}` : 'Pages API requires admin/maintain permission for private repositories.'}</span>
              <button className="btn primary" disabled={saving} onClick={() => void save()}>{saving ? <Spinner size={13} /> : <Check size={14} />} Save Pages config</button>
            </div>
          </>
        )}
      </div>
      <div className="detail-box">
        <h3><Rocket size={13} /> Builds ({builds.length})</h3>
        {buildsError && <div className="notice warn"><AlertTriangle size={14} /><span>{buildsError}</span></div>}
        {buildsLoading && builds.length === 0 && <Loading label="Loading Pages builds…" />}
        {!buildsLoading && builds.length === 0 && !buildsError && <div className="field-hint">No Pages builds reported.</div>}
        {builds.map((b) => (
          <div key={b.id} className="list-row">
            <Rocket size={14} className={b.status === 'built' ? 'u-color-success' : 'u-color-warning'} />
            <div className="lrm">
              <div className="lrt">Build #{b.id} <StatusPill status={b.status} /> {b.commit && <span className="mono u-fs-11">{b.commit.slice(0, 8)}</span>}</div>
              <div className="lrs">{b.pusher?.login ? `by ${b.pusher.login} · ` : ''}{relativeTime(b.createdAt)}{b.duration !== undefined ? ` · ${b.duration}ms` : ''}</div>
              {b.error?.message && <div className="lrs u-color-danger">{b.error.message}</div>}
            </div>
            {b.url && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(b.url)}><ExternalLink size={12} /></button>}
          </div>
        ))}
        {buildsHasMore && <div className="row u-mt-6"><button className="btn sm" disabled={buildsLoading} onClick={() => void loadBuilds(buildsPage + 1, true)}>Load more builds</button></div>}
      </div>
    </div>
  );
}

// ======================= Insights tab =======================

function InsightsTab({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const [insights, setInsights] = useState<RemoteInsights | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState('traffic');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      setInsights(await window.atlas.providers.invoke('getRepositoryInsights', { id, repoFullName: repo.fullName }));
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  }, [id, repo.fullName]);

  useEffect(() => { void load(); }, [load]);

  const traffic = insights?.traffic;
  const contributors = (insights?.contributors ?? []) as Record<string, unknown>[];
  const commitActivity = (insights?.commitActivity ?? []) as { week: number; total: number; days: number[] }[];
  const referrers = (traffic?.referrers ?? []) as Record<string, unknown>[];
  const paths = (traffic?.paths ?? []) as Record<string, unknown>[];
  const participation = insights?.participation as { all?: number[]; owner?: number[] } | null | undefined;
  const community = insights?.community;

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <h3 className="u-m-0"><Layers size={13} /> Repository insights</h3>
          <span className="grow" />
          <button className="mini-btn accent" onClick={() => void load()}><RefreshCw size={12} className={loading ? 'spin' : ''} /> Refresh</button>
        </div>
        {error && <div className="notice warn u-mt-8"><AlertTriangle size={14} /><span>{error}</span></div>}
        {loading && !insights && <Loading label="Loading repository insights…" />}
      </div>

      {insights && (
        <>
          <div className="remote-stat-grid">
            <div className="stat-card"><div className="sc-value">{(traffic?.views?.count ?? 0).toLocaleString()}</div><div className="sc-label">Views (14 days)</div></div>
            <div className="stat-card"><div className="sc-value">{(traffic?.views?.uniques ?? 0).toLocaleString()}</div><div className="sc-label">Unique visitors</div></div>
            <div className="stat-card"><div className="sc-value">{(traffic?.clones?.count ?? 0).toLocaleString()}</div><div className="sc-label">Clones (14 days)</div></div>
            <div className="stat-card"><div className="sc-value">{(traffic?.clones?.uniques ?? 0).toLocaleString()}</div><div className="sc-label">Unique cloners</div></div>
            <div className="stat-card"><div className="sc-value">{contributors.length}</div><div className="sc-label">Contributors</div></div>
            <div className="stat-card"><div className="sc-value">{community?.healthPercentage !== undefined ? `${community.healthPercentage}%` : '—'}</div><div className="sc-label">Community health</div></div>
          </div>

          {[
            { key: 'traffic', label: 'Traffic & referrals', body: (
              <div className="field-grid">
                <div>
                  <h4 className="u-fs-12 u-mb-6">Top referrers</h4>
                  {referrers.length === 0 ? <div className="field-hint">No referral data reported.</div> : referrers.map((r, i) => (
                    <div key={i} className="list-row"><div className="lrm"><div className="lrt">{String(r.referrer ?? r.referrer ?? 'direct')}</div><div className="lrs">{String(r.count ?? 0)} views · {String(r.uniques ?? 0)} unique</div></div></div>
                  ))}
                </div>
                <div>
                  <h4 className="u-fs-12 u-mb-6">Popular paths</h4>
                  {paths.length === 0 ? <div className="field-hint">No path data reported.</div> : paths.map((p, i) => (
                    <div key={i} className="list-row"><div className="lrm"><div className="lrt mono u-fs-11-5">{String(p.path ?? p.title ?? '—')}</div><div className="lrs">{String(p.count ?? 0)} views · {String(p.uniques ?? 0)} unique</div></div></div>
                  ))}
                </div>
              </div>
            ) },
            { key: 'contributors', label: `Contributors (${contributors.length})`, body: contributors.length === 0 ? <div className="field-hint">No contributor data (empty repository or stats not ready).</div> : contributors.map((c, i) => {
              const login = String(c.login ?? (c as { name?: string }).name ?? 'unknown');
              const total = Number(c.contributions ?? 0);
              const max = Math.max(1, ...contributors.map((x) => Number(x.contributions ?? 0)));
              return (
                <div key={`${login}:${i}`} className="list-row">
                  <div className="lrm">
                    <div className="lrt">{login} <span className="badge blue">{total} commits</span></div>
                    <div className="remote-bar u-mt-4"><span style={{ width: `${Math.max(2, (total / max) * 100)}%` }} /></div>
                  </div>
                </div>
              );
            }) },
            { key: 'activity', label: `Commit activity (${commitActivity.length} weeks)`, body: commitActivity.length === 0 ? <div className="field-hint">No commit activity data (stats may still be computing).</div> : (
              <div className="remote-activity">
                {commitActivity.map((w) => {
                  const max = Math.max(1, ...commitActivity.map((x) => x.total));
                  return (
                    <div key={w.week} className="remote-activity-col" title={`Week of ${formatDate(new Date(w.week * 1000).toISOString(), 'YYYY-MM-DD')}: ${w.total} commits`}>
                      <div className="remote-activity-bar" style={{ height: `${Math.max(3, (w.total / max) * 80)}px` }} />
                      <span>{w.total}</span>
                    </div>
                  );
                })}
              </div>
            ) },
            { key: 'participation', label: 'Participation', body: participation?.all?.length ? (
              <div>
                <div className="field-hint u-mb-4">All contributors (last 52 weeks)</div>
                <div className="remote-activity">{participation.all.map((v, i) => {
                  const max = Math.max(1, ...(participation.all ?? []));
                  return <div key={i} className="remote-activity-col" title={`Week ${i + 1}: ${v}`}><div className="remote-activity-bar" style={{ height: `${Math.max(3, (v / max) * 70)}px` }} /><span>{v}</span></div>;
                })}</div>
              </div>
            ) : <div className="field-hint">No participation data reported.</div> },
            { key: 'community', label: 'Community standards', body: community ? (
              <div>
                <div className="row wrap u-gap-6 u-mb-8">
                  <span className="badge blue">Health {community.healthPercentage ?? 0}%</span>
                  {community.documentation && <span className="badge green">Docs: {community.documentation}</span>}
                  {community.updatedAt && <span className="field-hint">Updated {relativeTime(community.updatedAt)}</span>}
                </div>
                {community.description && <div className="detail-prose u-mb-8">{community.description}</div>}
                <div className="row wrap u-gap-6">
                  {Object.entries(community.files ?? {}).map(([key, val]) => {
                    const present = Boolean(val && typeof val === 'object' && (val as { present?: boolean }).present !== false);
                    return <span key={key} className={`badge ${present ? 'green' : ''}`}>{key}: {present ? 'present' : 'missing'}</span>;
                  })}
                </div>
              </div>
            ) : <div className="field-hint">No community profile data reported.</div> },
          ].map((sec) => (
            <div key={sec.key} className="detail-box">
              <button className="row u-w-100pct u-text-left" style={{ background: 'transparent', border: 0, color: 'inherit', cursor: 'pointer', padding: 0 }} onClick={() => setExpanded((v) => v === sec.key ? '' : sec.key)}>
                <h3 className="u-m-0 grow">{sec.label}</h3>
                <ChevronRight size={14} className="dim" style={{ transform: expanded === sec.key ? 'rotate(90deg)' : undefined, transition: 'transform 0.15s' }} />
              </button>
              {expanded === sec.key && <div className="u-mt-10">{sec.body}</div>}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

// ======================= Search tab =======================

function SearchTab({ id, repo, onPickRepo }: { id: string; repo: RemoteRepositoryInfo; onPickRepo: (fullName: string) => void }) {
  const [mode, setMode] = useState<'repositories' | 'code' | 'commits'>('repositories');
  const [query, setQuery] = useState(`repo:${repo.fullName}`);
  const [repoResults, setRepoResults] = useState<RemoteSearchRepositoryItem[]>([]);
  const [codeResults, setCodeResults] = useState<RemoteCodeSearchItem[]>([]);
  const [commitResults, setCommitResults] = useState<RemoteCommitSearchItem[]>([]);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setQuery(mode === 'repositories' ? `repo:${repo.fullName}` : mode === 'code' ? `repo:${repo.fullName} ` : `repo:${repo.fullName} `);
    setRepoResults([]); setCodeResults([]); setCommitResults([]); setTotal(undefined); setHasMore(false); setError('');
  }, [mode, repo.fullName]);

  const run = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    const q = query.trim();
    if (!q) { setError('Enter a GitHub search query.'); return; }
    if (append) setLoadingMore(true); else { setLoading(true); setError(''); setTotal(undefined); }
    try {
      if (mode === 'repositories') {
        const res = await window.atlas.providers.invoke('searchRepositories', { id, query: q, page: pageArg, perPage: 30 });
        setRepoResults((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.id === x.id))] : res.items);
        setTotal(res.total); setHasMore(Boolean(res.hasMore)); setPage(res.page || pageArg);
      } else if (mode === 'code') {
        const res = await window.atlas.providers.invoke('searchCode', { id, query: q, page: pageArg, perPage: 30 });
        setCodeResults((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => `${p.repositoryFullName}:${p.path}:${p.sha}` === `${x.repositoryFullName}:${x.path}:${x.sha}`))] : res.items);
        setTotal(res.total); setHasMore(Boolean(res.hasMore)); setPage(res.page || pageArg);
      } else {
        const res = await window.atlas.providers.invoke('searchCommits', { id, query: q, page: pageArg, perPage: 30 });
        setCommitResults((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => `${p.repositoryFullName}:${p.sha}` === `${x.repositoryFullName}:${x.sha}`))] : res.items);
        setTotal(res.total); setHasMore(Boolean(res.hasMore)); setPage(res.page || pageArg);
      }
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); setLoadingMore(false); }
  }, [id, mode, query]);

  const patchRepoQualifier = (): void => {
    if (!query.includes('repo:')) setQuery(`repo:${repo.fullName} ${query}`.trim());
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <h3 className="u-m-0"><Search size={13} /> GitHub search</h3>
          <span className="grow" />
          <div className="segmented">
            {([['repositories', 'Repositories'], ['code', 'Code'], ['commits', 'Commits']] as const).map(([key, label]) => (
              <button key={key} className={mode === key ? 'active' : ''} onClick={() => setMode(key)}>{label}</button>
            ))}
          </div>
        </div>
        <div className="row wrap u-gap-6">
          <div className="commit-search u-flex-1 u-h-29">
            <Search size={13} color="var(--text-4)" />
            <input className="u-w-100pct" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={mode === 'repositories' ? 'github cli language:rust stars:>100' : mode === 'code' ? 'repo:owner/name useEffect language:ts' : 'repo:owner/name fix typo author:alice'} onKeyDown={(e) => { if (e.key === 'Enter') void run(1, false); }} />
            {query && <button title="Clear search" className="icon-btn xs" onClick={() => setQuery('')}><X size={12} /></button>}
          </div>
          <button className="btn sm" onClick={patchRepoQualifier} title={`Add repo:${repo.fullName} to the query`}><GitFork size={13} /> This repo</button>
          <button className="btn primary sm" disabled={loading} onClick={() => void run(1, false)}>{loading ? <Spinner size={12} /> : <Search size={13} />} Search</button>
        </div>
        <div className="field-hint u-mt-6">Full GitHub search qualifiers are supported (repo:, org:, user:, language:, is:, label:, author:, path:, filename:, extension:, stars:, pushed:, created:, updated: and more).</div>
        {error && <div className="notice warn u-mt-8"><AlertTriangle size={14} /><span>{error}</span></div>}
      </div>
      {total !== undefined && <div className="field-hint">{total.toLocaleString()} result{total === 1 ? '' : 's'} reported by GitHub.</div>}

      {mode === 'repositories' && repoResults.length > 0 && (
        <div className="detail-box">
          {repoResults.map((r) => (
            <div key={`${r.id}:${r.fullName}`} className="list-row">
              <Cloud size={15} color="var(--accent)" />
              <div className="lrm">
                <div className="lrt">{r.fullName} {r.private && <span className="badge amber">Private</span>} {r.fork && <span className="badge">Fork</span>} {r.language && <span className="badge blue">{r.language}</span>}</div>
                {r.description && <div className="lrs">{r.description}</div>}
                <div className="row wrap u-gap-4 u-mt-4">
                  <span className="badge">{r.stargazersCount ?? 0} stars</span>
                  {r.defaultBranch && <span className="badge"><GitBranch size={10} /> {r.defaultBranch}</span>}
                  {r.updatedAt && <span className="field-hint">Updated {relativeTime(r.updatedAt)}</span>}
                </div>
              </div>
              <button className="mini-btn accent" onClick={() => onPickRepo(r.fullName)}>Open</button>
              {r.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(r.htmlUrl)}><ExternalLink size={12} /></button>}
            </div>
          ))}
        </div>
      )}

      {mode === 'code' && codeResults.length > 0 && (
        <div className="detail-box">
          {codeResults.map((r, i) => (
            <div key={`${r.repositoryFullName}:${r.path}:${r.sha}:${i}`} className="list-row">
              <FileCode2 size={15} color="var(--accent)" />
              <div className="lrm">
                <div className="lrt mono u-fs-12">{r.path}</div>
                <div className="lrs">{r.repositoryFullName} · {r.sha.slice(0, 8)}</div>
                {(r.textMatches ?? []).slice(0, 3).map((tm, ti) => {
                  const frag = String((tm as { fragment?: string }).fragment ?? '').trim();
                  return frag ? <pre key={ti} className="remote-file-content u-mt-4 u-mb-0">{frag}</pre> : null;
                })}
              </div>
              {r.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(r.htmlUrl)}><ExternalLink size={12} /></button>}
            </div>
          ))}
        </div>
      )}

      {mode === 'commits' && commitResults.length > 0 && (
        <div className="detail-box">
          {commitResults.map((r, i) => (
            <div key={`${r.repositoryFullName}:${r.sha}:${i}`} className="list-row">
              <GitCommitHorizontal size={15} color="var(--accent)" />
              <div className="lrm">
                <div className="lrt">{r.message.split('\n')[0]}</div>
                <div className="lrs">{r.repositoryFullName} · <span className="mono">{r.sha.slice(0, 8)}</span> · {r.authorName ?? 'unknown'} · {relativeTime(r.authorDate)}</div>
              </div>
              {r.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(r.htmlUrl)}><ExternalLink size={12} /></button>}
            </div>
          ))}
        </div>
      )}

      {hasMore && <div className="row"><button className="btn sm" disabled={loadingMore} onClick={() => void run(page + 1, true)}>{loadingMore ? <Spinner size={12} /> : <ChevronDownIcon />} Load more results</button></div>}
      {!loading && !error && total === 0 && <div className="field-hint">No results. GitHub code/commit search may require appropriate token scopes and indexing time.</div>}
    </div>
  );
}
