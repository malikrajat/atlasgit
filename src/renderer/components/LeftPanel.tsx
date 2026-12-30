import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Archive,
  ArrowUp,
  Boxes,
  Check,
  ChevronDown,
  CircleDot,
  Cloud,
  Copy,
  ExternalLink,
  FileCode2,
  Folder,
  FolderGit2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Info,
  Tag,
  Lock,
  Pencil,
  Pin,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SquareTerminal,
  Trash2,
  Unlock,
  Users,
  Zap,
  CircleStop,
  Layers,
} from 'lucide-react';
import { t } from '../i18n';
import { useApp, shortSha } from '../store';
import { AGENT_LABELS, PROVIDER_META } from '../../shared/defaults';
import { APP_CONFIG } from '../../shared/config';
import { GRAPH_PALETTE as PALETTE } from '../../shared/graph';
import { repoWebLink } from '../../shared/repoUrl';
import { prScopeFromRemotes, selectHostingProvider } from '../../shared/prScope';
import type { BranchInfo, RepoSnapshot, StashInfo, TagInfo } from '../../shared/types';
import { colorForSeed, relativeTime } from '../utils/format';
import { openRepoWebLink } from '../utils/repoBrowser';
import {
  activeRepo,
  addRemoteAction,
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
  editRemoteUrlAction,
  explainAction,
  fetchActiveRepo,
  mergeBranchAction,
  openInteractiveRebase,
  openPullRequestsForRepo,
  rebaseOntoAction,
  refreshActiveRepo,
  removeRemoteAction,
  removeWorktreeAction,
  renameBranchAction,
  requireRepo,
  revertCommitAction,
  setUpstreamAction,
  stashApplyAction,
  stashBranchAction,
  stashDropAction,
  stashPushAction,
} from '../actions';
import type { ContextItem } from './ContextMenu';

function localBranchColor(b: BranchInfo): string {
  return colorForSeed(b.colorSeed || b.name, PALETTE);
}

function sectionMenu(
  hideLabel: string,
  onHide: (() => void) | undefined,
  collapsed: boolean,
  toggleCollapse: () => void,
  maximized: boolean,
  toggleMaximize: () => void,
  visible: Record<string, boolean>,
  setVisible: (v: Record<string, boolean>) => void,
): ContextItem[] {
  const sections: [string, string][] = [['local', 'Local'], ['remote', 'Remote'], ['worktrees', 'Worktrees'], ['stashes', 'Stashes'], ['tags', 'Tags'], ['submodules', 'Submodules'], ['workspaces', 'Repo Groups']];
  return [
    ...(onHide ? [{ label: hideLabel, onClick: onHide }] : []),
    { label: collapsed ? 'Expand this section' : 'Collapse this section', onClick: toggleCollapse },
    { label: maximized ? 'Restore all sections' : 'Maximize this section', onClick: toggleMaximize },
    { separator: true },
    ...sections.map(([key, label]): ContextItem => ({ label, checked: visible[key] !== false, onClick: () => setVisible({ ...visible, [key]: visible[key] === false }) })),
  ];
}

function useSections() {
  const [visible, setVisible] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem(APP_CONFIG.storageKeys.leftSections) ?? '{}') as Record<string, boolean>; } catch { return {}; }
  });
  useEffect(() => {
    try { localStorage.setItem(APP_CONFIG.storageKeys.leftSections, JSON.stringify(visible)); } catch { /* ignore */ }
  }, [visible]);
  return [visible, setVisible] as const;
}

