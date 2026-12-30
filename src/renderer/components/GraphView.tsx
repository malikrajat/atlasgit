import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Cloud,
  Columns3,
  Copy,
  Filter,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Tag,
  Info,
  PencilLine,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { useApp, shortSha } from '../store';
import { GRAPH_PALETTE, hashColor, layoutGraph, markHead } from '../../shared/graph';
import type { GraphCommit, RefDecoration, RepoSnapshot, TagInfo } from '../../shared/types';
import { formatDate, relativeTime } from '../utils/format';
import {
  checkoutBranchAction,
  cherryPickAction,
  createBranchAction,
  createPatchAction,
  createPullRequestFromBranch,
  createReleaseAction,
  createTagAction,
  createWorktreeAction,
  deleteBranchAction,
  deleteTagAction,
  dropCommitAction,
  explainAction,
  explainCommitsAction,
  mergeBranchAction,
  openInteractiveRebase,
  rebaseOntoAction,
  recomposeCommitsAction,
  refreshActiveRepo,
  renameBranchAction,
  resetAction,
  restorePathsAction,
  revertCommitAction,
  setUpstreamAction,
  stashWithAiMessageAction,
} from '../actions';
import type { ContextItem } from './ContextMenu';
import { Avatar, Spinner } from './ui';
import { t } from '../i18n';

function laneX(lane: number): number {
  return 18 + lane * 18;
}

function refColor(deco: RefDecoration): string {
  return GRAPH_PALETTE[hashColor(deco.colorSeed || deco.name, GRAPH_PALETTE.length)];
}

