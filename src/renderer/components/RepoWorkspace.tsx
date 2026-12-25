import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, ArchiveRestore, ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Check, ChevronDown, CircleDot, Cloud, Command,
  Download, FolderGit2, GitBranch, GitCommitHorizontal, GitMerge, GitPullRequest, Info, Layers, PanelLeft, PanelLeftClose,
  PanelRight, PanelRightClose, Plus, RefreshCw, Search, SlidersHorizontal, SquareTerminal, Tag, Upload, Zap, FolderOpen, Copy,
  CirclePlus, Rocket, Users, History as HistoryIcon, ListTree, FileDiff, Maximize2, RotateCcw, GitFork, MousePointerClick, Pencil, Sparkles,
  ExternalLink,
} from 'lucide-react';
import { useApp, shortSha } from '../store';
import type { BranchInfo, RepoSnapshot, TabState } from '../../shared/types';
import { GRAPH_PALETTE } from '../../shared/graph';
import { repoWebLinkFromRemotes } from '../../shared/repoUrl';
import { colorForSeed, relativeTime } from '../utils/format';
import { openRepoWebLink } from '../utils/repoBrowser';
import {
  addRemoteAction, changelogAction, checkoutBranchAction, createBranchAction, createTagAction, createWorktreeAction, fetchActiveRepo, generateGitignoreAction, openInteractiveRebase, openPullRequestsForRepo, openRebaseWizard,
  prePushReviewAction, pullActiveRepo, pushActiveRepo, redoActive, refreshActiveRepo, repoBriefAction, runMaintenanceAction, showRepoInfoAction, stashApplyAction, stashPushAction, standupSummaryAction, suggestBranchNameAction, undoActive,
} from '../actions';
import { GraphView } from './GraphView';
import { RightPanel } from './RightPanel';
import { LeftPanel } from './LeftPanel';
import { Avatar, Spinner } from './ui';
import { t } from '../i18n';
import { APP_CONFIG } from '../../shared/config';

// Secondary editors/terminals pull in CodeMirror, Prism, xterm and AI helpers;
// load them only when the user opens the corresponding view.
const AiCopilot = lazy(() => import('./AiCopilot').then((m) => ({ default: m.AiCopilot })));
const DiffView = lazy(() => import('./DiffView').then((m) => ({ default: m.DiffView })));
const ConflictEditor = lazy(() => import('./ConflictEditor').then((m) => ({ default: m.ConflictEditor })));
const BlameView = lazy(() => import('./SubViews').then((m) => ({ default: m.BlameView })));
const HistoryView = lazy(() => import('./SubViews').then((m) => ({ default: m.HistoryView })));
const FileEditorView = lazy(() => import('./SubViews').then((m) => ({ default: m.FileEditorView })));
const TerminalPanel = lazy(() => import('./TerminalPanel').then((m) => ({ default: m.TerminalPanel })));

function ViewFallback() {
  return <div className="lazy-fallback"><Spinner size={20} /></div>;
}

type PullMode = 'ff' | 'ff-only' | 'rebase' | 'merge';

