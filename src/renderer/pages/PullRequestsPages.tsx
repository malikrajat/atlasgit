import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  CircleDot,
  Clock,
  Copy,
  ExternalLink,
  Filter,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Globe,
  Inbox,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  ThumbsUp,
  Upload,
  X,
  Lock,
} from 'lucide-react';
import { useApp, shortSha } from '../store';
import { PROVIDER_META } from '../../shared/defaults';
import { repoWebLink, repoWebLinkFromRemotes } from '../../shared/repoUrl';
import { findLocalRepoForFullName, selectHostingProvider } from '../../shared/prScope';
import { cleanPrFilters, PR_SORT_OPTIONS, prFilterCount, sortPrList } from '../../shared/prFilters';
import type {
  Issue, IssueListFilters, IssueNotification, IssueSavedSearch, ProviderConfig, ProviderRepository, PullRequest, PullRequestCheck, PullRequestComment,
  PullRequestDetails, PullRequestFilters, PullRequestLinkedIssue, PullRequestPage, PullRequestReview, PullRequestTask,
  PullRequestReviewComment, PullRequestReviewThread, PullRequestSavedSearch, PullRequestSort, PullRequestTimelineItem,
  RepoSnapshot, TabState,
} from '../../shared/types';
import { formatDate, relativeTime } from '../utils/format';
import { Avatar, Check as CheckBox, EmptyState, Field, Spinner, StatusPill } from '../components/ui';
import { activeRepo, checkoutBranchInRepoAction, createBranchInRepoAction } from '../actions';
import { parsePrPatch } from '../utils/prDiff';
import { MarkdownView } from '../components/MarkdownView';
import { MarkdownComposer } from '../components/MarkdownComposer';

const REACTION_OPTIONS: { content: string; emoji: string }[] = [
  { content: '+1', emoji: '👍' },
  { content: '-1', emoji: '👎' },
  { content: 'heart', emoji: '❤️' },
  { content: 'hooray', emoji: '🎉' },
  { content: 'rocket', emoji: '🚀' },
  { content: 'eyes', emoji: '👀' },
  { content: 'laugh', emoji: '😄' },
  { content: 'confused', emoji: '😕' },
];

function reactionEmoji(content: string): string {
  return REACTION_OPTIONS.find((r) => r.content === content)?.emoji ?? '👍';
}

function timelineSummary(item: PullRequestTimelineItem): string {
  switch (item.event) {
    case 'committed': return `committed ${item.message ? item.message.split('\n')[0] : shortSha(item.commitId ?? '')}`;
    case 'head_ref_force_pushed': return item.message || 'force-pushed the head branch';
    case 'labeled': return `added label ${item.label ?? ''}`;
    case 'unlabeled': return `removed label ${item.label ?? ''}`;
    case 'review_requested': return item.team ? `requested review from team ${item.team}` : `requested review from ${item.reviewer ?? 'a reviewer'}`;
    case 'review_request_removed': return item.team ? `removed team review request ${item.team}` : `removed review request for ${item.reviewer ?? 'a reviewer'}`;
    case 'reviewed': return `reviewed (${(item.reviewState ?? 'commented').toLowerCase().replace(/_/g, ' ')})`;
    case 'review_dismissed': return `dismissed review${item.details ? `: ${item.details}` : ''}`;
    case 'commented': return 'commented';
    case 'referenced': return `referenced ${item.sourceRepo ? `${item.sourceRepo}#${item.sourceNumber}` : 'this pull request'}`;
    case 'cross-referenced': return `linked ${item.sourceIsPr ? 'pull request' : 'issue'} ${item.sourceRepo ? `${item.sourceRepo}#${item.sourceNumber}` : ''}${item.sourceTitle ? ` — ${item.sourceTitle}` : ''}`;
    case 'closed': return 'closed this pull request';
    case 'reopened': return 'reopened this pull request';
    case 'merged': return 'merged this pull request';
    case 'assigned': return `assigned ${item.reviewer ?? 'someone'}`;
    case 'unassigned': return `unassigned ${item.reviewer ?? 'someone'}`;
    case 'milestoned': return `added milestone ${item.milestone ?? ''}`;
    case 'demilestoned': return `removed milestone ${item.milestone ?? ''}`;
    case 'renamed': return `renamed from ${item.renameFrom ?? ''} to ${item.renameTo ?? ''}`;
    case 'convert_to_draft': return 'converted to draft';
    case 'ready_for_review': return 'marked ready for review';
    case 'connected': return 'linked an issue';
    case 'disconnected': return 'unlinked an issue';
    default: return item.event.replace(/_/g, ' ');
  }
}