export function GraphView({ repoPath, snap }: { repoPath: string; snap: RepoSnapshot }) {
  const s = useApp();
  const prefs = s.prefs.graph;
  const graph = s.graphs[repoPath];
  const loading = Boolean(s.graphLoading[repoPath]);
  const activeTabId = s.activeTabId;
  const selection = s.selections[activeTabId] ?? { kind: 'wip' as const };

  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(600);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchIndex, setSearchIndex] = useState(0);
  const [filterOpen, setFilterOpen] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [solo, setSolo] = useState<string | null>(null);
  const [hiddenLocal, setHiddenLocal] = useState<Set<string>>(new Set());
  const [hiddenRemote, setHiddenRemote] = useState<Set<string>>(new Set());
  const [hideStash, setHideStash] = useState(false);
  const [hideTags, setHideTags] = useState(false);
  const [selectedShas, setSelectedShas] = useState<string[]>([]);
  const anchorRef = useRef<string | null>(null);
  const [colWidths, setColWidths] = useState(prefs.columnWidths);
  const dragRef = useRef<{ col: keyof typeof colWidths; startX: number; startW: number } | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    setColWidths(prefs.columnWidths);
  }, [prefs.columnWidths]);

  useEffect(() => () => {
    cleanupDragRef.current?.();
    if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
  }, []);

  useEffect(() => {
    setSolo(null); setHiddenLocal(new Set()); setHiddenRemote(new Set()); setHideStash(false); setHideTags(false); setSearchQuery(''); setSearchIndex(0);
    setSelectedShas([]); anchorRef.current = null;
  }, [repoPath]);

  // History rewrites (e.g. AI recompose) keep old commits reachable through stash snapshots; drop any
  // stale multi-selection so the toolbar cannot act on pre-rewrite commit SHAs.
  useEffect(() => {
    const clear = (): void => { setSelectedShas([]); anchorRef.current = null; };
    window.addEventListener('atlas:clear-commit-selection', clear);
    return () => window.removeEventListener('atlas:clear-commit-selection', clear);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight || 600));
    ro.observe(el);
    setViewportH(el.clientHeight || 600);
    return () => ro.disconnect();
  }, [graph !== undefined]);

  useEffect(() => {
    const focus = (): void => {
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    const onSolo = (e: Event): void => {
      const d = (e as CustomEvent<{ repoPath: string; branch: string | null }>).detail;
      if (d.repoPath.toLowerCase() !== repoPath.toLowerCase()) return;
      setSolo((cur) => (d.branch && cur === d.branch ? null : d.branch));
      setHiddenLocal(new Set()); setHiddenRemote(new Set());
    };
    const onHide = (e: Event): void => {
      const d = (e as CustomEvent<{ repoPath: string; kind: string; hide?: boolean }>).detail;
      if (d.repoPath.toLowerCase() !== repoPath.toLowerCase()) return;
      setSolo(null);
      const locals = snap.branches.filter((b) => !b.isRemote).map((b) => b.name);
      const remotes = snap.branches.filter((b) => b.isRemote).map((b) => b.name);
      if (d.kind === 'local') setHiddenLocal(new Set(locals));
      else if (d.kind === 'remote') setHiddenRemote(new Set(remotes));
      else if (d.kind === 'stash') setHideStash(true);
      else if (d.kind === 'tag') setHideTags(true);
    };
    window.addEventListener('atlas:focus-commit-search', focus);
    window.addEventListener('atlas:solo-branch', onSolo);
    window.addEventListener('atlas:hide-branches', onHide);
    return () => {
      window.removeEventListener('atlas:focus-commit-search', focus);
      window.removeEventListener('atlas:solo-branch', onSolo);
      window.removeEventListener('atlas:hide-branches', onHide);
    };
  }, [repoPath, snap.branches]);

  const commits = graph?.commits ?? [];
  const totalLoaded = graph?.totalLoaded ?? 0;
  const headSha = graph?.headSha;

  const visible = useMemo(() => {
    if (!commits.length) return [];
    const parentBySha = new Map(commits.map((c) => [c.sha, c.parents]));
    const reachable = new Set<string>();
    const stack: string[] = [];
    const addTip = (sha?: string): void => { if (sha && parentBySha.has(sha) && !reachable.has(sha)) { reachable.add(sha); stack.push(sha); } };
    const soloBranch = solo ? snap.branches.find((b) => b.name === solo) : null;
    if (solo) {
      if (soloBranch) addTip(soloBranch.sha);
    } else if (!prefs.showAllCommits) {
      addTip(headSha ?? snap.head.sha);
      if (!hideStash) for (const c of commits) if (c.isStash) addTip(c.sha);
    } else {
      if (headSha) addTip(headSha);
      for (const b of snap.branches) {
        if (b.isRemote) { if (!hiddenRemote.has(b.name)) addTip(b.sha); }
        else if (!hiddenLocal.has(b.name)) addTip(b.sha);
      }
      if (!hideTags) for (const t of snap.tags) addTip(t.targetSha);
      if (!hideStash) for (const c of commits) if (c.isStash) addTip(c.sha);
    }
    while (stack.length) {
      const sha = stack.pop()!;
      for (const p of parentBySha.get(sha) ?? []) {
        if (parentBySha.has(p) && !reachable.has(p)) { reachable.add(p); stack.push(p); }
      }
    }
    return commits.filter((c) => reachable.has(c.sha));
  }, [commits, snap.branches, snap.tags, snap.head.sha, headSha, solo, hiddenLocal, hiddenRemote, hideStash, hideTags, prefs.showAllCommits]);

  const layout = useMemo(() => markHead(layoutGraph(visible.map((c) => ({ sha: c.sha, parents: c.parents, decorations: c.decorations, isStash: c.isStash }))), headSha), [visible, headSha]);
  const selectedSet = useMemo(() => new Set(selectedShas), [selectedShas]);
  // Stash entries add internal snapshot commits (index + untracked snapshots) as extra parents of the
  // stash commit. Those rows are display-only and must never join a multi-commit selection.
  const stashInternal = useMemo(() => {
    const out = new Set<string>();
    for (const c of visible) if (c.isStash) for (const parent of c.parents.slice(1)) out.add(parent);
    return out;
  }, [visible]);
  const isSelectableCommit = (c: { sha: string; isStash?: boolean }): boolean => !c.isStash && !stashInternal.has(c.sha);
  const selectedExisting = useMemo(() => visible.filter((c) => selectedSet.has(c.sha) && isSelectableCommit(c)).map((c) => c.sha), [visible, selectedSet, stashInternal]);
  const selIndices = useMemo(() => selectedExisting.map((sha) => visible.findIndex((c) => c.sha === sha)).filter((i) => i >= 0).sort((a, b) => a - b), [selectedExisting, visible]);
  const selContiguous = selIndices.length > 1 && selIndices[selIndices.length - 1] - selIndices[0] + 1 === selIndices.length;
  const newestSel = selIndices.length ? visible[selIndices[0]] : null;
  const oldestSel = selIndices.length ? visible[selIndices[selIndices.length - 1]] : null;
  const multiSelectActive = selectedExisting.length > 1;
  const multiCommitMenu = (): ContextItem[] => {
    const n = selectedExisting.length;
    const chrono = [...selectedExisting].reverse();
    return [
      { label: `Summarize ${n} commits with AI`, icon: <Info size={13} />, onClick: () => void explainCommitsAction(selectedExisting) },
      { label: `Restructure ${n} commits with AI…`, icon: <Sparkles size={13} />, disabled: !selContiguous, onClick: () => void recomposeCommitsAction(selectedExisting) },
      ...(selContiguous && oldestSel?.parents[0] && newestSel ? [{ label: `Compare selected commits (${shortSha(oldestSel.sha)}..${shortSha(newestSel.sha)})`, icon: <Columns3 size={13} />, onClick: () => s.openDiff(repoPath, { type: 'range', from: oldestSel.parents[0], to: newestSel.sha }, { label: `Compare ${n} commits` }) }] : []),
      { label: `Cherry-pick ${n} commits`, icon: <GitCommitHorizontal size={13} />, onClick: () => void cherryPickAction(chrono) },
      { separator: true },
      { label: `Copy ${n} commit SHAs`, icon: <Copy size={13} />, onClick: () => void copy(selectedExisting.join('\n'), `${n} commit SHAs`) },
      { label: 'Clear selection', icon: <X size={13} />, onClick: () => { setSelectedShas([]); anchorRef.current = null; } },
    ];
  };
  const rowH = prefs.compact ? 38 : 52;
  const totalRows = 1 + visible.length;
  const totalHeight = totalRows * rowH;
  const graphW = Math.max(colWidths.graph, layout.laneCount * 18 + 30);
  const activeFilterCount = (solo ? 1 : 0) + [hideStash, hideTags].filter(Boolean).length + hiddenLocal.size + hiddenRemote.size;

  const matches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [] as number[];
    const out: number[] = [];
    visible.forEach((c, i) => {
      const hay = `${c.subject}\n${c.body}\n${c.authorName}\n${c.sha}\n${c.decorations.map((d) => d.name).join(' ')}`.toLowerCase();
      if (hay.includes(q)) out.push(i);
    });
    return out;
  }, [searchQuery, visible]);

  useEffect(() => { setSearchIndex(0); }, [searchQuery]);

  const scrollToCommitIndex = useCallback((commitIdx: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const top = (commitIdx + 1) * rowH;
    if (top < el.scrollTop + rowH || top > el.scrollTop + el.clientHeight - rowH * 2) {
      el.scrollTo({ top: Math.max(0, top - el.clientHeight * 0.35), behavior: 'smooth' });
    }
  }, [rowH]);

  // Bring the externally selected commit into view when selection changes.
  useEffect(() => {
    if (selection.kind === 'commit') {
      const idx = visible.findIndex((c) => c.sha === selection.sha);
      if (idx >= 0) scrollToCommitIndex(idx);
    } else if (selection.kind === 'wip') {
      scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection.kind, selection.kind === 'commit' ? selection.sha : '']);

  const jumpMatch = (dir: 1 | -1): void => {
    if (!matches.length) return;
    const next = (searchIndex + dir + matches.length) % matches.length;
    setSearchIndex(next);
    const ci = matches[next];
    scrollToCommitIndex(ci);
    s.selectCommit(repoPath, visible[ci].sha);
  };

  const onScroll = (): void => {
    const el = scrollRef.current;
    if (!el) return;
    // Batch scroll-driven re-renders to one per animation frame so large graphs stay smooth.
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        const cur = scrollRef.current;
        if (cur) setScrollTop(cur.scrollTop);
      });
    }
    if (graph?.hasMore && !loading && el.scrollTop + el.clientHeight >= el.scrollHeight - 260) {
      void s.loadMoreGraph(repoPath);
    }
  };

  const updateGraphPrefs = async (patch: Partial<typeof prefs>, refetch = false): Promise<void> => {
    await s.setPrefs({ graph: { ...s.prefs.graph, ...patch } });
    if (refetch) await s.fetchGraph(repoPath);
  };

  const beginResize = (col: keyof typeof colWidths, e: React.MouseEvent): void => {
    e.preventDefault(); e.stopPropagation();
    dragRef.current = { col, startX: e.clientX, startW: colWidths[col] };
    const move = (ev: MouseEvent): void => {
      const d = dragRef.current;
      if (!d) return;
      const min = d.col === 'graph' ? 50 : 60;
      const max = d.col === 'message' ? 900 : 520;
      const w = Math.max(min, Math.min(max, d.startW + (ev.clientX - d.startX) / (s.zoom / 100)));
      setColWidths((cur) => ({ ...cur, [d.col]: Math.round(w) }));
    };
    const up = (): void => {
      dragRef.current = null;
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      cleanupDragRef.current = null;
      setColWidths((cur) => { void s.setPrefs({ graph: { ...s.prefs.graph, columnWidths: cur } }); return cur; });
    };
    cleanupDragRef.current = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const copy = async (text: string, label: string): Promise<void> => {
    await window.atlas.app.clipboardWrite(text);
    s.toast('success', 'Copied', `${label}: ${text.length > 80 ? `${text.slice(0, 80)}…` : text}`);
  };

  const labelMenu = (deco: RefDecoration, c: GraphCommit): ContextItem[] => {
    const branch = snap.branches.find((b) => (deco.type === 'local' || deco.type === 'head') ? !b.isRemote && b.name === deco.name : deco.type === 'remote' && b.name === deco.name);
    const tag = snap.tags.find((t) => deco.type === 'tag' && t.name === deco.name);
    if (tag) return tagContext(tag, c);
    if (deco.type === 'stash') {
      const m = /stash@\{(\d+)\}/.exec(deco.name);
      return [
        { label: 'Show stash details', onClick: () => s.selectStash(repoPath, Number(m?.[1] ?? 0), c.sha) },
        { label: 'Copy stash SHA', icon: <Copy size={13} />, onClick: () => void copy(c.sha, 'Stash SHA') },
      ];
    }
    if (!branch) return [];
    const pinItem: ContextItem = { label: branch.isPinned ? 'Unpin branch' : 'Pin to Left', icon: <Zap size={13} />, onClick: async () => { try { await s.git(repoPath, 'pinBranch', { name: branch.name, pinned: !branch.isPinned }); } catch { /* shown */ } } };
    const items: ContextItem[] = [
      { label: 'Checkout branch', icon: <Check size={13} />, disabled: branch.isCurrent, onClick: () => void checkoutBranchAction(branch.name) },
      { label: 'Jump to branch head', icon: <GitCommitHorizontal size={13} />, onClick: () => s.selectCommit(repoPath, branch.sha) },
      { label: `Compare ${branch.name} with ${snap.head.branch ?? 'current branch'}`, icon: <Columns3 size={13} />, disabled: branch.isCurrent, onClick: () => s.openDiff(repoPath, { type: 'range', from: snap.head.branch ?? 'HEAD', to: branch.name }, { label: `Compare ${branch.name} with ${snap.head.branch ?? 'HEAD'}` }) },
      { label: `Merge ${branch.name} into current`, icon: <GitMerge size={13} />, disabled: branch.isCurrent, onClick: () => void mergeBranchAction(branch.name) },
      { label: `Revise current on top of ${branch.name} (rebase)…`, icon: <GitCommitHorizontal size={13} />, disabled: branch.isCurrent, onClick: () => void rebaseOntoAction(branch.name) },
      { label: 'Review & revise commits from here (interactive rebase)…', onClick: () => openInteractiveRebase(branch.sha) },
      { label: 'Summarize branch with AI', icon: <Info size={13} />, onClick: () => void explainAction('explain-branch', { branch: branch.name, base: branch.upstream || '' }, `Summarize branch ${branch.name}`) },
      { label: 'Create pull request…', icon: <GitPullRequest size={13} />, onClick: () => createPullRequestFromBranch(branch.name) },
      { separator: true },
      { label: 'Create branch here…', icon: <Plus size={13} />, onClick: () => void createBranchAction(branch.sha) },
      { label: 'Rename branch…', icon: <PencilLine size={13} />, onClick: () => void renameBranchAction(branch.name) },
      { label: 'Delete branch…', icon: <X size={13} />, danger: true, disabled: branch.isCurrent, onClick: () => void deleteBranchAction(branch.name) },
      ...(branch.isRemote ? [{ label: 'Delete remote branch…', danger: true, onClick: async () => { const ok = await s.confirmDialog({ title: `Delete remote branch ${branch.name}?`, danger: true, confirmLabel: 'Delete remote branch', message: 'Deletes the branch on the remote server.', onConfirm: async () => { const remote = branch.remote ?? ''; const rb = branch.remoteBranch ?? branch.name.slice(remote.length + 1); await s.git(repoPath, 'deleteRemoteBranch', { remote, branch: rb }); } }); void ok; } }] : []),
      { separator: true },
      ...(!branch.isRemote ? [{ label: branch.upstream ? `Unset upstream (${branch.upstream})` : 'Set upstream…', icon: <Cloud size={13} />, onClick: () => void setUpstreamAction(branch) }] : []),
      pinItem,
      { label: 'Isolate in graph', icon: <Zap size={13} />, onClick: () => { setSolo(branch.name); setHiddenLocal(new Set()); setHiddenRemote(new Set()); } },
      { label: 'Copy branch name', icon: <Copy size={13} />, onClick: () => void copy(branch.name, 'Branch') },
    ];
    return items.filter((i) => !i.separator) as ContextItem[];
  };

  const tagContext = (t: TagInfo, c: GraphCommit): ContextItem[] => [
    { label: 'Checkout tag (detached HEAD)', disabled: false, onClick: async () => { const ok = await s.confirmDialog({ title: `Checkout tag ${t.name}?`, message: 'You will be in detached HEAD state. Create a branch if you plan to commit.', confirmLabel: 'Checkout tag', onConfirm: async () => { await s.git(repoPath, 'checkout', { target: t.name }); } }); void ok; } },
    { label: 'Create branch here…', icon: <Plus size={13} />, onClick: () => void createBranchAction(c.sha) },
    { label: 'Create worktree from here…', icon: <Plus size={13} />, onClick: () => void createWorktreeAction(c.sha) },
    { separator: true },
    { label: `Fast-forward current branch to ${t.name}`, icon: <ArrowUp size={13} />, disabled: snap.head.type !== 'branch', onClick: async () => {
      const cur = snap.head.branch ?? 'current branch';
      const ok = await s.confirmDialog({ title: `Fast-forward ${cur} to tag ${t.name}?`, confirmLabel: 'Fast-forward', message: `Moves ${cur} forward to the commit tagged ${t.name} without a merge commit. Works only when ${cur} has no extra commits.`, onConfirm: async () => {
        try { await s.git(repoPath, 'merge', { branch: t.name, options: { ffOnly: true } }, { silent: true }); s.toast('success', 'Fast-forward complete', `${cur} now points at ${t.name}`); }
        catch (err) { s.toast('error', 'Fast-forward not possible', `${(err as { message?: string }).message ?? String(err)}\nTip: Use Merge or Revise on top of the tag instead.`); }
      } }); void ok;
    } },
    { label: `Merge tag ${t.name} into current branch…`, icon: <GitMerge size={13} />, disabled: snap.head.type !== 'branch', onClick: () => void mergeBranchAction(t.name) },
    { label: `Revise current on top of ${t.name} (rebase)…`, icon: <GitCommitHorizontal size={13} />, disabled: snap.head.type !== 'branch', onClick: () => void rebaseOntoAction(t.name) },
    { label: 'Cherry-pick tagged commit', onClick: () => void cherryPickAction([c.sha]) },
    { label: 'Revert tagged commit…', icon: <RefreshCw size={13} />, disabled: snap.head.type !== 'branch', onClick: () => void revertCommitAction(t.targetSha) },
    { separator: true },
    { label: t.message ? 'Edit tag annotation…' : 'Annotate tag…', icon: <PencilLine size={13} />, onClick: async () => {
      const v = await s.openForm({ title: `Annotate tag ${t.name}`, submitLabel: 'Save annotation', size: 'sm', fields: [{ name: 'message', label: 'Tag message', type: 'textarea', rows: 3, value: t.message ?? '', required: true }], onSubmit: async (val) => { await s.git(repoPath, 'createTag', { name: t.name, target: t.targetSha, message: String(val.message).trim(), annotated: true, force: true }); s.toast('success', 'Tag annotated', t.name); } }).catch(() => null); void v;
    } },
    { label: 'Create patch from commit', icon: <Archive size={13} />, onClick: () => void createPatchAction(c.sha) },
    { label: 'Create release from this tag…', icon: <Tag size={13} />, onClick: () => void createReleaseAction(c.sha) },
    { label: 'Copy tag name', icon: <Copy size={13} />, onClick: () => void copy(t.name, 'Tag') },
    { label: 'Copy tagged commit SHA', icon: <Copy size={13} />, onClick: () => void copy(t.targetSha, 'Tag target SHA') },
    { label: 'Stop isolating', icon: <Zap size={13} />, onClick: () => setSolo(null) },
    { separator: true },
    { label: 'Delete tag locally…', danger: true, icon: <X size={13} />, onClick: () => void deleteTagAction(t.name) },
  ];

  const editCommitMessage = async (c: GraphCommit): Promise<void> => {
    if (c.parents.length === 0) { s.toast('warning', 'Cannot reword root commit', 'Rewording a root commit is not supported by the interactive rebase workflow yet.'); return; }
    const original = c.body ? `${c.subject}\n\n${c.body}` : c.subject;
    const message = await s.openForm({
      title: `Edit commit message for ${shortSha(c.sha)}`, submitLabel: 'Reword commit', size: 'md',
      description: 'Rewording replays this commit and its descendants with the new message. If this commit is not on the current branch, check it out first.',
      fields: [{ name: 'message', label: 'Commit message', type: 'textarea', rows: 5, value: original, required: true }],
      onSubmit: () => { /* closes without changes */ },
    }).catch(() => null);
    if (!message) return;
    try {
      const plan = await window.atlas.git.invoke(repoPath, 'getInteractiveRebasePlan', { upstream: `${c.sha}^` });
      if (!plan.steps.some((st) => st.sha === c.sha)) { s.toast('warning', 'Commit is not on the current branch', 'Check out a branch that contains this commit before rewording it.'); return; }
      await s.git(repoPath, 'runInteractiveRebase', {
        upstream: plan.upstream,
        steps: plan.steps.map((st) => st.sha === c.sha ? { sha: st.sha, action: 'reword' as const, message: String(message.message) } : { sha: st.sha, action: 'pick' as const }),
      });
      const after = s.repoStates[repoPath];
      if (after?.operation.kind === 'rebase') s.toast('warning', 'Rebase paused', 'Resolve conflicts (or Continue if this was an edit stop), then continue or abort.');
      else s.toast('success', 'Commit message updated');
    } catch (err) {
      const msg = (err as { message?: string }).message ?? String(err);
      if (!/conflict/i.test(msg)) s.toast('error', 'Reword failed', msg);
    }
  };

  const commitMenu = (c: GraphCommit): ContextItem[] => {
    const current = snap.head.branch ?? 'HEAD';
    const isMerge = c.parents.length > 1;
    return [
      {
        label: 'Checkout this commit', icon: <Check size={13} />,
        onClick: async () => {
          const ok = await s.confirmDialog({
            title: `Checkout ${shortSha(c.sha)}?`, confirmLabel: 'Checkout commit',
            message: 'This checks out the commit directly (detached HEAD). New commits made here are not attached to a branch until you create one.',
            onConfirm: async () => { await s.git(repoPath, 'checkout', { target: c.sha }); s.toast('success', 'Checked out commit', shortSha(c.sha)); },
          }); void ok;
        },
      },
      { label: 'Create worktree from this commit…', icon: <GitBranch size={13} />, onClick: () => void createWorktreeAction(c.sha) },
      { label: 'Create branch here…', icon: <Plus size={13} />, onClick: () => void createBranchAction(c.sha) },
      {
        label: `Reset ${current} to this commit`, icon: <GitCommitHorizontal size={13} />,
        submenu: [
          { label: 'Soft — keep changes staged', onClick: () => void resetAction(c.sha, current) },
          { label: 'Mixed — keep changes unstaged', onClick: () => void resetAction(c.sha, current) },
          { label: 'Hard — discard all changes', danger: true, onClick: () => void resetAction(c.sha, current) },
        ],
      },
      { label: 'Edit commit message…', icon: <PencilLine size={13} />, onClick: () => void editCommitMessage(c) },
      { label: 'Restructure this commit with AI…', icon: <Sparkles size={13} />, onClick: () => void recomposeCommitsAction([c.sha]) },
      { label: 'Revert commit', icon: <RefreshCw size={13} />, onClick: () => void revertCommitAction(c.sha, isMerge) },
      { label: 'Cherry-pick commit', icon: <GitCommitHorizontal size={13} />, onClick: () => void cherryPickAction([c.sha]) },
      { label: 'Drop commit…', icon: <X size={13} />, danger: true, disabled: c.parents.length === 0, onClick: () => void dropCommitAction(c.sha, c.subject) },
      { label: 'Review & revise commits after this one (interactive rebase)…', icon: <SlidersHorizontal size={13} />, onClick: () => openInteractiveRebase(c.sha) },
      ...(c.parents.length > 0 ? [{ label: 'Review & revise commits including this one (interactive rebase)…', icon: <SlidersHorizontal size={13} />, onClick: () => openInteractiveRebase(`${c.sha}^`) }] : []),
      { separator: true },
      { label: 'Summarize commit with AI', icon: <Info size={13} />, onClick: () => void explainAction('explain-commit', { sha: c.sha }, `Summarize commit ${shortSha(c.sha)}`) },
      { label: 'AI review for this commit', icon: <Info size={13} />, onClick: () => void explainAction('code-review', { sha: c.sha }, `AI review of ${shortSha(c.sha)}`) },
      { label: 'Diff commit against local changes', icon: <Columns3 size={13} />, onClick: () => s.openDiff(repoPath, { type: 'commit-to-worktree', sha: c.sha }, { label: `Diff ${shortSha(c.sha)} against local changes` }) },
      { separator: true },
    { label: 'Create tag here…', icon: <Tag size={13} />, onClick: () => void createTagAction(c.sha) },
    { label: 'Create release from this commit…', icon: <Tag size={13} />, onClick: () => void createReleaseAction(c.sha) },
    { label: 'Restore working files from this commit… (git restore)', icon: <RefreshCw size={13} />, danger: true, onClick: () => void restorePathsAction(undefined, c.sha) },
    { label: 'Create patch from commit', icon: <Archive size={13} />, onClick: () => void createPatchAction(c.sha) },
      { separator: true },
      { label: 'Copy commit SHA', icon: <Copy size={13} />, onClick: () => void copy(c.sha, 'Commit SHA') },
      { label: 'Copy commit message', icon: <Copy size={13} />, onClick: () => void copy(c.body ? `${c.subject}\n\n${c.body}` : c.subject, 'Commit message') },
    ];
  };

  const wipMenu = (): ContextItem[] => {
    const dirty = snap.files.length > 0;
    return [
      { label: 'Stash all changes…', icon: <Archive size={13} />, disabled: !dirty, onClick: () => { void s.openForm({ title: 'Stash Changes', submitLabel: 'Stash', size: 'sm', fields: [{ name: 'message', label: 'Stash message', value: '' }, { name: 'includeUntracked', label: 'Include untracked files', type: 'checkbox', value: true }, { name: 'keepIndex', label: 'Keep staged changes in the index', type: 'checkbox', value: false }, { name: 'stagedOnly', label: 'Stash staged changes only', type: 'checkbox', value: false }], onSubmit: async (v) => { await s.git(repoPath, 'stashPush', { message: String(v.message), includeUntracked: Boolean(v.includeUntracked), keepIndex: Boolean(v.keepIndex), stagedOnly: Boolean(v.stagedOnly) }); s.toast('success', 'Changes stashed'); } }).catch(() => null); } },
      { label: 'Draft stash message with AI…', icon: <Sparkles size={13} />, disabled: !dirty, onClick: () => void stashWithAiMessageAction() },
      { label: `Stage all changes${dirty ? ` (${snap.files.filter((f) => !f.conflicted).length})` : ''}`, icon: <Plus size={13} />, disabled: !dirty || snap.files.every((f) => f.conflicted), onClick: async () => { try { await s.git(repoPath, 'stageAll', undefined); s.toast('success', 'Staged all changes'); } catch { /* shown */ } } },
      { label: 'Unstage all staged changes', icon: <ArrowUp size={13} />, disabled: !snap.files.some((f) => f.staged), onClick: async () => { try { await s.git(repoPath, 'unstageAll', {}); s.toast('success', 'Unstaged all changes'); } catch { /* shown */ } } },
      { separator: true },
      { label: 'Summarize uncommitted changes with AI', icon: <Info size={13} />, disabled: !dirty, onClick: () => void explainAction('explain-working', {}, 'Summarize uncommitted changes') },
      { label: 'Create branch here…', icon: <Plus size={13} />, onClick: () => void createBranchAction(snap.head.sha) },
      { label: 'Refresh', icon: <RefreshCw size={13} />, shortcut: 'F5', onClick: () => void refreshActiveRepo() },
      { separator: true },
      { label: 'Discard all changes…', icon: <X size={13} />, danger: true, disabled: !dirty, onClick: async () => { const ok = await s.confirmDialog({ title: 'Discard all changes?', danger: true, confirmLabel: 'Discard everything', message: `Permanently discard ${snap.files.length} uncommitted change(s)? This includes modifications to tracked files and deletion of untracked files. This cannot be undone by Git.`, onConfirm: async () => { await s.git(repoPath, 'discardAll', undefined); s.toast('success', 'All changes discarded'); } }); void ok; } },
    ];
  };

  // Virtual window
  const startRow = Math.max(0, Math.floor(scrollTop / rowH) - 6);
  const endRow = Math.min(totalRows, Math.ceil((scrollTop + viewportH) / rowH) + 8);
  const wipLane = layout.rows.length ? (layout.bySha[headSha ?? '']?.lane ?? 0) : 0;
  const headNode = headSha ? layout.bySha[headSha] : undefined;
  const wipColor = GRAPH_PALETTE[headNode?.colorIndex ?? 0];

  const renderRefs = (c: GraphCommit): React.ReactNode => {
    const decos = c.decorations;
    if (!decos.length) return null;
    const maxLabels = prefs.compact ? 1 : 2;
    const shown = decos.slice(0, maxLabels);
    return (
      <>
        {shown.map((d, i) => (
          <span
            key={`${d.type}:${d.fullName}:${i}`}
            className={`ref-label ${d.type}`}
            style={{ ['--ref-color' as string]: refColor(d) }}
            title={`${d.name}${d.type === 'head' ? ' (current)' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              if (d.type === 'head') return;
              if (d.type === 'local') { const b = snap.branches.find((x) => !x.isRemote && x.name === d.name); if (b && !b.isCurrent) void checkoutBranchAction(b.name); }
              else if (d.type === 'tag') { const t = snap.tags.find((x) => x.name === d.name); if (t) s.selectCommit(repoPath, t.targetSha); }
              else if (d.type === 'stash') { const m = /stash@\{(\d+)\}/.exec(d.name); s.selectStash(repoPath, Number(m?.[1] ?? 0), c.sha); }
              else if (d.type === 'remote') { const b = snap.branches.find((x) => x.isRemote && x.name === d.name); if (b) void checkoutBranchAction(b.name, true); }
            }}
            onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); s.showContext(e.clientX, e.clientY, labelMenu(d, c)); }}
          >
            {d.type === 'head' && <Check size={11} className="ref-check" />}
            {d.type === 'local' || d.type === 'head' ? <GitBranch size={11} /> : d.type === 'remote' ? <Cloud size={11} /> : d.type === 'tag' ? <Tag size={11} /> : <Archive size={11} />}
            {d.name}
          </span>
        ))}
        {decos.length > maxLabels && <span className="ref-label remote" title={decos.map((d) => d.name).join('\n')}>+{decos.length - maxLabels}</span>}
      </>
    );
  };

  const rows: React.ReactNode[] = [];
  if (totalRows > 0) {
    for (let row = startRow; row < endRow; row += 1) {
      const top = row * rowH;
      if (row === 0) {
        const isSel = selection.kind === 'wip';
        const wip = graph?.wip ?? { parents: [], filesChanged: snap.files.length, additions: 0, deletions: 0, operationKind: snap.operation.kind };
        const branchName = snap.head.branch ?? (snap.head.type === 'detached' ? 'detached HEAD' : 'unborn branch');
        rows.push(
          <div
            key="wip"
            className={`graph-row wip-row ${isSel ? 'selected' : ''}`}
            style={{ top, height: rowH }}
            onClick={() => { setSelectedShas([]); anchorRef.current = null; s.selectWip(repoPath); }}
            onContextMenu={(e) => { e.preventDefault(); s.showContext(e.clientX, e.clientY, wipMenu()); }}
            title="Working directory (uncommitted changes)"
          >
            <div className="graph-rail-gutter"><PencilLine size={14} /></div>
            <div className="graph-cell refs-cell" style={{ width: colWidths.refs }}>
              <span className="ref-label stash" style={{ ['--ref-color' as string]: 'var(--accent)' }}><span className="u-font-mono">//</span> Working tree · {branchName}</span>
            </div>
            <div className="graph-cell" style={{ width: graphW, flex: 'none' }} />
            <div className="graph-msg-cell">
              <div className="graph-msg-line">
                <span className="graph-msg-subject">{wip.filesChanged > 0 ? 'Uncommitted working changes' : 'Working tree clean'}</span>
                {wip.filesChanged > 0 && (
                  <span className="graph-stats">
                    <span className="files"><PencilLine size={11} /> {wip.filesChanged}</span>
                    {wip.additions > 0 && <span className="add">+{wip.additions}</span>}
                    {wip.deletions > 0 && <span className="del">-{wip.deletions}</span>}
                  </span>
                )}
                {snap.operation.kind && <span className="badge amber">{snap.operation.kind} in progress</span>}
              </div>
              <div className="graph-msg-body">{wip.filesChanged > 0 ? 'Select to review staged and unstaged files, then write a commit message.' : 'You can still write an empty commit or stage files after editing them.'}</div>
            </div>
            {prefs.showAuthor && <div className="graph-cell" style={{ width: colWidths.author }}><span className="graph-date">—</span></div>}
            {prefs.showDate && <div className="graph-cell" style={{ width: colWidths.date }}><span className="graph-date">{formatDate(Date.now(), s.prefs.dateVerboseFormat)}</span></div>}
            {prefs.showSha && <div className="graph-cell" style={{ width: colWidths.sha }}><span className="graph-sha">working</span></div>}
          </div>,
        );
        continue;
      }
      const ci = row - 1;
      const c = visible[ci];
      const isSel = selection.kind === 'commit' && selection.sha === c.sha;
      const isStashSel = selection.kind === 'stash' && selection.sha === c.sha;
      rows.push(
        <div
          key={c.sha}
          className={`graph-row ${isSel || isStashSel ? 'selected' : ''} ${selectedSet.has(c.sha) ? 'multi-selected' : ''} ${c.isStash ? 'is-stash' : ''} ${isSel || selectedSet.has(c.sha) ? '' : 'unselected'}`}
          style={{ top, height: rowH }}
          onClick={(e) => {
            if (!isSelectableCommit(c)) {
              anchorRef.current = c.sha; setSelectedShas([c.sha]);
              if (c.isStash) {
                const st = snap.stashes.find((x) => x.sha === c.sha);
                if (st) s.selectStash(repoPath, st.index, st.sha); else s.selectCommit(repoPath, c.sha);
              } else s.selectCommit(repoPath, c.sha);
              return;
            }
            if ((e.ctrlKey || e.metaKey)) {
              setSelectedShas((cur) => {
                const base = cur.filter((sha) => !stashInternal.has(sha));
                return base.includes(c.sha) ? (base.length > 1 ? base.filter((x) => x !== c.sha) : [c.sha]) : [...base, c.sha];
              });
              anchorRef.current = c.sha;
              s.selectCommit(repoPath, c.sha);
              return;
            }
            if (e.shiftKey && anchorRef.current) {
              const a = visible.findIndex((x) => x.sha === anchorRef.current);
              const b = ci;
              if (a >= 0 && b >= 0) {
                const [lo, hi] = a < b ? [a, b] : [b, a];
                const range = visible.slice(lo, hi + 1).filter(isSelectableCommit).map((x) => x.sha);
                setSelectedShas(range);
              }
              s.selectCommit(repoPath, c.sha);
              return;
            }
            anchorRef.current = c.sha;
            setSelectedShas([c.sha]);
            s.selectCommit(repoPath, c.sha);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            if (selectedSet.has(c.sha) && selectedExisting.length > 1) {
              s.showContext(e.clientX, e.clientY, multiCommitMenu());
              return;
            }
            anchorRef.current = c.sha; setSelectedShas([c.sha]);
            s.showContext(e.clientX, e.clientY, commitMenu(c));
          }}
          title={`${c.sha}\n${c.authorName} <${c.authorEmail}>\n${new Date(c.authorDate).toLocaleString()}\n\n${c.subject}${c.body ? `\n\n${c.body}` : ''}`}
        >
          <div className="graph-rail-gutter">{c.parents.length > 1 ? <GitMerge size={13} /> : c.isStash ? <Archive size={13} /> : <GitCommitHorizontal size={13} />}</div>
          <div className="graph-cell refs-cell" style={{ width: colWidths.refs }}>{renderRefs(c)}</div>
          <div className="graph-cell" style={{ width: graphW, flex: 'none' }} />
          <div className="graph-msg-cell">
            <div className="graph-msg-line">
              <span className="graph-msg-subject">{c.subject || '(no commit message)'}</span>
              <span className="graph-msg-body">{c.body ? c.body.replace(/\s+/g, ' ').slice(0, 110) : ''}</span>
              {c.signature && c.signature !== 'N' && (
                <span className={`sig-badge ${c.signature === 'G' ? 'success-text' : c.signature === 'B' ? 'danger-text' : 'warning-text'}`} title={`Git signature status: ${c.signature}`}>
                  <Check size={11} /> {c.signature === 'G' ? 'verified' : c.signature === 'B' ? 'bad signature' : `sig ${c.signature}`}
                </span>
              )}
            </div>
          </div>
          {prefs.showAuthor && (
            <div className="graph-cell" style={{ width: colWidths.author }}>
              <div className="graph-author"><Avatar name={c.authorName} size="sm" /><span>{c.authorName}</span></div>
            </div>
          )}
          {prefs.showDate && (
            <div className="graph-cell" style={{ width: colWidths.date }} title={formatDate(c.authorDate, s.prefs.dateTimeFormat)}>
              <span className="graph-date">{relativeTime(c.authorDate)}</span>
            </div>
          )}
          {prefs.showSha && <div className="graph-cell" style={{ width: colWidths.sha }}><span className="graph-sha">{shortSha(c.sha)}</span></div>}
        </div>,
      );
    }
  }

  const filterPanel = filterOpen && (
    <div className="dropdown-panel left u-top-38 u-left-80 u-w-300" onMouseDown={(e) => e.stopPropagation()}>
      <div className="row between u-p-2-6-6">
        <b className="u-fs-12">Branch visibility</b>
        <button className="link-btn" onClick={() => { setSolo(null); setHiddenLocal(new Set()); setHiddenRemote(new Set()); setHideStash(false); setHideTags(false); }}>Show all</button>
      </div>
      {solo && <div className="notice info u-mb-6"><Zap size={14} /><span>Isolating <b>{solo}</b>. <button className="link-btn" onClick={() => setSolo(null)}>Stop isolating</button></span></div>}
      <div className="u-max-h-280 u-ov-auto">
        <div className="dropdown-title">Local branches</div>
        {snap.branches.filter((b) => !b.isRemote).map((b) => {
          const hidden = hiddenLocal.has(b.name);
          const shown = solo ? solo === b.name : !hidden;
          return (
            <button key={b.ref} className="dropdown-row" onClick={() => {
              setSolo(null);
              setHiddenLocal((cur) => { const n = new Set(cur); if (shown) n.add(b.name); else n.delete(b.name); return n; });
            }}>
              <span className={`dr-check ${shown ? 'on' : ''}`}><Check size={11} /></span>
              <span className="dr-main"><span className="dr-title"><span className="color-dot" style={{ background: GRAPH_PALETTE[hashColor(b.colorSeed || b.name)] }} />{b.name}</span></span>
            </button>
          );
        })}
        {snap.branches.some((b) => b.isRemote) && <div className="dropdown-title">Remote branches</div>}
        {snap.branches.filter((b) => b.isRemote).map((b) => {
          const shown = !solo && !hiddenRemote.has(b.name);
          return (
            <button key={b.ref} className="dropdown-row" onClick={() => setHiddenRemote((cur) => { const n = new Set(cur); if (shown) n.add(b.name); else n.delete(b.name); return n; })}>
              <span className={`dr-check ${shown ? 'on' : ''}`}><Check size={11} /></span>
              <span className="dr-main"><span className="dr-title"><Cloud size={12} />{b.name}</span></span>
            </button>
          );
        })}
        <div className="dropdown-title">Other references</div>
        <button className="dropdown-row" onClick={() => setHideStash((v) => !v)}><span className={`dr-check ${!hideStash ? 'on' : ''}`}><Check size={11} /></span><span className="dr-main"><span className="dr-title"><Archive size={12} />Stashes ({snap.stashes.length})</span></span></button>
        <button className="dropdown-row" onClick={() => setHideTags((v) => !v)}><span className={`dr-check ${!hideTags ? 'on' : ''}`}><Check size={11} /></span><span className="dr-main"><span className="dr-title"><Tag size={12} />Tags ({snap.tags.length})</span></span></button>
      </div>
    </div>
  );

  const showColumnsPanel = columnsOpen && (
    <div className="dropdown-panel right u-top-38 u-right-8 u-w-250" onMouseDown={(e) => e.stopPropagation()}>
      <div className="dropdown-title">Graph layout</div>
      {([
        ['Compact rows', 'compact', false],
        ['First-parent history', 'firstParent', true],
        ['Show all branches (not just HEAD)', 'showAllCommits', false],
      ] as [string, 'compact' | 'firstParent' | 'showAllCommits', boolean][]).map(([label, key, refetch]) => (
        <button key={key} className="dropdown-row" onClick={() => void updateGraphPrefs({ [key]: !prefs[key] } as Partial<typeof prefs>, refetch)}>
          <span className={`dr-check ${prefs[key] ? 'on' : ''}`}><Check size={11} /></span>
          <span className="dr-main"><span className="dr-title">{label}</span></span>
        </button>
      ))}
      <div className="dropdown-title">Columns</div>
      {([
        ['Created by', 'showAuthor'], ['When', 'showDate'], ['Hash', 'showSha'],
      ] as [string, 'showAuthor' | 'showDate' | 'showSha'][]).map(([label, key]) => (
        <button key={key} className="dropdown-row" onClick={() => void updateGraphPrefs({ [key]: !prefs[key] })}>
          <span className={`dr-check ${prefs[key] ? 'on' : ''}`}><Check size={11} /></span>
          <span className="dr-main"><span className="dr-title">{label}</span></span>
        </button>
      ))}
      <div className="menu-sep" />
      <button className="dropdown-row" onClick={() => setColWidths({ refs: 190, graph: 120, message: 460, author: 150, date: 140, sha: 90 })}><Columns3 size={13} /><span className="dr-main"><span className="dr-title">Reset column widths</span></span></button>
    </div>
  );

  return (
    <div className="graph-view" onClick={() => { if (filterOpen) setFilterOpen(false); if (columnsOpen) setColumnsOpen(false); }}>
      <div className="graph-topbar">
        <span className="gt-title"><GitCommitHorizontal size={14} /> {t('Viewing {n} of {m} commits', { n: visible.length, m: totalCommitsLabel(graph) })}{totalLoaded > 0 ? ` · ${totalLoaded} loaded` : ''}</span>
        <span className="gt-spacer" />
        <div className="commit-search" onClick={(e) => e.stopPropagation()}>
          <Search size={13} color="var(--text-4)" />
          <input
            ref={searchRef}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); jumpMatch(e.shiftKey ? -1 : 1); }
              if (e.key === 'Escape') { setSearchQuery(''); searchRef.current?.blur(); }
            }}
            placeholder={t('Search commits (Ctrl+F)')}
            aria-label={t('Search commits (Ctrl+F)')}
          />
          {searchQuery.trim() && <span className="cs-count">{matches.length ? `${searchIndex + 1} of ${matches.length}` : '0 results'}</span>}
          {searchQuery.trim() && matches.length > 0 && (
            <>
              <button className="icon-btn xs" title="Previous match (Shift+Enter)" onClick={() => jumpMatch(-1)}><ArrowUp size={13} /></button>
              <button className="icon-btn xs" title="Next match (Enter)" onClick={() => jumpMatch(1)}><ArrowDown size={13} /></button>
            </>
          )}
          {searchQuery && <button className="icon-btn xs" title="Clear search" onClick={() => { setSearchQuery(''); searchRef.current?.focus(); }}><X size={13} /></button>}
        </div>
        <button className={`toolbar-icon-label ${activeFilterCount ? 'accent-text' : ''}`} title="Filter branches shown in the graph" onClick={(e) => { e.stopPropagation(); setFilterOpen((v) => !v); setColumnsOpen(false); }}>
          <Filter size={14} /> {t('Filter')}{activeFilterCount ? ` (${activeFilterCount})` : ''} <ChevronDown size={12} />
        </button>
        <button className={`icon-btn sm ${columnsOpen ? 'active' : ''}`} title="Graph columns & layout options" onClick={(e) => { e.stopPropagation(); setColumnsOpen((v) => !v); setFilterOpen(false); }}><SlidersHorizontal size={15} /></button>
        <button className="icon-btn sm" title="Refresh graph (F5)" onClick={() => void refreshActiveRepo()}><RefreshCw size={14} className={loading ? 'spin' : ''} /></button>
        {filterPanel}
        {showColumnsPanel}
      </div>
      {activeFilterCount > 0 && (
        <div className="graph-filter-banner">
          <Filter size={13} /> Graph filtered: {solo ? `isolated ${solo}` : `${activeFilterCount} filter${activeFilterCount > 1 ? 's' : ''} active`}
          <button className="link-btn" onClick={() => { setSolo(null); setHiddenLocal(new Set()); setHiddenRemote(new Set()); setHideStash(false); setHideTags(false); }}>Reset filters</button>
        </div>
      )}
      {multiSelectActive && (
        <div className="graph-selection-bar">
          <GitCommitHorizontal size={14} />
          <b>{selectedExisting.length} commits selected</b>
          <span className="dim">Shift+click range · Ctrl/Cmd+click add{selContiguous ? '' : ' · range not contiguous'}</span>
          <span className="grow" />
          <button className="mini-btn accent" title="Summarize the selected commits with AI" onClick={() => void explainCommitsAction(selectedExisting)}><Info size={12} /> Summarize with AI</button>
          <button className="mini-btn accent" title={selContiguous ? 'Ask AI to regroup/squash/reword these commits into a cleaner history (you review and approve; no code is changed by AI)' : 'Select a contiguous range to recompose'} disabled={!selContiguous} onClick={() => void recomposeCommitsAction(selectedExisting)}><Sparkles size={12} /> Restructure with AI</button>
          {selContiguous && oldestSel?.parents[0] && newestSel && <button className="mini-btn" onClick={() => s.openDiff(repoPath, { type: 'range', from: oldestSel.parents[0], to: newestSel.sha }, { label: `Compare ${selectedExisting.length} commits` })}><Columns3 size={12} /> Compare</button>}
          <button className="icon-btn xs" title="Clear commit selection" onClick={() => { setSelectedShas([]); anchorRef.current = null; }}><X size={13} /></button>
        </div>
      )}
      <div className="graph-columns">
        <div className="graph-col" style={{ width: colWidths.refs }}>
          Refs
          <span className="col-resize" onMouseDown={(e) => beginResize('refs', e)} />
        </div>
        <div className="graph-col" style={{ width: Math.max(colWidths.graph, layout.laneCount * 18 + 30) }}>
          Lanes<span className="col-resize" onMouseDown={(e) => beginResize('graph', e)} />
        </div>
        <div className="graph-col u-flex-1-1-auto u-min-w-180">
          Summary<span className="col-resize" onMouseDown={(e) => beginResize('message', e)} />
        </div>
        {prefs.showAuthor && <div className="graph-col" style={{ width: colWidths.author }}>Created by<span className="col-resize" onMouseDown={(e) => beginResize('author', e)} /></div>}
        {prefs.showDate && <div className="graph-col" style={{ width: colWidths.date }}>When<span className="col-resize" onMouseDown={(e) => beginResize('date', e)} /></div>}
        {prefs.showSha && <div className="graph-col" style={{ width: colWidths.sha }}>Hash<span className="col-resize" onMouseDown={(e) => beginResize('sha', e)} /></div>}
      </div>
      <div className="graph-scroll" ref={scrollRef} onScroll={onScroll} onClick={() => { if (filterOpen) setFilterOpen(false); if (columnsOpen) setColumnsOpen(false); }}>
        {!graph && loading && <div className="spin-overlay"><Spinner size={22} /></div>}
        {graph && (
          <div className="graph-canvas" style={{ height: totalHeight, minWidth: colWidths.refs + graphW + 500 + (prefs.showAuthor ? colWidths.author : 0) + (prefs.showDate ? colWidths.date : 0) + (prefs.showSha ? colWidths.sha : 0) }}>
            <svg className="graph-svg-layer" style={{ left: 44 + colWidths.refs, width: graphW, height: Math.max(totalHeight, 1) }} aria-hidden="true">
              {/* WIP connection (only when the top of the graph is in view) */}
              {layout.rows.length > 0 && startRow <= 0 && (() => {
                const headRow = layout.bySha[headSha ?? '']?.row;
                if (headRow === undefined) return null;
                return <line x1={laneX(wipLane)} y1={rowH / 2} x2={laneX(wipLane)} y2={(headRow + 1) * rowH + rowH / 2} stroke={wipColor} strokeWidth={2} strokeDasharray="5 4" opacity={0.8} />;
              })()}
              {layout.edges.map((e, i) => {
                const lo = Math.min(e.fromRow, e.toRow);
                const hi = Math.max(e.fromRow, e.toRow);
                if (hi < startRow - 1 || lo > endRow + 1) return null;
                const y1 = (e.fromRow + 1) * rowH + rowH / 2;
                const y2 = (e.toRow + 1) * rowH + rowH / 2;
                const x1 = laneX(e.fromLane);
                const x2 = laneX(e.toLane);
                const color = GRAPH_PALETTE[e.colorIndex % GRAPH_PALETTE.length];
                const d = x1 === x2 ? `M ${x1} ${y1} L ${x2} ${y2}` : `M ${x1} ${y1} C ${x1} ${y1 + rowH * 0.55}, ${x2} ${y1 + rowH * 0.55}, ${x2} ${y1 + rowH * 0.9} L ${x2} ${y2}`;
                return <path key={`e${i}`} d={d} fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" opacity={0.82} />;
              })}
              {layout.rows.map((n) => {
                if (n.row < startRow || n.row >= endRow) return null;
                const c = visible[n.row];
                if (!c) return null;
                const y = (n.row + 1) * rowH + rowH / 2;
                const x = laneX(n.lane);
                const color = GRAPH_PALETTE[n.colorIndex % GRAPH_PALETTE.length];
                const joins = n.extraLanes.map((l, j) => <line key={`j${j}`} x1={laneX(l)} y1={y} x2={x} y2={y} stroke={color} strokeWidth={1.8} opacity={0.8} />);
                if (c.isStash) {
                  return (
                    <g key={c.sha}>
                      {joins}
                      <rect x={x - 7} y={y - 7} width={14} height={14} rx={2.5} transform={`rotate(45 ${x} ${y})`} fill="var(--bg-app)" stroke={color} strokeWidth={1.9} strokeDasharray="3 2.4" />
                      <circle cx={x} cy={y} r={2.2} fill="var(--purple)" />
                    </g>
                  );
                }
                return (
                  <g key={c.sha}>
                    {joins}
                    {n.isHead && <rect x={x - 10.5} y={y - 10.5} width={21} height={21} rx={6.5} fill="none" stroke={color} strokeWidth={1.5} opacity={0.4} />}
                    {n.isMerge ? (
                      <>
                        <rect x={x - 7.5} y={y - 7.5} width={15} height={15} rx={4.6} fill="var(--bg-app)" stroke={color} strokeWidth={2.2} />
                        <rect x={x - 3} y={y - 3} width={6} height={6} rx={1.8} fill="none" stroke={color} strokeWidth={1.4} />
                      </>
                    ) : (
                      <>
                        <rect x={x - 6.4} y={y - 6.4} width={12.8} height={12.8} rx={3.6} fill="var(--bg-app)" stroke={color} strokeWidth={2.2} />
                        <rect x={x - 2} y={y - 2} width={4} height={4} rx={1.2} fill={color} />
                      </>
                    )}
                  </g>
                );
              })}
              {/* Working tree node */}
              <g>
                <rect x={laneX(wipLane) - 8.5} y={rowH / 2 - 8.5} width={17} height={17} rx={5} fill="var(--bg-app)" stroke={wipColor} strokeWidth={2} strokeDasharray="4 3" />
                <path d={`M ${laneX(wipLane) - 3} ${rowH / 2} H ${laneX(wipLane) + 3} M ${laneX(wipLane)} ${rowH / 2 - 3} V ${rowH / 2 + 3}`} stroke={wipColor} strokeWidth={1.6} strokeLinecap="round" />
              </g>
            </svg>
            {rows}
            {visible.length === 0 && graph && (
              <div className="graph-empty" style={{ top: rowH, bottom: 'auto', height: Math.max(300, viewportH - rowH) }}>
                <div className="graph-empty-card">
                  <GitCommitHorizontal size={28} />
                  {commits.length === 0 ? (
                    <>
                      <h3>{t('No commits yet')}</h3>
                      <p>{t('This repository has no commits. Use the panel on the right to stage files and create the first commit.')}</p>
                      <button className="btn primary sm" onClick={() => s.selectWip(repoPath)}>{t('Open working changes')}</button>
                    </>
                  ) : (
                    <>
                      <h3>No commits match the current filter</h3>
                      <p>All {commits.length} loaded commits are hidden by branch/search filters.</p>
                      <button className="btn primary sm" onClick={() => { setSolo(null); setHiddenLocal(new Set()); setHiddenRemote(new Set()); setHideStash(false); setHideTags(false); }}>Reset filters</button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
        {graph?.hasMore && (
          <div className="graph-loading-more u-pos-sticky u-left-0">
            {loading ? <><Spinner size={13} /> {t('Load more commits')}…</> : <button className="link-btn" onClick={() => void s.loadMoreGraph(repoPath)}>{t('Load more commits')} ({totalLoaded})</button>}
          </div>
        )}
        {graph && !graph.hasMore && totalLoaded > 0 && visible.length > 0 && (
          <div className="u-text-center u-p-8-0-16 u-color-text-4 u-fs-11">{t('All {n} commits loaded', { n: totalLoaded })}</div>
        )}
      </div>
    </div>
  );
}

function totalCommitsLabel(graph: { totalLoaded: number; hasMore: boolean } | undefined): string {
  if (!graph) return '0';
  return graph.hasMore ? `${graph.totalLoaded}+` : String(graph.totalLoaded);
}