export function RepoWorkspace({ tab }: { tab: TabState }) {
  const s = useApp();
  const repoPath = tab.repoPath ?? '';
  const snap = s.repoStates[repoPath];
  const view = s.views[tab.id] ?? { kind: 'graph' as const };
  const [leftDrag, setLeftDrag] = useState(false);
  const [rightDrag, setRightDrag] = useState(false);
  const cleanupResizeRef = useRef<(() => void) | null>(null);
  useEffect(() => () => { cleanupResizeRef.current?.(); }, []);

  const startResize = (side: 'left' | 'right', e: React.MouseEvent): void => {
    e.preventDefault();
    if (side === 'left') setLeftDrag(true); else setRightDrag(true);
    const startX = e.clientX;
    const startW = side === 'left' ? s.leftWidth : s.rightWidth;
    const zoom = (useApp.getState().zoom || 100) / 100;
    const move = (ev: MouseEvent): void => {
      const delta = (ev.clientX - startX) / zoom;
      if (side === 'left') {
        const w = Math.max(210, Math.min(560, startW + delta));
        useApp.setState({ leftWidth: Math.round(w) });
      } else {
        const w = Math.max(320, Math.min(760, startW - delta));
        useApp.setState({ rightWidth: Math.round(w) });
      }
    };
    const up = (): void => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      cleanupResizeRef.current = null;
      if (side === 'left') setLeftDrag(false); else setRightDrag(false);
      useApp.getState().persistLayout();
    };
    cleanupResizeRef.current = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  if (!snap) {
    return (
      <div className="empty-state">
        <Spinner size={24} />
        <h3>Opening repository…</h3>
        <p>{repoPath}</p>
      </div>
    );
  }

  return (
    <div className="repo-shell">
      <RepoToolbar snap={snap} repoPath={repoPath} tab={tab} />
      <div className="repo-main">
        {!s.leftCollapsed && (
          <>
            <LeftPanel />
            <div className={`resizer ${leftDrag ? 'dragging' : ''}`} onMouseDown={(e) => startResize('left', e)} title="Drag to resize left panel" />
          </>
        )}
        <div className="center-col">
          <div className="center-content">
            <Suspense fallback={<ViewFallback />}>
              {view.kind === 'graph' && <GraphView repoPath={repoPath} snap={snap} />}
              {view.kind === 'diff' && <DiffView repoPath={repoPath} snap={snap} tabId={tab.id} view={view} />}
              {view.kind === 'conflict' && <ConflictEditor repoPath={repoPath} snap={snap} tabId={tab.id} view={view} />}
              {view.kind === 'blame' && <BlameView repoPath={repoPath} tabId={tab.id} view={view} />}
              {view.kind === 'history' && <HistoryView repoPath={repoPath} tabId={tab.id} view={view} />}
              {view.kind === 'file-editor' && <FileEditorView repoPath={repoPath} tabId={tab.id} view={view} />}
            </Suspense>
          </div>
          {s.terminalOpen && (
            <Suspense fallback={null}>
              <TerminalPanel />
            </Suspense>
          )}
        </div>
        {!s.rightCollapsed && (
          <>
            <div className={`resizer ${rightDrag ? 'dragging' : ''}`} onMouseDown={(e) => startResize('right', e)} title="Drag to resize right panel" />
            <RightPanel repoPath={repoPath} snap={snap} tabId={tab.id} />
          </>
        )}
        {s.copilotOpen && (
          <Suspense fallback={null}>
            <AiCopilot repoPath={repoPath} snap={snap} />
          </Suspense>
        )}
      </div>
    </div>
  );
}

