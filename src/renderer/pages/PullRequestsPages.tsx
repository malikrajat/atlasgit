import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowRight, Check, ChevronDown, CircleDot, Clock, Copy, ExternalLink, Filter, GitBranch, GitCommitHorizontal,
  GitMerge, GitPullRequest, Globe, Inbox, MessageSquare, Plus, RefreshCw, Search, Send, ThumbsUp, Users, X, GitFork, Lock,
} from 'lucide-react';
import { useApp, shortSha } from '../store';
import { PROVIDER_META } from '../../shared/defaults';
import { repoWebLink, repoWebLinkFromRemotes } from '../../shared/repoUrl';
import { findLocalRepoForFullName, selectHostingProvider } from '../../shared/prScope';
import type { Issue, ProviderConfig, ProviderRepository, PullRequest, PullRequestDetails, TabState } from '../../shared/types';
import { formatDate, relativeTime } from '../utils/format';
import { Avatar, EmptyState, Field, Spinner, StatusPill } from '../components/ui';
import { activeRepo, createBranchAction, openIssueDetail, openPullRequestDetail } from '../actions';

function errMsg(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { message?: string; stderr?: string };
    return `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr}` : ''}`;
  }
  return String(err);
}

function isHosting(p: ProviderConfig): boolean {
  return PROVIDER_META[p.kind]?.category === 'hosting';
}

function isIssueProvider(p: ProviderConfig): boolean {
  return ['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed', 'azure-devops', 'azure-devops-server', 'jira', 'jira-datacenter', 'trello'].includes(p.kind);
}

// ======================= Pull Requests =======================

const ALL_PROVIDERS = '__all__';

export function PullRequestsPage({ tab }: { tab: TabState }) {
  const s = useApp();
  const providers = useMemo(() => s.providers.filter(isHosting), [s.providers]);
  const initialData = tab.data ?? {};
  const scoped = Boolean(initialData.scoped);
  const scopedRepoPath = typeof initialData.repoPath === 'string' ? initialData.repoPath : '';
  const scopedRepo = typeof initialData.repoFullName === 'string' ? initialData.repoFullName : '';
  const scopedRepoLabel = String(initialData.repoLabel ?? '') || scopedRepo || scopedRepoPath.split(/[\\/]/).filter(Boolean).pop() || '';
  const scopeActive = scoped && Boolean(scopedRepo);
  const scopedWithoutRepo = scoped && !scopedRepo;

  const resolveInitialProvider = (): string => {
    const given = String(initialData.providerId ?? '');
    if (given === ALL_PROVIDERS && providers.length > 1) return given;
    if (given && providers.some((p) => p.id === given)) return given;
    if (scopedRepoPath) {
      const snap = s.repoStates[scopedRepoPath];
      const known = s.knownRepos.find((r) => r.path.toLowerCase() === scopedRepoPath.toLowerCase());
      const link = repoWebLinkFromRemotes(snap?.remotes) ?? repoWebLink(known?.remoteUrl);
      const matched = selectHostingProvider(providers, { link });
      if (matched && (matched.connected || providers.length === 1 || !providers.some((p) => p.connected))) return matched.id;
    }
    if (providers.length > 1) return ALL_PROVIDERS;
    return providers.find((p) => p.connected)?.id ?? providers[0]?.id ?? '';
  };

  const [providerId, setProviderId] = useState<string>(resolveInitialProvider);
  const [repos, setRepos] = useState<ProviderRepository[]>([]);
  const [repoFilter, setRepoFilter] = useState(String(scoped ? (scopedRepo || 'all') : (initialData.repoFullName ?? 'all')));
  const [stateFilter, setStateFilter] = useState<'open' | 'closed' | 'all'>('open');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [prs, setPrs] = useState<PullRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [providerErrors, setProviderErrors] = useState<string[]>([]);
  const [selected, setSelected] = useState<{ providerId?: string; repoFullName: string; number: number } | null>(
    initialData.repoFullName && initialData.number
      ? { providerId: initialData.providerId ? String(initialData.providerId) : undefined, repoFullName: String(initialData.repoFullName), number: Number(initialData.number) }
      : null,
  );
  const [detail, setDetail] = useState<PullRequestDetails | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [comment, setComment] = useState('');
  const [reviewBody, setReviewBody] = useState('');
  const [mergeMethod, setMergeMethod] = useState<'merge' | 'squash' | 'rebase'>('merge');
  const [busy, setBusy] = useState('');
  const [reposError, setReposError] = useState('');

  const provider = providers.find((p) => p.id === providerId);
  const providerOptions = useMemo(() => {
    if (providers.length <= 1) return providers.map((p) => ({ id: p.id, label: p.label }));
    return [{ id: ALL_PROVIDERS, label: 'All integrations' }, ...providers.map((p) => ({ id: p.id, label: p.label }))];
  }, [providers]);

  const activeProviderIds = useMemo(() => {
    if (!providerId) return [];
    if (providerId === ALL_PROVIDERS) {
      const connected = providers.filter((p) => p.connected);
      return (connected.length ? connected : providers).map((p) => p.id);
    }
    return providers.some((p) => p.id === providerId) ? [providerId] : [];
  }, [providerId, providers]);

  useEffect(() => {
    if (!providers.length) return;
    if (providerId === ALL_PROVIDERS) {
      if (providers.length === 1) setProviderId(providers[0].id);
      return;
    }
    if (!providers.some((p) => p.id === providerId)) {
      setProviderId(providers.length > 1 ? ALL_PROVIDERS : (providers.find((p) => p.connected)?.id ?? providers[0].id));
    }
  }, [providers, providerId]);

  useEffect(() => {
    if (!activeProviderIds.length) { setRepos([]); return; }
    let cancelled = false;
    setReposError('');
    Promise.allSettled(activeProviderIds.map((id) => window.atlas.providers.invoke('listRepositories', { id })))
      .then((results) => {
        if (cancelled) return;
        const merged: ProviderRepository[] = [];
        const seen = new Set<string>();
        const errs: string[] = [];
        results.forEach((res, index) => {
          if (res.status === 'fulfilled') {
            for (const repo of res.value) {
              const key = `${repo.fullName.toLowerCase()}|${(repo.webUrl ?? '').toLowerCase()}`;
              if (seen.has(key)) continue;
              seen.add(key);
              merged.push(repo);
            }
          } else {
            const p = providers.find((x) => x.id === activeProviderIds[index]);
            errs.push(`${p?.label ?? 'Integration'}: ${errMsg(res.reason)}`);
          }
        });
        setRepos(merged);
        if (errs.length) setReposError(errs.join(' · '));
      });
    return () => { cancelled = true; };
  }, [activeProviderIds, providers]);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadPrs = useCallback(async (targetRepo?: string, silent = false): Promise<PullRequest[]> => {
    const ids = activeProviderIds;
    if (!ids.length) { setPrs([]); setLoading(false); setError(''); setProviderErrors([]); return []; }
    if (!silent) { setLoading(true); setError(''); }
    const repoArg = targetRepo && targetRepo !== 'all' ? targetRepo : undefined;
    const results = await Promise.allSettled(ids.map((id) => window.atlas.providers.invoke('listPullRequests', {
      id, repoFullName: repoArg, state: stateFilter, search: query || undefined,
    })));
    const byId = new Map<string, PullRequest>();
    const errs: string[] = [];
    let okCount = 0;
    results.forEach((res, index) => {
      if (res.status === 'fulfilled') {
        okCount += 1;
        for (const pr of res.value) byId.set(pr.id, pr);
      } else {
        const p = providers.find((x) => x.id === ids[index]);
        errs.push(`${p?.label ?? 'Integration'}: ${errMsg(res.reason)}`);
      }
    });
    const merged = [...byId.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    setPrs(merged);
    setProviderErrors(errs);
    if (okCount === 0 && errs.length) setError(errs.join('\n'));
    else setError('');
    if (!silent) setLoading(false);
    return merged;
  }, [activeProviderIds, providers, stateFilter, query]);

  useEffect(() => { void loadPrs(repoFilter); }, [loadPrs, repoFilter]);

  const loadDetail = useCallback(async (sel: { providerId?: string; repoFullName: string; number: number } | null, silent = false): Promise<void> => {
    if (!sel) { setDetail(null); return; }
    if (!sel.providerId) return;
    if (!silent) setDetailLoading(true);
    setDetailError('');
    try {
      const d = await window.atlas.providers.invoke('getPullRequest', { id: sel.providerId, repoFullName: sel.repoFullName, number: sel.number });
      setDetail(d);
    } catch (err) {
      if (!silent) { setDetail(null); setDetailError(errMsg(err)); }
    } finally { if (!silent) setDetailLoading(false); }
  }, []);

  useEffect(() => { void loadDetail(selected); }, [selected, loadDetail]);

  useEffect(() => {
    if (!selected || selected.providerId) return;
    const match = prs.find((pr) => pr.repoFullName === selected.repoFullName && pr.number === selected.number);
    if (match) setSelected({ ...selected, providerId: match.providerId });
  }, [selected, prs]);

  useEffect(() => {
    const onCreated = (e: Event): void => {
      const d = (e as CustomEvent<{ providerId: string; repoFullName: string; number: number }>).detail;
      if (providerId !== ALL_PROVIDERS && d.providerId !== providerId) return;
      if (scopeActive && d.repoFullName.toLowerCase() !== scopedRepo.toLowerCase()) {
        void loadPrs(repoFilter, true);
        return;
      }
      void loadPrs(repoFilter, true).then(() => { setSelected({ providerId: d.providerId, repoFullName: d.repoFullName, number: d.number }); });
    };
    window.addEventListener('atlas:pr-created', onCreated);
    return () => window.removeEventListener('atlas:pr-created', onCreated);
  }, [providerId, repoFilter, loadPrs, scopeActive, scopedRepo]);

  const selectedProviderId = selected?.providerId ?? (providerId !== ALL_PROVIDERS ? providerId : '');
  const detailProvider = providers.find((p) => p.id === selectedProviderId) ?? provider;

  const runComment = async (): Promise<void> => {
    if (!selected || !comment.trim() || !selectedProviderId) return;
    setBusy('comment');
    try {
      await window.atlas.providers.invoke('commentPullRequest', { id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, body: comment.trim() });
      setComment('');
      s.toast('success', 'Comment posted');
      await loadDetail({ ...selected, providerId: selectedProviderId }, true);
    } catch (err) { s.toast('error', 'Comment failed', errMsg(err)); } finally { setBusy(''); }
  };

  const runReview = async (event: 'approve' | 'request-changes' | 'comment'): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    setBusy(event);
    try {
      await window.atlas.providers.invoke('reviewPullRequest', { id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, event, body: reviewBody.trim() || undefined });
      setReviewBody('');
      s.toast('success', event === 'approve' ? 'Review submitted: approved' : event === 'request-changes' ? 'Review submitted: changes requested' : 'Review comment submitted');
      await loadDetail({ ...selected, providerId: selectedProviderId }, true);
    } catch (err) { s.toast('error', 'Review failed', errMsg(err)); } finally { setBusy(''); }
  };

  const runMerge = async (): Promise<void> => {
    if (!selected || !detail || !selectedProviderId) return;
    const ok = await s.confirmDialog({
      title: `Merge pull request #${detail.number}?`, confirmLabel: `Merge (${mergeMethod})`,
      message: `Merges “${detail.title}” from ${detail.sourceBranch} into ${detail.targetBranch} on ${detail.repoFullName}.`,
      details: [`Merge method: ${mergeMethod}`, 'The remote branch may be deleted according to the provider settings.', 'This updates the shared remote repository and cannot be undone locally.'],
      onConfirm: async () => {
        const res = await window.atlas.providers.invoke('mergePullRequest', { id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, method: mergeMethod });
        s.toast('success', 'Pull request merged', res.message);
        await loadPrs(repoFilter, true);
        await loadDetail({ ...selected, providerId: selectedProviderId }, true);
      },
    }); void ok;
  };

  const openAllPrs = (): void => {
    s.newTab('pull-requests', { title: 'All Pull Requests', data: { scoped: false } });
  };

  const openNewPr = (): void => {
    const active = activeRepo();
    const repoFullName = scopedRepo || (repoFilter !== 'all' ? repoFilter : '') || undefined;
    const matchedLocal = repoFullName
      ? findLocalRepoForFullName(s.knownRepos.filter((r) => !r.missing), repoFullName, s.repoStates)
      : undefined;
    const localPath = scopedRepoPath || matchedLocal?.path || active?.repoPath || '';
    const localSnap = localPath ? (s.repoStates[localPath] ?? (active?.repoPath === localPath ? active.snap : undefined)) : undefined;
    s.openCustomModal('pr-create', {
      providerId: providerId !== ALL_PROVIDERS ? providerId : undefined,
      repoFullName,
      repoPath: localPath || undefined,
      sourceBranch: localSnap?.head.branch ?? undefined,
    });
  };

  if (providers.length === 0) {
    return (
      <div className="page"><div className="page-inner">
        <div className="page-header">
          <div className="ph-icon"><GitPullRequest size={24} /></div>
          <div><h1>Pull Requests</h1><p>Review, comment on, approve, merge and create pull requests without leaving AtlasGit. Uses your own provider tokens — no account or subscription.</p></div>
          <div className="page-actions"><button className="btn primary" onClick={() => s.setPreferencesOpen(true, 'Integrations')}><Plus size={14} /> Connect Integration</button></div>
        </div>
        <EmptyState icon={<GitPullRequest size={24} />} title="Connect a hosting provider" actions={<button className="btn primary" onClick={() => s.setPreferencesOpen(true, 'Integrations')}>Open Integrations</button>}>
          Connect GitHub, GitHub Enterprise, GitLab, GitLab Self-Managed, Bitbucket, Bitbucket Data Center, Azure DevOps Services or Server in Preferences ▸ Integrations. Public and private repositories are available immediately with your token.
        </EmptyState>
      </div></div>
    );
  }

  const originate = initialData.title;
  const stateLabel = stateFilter === 'open' ? 'open ' : stateFilter === 'closed' ? 'closed or merged ' : '';
  const emptyHint = scopeActive
    ? `Nothing matches these filters in ${scopedRepo}. Open pull requests exclude merged pull requests; try another state filter or view all repositories.`
    : repoFilter !== 'all'
      ? `Nothing matches these filters in ${repoFilter}. Open pull requests exclude merged pull requests.`
      : providerId === ALL_PROVIDERS
        ? 'Open pull requests across all selected integrations appear here; merged pull requests are excluded from the Open filter. Use Refresh or check each integration in Preferences ▸ Integrations.'
        : 'Try selecting a specific repository or changing the state filter. GitHub and GitLab search across all accessible repositories; other providers may require a repository.';

  return (
    <div className="split-page">
      <div className="split-left">
        <div className="subview-top u-wrap-wrap u-gap-6">
          <GitPullRequest size={17} color="var(--accent)" />
          <b className="u-fs-13-5 u-mr-4">{scopeActive ? `Pull requests · ${scopedRepoLabel}` : 'All Pull Requests'}</b>
          <span className="grow" />
          {scoped && <button className="mini-btn" title="Show open pull requests across all repositories" onClick={openAllPrs}><Globe size={12} /> All repositories</button>}
          <button className="mini-btn accent" onClick={openNewPr}><Plus size={12} /> New PR</button>
          <button className="icon-btn sm" title="Refresh pull requests" disabled={loading} onClick={() => { void loadPrs(repoFilter); if (selected) void loadDetail(selected, true); }}><RefreshCw size={14} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="u-p-8-10 u-bb-1-solid-border u-d-flex u-fd-column u-gap-7">
          <div className="row u-wrap-wrap">
            <select className="select sm u-flex-1" value={providerId} onChange={(e) => { setProviderId(e.target.value); setSelected(null); setDetail(null); }}>
              {providerOptions.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            {!scopeActive && (
              <select className="select sm u-flex-1-4" value={repoFilter} onChange={(e) => setRepoFilter(e.target.value)}>
                <option value="all">All repositories</option>
                {!repos.some((r) => r.fullName === repoFilter) && repoFilter !== 'all' && <option value={repoFilter}>{repoFilter}</option>}
                {repos.map((r) => <option key={`${r.fullName}:${r.webUrl}`} value={r.fullName}>{r.fullName}</option>)}
              </select>
            )}
          </div>
          {scopeActive && (
            <div className="row u-wrap-wrap u-gap-6">
              <span className="badge blue"><Globe size={11} /> {scopedRepo}</span>
              <span className="field-hint grow">Repository-scoped pull requests. Merged PRs stay hidden under Open.</span>
              <button className="link-btn" onClick={openAllPrs}>View all open PRs <ArrowRight size={11} /></button>
            </div>
          )}
          {scopedWithoutRepo && (
            <div className="notice warn"><AlertTriangle size={14} /><span><b>No hosting remote detected for this repository.</b> Add a GitHub, GitLab, Bitbucket or Azure DevOps remote, or <button className="link-btn" onClick={openAllPrs}>open all pull requests</button>.</span></div>
          )}
          <div className="row u-wrap-wrap">
            <div className="commit-search u-flex-1 u-h-29">
              <Search size={12} color="var(--text-4)" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search pull requests…" onKeyDown={(e) => { if (e.key === 'Enter') setQuery(search.trim()); }} className="u-w-100pct" />
              {search && <button className="icon-btn xs" onClick={() => { setSearch(''); setQuery(''); }}><X size={12} /></button>}
            </div>
            <div className="segmented">
              {([['open', 'Open'], ['closed', 'Closed / merged'], ['all', 'All']] as const).map(([st, label]) => (
                <button key={st} className={stateFilter === st ? 'active' : ''} onClick={() => setStateFilter(st)} title={st === 'open' ? 'Open pull requests that are not merged' : st === 'closed' ? 'Closed and merged pull requests' : 'All pull request states'}>{label}</button>
              ))}
            </div>
          </div>
          {reposError && <div className="field-hint u-color-warning">Repository list unavailable: {reposError}. PR listing still works if the token supports it.</div>}
        </div>
        <div className="split-list">
          {loading && <div className="row u-p-12"><Spinner size={15} /> Loading pull requests{provider ? ` from ${provider.label}` : ' from connected integrations'}…</div>}
          {error && !loading && (
            <div className="notice warn"><AlertTriangle size={15} /><span><b>Could not load pull requests.</b><br />{error}<br /><span className="dim">If this provider cannot list PRs across all repositories, choose a specific repository above or open pull requests from inside a repository. Check token scopes in Preferences ▸ Integrations.</span></span></div>
          )}
          {providerErrors.length > 0 && !error && (
            <div className="notice warn"><AlertTriangle size={14} /><span>Some integrations could not be loaded: {providerErrors.join(' · ')}</span></div>
          )}
          {!loading && !error && prs.length === 0 && (
            <EmptyState icon={<Inbox size={22} />} title={`No ${stateLabel}pull requests found`} actions={<button className="btn sm" onClick={() => void loadPrs(repoFilter)}><RefreshCw size={13} /> Refresh</button>}>
              {emptyHint}
            </EmptyState>
          )}
          {prs.map((pr) => {
            const active = selected?.repoFullName === pr.repoFullName && selected.number === pr.number && (!selected.providerId || selected.providerId === pr.providerId);
            return (
              <button key={pr.id} className={`pr-row ${active ? 'active' : ''}`} onClick={() => setSelected({ providerId: pr.providerId, repoFullName: pr.repoFullName, number: pr.number })}>
                {pr.state === 'merged' ? <GitMerge size={16} className="pr-icon merged" /> : pr.state === 'closed' ? <GitPullRequest size={16} className="pr-icon closed" /> : <GitPullRequest size={16} className="pr-icon" />}
                <span className="pr-main">
                  <span className="pr-title">{pr.title}</span>
                  <span className="pr-sub">
                    <span>#{pr.number}</span><StatusPill status={pr.draft ? 'draft' : pr.state} />
                    {!scopeActive && <span><Globe size={11} /> {pr.repoFullName}</span>}
                    <span className="mono">{pr.sourceBranch} → {pr.targetBranch}</span>
                    {pr.conflict && <span className="badge amber">conflicts</span>}
                    <span>by {pr.author}</span><span>{relativeTime(pr.updatedAt)}</span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="split-right">
        <div className="detail-pane">
          {!selected && <EmptyState icon={<GitPullRequest size={26} />} title="Select a pull request">{originate ? `Opened for ${String(originate)}.` : scopeActive ? `Open pull requests in ${scopedRepo} are listed on the left. Choose one to view its description, commits, files, reviews and comments.` : 'Choose a pull request from the list to view its description, commits, files, reviews and comments.'}</EmptyState>}
          {selected && detailLoading && !detail && <div className="empty-state"><Spinner size={22} /><p>Loading pull request #{selected.number}…</p></div>}
          {selected && detailError && <div className="notice error"><AlertTriangle size={15} /><span><b>Could not load pull request details.</b><br />{detailError}</span></div>}
          {selected && detail && (
            <>
              <div className="row u-ai-flex-start u-mb-6">
                <div className="grow">
                  <h2 className="u-mb-4">{detail.title} <span className="dim">#{detail.number}</span></h2>
                  <div className="detail-meta u-mb-0">
                    <StatusPill status={detail.draft ? 'draft' : detail.state} />
                    {detail.conflict && <span className="badge amber"><AlertTriangle size={11} /> merge conflicts</span>}
                    {detail.mergeable === true && <span className="badge green"><Check size={11} /> mergeable</span>}
                    <span>{detail.repoFullName}</span>
                    <span className="mono"><GitBranch size={11} /> {detail.sourceBranch} → {detail.targetBranch}</span>
                  </div>
                </div>
                <button className="icon-btn sm" title="Refresh details" onClick={() => void loadDetail(selected)}><RefreshCw size={14} /></button>
                <button className="mini-btn" onClick={() => { void window.atlas.app.openExternalUrl(detail.url); }}><ExternalLink size={12} /> Open on {detailProvider?.label ?? 'provider'}</button>
              </div>
              <div className="detail-meta">
                <Avatar name={detail.author} size="sm" /> <b className="u-color-text-2">{detail.author}</b>
                <span>updated {relativeTime(detail.updatedAt)} · opened {formatDate(detail.createdAt, s.prefs.dateTimeFormat)}</span>
                {detail.reviewers && detail.reviewers.length > 0 && <span>· reviewers: {detail.reviewers.join(', ')}</span>}
                {detail.assignees && detail.assignees.length > 0 && <span>· assignees: {detail.assignees.join(', ')}</span>}
                {detail.labels && detail.labels.length > 0 && <>{detail.labels.map((l) => <span key={l} className="badge purple">{l}</span>)}</>}
              </div>
              {detail.state === 'open' && (
                <div className="detail-box">
                  <h3><GitMerge size={13} /> Review & merge</h3>
                  <div className="row wrap u-mb-8">
                    <button className="btn success sm" disabled={busy !== ''} onClick={() => void runReview('approve')}><ThumbsUp size={13} /> {busy === 'approve' ? 'Submitting…' : 'Approve'}</button>
                    <button className="btn sm" disabled={busy !== ''} onClick={() => void runReview('request-changes')}><MessageSquare size={13} /> {busy === 'request-changes' ? 'Submitting…' : 'Request changes'}</button>
                    <button className="btn sm" disabled={busy !== ''} onClick={() => void runReview('comment')}><Send size={13} /> Submit review comment</button>
                  </div>
                  <textarea className="textarea u-min-h-48 u-mb-8" rows={2} placeholder="Review summary (optional for approve; recommended for request changes / comment)" value={reviewBody} onChange={(e) => setReviewBody(e.target.value)} />
                  <div className="row wrap u-pt-8 u-bt-1-solid-border-soft">
                    <span className="dim u-fs-12">Merge method</span>
                    <select className="select sm u-w-150" value={mergeMethod} onChange={(e) => setMergeMethod(e.target.value as 'merge' | 'squash' | 'rebase')}>
                      <option value="merge">Create merge commit</option><option value="squash">Squash and merge</option><option value="rebase">Rebase and merge</option>
                    </select>
                    <button className="btn primary sm" disabled={busy !== '' || detail.conflict} onClick={() => void runMerge()} title={detail.conflict ? 'Resolve conflicts on the source branch first' : 'Merge this pull request (asks for confirmation)'}><GitMerge size={13} /> {busy === 'merge' ? 'Merging…' : 'Merge pull request'}</button>
                    {detail.conflict && <span className="field-hint u-color-warning">Conflicts must be resolved before merging.</span>}
                  </div>
                </div>
              )}
              <div className="detail-box">
                <h3>Description</h3>
                <div className="detail-prose">{detail.description || <span className="dim">No description provided.</span>}</div>
              </div>
              {(detail.additions !== undefined || detail.deletions !== undefined || detail.changedFiles !== undefined) && (
                <div className="row u-mb-10 u-gap-10 u-color-text-3 u-fs-12">
                  {detail.changedFiles !== undefined && <span>{detail.changedFiles} files changed</span>}
                  {detail.additions !== undefined && <span className="success-text">+{detail.additions}</span>}
                  {detail.deletions !== undefined && <span className="danger-text">-{detail.deletions}</span>}
                </div>
              )}
              {detail.files && detail.files.length > 0 && (
                <div className="detail-box">
                  <h3>Files changed ({detail.files.length})</h3>
                  <div className="file-list u-p-0">
                    {detail.files.map((f) => (
                      <div key={f.path} className="file-row u-cursor-default">
                        <span className="fr-status" style={{ color: f.kind === 'added' ? 'var(--success)' : f.kind === 'deleted' ? 'var(--danger)' : 'var(--accent)' }}>{f.kind === 'added' ? 'A' : f.kind === 'deleted' ? 'D' : f.kind === 'renamed' ? 'R' : 'M'}</span>
                        <span className="fr-path"><span className="fr-path-inner">{f.path}</span></span>
                        {(f.additions > 0 || f.deletions > 0) && <span className="fr-stat"><span className="add">+{f.additions}</span><span className="del">-{f.deletions}</span></span>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {detail.commits && detail.commits.length > 0 && (
                <div className="detail-box">
                  <h3>Commits ({detail.commits.length})</h3>
                  {detail.commits.map((c) => (
                    <div key={c.sha} className="list-row">
                      <span className="mono accent-text u-fs-11-5 u-mt-2">{shortSha(c.sha)}</span>
                      <div className="lrm"><div className="lrt">{c.message.split('\n')[0]}</div><div className="lrs">{c.author}</div></div>
                    </div>
                  ))}
                </div>
              )}
              <div className="detail-box">
                <h3><MessageSquare size={13} /> Conversation ({detail.comments.length} comment{detail.comments.length === 1 ? '' : 's'})</h3>
                {detail.comments.length === 0 && <div className="dim u-fs-12-5 u-mb-8">No comments yet.</div>}
                {detail.comments.map((c) => (
                  <div key={c.id} className="comment">
                    <Avatar name={c.author} size="sm" />
                    <div className="cm-main"><div className="cm-head"><b>{c.author}</b><span>{relativeTime(c.createdAt)}</span></div><div className="cm-body">{c.body}</div></div>
                  </div>
                ))}
                <div className="stack sm u-mt-10">
                  <textarea className="textarea" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Write a comment… (Markdown supported by most providers)" />
                  <div className="row"><span className="grow" /><button className="btn primary sm" disabled={!comment.trim() || busy !== ''} onClick={() => void runComment()}>{busy === 'comment' ? <Spinner size={12} /> : <Send size={13} />} Comment</button></div>
                </div>
              </div>
              {detail.reviews && detail.reviews.length > 0 && (
                <div className="detail-box">
                  <h3>Review activity</h3>
                  {detail.reviews.map((r) => (
                    <div key={r.id} className="list-row"><div className="lrm"><div className="lrt">{r.author} <StatusPill status={r.state.toLowerCase()} /></div>{r.body && <div className="lrs">{r.body}</div>}</div></div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}


// ======================= Issues =======================

export function IssuesPage({ tab }: { tab: TabState }) {
  const s = useApp();
  const providers = useMemo(() => s.providers.filter(isIssueProvider), [s.providers]);
  const initialData = tab.data ?? {};
  const [providerId, setProviderId] = useState(String(initialData.providerId ?? providers[0]?.id ?? ''));
  const [project, setProject] = useState(String(initialData.project ?? ''));
  const [issues, setIssues] = useState<Issue[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(initialData.key ? String(initialData.key) : null);
  const [busy, setBusy] = useState('');
  const provider = providers.find((p) => p.id === providerId);

  useEffect(() => { if (!providerId && providers.length) setProviderId(providers[0].id); }, [providers, providerId]);

  const load = useCallback(async (silent = false): Promise<void> => {
    if (!providerId) return;
    if (!silent) { setLoading(true); setError(''); }
    try {
      const list = await window.atlas.providers.invoke('listIssues', { id: providerId, project: project.trim() || undefined, search: search.trim() || undefined });
      setIssues(list);
    } catch (err) {
      setError(errMsg(err)); setIssues([]);
    } finally { if (!silent) setLoading(false); }
  }, [providerId, project, search]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const onCreated = (e: Event): void => { const d = (e as CustomEvent<{ providerId: string; project?: string }>).detail; if (d.providerId === providerId) { if (d.project && d.project !== project) setProject(d.project); else void load(true); } };
    window.addEventListener('atlas:issue-created', onCreated);
    return () => window.removeEventListener('atlas:issue-created', onCreated);
  }, [providerId, project, load]);

  const selected = issues.find((i) => i.key === selectedKey) ?? null;
  const hint = provider?.kind === 'jira' || provider?.kind === 'jira-datacenter' ? 'Project key, e.g. ATLAS (leave empty for issues assigned to you)' : provider?.kind === 'trello' ? 'Board id (optional; leave empty to load cards from your open boards)' : provider?.kind.startsWith('azure') ? 'Azure DevOps project name (required for work items)' : provider?.kind.startsWith('gitlab') ? 'GitLab project path, e.g. group/project (leave empty for your issues)' : 'Repository full name, e.g. owner/repo (leave empty for issues involving you)';

  const updateStatus = async (issue: Issue): Promise<void> => {
    const v = await s.openForm({
      title: `Update status for ${issue.key}`, submitLabel: 'Update status', size: 'sm',
      description: `Current status: ${issue.status}. ${['github', 'github-enterprise'].includes(issue.providerKind) || issue.providerKind.startsWith('gitlab') ? 'Enter "closed" (or "close"/"done") to close, anything else reopens.' : issue.providerKind.startsWith('azure') ? 'Enter the target work item state (e.g. Active, Resolved, Closed).' : issue.providerKind.startsWith('jira') ? 'Enter the target Jira status or transition name (e.g. In Progress, Done).' : 'Enter the target Trello list name or list id.'}`,
      fields: [{ name: 'status', label: 'New status', required: true, value: issue.state === 'open' ? (issue.providerKind.startsWith('jira') ? 'In Progress' : issue.providerKind.startsWith('azure') ? 'Active' : 'closed') : 'open' }],
      onSubmit: async (val) => {
        const updated = await window.atlas.providers.invoke('updateIssueStatus', { id: providerId, issueKey: issue.key, status: String(val.status).trim(), project: issue.project || project.trim() || undefined });
        s.toast('success', 'Issue status updated', `${issue.key} → ${updated.status}`);
        await load(true);
      },
    }).catch(() => null);
    void v;
  };

  const branchFromIssue = async (issue: Issue): Promise<void> => {
    const repoOptions = s.knownRepos.filter((r) => !r.missing).map((r) => ({ label: `${r.alias || r.name} — ${r.path}`, value: r.path }));
    if (!repoOptions.length) { s.toast('info', 'No local repositories', 'Open a local repository before creating a branch from an issue.'); return; }
    const suggested = `feature/${issue.key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${issue.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32)}`.replace(/-+$/, '');
    const v = await s.openForm({
      title: `Create branch from ${issue.key}`, submitLabel: 'Create branch', size: 'sm',
      description: 'Creates and checks out a local branch, then opens the repository in a tab. Use the issue key in commit messages so the tracker link is recognizable.',
      fields: [
        { name: 'repo', label: 'Local repository', type: 'select', value: repoOptions[0].value, options: repoOptions },
        { name: 'branch', label: 'Branch name', value: suggested, required: true },
        { name: 'base', label: 'Base branch / revision (optional)', placeholder: 'Defaults to current HEAD', value: '' },
      ],
      onSubmit: async (val) => {
        const repoPath = String(val.repo);
        await window.atlas.git.invoke(repoPath, 'createBranch', { name: String(val.branch).trim(), startPoint: String(val.base).trim() || undefined, checkout: true });
        const snap = await s.openRepo(repoPath);
        if (snap) s.toast('success', 'Branch created and checked out', String(val.branch));
      },
    }).catch(() => null);
    void v;
  };

  if (providers.length === 0) {
    return (
      <div className="page"><div className="page-inner">
        <div className="page-header">
          <div className="ph-icon"><CircleDot size={24} /></div>
          <div><h1>Issues</h1><p>List, search, inspect, create and update issues from Jira, Trello, GitHub, GitLab and Azure DevOps with your own credentials.</p></div>
          <div className="page-actions"><button className="btn primary" onClick={() => s.setPreferencesOpen(true, 'Integrations')}><Plus size={14} /> Connect Integration</button></div>
        </div>
        <EmptyState icon={<CircleDot size={24} />} title="Connect an issue tracker" actions={<button className="btn primary" onClick={() => s.setPreferencesOpen(true, 'Integrations')}>Open Integrations</button>}>
          Connect Jira Cloud, Jira Data Center, Trello, GitHub, GitLab or Azure DevOps in Preferences ▸ Integrations. AtlasGit uses your own API token stored with Windows DPAPI encryption. Bitbucket Cloud/Data Center have no issue API, so use Jira alongside them.
        </EmptyState>
      </div></div>
    );
  }

  return (
    <div className="split-page">
      <div className="split-left">
        <div className="subview-top u-gap-6">
          <CircleDot size={17} color="var(--accent)" /><b className="u-fs-13-5">Issues</b><span className="grow" />
          <button className="mini-btn accent" onClick={() => s.openCustomModal('issue-create', { providerId, project: project.trim() })}><Plus size={12} /> New Issue</button>
          <button className="icon-btn sm" title="Refresh issues" disabled={loading} onClick={() => void load()}><RefreshCw size={14} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="u-p-8-10 u-bb-1-solid-border u-d-flex u-fd-column u-gap-7">
          <select className="select sm" value={providerId} onChange={(e) => { setProviderId(e.target.value); setIssues([]); setSelectedKey(null); setProject(''); }}>
            {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          <Field label="Project / repository" hint={hint}>
            <div className="row"><input className="input sm" value={project} onChange={(e) => setProject(e.target.value)} placeholder={hint} onKeyDown={(e) => { if (e.key === 'Enter') void load(); }} /><button className="btn sm" onClick={() => void load()}>Load</button></div>
          </Field>
          <div className="commit-search u-h-29">
            <Search size={12} color="var(--text-4)" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search issues (press Enter)" onKeyDown={(e) => { if (e.key === 'Enter') void load(); }} className="u-w-100pct" />
            {search && <button className="icon-btn xs" onClick={() => setSearch('')}><X size={12} /></button>}
          </div>
        </div>
        <div className="split-list">
          {loading && <div className="row u-p-12"><Spinner size={15} /> Loading issues from {provider?.label}…</div>}
          {error && !loading && <div className="notice warn"><AlertTriangle size={15} /><span><b>Could not load issues.</b><br />{error}</span></div>}
          {!loading && !error && issues.length === 0 && (
            <EmptyState icon={<Inbox size={22} />} title="No issues found" actions={<button className="btn sm" onClick={() => void load()}><RefreshCw size={13} /> Refresh</button>}>
              {provider?.kind === 'trello' ? 'No cards matched. Enter a board id (shown in the board URL) to load a specific board, or clear filters.' : 'Adjust the project, search text or provider. For Jira you can enter a project key like ATLAS; for GitHub/GitLab enter owner/repo.'}
            </EmptyState>
          )}
          {issues.map((is) => (
            <button key={is.id} className={`pr-row ${selectedKey === is.key ? 'active' : ''}`} onClick={() => setSelectedKey(is.key)}>
              {is.state === 'open' ? <CircleDot size={16} className="pr-icon" /> : <Check size={16} className="pr-icon closed" />}
              <span className="pr-main">
                <span className="pr-title">{is.title}</span>
                <span className="pr-sub">
                  <span className="mono">{is.key}</span><StatusPill status={is.state === 'open' ? 'open' : 'closed'} />
                  <span className="badge">{is.status}</span>
                  {is.project && <span><Globe size={11} /> {is.project}</span>}
                  {is.assignee && <span>assigned to {is.assignee}</span>}
                  <span>{relativeTime(is.updatedAt)}</span>
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="split-right">
        <div className="detail-pane">
          {!selected && <EmptyState icon={<CircleDot size={26} />} title={issues.length ? 'Select an issue' : 'Issue details'}>{String(initialData.title ?? '') || (issues.length ? 'Choose an issue from the list to see its description, status, labels and actions.' : `Choose a provider and project on the left to load issues from ${provider?.label ?? 'your issue tracker'}.`)}</EmptyState>}
          {selected && (
            <>
              <div className="row u-ai-flex-start u-mb-8">
                <div className="grow">
                  <h2 className="u-mb-4">{selected.title}</h2>
                  <div className="detail-meta u-mb-0">
                    <span className="mono badge">{selected.key}</span><StatusPill status={selected.state} /><span className="badge blue">{selected.status}</span>
                    <span>{selected.project}</span><span>{provider?.label}</span>
                  </div>
                </div>
                <button className="icon-btn sm" title="Refresh issues" onClick={() => void load()}><RefreshCw size={14} /></button>
                <button className="mini-btn" onClick={() => { void window.atlas.app.openExternalUrl(selected.url); }}><ExternalLink size={12} /> Open in {provider?.label}</button>
              </div>
              <div className="detail-actions">
                <button className="btn primary sm" onClick={() => void branchFromIssue(selected)}><GitBranch size={13} /> Create branch from issue</button>
                <button className="btn sm" onClick={() => void updateStatus(selected)}><RefreshCw size={13} /> Update status…</button>
                <button className="mini-btn" title="Copy issue key" onClick={async () => { await window.atlas.app.clipboardWrite(selected.key); s.toast('success', 'Copied issue key', selected.key); }}><Copy size={12} /> {selected.key}</button>
              </div>
              <div className="detail-box">
                <h3>Details</h3>
                <div className="kv-grid">
                  <div className="kv-label">Status</div><div>{selected.status} <span className="dim">({selected.state})</span></div>
                  <div className="kv-label">Assignee</div><div>{selected.assignee || <span className="dim">Unassigned</span>}</div>
                  <div className="kv-label">Reporter / author</div><div>{selected.author || <span className="dim">Unknown</span>}</div>
                  <div className="kv-label">Labels</div><div>{selected.labels && selected.labels.length ? selected.labels.map((l) => <span key={l} className="badge purple u-mr-4">{l}</span>) : <span className="dim">None</span>}</div>
                  <div className="kv-label">Created</div><div>{formatDate(selected.createdAt, s.prefs.dateTimeFormat)}</div>
                  <div className="kv-label">Updated</div><div>{formatDate(selected.updatedAt, s.prefs.dateTimeFormat)} <span className="dim">({relativeTime(selected.updatedAt)})</span></div>
                </div>
              </div>
              <div className="detail-box">
                <h3>Description</h3>
                <div className="detail-prose">{selected.description || <span className="dim">No description provided.</span>}</div>
              </div>
              <div className="notice info"><GitBranch size={14} /><span>Branch names that include the issue key (for example <code>feature/{selected.key.toLowerCase().replace(/[^a-z0-9]/g, '')}-summary</code>) make it easy for the tracker to associate commits and pull requests with this issue.</span></div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