export function LeftPanel() {
  const s = useApp();
  const a = activeRepo();
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [maximized, setMaximized] = useState<string | null>(null);
  const [visible, setVisible] = useSections();
  const [agentFilter, setAgentFilter] = useState('');

  useEffect(() => { void s.refreshAgents(); }, []);

  if (!a) {
    return (
      <div className="left-panel" style={{ width: s.leftWidth }}>
        <div className="left-scroll"><div className="left-empty">No repository open.</div></div>
      </div>
    );
  }
  const { repoPath, snap } = a;

  const copy = async (text: string, label: string): Promise<void> => {
    await window.atlas.app.clipboardWrite(text);
    s.toast('success', 'Copied', `${label}: ${text.length > 70 ? text.slice(0, 70) + '…' : text}`);
  };

  const remoteWebItems = (r: { fetchUrl: string; pushUrl: string }): ContextItem[] => {
    const link = repoWebLink(r.fetchUrl) ?? repoWebLink(r.pushUrl);
    if (!link) return [];
    return [{ label: `${link.label} in browser`, icon: <ExternalLink size={13} />, onClick: () => void openRepoWebLink(link, snap.name) }];
  };

  const solo = (branch: string): void => {
    window.dispatchEvent(new CustomEvent('atlas:solo-branch', { detail: { repoPath, branch } }));
    s.activateTab(a.tab.id);
    s.setView(a.tab.id, { kind: 'graph' });
    s.toast('info', `Isolating ${branch}`, 'The graph is filtered to this branch. Choose Isolate again or clear the graph filter to show everything.');
  };

  const pinBranch = async (b: BranchInfo): Promise<void> => {
    try { await s.git(repoPath, 'pinBranch', { name: b.name, pinned: !b.isPinned }); s.toast('success', b.isPinned ? 'Branch unpinned' : 'Branch pinned to left', b.name); } catch { /* toast shown */ }
  };

  const localBranches = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return snap.branches.filter((b) => !b.isRemote && (!f || b.name.toLowerCase().includes(f))).sort((x, y) => Number(Boolean(y.isPinned)) - Number(Boolean(x.isPinned)) || Number(y.isCurrent) - Number(x.isCurrent) || x.name.localeCompare(y.name));
  }, [snap.branches, filter]);
  const remoteBranches = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return snap.branches.filter((b) => b.isRemote && (!f || b.name.toLowerCase().includes(f)));
  }, [snap.branches, filter]);
  const tags = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return snap.tags.filter((t) => !f || t.name.toLowerCase().includes(f));
  }, [snap.tags, filter]);
  const stashes = snap.stashes;

  const toggle = (key: string): void => setCollapsed((c) => ({ ...c, [key]: !c[key] }));
  const head = (key: string, label: string, count: number | null, opts: { hideLabel?: string; onHide?: () => void; onAdd?: () => void; addTitle?: string } = {}): ReactNode => {
    if (visible[key] === false || (maximized && maximized !== key)) return null;
    const col = Boolean(collapsed[key]);
    return (
      <button
        className={`left-section-head ${col ? 'collapsed' : ''}`}
        onClick={() => toggle(key)}
        onContextMenu={(e) => {
          e.preventDefault();
          s.showContext(e.clientX, e.clientY, sectionMenu(opts.hideLabel ?? `Hide all ${label.toLowerCase()}`, opts.onHide, col, () => toggle(key), maximized === key, () => setMaximized(maximized === key ? null : key), visible, setVisible));
        }}
      >
        <ChevronDown size={13} className="ls-chevron" />
        <span className="ls-name">{t(label)}{count !== null && <span className="ls-count">{count}</span>}</span>
        {opts.onAdd && (
          <span
            className="ls-action" role="button" title={opts.addTitle ?? 'Add'}
            onClick={(e) => { e.stopPropagation(); opts.onAdd!(); }}
          ><Plus size={14} /></span>
        )}
      </button>
    );
  };

  const branchMenu = (b: BranchInfo, remote = false): ContextItem[] => {
    if (!remote) {
      return [
        { label: 'Checkout', icon: <Check size={13} />, disabled: b.isCurrent, onClick: () => b.isCurrent ? undefined : checkoutBranchAction(b.name) },
        { label: `Merge ${b.name} into current`, icon: <GitMerge size={13} />, disabled: b.isCurrent || snap.head.type !== 'branch', onClick: () => void mergeBranchAction(b.name) },
        { label: `Revise current on top of ${b.name} (rebase)…`, icon: <GitCommitHorizontal size={13} />, disabled: b.isCurrent || snap.head.type !== 'branch', onClick: () => void rebaseOntoAction(b.name) },
        { label: 'Jump to branch head', icon: <GitCommitHorizontal size={13} />, onClick: () => s.selectCommit(repoPath, b.sha) },
        { label: `Compare ${b.name} with ${snap.head.branch ?? 'current branch'}`, icon: <FileCode2 size={13} />, disabled: b.isCurrent, onClick: () => s.openDiff(repoPath, { type: 'range', from: snap.head.branch ?? 'HEAD', to: b.name }, { label: `Compare ${b.name} with ${snap.head.branch ?? 'HEAD'}` }) },
        { separator: true },
        { label: 'Create branch here…', icon: <Plus size={13} />, onClick: () => void createBranchAction(b.sha) },
        { label: 'Review & revise commits from here (interactive rebase)…', icon: <GitCommitHorizontal size={13} />, onClick: () => openInteractiveRebase(b.sha) },
        { label: 'Summarize branch with AI', icon: <Info size={13} />, onClick: () => void explainAction('explain-branch', { branch: b.name, base: b.upstream || '' }, `Summarize branch ${b.name}`) },
        { label: 'Create pull request…', icon: <GitPullRequest size={13} />, onClick: () => createPullRequestFromBranch(b.name) },
        { separator: true },
        { label: 'Rename branch…', icon: <Pencil size={13} />, onClick: () => void renameBranchAction(b.name) },
        { label: 'Delete branch…', icon: <Trash2 size={13} />, danger: true, disabled: b.isCurrent, onClick: () => void deleteBranchAction(b.name) },
        { separator: true },
        { label: b.upstream ? `Unset upstream (${b.upstream})` : 'Set upstream…', icon: <Cloud size={13} />, onClick: () => void setUpstreamAction(b) },
        { label: 'Push branch', icon: <ArrowUp size={13} />, disabled: !b.isCurrent, onClick: () => void pushBranchDirect(repoPath, snap, b.name) },
        { separator: true },
        { label: b.isPinned ? 'Unpin branch' : 'Pin to Left', icon: <Pin size={13} />, onClick: () => void pinBranch(b) },
        { label: 'Isolate in graph', icon: <Zap size={13} />, onClick: () => solo(b.name) },
        { label: 'Copy branch name', icon: <Copy size={13} />, onClick: () => void copy(b.name, 'Branch') },
        { label: 'Copy commit SHA', icon: <Copy size={13} />, onClick: () => void copy(b.sha, 'SHA') },
      ];
    }
    return [
      { label: `Checkout ${b.remoteBranch || b.name} as local branch`, icon: <GitBranch size={13} />, onClick: () => void checkoutBranchAction(b.name, true) },
      { label: 'Merge into current branch', icon: <GitMerge size={13} />, disabled: snap.head.type !== 'branch', onClick: () => void mergeBranchAction(b.name) },
      { label: 'Revise current on top of this remote branch (rebase)…', icon: <GitCommitHorizontal size={13} />, disabled: snap.head.type !== 'branch', onClick: () => void rebaseOntoAction(b.name) },
      { separator: true },
      { label: 'Delete remote branch…', icon: <Trash2 size={13} />, danger: true, onClick: () => void deleteRemoteBranchFlow(repoPath, b) },
      { label: `Fetch ${b.remote ?? ''}`, icon: <RefreshCw size={13} />, onClick: () => void fetchActiveRepo(b.remote) },
      { label: 'Prune remote-tracking refs', icon: <RefreshCw size={13} />, onClick: async () => { try { await s.git(repoPath, 'pruneRemotes', { remote: b.remote }); s.toast('success', 'Remote pruned', b.remote); } catch { /* shown */ } } },
      { separator: true },
      { label: 'Isolate in graph', icon: <Zap size={13} />, onClick: () => solo(b.name) },
      { label: 'Copy remote branch name', icon: <Copy size={13} />, onClick: () => void copy(b.name, 'Remote branch') },
    ];
  };

  const tagMenu = (t: TagInfo): ContextItem[] => [
    { label: 'Checkout tag (detached HEAD)', icon: <Tag size={13} />, onClick: async () => { const ok = await s.confirmDialog({ title: `Checkout tag ${t.name}?`, message: 'Checking out a tag puts the repository in detached HEAD state. Create a branch if you want to keep new commits.', confirmLabel: 'Checkout tag', onConfirm: async () => { await s.git(repoPath, 'checkout', { target: t.name }); } }); void ok; } },
    { label: 'Create branch here…', icon: <Plus size={13} />, onClick: () => void createBranchAction(t.targetSha) },
    { label: 'Create worktree from here…', icon: <Layers size={13} />, onClick: () => void createWorktreeAction(t.targetSha) },
    { separator: true },
    { label: `Fast-forward current branch to ${t.name}`, icon: <ArrowUp size={13} />, disabled: snap.head.type !== 'branch', onClick: () => void fastForwardCurrentToTag(repoPath, t) },
    { label: `Merge tag ${t.name} into current branch…`, icon: <GitMerge size={13} />, disabled: snap.head.type !== 'branch', onClick: () => void mergeBranchAction(t.name) },
    { label: `Revise current on top of ${t.name} (rebase)…`, icon: <GitCommitHorizontal size={13} />, disabled: snap.head.type !== 'branch', onClick: () => void rebaseOntoAction(t.name) },
    { label: 'Cherry-pick tagged commit', icon: <GitCommitHorizontal size={13} />, disabled: snap.head.type !== 'branch', onClick: () => void cherryPickAction([t.targetSha]) },
    { label: 'Revert tagged commit…', icon: <RotateCcw size={13} />, disabled: snap.head.type !== 'branch', onClick: () => void revertCommitAction(t.targetSha) },
    { separator: true },
    { label: t.message ? 'Edit tag annotation…' : 'Annotate tag…', icon: <Pencil size={13} />, onClick: () => void annotateTagFlow(t) },
    { label: 'Create release from this tag…', icon: <Tag size={13} />, onClick: () => void createReleaseAction(t.targetSha) },
    { label: 'Create patch from commit', icon: <FileCode2 size={13} />, onClick: () => void createPatchAction(t.targetSha) },
    { label: 'Push all tags', icon: <ArrowUp size={13} />, disabled: snap.remotes.length === 0, onClick: async () => { try { await s.git(repoPath, 'pushTags', {}); s.toast('success', 'Tags pushed'); } catch { /* shown */ } } },
    { label: 'Copy tag name', icon: <Copy size={13} />, onClick: () => void copy(t.name, 'Tag') },
    { label: 'Copy tagged commit SHA', icon: <Copy size={13} />, onClick: () => void copy(t.targetSha, 'Tag target SHA') },
    { separator: true },
    { label: 'Delete tag locally…', icon: <Trash2 size={13} />, danger: true, onClick: () => void deleteTagAction(t.name) },
    ...(snap.remotes.length > 0 ? [{ label: 'Delete tag on remote…', icon: <Trash2 size={13} />, danger: true, onClick: () => void deleteTagOnRemote(t.name) }] : []),
  ];

  const stashMenu = (st: StashInfo): ContextItem[] => [
    { label: 'Apply stash', icon: <Play size={13} />, onClick: () => void stashApplyAction(st.index, false) },
    { label: 'Restore stash', icon: <Archive size={13} />, onClick: () => void stashApplyAction(st.index, true) },
    { label: 'Create branch from stash…', icon: <GitBranch size={13} />, onClick: () => void stashBranchAction(st.index) },
    { separator: true },
    { label: 'Copy stash SHA', icon: <Copy size={13} />, onClick: () => void copy(st.sha, 'Stash SHA') },
    { label: 'Drop stash…', icon: <Trash2 size={13} />, danger: true, onClick: () => void stashDropAction(st.index) },
  ];

  const sectionsDom: ReactNode[] = [];

  sectionsDom.push(
    <div className="left-section" key="local">
      {head('local', 'Local', localBranches.length || snap.branches.filter((b) => !b.isRemote).length, {
        hideLabel: 'Hide all local branches', onHide: () => window.dispatchEvent(new CustomEvent('atlas:hide-branches', { detail: { repoPath, kind: 'local', hide: true } })),
      })}
      {!collapsed.local && visible.local !== false && (!maximized || maximized === 'local') && (
        <div className="left-section-body">
          {localBranches.length === 0 && <div className="left-empty">{filter ? 'No matching local branches.' : 'No local branches yet.'}</div>}
          {localBranches.map((b) => (
            <div
              key={b.ref}
              role="button"
              tabIndex={0}
              className={`left-row ${b.isCurrent ? 'current' : ''}`}
              style={{ borderLeftColor: localBranchColor(b), cursor: 'pointer' }}
              title={`${b.name}${b.upstream ? ` → ${b.upstream}` : ''} • ${b.subject ?? ''}`}
              onClick={() => { if (!b.isCurrent) void checkoutBranchAction(b.name); }}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!b.isCurrent) void checkoutBranchAction(b.name); }
              }}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); s.showContext(e.clientX, e.clientY, branchMenu(b)); }}
            >
              <span className="lr-icon">{b.isCurrent ? <Check size={14} color="var(--success)" /> : b.isPinned ? <Pin size={13} className="lr-pin" /> : <GitBranch size={14} />}</span>
              <span className="lr-name">{b.name}</span>
              <span className="lr-actions">
                <button type="button" className="mini-btn" title="Pin / unpin" aria-label={`Pin or unpin ${b.name}`} onClick={(e) => { e.stopPropagation(); void pinBranch(b); }}><Pin size={11} /></button>
              </span>
              {b.isGone && <span className="lr-badge gone" title="Upstream branch is gone">gone</span>}
              {b.ahead > 0 && <span className="lr-badge up" title="Ahead of upstream">↑{b.ahead}</span>}
              {b.behind > 0 && <span className="lr-badge down" title="Behind upstream">↓{b.behind}</span>}
              {b.isPinned && <Pin size={11} className="lr-pin" />}
            </div>
          ))}
        </div>
      )}
    </div>,
  );

  sectionsDom.push(
    <div className="left-section" key="remote">
      {head('remote', 'Remote', remoteBranches.length, {
        hideLabel: 'Hide all remotes', onHide: () => window.dispatchEvent(new CustomEvent('atlas:hide-branches', { detail: { repoPath, kind: 'remote', hide: true } })),
        onAdd: () => void addRemoteAction(), addTitle: 'Add remote',
      })}
      {!collapsed.remote && visible.remote !== false && (!maximized || maximized === 'remote') && (
        <div className="left-section-body">
          {snap.remotes.length === 0 && <div className="left-empty">No remotes. Add one to fetch, pull and push.</div>}
          {snap.remotes.map((r) => (
            <div key={r.name} className="u-d-flex u-fd-column">
              <button
                className="left-row"
                title={`${r.name}: ${r.fetchUrl}`}
                onClick={() => void fetchActiveRepo(r.name)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  s.showContext(e.clientX, e.clientY, [
                    { label: `Fetch ${r.name}`, icon: <RefreshCw size={13} />, onClick: () => void fetchActiveRepo(r.name) },
                    ...remoteWebItems(r),
                    { label: 'Edit remote URL…', icon: <Pencil size={13} />, onClick: () => void editRemoteUrlAction(r.name, r.fetchUrl) },
                    { label: 'Copy fetch URL', icon: <Copy size={13} />, onClick: () => void copy(r.fetchUrl, 'Remote URL') },
                    { label: `Prune ${r.name}`, icon: <RefreshCw size={13} />, onClick: async () => { try { await s.git(repoPath, 'pruneRemotes', { remote: r.name }); s.toast('success', 'Remote pruned', r.name); } catch { /* shown */ } } },
                    { separator: true },
                    { label: 'Remove remote…', icon: <Trash2 size={13} />, danger: true, onClick: () => void removeRemoteAction(r.name) },
                  ]);
                }}
              >
                <span className="lr-icon"><Cloud size={14} /></span>
                <span className="lr-name">{r.name}</span>
                <span className="lr-sub">{remoteBranches.filter((b) => b.remote === r.name).length} branches</span>
                {(() => {
                  const link = repoWebLink(r.fetchUrl) ?? repoWebLink(r.pushUrl);
                  return link ? (
                    <span className="lr-actions">
                      <span
                        className="mini-btn"
                        title={`${link.label} in browser — ${link.url}`}
                        onClick={(e) => { e.stopPropagation(); void openRepoWebLink(link, snap.name); }}
                      >
                        <ExternalLink size={11} />
                      </span>
                    </span>
                  ) : null;
                })()}
              </button>
              {remoteBranches.filter((b) => b.remote === r.name && (!filter || b.name.toLowerCase().includes(filter.toLowerCase()))).map((b) => (
                <button
                  key={b.ref}
                  className="left-row u-pl-22"
                  title={b.name}
                  onClick={() => void checkoutBranchAction(b.name, true)}
                  onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); s.showContext(e.clientX, e.clientY, branchMenu(b, true)); }}
                >
                  <span className="lr-icon"><GitBranch size={13} /></span>
                  <span className="lr-name">{b.remoteBranch || b.name}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>,
  );

  sectionsDom.push(
    <div className="left-section" key="stashes">
      {head('stashes', 'Stashes', stashes.length, {
        hideLabel: 'Hide all stashes', onHide: () => window.dispatchEvent(new CustomEvent('atlas:hide-branches', { detail: { repoPath, kind: 'stash', hide: true } })),
        onAdd: () => void stashPushAction(), addTitle: 'Stash changes',
      })}
      {!collapsed.stashes && visible.stashes !== false && (!maximized || maximized === 'stashes') && (
        <div className="left-section-body">
          {stashes.length === 0 && <div className="left-empty">No stashes. Use Stash in the toolbar to shelve work in progress.</div>}
          {stashes.map((st) => (
            <button
              key={st.sha + st.index}
              className="left-row stash-row"
              title={`stash@{${st.index}}: ${st.message}`}
              onClick={() => s.selectStash(repoPath, st.index, st.sha)}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); s.showContext(e.clientX, e.clientY, stashMenu(st)); }}
            >
              <span className="lr-icon"><Archive size={13} color="var(--purple)" /></span>
              <span className="lr-name">{st.message}</span>
              <span className="lr-sub">{st.timestamp ? relativeTime(st.timestamp) : `stash@{${st.index}}`}</span>
            </button>
          ))}
        </div>
      )}
    </div>,
  );

  if (visible.worktrees !== false && snap.worktrees.length > 0) {
    sectionsDom.push(
      <div className="left-section" key="worktrees">
        {head('worktrees', 'Worktrees', snap.worktrees.length, { onAdd: () => void createWorktreeAction(snap.head.sha), addTitle: 'Create worktree' })}
        {!collapsed.worktrees && (!maximized || maximized === 'worktrees') && (
          <div className="left-section-body">
            {snap.worktrees.map((w) => (
              <button
                key={w.path}
                className="left-row"
                title={w.path}
                onClick={() => { if (w.missing) s.toast('warning', 'Worktree is missing', w.path); else void s.openRepo(w.path); }}
                onContextMenu={(e) => {
                  e.preventDefault(); e.stopPropagation();
                  s.showContext(e.clientX, e.clientY, [
                    { label: 'Open in new tab', icon: <FolderOpen size={13} />, disabled: w.missing, onClick: () => void s.openRepo(w.path) },
                    { label: 'Show in file manager', icon: <Folder size={13} />, disabled: w.missing, onClick: () => { void window.atlas.app.openPath(w.path); } },
                    { label: 'Copy worktree path', icon: <Copy size={13} />, onClick: () => void copy(w.path, 'Worktree path') },
                    { separator: true },
                    { label: w.locked ? 'Unlock worktree' : 'Lock worktree…', icon: w.locked ? <Unlock size={13} /> : <Lock size={13} />, onClick: async () => { try { if (w.locked) { await s.git(repoPath, 'lockWorktree', { path: w.path, lock: false }); s.toast('success', 'Worktree unlocked'); } else { const v = await s.openForm({ title: 'Lock worktree', submitLabel: 'Lock', size: 'sm', fields: [{ name: 'reason', label: 'Reason (optional)', placeholder: 'e.g. agent run active' }], onSubmit: async (val) => { await s.git(repoPath, 'lockWorktree', { path: w.path, lock: true, reason: String(val.reason) || undefined }); s.toast('success', 'Worktree locked'); } }); void v; } } catch { /* shown */ } } },
                    { label: 'Remove worktree…', icon: <Trash2 size={13} />, danger: true, disabled: w.isMain, onClick: () => void removeWorktreeAction(w.path, w.branch) },
                    { label: 'Prune stale worktrees', icon: <RefreshCw size={13} />, onClick: async () => { try { await s.git(repoPath, 'pruneWorktrees', undefined); s.toast('success', 'Stale worktrees pruned'); } catch { /* shown */ } } },
                  ]);
                }}
              >
                <span className="lr-icon">{w.locked ? <Lock size={13} /> : <Layers size={13} />}</span>
                <span className="lr-name">{w.branch || (w.detached ? `detached ${shortSha(w.head)}` : w.path.split(/[\\/]/).filter(Boolean).pop())}</span>
                <span className="lr-sub">{w.isMain ? 'main' : w.path.split(/[\\/]/).filter(Boolean).pop()}</span>
              </button>
            ))}
          </div>
        )}
      </div>,
    );
  }

  if (visible.submodules !== false && snap.submodules.length > 0) {
    sectionsDom.push(
      <div className="left-section" key="submodules">
        {head('submodules', 'Submodules', snap.submodules.length, {
          addTitle: 'Add submodule',
          onAdd: () => void addSubmoduleFlow(repoPath, snap),
        })}
        {!collapsed.submodules && (!maximized || maximized === 'submodules') && (
          <div className="left-section-body">
            {snap.submodules.map((sm) => (
              <button
                key={sm.path}
                className="left-row"
                title={`${sm.path} • ${sm.url} • ${sm.status ?? ''}`}
                onClick={() => { void openSubmodule(repoPath, sm.path); }}
                onContextMenu={(e) => {
                  e.preventDefault(); e.stopPropagation();
                  s.showContext(e.clientX, e.clientY, [
                    { label: 'Open submodule', icon: <FolderOpen size={13} />, onClick: () => void openSubmodule(repoPath, sm.path) },
                    { label: 'Update / initialize submodules', icon: <RefreshCw size={13} />, onClick: () => void submoduleCmd(repoPath, { action: 'update', path: sm.path, recursive: true }, 'Submodule updated') },
                    { label: 'Sync submodule URLs', icon: <RefreshCw size={13} />, onClick: () => void submoduleCmd(repoPath, { action: 'sync', path: sm.path, recursive: true }, 'Submodule synced') },
                    { separator: true },
                    { label: 'Deinitialize submodule…', icon: <Trash2 size={13} />, danger: true, onClick: async () => { const ok = await s.confirmDialog({ title: `Deinitialize ${sm.path}?`, danger: true, confirmLabel: 'Deinitialize', message: 'Removes the submodule working tree and unregisters it from .git/config. The entry in .gitmodules is kept.', onConfirm: async () => { await submoduleCmd(repoPath, { action: 'deinit', path: sm.path }, 'Submodule deinitialized'); } }); void ok; } },
                  ]);
                }}
              >
                <span className="lr-icon"><Boxes size={13} /></span>
                <span className="lr-name">{sm.path}</span>
                <span className="lr-badge">{sm.status === 'not-initialized' ? 'uninit' : sm.status === 'up-to-date' ? '✓' : sm.status ?? 'sub'}</span>
              </button>
            ))}
          </div>
        )}
      </div>,
    );
  }

  sectionsDom.push(
    <div className="left-section" key="tags">
      {head('tags', 'Tags', tags.length, {
        hideLabel: 'Hide all tags', onHide: () => window.dispatchEvent(new CustomEvent('atlas:hide-branches', { detail: { repoPath, kind: 'tag', hide: true } })),
        onAdd: () => void createTagAction(), addTitle: 'Create tag',
      })}
      {!collapsed.tags && visible.tags !== false && (!maximized || maximized === 'tags') && (
        <div className="left-section-body">
          {tags.length === 0 && <div className="left-empty">{filter ? 'No matching tags.' : 'No tags yet.'}</div>}
          {tags.map((t) => (
            <button
              key={t.ref}
              className="left-row"
              title={`${t.name}${t.message ? ` — ${t.message}` : ''}`}
              onClick={() => s.selectCommit(repoPath, t.targetSha)}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); s.showContext(e.clientX, e.clientY, tagMenu(t)); }}
            >
              <span className="lr-icon"><Tag size={13} color="var(--tag)" /></span>
              <span className="lr-name">{t.name}</span>
              <span className="lr-sub">{t.annotated ? 'annotated' : 'lightweight'}</span>
            </button>
          ))}
        </div>
      )}
    </div>,
  );

  if (visible.workspaces !== false && s.workspaces.length > 0) {
    sectionsDom.push(
      <div className="left-section" key="workspaces">
        {head('workspaces', 'Repo Groups', s.workspaces.length, { addTitle: 'Create repo group', onAdd: () => void workspaceForm() })}
        {!collapsed.workspaces && (!maximized || maximized === 'workspaces') && (
          <div className="left-section-body">
            {s.workspaces.map((ws) => (
              <button key={ws.id} className="left-row" onClick={() => s.newTab('repo-management', { title: `Group · ${ws.name}`, data: { workspaceId: ws.id } })} title={ws.description || ws.name}>
                <span className="color-dot" style={{ background: ws.color }} />
                <span className="lr-name">{ws.name}</span>
                <span className="lr-sub">{ws.repoPaths.length} repos</span>
              </button>
            ))}
          </div>
        )}
      </div>,
    );
  }

  const quickLinks = [
    { label: 'Pull Requests', icon: <GitPullRequest size={13} />, sub: 'this repository', title: `Open pull requests in ${snap.name}`, onClick: () => openPullRequestsForRepo(repoPath), count: undefined as number | undefined },
    { label: 'All Pull Requests', icon: <GitPullRequest size={13} />, sub: 'all repositories', title: 'Open pull requests across all repositories and connected integrations', onClick: () => s.newTab('pull-requests', { title: 'All Pull Requests', data: { scoped: false } }), count: undefined },
    { label: 'Issues', icon: <CircleDot size={13} />, title: 'Open issues', onClick: () => s.newTab('issues'), count: undefined },
    { label: 'Repo Groups & Repos', icon: <FolderGit2 size={13} />, title: 'Open repository management', onClick: () => s.newTab('repo-management'), count: s.workspaces.length || undefined },
    { label: 'Team & Organization', icon: <Users size={13} />, title: 'Open Team & Organization', onClick: () => s.newTab('team'), count: undefined },
  ];

  const repoAgents = s.agentSessions.filter((x) => !x.isTerminal && x.repoPath.toLowerCase() === repoPath.toLowerCase());
  const defaultAgent = s.prefs.defaultCodingAgent || 'claude';
  const detection = s.agentDetections.find((d) => d.kind === defaultAgent);
  const agentQuery = agentFilter.trim().toLowerCase();
  const shownAgents = repoAgents.filter((x) => !agentQuery || `${x.branch} ${x.agentLabel} ${x.repoPath}`.toLowerCase().includes(agentQuery));
  const sessionPaths = new Set(repoAgents.map((x) => x.worktreePath.toLowerCase()));
  const plainWorktrees = snap.worktrees.filter((w) => w.path.toLowerCase() !== repoPath.toLowerCase() && !sessionPaths.has(w.path.toLowerCase()));

  return (
    <div className="left-panel" style={{ width: s.leftWidth }}>
      <div className="left-top">
        <div className="left-top-row">
          <div className="segmented grow">
            <button className={s.leftMode === 'list' ? 'active' : ''} onClick={() => s.setLeftMode('list')}><GitBranch size={13} /> References</button>
            <button className={s.leftMode === 'agents' ? 'active' : ''} onClick={() => s.setLeftMode('agents')}><Boxes size={13} /> Agent Tideboard</button>
          </div>
          {s.leftMode === 'list' ? (
            <button className="icon-btn sm" title="Refresh references" onClick={() => void refreshActiveRepo()}><RefreshCw size={14} /></button>
          ) : (
            <button className="icon-btn sm" title="Refresh Agent Tideboard runs & worktrees" onClick={() => { void s.refreshAgents(); void refreshActiveRepo(); }}><RefreshCw size={14} /></button>
          )}
        </div>
        {s.leftMode === 'list' ? (
          <>
            <div className="left-viewing">
              <span>Viewing {localBranches.length + remoteBranches.length + tags.length + stashes.length + snap.worktrees.length + snap.submodules.length}</span>
              {maximized && <button className="link-btn" onClick={() => setMaximized(null)}>Show all sections</button>}
            </div>
            <div className="filter-input-wrap">
              <Search size={13} />
              <input className="filter-input" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter refs & tags" aria-label="Filter branches, tags and stashes" />
            </div>
          </>
        ) : (
          <>
            <div className="left-viewing"><span>Worktrees {snap.worktrees.length} · Runs {repoAgents.length}</span></div>
            <div className="filter-input-wrap"><Search size={13} /><input className="filter-input" value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)} placeholder="Filter worktrees & runs" /></div>
          </>
        )}
      </div>
      <div className="left-scroll">
        {s.leftMode === 'list' ? (
          <>
            {sectionsDom}
            <div className="left-section">
              <div className="left-section-head u-cursor-default"><span className="ls-name u-pl-19">Integrations</span></div>
              <div className="left-section-body">
                {quickLinks.map((q) => (
                  <button key={q.label} className="left-row" onClick={q.onClick} title={q.title}>
                    <span className="lr-icon">{q.icon}</span><span className="lr-name">{q.label}</span>
                    {q.sub ? <span className="lr-sub">{q.sub}</span> : q.count !== undefined && <span className="lr-sub">{q.count}</span>}
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : (
          <div className="agent-panel">
            <div className="agent-primary">
              <button className="btn primary" onClick={() => s.openCustomModal('new-agent')}><Plus size={14} /> Start {AGENT_LABELS[defaultAgent]?.label ?? 'Agent'}</button>
              <button className="btn outline u-flex-0-0-auto" title="Coding agent settings" onClick={() => s.setPreferencesOpen(true, 'Tools & Agents')}><Zap size={14} /></button>
            </div>
            {detection && !detection.installed && (
              <div className="notice warn u-fs-11-5">
                <span><b>{detection.label}</b> was not found on PATH. {detection.installHint} <button className="link-btn" onClick={() => s.setPreferencesOpen(true, 'Tools & Agents')}>Choose another agent</button></span>
              </div>
            )}
            {shownAgents.length === 0 && plainWorktrees.length === 0 && (
              <div className="left-empty u-p-12-4">No agent runs or extra worktrees for this repository. Start a run to create an isolated worktree and terminal.</div>
            )}
            {shownAgents.map((sess) => (
              <div
                key={sess.id}
                className={`agent-card ${s.terminalSessionId === sess.id && s.terminalOpen ? 'active' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => s.setTerminal(true, sess.id)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); s.setTerminal(true, sess.id); }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  s.showContext(e.clientX, e.clientY, [
                    { label: 'Open worktree & review changes', icon: <FolderOpen size={13} />, onClick: () => void s.openRepo(sess.worktreePath) },
                    { label: 'Open terminal', icon: <SquareTerminal size={13} />, onClick: () => s.setTerminal(true, sess.id) },
                    { label: 'Open worktree folder', icon: <FolderOpen size={13} />, onClick: () => { void window.atlas.app.openPath(sess.worktreePath); } },
                    { label: 'Copy worktree path', icon: <Copy size={13} />, onClick: () => void s.toast('success', 'Copied', sess.worktreePath) },
                    { separator: true },
                    { label: 'Restart agent', icon: <RotateCcw size={13} />, onClick: () => void restartAgent(sess.id) },
                    { label: 'Stop agent', icon: <CircleStop size={13} />, disabled: sess.status !== 'running' && sess.status !== 'starting', onClick: () => void stopAgent(sess.id) },
                    { label: 'Push run branch', icon: <ArrowUp size={13} />, onClick: () => void pushSession(sess) },
                    { label: 'Create pull request…', icon: <GitPullRequest size={13} />, onClick: () => void prFromSession(sess) },
                    { separator: true },
                    { label: 'Remove run & worktree…', icon: <Trash2 size={13} />, danger: true, onClick: () => void removeSessionFlow(sess) },
                  ]);
                }}
              >
                <div className="agent-card-top">
                  <span className={`status-dot ${sess.status}`} />
                  <GitBranch size={13} />
                  <span className="ac-branch">{sess.branch}</span>
                  <span className="badge">{sess.agentLabel}</span>
                </div>
                <div className="agent-card-sub"><Folder size={12} /> {sess.repoPath.split(/[\\/]/).filter(Boolean).pop()}</div>
                <div className="agent-card-meta">
                  <span className={`pill-status ${sess.status}`}>{sess.status}</span>
                  {(sess.changedFiles ?? 0) > 0 && <span className="warning-text"><Pencil size={11} /> {sess.changedFiles} changed</span>}
                  {(sess.ahead ?? 0) > 0 && <span className="success-text">↑{sess.ahead}</span>}
                  {(sess.behind ?? 0) > 0 && <span className="warning-text">↓{sess.behind}</span>}
                  {sess.error && <span className="danger-text" title={sess.error}><CircleStop size={11} /> {sess.error.slice(0, 34)}</span>}
                </div>
                <div className="agent-card-actions" onClick={(e) => e.stopPropagation()}>
                  <button className="mini-btn" title="Open this agent worktree to review, discard, reset or revert changes" onClick={() => void s.openRepo(sess.worktreePath)}><FolderOpen size={11} /> Review</button>
                  <button className="mini-btn accent" onClick={() => s.setTerminal(true, sess.id)}><SquareTerminal size={11} /> Terminal</button>
                  <button className="mini-btn" onClick={() => void restartAgent(sess.id)}><RotateCcw size={11} /> Restart</button>
                  {(sess.status === 'running' || sess.status === 'starting') && <button className="mini-btn" onClick={() => void stopAgent(sess.id)}><CircleStop size={11} /> Stop</button>}
                  <button className="mini-btn" onClick={() => void pushSession(sess)}><ArrowUp size={11} /> Push</button>
                  <button className="mini-btn" onClick={() => void prFromSession(sess)}><GitPullRequest size={11} /> PR</button>
                  <button className="mini-btn danger" onClick={() => void removeSessionFlow(sess)}><Trash2 size={11} /> Remove</button>
                </div>
              </div>
            ))}
            {plainWorktrees.map((w) => {
              const openWorktree = (): void => { if (!w.missing) void s.openRepo(w.path); };
              return (
                <div
                  key={w.path}
                  className="agent-card"
                  role="button"
                  tabIndex={0}
                  onClick={openWorktree}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openWorktree(); }
                  }}
                >
                  <div className="agent-card-top"><GitBranch size={13} /><span className="ac-branch">{w.branch || `detached ${shortSha(w.head)}`}</span>{w.locked && <Lock size={12} />}</div>
                  <div className="agent-card-sub"><Folder size={12} /> {w.path.split(/[\\/]/).filter(Boolean).pop()} <span className="dim">· worktree</span></div>
                  <div className="agent-card-actions" onClick={(e) => e.stopPropagation()}>
                    <button className="mini-btn accent" onClick={() => void s.openRepo(w.path)}><FolderOpen size={11} /> Open</button>
                    <button className="mini-btn danger" onClick={() => void removeWorktreeAction(w.path, w.branch)}><Trash2 size={11} /> Remove</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- helpers for panel actions ----------

async function fastForwardCurrentToTag(repoPath: string, tag: TagInfo): Promise<void> {
  const s = useApp.getState();
  const branch = s.repoStates[repoPath]?.head.branch ?? 'current branch';
  const ok = await s.confirmDialog({
    title: `Fast-forward ${branch} to tag ${tag.name}?`, confirmLabel: 'Fast-forward',
    message: `Moves ${branch} forward to the commit tagged ${tag.name} without creating a merge commit. This only works when ${branch} has no commits that are missing from the tag.`,
    onConfirm: async () => {
      try {
        await s.git(repoPath, 'merge', { branch: tag.name, options: { ffOnly: true } }, { silent: true });
        s.toast('success', 'Fast-forward complete', `${branch} now points at ${tag.name}`);
      } catch (err) {
        const msg = (err as { message?: string }).message ?? String(err);
        s.toast('error', 'Fast-forward not possible', `${msg}\nTip: ${branch} has diverged from the tag or the working tree is dirty. Use Merge or Revise on top of the tag instead.`);
      }
    },
  });
  void ok;
}

async function annotateTagFlow(tag: TagInfo): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  await s.openForm({
    title: `Annotate tag ${tag.name}`, submitLabel: 'Save annotation', size: 'sm',
    description: 'Creates or updates an annotated tag pointing at the same commit. The existing tag is replaced locally; push it to share the new annotation.',
    fields: [{ name: 'message', label: 'Tag message', type: 'textarea', rows: 3, value: tag.message ?? '', required: true }],
    onSubmit: async (v) => {
      await s.git(a.repoPath, 'createTag', { name: tag.name, target: tag.targetSha, message: String(v.message).trim(), annotated: true, force: true });
      s.toast('success', 'Tag annotated', tag.name);
    },
  }).catch(() => null);
}

async function pushBranchDirect(repoPath: string, snap: RepoSnapshot, branch: string): Promise<void> {
  const s = useApp.getState();
  const remotes = snap.remotes;
  if (!remotes.length) { void addRemoteAction(); return; }
  const cur = snap.branches.find((b) => b.name === branch);
  const remote = [...remotes].map((r) => r.name).sort((a, b) => b.length - a.length).find((n) => cur?.upstream?.startsWith(`${n}/`)) ?? (remotes.find((r) => r.name === 'origin') ?? remotes[0]).name;
  const remoteBranch = cur?.upstream?.startsWith(`${remote}/`) ? cur.upstream.slice(remote.length + 1) : undefined;
  try {
    await s.git(repoPath, 'push', { remote, branch, remoteBranch, setUpstream: !cur?.upstream });
    s.toast('success', 'Push complete', `${branch} → ${remote}/${remoteBranch ?? branch}`);
  } catch { /* shown */ }
}

async function deleteRemoteBranchFlow(repoPath: string, b: BranchInfo): Promise<void> {
  const s = useApp.getState();
  const remote = b.remote;
  if (!remote) return;
  const branch = b.remoteBranch || b.name.split('/').slice(1).join('/');
  const ok = await s.confirmDialog({
    title: `Delete remote branch ${b.name}?`, danger: true, confirmLabel: 'Delete remote branch',
    message: `Deletes "${branch}" on remote "${remote}". Collaborators tracking this branch will see it as gone.`,
    onConfirm: async () => { await s.git(repoPath, 'deleteRemoteBranch', { remote, branch }); s.toast('success', 'Remote branch deleted', `${remote}/${branch}`); },
  });
  void ok;
}

async function deleteTagOnRemote(name: string): Promise<void> {
  const a = requireRepo();
  if (!a) return;
  const s = useApp.getState();
  const r = await s.openForm({
    title: `Delete tag ${name} on remote`, submitLabel: 'Delete on remote', danger: true, size: 'sm',
    fields: [{ name: 'remote', label: 'Remote', type: 'select', value: a.snap.remotes[0]?.name ?? '', options: a.snap.remotes.map((x) => ({ label: x.name, value: x.name })) }],
    onSubmit: async (v) => { await s.git(a.repoPath, 'deleteTag', { name, remote: String(v.remote) }); s.toast('success', 'Remote tag deleted', name); },
  }).catch(() => null);
  void r;
}

async function addSubmoduleFlow(repoPath: string, snap: RepoSnapshot): Promise<void> {
  const s = useApp.getState();
  await s.openForm({
    title: 'Add Submodule', submitLabel: 'Add submodule', size: 'sm',
    description: 'Clones another repository into a subdirectory and records it in .gitmodules.',
    fields: [
      { name: 'url', label: 'Repository URL', placeholder: 'https://host/org/library.git', required: true },
      { name: 'path', label: 'Path in repository', placeholder: 'libs/library', required: true },
      { name: 'branch', label: 'Track branch (optional)', placeholder: 'main', value: '' },
    ],
    onSubmit: async (v) => {
      const res = await s.git(repoPath, 'submoduleAction', { action: 'add', url: String(v.url), path: String(v.path), branch: String(v.branch).trim() || undefined });
      s.toast('success', 'Submodule added', res.output.split('\n')[0] || String(v.path));
    },
  }).catch(() => null);
  void snap;
}

async function openSubmodule(repoPath: string, subPath: string): Promise<void> {
  const s = useApp.getState();
  const sep = repoPath.includes('\\') ? '\\' : '/';
  const full = `${repoPath}${sep}${subPath.replace(/\//g, sep)}`;
  const snap = await s.openRepo(full);
  if (!snap) s.toast('info', 'Submodule not initialized', 'Initialize or update the submodule before opening it.');
}

async function submoduleCmd(repoPath: string, args: { action: 'init' | 'update' | 'sync' | 'add' | 'deinit'; path?: string; url?: string; branch?: string; recursive?: boolean }, okMsg: string): Promise<void> {
  const s = useApp.getState();
  try {
    await s.git(repoPath, 'submoduleAction', args);
    s.toast('success', okMsg);
  } catch { /* shown */ }
}

async function restartAgent(sessionId: string): Promise<void> {
  const s = useApp.getState();
  try {
    const sess = await window.atlas.agents.invoke('restart', { sessionId });
    s.updateAgentSession(sess);
    s.setTerminal(true, sessionId);
  } catch (err) { s.toast('error', 'Restart failed', (err as { message?: string }).message ?? String(err)); }
}

async function stopAgent(sessionId: string): Promise<void> {
  const s = useApp.getState();
  try { const sess = await window.atlas.agents.invoke('stop', { sessionId }); s.updateAgentSession(sess); } catch (err) { s.toast('error', 'Stop failed', (err as { message?: string }).message ?? String(err)); }
}

async function pushSession(sess: import('../../shared/types').AgentSession): Promise<void> {
  const s = useApp.getState();
  try {
    const snap = await window.atlas.git.invoke(sess.worktreePath, 'getState', undefined);
    const remotes = snap.remotes;
    if (!remotes.length) { s.toast('warning', 'No remote configured', 'Add a remote in the repository before pushing this session branch.'); return; }
    const cur = snap.branches.find((b) => b.name === sess.branch);
    const remote = [...remotes].map((r) => r.name).sort((a, b) => b.length - a.length).find((n) => cur?.upstream?.startsWith(`${n}/`)) ?? (remotes.find((r) => r.name === 'origin') ?? remotes[0]).name;
    const remoteBranch = cur?.upstream?.startsWith(`${remote}/`) ? cur.upstream.slice(remote.length + 1) : undefined;
    await window.atlas.git.invoke(sess.worktreePath, 'push', { remote, branch: sess.branch, remoteBranch, setUpstream: !cur?.upstream });
    s.toast('success', 'Session branch pushed', `${sess.branch} → ${remote}/${remoteBranch ?? sess.branch}`);
    const refreshed = await window.atlas.agents.invoke('refreshStatus', { sessionId: sess.id });
    s.updateAgentSession(refreshed);
  } catch (err) {
    s.toast('error', 'Push from session failed', (err as { message?: string }).message ?? String(err));
  }
}

async function prFromSession(sess: import('../../shared/types').AgentSession): Promise<void> {
  const s = useApp.getState();
  let snap: RepoSnapshot | null = null;
  try { snap = await window.atlas.git.invoke(sess.worktreePath, 'getState', undefined); } catch { /* ignore */ }
  const scope = prScopeFromRemotes(snap?.remotes ?? []);
  const hosting = s.providers.filter((p) => PROVIDER_META[p.kind]?.category === 'hosting');
  const provider = scope ? selectHostingProvider(hosting, { link: scope }) : undefined;
  s.openCustomModal('pr-create', {
    repoPath: sess.worktreePath,
    sourceBranch: sess.branch,
    targetBranch: sess.baseBranch,
    repoFullName: scope?.repoFullName,
    providerId: provider?.id,
  });
}

async function removeSessionFlow(sess: import('../../shared/types').AgentSession): Promise<void> {
  const s = useApp.getState();
  const run = async (force: boolean): Promise<void> => {
    await window.atlas.agents.invoke('remove', { sessionId: sess.id, force, deleteWorktree: true });
    s.removeAgentSession(sess.id);
    s.toast('success', 'Agent run removed', `${sess.branch} worktree cleaned up`);
  };
  try {
    const ok = await s.confirmDialog({
      title: `Remove agent run on ${sess.branch}?`, danger: true, confirmLabel: 'Remove run & worktree',
      message: 'Stops the agent, removes the dedicated worktree directory and leaves the branch itself intact. Uncommitted work inside the worktree will be discarded if force removal is needed.',
      onConfirm: async () => { await run(false); },
    });
    void ok;
  } catch (err) {
    const msg = (err as { message?: string }).message ?? '';
    if (/modified|untracked|dirty/i.test(msg)) {
      const force = await s.confirmDialog({
        title: 'Worktree has uncommitted changes', danger: true, confirmLabel: 'Force remove worktree',
        message: 'Uncommitted changes in the worktree will be permanently discarded. The branch and its commits are kept.',
        details: [msg.split('\n')[0]], onConfirm: async () => { await run(true); },
      });
      void force;
    } else {
      s.toast('error', 'Could not remove run', msg);
    }
  }
}

async function workspaceForm(): Promise<void> {
  const s = useApp.getState();
  const created = await s.openForm({
    title: 'Create Repo Group', submitLabel: 'Create repo group', size: 'sm',
    description: 'Group repositories to filter Radar and run fetch/pull across them.',
    fields: [
      { name: 'name', label: 'Group name', placeholder: 'Platform Team', required: true },
      { name: 'description', label: 'Description (optional)', placeholder: 'What belongs in this repo group?' },
      { name: 'color', label: 'Color', type: 'select', value: '#4f9cff', options: ['#4f9cff', '#34d399', '#f59e0b', '#a78bfa', '#fb7185', '#22d3ee'].map((c) => ({ label: c, value: c })) },
    ],
    onSubmit: async (v) => {
      await window.atlas.repos.saveWorkspace({ id: '', name: String(v.name), description: String(v.description), color: String(v.color), repoPaths: [], createdAt: Date.now(), updatedAt: Date.now() });
    },
  }).catch(() => null);
  if (created) {
    const list = await window.atlas.repos.listWorkspaces().catch(() => s.workspaces);
    // Zustand store has no direct setter; saveWorkspace returns workspaces, so refresh via internal action-less store update:
    useApp.setState({ workspaces: await window.atlas.repos.listWorkspaces() });
    s.toast('success', 'Repo group created', String(created.name));
    void list;
  }
}