function RepoToolbar({ snap, repoPath, tab }: { snap: RepoSnapshot; repoPath: string; tab: TabState }) {
  const s = useApp();
  const undo = s.undoStates[repoPath];
  const [repoMenu, setRepoMenu] = useState(false);
  const [branchMenu, setBranchMenu] = useState(false);
  const [pullMenu, setPullMenu] = useState(false);
  const [pushMenu, setPushMenu] = useState(false);
  const [moreMenu, setMoreMenu] = useState(false);
  const [branchQuery, setBranchQuery] = useState('');
  const [pullMode, setPullMode] = useState<PullMode>(() => {
    try { return (localStorage.getItem(APP_CONFIG.storageKeys.pullMode) as PullMode) || 'ff'; } catch { return 'ff'; }
  });
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try { localStorage.setItem(APP_CONFIG.storageKeys.pullMode, pullMode); } catch { /* ignore */ }
  }, [pullMode]);

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (!rootRef.current?.contains(e.target as Node)) { setRepoMenu(false); setBranchMenu(false); setPullMenu(false); setPushMenu(false); setMoreMenu(false); }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, []);

  useEffect(() => { setBranchQuery(''); }, [branchMenu]);
  const closeAll = (): void => { setRepoMenu(false); setBranchMenu(false); setPullMenu(false); setPushMenu(false); setMoreMenu(false); };
  const currentLabel = snap.head.type === 'detached' ? `detached @ ${shortSha(snap.head.sha)}` : snap.head.type === 'unborn' ? (snap.head.branch ?? 'unborn') : (snap.head.branch ?? 'HEAD');
  const localBranches = snap.branches.filter((b) => !b.isRemote && (!branchQuery.trim() || b.name.toLowerCase().includes(branchQuery.trim().toLowerCase())));
  const remoteBranches = snap.branches.filter((b) => b.isRemote && (!branchQuery.trim() || b.name.toLowerCase().includes(branchQuery.trim().toLowerCase())));
  const recents = s.knownRepos;
  const bookmarkCount = recents.filter((r) => r.bookmark).length;
  const runningSessions = s.agentSessions.filter((x) => x.repoPath.toLowerCase() === repoPath.toLowerCase()).length;
  const aiReady = Boolean(s.prefs.ai?.enabled && s.aiProviders.some((p) => p.configured));
  const webLink = repoWebLinkFromRemotes(snap.remotes);

  const focusSearch = (): void => {
    if (useApp.getState().views[tab.id]?.kind !== 'graph') s.setView(tab.id, { kind: 'graph' });
    setTimeout(() => window.dispatchEvent(new CustomEvent('atlas:focus-commit-search')), 60);
  };

  return (
    <div className="repo-toolbar" ref={rootRef}>
      <div className="repo-toolbar-left">
        <button className="icon-btn" title={s.leftCollapsed ? 'Show left panel (Ctrl+Alt+L)' : 'Hide left panel (Ctrl+Alt+L)'} onClick={() => s.updateLayout({ leftCollapsed: !s.leftCollapsed })}>
          {s.leftCollapsed ? <PanelLeft size={18} /> : <PanelLeftClose size={18} />}
        </button>
        <div className="u-pos-relative">
          <button className="repo-select" onClick={() => { setRepoMenu((v) => !v); closeAll(); setRepoMenu(!repoMenu); }}>
            <span className="rs-label">repository</span>
            <span className="rs-value"><span>{tab.title || snap.name}</span><ChevronDown size={13} /></span>
          </button>
          {repoMenu && (
            <div className="dropdown-panel left u-top-calc-100pct-6 u-w-340" onClick={(e) => e.stopPropagation()}>
              <div className="row u-p-2-6-6">
                <div className="grow">
                  <div className="u-fw-600 u-fs-12-5">{snap.name}</div>
                  <div className="dim ellipsis u-fs-11" title={snap.path}>{snap.path}</div>
                </div>
                <button className="icon-btn sm" title="Refresh recent repositories" onClick={() => void s.refreshKnownRepos()}><RefreshCw size={13} /></button>
              </div>
              <button
                className="dropdown-row"
                title={webLink ? `${webLink.label} — ${webLink.url}` : 'No GitHub/GitLab/Bitbucket/Azure remote URL configured'}
                onClick={() => { closeAll(); void openRepoWebLink(webLink, snap.name); }}
              >
                <ExternalLink size={14} />
                <span className="dr-main">
                  <span className="dr-title">{webLink ? webLink.label.replace(/^Open /, 'Open repository ') : 'Open repository in browser'}</span>
                  <span className="dr-sub">{webLink ? webLink.url : 'No remote web URL configured'}</span>
                </span>
              </button>
              <button className="dropdown-row" onClick={() => { closeAll(); openPullRequestsForRepo(repoPath); }}>
                <GitPullRequest size={14} />
                <span className="dr-main">
                  <span className="dr-title">Pull requests for this repository</span>
                  <span className="dr-sub">Open PRs scoped to {snap.name}</span>
                </span>
              </button>
              <div className="menu-sep" />
              <div className="dropdown-title">Bookmarks</div>
              {bookmarkCount === 0 && <div className="dropdown-hint">Bookmark repositories in Repository Management to pin them here.</div>}
              {recents.filter((r) => r.bookmark).map((r) => (
                <button key={`bm:${r.path}`} className={`dropdown-row ${r.path.toLowerCase() === repoPath.toLowerCase() ? 'active' : ''}`} disabled={r.missing} onClick={() => { closeAll(); if (!r.missing) void s.openRepo(r.path); }}>
                  <GitBranch size={14} /><span className="dr-main"><span className="dr-title">{r.alias || r.name}</span><span className="dr-sub">{r.path}</span></span>
                </button>
              ))}
              <div className="dropdown-title">Recently opened</div>
              {recents.filter((r) => !r.bookmark).slice(0, 10).map((r) => (
                <button key={r.path} className={`dropdown-row ${r.path.toLowerCase() === repoPath.toLowerCase() ? 'active' : ''}`} disabled={r.missing} onClick={() => { closeAll(); if (!r.missing) void s.openRepo(r.path); }}>
                  <span className="color-dot" style={{ background: r.color || colorForSeed(r.name, GRAPH_PALETTE) }} />
                  <span className="dr-main">
                    <span className="dr-title">{r.alias || r.name} {r.dirty && <Pencil size={11} color="var(--warning)" />} {r.missing && <span className="badge red">missing</span>}</span>
                    <span className="dr-sub">{r.path}</span>
                  </span>
                  {r.currentBranch && <span className="dim u-fs-10-5">{r.currentBranch}</span>}
                </button>
              ))}
              <div className="menu-sep" />
              <button className="dropdown-row" onClick={() => { closeAll(); s.newTab('repo-management'); }}><FolderGit2 size={14} /><span className="dr-main"><span className="dr-title">Repository Management</span><span className="dr-sub">Bookmarks, aliases, repo groups & bulk operations</span></span></button>
              <button className="dropdown-row" onClick={() => { closeAll(); void s.openRepoDialog(); }}><FolderOpen size={14} /><span className="dr-main"><span className="dr-title">Open Repository…</span></span></button>
              <button className="dropdown-row" onClick={() => { closeAll(); s.openCustomModal('clone'); }}><Download size={14} /><span className="dr-main"><span className="dr-title">Clone Repository…</span></span></button>
              <button className="dropdown-row" onClick={() => { closeAll(); s.openCustomModal('init'); }}><CirclePlus size={14} /><span className="dr-main"><span className="dr-title">Initialize Repository…</span></span></button>
              <div className="menu-sep" />
              <button className="dropdown-row" onClick={() => { closeAll(); void showRepoInfoAction(); }}><Info size={14} /><span className="dr-main"><span className="dr-title">Repository info…</span><span className="dr-sub">Path, Git version, config and remotes</span></span></button>
              <button className="dropdown-row" onClick={() => { closeAll(); void runMaintenanceAction('gc'); }}><RefreshCw size={14} /><span className="dr-main"><span className="dr-title">Run Git maintenance (gc)…</span><span className="dr-sub">Pack loose objects safely</span></span></button>
              <button className="dropdown-row" onClick={() => { closeAll(); void runMaintenanceAction('fsck'); }}><RefreshCw size={14} /><span className="dr-main"><span className="dr-title">Check repository integrity (fsck)…</span></span></button>
              <div className="menu-sep" />
              <div className="dropdown-title">Atlas AI</div>
              <button className="dropdown-row" onClick={() => { closeAll(); void repoBriefAction(); }}><Sparkles size={14} /><span className="dr-main"><span className="dr-title">Project brief with AI</span><span className="dr-sub">Where am I, what needs attention, what next</span></span></button>
              <button className="dropdown-row" onClick={() => { closeAll(); void standupSummaryAction(); }}><Sparkles size={14} /><span className="dr-main"><span className="dr-title">Standup summary with AI…</span><span className="dr-sub">Status update from recent commits and WIP</span></span></button>
              <button className="dropdown-row" onClick={() => { closeAll(); void changelogAction(); }}><Sparkles size={14} /><span className="dr-main"><span className="dr-title">Generate changelog with AI…</span><span className="dr-sub">Markdown release notes from a commit range</span></span></button>
              <button className="dropdown-row" onClick={() => { closeAll(); s.openCopilot('guide'); }}><Sparkles size={14} /><span className="dr-main"><span className="dr-title">Open Atlas AI</span><span className="dr-sub">Lifecycle actions, chat and plain-English Git tasks</span></span></button>
            </div>
          )}
        </div>
        <button
          className={`repo-web-link ${webLink ? '' : 'empty'}`}
          title={webLink ? `${webLink.label} in your browser — ${webLink.url}` : 'Open repository in browser (no remote web URL configured)'}
          aria-label={webLink ? webLink.label : 'Open repository in browser'}
          onClick={() => { closeAll(); void openRepoWebLink(webLink, snap.name); }}
        >
          <ExternalLink size={14} />
        </button>
        <div className="repo-divider" />
        <div className="u-pos-relative">
          <button className="branch-select" onClick={() => { setBranchMenu((v) => !v); setRepoMenu(false); setPullMenu(false); setPushMenu(false); setMoreMenu(false); }}>
            <span className="rs-label">branch</span>
            <span className="bs-value">
              <span className="color-dot" style={{ background: colorForSeed(currentLabel, GRAPH_PALETTE) }} />
              <span>{currentLabel}</span>
              {snap.ahead > 0 && <span className="success-text u-fs-11">↑{snap.ahead}</span>}
              {snap.behind > 0 && <span className="warning-text u-fs-11">↓{snap.behind}</span>}
              <ChevronDown size={13} />
            </span>
          </button>
          {branchMenu && (
            <div className="dropdown-panel left u-top-calc-100pct-6 u-w-310" onClick={(e) => e.stopPropagation()}>
              <input className="dropdown-search" autoFocus value={branchQuery} onChange={(e) => setBranchQuery(e.target.value)} placeholder="Search branches…" />
              <div className="dropdown-title">Local branches</div>
              {localBranches.length === 0 && <div className="dropdown-hint">No matching local branches.</div>}
              {localBranches.map((b) => (
                <button key={b.ref} className={`dropdown-row ${b.isCurrent ? 'active' : ''}`} onClick={() => { closeAll(); if (!b.isCurrent) void checkoutBranchAction(b.name); }}>
                  {b.isCurrent ? <Check size={14} color="var(--success)" /> : <GitBranch size={14} />}
                  <span className="dr-main"><span className="dr-title">{b.name}</span><span className="dr-sub">{b.subject ?? ''}</span></span>
                  {b.ahead > 0 && <span className="lr-badge up">↑{b.ahead}</span>}{b.behind > 0 && <span className="lr-badge down">↓{b.behind}</span>}
                </button>
              ))}
              {remoteBranches.length > 0 && <div className="dropdown-title">Remote branches</div>}
              {remoteBranches.slice(0, 30).map((b) => (
                <button key={b.ref} className="dropdown-row" onClick={() => { closeAll(); void checkoutBranchAction(b.name, true); }}>
                  <Cloud size={14} /><span className="dr-main"><span className="dr-title">{b.name}</span><span className="dr-sub">Checkout as local tracking branch</span></span>
                </button>
              ))}
              <div className="menu-sep" />
              <button className="dropdown-row" onClick={() => { closeAll(); void createBranchAction(snap.head.sha); }}><Plus size={14} /><span className="dr-main"><span className="dr-title">Create branch…</span></span></button>
            </div>
          )}
        </div>
      </div>

      <div className="repo-toolbar-center" role="toolbar" aria-label="Repository actions">
        <div className="tool-group" data-group="history">
          <button className="tool-btn" disabled={!undo?.canUndo} title={undo?.undoLabel ? `${t('Undo')}: ${undo.undoLabel} (Ctrl+Z)` : 'Nothing to undo'} onClick={() => void undoActive()}>
            <span className="tool-ico"><RotateCcw size={17} /></span>{s.prefs.toolbarLabels && t('Undo')}
          </button>
          <button className="tool-btn" disabled={!undo?.canRedo} title={undo?.redoLabel ? `${t('Redo')}: ${undo.redoLabel} (Ctrl+Shift+Z)` : 'Nothing to redo'} onClick={() => void redoActive()}>
            <span className="tool-ico"><RotateCcw size={17} className="u-transform-scalex-1" /></span>{s.prefs.toolbarLabels && t('Redo')}
          </button>
        </div>
        <span className="tool-sep" />
        <div className="tool-group" data-group="branch">
          <div className="u-pos-relative">
            <div className="row u-gap-0">
              <button className="tool-btn" title="Create a branch at HEAD (Ctrl+B)" onClick={() => void createBranchAction(snap.head.sha)}><span className="tool-ico"><GitBranch size={17} /></span>{s.prefs.toolbarLabels && t('Branch')}</button>
              <button className="tool-btn u-min-w-20 u-p-4-2" title="More branch and repository actions" onClick={() => { setMoreMenu((v) => !v); setRepoMenu(false); setBranchMenu(false); setPullMenu(false); setPushMenu(false); }}>
                <ChevronDown size={13} />
              </button>
            </div>
            {moreMenu && (
              <div className="dropdown-panel u-top-calc-100pct-6 u-left-neg-60 u-min-w-270">
                <button className="dropdown-row" onClick={() => { closeAll(); void createBranchAction(snap.head.sha); }}><Plus size={14} /><span className="dr-main"><span className="dr-title">Create branch…</span></span></button>
                <button className="dropdown-row" onClick={() => { closeAll(); void suggestBranchNameAction(snap.head.sha); }}><Zap size={14} /><span className="dr-main"><span className="dr-title">Suggest branch name with AI…</span><span className="dr-sub">Describe the work or use current changes</span></span></button>
                <button className="dropdown-row" onClick={() => { closeAll(); void createTagAction(snap.head.sha); }}><Tag size={14} /><span className="dr-main"><span className="dr-title">Create tag…</span></span></button>
                <button className="dropdown-row" onClick={() => { closeAll(); void createWorktreeAction(snap.head.sha); }}><Layers size={14} /><span className="dr-main"><span className="dr-title">Create worktree…</span></span></button>
                <div className="menu-sep" />
                <button className="dropdown-row" onClick={() => { closeAll(); openRebaseWizard(); }}><GitCommitHorizontal size={14} /><span className="dr-main"><span className="dr-title">Revise current branch on top of another branch…</span><span className="dr-sub">Rebase: replay my commits onto a newer base branch</span></span></button>
                <button className="dropdown-row" disabled={!snap.head.sha} onClick={() => { closeAll(); openInteractiveRebase('HEAD~1'); }}><SlidersHorizontal size={14} /><span className="dr-main"><span className="dr-title">Review &amp; revise recent commits (interactive rebase)…</span><span className="dr-sub">Reorder, edit messages, squash, pause or remove commits</span></span></button>
                <div className="menu-sep" />
                <button className="dropdown-row" onClick={() => { closeAll(); s.openCustomModal('gitflow'); }}><GitFork size={14} /><span className="dr-main"><span className="dr-title">Gitflow…</span><span className="dr-sub">Feature, release and hotfix workflows</span></span></button>
                <button className="dropdown-row" onClick={() => { closeAll(); void addRemoteAction(); }}><Cloud size={14} /><span className="dr-main"><span className="dr-title">Add remote…</span></span></button>
                <button className="dropdown-row" onClick={() => { closeAll(); s.openCustomModal('submodule-add'); }}><Layers size={14} /><span className="dr-main"><span className="dr-title">Add submodule…</span></span></button>
                <button className="dropdown-row" onClick={() => { closeAll(); void generateGitignoreAction(); }}><Sparkles size={14} /><span className="dr-main"><span className="dr-title">Generate .gitignore with AI…</span><span className="dr-sub">Detect languages and build tools in this repository</span></span></button>
                <div className="menu-sep" />
                <button className="dropdown-row" onClick={() => { closeAll(); s.setLeftMode('agents'); s.updateLayout({ leftCollapsed: false }); }}><Zap size={14} /><span className="dr-main"><span className="dr-title">Agent Tideboard</span><span className="dr-sub">Worktrees &amp; active agent runs</span></span></button>
                <button className="dropdown-row" onClick={() => { closeAll(); s.openCustomModal('new-agent'); }}><SquareTerminal size={14} /><span className="dr-main"><span className="dr-title">New Agent Run…</span></span></button>
              </div>
            )}
          </div>
        </div>
        <span className="tool-sep" />
        <div className="tool-group" data-group="worktree">
          <button className="tool-btn" title="Stash working changes" disabled={snap.files.length === 0} onClick={() => void stashPushAction()}><span className="tool-ico"><Archive size={17} /></span>{s.prefs.toolbarLabels && t('Stash')}</button>
          <button className="tool-btn" title={snap.stashes.length ? `Restore stash: ${snap.stashes[0].message}` : 'No stash to restore'} disabled={snap.stashes.length === 0} onClick={() => void stashApplyAction(0, true)}><span className="tool-ico"><ArchiveRestore size={17} /></span>{s.prefs.toolbarLabels && t('Unstash')}</button>
        </div>
        <span className="tool-sep" />
        <div className="tool-group" data-group="sync">
          <div className="row u-gap-0 u-pos-relative">
            <button
              className="tool-btn"
              title={pullMode === 'ff' ? 'Pull — merge or fast-forward' : pullMode === 'ff-only' ? 'Pull — fast-forward only' : pullMode === 'rebase' ? 'Pull — rebase local commits' : 'Pull — always merge'}
              onClick={() => pullActiveRepo(pullMode)}
            >
              <span className="tool-ico"><Download size={17} /></span>{s.prefs.toolbarLabels && t('Pull')}
            </button>
            <button className="tool-btn u-min-w-22 u-p-4-2" title="Choose the default pull/fetch action" onClick={() => { setPullMenu((v) => !v); setRepoMenu(false); setBranchMenu(false); setPushMenu(false); setMoreMenu(false); }}>
              <ChevronDown size={13} />
            </button>
            {pullMenu && (
              <div className="dropdown-panel u-top-calc-100pct-6 u-left-0">
                <div className="dropdown-hint u-pt-2">Pick what the main Pull button runs by default.</div>
                <button className="dropdown-row" onClick={() => { closeAll(); void fetchActiveRepo(); }}><span className="dropdown-radio" /><span className="dr-main"><span className="dr-title">Fetch all remotes</span><span className="dr-sub">Fetch every remote and prune when enabled</span></span></button>
                {([
                  ['ff', 'Pull — merge or fast-forward', 'Merge or fast-forward, following your Git config'],
                  ['ff-only', 'Pull — fast-forward only', 'Stop instead of merging when branches have diverged'],
                  ['rebase', 'Pull — rebase local commits', 'Replay local commits on top of the upstream'],
                  ['merge', 'Pull — always merge', 'Create a merge commit when integration is needed'],
                ] as [PullMode, string, string][]).map(([m, label, sub]) => (
                  <button key={m} className="dropdown-row" onClick={() => { setPullMode(m); closeAll(); }}>
                    <span className={`dropdown-radio ${pullMode === m ? 'on' : ''}`} /><span className="dr-main"><span className="dr-title">{label}</span><span className="dr-sub">{sub}</span></span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="row u-gap-0 u-pos-relative">
            <button className="tool-btn" title={`Push ${currentLabel}`} onClick={() => void pushActiveRepo()}><span className="tool-ico"><Upload size={17} /></span>{s.prefs.toolbarLabels && t('Push')}</button>
            <button className="tool-btn u-min-w-22 u-p-4-2" title="More push options" onClick={() => { setPushMenu((v) => !v); setRepoMenu(false); setBranchMenu(false); setPullMenu(false); setMoreMenu(false); }}>
              <ChevronDown size={13} />
            </button>
            {pushMenu && (
              <div className="dropdown-panel u-top-calc-100pct-6 u-left-neg-20">
                <div className="dropdown-title">Push options</div>
                <button className="dropdown-row" onClick={() => { closeAll(); void pushActiveRepo(); }}><Upload size={14} /><span className="dr-main"><span className="dr-title">Push</span><span className="dr-sub">Current branch to its upstream</span></span></button>
                <button className="dropdown-row" onClick={() => { closeAll(); void pushActiveRepo({ force: 'lease' }); }}><ArrowUp size={14} /><span className="dr-main"><span className="dr-title">Force push with lease</span><span className="dr-sub">Refuses if the remote moved unexpectedly</span></span></button>
                <button className="dropdown-row" onClick={() => { closeAll(); void pushActiveRepo({ force: 'force' }); }}><ArrowUpToLine size={14} /><span className="dr-main"><span className="dr-title">Force push (--force)…</span><span className="dr-sub">Overwrites remote history — asks for confirmation</span></span></button>
                <button className="dropdown-row" onClick={() => { closeAll(); void pushActiveRepo({ tags: true }); }}><Tag size={14} /><span className="dr-main"><span className="dr-title">Push tags</span><span className="dr-sub">Push all tags to the remote</span></span></button>
                <div className="menu-sep" />
                <button className="dropdown-row" onClick={() => { closeAll(); void prePushReviewAction(); }}><Sparkles size={14} /><span className="dr-main"><span className="dr-title">Review changes before push with AI</span><span className="dr-sub">Review commits and diff that will be pushed</span></span></button>
              </div>
            )}
          </div>
        </div>
        <span className="tool-sep" />
        <div className="tool-group" data-group="utility">
          <button className={`tool-btn ${s.terminalOpen ? 'accent' : ''}`} title="Toggle agent terminal panel" onClick={() => s.setTerminal(!s.terminalOpen)}>
            <span className="tool-ico"><SquareTerminal size={17} />{runningSessions > 0 && <span className="badge green u-p-0-4 u-fs-9">{runningSessions}</span>}</span>{s.prefs.toolbarLabels && t('Terminal')}
          </button>
        </div>
      </div>

      <div className="repo-toolbar-right">
        <button
          className={`toolbar-ai-btn ${s.copilotOpen ? 'active' : ''}`}
          title="Atlas AI — lifecycle assistant, repository chat and plain-English Git tasks"
          onClick={() => (s.copilotOpen ? s.closeCopilot() : s.openCopilot('guide'))}
        >
          <Sparkles size={15} /><span>Atlas AI</span>{aiReady && <span className="toolbar-ai-dot" />}
        </button>
        <button className="toolbar-icon-label" title={`${t('Command Palette')} (Ctrl+P)`} onClick={() => s.setCommandPalette(true)}><Command size={15} /> {t('Actions')}</button>
        <button className="toolbar-icon-label" title={`${t('Search commits (Ctrl+F)')}`} onClick={focusSearch}><Search size={15} /> {t('Search')}</button>
        <button className="icon-btn" title={s.rightCollapsed ? 'Show right panel' : 'Hide right panel'} onClick={() => s.updateLayout({ rightCollapsed: !s.rightCollapsed })}>
          {s.rightCollapsed ? <PanelRight size={17} /> : <PanelRightClose size={17} />}
        </button>
      </div>
    </div>
  );
}