function errMsg(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { message?: string; stderr?: string };
    return `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr}` : ''}`;
  }
  return String(err);
}

type MergeMethod = 'merge' | 'squash' | 'rebase' | 'fast-forward';

interface PrRouteSelection {
  providerId?: string;
  repoFullName: string;
  number: number;
}

/**
 * Pull request details are a navigable in-tab route. `selectedPr` is kept in
 * TabState.data so Back/Forward (and closing/reopening the tab) can restore it.
 */
function prSelectionFromTabData(data: Record<string, unknown> | undefined): PrRouteSelection | null {
  if (!data) return null;
  if (Object.prototype.hasOwnProperty.call(data, 'selectedPr')) {
    const raw = data.selectedPr;
    if (!raw || typeof raw !== 'object') return null;
    const item = raw as Record<string, unknown>;
    const number = Number(item.number);
    if (typeof item.repoFullName !== 'string' || !item.repoFullName || !Number.isInteger(number) || number <= 0) return null;
    return { providerId: typeof item.providerId === 'string' ? item.providerId : undefined, repoFullName: item.repoFullName, number };
  }
  const legacyNumber = Number(data.number);
  if (typeof data.repoFullName !== 'string' || !data.repoFullName || !Number.isInteger(legacyNumber) || legacyNumber <= 0) return null;
  return { providerId: typeof data.providerId === 'string' ? data.providerId : undefined, repoFullName: data.repoFullName, number: legacyNumber };
}

function issueSelectionFromTabData(data: Record<string, unknown> | undefined): string | null {
  if (!data) return null;
  if (Object.prototype.hasOwnProperty.call(data, 'selectedIssueKey')) {
    return typeof data.selectedIssueKey === 'string' && data.selectedIssueKey ? data.selectedIssueKey : null;
  }
  return typeof data.key === 'string' && data.key ? data.key : null;
}

function mergeMethodOptionsFor(kind: string | undefined): { value: MergeMethod; label: string }[] {
  switch (kind) {
    case 'github':
    case 'github-enterprise':
      return [
        { value: 'merge', label: 'Create merge commit' },
        { value: 'squash', label: 'Squash and merge' },
        { value: 'rebase', label: 'Rebase and merge' },
      ];
    case 'gitlab':
    case 'gitlab-self-managed':
      return [
        { value: 'merge', label: 'Create merge commit' },
        { value: 'squash', label: 'Squash and merge' },
      ];
    case 'bitbucket':
      return [
        { value: 'merge', label: 'Create merge commit' },
        { value: 'squash', label: 'Squash and merge' },
        { value: 'rebase', label: 'Fast-forward merge' },
      ];
    case 'bitbucket-datacenter':
      return [
        { value: 'merge', label: 'Create merge commit (no fast-forward)' },
        { value: 'fast-forward', label: 'Fast-forward merge' },
        { value: 'squash', label: 'Squash and merge' },
        { value: 'rebase', label: 'Rebase and merge' },
      ];
    case 'azure-devops':
    case 'azure-devops-server':
      return [
        { value: 'merge', label: 'Create merge commit (no fast-forward)' },
        { value: 'squash', label: 'Squash and merge' },
        { value: 'rebase', label: 'Rebase and merge' },
      ];
    default:
      return [
        { value: 'merge', label: 'Create merge commit' },
        { value: 'squash', label: 'Squash and merge' },
      ];
  }
}

function isHosting(p: ProviderConfig): boolean {
  return PROVIDER_META[p.kind]?.category === 'hosting';
}

function isIssueProvider(p: ProviderConfig): boolean {
  return ['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed', 'azure-devops', 'azure-devops-server', 'jira', 'jira-datacenter', 'trello'].includes(p.kind);
}

// ======================= Pull Requests =======================

const ALL_PROVIDERS = '__all__';
const PR_PAGE_SIZE = 100;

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
  const savedSearches = useMemo(
    () => (Array.isArray(s.prefs.prSavedSearches) ? s.prefs.prSavedSearches : []),
    [s.prefs.prSavedSearches],
  );
  const defaultSaved = useMemo(() => savedSearches.find((item) => item?.isDefault) ?? null, [savedSearches]);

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
    if (defaultSaved?.providerId) {
      if (defaultSaved.providerId === ALL_PROVIDERS) {
        if (providers.length > 1) return ALL_PROVIDERS;
      } else if (providers.some((p) => p.id === defaultSaved.providerId)) {
        return defaultSaved.providerId;
      }
    }
    if (providers.length > 1) return ALL_PROVIDERS;
    return providers.find((p) => p.connected)?.id ?? providers[0]?.id ?? '';
  };

  const [providerId, setProviderId] = useState<string>(resolveInitialProvider);
  const [repos, setRepos] = useState<ProviderRepository[]>([]);
  const [repoFilter, setRepoFilter] = useState(String(
    scoped ? (scopedRepo || 'all') : (initialData.repoFullName ?? (defaultSaved?.repoFullName ?? 'all')),
  ));
  const [stateFilter, setStateFilter] = useState<'open' | 'closed' | 'all'>(
    defaultSaved?.state === 'closed' || defaultSaved?.state === 'all' ? defaultSaved.state : 'open',
  );
  const [search, setSearch] = useState(defaultSaved?.search ?? '');
  const [query, setQuery] = useState(defaultSaved?.search ?? '');
  const [sort, setSort] = useState<PullRequestSort>(defaultSaved?.sort ?? 'updated');
  const [direction, setDirection] = useState<'asc' | 'desc'>(() => {
    if (defaultSaved?.direction === 'asc' || defaultSaved?.direction === 'desc') return defaultSaved.direction;
    const initialSort = defaultSaved?.sort ?? 'updated';
    return initialSort === 'long-running' || initialSort === 'title' ? 'asc' : 'desc';
  });
  const [filters, setFilters] = useState<PullRequestFilters>(() => cleanPrFilters(defaultSaved?.filters ?? {}));
  const [debouncedFilters, setDebouncedFilters] = useState<PullRequestFilters>(() => cleanPrFilters(defaultSaved?.filters ?? {}));
  const [inboxRole, setInboxRole] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [activeSavedId, setActiveSavedId] = useState('');
  const [prs, setPrs] = useState<PullRequest[]>([]);
  const prsRef = useRef<PullRequest[]>([]);
  const pagesRef = useRef<Record<string, number>>({});
  const hasMoreRef = useRef<Record<string, boolean>>({});
  const loadSeqRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [offlinePrs, setOfflinePrs] = useState<PullRequest[]>([]);
  const [offlinePr, setOfflinePr] = useState<PullRequest | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [providerErrors, setProviderErrors] = useState<string[]>([]);
  const [selected, setSelected] = useState<PrRouteSelection | null>(() => prSelectionFromTabData(initialData));
  const [detail, setDetail] = useState<PullRequestDetails | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [comment, setComment] = useState('');
  const [reviewBody, setReviewBody] = useState('');
  const [mergeMethod, setMergeMethod] = useState<MergeMethod>('merge');
  const [deleteSourceBranch, setDeleteSourceBranch] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastRefreshAt, setLastRefreshAt] = useState<number | null>(null);
  const pollingRef = useRef(false);
  const [reviewEvent, setReviewEvent] = useState<'approve' | 'request-changes' | 'comment'>('comment');
  const [pendingReviewId, setPendingReviewId] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [reposError, setReposError] = useState('');
  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({});
  const [viewedFiles, setViewedFiles] = useState<Record<string, boolean>>({});
  const [inlineTarget, setInlineTarget] = useState<{ path: string; line?: number; side?: 'LEFT' | 'RIGHT'; startLine?: number; fileLevel?: boolean } | null>(null);
  const [inlineBody, setInlineBody] = useState('');
  const [inlineStartLine, setInlineStartLine] = useState('');
  const [inlineBusy, setInlineBusy] = useState('');
  const [threadReplyDrafts, setThreadReplyDrafts] = useState<Record<string, string>>({});
  const [threadBusy, setThreadBusy] = useState('');
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editCommentBody, setEditCommentBody] = useState('');
  const [newTask, setNewTask] = useState('');
  const [taskBusy, setTaskBusy] = useState('');
  const [convEditId, setConvEditId] = useState<string | null>(null);
  const [convEditBody, setConvEditBody] = useState('');
  const [convBusy, setConvBusy] = useState('');
  const [openCommitSha, setOpenCommitSha] = useState('');
  const [commitDetails, setCommitDetails] = useState<Record<string, { loading: boolean; error?: string; files?: { filename: string; status?: string; additions?: number; deletions?: number; patch?: string | null }[] }>>({});
  const routePr = prSelectionFromTabData(tab.data);
  const routePrKey = routePr ? `${routePr.providerId ?? ''}|${routePr.repoFullName}|${routePr.number}` : '';

  // History navigation can change the route while this tab stays mounted (for
  // example PR detail → PR list). Keep local selection state in sync with it.
  useEffect(() => {
    setSelected((prev) => {
      const prevKey = prev ? `${prev.providerId ?? ''}|${prev.repoFullName}|${prev.number}` : '';
      return prevKey === routePrKey ? prev : routePr;
    });
  }, [routePrKey]);

  const selectPullRequest = useCallback((next: PrRouteSelection | null): void => {
    setSelected(next);
    const state = useApp.getState();
    const currentTab = state.tabs.find((t) => t.id === tab.id);
    if (!currentTab) return;
    state.navigateTab(tab.id, {
      data: {
        ...(currentTab.data ?? {}),
        selectedPr: next ? { providerId: next.providerId, repoFullName: next.repoFullName, number: next.number } : null,
      },
    });
  }, [tab.id]);

  const backToPullRequestList = useCallback((): void => {
    const state = useApp.getState();
    const previous = state.navigationHistory[state.navigationIndex - 1]?.tab;
    if (previous?.id === tab.id && !prSelectionFromTabData(previous.data)) {
      state.goBack();
      return;
    }
    selectPullRequest(null);
  }, [selectPullRequest, tab.id]);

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

  useEffect(() => {
    const next = cleanPrFilters(filters);
    const timer = window.setTimeout(() => {
      setDebouncedFilters((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [filters]);

  const requestPrPage = useCallback(async (
    id: string,
    repoArg: string | undefined,
    pageNumber: number,
  ): Promise<PullRequestPage> => {
    const args = {
      id,
      repoFullName: repoArg,
      state: stateFilter,
      search: query || undefined,
      page: pageNumber,
      perPage: PR_PAGE_SIZE,
      sort,
      direction,
      role: inboxRole || undefined,
      filters: cleanPrFilters(debouncedFilters),
    };
    try {
      return await window.atlas.providers.invoke('listPullRequestsPage', args);
    } catch (err) {
      const msg = errMsg(err);
      if (!/Unknown provider action|listPullRequestsPage|not a function|unknown action/i.test(msg)) throw err;
      const items = await window.atlas.providers.invoke('listPullRequests', args);
      const arr = Array.isArray(items) ? items : [];
      return { items: arr, page: pageNumber, perPage: PR_PAGE_SIZE, hasMore: arr.length >= PR_PAGE_SIZE };
    }
  }, [stateFilter, query, sort, direction, inboxRole, debouncedFilters]);

  const loadPrs = useCallback(async (targetRepo?: string, silent = false, append = false): Promise<PullRequest[]> => {
    const ids = activeProviderIds;
    const seq = ++loadSeqRef.current;
    if (!ids.length) {
      pagesRef.current = {};
      hasMoreRef.current = {};
      prsRef.current = [];
      setPrs([]);
      setHasMore(false);
      setLoading(false);
      setLoadingMore(false);
      setError('');
      setProviderErrors([]);
      return [];
    }
    const repoArg = targetRepo && targetRepo !== 'all' ? targetRepo : undefined;
    let idsToLoad = ids;
    if (append) {
      idsToLoad = ids.filter((id) => hasMoreRef.current[id] !== false);
      if (!idsToLoad.length) {
        setHasMore(false);
        setLoadingMore(false);
        return prsRef.current;
      }
      setLoadingMore(true);
    } else {
      pagesRef.current = {};
      hasMoreRef.current = {};
      if (!silent) { setLoading(true); setLoadingMore(false); }
      setError('');
    }
    const results = await Promise.allSettled(idsToLoad.map((id) => {
      const pageNumber = append ? (pagesRef.current[id] ?? 1) + 1 : 1;
      return requestPrPage(id, repoArg, pageNumber).then((res) => ({ id, pageNumber, res }));
    }));
    if (seq !== loadSeqRef.current) return prsRef.current;
    const added: PullRequest[] = [];
    const errs: string[] = [];
    let okCount = 0;
    results.forEach((result, index) => {
      const id = idsToLoad[index];
      if (result.status === 'fulfilled') {
        okCount += 1;
        const { res, pageNumber } = result.value;
        pagesRef.current[id] = res.page ?? pageNumber;
        hasMoreRef.current[id] = Boolean(res.hasMore);
        if (Array.isArray(res.items)) added.push(...res.items);
      } else {
        const p = providers.find((x) => x.id === id);
        errs.push(`${p?.label ?? 'Integration'}: ${errMsg(result.reason)}`);
        if (append) hasMoreRef.current[id] = false;
      }
    });
    setHasMore(Object.values(hasMoreRef.current).some(Boolean));
    setProviderErrors(errs);
    if (!append) {
      const merged = sortPrList(added, sort, direction);
      prsRef.current = merged;
      setPrs(merged);
      if (okCount === 0 && errs.length) setError(errs.join('\n'));
      else setError('');
      if (!silent) setLoading(false);
      return merged;
    }
    const byId = new Map<string, PullRequest>();
    for (const pr of prsRef.current) byId.set(pr.id, pr);
    for (const pr of added) byId.set(pr.id, pr);
    const merged = sortPrList([...byId.values()], sort, direction);
    prsRef.current = merged;
    setPrs(merged);
    setLoadingMore(false);
    if (okCount === 0 && errs.length) setError(errs.join('\n'));
    return merged;
  }, [activeProviderIds, providers, requestPrPage, sort, direction]);

  useEffect(() => { void loadPrs(repoFilter); }, [loadPrs, repoFilter]);

  const loadMorePrs = (): void => {
    if (loading || loadingMore || !hasMore) return;
    void loadPrs(repoFilter, false, true);
  };

  const loadDetail = useCallback(async (sel: { providerId?: string; repoFullName: string; number: number } | null, silent = false): Promise<void> => {
    if (!sel) { setDetail(null); return; }
    if (!sel.providerId) return;
    if (!silent) setDetailLoading(true);
    setDetailError('');
    try {
      const d = await window.atlas.providers.invoke('getPullRequest', { id: sel.providerId, repoFullName: sel.repoFullName, number: sel.number });
      setDetail(d);
      setLastRefreshAt(Date.now());
    } catch (err) {
      if (!silent) { setDetail(null); setDetailError(errMsg(err)); }
    } finally { if (!silent) setDetailLoading(false); }
  }, []);

  useEffect(() => { void loadDetail(selected); }, [selected, loadDetail]);

  useEffect(() => {
    if (!selected || !autoRefresh) return;
    const timer = window.setInterval(() => {
      if (document.hidden || pollingRef.current) return;
      pollingRef.current = true;
      void loadDetail(selected, true).finally(() => { pollingRef.current = false; });
    }, 15000);
    return () => window.clearInterval(timer);
  }, [selected, autoRefresh, loadDetail]);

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
      void loadPrs(repoFilter, true).then(() => { selectPullRequest({ providerId: d.providerId, repoFullName: d.repoFullName, number: d.number }); });
    };
    window.addEventListener('atlas:pr-created', onCreated);
    return () => window.removeEventListener('atlas:pr-created', onCreated);
  }, [providerId, repoFilter, loadPrs, scopeActive, scopedRepo, selectPullRequest]);

  useEffect(() => {
    setInlineTarget(null);
    setInlineBody('');
    setInlineStartLine('');
    setEditingCommentId(null);
    setPendingReviewId(null);
  }, [selected?.repoFullName, selected?.number]);

  useEffect(() => {
    const onUpdated = (e: Event): void => {
      const d = (e as CustomEvent<{ providerId: string; repoFullName: string; number: number }>).detail;
      if (!selected || !d) return;
      if (d.repoFullName !== selected.repoFullName || d.number !== selected.number) return;
      void loadDetail(selected, true);
      void loadPrs(repoFilter, true);
    };
    window.addEventListener('atlas:pr-updated', onUpdated);
    return () => window.removeEventListener('atlas:pr-updated', onUpdated);
  }, [selected, loadDetail, loadPrs, repoFilter]);

  const selectedProviderId = selected?.providerId ?? (providerId !== ALL_PROVIDERS ? providerId : '');
  const detailProvider = providers.find((p) => p.id === selectedProviderId) ?? provider;
  const canPendingReview = detailProvider?.kind === 'github' || detailProvider?.kind === 'github-enterprise';
  const canBitbucketTasks = detailProvider?.kind === 'bitbucket' || detailProvider?.kind === 'bitbucket-datacenter';
  const canEditConversation = ['github', 'github-enterprise', 'bitbucket', 'bitbucket-datacenter'].includes(detailProvider?.kind ?? '');
  const canReplyConversation = ['bitbucket', 'bitbucket-datacenter'].includes(detailProvider?.kind ?? '');
  const mergeMethodOptions = useMemo(() => mergeMethodOptionsFor(detailProvider?.kind), [detailProvider?.kind]);
  const effectiveMergeMethod: MergeMethod = mergeMethodOptions.some((o) => o.value === mergeMethod)
    ? mergeMethod
    : (mergeMethodOptions[0]?.value ?? 'merge');
  useEffect(() => {
    if (!mergeMethodOptions.some((o) => o.value === mergeMethod)) {
      setMergeMethod(mergeMethodOptions[0]?.value ?? 'merge');
    }
  }, [mergeMethodOptions, mergeMethod]);
  const mentionNames = useMemo(() => {
    if (!detail) return [] as string[];
    const names = new Set<string>();
    const add = (value?: string | null): void => { if (value && value.trim()) names.add(value.trim().replace(/^@/, '')); };
    add(detail.author);
    for (const r of detail.reviewers ?? []) add(r);
    for (const r of detail.requestedReviewers ?? []) add(r);
    for (const r of detail.assignees ?? []) add(r);
    for (const c of detail.comments ?? []) add(c.author);
    for (const r of detail.reviews ?? []) add(r.author);
    for (const t of detail.reviewThreads ?? []) for (const c of t.comments) add(c.author);
    for (const item of detail.timeline ?? []) add(item.actor);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [detail]);
  const localRepoForDetail = useMemo(() => (
    detail ? findLocalRepoForFullName(s.knownRepos.filter((r) => !r.missing), detail.repoFullName, s.repoStates) : undefined
  ), [detail?.repoFullName, s.knownRepos, s.repoStates]);
  const activeFilterCount = prFilterCount(debouncedFilters)
    + (stateFilter !== 'open' ? 1 : 0)
    + (query.trim() ? 1 : 0);

  const patchFilter = (patch: Partial<PullRequestFilters>): void => {
    setFilters((prev) => cleanPrFilters({ ...prev, ...patch }));
  };

  const clearFilters = (): void => {
    setFilters({});
    setDebouncedFilters({});
    setSearch('');
    setQuery('');
    setStateFilter('open');
    setSort('updated');
    setDirection('desc');
    setActiveSavedId('');
  };

  const applySavedSearch = (saved: PullRequestSavedSearch): void => {
    if (saved.providerId && (saved.providerId === ALL_PROVIDERS ? providers.length > 1 : providers.some((p) => p.id === saved.providerId))) {
      setProviderId(saved.providerId);
      selectPullRequest(null);
      setDetail(null);
    }
    if (!scopeActive && saved.repoFullName !== undefined) setRepoFilter(saved.repoFullName || 'all');
    if (saved.state === 'open' || saved.state === 'closed' || saved.state === 'all') setStateFilter(saved.state);
    const nextSearch = saved.search ?? '';
    setSearch(nextSearch);
    setQuery(nextSearch);
    const nextSort = saved.sort ?? 'updated';
    setSort(nextSort);
    setDirection(saved.direction ?? (nextSort === 'long-running' || nextSort === 'title' ? 'asc' : 'desc'));
    const nextFilters = cleanPrFilters(saved.filters ?? {});
    setFilters(nextFilters);
    setDebouncedFilters(nextFilters);
    setActiveSavedId(saved.id);
    s.toast('info', 'Saved search applied', saved.name);
  };

  const saveCurrentSearch = async (): Promise<void> => {
    const form = await s.openForm({
      title: 'Save pull request search',
      submitLabel: 'Save search',
      size: 'sm',
      description: 'Saves the current search text and GitHub qualifiers, filters, state, sort order, repository and integration selection.',
      fields: [
        { name: 'name', label: 'Name', required: true, placeholder: 'e.g. My review requests', value: '' },
        { name: 'makeDefault', label: 'Use as default PR filters for new tabs', type: 'checkbox', value: false },
      ],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!form) return;
    const name = String(form.name).trim();
    if (!name) return;
    const makeDefault = Boolean(form.makeDefault);
    const current = Array.isArray(s.prefs.prSavedSearches) ? s.prefs.prSavedSearches : [];
    const existing = current.find((x) => x.name.trim().toLowerCase() === name.toLowerCase());
    const entry: PullRequestSavedSearch = {
      id: existing?.id ?? `prsearch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      providerId: providerId || undefined,
      repoFullName: scopeActive ? scopedRepo : (repoFilter !== 'all' ? repoFilter : undefined),
      state: stateFilter,
      search: search.trim() || undefined,
      sort,
      direction,
      filters: cleanPrFilters(debouncedFilters),
      isDefault: makeDefault,
    };
    const clearedDefaults = makeDefault ? current.map((x) => ({ ...x, isDefault: false })) : current;
    const next = existing
      ? clearedDefaults.map((x) => (x.id === existing.id ? entry : x))
      : [...clearedDefaults, entry];
    await s.setPrefs({ prSavedSearches: next });
    setActiveSavedId(entry.id);
    s.toast('success', 'Search saved', name);
  };

  const deleteActiveSearch = async (): Promise<void> => {
    const target = savedSearches.find((x) => x.id === activeSavedId);
    if (!target) return;
    const ok = await s.confirmDialog({
      title: `Delete saved search “${target.name}”?`,
      message: 'This removes the saved search and its default-filter configuration from this profile.',
      confirmLabel: 'Delete search',
      danger: true,
      onConfirm: async () => {},
    }).catch(() => false);
    if (!ok) return;
    await s.setPrefs({ prSavedSearches: savedSearches.filter((x) => x.id !== target.id) });
    setActiveSavedId('');
    s.toast('success', 'Saved search removed', target.name);
  };

  const toggleDefaultSearch = async (): Promise<void> => {
    const target = savedSearches.find((x) => x.id === activeSavedId);
    if (!target) return;
    const nextDefault = !target.isDefault;
    await s.setPrefs({
      prSavedSearches: savedSearches.map((x) => ({ ...x, isDefault: x.id === target.id ? nextDefault : false })),
    });
    s.toast('success', nextDefault ? 'Default PR filters set' : 'Default PR filters cleared', target.name);
  };

  const detailAction = async (label: string, fn: () => Promise<void>, success?: string): Promise<void> => {
    if (busy) return;
    setBusy(label);
    try {
      await fn();
      if (success) s.toast('success', success);
      await loadDetail(selected, true);
      await loadPrs(repoFilter, true);
    } catch (err) {
      s.toast('error', 'Pull request action failed', errMsg(err));
    } finally { setBusy(''); }
  };

  const editPullRequest = async (): Promise<void> => {
    if (!selected || !selectedProviderId || !detail) return;
    const v = await s.openForm({
      title: `Edit pull request #${detail.number}`,
      submitLabel: 'Save pull request',
      size: 'md',
      description: 'Edit the title or description, or retarget the base branch after creation. Saving the base branch retargets/transfers the pull request comparison to that branch.',
      fields: [
        { name: 'title', label: 'Title', required: true, value: detail.title },
        { name: 'description', label: 'Description', type: 'textarea', rows: 7, value: detail.description },
        { name: 'baseBranch', label: 'Base branch (retarget / transfer)', required: true, value: detail.targetBranch },
      ],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!v) return;
    await detailAction('edit', async () => {
      await window.atlas.providers.invoke('updatePullRequest', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number,
        title: String(v.title).trim(), description: String(v.description), baseBranch: String(v.baseBranch).trim(),
      });
    }, 'Pull request updated');
  };

  const changeState = async (state: 'open' | 'closed' | 'draft' | 'ready'): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    await detailAction(`state-${state}`, async () => {
      await window.atlas.providers.invoke('setPullRequestState', { id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, state });
    }, state === 'closed' ? (detailProvider?.kind === 'bitbucket' ? 'Pull request declined' : 'Pull request closed') : state === 'open' ? 'Pull request reopened' : state === 'draft' ? 'Converted to draft' : 'Marked ready for review');
  };

  const deletePr = async (): Promise<void> => {
    if (!selected || !selectedProviderId || !detail) return;
    const ok = await s.confirmDialog({
      title: `Delete pull request #${detail.number}?`, danger: true, confirmLabel: 'Delete pull request',
      message: 'Deletes this pull request at the provider. This cannot be undone.',
      details: [`${detail.repoFullName}#${detail.number} — ${detail.title}`],
      onConfirm: async () => {},
    }).catch(() => false);
    if (!ok) return;
    await detailAction('delete-pr', async () => {
      await window.atlas.providers.invoke('deletePullRequest', { id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number });
      selectPullRequest(null); setDetail(null);
      await loadPrs(repoFilter, true);
    }, 'Pull request deleted');
  };

  const addPrTask = async (): Promise<void> => {
    if (!selected || !selectedProviderId || !newTask.trim()) return;
    setTaskBusy('add');
    try {
      await window.atlas.providers.invoke('createPullRequestTask', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, content: newTask.trim(),
      });
      setNewTask('');
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Could not create task', errMsg(err)); } finally { setTaskBusy(''); }
  };

  const togglePrTask = async (task: PullRequestTask): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    setTaskBusy(`task-${task.id}`);
    try {
      await window.atlas.providers.invoke('updatePullRequestTask', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, taskId: task.id, resolved: !task.resolved,
      });
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Could not update task', errMsg(err)); } finally { setTaskBusy(''); }
  };

  const deletePrTask = async (task: PullRequestTask): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    setTaskBusy(`delete-${task.id}`);
    try {
      await window.atlas.providers.invoke('deletePullRequestTask', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, taskId: task.id,
      });
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Could not delete task', errMsg(err)); } finally { setTaskBusy(''); }
  };

  const assignPrTask = async (task: PullRequestTask): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    const form = await s.openForm({
      title: `Assign task`, submitLabel: 'Assign', size: 'sm',
      description: 'Set the Bitbucket username you want assigned to this pull request task. Leave blank to unassign.',
      fields: [{ name: 'assignee', label: 'Assignee', value: task.assignee?.login ?? task.assignee?.name ?? '' }],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!form) return;
    setTaskBusy(`assign-${task.id}`);
    try {
      await window.atlas.providers.invoke('updatePullRequestTask', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, taskId: task.id, assignee: String(form.assignee ?? '').trim(),
      });
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Could not assign task', errMsg(err)); } finally { setTaskBusy(''); }
  };

  const saveConvComment = async (comment: PullRequestComment): Promise<void> => {
    if (!selected || !selectedProviderId || !convEditBody.trim()) return;
    setConvBusy(`edit-${comment.id}`);
    try {
      await window.atlas.providers.invoke('updateReviewComment', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number,
        commentId: comment.id, body: convEditBody.trim(), kind: 'issue-comment',
      });
      setConvEditId(null); setConvEditBody('');
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Could not update comment', errMsg(err)); } finally { setConvBusy(''); }
  };

  const deleteConvComment = async (comment: PullRequestComment): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    const ok = await s.confirmDialog({
      title: 'Delete comment?', message: 'This permanently deletes the conversation comment.', confirmLabel: 'Delete comment', danger: true, onConfirm: async () => {},
    }).catch(() => false);
    if (!ok) return;
    setConvBusy(`delete-${comment.id}`);
    try {
      await window.atlas.providers.invoke('deleteReviewComment', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, commentId: comment.id, kind: 'issue-comment',
      });
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Could not delete comment', errMsg(err)); } finally { setConvBusy(''); }
  };

  const replyConvComment = async (comment: PullRequestComment): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    const form = await s.openForm({
      title: `Reply to ${comment.author}`, submitLabel: 'Reply', size: 'md',
      description: 'Post a threaded reply to this conversation comment.', fields: [{ name: 'body', label: 'Reply', type: 'textarea', rows: 4, required: true, value: '' }],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!form) return;
    const body = String(form.body ?? '').trim();
    if (!body) return;
    setConvBusy(`reply-${comment.id}`);
    try {
      await window.atlas.providers.invoke('commentPullRequest', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, body, inReplyToId: comment.id,
      });
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Reply failed', errMsg(err)); } finally { setConvBusy(''); }
  };

  const toggleCommitFiles = async (sha: string): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    if (openCommitSha === sha) { setOpenCommitSha(''); return; }
    setOpenCommitSha(sha);
    if (commitDetails[sha] && !commitDetails[sha].error) return;
    setCommitDetails((prev) => ({ ...prev, [sha]: { ...(prev[sha] ?? {}), loading: true, error: undefined } }));
    try {
      const res = await window.atlas.providers.invoke('getPullRequestCommit', {
        id: selectedProviderId, repoFullName: selected.repoFullName, sha,
      });
      setCommitDetails((prev) => ({ ...prev, [sha]: { loading: false, files: res.files ?? [] } }));
    } catch (err) {
      setCommitDetails((prev) => ({ ...prev, [sha]: { loading: false, error: errMsg(err) } }));
    }
  };

  const updateBranch = async (method: 'merge' | 'rebase'): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    await detailAction(`update-${method}`, async () => {
      const res = await window.atlas.providers.invoke('updatePullRequestBranch', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number,
        method, expectedHeadSha: detail?.headSha || undefined,
      });
      s.toast('success', 'Branch update requested', res.message);
    });
  };

  const toggleAutoMerge = async (): Promise<void> => {
    if (!selected || !selectedProviderId || !detail) return;
    await detailAction('auto-merge', async () => {
      const res = await window.atlas.providers.invoke('setPullRequestAutoMerge', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number,
        enabled: !detail.autoMerge, method: effectiveMergeMethod,
      });
      s.toast('success', 'Auto-merge updated', res.message);
    });
  };

  const toggleMergeQueue = async (): Promise<void> => {
    if (!selected || !selectedProviderId || !detail) return;
    await detailAction('merge-queue', async () => {
      const res = await window.atlas.providers.invoke('setPullRequestMergeQueue', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number,
        enabled: !(detail.inMergeQueue || detail.mergeQueue),
      });
      s.toast('success', 'Merge queue updated', res.message);
    });
  };

  const resolveLocally = async (): Promise<void> => {
    if (!detail || !localRepoForDetail || busy) return;
    setBusy('local-resolve');
    try {
      const switched = await checkoutBranchInRepoAction(localRepoForDetail.path, detail.sourceBranch);
      if (!switched) return;
      let snap: RepoSnapshot;
      try {
        snap = await window.atlas.git.invoke(localRepoForDetail.path, 'merge', { branch: detail.targetBranch });
      } catch (err) {
        s.toast('warning', 'Merge needs conflict resolution', `${errMsg(err)}\nOpen the repository tab to resolve conflicts in the conflict editor, commit, then push ${detail.sourceBranch}.`);
        await s.openRepo(localRepoForDetail.path).catch(() => null);
        return;
      }
      if (snap.operation && snap.operation.kind) {
        s.toast('warning', 'Merge paused with conflicts', `${snap.operation.conflicts.length} conflicted file(s). Resolve them in the repository, then commit and push ${detail.sourceBranch}.`);
        await s.openRepo(localRepoForDetail.path).catch(() => null);
        return;
      }
      const remote = snap.remotes?.[0]?.name || s.repoStates[localRepoForDetail.path]?.remotes?.[0]?.name || 'origin';
      await window.atlas.git.invoke(localRepoForDetail.path, 'push', { remote, branch: detail.sourceBranch });
      s.toast('success', 'Base branch merged and pushed', detail.sourceBranch);
      await loadDetail(selected, true);
      await loadPrs(repoFilter, true);
    } catch (err) {
      s.toast('error', 'Local conflict resolution failed', errMsg(err));
    } finally { setBusy(''); }
  };

  const startPendingReview = async (): Promise<void> => {
    if (!selected || !selectedProviderId || !detail) return;
    setBusy('pending-start');
    try {
      const review = await window.atlas.providers.invoke('createPendingReview', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number,
        body: reviewBody.trim() || undefined, commitId: detail.headSha,
      });
      setPendingReviewId(String(review.id));
      s.toast('success', 'Pending review started', `Review #${review.id} — add inline comments, then submit or delete it.`);
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Could not start pending review', errMsg(err)); } finally { setBusy(''); }
  };

  const submitPendingReview = async (): Promise<void> => {
    if (!selected || !selectedProviderId || !pendingReviewId) return;
    setBusy('pending-submit');
    try {
      await window.atlas.providers.invoke('submitReview', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number,
        reviewId: pendingReviewId, event: reviewEvent, body: reviewBody.trim() || undefined,
      });
      setPendingReviewId(null);
      setReviewBody('');
      s.toast('success', 'Pending review submitted');
      await loadDetail(selected, true);
      await loadPrs(repoFilter, true);
    } catch (err) { s.toast('error', 'Could not submit pending review', errMsg(err)); } finally { setBusy(''); }
  };

  const deletePendingReview = async (): Promise<void> => {
    if (!selected || !selectedProviderId || !pendingReviewId) return;
    setBusy('pending-delete');
    try {
      await window.atlas.providers.invoke('deleteReview', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, reviewId: pendingReviewId,
      });
      setPendingReviewId(null);
      s.toast('success', 'Pending review deleted');
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Could not delete pending review', errMsg(err)); } finally { setBusy(''); }
  };

  const dismissReview = async (review: PullRequestReview): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    const form = await s.openForm({
      title: `Dismiss review by ${review.author}`,
      submitLabel: 'Dismiss review',
      size: 'sm',
      description: 'Provide a message explaining why this review is being dismissed.',
      fields: [{ name: 'message', label: 'Dismissal message', required: true, value: '' }],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!form) return;
    await detailAction('dismiss-review', async () => {
      await window.atlas.providers.invoke('dismissReview', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number,
        reviewId: review.id, nodeId: review.nodeId, message: String(form.message).trim(),
      });
    }, 'Review dismissed');
  };

  const rerequestReview = async (reviewer: string): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    await detailAction(`rerequest-${reviewer}`, async () => {
      await window.atlas.providers.invoke('requestPullRequestReviewers', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, reviewers: [reviewer],
      });
    }, `Review re-requested from ${reviewer}`);
  };

  const submitInlineComment = async (): Promise<void> => {
    if (!selected || !selectedProviderId || !detail || !inlineTarget || !inlineBody.trim()) return;
    setInlineBusy('submit');
    try {
      const startLine = inlineStartLine.trim() ? Number(inlineStartLine.trim()) : undefined;
      const reviewIdNum = pendingReviewId && /^\d+$/.test(pendingReviewId) ? Number(pendingReviewId) : undefined;
      await window.atlas.providers.invoke('createReviewComment', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number,
        body: inlineBody.trim(), path: inlineTarget.path, line: inlineTarget.line, side: inlineTarget.side,
        startLine: Number.isFinite(startLine) && startLine && startLine > 0 ? startLine : undefined,
        startSide: inlineTarget.side, commitId: detail.headSha, fileLevel: inlineTarget.fileLevel,
        reviewId: reviewIdNum,
      });
      setInlineBody('');
      setInlineStartLine('');
      setInlineTarget(null);
      s.toast('success', 'Review comment posted');
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Could not post review comment', errMsg(err)); } finally { setInlineBusy(''); }
  };

  const submitThreadReply = async (thread: PullRequestReviewThread, rootCommentId?: string): Promise<void> => {
    if (!selected || !selectedProviderId || !detail) return;
    const body = (threadReplyDrafts[thread.id] ?? '').trim();
    if (!body) return;
    setThreadBusy(`reply-${thread.id}`);
    try {
      const replyTo = rootCommentId ?? thread.comments[0]?.id;
      const reviewIdNum = pendingReviewId && /^\d+$/.test(pendingReviewId) ? Number(pendingReviewId) : undefined;
      await window.atlas.providers.invoke('createReviewComment', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number,
        body, path: thread.path, inReplyToId: replyTo, reviewId: reviewIdNum,
      });
      setThreadReplyDrafts((prev) => ({ ...prev, [thread.id]: '' }));
      s.toast('success', 'Reply posted');
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Reply failed', errMsg(err)); } finally { setThreadBusy(''); }
  };

  const toggleThreadResolved = async (thread: PullRequestReviewThread): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    setThreadBusy(`resolve-${thread.id}`);
    try {
      await window.atlas.providers.invoke('resolveReviewThread', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number,
        threadId: thread.id, resolved: !thread.isResolved,
      });
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Could not update thread', errMsg(err)); } finally { setThreadBusy(''); }
  };

  const saveEditedComment = async (comment: PullRequestReviewComment): Promise<void> => {
    if (!selected || !selectedProviderId || !editCommentBody.trim()) return;
    setThreadBusy(`edit-${comment.id}`);
    try {
      await window.atlas.providers.invoke('updateReviewComment', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, commentId: comment.id, body: editCommentBody.trim(),
      });
      setEditingCommentId(null);
      setEditCommentBody('');
      s.toast('success', 'Comment updated');
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Update failed', errMsg(err)); } finally { setThreadBusy(''); }
  };

  const deleteReviewComment = async (comment: PullRequestReviewComment): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    const ok = await s.confirmDialog({
      title: 'Delete review comment?',
      message: 'This permanently deletes the inline review comment from the pull request.',
      confirmLabel: 'Delete comment',
      danger: true,
      onConfirm: async () => {},
    }).catch(() => false);
    if (!ok) return;
    setThreadBusy(`delete-${comment.id}`);
    try {
      await window.atlas.providers.invoke('deleteReviewComment', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, commentId: comment.id,
      });
      s.toast('success', 'Review comment deleted');
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Delete failed', errMsg(err)); } finally { setThreadBusy(''); }
  };

  const applySuggestion = async (comment: PullRequestReviewComment): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    setThreadBusy(`apply-${comment.id}`);
    try {
      const res = await window.atlas.providers.invoke('applySuggestion', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, commentId: comment.id,
      });
      s.toast('success', 'Suggestion applied', res.commitSha ? `Commit ${shortSha(res.commitSha)}` : res.message);
      await loadDetail(selected, true);
      await loadPrs(repoFilter, true);
    } catch (err) { s.toast('error', 'Could not apply suggestion', errMsg(err)); } finally { setThreadBusy(''); }
  };

  const addReaction = async (args: { kind: 'issue-comment' | 'review-comment' | 'review' | 'pr'; content: string; commentId?: string | number; subjectId?: string }): Promise<void> => {
    if (!selected || !selectedProviderId) return;
    try {
      await window.atlas.providers.invoke('addReaction', {
        id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number,
        content: args.content, kind: args.kind, commentId: args.commentId, subjectId: args.subjectId,
      });
      s.toast('success', 'Reaction added');
      await loadDetail(selected, true);
    } catch (err) { s.toast('error', 'Reaction failed', errMsg(err)); }
  };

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
    if (localRepoForDetail && detail.sourceBranch && detail.targetBranch) {
      try {
        const preview = await window.atlas.git.invoke(localRepoForDetail.path, 'previewMerge', { base: detail.targetBranch, head: detail.sourceBranch });
        const conflicts: string[] = Array.isArray((preview as { conflicts?: unknown })?.conflicts) ? ((preview as { conflicts: unknown[] }).conflicts).map(String) : [];
        if ((preview as { clean?: boolean })?.clean === false && conflicts.length > 0) {
          s.toast('warning', 'Merge conflicts detected before merge', `Conflicts in ${conflicts.slice(0, 6).join(', ')}${conflicts.length > 6 ? ` (+${conflicts.length - 6} more)` : ''}. Resolve them locally or use Resolve conflicts locally before merging.`);
          return;
        }
      } catch { /* local preview unavailable; continue with provider merge which returns its own conflict errors */ }
    }
    const methodLabel = mergeMethodOptions.find((o) => o.value === effectiveMergeMethod)?.label ?? effectiveMergeMethod;
    const ok = await s.confirmDialog({
      title: `Merge pull request #${detail.number}?`, confirmLabel: `Merge (${methodLabel})`,
      message: `Merges “${detail.title}” from ${detail.sourceBranch} into ${detail.targetBranch} on ${detail.repoFullName}.`,
      details: [
        `Merge method: ${methodLabel} (${effectiveMergeMethod})`,
        deleteSourceBranch ? 'Delete the source branch after merging: yes.' : 'Keep the source branch after merging (unless repository settings auto-delete it).',
        `Available for ${detailProvider?.label ?? 'this provider'}: ${mergeMethodOptions.map((o) => o.label).join(', ')}.`,
        'This updates the shared remote repository and cannot be undone locally.',
      ],
      onConfirm: async () => {
        const res = await window.atlas.providers.invoke('mergePullRequest', { id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, method: effectiveMergeMethod, deleteBranch: deleteSourceBranch });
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

  const exportOfflinePrs = async (): Promise<void> => {
    const payload = JSON.stringify({ kind: 'atlasgit.pr.export', version: 1, exportedAt: new Date().toISOString(), items: prs }, null, 2);
    await window.atlas.app.clipboardWrite(payload);
    s.toast('success', 'PR export copied', `${prs.length} pull request(s) copied as JSON for offline review/reporting.`);
  };

  const importOfflinePrs = async (): Promise<void> => {
    const form = await s.openForm({
      title: 'Import PR export for offline review', submitLabel: 'Import', size: 'md',
      description: 'Paste a JSON export produced by Export (or an array of pull request objects). Imported items are shown read-only for offline review and reporting.',
      fields: [{ name: 'payload', label: 'PR export JSON', type: 'textarea', rows: 8, required: true, value: '' }],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!form) return;
    try {
      const parsed = JSON.parse(String(form.payload));
      const rawItems: unknown[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
      const items = rawItems.filter((x): x is PullRequest => Boolean(x && typeof x === 'object' && typeof (x as PullRequest).title === 'string')).map((x) => ({
        ...x,
        providerId: x.providerId || 'offline-export', providerKind: x.providerKind || 'github',
      }));
      if (!items.length) throw new Error('No pull request objects were found in the pasted export.');
      setOfflinePrs(items);
      setOfflinePr(items[0]);
      selectPullRequest(null);
      s.toast('success', 'PR export imported', `${items.length} pull request(s) available for offline review.`);
    } catch (err) { s.toast('error', 'Import failed', errMsg(err)); }
  };

  const prCommandRef = useRef<Record<string, () => void>>({});
  prCommandRef.current = {
    refresh: () => { void loadPrs(repoFilter); if (selected) void loadDetail(selected, true); },
    newPr: () => openNewPr(),
    focusSearch: () => searchInputRef.current?.focus(),
    toggleFilters: () => setFiltersOpen((v) => !v),
    clearFilters: () => clearFilters(),
    refreshSelected: () => { if (selected) void loadDetail(selected); },
    approveSelected: () => { if (selected && detail && busy === '') void runReview('approve'); },
    requestChangesSelected: () => { if (selected && detail && busy === '') void runReview('request-changes'); },
    mergeSelected: () => { if (selected && detail && detail.state === 'open' && busy === '') void runMerge(); },
    exportPrs: () => void exportOfflinePrs(),
    importPrs: () => void importOfflinePrs(),
  };
  useEffect(() => {
    const onCommand = (e: Event): void => {
      const cmd = (e as CustomEvent<{ command?: string }>).detail?.command;
      if (cmd) prCommandRef.current[cmd]?.();
    };
    window.addEventListener('atlas:pr-command', onCommand);
    return () => window.removeEventListener('atlas:pr-command', onCommand);
  }, []);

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
  const activeSaved = savedSearches.find((x) => x.id === activeSavedId);
  const emptyHint = scopeActive
    ? `Nothing matches these filters in ${scopedRepo}. Open pull requests exclude merged pull requests; try another state filter, clear filters or view all repositories.`
    : repoFilter !== 'all'
      ? `Nothing matches these filters in ${repoFilter}. Open pull requests exclude merged pull requests. Try another state filter or clear filters.`
      : providerId === ALL_PROVIDERS
        ? 'Open pull requests across all selected integrations appear here; merged pull requests are excluded from the Open filter. Use Refresh or check each integration in Preferences ▸ Integrations.'
        : 'Try selecting a specific repository or changing the state filter. GitHub and GitLab search across all accessible repositories; other providers may require a repository. Search supports GitHub qualifiers such as is:draft, review:required, label:, project: and status:.';

  const renderInlineCommentForm = (path: string) => {
    if (!inlineTarget || inlineTarget.path !== path || !detail || !selectedProviderId) return null;
    return (
      <div className="pr-inline-comment-form">
        <div className="row wrap u-gap-6 u-mb-4">
          <span className="u-fs-12"><b>New review comment</b> on <code>{path}</code></span>
          {inlineTarget.fileLevel ? <span className="badge">file-level</span> : (
            <span className="badge blue">{inlineTarget.side === 'LEFT' ? 'old' : 'new'} line {inlineTarget.line}</span>
          )}
          {pendingReviewId && <span className="badge amber">pending review #{pendingReviewId}</span>}
          {!inlineTarget.fileLevel && (
            <label className="row u-gap-3 u-fs-11">
              Start line (multi-line)
              <input className="input sm" style={{ width: 70 }} value={inlineStartLine} onChange={(e) => setInlineStartLine(e.target.value.replace(/[^0-9]/g, ''))} placeholder="optional" />
            </label>
          )}
          <span className="grow" />
          <button type="button" className="icon-btn xs" title="Close inline comment" onClick={() => { setInlineTarget(null); setInlineBody(''); setInlineStartLine(''); }}><X size={12} /></button>
        </div>
        <MarkdownComposer
          value={inlineBody} onChange={setInlineBody} rows={3}
          providerId={selectedProviderId} repoFullName={detail.repoFullName} mentions={mentionNames}
          placeholder="Leave an inline review comment… Use a ```suggestion block to propose a change."
        />
        <div className="row u-mt-4">
          <span className="field-hint grow">{pendingReviewId ? 'Comment will be attached to the pending review.' : 'Posts as a review comment on the pull request.'}</span>
          <button type="button" className="btn primary sm" disabled={!inlineBody.trim() || inlineBusy !== ''} onClick={() => void submitInlineComment()}>
            {inlineBusy ? <Spinner size={12} /> : <Send size={12} />} Post comment
          </button>
        </div>
      </div>
    );
  };

  const renderThread = (thread: PullRequestReviewThread) => (
    <div key={thread.id} className={`pr-thread ${thread.isResolved ? 'resolved' : ''}`}>
      <div className="pr-thread-head">
        <span className={`badge ${thread.isResolved ? 'green' : 'amber'}`}>{thread.isResolved ? 'Resolved' : 'Unresolved'}</span>
        {thread.isOutdated && <span className="badge amber">Outdated</span>}
        <span className="dim u-fs-11 mono">{thread.path}{thread.line ? `:${thread.line}` : thread.originalLine ? `:${thread.originalLine}` : ''}</span>
        <span className="grow" />
        <button type="button" className="mini-btn" disabled={threadBusy !== ''} onClick={() => void toggleThreadResolved(thread)}>
          {thread.isResolved ? 'Unresolve' : 'Resolve'}
        </button>
      </div>
      {thread.comments.map((c) => (
        <div key={c.id} className="comment pr-thread-comment">
          <Avatar name={c.author} size="sm" />
          <div className="cm-main">
            <div className="cm-head">
              <b>{c.author}</b>
              <span>{relativeTime(c.createdAt)}</span>
              {c.line && <span className="mono u-fs-11 dim">line {c.line}</span>}
              {c.inReplyToId && <span className="badge">reply</span>}
            </div>
            {editingCommentId === String(c.id) ? (
              <div className="stack sm u-mt-4">
                <MarkdownComposer
                  value={editCommentBody} onChange={setEditCommentBody} rows={3}
                  providerId={selectedProviderId} repoFullName={detail?.repoFullName} mentions={mentionNames}
                  placeholder="Edit review comment (Markdown supported)"
                />
                <div className="row u-gap-4">
                  <button type="button" className="btn primary sm" disabled={threadBusy !== '' || !editCommentBody.trim()} onClick={() => void saveEditedComment(c)}>Save</button>
                  <button type="button" className="btn sm" onClick={() => { setEditingCommentId(null); setEditCommentBody(''); }}>Cancel</button>
                </div>
              </div>
            ) : (
              <>
                <div className="cm-body"><MarkdownView text={c.body} /></div>
                {c.suggestion && (
                  <div className="pr-suggestion">
                    <div className="row u-gap-6">
                      <b className="u-fs-12">Suggested change</b>
                      <span className="field-hint grow">lines {c.suggestion.startLine}-{c.suggestion.endLine}</span>
                      {c.suggestion.applicable && (
                        <button type="button" className="mini-btn accent" disabled={threadBusy !== ''} onClick={() => void applySuggestion(c)}>
                          Apply suggestion
                        </button>
                      )}
                    </div>
                    <pre className="pr-suggestion-code">{c.suggestion.replacement}</pre>
                  </div>
                )}
                <div className="row wrap u-gap-4 u-mt-4">
                  {REACTION_OPTIONS.slice(0, 4).map((opt) => (
                    <button key={opt.content} type="button" className="mini-btn" title={`React ${opt.content}`} onClick={() => void addReaction({ kind: 'review-comment', commentId: c.id, content: opt.content })}>
                      {opt.emoji}
                    </button>
                  ))}
                  {(c.reactions ?? []).filter((r) => r.count > 0).map((r) => (
                    <span key={r.content} className="badge">{reactionEmoji(r.content)} {r.count}</span>
                  ))}
                  <span className="grow" />
                  <button type="button" className="link-btn u-fs-11" onClick={() => { setEditingCommentId(String(c.id)); setEditCommentBody(c.body); }}>Edit</button>
                  <button type="button" className="link-btn u-fs-11 danger-text" onClick={() => void deleteReviewComment(c)}>Delete</button>
                </div>
              </>
            )}
          </div>
        </div>
      ))}
      <div className="stack sm u-mt-6">
        <MarkdownComposer
          value={threadReplyDrafts[thread.id] ?? ''}
          onChange={(next) => setThreadReplyDrafts((prev) => ({ ...prev, [thread.id]: next }))}
          rows={2} placeholder="Reply to thread (Markdown supported)…"
          providerId={selectedProviderId} repoFullName={detail?.repoFullName} mentions={mentionNames}
        />
        <div className="row">
          <span className="grow" />
          <button type="button" className="btn sm" disabled={!(threadReplyDrafts[thread.id] ?? '').trim() || threadBusy !== ''} onClick={() => void submitThreadReply(thread)}>
            Reply
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="split-page">
      <div className="split-left">
        <div className="subview-top u-wrap-wrap u-gap-6">
          <GitPullRequest size={17} color="var(--accent)" />
          <b className="u-fs-13-5 u-mr-4">{scopeActive ? `Pull requests · ${scopedRepoLabel}` : 'All Pull Requests'}</b>
          <span className="grow" />
          <button className="mini-btn" title="Open Repositories & Groups" onClick={() => s.newTab('repo-management')}><FolderGit2 size={12} /> Repositories</button>
          {scoped && <button className="mini-btn" title="Show open pull requests across all repositories" onClick={openAllPrs}><Globe size={12} /> All repositories</button>}
          <button className="mini-btn" title="Copy loaded PRs as JSON for offline review/reporting" onClick={() => void exportOfflinePrs()}><Copy size={12} /> Export</button>
          <button className="mini-btn" title="Import a PR JSON export for offline review" onClick={() => void importOfflinePrs()}><Upload size={12} /> Import</button>
          <button className="mini-btn accent" onClick={openNewPr}><Plus size={12} /> New PR</button>
          <button className="icon-btn sm" title="Refresh pull requests" disabled={loading} onClick={() => { void loadPrs(repoFilter); if (selected) void loadDetail(selected, true); }}><RefreshCw size={14} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="u-p-8-10 u-bb-1-solid-border u-d-flex u-fd-column u-gap-7">
          <div className="row u-wrap-wrap">
            <select className="select sm u-flex-1" value={providerId} onChange={(e) => { setProviderId(e.target.value); selectPullRequest(null); setDetail(null); }}>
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
          <div className="row u-wrap-wrap u-gap-6">
            <select className="select sm u-flex-1" value={activeSavedId} onChange={(e) => {
              const id = e.target.value;
              if (!id) { setActiveSavedId(''); return; }
              const saved = savedSearches.find((x) => x.id === id);
              if (saved) applySavedSearch(saved);
            }} title="Apply a saved pull request search">
              <option value="">Saved searches…</option>
              {savedSearches.map((item) => <option key={item.id} value={item.id}>{item.isDefault ? '★ ' : ''}{item.name}</option>)}
            </select>
            <button className="mini-btn" onClick={() => void saveCurrentSearch()} title="Save the current search, filters and sort order"><Plus size={12} /> Save search</button>
            {activeSaved && (
              <button className={`mini-btn ${activeSaved.isDefault ? 'accent' : ''}`} onClick={() => void toggleDefaultSearch()} title="Use as default PR filters for new tabs">
                {activeSaved.isDefault ? 'Default ✓' : 'Set default'}
              </button>
            )}
            {activeSaved && <button className="icon-btn sm" title="Delete saved search" onClick={() => void deleteActiveSearch()}><X size={13} /></button>}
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
              <input ref={searchInputRef} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search PRs… (GitHub qualifiers: is:draft, review:required, label:bug, project:…)" onKeyDown={(e) => { if (e.key === 'Enter') setQuery(search.trim()); }} className="u-w-100pct" />
              {search && <button title="Clear search" className="icon-btn xs" onClick={() => { setSearch(''); setQuery(''); }}><X size={12} /></button>}
            </div>
            <div className="segmented">
              {([['open', 'Open'], ['closed', 'Closed / merged'], ['all', 'All']] as const).map(([st, label]) => (
                <button key={st} className={stateFilter === st ? 'active' : ''} onClick={() => setStateFilter(st)} title={st === 'open' ? 'Open pull requests that are not merged' : st === 'closed' ? 'Closed and merged pull requests' : 'All pull request states'}>{label}</button>
              ))}
            </div>
          </div>
          <div className="row u-wrap-wrap u-gap-6">
            <select className="select sm" value={sort} onChange={(e) => {
              const next = e.target.value as PullRequestSort;
              setSort(next);
              if ((next === 'long-running' || next === 'title') && direction === 'desc') setDirection('asc');
            }} title="Sort pull requests">
              {PR_SORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            <button className="icon-btn sm" title={`Sort ${direction === 'asc' ? 'ascending' : 'descending'}`} onClick={() => setDirection((d) => (d === 'asc' ? 'desc' : 'asc'))}>
              {direction === 'asc' ? '↑' : '↓'}
            </button>
            {!scopeActive && providers.find((p) => p.id === providerId)?.kind === 'bitbucket-datacenter' && (
              <select className="select sm" value={inboxRole} onChange={(e) => setInboxRole(e.target.value)} title="Bitbucket Data Center inbox role">
                <option value="">Inbox: Reviewer</option>
                <option value="REVIEWER">Reviewer</option>
                <option value="AUTHOR">Author</option>
                <option value="PARTICIPANT">Participant</option>
                <option value="WATCHER">Watcher</option>
              </select>
            )}
            <button className={`mini-btn ${filtersOpen ? 'accent' : ''}`} onClick={() => setFiltersOpen((v) => !v)} title="Toggle advanced PR filters">
              <Filter size={12} /> Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
            </button>
            {activeFilterCount > 0 && <button className="mini-btn" onClick={clearFilters} title="Clear search, filters and sort"><X size={12} /> Clear</button>}
            <span className="field-hint grow">Page {Object.values(pagesRef.current).reduce((m, p) => Math.max(m, p), 0) || 1}</span>
          </div>
          {filtersOpen && (
            <div className="pr-filter-grid">
              <input className="input sm" value={filters.author ?? ''} onChange={(e) => patchFilter({ author: e.target.value })} placeholder="Author" title="Filter by author (GitHub: author:)" />
              <input className="input sm" value={filters.assignee ?? ''} onChange={(e) => patchFilter({ assignee: e.target.value })} placeholder="Assignee" title="Filter by assignee (GitHub: assignee:)" />
              <input className="input sm" value={filters.reviewer ?? ''} onChange={(e) => patchFilter({ reviewer: e.target.value })} placeholder="Reviewer" title="Filter by reviewer (GitHub: reviewed-by:)" />
              <input className="input sm" value={filters.label ?? ''} onChange={(e) => patchFilter({ label: e.target.value })} placeholder="Label" title="Filter by label (comma-separated for multiple labels)" />
              <input className="input sm" value={filters.milestone ?? ''} onChange={(e) => patchFilter({ milestone: e.target.value })} placeholder="Milestone" title="Filter by milestone" />
              <input className="input sm" value={filters.baseBranch ?? ''} onChange={(e) => patchFilter({ baseBranch: e.target.value })} placeholder="Base branch" title="Filter by target/base branch" />
              <input className="input sm" value={filters.headBranch ?? ''} onChange={(e) => patchFilter({ headBranch: e.target.value })} placeholder="Head branch" title="Filter by source/head branch" />
              <select className="select sm" value={filters.draft === true ? 'draft' : filters.draft === false ? 'ready' : ''} onChange={(e) => patchFilter({ draft: e.target.value === 'draft' ? true : e.target.value === 'ready' ? false : undefined })} title="Draft state">
                <option value="">Any draft state</option>
                <option value="draft">Drafts only</option>
                <option value="ready">Ready for review only</option>
              </select>
              <select className="select sm" value={filters.reviewStatus ?? ''} onChange={(e) => patchFilter({ reviewStatus: e.target.value || undefined })} title="Review status filter">
                <option value="">Any review status</option>
                <option value="required">Review required</option>
                <option value="approved">Approved</option>
                <option value="changes_requested">Changes requested</option>
                <option value="none">No reviews</option>
              </select>
              <input className="input sm" value={filters.status ?? ''} onChange={(e) => patchFilter({ status: e.target.value })} placeholder="Checks status (e.g. success)" title="Filter by commit status checks (GitHub: status:)" />
              <div className="row u-gap-6">
                <label className="checkbox u-flex-1" title="Only pull requests with a review requested">
                  <input type="checkbox" checked={Boolean(filters.reviewRequested)} onChange={(e) => patchFilter({ reviewRequested: e.target.checked ? true : undefined })} />
                  <span>Review requested</span>
                </label>
                <input className="input sm u-flex-1" value={typeof filters.reviewRequested === 'string' ? filters.reviewRequested : ''} onChange={(e) => patchFilter({ reviewRequested: e.target.value.trim() ? e.target.value : undefined })} placeholder="@me or reviewer" title="Review requested from a specific reviewer or @me" />
              </div>
            </div>
          )}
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
          {offlinePrs.map((pr, index) => (
            <button key={`offline-${pr.id}-${index}`} className={`pr-row ${offlinePr?.id === pr.id ? 'active' : ''}`} onClick={() => { selectPullRequest(null); setDetail(null); setOfflinePr(pr); }}>
              <GitPullRequest size={16} className="pr-icon closed" />
              <span className="pr-main">
                <span className="pr-title">{pr.title}</span>
                <span className="pr-sub">
                  <span className="badge amber">offline</span>
                  {pr.number ? <span>#{pr.number}</span> : null}<StatusPill status={pr.state || 'open'} />
                  {pr.repoFullName && <span>{pr.repoFullName}</span>}
                  {pr.author && <span>by {pr.author}</span>}
                </span>
              </span>
            </button>
          ))}
          {prs.map((pr) => {
            const active = Boolean(selected && selected.repoFullName === pr.repoFullName && selected.number === pr.number && (!selected.providerId || selected.providerId === pr.providerId));
            const queue = Boolean(pr.inMergeQueue || pr.mergeQueue);
            return (
              <button key={pr.id} className={`pr-row ${active ? 'active' : ''}`} onClick={() => { setOfflinePr(null); selectPullRequest({ providerId: pr.providerId, repoFullName: pr.repoFullName, number: pr.number }); }}>
                {pr.state === 'merged' ? <GitMerge size={16} className="pr-icon merged" /> : pr.state === 'closed' ? <GitPullRequest size={16} className="pr-icon closed" /> : <GitPullRequest size={16} className="pr-icon" />}
                <span className="pr-main">
                  <span className="pr-title">{pr.title}</span>
                  <span className="pr-sub">
                    <span>#{pr.number}</span><StatusPill status={pr.state} />
                    {pr.draft && <span className="badge amber">Draft</span>}
                    {queue && <span className="badge blue">Merge queue</span>}
                    {pr.autoMerge && <span className="badge green">Auto-merge</span>}
                    {pr.reviewStatus && <span className="badge purple">{pr.reviewStatus.replace(/_/g, ' ').toLowerCase()}</span>}
                    {!scopeActive && <span><Globe size={11} /> {pr.repoFullName}</span>}
                    <span className="mono">{pr.sourceBranch} → {pr.targetBranch}</span>
                    {pr.conflict && <span className="badge amber">conflicts</span>}
                    {pr.milestone && <span>milestone {pr.milestone}</span>}
                    {(pr.labels ?? []).slice(0, 3).map((label) => <span key={label} className="badge purple">{label}</span>)}
                    <span>by {pr.author}</span><span>{relativeTime(pr.updatedAt)}</span>
                  </span>
                </span>
              </button>
            );
          })}
          {hasMore && !loading && (
            <button className="btn sm u-mt-4" disabled={loadingMore} onClick={loadMorePrs}>
              {loadingMore ? <><Spinner size={13} /> Loading more…</> : 'Load more pull requests'}
            </button>
          )}
        </div>
      </div>
      <div className="split-right">
        <div className="detail-pane">
          {!selected && !offlinePr && <EmptyState icon={<GitPullRequest size={26} />} title="Select a pull request">{originate ? `Opened for ${String(originate)}.` : scopeActive ? `Open pull requests in ${scopedRepo} are listed on the left. Choose one to view its description, commits, files, reviews and comments.` : 'Choose a pull request from the list to view its description, commits, files, reviews and comments.'}</EmptyState>}
          {!selected && offlinePr && (
            <>
              <div className="row u-ai-flex-start u-mb-6">
                <div className="grow">
                  <h2 className="u-mb-4">{offlinePr.title} {offlinePr.number ? <span className="dim">#{offlinePr.number}</span> : null}</h2>
                  <div className="detail-meta">
                    <span className="badge amber">offline export snapshot</span>
                    <StatusPill status={offlinePr.draft ? 'draft' : offlinePr.state || 'open'} />
                    {offlinePr.repoFullName && <span>{offlinePr.repoFullName}</span>}
                    {offlinePr.author && <span>by {offlinePr.author}</span>}
                    {offlinePr.sourceBranch && offlinePr.targetBranch && <span className="mono"><GitBranch size={11} /> {offlinePr.sourceBranch} → {offlinePr.targetBranch}</span>}
                  </div>
                </div>
                <button className="mini-btn" onClick={() => setOfflinePr(null)}><X size={12} /> Close offline view</button>
              </div>
              <div className="detail-box">
                <h3>Description (offline snapshot)</h3>
                <MarkdownView text={offlinePr.description} emptyText="No description in this export." />
              </div>
              <div className="detail-box">
                <h3>Offline metadata</h3>
                <div className="detail-meta">
                  {(offlinePr.labels ?? []).map((l) => <span key={l} className="badge purple">{l}</span>)}
                  {(offlinePr.reviewers ?? []).length > 0 && <span>reviewers: {(offlinePr.reviewers ?? []).join(', ')}</span>}
                  {(offlinePr.assignees ?? []).length > 0 && <span>assignees: {(offlinePr.assignees ?? []).join(', ')}</span>}
                  {offlinePr.updatedAt && <span>updated {relativeTime(offlinePr.updatedAt)}</span>}
                </div>
                {offlinePr.url && <button className="btn sm u-mt-8" onClick={() => void window.atlas.app.openExternalUrl(offlinePr.url)}><ExternalLink size={12} /> Open on provider</button>}
              </div>
            </>
          )}
          {selected && (
            <div className="detail-nav-row">
              <button className="mini-btn" title="Back to the pull request list" onClick={backToPullRequestList}><ArrowLeft size={12} /> Pull requests</button>
              <button className="mini-btn" title="Open Repositories & Groups" onClick={() => s.newTab('repo-management')}><FolderGit2 size={12} /> Repositories</button>
            </div>
          )}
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
                    {detail.autoMerge && <span className="badge green">Auto-merge</span>}
                    {(detail.inMergeQueue || detail.mergeQueue) && <span className="badge blue">Merge queue</span>}
                    {detail.reviewDecision && <span className="badge purple">{detail.reviewDecision.replace(/_/g, ' ').toLowerCase()}</span>}
                    {detail.checksStatus && <span className={`badge ${detail.checksStatus === 'success' ? 'green' : detail.checksStatus === 'pending' ? 'amber' : 'red'}`}>checks: {detail.checksStatus}</span>}
                    {detail.headRepoFullName && detail.headRepoFullName.toLowerCase() !== detail.repoFullName.toLowerCase() && <span className="badge">head: {detail.headRepoFullName}</span>}
                    <span>{detail.repoFullName}</span>
                    <span className="mono"><GitBranch size={11} /> {detail.sourceBranch} → {detail.targetBranch}</span>
                  </div>
                </div>
                <button className={`mini-btn ${autoRefresh ? 'active' : ''}`} title={autoRefresh ? 'Live polling is on: refresh details every 15 seconds while visible' : 'Live polling is off: click to refresh details every 15 seconds'} onClick={() => setAutoRefresh((v) => !v)}>
                  {autoRefresh ? <><span className="live-dot" />Live</> : <><Clock size={12} /> Polling off</>}
                </button>
                <button className="icon-btn sm" title={lastRefreshAt ? `Refresh details (last updated ${relativeTime(new Date(lastRefreshAt).toISOString())})` : 'Refresh details'} onClick={() => void loadDetail(selected)}><RefreshCw size={14} /></button>
                <button className="mini-btn" onClick={() => { void window.atlas.app.openExternalUrl(detail.url); }}><ExternalLink size={12} /> Open on {detailProvider?.label ?? 'provider'}</button>
              </div>
              <div className="detail-meta u-fs-11">
                <span>{autoRefresh ? 'Live refresh every 15s' : 'Manual refresh only'}{lastRefreshAt ? ` · last refreshed ${relativeTime(new Date(lastRefreshAt).toISOString())}` : ''} · provider events update open details automatically</span>
              </div>
              <div className="detail-actions u-wrap-wrap">
                <button className="btn sm" disabled={busy !== '' || detail.state === 'merged'} onClick={() => void editPullRequest()}>Edit / retarget</button>
                <button className="btn sm" disabled={busy !== ''} onClick={() => s.openCustomModal('pr-manage', {
                  providerId: selectedProviderId, repoFullName: detail.repoFullName, number: detail.number,
                  reviewers: detail.reviewers ?? [], requestedReviewers: detail.requestedReviewers ?? detail.reviewers ?? [],
                  requestedTeams: detail.requestedTeams ?? [], assignees: detail.assignees ?? [], labels: detail.labels ?? [],
                  milestone: detail.milestone ?? '', projects: detail.projects ?? [],
                })}>Manage metadata</button>
                {detail.state === 'open' && <button className="btn sm" disabled={busy !== ''} onClick={() => void changeState('closed')}>{detailProvider?.kind === 'bitbucket' ? 'Decline' : 'Close'}</button>}
                {detail.state === 'closed' && <button className="btn sm" disabled={busy !== ''} onClick={() => void changeState('open')}>Reopen</button>}
                {detail.state === 'open' && <button className="btn sm" disabled={busy !== ''} onClick={() => void changeState(detail.draft ? 'ready' : 'draft')}>{detail.draft ? 'Mark ready for review' : 'Convert to draft'}</button>}
                {(detailProvider?.kind === 'bitbucket' || detailProvider?.kind === 'bitbucket-datacenter' || detailProvider?.kind === 'gitlab' || detailProvider?.kind === 'gitlab-self-managed') && (
                  <button className="btn sm danger-outline" disabled={busy !== ''} onClick={() => void deletePr()}>Delete</button>
                )}
                {detail.state === 'open' && (
                  <>
                    <button className="btn sm" disabled={busy !== ''} onClick={() => void updateBranch('merge')}>{busy === 'update-merge' ? 'Updating…' : 'Update branch (merge)'}</button>
                    <button className="btn sm" disabled={busy !== ''} onClick={() => void updateBranch('rebase')}>{busy === 'update-rebase' ? 'Rebasing…' : 'Update branch (rebase)'}</button>
                    <button className="btn sm" disabled={busy !== ''} onClick={() => void toggleAutoMerge()}>{detail.autoMerge ? 'Disable auto-merge' : 'Enable auto-merge'}</button>
                    {(detailProvider?.kind === 'github' || detailProvider?.kind === 'github-enterprise') && (
                      <button className="btn sm" disabled={busy !== ''} onClick={() => void toggleMergeQueue()}>{(detail.inMergeQueue || detail.mergeQueue) ? 'Remove from merge queue' : 'Add to merge queue'}</button>
                    )}
                    {localRepoForDetail && <button className="btn sm" disabled={busy !== ''} onClick={() => void resolveLocally()} title={`Checkout ${detail.sourceBranch}, merge ${detail.targetBranch}, then push`}>Resolve conflicts locally</button>}
                  </>
                )}
              </div>
              {detail.mergeabilityReasons && detail.mergeabilityReasons.length > 0 && (
                <div className="notice warn u-mt-8">
                  <AlertTriangle size={14} />
                  <span><b>Mergeability:</b> {detail.mergeabilityReasons.join(' · ')}</span>
                </div>
              )}
              <div className="detail-meta">
                <Avatar name={detail.author} size="sm" /> <b className="u-color-text-2">{detail.author}</b>
                <span>updated {relativeTime(detail.updatedAt)} · opened {formatDate(detail.createdAt, s.prefs.dateTimeFormat)}</span>
                {detail.reviewers && detail.reviewers.length > 0 && <span>· reviewers: {detail.reviewers.join(', ')}</span>}
                {detail.assignees && detail.assignees.length > 0 && <span>· assignees: {detail.assignees.join(', ')}</span>}
                {detail.labels && detail.labels.length > 0 && <>{detail.labels.map((l) => <span key={l} className="badge purple">{l}</span>)}</>}
                {detail.maintainerCanModify !== undefined && <span>· maintainer edits: {detail.maintainerCanModify ? 'allowed' : 'disabled'}</span>}
              </div>
              {((detail.checks && detail.checks.length > 0) || detail.reviewDecision || detail.mergeStateStatus || detail.approvalsCount !== undefined) && (
                <div className="detail-box">
                  <h3><Check size={13} /> Checks & mergeability {detail.checksStatus && <span className={`badge ${detail.checksStatus === 'success' ? 'green' : detail.checksStatus === 'pending' ? 'amber' : 'red'}`}>{detail.checksStatus}</span>}</h3>
                  <div className="detail-meta u-mb-6">
                    {detail.reviewDecision && <span>Review decision: <b>{detail.reviewDecision}</b></span>}
                    {detail.mergeStateStatus && <span>Merge state: <b>{detail.mergeStateStatus}</b></span>}
                    {detail.approvalsCount !== undefined && <span>Approvals: <b>{detail.approvalsCount}</b>{detail.requiredApprovals !== undefined ? ` / ${detail.requiredApprovals} required` : ''}</span>}
                    {detail.requiredStatusChecks && (detail.requiredStatusChecks.contexts ?? []).length > 0 && <span>Required checks: <b>{detail.requiredStatusChecks.contexts!.join(', ')}</b>{detail.requiredStatusChecks.strict ? ' (strict)' : ''}</span>}
                    {detail.mergedBy && <span>Merged by {detail.mergedBy}</span>}
                  </div>
                  {(detail.checks ?? []).map((c: PullRequestCheck) => (
                    <div key={c.id} className="pr-check-row">
                      <span className={`pr-check-dot ${c.state}`} title={c.state} />
                      {c.url ? <button type="button" className="link-btn" onClick={() => void window.atlas.app.openExternalUrl(c.url!)}>{c.name}</button> : <span>{c.name}</span>}
                      {c.description && <span className="dim ellipsis u-fs-11">{c.description}</span>}
                      {c.app && <span className="badge">{c.app}</span>}
                    </div>
                  ))}
                  {(detail.checks ?? []).length === 0 && detail.mergeStateStatus && <div className="field-hint">No individual status checks were returned by the provider.</div>}
                  {(detail.mergeChecks ?? []).length > 0 && (
                    <div className="u-mt-6">
                      <div className="field-hint u-mb-4">Merge checks ({detail.mergeChecks!.length})</div>
                      {detail.mergeChecks!.map((mcCheck, idx) => (
                        <div key={`${mcCheck.type ?? 'check'}-${idx}`} className="pr-check-row">
                          <span className={`pr-check-dot ${mcCheck.state || 'pending'}`} title={mcCheck.status ?? mcCheck.state ?? ''} />
                          <span>{mcCheck.name || mcCheck.type || 'merge check'}</span>
                          <span className="badge">{mcCheck.status || mcCheck.state}</span>
                          {mcCheck.blocking && <span className="badge red">blocking</span>}
                          {mcCheck.message && <span className="dim ellipsis u-fs-11">{mcCheck.message}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {detail.state === 'open' && (
                <div className="detail-box">
                  <h3><GitMerge size={13} /> Review & merge</h3>
                  {canPendingReview && pendingReviewId && (
                    <div className="notice info u-mb-8">
                      <Clock size={14} />
                      <span><b>Pending review #{pendingReviewId}</b> — inline comments posted now attach to this review. Submit it with a decision or delete it.</span>
                    </div>
                  )}
                  <div className="row wrap u-mb-8">
                    {canPendingReview && !pendingReviewId && <button className="btn sm" disabled={busy !== ''} onClick={() => void startPendingReview()}>{busy === 'pending-start' ? <Spinner size={12} /> : <Clock size={13} />} Start pending review</button>}
                    <button className="btn success sm" disabled={busy !== ''} onClick={() => void runReview('approve')}><ThumbsUp size={13} /> {busy === 'approve' ? 'Submitting…' : 'Approve'}</button>
                    <button className="btn sm" disabled={busy !== ''} onClick={() => void runReview('request-changes')}><MessageSquare size={13} /> {busy === 'request-changes' ? 'Submitting…' : 'Request changes'}</button>
                    <button className="btn sm" disabled={busy !== ''} onClick={() => void runReview('comment')}><Send size={13} /> Submit review comment</button>
                  </div>
                  {canPendingReview && pendingReviewId && (
                    <div className="row wrap u-gap-6 u-mb-8">
                      <select className="select sm" value={reviewEvent} onChange={(e) => setReviewEvent(e.target.value as 'approve' | 'request-changes' | 'comment')}>
                        <option value="comment">Comment</option>
                        <option value="approve">Approve</option>
                        <option value="request-changes">Request changes</option>
                      </select>
                      <button className="btn primary sm" disabled={busy !== ''} onClick={() => void submitPendingReview()}>{busy === 'pending-submit' ? <Spinner size={12} /> : <Send size={13} />} Submit pending review</button>
                      <button className="btn sm danger-outline" disabled={busy !== ''} onClick={() => void deletePendingReview()}>Delete pending review</button>
                    </div>
                  )}
                  <div className="u-mb-8">
                    <MarkdownComposer
                      value={reviewBody} onChange={setReviewBody} rows={2} minHeight={48}
                      providerId={selectedProviderId} repoFullName={detail.repoFullName} mentions={mentionNames}
                      placeholder={pendingReviewId ? 'Pending review summary (used when submitting)' : 'Review summary (optional for approve; recommended for request changes / comment)'}
                    />
                  </div>
                  <div className="row wrap u-pt-8 u-bt-1-solid-border-soft">
                    <span className="dim u-fs-12">Merge method</span>
                    <select className="select sm u-w-150" value={effectiveMergeMethod} onChange={(e) => setMergeMethod(e.target.value as MergeMethod)}>
                      {mergeMethodOptions.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                    </select>
                    <CheckBox label="Delete source branch after merge" checked={deleteSourceBranch} onChange={setDeleteSourceBranch} />
                    <button className="btn primary sm" disabled={busy !== '' || detail.conflict || detail.draft} onClick={() => void runMerge()} title={detail.conflict ? 'Resolve conflicts on the source branch first' : detail.draft ? 'Mark ready for review before merging' : 'Merge this pull request (asks for confirmation)'}><GitMerge size={13} /> {busy === 'merge' ? 'Merging…' : 'Merge pull request'}</button>
                    <span className="field-hint u-w-full">{detailProvider?.label ?? 'This provider'} supports: {mergeMethodOptions.map((o) => o.label).join(', ')}.{detailProvider?.kind === 'bitbucket-datacenter' ? ' Rebase requires a Bitbucket Data Center version that provides the rebase-no-ff merge strategy.' : ''}</span>
                    {detail.conflict && <span className="field-hint u-color-warning">Conflicts must be resolved before merging. Update the branch from the base or resolve locally.</span>}
                  </div>
                </div>
              )}
              <div className="detail-box">
                <h3>Description</h3>
                <MarkdownView text={detail.description} emptyText="No description provided." onToggleTask={(next) => {
                  if (!selected || !selectedProviderId) return;
                  void (async () => {
                    try {
                      await window.atlas.providers.invoke('updatePullRequest', { id: selectedProviderId, repoFullName: selected.repoFullName, number: selected.number, description: next });
                      await loadDetail(selected, true);
                    } catch (err) { s.toast('error', 'Could not update task list', errMsg(err)); }
                  })();
                }} />
              </div>
              {detail.linkedIssues && detail.linkedIssues.length > 0 && (
                <div className="detail-box">
                  <h3><CircleDot size={13} /> Linked development issues ({detail.linkedIssues.length})</h3>
                  {detail.linkedIssues.map((issue: PullRequestLinkedIssue) => (
                    <div key={`${issue.repoFullName}#${issue.number}`} className="list-row">
                      <span className="badge blue">{issue.state || 'issue'}</span>
                      <div className="lrm">
                        <div className="lrt">
                          {issue.url ? <button type="button" className="link-btn" onClick={() => void window.atlas.app.openExternalUrl(issue.url!)}>{issue.repoFullName}#{issue.number}</button> : `${issue.repoFullName}#${issue.number}`}
                          {issue.title ? ` — ${issue.title}` : ''}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {canBitbucketTasks && (
                <div className="detail-box">
                  <h3><Check size={13} /> Pull request tasks ({(detail.tasks ?? []).filter((t) => !t.resolved).length} open / {(detail.tasks ?? []).length})</h3>
                  {(detail.tasks ?? []).length === 0 && <div className="field-hint u-mb-6">No tasks yet. Tasks attached to comments are shown as blockers when unresolved.</div>}
                  {(detail.tasks ?? []).map((task) => (
                    <div key={task.id} className="list-row">
                      <input
                        type="checkbox" checked={Boolean(task.resolved)} disabled={taskBusy !== ''}
                        onChange={() => void togglePrTask(task)}
                        title={task.resolved ? 'Reopen task' : 'Complete task'}
                      />
                      <div className="lrm">
                        <div className={`lrt ${task.resolved ? 'dim' : ''}`} style={task.resolved ? { textDecoration: 'line-through' } : undefined}>{task.content}</div>
                        <div className="lrs">
                          {task.resolved ? `Resolved by ${task.resolvedBy || task.creator || 'user'}` : `Created by ${task.creator || 'user'}`}
                          {task.assignee && (task.assignee.login || task.assignee.name) && <span className="badge blue u-ml-4">assignee: {task.assignee.login || task.assignee.name}</span>}
                          {task.pending && <span className="badge amber u-ml-4">pending</span>}
                          {task.blocker && <span className="badge red u-ml-4">blocker</span>}
                        </div>
                      </div>
                      <button type="button" className="mini-btn" disabled={taskBusy !== ''} title="Assign task" onClick={() => void assignPrTask(task)}>Assign</button>
                      <button type="button" className="icon-btn xs" disabled={taskBusy !== ''} title="Delete task" onClick={() => void deletePrTask(task)}><X size={12} /></button>
                    </div>
                  ))}
                  <div className="row u-gap-6 u-mt-8">
                    <input className="input sm u-flex-1" value={newTask} onChange={(e) => setNewTask(e.target.value)} placeholder="Add a task…" onKeyDown={(e) => { if (e.key === 'Enter' && newTask.trim() && taskBusy === '') void addPrTask(); }} />
                    <button type="button" className="btn sm" disabled={!newTask.trim() || taskBusy !== ''} onClick={() => void addPrTask()}><Plus size={12} /> Add task</button>
                  </div>
                </div>
              )}
              {detail.timeline && detail.timeline.length > 0 && (
                <div className="detail-box">
                  <h3><Clock size={13} /> Activity timeline ({detail.timeline.length})</h3>
                  <div className="pr-timeline">
                    {detail.timeline.map((item: PullRequestTimelineItem) => (
                      <div key={item.id} className="pr-timeline-row">
                        <span className="pr-timeline-dot" />
                        <div className="grow">
                          <div className="u-fs-12">
                            <b>{item.actor || 'system'}</b> {timelineSummary(item)} <span className="dim u-fs-11">{relativeTime(item.createdAt)}</span>
                          </div>
                          {item.body && <div className="lrs u-mt-2"><MarkdownView text={item.body} /></div>}
                          {item.sourceUrl && (
                            <button type="button" className="link-btn u-fs-11" onClick={() => void window.atlas.app.openExternalUrl(item.sourceUrl!)}>
                              {item.sourceRepo ? `${item.sourceRepo}#${item.sourceNumber}` : 'open reference'}
                            </button>
                          )}
                          {item.commitId && item.event !== 'committed' && <span className="mono dim u-fs-11"> {shortSha(item.commitId)}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {(detail.additions !== undefined || detail.deletions !== undefined || detail.changedFiles !== undefined) && (
                <div className="row u-mb-10 u-gap-10 u-color-text-3 u-fs-12">
                  {detail.changedFiles !== undefined && <span>{detail.changedFiles} files changed</span>}
                  {detail.additions !== undefined && <span className="success-text">+{detail.additions}</span>}
                  {detail.deletions !== undefined && <span className="danger-text">-{detail.deletions}</span>}
                </div>
              )}
              {detail.files && detail.files.length > 0 && (
                <div className="detail-box">
                  <div className="row u-mb-6">
                    <h3 className="u-m-0"><GitCommitHorizontal size={13} /> Files changed ({detail.files.length})</h3>
                    <span className="grow" />
                    <button type="button" className="mini-btn" onClick={() => {
                      const next: Record<string, boolean> = { ...expandedFiles };
                      for (const f of detail.files ?? []) next[`${detail.repoFullName}#${detail.number}:${f.path}`] = true;
                      setExpandedFiles(next);
                    }}>Expand all</button>
                    <button type="button" className="mini-btn" onClick={() => {
                      const next: Record<string, boolean> = { ...expandedFiles };
                      for (const f of detail.files ?? []) next[`${detail.repoFullName}#${detail.number}:${f.path}`] = false;
                      setExpandedFiles(next);
                    }}>Collapse all</button>
                  </div>
                  {detail.files.map((f) => {
                    const fileKey = `${detail.repoFullName}#${detail.number}:${f.path}`;
                    const expanded = Boolean(expandedFiles[fileKey]);
                    const viewed = Boolean(viewedFiles[fileKey]);
                    const hunks = parsePrPatch(f.patch);
                    const fileThreads = (detail.reviewThreads ?? []).filter((t) => t.path === f.path);
                    return (
                      <div key={f.path} className={`pr-file ${viewed ? 'viewed' : ''}`}>
                        <div className="pr-file-head">
                          <button type="button" className="icon-btn xs" title={expanded ? 'Collapse diff' : 'Expand diff'} onClick={() => setExpandedFiles((prev) => ({ ...prev, [fileKey]: !expanded }))}>
                            {expanded ? <ChevronDown size={13} /> : <span aria-hidden="true">▸</span>}
                          </button>
                          <span className="fr-status" style={{ color: f.kind === 'added' ? 'var(--success)' : f.kind === 'deleted' ? 'var(--danger)' : 'var(--accent)' }}>{f.kind === 'added' ? 'A' : f.kind === 'deleted' ? 'D' : f.kind === 'renamed' ? 'R' : 'M'}</span>
                          <span className="fr-path"><span className="fr-path-inner">{f.path}</span></span>
                          {(f.additions > 0 || f.deletions > 0) && <span className="fr-stat"><span className="add">+{f.additions}</span><span className="del">-{f.deletions}</span></span>}
                          <CheckBox label="Viewed" checked={viewed} onChange={(v) => setViewedFiles((prev) => ({ ...prev, [fileKey]: v }))} />
                          <button type="button" className="mini-btn" onClick={() => setInlineTarget({ path: f.path, fileLevel: true })} title="Add a file-level review comment">Comment on file</button>
                        </div>
                        {expanded && (
                          <div className="pr-diff">
                            {f.binary || !f.patch ? (
                              <div className="field-hint u-p-8">No textual patch available for this file ({f.binary ? 'binary' : 'empty patch'}).</div>
                            ) : hunks.length === 0 ? (
                              <div className="field-hint u-p-8">Patch has no hunks.</div>
                            ) : hunks.map((hunk, hi) => (
                              <div key={hi} className="pr-hunk">
                                <div className="pr-hunk-head mono">{hunk.header || `@@ -${hunk.oldStart} +${hunk.newStart} @@`}</div>
                                {hunk.lines.map((ln, li) => (
                                  <div key={li} className={`pr-diff-line ${ln.kind}`}>
                                    <span className="pr-ln">{ln.kind === 'add' ? '' : ln.oldLine ?? ''}</span>
                                    <span className="pr-ln">{ln.kind === 'del' ? '' : ln.newLine ?? ''}</span>
                                    <span className="pr-code mono">{ln.kind === 'add' ? '+' : ln.kind === 'del' ? '-' : ln.kind === 'meta' ? '' : ' '}{ln.content}</span>
                                    {ln.kind !== 'meta' && (ln.newLine || ln.oldLine) && (
                                      <button
                                        type="button" className="pr-line-comment-btn" title="Comment on this line"
                                        onClick={() => setInlineTarget({ path: f.path, line: ln.kind === 'del' ? ln.oldLine : ln.newLine, side: ln.kind === 'del' ? 'LEFT' : 'RIGHT' })}
                                      >
                                        <MessageSquare size={11} />
                                      </button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            ))}
                          </div>
                        )}
                        {renderInlineCommentForm(f.path)}
                        {fileThreads.length > 0 && <div className="pr-threads">{fileThreads.map(renderThread)}</div>}
                      </div>
                    );
                  })}
                  {(() => {
                    const filePaths = new Set((detail.files ?? []).map((f) => f.path));
                    const orphanThreads = (detail.reviewThreads ?? []).filter((t) => !filePaths.has(t.path));
                    if (!orphanThreads.length) return null;
                    return <div className="pr-threads">{orphanThreads.map(renderThread)}</div>;
                  })()}
                </div>
              )}
              {(!detail.files || detail.files.length === 0) && (detail.reviewThreads ?? []).length > 0 && (
                <div className="detail-box">
                  <h3>Review threads ({(detail.reviewThreads ?? []).length})</h3>
                  <div className="pr-threads">{(detail.reviewThreads ?? []).map(renderThread)}</div>
                </div>
              )}
              {detail.commits && detail.commits.length > 0 && (
                <div className="detail-box">
                  <h3>Commits ({detail.commits.length})</h3>
                  {detail.commits.map((c) => {
                    const expandable = detailProvider?.kind === 'bitbucket' || detailProvider?.kind === 'bitbucket-datacenter';
                    const open = openCommitSha === c.sha;
                    const extra = commitDetails[c.sha];
                    return (
                      <div key={c.sha} className="list-row">
                        <span className="mono accent-text u-fs-11-5 u-mt-2">{shortSha(c.sha)}</span>
                        <div className="lrm">
                          <div className="lrt">{c.message.split('\n')[0]}</div>
                          <div className="lrs">{c.author}{c.date ? ` · ${formatDate(c.date, s.prefs.dateTimeFormat)}` : ''}</div>
                          {expandable && open && (
                            <div className="u-mt-4">
                              {extra?.loading && <div className="row"><Spinner size={12} /> Loading commit files…</div>}
                              {extra?.error && <div className="field-hint u-color-warning">{extra.error}</div>}
                              {(extra?.files ?? []).map((f) => (
                                <div key={f.filename} className="pr-file">
                                  <div className="pr-file-head">
                                    <span className="fr-status">{f.status === 'added' ? 'A' : f.status === 'removed' || f.status === 'deleted' ? 'D' : 'M'}</span>
                                    <span className="fr-path"><span className="fr-path-inner">{f.filename}</span></span>
                                    <span className="fr-stat"><span className="add">+{f.additions ?? 0}</span><span className="del">-{f.deletions ?? 0}</span></span>
                                  </div>
                                  {f.patch && <div className="pr-diff"><pre className="pr-hunk mono u-fs-11">{f.patch}</pre></div>}
                                </div>
                              ))}
                              {extra && !extra.loading && !extra.error && (extra.files ?? []).length === 0 && <div className="field-hint">No changed files reported for this commit.</div>}
                            </div>
                          )}
                        </div>
                        {expandable && (
                          <button type="button" className="mini-btn" onClick={() => void toggleCommitFiles(c.sha)}>
                            {open ? 'Hide files' : 'View files'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="detail-box">
                <h3><MessageSquare size={13} /> Conversation ({detail.comments.length} comment{detail.comments.length === 1 ? '' : 's'})</h3>
                {detail.comments.length === 0 && <div className="dim u-fs-12-5 u-mb-8">No comments yet.</div>}
                {detail.comments.map((c) => (
                  <div key={c.id} className="comment">
                    <Avatar name={c.author} size="sm" />
                    <div className="cm-main">
                      <div className="cm-head"><b>{c.author}</b><span>{relativeTime(c.createdAt)}</span>{c.inReplyToId && <span className="badge">reply</span>}</div>
                      {convEditId === String(c.id) ? (
                        <div className="stack sm u-mt-4">
                          <MarkdownComposer
                            value={convEditBody} onChange={setConvEditBody} rows={3}
                            providerId={selectedProviderId} repoFullName={detail.repoFullName} mentions={mentionNames}
                            placeholder="Edit conversation comment (Markdown supported)"
                          />
                          <div className="row u-gap-4">
                            <button type="button" className="btn primary sm" disabled={convBusy !== '' || !convEditBody.trim()} onClick={() => void saveConvComment(c)}>Save</button>
                            <button type="button" className="btn sm" onClick={() => { setConvEditId(null); setConvEditBody(''); }}>Cancel</button>
                          </div>
                        </div>
                      ) : (
                        <div className="cm-body"><MarkdownView text={c.body} /></div>
                      )}
                      <div className="row wrap u-gap-4 u-mt-4">
                        {REACTION_OPTIONS.slice(0, 4).map((opt) => (
                          <button key={opt.content} type="button" className="mini-btn" title={`React ${opt.content}`} onClick={() => void addReaction({ kind: 'issue-comment', commentId: c.id, content: opt.content })}>{opt.emoji}</button>
                        ))}
                        {(c.reactions ?? []).filter((r) => r.count > 0).map((r) => <span key={r.content} className="badge">{reactionEmoji(r.content)} {r.count}</span>)}
                        <span className="grow" />
                        {canReplyConversation && <button type="button" className="link-btn u-fs-11" disabled={convBusy !== ''} onClick={() => void replyConvComment(c)}>Reply</button>}
                        {canEditConversation && convEditId !== String(c.id) && <button type="button" className="link-btn u-fs-11" onClick={() => { setConvEditId(String(c.id)); setConvEditBody(c.body); }}>Edit</button>}
                        {canEditConversation && <button type="button" className="link-btn u-fs-11 danger-text" disabled={convBusy !== ''} onClick={() => void deleteConvComment(c)}>Delete</button>}
                      </div>
                    </div>
                  </div>
                ))}
                <div className="stack sm u-mt-10">
                  <MarkdownComposer
                    value={comment} onChange={setComment} rows={3}
                    providerId={selectedProviderId} repoFullName={detail.repoFullName} mentions={mentionNames}
                    placeholder="Write a comment… (Markdown supported by most providers)"
                  />
                  <div className="row"><span className="grow" /><button className="btn primary sm" disabled={!comment.trim() || busy !== ''} onClick={() => void runComment()}>{busy === 'comment' ? <Spinner size={12} /> : <Send size={13} />} Comment</button></div>
                </div>
              </div>
              {detail.reviews && detail.reviews.length > 0 && (
                <div className="detail-box">
                  <h3>Review activity ({detail.reviews.length})</h3>
                  {detail.reviews.map((r) => (
                    <div key={r.id} className="list-row">
                      <div className="lrm">
                        <div className="lrt">{r.author} <StatusPill status={r.state.toLowerCase()} /> <span className="dim u-fs-11">{relativeTime(r.submittedAt || detail.updatedAt)}</span></div>
                        {r.body && <div className="lrs"><MarkdownView text={r.body} /></div>}
                        <div className="row wrap u-gap-4 u-mt-4">
                          {REACTION_OPTIONS.slice(0, 3).map((opt) => (
                            <button key={opt.content} type="button" className="mini-btn" title={`React ${opt.content}`} onClick={() => void addReaction({ kind: 'review', subjectId: r.nodeId || r.id, content: opt.content })}>{opt.emoji}</button>
                          ))}
                          {(r.reactions ?? []).filter((x) => x.count > 0).map((x) => <span key={x.content} className="badge">{reactionEmoji(x.content)} {x.count}</span>)}
                          {r.state !== 'PENDING' && r.state !== 'DISMISSED' && (
                            <button type="button" className="mini-btn" disabled={busy !== ''} onClick={() => void dismissReview(r)}>Dismiss review</button>
                          )}
                          {r.author && (
                            <button type="button" className="mini-btn" disabled={busy !== ''} onClick={() => void rerequestReview(r.author)}>Re-request review</button>
                          )}
                        </div>
                      </div>
                    </div>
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

function parseIssueRefInput(raw: string, defaultRepo: string): { repoFullName: string; number: number } | null {
  const text = raw.trim();
  if (!text) return null;
  const urlMatch = /(?:github\.com\/|^)([^/\s]+\/[^/\s]+)\/(?:issues|pull)\/(\d+)/.exec(text);
  if (urlMatch) {
    const num = Number(urlMatch[2]);
    if (Number.isInteger(num) && num > 0) return { repoFullName: urlMatch[1], number: num };
  }
  let repo = defaultRepo;
  let numText = text;
  const hash = text.lastIndexOf('#');
  if (hash > 0) {
    repo = text.slice(0, hash).trim() || defaultRepo;
    numText = text.slice(hash + 1).trim();
  } else {
    numText = text.replace(/^#/, '').trim();
  }
  const number = Number(numText);
  if (!Number.isInteger(number) || number <= 0) return null;
  return { repoFullName: repo, number };
}

export function IssuesPage({ tab }: { tab: TabState }) {
  const s = useApp();
  const providers = useMemo(() => s.providers.filter(isIssueProvider), [s.providers]);
  const initialData = tab.data ?? {};
  const savedIssueSearches = useMemo<IssueSavedSearch[]>(
    () => (Array.isArray(s.prefs.issueSavedSearches) ? s.prefs.issueSavedSearches : []),
    [s.prefs.issueSavedSearches],
  );
  const defaultIssueSaved = useMemo(() => savedIssueSearches.find((item) => item?.isDefault) ?? null, [savedIssueSearches]);
  const [providerId, setProviderId] = useState(String(initialData.providerId ?? defaultIssueSaved?.providerId ?? providers[0]?.id ?? ''));
  const [project, setProject] = useState(String(initialData.project ?? defaultIssueSaved?.project ?? ''));
  const [debouncedProject, setDebouncedProject] = useState(String(initialData.project ?? defaultIssueSaved?.project ?? '').trim());
  const [issues, setIssues] = useState<Issue[]>([]);
  const issuesRef = useRef<Issue[]>([]);
  const pageRef = useRef(1);
  const loadSeqRef = useRef(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(defaultIssueSaved?.search ?? '');
  const [query, setQuery] = useState(defaultIssueSaved?.search ?? '');
  const [tabFilter, setTabFilter] = useState(String(initialData.tab ?? defaultIssueSaved?.tab ?? 'involved'));
  const [stateFilter, setStateFilter] = useState<'open' | 'closed' | 'all'>(defaultIssueSaved?.state ?? 'open');
  const [sort, setSort] = useState<'updated' | 'created' | 'comments' | 'popularity'>(defaultIssueSaved?.sort ?? 'updated');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(defaultIssueSaved?.direction ?? 'desc');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<IssueListFilters>(() => ({ ...(defaultIssueSaved?.filters ?? {}) }));
  const [debouncedFilters, setDebouncedFilters] = useState<IssueListFilters>(() => ({ ...(defaultIssueSaved?.filters ?? {}) }));
  const [activeSavedId, setActiveSavedId] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(() => issueSelectionFromTabData(initialData));
  const [detail, setDetail] = useState<Issue | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [comment, setComment] = useState('');
  const [commentPage, setCommentPage] = useState(1);
  const [commentsLoadingMore, setCommentsLoadingMore] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editCommentBody, setEditCommentBody] = useState('');
  const [notifications, setNotifications] = useState<IssueNotification[]>([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [subIssueInput, setSubIssueInput] = useState('');
  const [dependencyInput, setDependencyInput] = useState('');
  const [prLinkInput, setPrLinkInput] = useState('');
  const [issuePinned, setIssuePinned] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [offlineIssues, setOfflineIssues] = useState<Issue[]>([]);
  const [offlineIssue, setOfflineIssue] = useState<Issue | null>(null);
  const provider = providers.find((p) => p.id === providerId);
  const routeIssueKey = issueSelectionFromTabData(tab.data) ?? '';

  // Keep the local detail route in sync when Back/Forward restores this tab.
  useEffect(() => {
    setSelectedKey((prev) => ((prev ?? '') === routeIssueKey ? prev : (routeIssueKey || null)));
  }, [routeIssueKey]);

  const selectIssueKey = useCallback((next: string | null): void => {
    setSelectedKey(next);
    const state = useApp.getState();
    const currentTab = state.tabs.find((t) => t.id === tab.id);
    if (!currentTab) return;
    state.navigateTab(tab.id, {
      data: { ...(currentTab.data ?? {}), selectedIssueKey: next },
    });
  }, [tab.id]);

  const backToIssueList = useCallback((): void => {
    const state = useApp.getState();
    const previous = state.navigationHistory[state.navigationIndex - 1]?.tab;
    if (previous?.id === tab.id && !issueSelectionFromTabData(previous.data)) {
      state.goBack();
      return;
    }
    selectIssueKey(null);
  }, [selectIssueKey, tab.id]);

  useEffect(() => { if (!providerId && providers.length) setProviderId(providers[0].id); }, [providers, providerId]);

  const isGithubProvider = provider?.kind === 'github' || provider?.kind === 'github-enterprise';
  const supportsProviderNotifications = Boolean(provider && (isGithubProvider || provider.kind === 'gitlab' || provider.kind === 'gitlab-self-managed'));
  const loadNotifications = useCallback(async (): Promise<void> => {
    if (!providerId || !supportsProviderNotifications) { setNotifications([]); return; }
    setNotificationsLoading(true);
    try {
      const res = await window.atlas.providers.invoke('listNotifications', { id: providerId, all: true, page: 1, perPage: 20 });
      setNotifications(Array.isArray(res.items) ? res.items : []);
    } catch {
      setNotifications([]);
    } finally { setNotificationsLoading(false); }
  }, [providerId, supportsProviderNotifications]);

  useEffect(() => { void loadNotifications(); }, [loadNotifications]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedProject(project.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [project]);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const clean: IssueListFilters = {};
    for (const key of ['author', 'assignee', 'label', 'milestone', 'mentioned'] as const) {
      const v = filters[key];
      if (typeof v === 'string' && v.trim()) clean[key] = v.trim();
    }
    if (filters.reviewRequested === true) clean.reviewRequested = true;
    else if (typeof filters.reviewRequested === 'string' && filters.reviewRequested.trim()) clean.reviewRequested = filters.reviewRequested.trim();
    if (filters.noLabel) clean.noLabel = true;
    const timer = window.setTimeout(() => {
      setDebouncedFilters((prev) => (JSON.stringify(prev) === JSON.stringify(clean) ? prev : clean));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [filters]);

  const loadIssues = useCallback(async (silent = false, append = false): Promise<Issue[]> => {
    if (!providerId) { setIssues([]); issuesRef.current = []; setHasMore(false); return []; }
    const seq = ++loadSeqRef.current;
    const repoProject = debouncedProject.trim();
    if (!append) {
      if (!silent) { setLoading(true); setLoadingMore(false); }
      setError('');
    } else {
      setLoadingMore(true);
    }
    const page = append ? pageRef.current + 1 : 1;
    const args = {
      id: providerId, project: repoProject || undefined, search: query || undefined,
      tab: tabFilter, state: stateFilter, sort, direction: sortDir, page, perPage: 50,
      filters: debouncedFilters,
    };
    try {
      let result: { items: Issue[]; hasMore: boolean; page: number };
      try {
        const pageRes = await window.atlas.providers.invoke('listIssuesPage', args);
        result = { items: Array.isArray(pageRes.items) ? pageRes.items : [], hasMore: Boolean(pageRes.hasMore), page: pageRes.page ?? page };
      } catch (err) {
        const msg = errMsg(err);
        if (!/Unknown provider action|unknown action|listIssuesPage|not a function/i.test(msg)) throw err;
        const items = await window.atlas.providers.invoke('listIssues', args);
        const list = Array.isArray(items) ? items : [];
        result = { items: list, hasMore: list.length >= 50, page };
      }
      if (seq !== loadSeqRef.current) return issuesRef.current;
      pageRef.current = result.page;
      setHasMore(result.hasMore);
      const merged = append
        ? [...issuesRef.current, ...result.items.filter((item) => !issuesRef.current.some((x) => x.id === item.id))]
        : result.items;
      issuesRef.current = merged;
      setIssues(merged);
      return merged;
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setError(errMsg(err));
        if (!append) { issuesRef.current = []; setIssues([]); setHasMore(false); }
      }
      return issuesRef.current;
    } finally {
      if (seq === loadSeqRef.current) {
        if (!silent && !append) setLoading(false);
        if (append) setLoadingMore(false);
      }
    }
  }, [providerId, debouncedProject, query, tabFilter, stateFilter, sort, sortDir, debouncedFilters]);

  useEffect(() => { void loadIssues(); }, [loadIssues]);

  const loadDetail = useCallback(async (key: string, silent = false, page = 1): Promise<void> => {
    if (!providerId || !key) { setDetail(null); return; }
    if (!silent) setDetailLoading(true);
    setDetailError('');
    const fromList = issuesRef.current.find((i) => i.key === key);
    const repo = debouncedProject.trim() || fromList?.project || '';
    const num = fromList?.number ?? Number(key.replace(/[^0-9]/g, ''));
    try {
      const d = await window.atlas.providers.invoke('getIssue', {
        id: providerId, project: repo || undefined, repoFullName: repo || undefined,
        issueKey: key, number: num, page, perPage: 50,
      });
      setDetail(d);
      if (page === 1) setCommentPage(1);
    } catch (err) {
      if (fromList) setDetail(fromList); else setDetail(null);
      setDetailError(errMsg(err));
    } finally {
      if (!silent) setDetailLoading(false);
    }
  }, [providerId, debouncedProject]);

  useEffect(() => {
    if (!selectedKey) { setDetail(null); setDetailError(''); return; }
    void loadDetail(selectedKey);
  }, [selectedKey, loadDetail]);

  useEffect(() => {
    const onCreated = (e: Event): void => {
      const d = (e as CustomEvent<{ providerId: string; project?: string }>).detail;
      if (d.providerId !== providerId) return;
      if (d.project && d.project !== project) setProject(d.project);
      else void loadIssues(true);
    };
    const onUpdated = (e: Event): void => {
      const d = (e as CustomEvent<{ providerId: string; project?: string; issueNumber?: number }>).detail;
      if (d.providerId !== providerId) return;
      void loadIssues(true);
      if (selectedKey) void loadDetail(selectedKey, true);
    };
    window.addEventListener('atlas:issue-created', onCreated);
    window.addEventListener('atlas:issue-updated', onUpdated);
    return () => {
      window.removeEventListener('atlas:issue-created', onCreated);
      window.removeEventListener('atlas:issue-updated', onUpdated);
    };
  }, [providerId, project, selectedKey, loadIssues, loadDetail]);

  const listSelected = issues.find((i) => i.key === selectedKey) ?? null;
  const issue = detail ?? listSelected;
  const issueRepo = () => debouncedProject.trim() || issue?.project || project.trim();
  const hint = provider?.kind === 'jira' || provider?.kind === 'jira-datacenter' ? 'Project key, e.g. ATLAS (leave empty for issues assigned to you)' : provider?.kind === 'trello' ? 'Board id (optional; leave empty to load cards from your open boards)' : provider?.kind.startsWith('azure') ? 'Azure DevOps project name (required for work items)' : provider?.kind.startsWith('gitlab') ? 'GitLab project path, e.g. group/project (leave empty for your issues)' : 'Repository full name, e.g. owner/repo (leave empty for issues involving you)';
  const activeFilterCount = Object.keys(debouncedFilters).length + (stateFilter !== 'open' ? 1 : 0) + (query.trim() ? 1 : 0) + (tabFilter !== 'involved' ? 1 : 0);
  const isGithubIssue = Boolean(issue?.providerKind?.startsWith('github') || provider?.kind?.startsWith('github'));
  const supportsIssueSubscription = ['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed', 'jira', 'jira-datacenter'].includes(issue?.providerKind ?? provider?.kind ?? '');
  const supportsIssueReactions = Boolean((issue?.providerKind ?? provider?.kind ?? '').startsWith('github') || (issue?.providerKind ?? provider?.kind ?? '').startsWith('gitlab'));
  const issueMentionNames = useMemo(() => {
    if (!issue) return [] as string[];
    const names = new Set<string>();
    const add = (value?: string | null): void => { if (value && value.trim()) names.add(value.trim().replace(/^@/, '')); };
    add(issue.author);
    add(issue.assignee);
    for (const a of issue.assignees ?? []) add(a);
    for (const c of issue.comments ?? []) add(c.author);
    for (const t of issue.timeline ?? []) add(t.actor);
    return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [issue]);
  const issueBranchLinks = issue
    ? ((s.prefs.issueBranchLinks ?? {})[`${providerId}:${issue.key}`] ?? [])
    : [];

  const patchIssueFilter = (patch: Partial<IssueListFilters>): void => {
    setFilters((prev) => {
      const next: IssueListFilters = { ...prev, ...patch };
      for (const key of Object.keys(next) as (keyof IssueListFilters)[]) {
        if (key === 'noLabel') continue;
        const v = next[key];
        if (v === undefined || v === '') delete next[key];
      }
      return next;
    });
  };

  const clearIssueFilters = (): void => {
    setFilters({}); setDebouncedFilters({}); setSearch(''); setQuery('');
    setStateFilter('open'); setTabFilter('involved'); setSort('updated'); setSortDir('desc'); setActiveSavedId('');
  };

  const applyIssueSavedSearch = (saved: IssueSavedSearch): void => {
    if (saved.providerId && providers.some((p) => p.id === saved.providerId)) setProviderId(saved.providerId);
    if (saved.project !== undefined) { setProject(saved.project); setDebouncedProject(saved.project.trim()); }
    if (saved.search !== undefined) { setSearch(saved.search); setQuery(saved.search); }
    if (saved.state === 'open' || saved.state === 'closed' || saved.state === 'all') setStateFilter(saved.state);
    if (saved.sort) setSort(saved.sort);
    if (saved.direction) setSortDir(saved.direction);
    if (saved.tab) setTabFilter(saved.tab);
    const nextFilters = { ...(saved.filters ?? {}) };
    setFilters(nextFilters); setDebouncedFilters(nextFilters);
    setActiveSavedId(saved.id);
    selectIssueKey(null); setDetail(null);
    s.toast('info', 'Saved issue view applied', saved.name);
  };

  const saveCurrentIssueSearch = async (): Promise<void> => {
    const form = await s.openForm({
      title: 'Save issue view', submitLabel: 'Save view', size: 'sm',
      description: 'Saves the provider, project, search, state, sort, tab and filters for quick reuse.',
      fields: [
        { name: 'name', label: 'Name', required: true, placeholder: 'e.g. My open bugs', value: '' },
        { name: 'makeDefault', label: 'Use as default issue view for new tabs', type: 'checkbox', value: false },
      ],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!form) return;
    const name = String(form.name).trim();
    if (!name) return;
    const makeDefault = Boolean(form.makeDefault);
    const current = Array.isArray(s.prefs.issueSavedSearches) ? s.prefs.issueSavedSearches : [];
    const existing = current.find((x) => x.name.trim().toLowerCase() === name.toLowerCase());
    const entry: IssueSavedSearch = {
      id: existing?.id ?? `issuesearch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name, providerId: providerId || undefined, project: project.trim() || undefined,
      search: search.trim() || undefined, state: stateFilter, sort, direction: sortDir,
      tab: tabFilter, filters: { ...debouncedFilters }, isDefault: makeDefault,
    };
    const clearedDefaults = makeDefault ? current.map((x) => ({ ...x, isDefault: false })) : current;
    const next = existing ? clearedDefaults.map((x) => (x.id === existing.id ? entry : x)) : [...clearedDefaults, entry];
    await s.setPrefs({ issueSavedSearches: next });
    setActiveSavedId(entry.id);
    s.toast('success', 'Issue view saved', name);
  };

  const deleteIssueSavedSearch = async (id: string): Promise<void> => {
    const next = savedIssueSearches.filter((x) => x.id !== id);
    await s.setPrefs({ issueSavedSearches: next });
    if (activeSavedId === id) setActiveSavedId('');
  };

  const reloadAfter = async (message?: string, title = 'Issue updated'): Promise<void> => {
    if (message) s.toast('success', title, message);
    await loadIssues(true);
    if (selectedKey) await loadDetail(selectedKey, true);
  };

  const runIssueAction = async (label: string, fn: () => Promise<void>, message?: string, title = 'Issue updated'): Promise<void> => {
    if (busy) return;
    setBusy(label);
    try {
      await fn();
      await reloadAfter(message, title);
    } catch (err) {
      s.toast('error', 'Issue action failed', errMsg(err));
    } finally { setBusy(''); }
  };

  const editIssue = async (): Promise<void> => {
    if (!issue) return;
    s.openCustomModal('issue-edit', {
      providerId, project: issueRepo(), issueKey: issue.key, issueNumber: issue.number, issueId: issue.id,
      title: issue.title, description: issue.description,
      assignees: issue.assignees ?? (issue.assignee ? [issue.assignee] : []),
      labels: issue.labels ?? [], milestone: issue.milestone ?? '',
      issueTypeId: issue.issueType?.id ?? '', projects: issue.projects ?? [],
      state: issue.state, status: issue.status,
    });
  };

  const closeOrReopen = async (state: 'open' | 'closed', reason: string): Promise<void> => {
    if (!issue) return;
    const form = await s.openForm({
      title: state === 'closed' ? (reason === 'not_planned' ? 'Close issue as not planned' : 'Close issue as completed') : 'Reopen issue',
      submitLabel: state === 'closed' ? 'Close issue' : 'Reopen issue', size: 'sm',
      description: state === 'closed' ? 'Optionally add a closing comment.' : 'Optionally add a comment when reopening.',
      fields: [{ name: 'comment', label: 'Comment (optional)', type: 'textarea', rows: 3, value: '' }],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!form) return;
    await runIssueAction(`state-${state}`, async () => {
      await window.atlas.providers.invoke('setIssueState', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issue.key, issueNumber: issue.number,
        state, stateReason: reason, comment: String(form.comment).trim() || undefined,
      });
    }, state === 'closed' ? (reason === 'not_planned' ? 'Issue closed as not planned' : 'Issue closed as completed') : 'Issue reopened');
  };

  const updateStatus = async (target: Issue): Promise<void> => {
    const v = await s.openForm({
      title: `Update status for ${target.key}`, submitLabel: 'Update status', size: 'sm',
      description: `Current status: ${target.status}. ${['github', 'github-enterprise'].includes(target.providerKind) || target.providerKind.startsWith('gitlab') ? 'Enter "closed" (or "close"/"done") to close, anything else reopens.' : target.providerKind.startsWith('azure') ? 'Enter the target work item state (e.g. Active, Resolved, Closed).' : target.providerKind.startsWith('jira') ? 'Enter the target Jira status or transition name (e.g. In Progress, Done).' : 'Enter the target Trello list name or list id.'}`,
      fields: [{ name: 'status', label: 'New status', required: true, value: target.state === 'open' ? (target.providerKind.startsWith('jira') ? 'In Progress' : target.providerKind.startsWith('azure') ? 'Active' : 'closed') : 'open' }],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!v) return;
    await runIssueAction('status', async () => {
      await window.atlas.providers.invoke('updateIssueStatus', { id: providerId, issueKey: target.key, status: String(v.status).trim(), project: target.project || issueRepo() || undefined });
    }, 'Issue status updated');
  };

  const toggleLock = async (): Promise<void> => {
    if (!issue) return;
    if (issue.locked) {
      await runIssueAction('unlock', async () => {
        await window.atlas.providers.invoke('setIssueLock', { id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issue.key, issueNumber: issue.number, locked: false });
      }, 'Conversation unlocked');
      return;
    }
    const form = await s.openForm({
      title: 'Lock conversation', submitLabel: 'Lock conversation', size: 'sm',
      fields: [{ name: 'reason', label: 'Reason', type: 'select', value: 'resolved', options: [
        { value: 'resolved', label: 'Resolved' }, { value: 'off-topic', label: 'Off-topic' }, { value: 'too heated', label: 'Too heated' }, { value: 'spam', label: 'Spam' },
      ] }],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!form) return;
    await runIssueAction('lock', async () => {
      await window.atlas.providers.invoke('setIssueLock', { id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issue.key, issueNumber: issue.number, locked: true, reason: String(form.reason) });
    }, 'Conversation locked');
  };

  const togglePin = async (): Promise<void> => {
    if (!issue) return;
    await runIssueAction('pin', async () => {
      await window.atlas.providers.invoke('setIssuePinned', { id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issue.key, issueNumber: issue.number, pinned: !issuePinned });
      setIssuePinned((prev) => !prev);
    }, issuePinned ? 'Issue unpinned' : 'Issue pinned');
  };

  const transferIssue = async (): Promise<void> => {
    if (!issue) return;
    const form = await s.openForm({
      title: `Transfer issue ${issue.key}`, submitLabel: 'Transfer issue', size: 'sm', danger: true,
      description: 'Transfers the issue to another repository (owner/repo). Requires permission in both repositories.',
      fields: [{ name: 'target', label: 'Target repository (owner/repo)', required: true, value: '', placeholder: 'owner/repo' }],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!form) return;
    await runIssueAction('transfer', async () => {
      await window.atlas.providers.invoke('transferIssue', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issue.key, issueNumber: issue.number,
        targetRepoFullName: String(form.target).trim(),
      });
      selectIssueKey(null); setDetail(null);
    }, `Issue transferred to ${String(form.target).trim()}`);
  };

  const addSubIssue = async (): Promise<void> => {
    if (!issue || !subIssueInput.trim()) return;
    const parsed = parseIssueRefInput(subIssueInput, issueRepo());
    if (!parsed) { s.toast('warning', 'Invalid issue reference', 'Use #12 or owner/repo#12.'); return; }
    await runIssueAction('add-sub', async () => {
      await window.atlas.providers.invoke('addSubIssue', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issue.key, issueNumber: issue.number,
        subIssueNumber: parsed.number, subIssueRepoFullName: parsed.repoFullName,
      });
      setSubIssueInput('');
    }, 'Sub-issue added');
  };

  const removeSubIssue = async (ref: NonNullable<Issue['subIssues']>[number]): Promise<void> => {
    if (!issue) return;
    await runIssueAction(`remove-sub-${ref.number}`, async () => {
      await window.atlas.providers.invoke('removeSubIssue', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issue.key, issueNumber: issue.number,
        subIssueId: ref.id ?? ref.number, subIssueNumber: ref.number, subIssueRepoFullName: ref.repoFullName,
      });
    }, 'Sub-issue removed');
  };

  const addDependency = async (): Promise<void> => {
    if (!issue || !dependencyInput.trim()) return;
    const parsed = parseIssueRefInput(dependencyInput, issueRepo());
    if (!parsed) { s.toast('warning', 'Invalid issue reference', 'Use #12 or owner/repo#12.'); return; }
    await runIssueAction('add-dep', async () => {
      await window.atlas.providers.invoke('addIssueDependency', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issue.key, issueNumber: issue.number,
        blockedIssueNumber: parsed.number, blockedIssueRepoFullName: parsed.repoFullName,
      });
      setDependencyInput('');
    }, 'Issue dependency added');
  };

  const removeDependency = async (ref: NonNullable<Issue['blockedBy']>[number]): Promise<void> => {
    if (!issue) return;
    await runIssueAction(`remove-dep-${ref.number}`, async () => {
      await window.atlas.providers.invoke('removeIssueDependency', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issue.key, issueNumber: issue.number,
        blockedIssueId: ref.id ?? ref.number, blockedIssueNumber: ref.number, blockedIssueRepoFullName: ref.repoFullName,
      });
    }, 'Issue dependency removed');
  };

  const linkPullRequest = async (): Promise<void> => {
    if (!issue || !prLinkInput.trim()) return;
    const match = /(\d+)\s*$/.exec(prLinkInput.trim());
    const prNumber = match ? Number(match[1]) : 0;
    if (!prNumber) { s.toast('warning', 'Invalid pull request', 'Enter a PR number or pull request URL.'); return; }
    await runIssueAction('link-pr', async () => {
      await window.atlas.providers.invoke('linkIssueToPullRequest', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issue.key, issueNumber: issue.number, prNumber,
      });
      setPrLinkInput('');
    }, `Linked pull request #${prNumber}`);
  };

  const toggleSubscription = async (): Promise<void> => {
    if (!issue) return;
    const next = !issue.subscribed;
    await runIssueAction('subscribe', async () => {
      const res = await window.atlas.providers.invoke('setIssueSubscription', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issue.key, issueNumber: issue.number,
        subscribed: next, ignored: false,
      });
      setDetail((prev) => (prev ? { ...prev, subscribed: res.subscribed, ignored: res.ignored, notificationThreadId: res.threadId ?? prev.notificationThreadId } : prev));
    }, next ? 'Subscribed to issue' : 'Unsubscribed from issue');
  };

  const markIssueReadState = async (read: boolean): Promise<void> => {
    if (!issue) return;
    await runIssueAction(read ? 'read' : 'unread', async () => {
      await window.atlas.providers.invoke('setIssueReadState', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issue.key, issueNumber: issue.number,
        threadId: issue.notificationThreadId, read,
      });
      setDetail((prev) => (prev ? { ...prev, notificationRead: read } : prev));
    }, read ? 'Issue marked read' : 'Issue marked unread');
  };

  const markAllNotificationsRead = async (): Promise<void> => {
    if (!providerId) return;
    try {
      await window.atlas.providers.invoke('markNotificationsRead', { id: providerId });
      s.toast('success', 'Notifications marked read');
      await loadNotifications();
    } catch (err) { s.toast('error', 'Could not mark notifications read', errMsg(err)); }
  };

  const issueCommentKey = (target: Issue): string => (target.providerKind === 'trello' ? target.id : target.key);

  const submitComment = async (): Promise<void> => {
    if (!issue || !comment.trim() || !selectedKey) return;
    setBusy('comment');
    try {
      await window.atlas.providers.invoke('commentIssue', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issueCommentKey(issue),
        issueNumber: issue.number, body: comment.trim(),
      });
      setComment('');
      s.toast('success', 'Comment posted');
      await loadIssues(true);
      await loadDetail(selectedKey, true);
    } catch (err) { s.toast('error', 'Comment failed', errMsg(err)); } finally { setBusy(''); }
  };

  const saveIssueCommentEdit = async (commentId: string): Promise<void> => {
    if (!issue || !selectedKey || !editCommentBody.trim()) return;
    setBusy(`edit-comment-${commentId}`);
    try {
      await window.atlas.providers.invoke('updateIssueComment', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issueCommentKey(issue),
        commentId, body: editCommentBody.trim(),
      });
      setEditingCommentId(null); setEditCommentBody('');
      s.toast('success', 'Comment updated');
      await loadDetail(selectedKey, true);
    } catch (err) { s.toast('error', 'Comment update failed', errMsg(err)); } finally { setBusy(''); }
  };

  const deleteIssueComment = async (commentId: string): Promise<void> => {
    if (!issue || !selectedKey) return;
    const ok = await s.confirmDialog({
      title: 'Delete issue comment?', message: 'This permanently removes the comment from the issue.',
      confirmLabel: 'Delete comment', danger: true, onConfirm: async () => {},
    }).catch(() => false);
    if (!ok) return;
    setBusy(`delete-comment-${commentId}`);
    try {
      await window.atlas.providers.invoke('deleteIssueComment', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issueCommentKey(issue), commentId,
      });
      s.toast('success', 'Comment deleted');
      await loadDetail(selectedKey, true);
    } catch (err) { s.toast('error', 'Delete failed', errMsg(err)); } finally { setBusy(''); }
  };

  const loadMoreComments = async (): Promise<void> => {
    if (!issue || !selectedKey || commentsLoadingMore) return;
    setCommentsLoadingMore(true);
    try {
      const nextPage = commentPage + 1;
      const res = await window.atlas.providers.invoke('listIssueComments', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issueCommentKey(issue),
        issueNumber: issue.number, page: nextPage, perPage: 50,
      });
      setCommentPage(nextPage);
      setDetail((prev) => prev ? {
        ...prev,
        comments: [...(prev.comments ?? []), ...(res.items ?? []).filter((c) => !(prev.comments ?? []).some((x) => x.id === c.id))],
        commentsHasMore: Boolean(res.hasMore),
      } : prev);
    } catch (err) { s.toast('error', 'Could not load more comments', errMsg(err)); } finally { setCommentsLoadingMore(false); }
  };

  const reactToIssueComment = async (commentId: string, content: string): Promise<void> => {
    if (!issue || !selectedKey) return;
    try {
      await window.atlas.providers.invoke('addReaction', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), number: issue.number, content, kind: 'issue-comment', commentId,
      });
      await loadDetail(selectedKey, true);
    } catch (err) { s.toast('error', 'Reaction failed', errMsg(err)); }
  };

  const toggleIssueTask = async (nextDescription: string): Promise<void> => {
    if (!issue || !selectedKey) return;
    try {
      await window.atlas.providers.invoke('updateIssue', {
        id: providerId, project: issueRepo(), repoFullName: issueRepo(), issueKey: issue.key, issueNumber: issue.number, description: nextDescription,
      });
      await loadDetail(selectedKey, true);
    } catch (err) { s.toast('error', 'Could not update task list', errMsg(err)); }
  };

  const branchFromIssue = async (target: Issue): Promise<void> => {
    const repoOptions = s.knownRepos.filter((r) => !r.missing).map((r) => ({ label: `${r.alias || r.name} — ${r.path}`, value: r.path }));
    if (!repoOptions.length) { s.toast('info', 'No local repositories', 'Open a local repository before creating a branch from an issue.'); return; }
    const suggested = `feature/${target.key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${target.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32)}`.replace(/-+$/, '');
    const v = await s.openForm({
      title: `Create branch from ${target.key}`, submitLabel: 'Create branch', size: 'sm',
      description: 'Creates and checks out a local branch, then opens the repository in a tab. Use the issue key in commit messages so the tracker link is recognizable.',
      fields: [
        { name: 'repo', label: 'Local repository', type: 'select', value: repoOptions[0].value, options: repoOptions },
        { name: 'branch', label: 'Branch name', value: suggested, required: true },
        { name: 'base', label: 'Base branch / revision (optional)', placeholder: 'Defaults to current HEAD', value: '' },
      ],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!v) return;
    try {
      const repoPath = String(v.repo);
      const branch = String(v.branch).trim();
      const result = await createBranchInRepoAction(repoPath, branch, String(v.base).trim() || undefined, true);
      if (!result) return;
      const snap = await s.openRepo(repoPath);
      const linkKey = `${providerId}:${target.key}`;
      const existing = (s.prefs.issueBranchLinks ?? {})[linkKey] ?? [];
      const repoMeta = s.knownRepos.find((r) => r.path.toLowerCase() === repoPath.toLowerCase());
      const repoName = repoMeta?.alias || repoMeta?.name || repoPath.split(/[\\/]/).filter(Boolean).pop() || repoPath;
      const nextLinks = {
        ...(s.prefs.issueBranchLinks ?? {}),
        [linkKey]: [
          ...existing.filter((x) => !(x.repoPath.toLowerCase() === repoPath.toLowerCase() && x.branch === branch)),
          { providerId, issueKey: target.key, repoPath, repoName, branch, createdAt: new Date().toISOString() },
        ],
      };
      await s.setPrefs({ issueBranchLinks: nextLinks });
      if (snap) s.toast('success', 'Branch created, checked out and linked to issue', `${branch} · ${target.key}`);
    } catch (err) { s.toast('error', 'Could not create branch', errMsg(err)); }
  };

  const exportOfflineIssues = async (): Promise<void> => {
    const payload = JSON.stringify({ kind: 'atlasgit.issue.export', version: 1, exportedAt: new Date().toISOString(), items: issues }, null, 2);
    await window.atlas.app.clipboardWrite(payload);
    s.toast('success', 'Issue export copied', `${issues.length} issue(s) copied as JSON for offline review/reporting.`);
  };

  const importOfflineIssues = async (): Promise<void> => {
    const form = await s.openForm({
      title: 'Import issue export for offline review', submitLabel: 'Import', size: 'md',
      description: 'Paste a JSON export produced by Export (or an array of issue objects). Imported items are shown read-only for offline review and reporting.',
      fields: [{ name: 'payload', label: 'Issue export JSON', type: 'textarea', rows: 8, required: true, value: '' }],
      onSubmit: async () => {},
    }).catch(() => null);
    if (!form) return;
    try {
      const parsed = JSON.parse(String(form.payload));
      const rawItems: unknown[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
      const items = rawItems.filter((x): x is Issue => Boolean(x && typeof x === 'object' && typeof (x as Issue).title === 'string')).map((x) => ({
        ...x,
        providerId: x.providerId || 'offline-export', providerKind: x.providerKind || 'github',
        key: x.key || `offline-${x.number ?? ''}`,
      }));
      if (!items.length) throw new Error('No issue objects were found in the pasted export.');
      setOfflineIssues(items);
      setOfflineIssue(items[0]);
      selectIssueKey(null);
      setDetail(null);
      s.toast('success', 'Issue export imported', `${items.length} issue(s) available for offline review.`);
    } catch (err) { s.toast('error', 'Import failed', errMsg(err)); }
  };

  const issueCommandRef = useRef<Record<string, () => void>>({});
  issueCommandRef.current = {
    refresh: () => { void loadIssues(); if (selectedKey) void loadDetail(selectedKey, true); },
    newIssue: () => s.openCustomModal('issue-create', { providerId, project: project.trim() }),
    focusSearch: () => searchInputRef.current?.focus(),
    toggleFilters: () => setFiltersOpen((v) => !v),
    clearFilters: () => clearIssueFilters(),
    refreshSelected: () => { if (selectedKey) void loadDetail(selectedKey); },
    closeSelected: () => { if (issue && issue.state === 'open' && busy === '') void closeOrReopen('closed', 'completed'); },
    reopenSelected: () => { if (issue && issue.state !== 'open' && busy === '') void closeOrReopen('open', 'reopened'); },
    updateStatusSelected: () => { if (issue && busy === '') void updateStatus(issue); },
    exportIssues: () => void exportOfflineIssues(),
    importIssues: () => void importOfflineIssues(),
  };
  useEffect(() => {
    const onCommand = (e: Event): void => {
      const cmd = (e as CustomEvent<{ command?: string }>).detail?.command;
      if (cmd) issueCommandRef.current[cmd]?.();
    };
    window.addEventListener('atlas:issue-command', onCommand);
    return () => window.removeEventListener('atlas:issue-command', onCommand);
  }, []);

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

  const issueTabs: [string, string][] = [
    ['involved', 'Involved'], ['assigned', 'Assigned'], ['created', 'Created'], ['mentioned', 'Mentioned'],
    ['review-requested', 'Review requested'], ['all', 'All'],
  ];

  return (
    <div className="split-page">
      <div className="split-left">
        <div className="subview-top u-wrap-wrap u-gap-6">
          <CircleDot size={17} color="var(--accent)" /><b className="u-fs-13-5">Issues</b><span className="grow" />
          <button className="mini-btn" title="Open Repositories & Groups" onClick={() => s.newTab('repo-management')}><FolderGit2 size={12} /> Repositories</button>
          {supportsProviderNotifications && (
            <>
              <button className="mini-btn" title="Show provider notifications and mentions" onClick={() => setNotificationsOpen((v) => !v)}>
                <MessageSquare size={12} /> Notifications{notifications.filter((n) => n.unread).length ? ` (${notifications.filter((n) => n.unread).length})` : ''}
              </button>
              <button className="mini-btn" title="Mark provider notifications as read" onClick={() => void markAllNotificationsRead()}>Mark notifications read</button>
            </>
          )}
          <button className="mini-btn" title="Copy loaded issues as JSON for offline review/reporting" onClick={() => void exportOfflineIssues()}><Copy size={12} /> Export</button>
          <button className="mini-btn" title="Import an issue JSON export for offline review" onClick={() => void importOfflineIssues()}><Upload size={12} /> Import</button>
          <button className="mini-btn accent" onClick={() => s.openCustomModal('issue-create', { providerId, project: project.trim() })}><Plus size={12} /> New Issue</button>
          <button className="icon-btn sm" title="Refresh issues" disabled={loading} onClick={() => { setDebouncedProject(project.trim()); void loadIssues(); }}><RefreshCw size={14} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="u-p-8-10 u-bb-1-solid-border u-d-flex u-fd-column u-gap-7">
          <select className="select sm" value={providerId} onChange={(e) => { setProviderId(e.target.value); setIssues([]); issuesRef.current = []; selectIssueKey(null); setDetail(null); setProject(''); setDebouncedProject(''); }}>
            {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          <Field label="Project / repository" hint={hint}>
            <div className="row"><input className="input sm" value={project} onChange={(e) => setProject(e.target.value)} placeholder={hint} onKeyDown={(e) => { if (e.key === 'Enter') { setDebouncedProject(project.trim()); void loadIssues(); } }} /><button className="btn sm" onClick={() => { setDebouncedProject(project.trim()); void loadIssues(); }}>Load</button></div>
          </Field>
          <div className="segmented u-wrap-wrap">
            {issueTabs.map(([id, label]) => (
              <button key={id} className={tabFilter === id ? 'active' : ''} onClick={() => setTabFilter(id)}>{label}</button>
            ))}
          </div>
          <div className="row u-wrap-wrap">
            <div className="commit-search u-flex-1 u-h-29">
              <Search size={12} color="var(--text-4)" />
              <input ref={searchInputRef} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search issues… (GitHub qualifiers: label:, assignee:, is:closed, mentions:)" onKeyDown={(e) => { if (e.key === 'Enter') setQuery(search.trim()); }} className="u-w-100pct" />
              {search && <button title="Clear search" className="icon-btn xs" onClick={() => { setSearch(''); setQuery(''); }}><X size={12} /></button>}
            </div>
            <div className="segmented">
              {([['open', 'Open'], ['closed', 'Closed'], ['all', 'All']] as const).map(([st, label]) => (
                <button key={st} className={stateFilter === st ? 'active' : ''} onClick={() => setStateFilter(st)}>{label}</button>
              ))}
            </div>
          </div>
          <div className="row u-wrap-wrap u-gap-6">
            <select className="select sm u-flex-1" value={activeSavedId} onChange={(e) => {
              const id = e.target.value;
              const found = savedIssueSearches.find((x) => x.id === id);
              if (found) applyIssueSavedSearch(found);
              else setActiveSavedId('');
            }} title="Saved issue views">
              <option value="">Saved issue views…</option>
              {savedIssueSearches.map((sv) => <option key={sv.id} value={sv.id}>{sv.name}{sv.isDefault ? ' (default)' : ''}</option>)}
            </select>
            <button className="mini-btn" onClick={() => void saveCurrentIssueSearch()} title="Save the current issue filters, view and search"><Plus size={12} /> Save view</button>
            {activeSavedId && <button className="mini-btn" onClick={() => void deleteIssueSavedSearch(activeSavedId)}><X size={12} /> Delete view</button>}
          </div>
          {notificationsOpen && supportsProviderNotifications && (
            <div className="detail-box" style={{ maxHeight: 220, overflow: 'auto' }}>
              <div className="row u-mb-4">
                <b className="u-fs-12">{provider?.label ?? 'Provider'} notifications & mentions</b>
                <span className="grow" />
                {notificationsLoading && <Spinner size={12} />}
                <button className="mini-btn" onClick={() => void loadNotifications()}><RefreshCw size={11} /> Refresh</button>
              </div>
              {!notificationsLoading && notifications.length === 0 && <div className="field-hint">No notifications returned for this GitHub account.</div>}
              {notifications.map((n) => (
                <div key={n.id} className="list-row">
                  <span className={`pr-check-dot ${n.unread ? 'pending' : 'success'}`} title={n.unread ? 'unread' : 'read'} />
                  <div className="lrm">
                    <div className="lrt">
                      {n.url ? <button type="button" className="link-btn" onClick={() => void window.atlas.app.openExternalUrl(n.url!)}>{n.title || n.subjectUrl || n.id}</button> : (n.title || n.id)}
                    </div>
                    <div className="lrs">
                      {n.repoFullName ? `${n.repoFullName} · ` : ''}{n.type}{n.reason ? ` · ${n.reason}` : ''}{n.updatedAt ? ` · ${relativeTime(n.updatedAt)}` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="row u-wrap-wrap u-gap-6">
            <select className="select sm" value={sort} onChange={(e) => setSort(e.target.value as 'updated' | 'created' | 'comments' | 'popularity')} title="Sort issues">
              <option value="updated">Recently updated</option>
              <option value="created">Newest</option>
              <option value="comments">Most comments</option>
              <option value="popularity">Popularity</option>
            </select>
            <button className="icon-btn sm" title={`Sort ${sortDir === 'asc' ? 'ascending' : 'descending'}`} onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}>{sortDir === 'asc' ? '↑' : '↓'}</button>
            <button className={`mini-btn ${filtersOpen ? 'accent' : ''}`} onClick={() => setFiltersOpen((v) => !v)}><Filter size={12} /> Filters{activeFilterCount ? ` (${activeFilterCount})` : ''}</button>
            {activeFilterCount > 0 && <button className="mini-btn" onClick={clearIssueFilters}><X size={12} /> Clear</button>}
          </div>
          {filtersOpen && (
            <div className="pr-filter-grid">
              <input className="input sm" value={typeof filters.author === 'string' ? filters.author : ''} onChange={(e) => patchIssueFilter({ author: e.target.value })} placeholder="Author" title="Filter by author (GitHub: author:)" />
              <input className="input sm" value={typeof filters.assignee === 'string' ? filters.assignee : ''} onChange={(e) => patchIssueFilter({ assignee: e.target.value })} placeholder="Assignee" title="Filter by assignee (GitHub: assignee:)" />
              <input className="input sm" value={typeof filters.label === 'string' ? filters.label : ''} onChange={(e) => patchIssueFilter({ label: e.target.value })} placeholder="Label" title="Filter by label" />
              <input className="input sm" value={typeof filters.milestone === 'string' ? filters.milestone : ''} onChange={(e) => patchIssueFilter({ milestone: e.target.value })} placeholder="Milestone" title="Filter by milestone" />
              <input className="input sm" value={typeof filters.mentioned === 'string' ? filters.mentioned : ''} onChange={(e) => patchIssueFilter({ mentioned: e.target.value })} placeholder="Mentions" title="Filter by mentioned user (GitHub: mentions:)" />
              <input className="input sm" value={typeof filters.reviewRequested === 'string' ? filters.reviewRequested : ''} onChange={(e) => patchIssueFilter({ reviewRequested: e.target.value || undefined })} placeholder="Review requested (@me or login)" title="Filter by review requested" />
              <CheckBox label="No labels" checked={Boolean(filters.noLabel)} onChange={(v) => patchIssueFilter({ noLabel: v ? true : undefined })} />
            </div>
          )}
        </div>
        <div className="split-list">
          {loading && <div className="row u-p-12"><Spinner size={15} /> Loading issues from {provider?.label}…</div>}
          {error && !loading && <div className="notice warn"><AlertTriangle size={15} /><span><b>Could not load issues.</b><br />{error}</span></div>}
          {!loading && !error && issues.length === 0 && (
            <EmptyState icon={<Inbox size={22} />} title="No issues found" actions={<button className="btn sm" onClick={() => void loadIssues()}><RefreshCw size={13} /> Refresh</button>}>
              {provider?.kind === 'trello' ? 'No cards matched. Enter a board id (shown in the board URL) to load a specific board, or clear filters.' : 'Adjust the project, tab, state, filters or search qualifiers. GitHub supports full issue search qualifiers.'}
            </EmptyState>
          )}
          {offlineIssues.map((is, index) => (
            <button key={`offline-${is.id}-${index}`} className={`pr-row ${offlineIssue?.id === is.id ? 'active' : ''}`} onClick={() => { selectIssueKey(null); setDetail(null); setOfflineIssue(is); }}>
              <CircleDot size={16} className="pr-icon closed" />
              <span className="pr-main">
                <span className="pr-title">{is.title}</span>
                <span className="pr-sub">
                  <span className="badge amber">offline</span>
                  <span className="mono">{is.key}</span><StatusPill status={is.state || 'open'} />
                  {is.project && <span>{is.project}</span>}
                  {is.assignee && <span>assigned to {is.assignee}</span>}
                </span>
              </span>
            </button>
          ))}
          {issues.map((is) => (
            <button key={is.id} className={`pr-row ${selectedKey === is.key ? 'active' : ''}`} onClick={() => { setOfflineIssue(null); selectIssueKey(is.key); setDetail(null); setIssuePinned(false); }}>
              {is.state === 'open' ? <CircleDot size={16} className="pr-icon" /> : <Check size={16} className="pr-icon closed" />}
              <span className="pr-main">
                <span className="pr-title">{is.title}</span>
                <span className="pr-sub">
                  <span className="mono">{is.key}</span><StatusPill status={is.state} />
                  {is.state === 'closed' && is.stateReason && <span className="badge">{is.stateReason.replace(/_/g, ' ')}</span>}
                  {is.issueType?.name && <span className="badge blue">{is.issueType.name}</span>}
                  {is.locked && <span className="badge amber">locked</span>}
                  {is.project && <span><Globe size={11} /> {is.project}</span>}
                  {is.assignee && <span>assigned to {is.assignee}</span>}
                  {(is.labels ?? []).slice(0, 3).map((l) => <span key={l} className="badge purple">{l}</span>)}
                  <span>{relativeTime(is.updatedAt)}</span>
                </span>
              </span>
            </button>
          ))}
          {hasMore && !loading && (
            <button className="btn sm u-mt-4" disabled={loadingMore} onClick={() => void loadIssues(false, true)}>
              {loadingMore ? <><Spinner size={13} /> Loading more…</> : 'Load more issues'}
            </button>
          )}
        </div>
      </div>
      <div className="split-right">
        <div className="detail-pane">
          {!selectedKey && !offlineIssue && <EmptyState icon={<CircleDot size={26} />} title={issues.length ? 'Select an issue' : 'Issue details'}>{String(initialData.title ?? '') || (issues.length ? 'Choose an issue from the list to see its description, comments, timeline, dependencies and actions.' : `Choose a provider and project on the left to load issues from ${provider?.label ?? 'your issue tracker'}.`)}</EmptyState>}
          {!selectedKey && offlineIssue && (
            <>
              <div className="row u-ai-flex-start u-mb-6">
                <div className="grow">
                  <h2 className="u-mb-4">{offlineIssue.title}</h2>
                  <div className="detail-meta">
                    <span className="badge amber">offline export snapshot</span>
                    <span className="mono badge">{offlineIssue.key}</span>
                    <StatusPill status={offlineIssue.state || 'open'} />
                    {offlineIssue.status && <span className="badge blue">{offlineIssue.status}</span>}
                    {offlineIssue.author && <span>by {offlineIssue.author}</span>}
                  </div>
                </div>
                <button className="mini-btn" onClick={() => setOfflineIssue(null)}><X size={12} /> Close offline view</button>
              </div>
              <div className="detail-box">
                <h3>Details</h3>
                <div className="kv-grid">
                  <div className="kv-label">Status</div><div>{offlineIssue.status || offlineIssue.state}</div>
                  <div className="kv-label">Assignee(s)</div><div>{(offlineIssue.assignees && offlineIssue.assignees.length ? offlineIssue.assignees : offlineIssue.assignee ? [offlineIssue.assignee] : []).join(', ') || 'Unassigned'}</div>
                  <div className="kv-label">Labels</div><div>{(offlineIssue.labels ?? []).join(', ') || 'None'}</div>
                  <div className="kv-label">Project</div><div>{offlineIssue.project || 'Unknown'}</div>
                  <div className="kv-label">Updated</div><div>{offlineIssue.updatedAt ? relativeTime(offlineIssue.updatedAt) : 'Unknown'}</div>
                </div>
              </div>
              <div className="detail-box">
                <h3>Description (offline snapshot)</h3>
                <MarkdownView text={offlineIssue.description} emptyText="No description in this export." />
              </div>
              {offlineIssue.url && <button className="btn sm" onClick={() => void window.atlas.app.openExternalUrl(offlineIssue.url)}><ExternalLink size={12} /> Open on provider</button>}
            </>
          )}
          {selectedKey && (
            <div className="detail-nav-row">
              <button className="mini-btn" title="Back to the issue list" onClick={backToIssueList}><ArrowLeft size={12} /> Issues</button>
              <button className="mini-btn" title="Open Repositories & Groups" onClick={() => s.newTab('repo-management')}><FolderGit2 size={12} /> Repositories</button>
            </div>
          )}
          {selectedKey && detailLoading && !issue && <div className="empty-state"><Spinner size={22} /><p>Loading issue…</p></div>}
          {selectedKey && detailError && <div className="notice warn"><AlertTriangle size={14} /><span><b>Some issue details could not be loaded.</b><br />{detailError}</span></div>}
          {issue && (
            <>
              <div className="row u-ai-flex-start u-mb-6">
                <div className="grow">
                  <h2 className="u-mb-4">{issue.title}</h2>
                  <div className="detail-meta u-mb-0">
                    <span className="mono badge">{issue.key}</span>
                    <StatusPill status={issue.state} />
                    {issue.stateReason && <span className="badge">{issue.stateReason.replace(/_/g, ' ')}</span>}
                    <span className="badge blue">{issue.status}</span>
                    {issue.issueType?.name && <span className="badge purple">type: {issue.issueType.name}</span>}
                    {issue.locked && <span className="badge amber">locked</span>}
                    {isGithubIssue && issue.subscribed && <span className="badge green">subscribed</span>}
                    {issue.project && <span>{issue.project}</span>}
                    <span>{provider?.label}</span>
                  </div>
                </div>
                <button className="icon-btn sm" title="Refresh issue" onClick={() => selectedKey && void loadDetail(selectedKey)}><RefreshCw size={14} /></button>
                <button className="mini-btn" onClick={() => { void window.atlas.app.openExternalUrl(issue.url); }}><ExternalLink size={12} /> Open</button>
              </div>
              <div className="detail-actions u-wrap-wrap">
                <button className="btn sm" disabled={busy !== ''} onClick={() => void editIssue()}>Edit issue</button>
                <button className="btn sm" disabled={busy !== ''} onClick={() => s.openCustomModal('issue-manage', {
                  providerId, project: issueRepo(), issueNumber: issue.number, issueKey: issue.key,
                  assignees: issue.assignees ?? (issue.assignee ? [issue.assignee] : []), labels: issue.labels ?? [],
                  milestone: issue.milestone ?? '', issueTypeId: issue.issueType?.id ?? '', projects: issue.projects ?? [],
                })}>Manage metadata</button>
                {issue.state === 'open' ? (
                  <>
                    <button className="btn success sm" disabled={busy !== ''} onClick={() => void closeOrReopen('closed', 'completed')}>Close as completed</button>
                    <button className="btn sm" disabled={busy !== ''} onClick={() => void closeOrReopen('closed', 'not_planned')}>Close as not planned</button>
                  </>
                ) : (
                  <button className="btn primary sm" disabled={busy !== ''} onClick={() => void closeOrReopen('open', 'reopened')}>Reopen</button>
                )}
                {supportsIssueSubscription && (
                  <button className="btn sm" disabled={busy !== ''} onClick={() => void toggleSubscription()}>{issue.subscribed ? 'Unsubscribe' : 'Subscribe / watch'}</button>
                )}
                {isGithubIssue && (
                  <>
                    <button className="btn sm" disabled={busy !== ''} onClick={() => void toggleLock()}>{issue.locked ? 'Unlock conversation' : 'Lock conversation'}</button>
                    <button className="btn sm" disabled={busy !== ''} onClick={() => void togglePin()}>{issuePinned ? 'Unpin issue' : 'Pin issue'}</button>
                    <button className="btn sm" disabled={busy !== ''} onClick={() => void transferIssue()}>Transfer issue…</button>
                    <button className="mini-btn" onClick={() => void markIssueReadState(true)}>Mark read</button>
                    <button className="mini-btn" onClick={() => void markIssueReadState(false)}>Mark unread</button>
                  </>
                )}
                {!isGithubIssue && <button className="btn sm" onClick={() => void updateStatus(issue)}><RefreshCw size={13} /> Update status…</button>}
                <button className="mini-btn" title="Copy issue key" onClick={async () => { await window.atlas.app.clipboardWrite(issue.key); s.toast('success', 'Copied issue key', issue.key); }}><Copy size={12} /> {issue.key}</button>
              </div>
              <div className="detail-box">
                <h3>Details</h3>
                <div className="kv-grid">
                  <div className="kv-label">Status</div><div>{issue.status} <span className="dim">({issue.state}{issue.stateReason ? ` · ${issue.stateReason.replace(/_/g, ' ')}` : ''})</span></div>
                  <div className="kv-label">Issue type</div><div>{issue.issueType?.name ? <span className="badge">{issue.issueType.name}</span> : <span className="dim">None</span>}</div>
                  <div className="kv-label">Assignee{(issue.assignees ?? []).length > 1 ? 's' : ''}</div><div>{(issue.assignees && issue.assignees.length ? issue.assignees : issue.assignee ? [issue.assignee] : []).join(', ') || <span className="dim">Unassigned</span>}</div>
                  <div className="kv-label">Reporter / author</div><div>{issue.author || <span className="dim">Unknown</span>}</div>
                  <div className="kv-label">Labels</div><div>{issue.labels && issue.labels.length ? issue.labels.map((l) => <span key={l} className="badge purple u-mr-4">{l}</span>) : <span className="dim">None</span>}</div>
                  <div className="kv-label">Milestone</div><div>{issue.milestone || <span className="dim">None</span>}</div>
                  <div className="kv-label">Projects</div><div>{(issue.projects ?? []).length ? (issue.projects ?? []).map((p) => <span key={p.id} className="badge blue u-mr-4">{p.name}</span>) : <span className="dim">None</span>}</div>
                  <div className="kv-label">Subscription</div><div>{issue.subscribed ? 'Subscribed' : 'Not subscribed'}{issue.ignored ? ' (ignored)' : ''}{issue.notificationThreadId ? ` · thread ${issue.notificationThreadId}` : ''}{issue.notificationRead !== undefined ? ` · ${issue.notificationRead ? 'read' : 'unread'}` : ''}</div>
                  <div className="kv-label">Created</div><div>{formatDate(issue.createdAt, s.prefs.dateTimeFormat)}</div>
                  <div className="kv-label">Updated</div><div>{formatDate(issue.updatedAt, s.prefs.dateTimeFormat)} <span className="dim">({relativeTime(issue.updatedAt)})</span></div>
                </div>
              </div>
              <div className="detail-box">
                <h3>Description</h3>
                <MarkdownView text={issue.description} emptyText="No description provided." onToggleTask={(next) => void toggleIssueTask(next)} />
              </div>
              {(issue.attachments ?? []).length > 0 && (
                <div className="detail-box">
                  <h3><Paperclip size={13} /> Attachments ({(issue.attachments ?? []).length})</h3>
                  {(issue.attachments ?? []).map((att, idx) => (
                    <div key={`${att.id ?? att.url}-${idx}`} className="list-row">
                      <span className="badge blue">file</span>
                      <div className="lrm">
                        <div className="lrt">
                          <button type="button" className="link-btn" onClick={() => void window.atlas.app.openExternalUrl(att.url)}>{att.name || 'Attachment'}</button>
                        </div>
                        <div className="lrs">{att.mimeType ? `${att.mimeType}` : 'attachment'}{att.size ? ` · ${Math.max(1, Math.round(att.size / 1024))} KB` : ''}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="detail-box">
                <h3><GitBranch size={13} /> Development</h3>
                <div className="row wrap u-gap-6 u-mb-8">
                  <button className="btn sm" onClick={() => void branchFromIssue(issue)}><GitBranch size={13} /> Create branch from issue</button>
                  <input className="input sm u-flex-1" value={prLinkInput} onChange={(e) => setPrLinkInput(e.target.value)} placeholder="Link pull request: number or URL" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void linkPullRequest(); } }} />
                  <button className="btn sm" disabled={!prLinkInput.trim() || busy !== ''} onClick={() => void linkPullRequest()}>Link PR</button>
                </div>
                {issueBranchLinks.length > 0 && (
                  <div className="u-mb-8">
                    <div className="field-hint u-mb-4">Branches created from this issue ({(issueBranchLinks).length})</div>
                    {issueBranchLinks.map((link, idx) => (
                      <div key={`${link.repoPath}-${link.branch}-${idx}`} className="list-row">
                        <span className="badge blue"><GitBranch size={11} /> {link.branch}</span>
                        <div className="lrm">
                          <div className="lrt">{link.repoName || link.repoPath}</div>
                          <div className="lrs">{relativeTime(link.createdAt)} · {link.repoPath}</div>
                        </div>
                        <button type="button" className="mini-btn u-mr-4" onClick={async () => { await window.atlas.app.clipboardWrite(link.branch); s.toast('success', 'Branch copied', link.branch); }}>Copy</button>
                        <button type="button" className="mini-btn" onClick={() => void s.openRepo(link.repoPath)}>Open repo</button>
                      </div>
                    ))}
                  </div>
                )}
                {(issue.linkedPullRequests ?? []).length === 0 ? <div className="field-hint">No linked pull requests detected. Linking adds "Closes {issue.key}" to the PR description.</div> : (
                  (issue.linkedPullRequests ?? []).map((pr) => (
                    <div key={`${pr.repoFullName}#${pr.number}`} className="list-row">
                      <span className="badge purple">PR</span>
                      <div className="lrm"><div className="lrt">{pr.url ? <button type="button" className="link-btn" onClick={() => void window.atlas.app.openExternalUrl(pr.url!)}>{pr.repoFullName}#{pr.number}</button> : `${pr.repoFullName}#${pr.number}`}{pr.title ? ` — ${pr.title}` : ''}</div></div>
                    </div>
                  ))
                )}
                <div className="field-hint u-mt-4">Branch names containing <code>{issue.key.toLowerCase().replace(/[^a-z0-9]/g, '')}</code> help GitHub associate branches and commits with this issue.</div>
              </div>
              <div className="detail-box">
                <h3><CircleDot size={13} /> Sub-issues {issue.subIssuesSummary ? `(${issue.subIssuesSummary.completed}/${issue.subIssuesSummary.total} completed)` : ''}</h3>
                {issue.parentIssue && (
                  <div className="row u-gap-6 u-mb-6">
                    <span className="field-hint">Parent issue:</span>
                    {issue.parentIssue.url ? <button type="button" className="link-btn" onClick={() => void window.atlas.app.openExternalUrl(issue.parentIssue!.url!)}>{issue.parentIssue.repoFullName}#{issue.parentIssue.number}</button> : <span>{issue.parentIssue.repoFullName}#{issue.parentIssue.number}</span>}
                    {issue.parentIssue.title && <span className="dim">{issue.parentIssue.title}</span>}
                  </div>
                )}
                {(issue.subIssues ?? []).map((ref) => (
                  <div key={`${ref.repoFullName}#${ref.number}`} className="list-row">
                    <span className={`badge ${ref.state === 'closed' ? 'green' : 'blue'}`}>{ref.state || 'issue'}</span>
                    <div className="lrm"><div className="lrt">{ref.url ? <button type="button" className="link-btn" onClick={() => void window.atlas.app.openExternalUrl(ref.url!)}>{ref.repoFullName}#{ref.number}</button> : `${ref.repoFullName}#${ref.number}`}{ref.title ? ` — ${ref.title}` : ''}</div></div>
                    <button type="button" className="mini-btn" onClick={() => void removeSubIssue(ref)}>Remove</button>
                  </div>
                ))}
                {(issue.subIssues ?? []).length === 0 && <div className="field-hint u-mb-6">No sub-issues yet.</div>}
                <div className="row u-gap-4">
                  <input className="input sm u-flex-1" value={subIssueInput} onChange={(e) => setSubIssueInput(e.target.value)} placeholder="Add sub-issue: #12 or owner/repo#12" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addSubIssue(); } }} />
                  <button className="btn sm" disabled={!subIssueInput.trim() || busy !== ''} onClick={() => void addSubIssue()}><Plus size={12} /> Add sub-issue</button>
                </div>
              </div>
              <div className="detail-box">
                <h3><Lock size={13} /> Dependencies</h3>
                <div className="field-hint u-mb-4">Blocked by</div>
                {(issue.blockedBy ?? []).length === 0 && <div className="field-hint u-mb-6">Not blocked by any issue.</div>}
                {(issue.blockedBy ?? []).map((ref) => (
                  <div key={`${ref.repoFullName}#${ref.number}`} className="list-row">
                    <span className={`badge ${ref.state === 'closed' ? 'green' : 'amber'}`}>{ref.state || 'issue'}</span>
                    <div className="lrm"><div className="lrt">{ref.url ? <button type="button" className="link-btn" onClick={() => void window.atlas.app.openExternalUrl(ref.url!)}>{ref.repoFullName}#{ref.number}</button> : `${ref.repoFullName}#${ref.number}`}{ref.title ? ` — ${ref.title}` : ''}</div></div>
                    <button type="button" className="mini-btn" onClick={() => void removeDependency(ref)}>Remove</button>
                  </div>
                ))}
                <div className="row u-gap-4 u-mt-4 u-mb-8">
                  <input className="input sm u-flex-1" value={dependencyInput} onChange={(e) => setDependencyInput(e.target.value)} placeholder="Blocked by issue: #12 or owner/repo#12" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addDependency(); } }} />
                  <button className="btn sm" disabled={!dependencyInput.trim() || busy !== ''} onClick={() => void addDependency()}><Plus size={12} /> Add blocker</button>
                </div>
                <div className="field-hint u-mb-4">Blocking</div>
                {(issue.blocking ?? []).length === 0 ? <div className="field-hint">Not blocking any issue.</div> : (issue.blocking ?? []).map((ref) => (
                  <div key={`${ref.repoFullName}#${ref.number}`} className="list-row">
                    <span className={`badge ${ref.state === 'closed' ? 'green' : 'blue'}`}>{ref.state || 'issue'}</span>
                    <div className="lrm"><div className="lrt">{ref.url ? <button type="button" className="link-btn" onClick={() => void window.atlas.app.openExternalUrl(ref.url!)}>{ref.repoFullName}#{ref.number}</button> : `${ref.repoFullName}#${ref.number}`}{ref.title ? ` — ${ref.title}` : ''}</div></div>
                  </div>
                ))}
              </div>
              {(issue.timeline ?? []).length > 0 && (
                <div className="detail-box">
                  <h3><Clock size={13} /> Timeline / cross-references ({(issue.timeline ?? []).length})</h3>
                  <div className="pr-timeline">
                    {(issue.timeline ?? []).map((item) => (
                      <div key={item.id} className="pr-timeline-row">
                        <span className="pr-timeline-dot" />
                        <div className="grow">
                          <div className="u-fs-12"><b>{item.actor || 'system'}</b> {timelineSummary(item)} <span className="dim u-fs-11">{relativeTime(item.createdAt)}</span></div>
                          {item.body && <div className="lrs u-mt-2"><MarkdownView text={item.body} /></div>}
                          {item.sourceUrl && <button type="button" className="link-btn u-fs-11" onClick={() => void window.atlas.app.openExternalUrl(item.sourceUrl!)}>{item.sourceRepo ? `${item.sourceRepo}#${item.sourceNumber}` : 'open reference'}</button>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="detail-box">
                <h3><MessageSquare size={13} /> Conversation ({(issue.comments ?? []).length}{(issue.commentsHasMore ?? false) ? '+' : ''} comment{((issue.comments ?? []).length === 1 && !issue.commentsHasMore) ? '' : 's'})</h3>
                {(issue.comments ?? []).length === 0 && <div className="dim u-fs-12-5 u-mb-8">No comments yet.</div>}
                {(issue.comments ?? []).map((c) => (
                  <div key={c.id} className="comment">
                    <Avatar name={c.author} size="sm" />
                    <div className="cm-main">
                      <div className="cm-head"><b>{c.author}</b><span>{relativeTime(c.createdAt)}</span></div>
                      {editingCommentId === String(c.id) ? (
                        <div className="stack sm u-mt-4">
                          <MarkdownComposer
                            value={editCommentBody} onChange={setEditCommentBody} rows={3}
                            providerId={providerId} repoFullName={issueRepo()}
                            issueKey={issueCommentKey(issue)} mentions={issueMentionNames}
                            placeholder="Edit comment (Markdown supported)"
                          />
                          <div className="row u-gap-4">
                            <button type="button" className="btn primary sm" disabled={busy !== '' || !editCommentBody.trim()} onClick={() => void saveIssueCommentEdit(c.id)}>Save</button>
                            <button type="button" className="btn sm" onClick={() => { setEditingCommentId(null); setEditCommentBody(''); }}>Cancel</button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="cm-body"><MarkdownView text={c.body} /></div>
                          <div className="row wrap u-gap-4 u-mt-4">
                            {supportsIssueReactions && REACTION_OPTIONS.slice(0, 4).map((opt) => (
                              <button key={opt.content} type="button" className="mini-btn" title={`React ${opt.content}`} onClick={() => void reactToIssueComment(c.id, opt.content)}>{opt.emoji}</button>
                            ))}
                            {(c.reactions ?? []).filter((r) => r.count > 0).map((r) => <span key={r.content} className="badge">{reactionEmoji(r.content)} {r.count}</span>)}
                            <span className="grow" />
                            <button type="button" className="link-btn u-fs-11" onClick={() => { setEditingCommentId(String(c.id)); setEditCommentBody(c.body); }}>Edit</button>
                            <button type="button" className="link-btn u-fs-11 danger-text" disabled={busy !== ''} onClick={() => void deleteIssueComment(c.id)}>Delete</button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                ))}
                {issue.commentsHasMore && (
                  <button type="button" className="btn sm u-mb-8" disabled={commentsLoadingMore} onClick={() => void loadMoreComments()}>
                    {commentsLoadingMore ? <><Spinner size={12} /> Loading more comments…</> : 'Load more comments'}
                  </button>
                )}
                <div className="stack sm u-mt-10">
                  <MarkdownComposer
                    value={comment} onChange={setComment} rows={3}
                    providerId={providerId} repoFullName={issueRepo()}
                    issueKey={issueCommentKey(issue)} mentions={issueMentionNames}
                    placeholder="Write a comment / reply… (Markdown, @mentions and attachments supported)"
                  />
                  <div className="row"><span className="grow" /><button className="btn primary sm" disabled={!comment.trim() || busy !== ''} onClick={() => void submitComment()}>{busy === 'comment' ? <Spinner size={12} /> : <Send size={13} />} Comment</button></div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
