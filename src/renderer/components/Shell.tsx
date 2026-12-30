import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Bell,
  BookOpen,
  Boxes,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Cloud,
  Command,
  Copy,
  ExternalLink,
  FileDiff,
  FilePlus2,
  FolderGit2,
  FolderOpen,
  FolderSearch,
  GitBranch,
  GitCompare,
  GitCompareArrows,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  History,
  Heart,
  Info,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  List,
  LogOut,
  Maximize2,
  PanelLeft,
  PanelBottom,
  PanelRight,
  Pin,
  Plus,
  Radar,
  Scissors,
  Search,
  Settings,
  Sparkles,
  SquareTerminal,
  Redo2,
  Rocket,
  RotateCcw,
  Undo2,
  Users,
  X,
  ZoomIn,
  ZoomOut,
  ClipboardPaste,
  TextSelect,
  UserRound,
  RefreshCw,
  CircleHelp,
  Check,
  Settings2,
  SlidersHorizontal,
  Tag,
} from 'lucide-react';
import { useApp } from '../store';
import {
  activeRepo,
  blameFileAction,
  bisectFlow,
  cherryAction,
  cherryPickPickerAction,
  compareRefsAction,
  createReleaseAction,
  createTagAction,
  gitConfigAction,
  gitStatusAction,
  openDiffAction,
  openInteractiveRebase,
  openRebaseWizard,
  openPullRequestsForRepo,
  redoActive,
  reflogAction,
  refreshActiveRepo,
  resetToAction,
  restorePathsAction,
  revertCommitPickerAction,
  runMaintenanceAction,
  shortlogAction,
  showCommitAction,
  switchBranchAction,
  undoActive,
} from '../actions';
import { repoWebLinkFromRemotes } from '../../shared/repoUrl';
import { openRepoWebLink } from '../utils/repoBrowser';
import { openSponsorLink } from '../utils/sponsor';
import { Avatar } from './ui';
import { t } from '../i18n';

export function BrandMark({ size = 18 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="atlasg" x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop stopColor="#a8c4ff" /><stop offset="0.55" stopColor="#5f86ff" /><stop offset="1" stopColor="#fdba74" />
        </linearGradient>
      </defs>
      <path d="M16 2.6 27.6 9.3v13.4L16 29.4 4.4 22.7V9.3L16 2.6Z" fill="url(#atlasg)" fillOpacity="0.18" stroke="url(#atlasg)" strokeWidth="2" />
      <path d="M10.4 22.2 15.1 9.2h1.9l4.7 13h-2.3l-1-3h-4.8l-1 3h-2.2Zm4-4.9h3.3l-1.6-4.8-1.7 4.8Z" fill="url(#atlasg)" />
      <circle cx="16" cy="7.2" r="1.8" fill="#ffd08a" /><circle cx="25.3" cy="21.7" r="1.5" fill="#fdba74" /><circle cx="6.7" cy="21.7" r="1.5" fill="#a8c4ff" />
    </svg>
  );
}

function fmtShortcut(keys: string | undefined, fallback: string): string {
  return (keys || fallback).replace('Comma', ',').replace('Ctrl+Comma', 'Ctrl+,');
}

type MenuEntry =
  | { sep: true }
  | { label: string; shortcut?: string; icon?: ReactNode; disabled?: boolean; danger?: boolean; action: () => void | Promise<void> };

function MenuDropdown({ items, onClose }: { items: MenuEntry[]; onClose: () => void }) {
  return (
    <div className="menu-dropdown" onMouseDown={(e) => e.stopPropagation()}>
      {items.map((it, i) =>
        'sep' in it ? <div key={i} className="menu-sep" /> : (
          <button
            key={i}
            className={`menu-item ${it.danger ? 'danger' : ''}`}
            disabled={it.disabled}
            onClick={() => { onClose(); Promise.resolve(it.action()).catch(() => undefined); }}
          >
            <span className="menu-icon">{it.icon ?? null}</span>
            <span className="menu-text">{it.label}</span>
            {it.shortcut && <span className="menu-shortcut">{it.shortcut}</span>}
          </button>
        ),
      )}
    </div>
  );
}

export function TitleBar() {
  const [open, setOpen] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const s = useApp();
  const a = activeRepo();
  const undo = a ? s.undoStates[a.repoPath] : undefined;
  const shortcuts = s.prefs.shortcuts ?? {};
  const webLink = a ? repoWebLinkFromRemotes(a.snap.remotes) : null;
  const selection = s.selections[s.activeTabId];
  const selectedCommit = selection?.kind === 'commit' ? selection.sha : undefined;
  const activeTab = s.tabs.find((tab) => tab.id === s.activeTabId);
  const activeTabPinned = Boolean(activeTab?.pinned) || activeTab?.kind === 'start';
  const repoTabCount = s.tabs.filter((tab) => tab.kind === 'repo' && !tab.pinned).length;
  const canGoBack = s.navigationIndex > 0;
  const canGoForward = s.navigationIndex >= 0 && s.navigationIndex < s.navigationHistory.length - 1;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => { if (!rootRef.current?.contains(e.target as Node)) setOpen(null); };
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(null); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open]);

  const editClipboard = async (mode: 'cut' | 'copy' | 'paste' | 'selectAll'): Promise<void> => {
    const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
    const isField = Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'));
    if (mode === 'selectAll') {
      if (isField) el!.select();
      else document.execCommand('selectAll');
      return;
    }
    const sel = window.getSelection()?.toString() ?? '';
    if (mode === 'copy' || mode === 'cut') {
      const text = isField && el ? el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0) || (document.activeElement === el ? el.value : '') : sel;
      if (text) {
        await window.atlas.app.clipboardWrite(text);
        if (mode === 'cut') {
          if (isField && el) {
            const start = el.selectionStart ?? 0; const end = el.selectionEnd ?? el.value.length;
            el.value = el.value.slice(0, start) + el.value.slice(end);
            el.dispatchEvent(new Event('input', { bubbles: true }));
          } else document.execCommand('delete');
        }
      }
    } else if (mode === 'paste') {
      const text = await window.atlas.app.clipboardRead();
      if (!text) return;
      if (isField && el) {
        const start = el.selectionStart ?? el.value.length; const end = el.selectionEnd ?? el.value.length;
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        const next = el.value.slice(0, start) + text + el.value.slice(end);
        setter?.call(el, next);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.selectionStart = el.selectionEnd = start + text.length;
      } else {
        document.execCommand('insertText', false, text);
      }
    }
  };

  const fileItems: MenuEntry[] = [
    { label: t('New Tab'), shortcut: fmtShortcut(shortcuts['app.newTab'], 'Ctrl+T'), icon: <Plus size={14} />, action: () => s.newTab('start') },
    { label: t('Close Tab'), shortcut: fmtShortcut(shortcuts['app.closeTab'], 'Ctrl+W'), icon: <X size={14} />, disabled: !activeTab || activeTabPinned, action: () => s.closeTab(s.activeTabId) },
    { label: t('Close Repository Tabs'), icon: <X size={14} />, disabled: repoTabCount === 0, action: () => s.closeRepoTabs() },
    { label: t('Reopen Closed Tab'), shortcut: fmtShortcut(shortcuts['app.reopenTab'], 'Ctrl+Shift+T'), icon: <Undo2 size={14} />, disabled: s.closedTabs.length === 0, action: () => s.reopenClosedTab() },
    { sep: true },
    { label: t('Clone Repo…'), shortcut: fmtShortcut(shortcuts['app.cloneRepo'], 'Ctrl+N'), icon: <Copy size={14} />, action: () => s.openCustomModal('clone') },
    { label: t('Init Repo…'), shortcut: fmtShortcut(shortcuts['app.initRepo'], 'Ctrl+I'), icon: <FilePlus2 size={14} />, action: () => s.openCustomModal('init') },
    { label: t('Import Repositories from Folder…'), icon: <FolderSearch size={14} />, action: () => s.openCustomModal('folder-import') },
    { label: t('Open Repo…'), shortcut: fmtShortcut(shortcuts['app.openRepo'], 'Ctrl+O'), icon: <FolderOpen size={14} />, action: () => s.openRepoDialog() },
    { label: t('Open Repo Management'), shortcut: fmtShortcut(shortcuts['view.repoManagement'], 'Ctrl+Alt+O'), icon: <FolderGit2 size={14} />, action: () => s.newTab('repo-management') },
    { label: t('Open Repo Groups'), icon: <Layers size={14} />, action: () => s.newTab('repo-groups') },
    { label: t('Open Repo in External Editor'), shortcut: 'Ctrl+Shift+E', icon: <ExternalLink size={14} />, disabled: !a, action: async () => { if (!a) return; try { await window.atlas.git.invoke(a.repoPath, 'openInExternal', { tool: 'editor', path: a.repoPath, file: '.' }); } catch (err) { s.toast('error', 'External editor unavailable', (err as { message?: string }).message ?? String(err)); } } },
    { label: webLink ? `${t('Open Repository in Browser')} (${webLink.provider ?? webLink.host})` : t('Open Repository in Browser'), icon: <ExternalLink size={14} />, disabled: !a, action: () => void openRepoWebLink(webLink, a?.snap.name) },
    { sep: true },
    { label: t('Open External Terminal'), shortcut: 'Alt+T', icon: <SquareTerminal size={14} />, disabled: !a, action: async () => { if (!a) return; try { await window.atlas.git.invoke(a.repoPath, 'openInExternal', { tool: 'terminal', path: a.repoPath, file: '.' }); } catch (err) { s.toast('error', 'External terminal unavailable', (err as { message?: string }).message ?? String(err)); } } },
    { label: t('Open in File Manager'), shortcut: 'Alt+O', icon: <FolderOpen size={14} />, disabled: !a, action: async () => { if (!a) return; try { await window.atlas.git.invoke(a.repoPath, 'openInExternal', { tool: 'folder', path: a.repoPath, file: '.' }); } catch (err) { s.toast('error', 'Could not open folder', (err as { message?: string }).message ?? String(err)); } } },
    { sep: true },
    { label: t('Preferences…'), shortcut: fmtShortcut(shortcuts['app.preferences'], 'Ctrl+Comma'), icon: <Settings size={14} />, action: () => s.setPreferencesOpen(true, 'General') },
    { sep: true },
    { label: t('Exit'), shortcut: 'Alt+F4', icon: <LogOut size={14} />, action: () => window.close() },
  ];

  const editItems: MenuEntry[] = [
    { label: undo?.undoLabel ? `${t('Undo')}: ${undo.undoLabel}` : t('Undo Git Operation'), shortcut: fmtShortcut(shortcuts['git.undo'], 'Ctrl+Z'), icon: <Undo2 size={14} />, disabled: !a || !undo?.canUndo, action: () => undoActive() },
    { label: undo?.redoLabel ? `${t('Redo')}: ${undo.redoLabel}` : t('Redo Git Operation'), shortcut: fmtShortcut(shortcuts['git.redo'], 'Ctrl+Shift+Z'), icon: <Redo2 size={14} />, disabled: !a || !undo?.canRedo, action: () => redoActive() },
    { sep: true },
    { label: t('Cut'), shortcut: 'Ctrl+X', icon: <Scissors size={14} />, action: () => editClipboard('cut') },
    { label: t('Copy'), shortcut: 'Ctrl+C', icon: <Copy size={14} />, action: () => editClipboard('copy') },
    { label: t('Paste'), shortcut: 'Ctrl+V', icon: <ClipboardPaste size={14} />, action: () => editClipboard('paste') },
    { label: t('Select All'), shortcut: 'Ctrl+A', icon: <TextSelect size={14} />, action: () => editClipboard('selectAll') },
    { sep: true },
    { label: t('Refresh Active Repository'), shortcut: 'F5', icon: <RefreshCw size={14} />, disabled: !a, action: () => refreshActiveRepo() },
  ];

  const viewItems: MenuEntry[] = [
    { label: s.leftCollapsed ? t('Show Left Panel') : t('Hide Left Panel'), shortcut: fmtShortcut(shortcuts['app.toggleLeftPanel'], 'Ctrl+Alt+L'), icon: <PanelLeft size={14} />, action: () => s.updateLayout({ leftCollapsed: !s.leftCollapsed }) },
    { label: s.rightCollapsed ? t('Show Right Panel') : t('Hide Right Panel'), icon: <PanelRight size={14} />, action: () => s.updateLayout({ rightCollapsed: !s.rightCollapsed }) },
    { label: s.terminalOpen ? t('Hide Terminal Panel') : t('Show Terminal Panel'), shortcut: fmtShortcut(shortcuts['view.terminal'], 'Ctrl+`'), icon: <PanelBottom size={14} />, action: () => s.setTerminal(!s.terminalOpen) },
    { sep: true },
    { label: t('Increase Zoom'), shortcut: fmtShortcut(shortcuts['app.zoomIn'], 'Ctrl+='), icon: <ZoomIn size={14} />, action: () => s.setZoom(s.zoom + 10) },
    { label: t('Decrease Zoom'), shortcut: fmtShortcut(shortcuts['app.zoomOut'], 'Ctrl+-'), icon: <ZoomOut size={14} />, action: () => s.setZoom(s.zoom - 10) },
    { label: t('Reset Zoom'), shortcut: fmtShortcut(shortcuts['app.zoomReset'], 'Ctrl+0'), icon: <Maximize2 size={14} />, action: () => s.setZoom(100) },
    { sep: true },
    { label: t('Radar'), icon: <Radar size={14} />, action: () => s.newTab('radar') },
    { label: a ? `${t('Pull Requests')} (${a.snap.name})` : t('Pull Requests'), icon: <GitPullRequest size={14} />, disabled: !a, action: () => openPullRequestsForRepo() },
    { label: t('All Pull Requests'), icon: <GitPullRequest size={14} />, action: () => s.newTab('pull-requests', { title: 'All Pull Requests', data: { scoped: false } }) },
    { label: t('Issues'), icon: <CircleDot size={14} />, action: () => s.newTab('issues') },
    { label: t('Repositories & Groups'), icon: <FolderGit2 size={14} />, action: () => s.newTab('repo-management') },
    { label: t('GitHub Remote Repositories'), icon: <Cloud size={14} />, action: () => s.newTab('remote-repo') },
    { label: t('GitHub Hub (Notifications, Orgs, Gists)'), icon: <Users size={14} />, action: () => s.newTab('github-hub') },
    { label: t('Repo Groups'), icon: <Layers size={14} />, action: () => s.newTab('repo-groups') },
    { label: t('Team & Organization'), icon: <Users size={14} />, action: () => s.newTab('team') },
    { label: t('Agent Tideboard'), icon: <Boxes size={14} />, disabled: !a, action: () => { s.setLeftMode('agents'); s.updateLayout({ leftCollapsed: false }); } },
    { sep: true },
    { label: t('Command Palette'), shortcut: fmtShortcut(shortcuts['app.commandPalette'], 'Ctrl+P'), icon: <Command size={14} />, action: () => s.setCommandPalette(true) },
    { label: t('Preferences…'), icon: <Settings size={14} />, action: () => s.setPreferencesOpen(true, 'General') },
  ];

  const gitItems: MenuEntry[] = [
    { label: 'Status (git status)', icon: <Activity size={14} />, disabled: !a, action: () => gitStatusAction() },
    { label: 'Working Tree Diff (git diff)', icon: <FileDiff size={14} />, disabled: !a, action: () => openDiffAction('worktree') },
    { label: 'Staged Diff (git diff --cached)', icon: <FileDiff size={14} />, disabled: !a, action: () => openDiffAction('staged') },
    { label: 'Compare Refs / Branches (git diff)…', icon: <GitCompareArrows size={14} />, disabled: !a, action: () => compareRefsAction() },
    { sep: true },
    { label: 'Switch Branch (git switch)…', icon: <GitBranch size={14} />, disabled: !a, action: () => switchBranchAction() },
    { label: 'Restore Files (git restore)…', icon: <RotateCcw size={14} />, disabled: !a, action: () => restorePathsAction() },
    { label: 'Reset Current Branch (git reset)…', icon: <GitCommitHorizontal size={14} />, danger: true, disabled: !a, action: () => resetToAction() },
    { label: 'Revert a Commit (git revert)…', icon: <Undo2 size={14} />, disabled: !a, action: () => revertCommitPickerAction() },
    { sep: true },
    { label: 'Cherry-pick Commits (git cherry-pick)…', icon: <GitCommitHorizontal size={14} />, disabled: !a, action: () => cherryPickPickerAction() },
    { label: 'Git Cherry — Find Unapplied Commits…', icon: <GitCompare size={14} />, disabled: !a, action: () => cherryAction() },
    { label: 'Rebase Current Branch (git rebase)…', icon: <GitMerge size={14} />, disabled: !a, action: () => openRebaseWizard() },
    { label: 'Interactive Rebase — Reword, Squash, Reorder…', icon: <SlidersHorizontal size={14} />, disabled: !a, action: () => openInteractiveRebase('HEAD~1') },
    { sep: true },
    { label: selectedCommit ? `Create Tag at ${selectedCommit.slice(0, 7)} (git tag)…` : 'Create Tag (git tag)…', icon: <Tag size={14} />, disabled: !a, action: () => { void createTagAction(selectedCommit); } },
    { label: selectedCommit ? `Create Release from ${selectedCommit.slice(0, 7)}…` : 'Create Release (tag + notes)…', icon: <Rocket size={14} />, disabled: !a, action: () => { void createReleaseAction(selectedCommit); } },
    { sep: true },
    { label: 'Show Commit (git show)…', icon: <Info size={14} />, disabled: !a, action: () => showCommitAction() },
    { label: 'Blame File (git blame)…', icon: <Search size={14} />, disabled: !a, action: () => blameFileAction() },
    { label: 'Reflog (git reflog)…', icon: <History size={14} />, disabled: !a, action: () => reflogAction() },
    { label: 'Shortlog — Contributors by Commit Count…', icon: <Users size={14} />, disabled: !a, action: () => shortlogAction() },
    { label: 'Git Bisect — Find the Commit That Broke It…', icon: <Search size={14} />, disabled: !a, action: () => bisectFlow() },
    { sep: true },
    { label: 'Git Config (local / global)…', icon: <Settings2 size={14} />, disabled: !a, action: () => gitConfigAction('config') },
    { label: 'Git Aliases…', icon: <SquareTerminal size={14} />, disabled: !a, action: () => gitConfigAction('aliases') },
    { label: 'Git Garbage Collection (git gc)…', icon: <RefreshCw size={14} />, disabled: !a, action: () => { void runMaintenanceAction('gc'); } },
  ];

  const helpItems: MenuEntry[] = [
    { label: t('Sponsor AtlasGit…'), icon: <Heart size={14} />, action: () => openSponsorLink((message) => s.toast('error', 'Could not open GitHub Sponsors', message)) },
    { sep: true },
    { label: t('Check for Updates…'), icon: <RefreshCw size={14} />, action: () => useApp.getState().checkForUpdates({ manual: true }) },
    { sep: true },
    { label: t('Shortcut reference'), icon: <Command size={14} />, action: () => s.setPreferencesOpen(true, 'Shortcuts') },
    { label: t('Git Documentation (git-scm.com)'), icon: <BookOpen size={14} />, action: () => window.atlas.app.openExternalUrl('https://git-scm.com/docs') },
    { sep: true },
    { label: t('Team Server Setup'), icon: <Users size={14} />, action: () => s.setPreferencesOpen(true, 'Team Server') },
    { label: t('Logs & Support'), icon: <Activity size={14} />, action: () => s.setPreferencesOpen(true, 'Logs & Support') },
    { sep: true },
    { label: t('About AtlasGit'), icon: <Info size={14} />, action: () => s.newTab('release-notes', { title: 'About AtlasGit' }) },
  ];

  const menus: { name: string; items: MenuEntry[] }[] = [
    { name: 'File', items: fileItems }, { name: 'Edit', items: editItems }, { name: 'View', items: viewItems }, { name: 'Git', items: gitItems }, { name: 'Help', items: helpItems },
  ];

  return (
    <div className="titlebar">
      <div className="titlebar-brand"><BrandMark size={17} /><span>AtlasGit</span></div>
      <div className="titlebar-nav" role="group" aria-label="Page navigation">
        <button
          className="icon-btn sm titlebar-nav-btn"
          title={canGoBack ? 'Back to the previous page' : 'No previous page'}
          aria-label="Go back"
          disabled={!canGoBack}
          onClick={() => s.goBack()}
        >
          <ArrowLeft size={15} />
        </button>
        <button
          className="icon-btn sm titlebar-nav-btn"
          title={canGoForward ? 'Forward to the next page' : 'No next page'}
          aria-label="Go forward"
          disabled={!canGoForward}
          onClick={() => s.goForward()}
        >
          <ArrowRight size={15} />
        </button>
        <button
          className={`titlebar-repos-btn ${activeTab?.kind === 'repo-management' ? 'active' : ''}`}
          title="Open Repositories & Groups"
          aria-label="Open Repositories and Groups"
          onClick={() => { if (activeTab?.kind !== 'repo-management') s.newTab('repo-management'); }}
        >
          <FolderGit2 size={14} /><span>Repositories</span>
        </button>
      </div>
      <div className="menu-root" ref={rootRef}>
        {menus.map((m) => (
          <div key={m.name} className="menu-entry">
            <button
              className={`menu-label ${open === m.name ? 'open' : ''}`}
              onClick={() => setOpen(open === m.name ? null : m.name)}
              onMouseEnter={() => { if (open) setOpen(m.name); }}
            >
              {t(m.name)}
            </button>
            {open === m.name && <MenuDropdown items={m.items} onClose={() => setOpen(null)} />}
          </div>
        ))}
      </div>
      <div className="titlebar-spacer" />
      <button
        className="titlebar-sponsor"
        onClick={() => openSponsorLink((message) => s.toast('error', 'Could not open GitHub Sponsors', message))}
        title="AtlasGit is free and open source — sponsor its maintenance on GitHub"
      >
        <Heart size={13} /> <span>Sponsor</span>
      </button>
    </div>
  );
}

function tabIcon(kind: string): ReactNode {
  switch (kind) {
    case 'start': return <LayoutGrid size={15} />;
    case 'radar': return <Radar size={15} />;
    case 'repo': return <GitBranch size={15} />;
    case 'repo-management': return <FolderGit2 size={15} />;
    case 'repo-groups': return <Layers size={15} />;
    case 'remote-repo': return <Cloud size={15} />;
    case 'github-hub': return <Users size={15} />;
    case 'pull-requests': return <GitPullRequest size={15} />;
    case 'issues': return <CircleDot size={15} />;
    case 'team': return <Users size={15} />;
    case 'release-notes': return <Info size={15} />;
    default: return <LayoutDashboard size={15} />;
  }
}

export function TabBar() {
  const s = useApp();
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuQuery, setMenuQuery] = useState('');
  const [scrollState, setScrollState] = useState({ left: false, right: false });
  const profile = s.profiles.find((p) => p.id === s.activeProfileId);
  const errorLogs = s.logs.filter((l) => l.level === 'error').length;
  const profileRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const repoTabCount = s.tabs.filter((t) => t.kind === 'repo' && !t.pinned).length;
  const filteredTabs = s.tabs.filter((t) => {
    const q = menuQuery.trim().toLowerCase();
    if (!q) return true;
    return `${t.title ?? ''} ${t.kind} ${t.repoPath ?? ''}`.toLowerCase().includes(q);
  });

  useEffect(() => {
    if (!profileOpen) return;
    const onDown = (e: MouseEvent): void => { if (!profileRef.current?.contains(e.target as Node)) setProfileOpen(false); };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [profileOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent): void => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false); };
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [menuOpen]);

  const updateScroll = (): void => {
    const el = tabsRef.current;
    if (!el) { setScrollState({ left: false, right: false }); return; }
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setScrollState((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  };

  useEffect(() => {
    const el = tabsRef.current;
    if (el) {
      const activeEl = el.querySelector('.tab.active') as HTMLElement | null;
      if (activeEl) {
        const tabRect = activeEl.getBoundingClientRect();
        const stripRect = el.getBoundingClientRect();
        if (tabRect.left < stripRect.left + 4) el.scrollLeft -= (stripRect.left + 4 - tabRect.left) + 8;
        else if (tabRect.right > stripRect.right - 4) el.scrollLeft += (tabRect.right - stripRect.right) + 8;
      }
    }
    updateScroll();
    const onResize = (): void => updateScroll();
    window.addEventListener('resize', onResize);
    const timer = window.setTimeout(updateScroll, 80);
    return () => { window.removeEventListener('resize', onResize); window.clearTimeout(timer); };
  }, [s.tabs, s.activeTabId]);

  const switchProfile = async (id: string): Promise<void> => {
    setProfileOpen(false);
    if (id === s.activeProfileId) return;
    try {
      await window.atlas.settings.switchProfile(id);
      window.location.reload();
    } catch (err) {
      s.toast('error', 'Could not switch profile', (err as { message?: string }).message ?? String(err));
    }
  };

  const scrollTabs = (delta: number): void => {
    tabsRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  return (
    <div className="tabbar">
      <div className="tabbar-tabs-wrap">
        {scrollState.left && (
          <button className="tab-scroll-btn left" title="Scroll tabs left" onClick={() => scrollTabs(-260)}><ChevronLeft size={14} /></button>
        )}
        <div
          className="tabbar-tabs"
          ref={tabsRef}
          onScroll={updateScroll}
          onWheel={(e) => {
            const el = tabsRef.current;
            if (!el || el.scrollWidth <= el.clientWidth) return;
            const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
            if (delta) el.scrollLeft += delta;
          }}
        >
          {s.tabs.map((tab) => {
            const pinned = Boolean(tab.pinned) || tab.kind === 'start';
            const closeableOthers = s.tabs.filter((x) => x.id !== tab.id && !x.pinned && x.kind !== 'start');
            return (
              <div
                key={tab.id}
                className={`tab ${tab.id === s.activeTabId ? 'active' : ''} ${pinned ? 'pinned' : ''} ${overId === tab.id && dragId !== tab.id ? 'drag-over' : ''}`}
                onClick={() => s.activateTab(tab.id)}
                onDoubleClick={() => { if (tab.kind === 'repo' && tab.repoPath) void s.openRepo(tab.repoPath); }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (pinned) {
                    const pinPref = tab.kind === 'repo-management' ? { pinRepositoriesPage: false } : tab.kind === 'repo-groups' ? { pinRepoGroupsPage: false } : null;
                    s.showContext(e.clientX, e.clientY, [
                      { label: tab.kind === 'start' ? 'Start page is always pinned first' : 'Pinned page — manage pins on the Start page', disabled: true },
                      ...(pinPref ? [{ label: 'Unpin and close this page', icon: <X size={13} />, onClick: () => { void s.setPrefs(pinPref); } }] : []),
                    ]);
                    return;
                  }
                  s.showContext(e.clientX, e.clientY, [
                    { label: t('Close Tab'), shortcut: 'Ctrl+W', onClick: () => s.closeTab(tab.id) },
                    { label: 'Close Other Tabs', disabled: closeableOthers.length === 0, onClick: () => { for (const other of closeableOthers) s.closeTab(other.id); s.activateTab(tab.id); } },
                    ...(repoTabCount > 0 ? [{ label: 'Close All Repository Tabs', onClick: () => s.closeRepoTabs() }] : []),
                    { separator: true },
                    ...(tab.kind === 'repo' && tab.repoPath ? [
                      (() => {
                        const tabSnap = s.repoStates[tab.repoPath!];
                        const tabWebLink = repoWebLinkFromRemotes(tabSnap?.remotes);
                        return { label: tabWebLink ? `Open on ${tabWebLink.provider ?? tabWebLink.host} in Browser` : 'Open Repository in Browser', icon: <ExternalLink size={13} />, onClick: () => void openRepoWebLink(tabWebLink, tabSnap?.name ?? tab.title) };
                      })(),
                      { label: 'Show in File Manager', onClick: () => { void window.atlas.app.openPath(tab.repoPath!); } },
                      { label: 'Copy Repository Path', onClick: () => { void window.atlas.app.clipboardWrite(tab.repoPath!); s.toast('success', 'Copied repository path'); } },
                      { label: 'Repository Settings…', onClick: () => s.setPreferencesOpen(true, 'Profiles') },
                    ] : []),
                  ]);
                }}
                draggable={!pinned}
                onDragStart={() => { if (!pinned) setDragId(tab.id); }}
                onDragOver={(e) => { if (!pinned && dragId) { e.preventDefault(); setOverId(tab.id); } }}
                onDrop={(e) => { e.preventDefault(); if (dragId && !pinned) s.reorderTabs(dragId, tab.id); setDragId(null); setOverId(null); }}
                onDragEnd={() => { setDragId(null); setOverId(null); }}
                title={tab.kind === 'repo' && tab.repoPath ? tab.repoPath : tab.title}
              >
                <span className="tab-icon">{tabIcon(tab.kind)}</span>
                <span className="tab-title">{tab.title ?? tab.kind}</span>
                {tab.kind === 'repo' && tab.repoPath && (() => {
                  const snap = s.repoStates[tab.repoPath];
                  const op = snap?.operation.kind;
                  const changed = snap?.files.length ?? 0;
                  if (!op && changed === 0) return null;
                  return <span className={`tab-indicator ${op ? 'op' : 'dirty'}`} title={op ? `${op} in progress` : `${changed} uncommitted change${changed === 1 ? '' : 's'}`} />;
                })()}
                {pinned
                  ? <span className="tab-pin" title={tab.kind === 'start' ? 'Start page — always pinned first' : 'Pinned page — untick it on the Start page to close'}><Pin size={12} /></span>
                  : <button className="tab-close" title="Close tab" onClick={(e) => { e.stopPropagation(); s.closeTab(tab.id); }}><X size={13} /></button>}
              </div>
            );
          })}
          <button className="tab-add" title="New tab (Ctrl+T)" onClick={() => s.newTab('start')}><Plus size={16} /></button>
        </div>
        {scrollState.right && (
          <button className="tab-scroll-btn right" title="Scroll tabs right" onClick={() => scrollTabs(260)}><ChevronRight size={14} /></button>
        )}
      </div>
      <div className="tabbar-right">
        <div className="dropdown-inline" ref={menuRef}>
          <button
            className={`icon-btn ${menuOpen ? 'active' : ''}`}
            title="All open tabs — jump to or close tabs"
            onClick={() => { setMenuQuery(''); setMenuOpen((v) => !v); }}
          >
            <List size={16} />
            <span className="tab-count-badge">{s.tabs.length}</span>
          </button>
          {menuOpen && (
            <div className="dropdown-panel right u-top-calc-100pct-4 tab-switcher-panel">
              <div className="dropdown-title">Open tabs ({s.tabs.length})</div>
              <div className="commit-search tab-switcher-search">
                <Search size={12} color="var(--text-4)" />
                <input autoFocus value={menuQuery} onChange={(e) => setMenuQuery(e.target.value)} placeholder="Filter tabs by name or path…" />
              </div>
              <div className="tab-switcher-list">
                {filteredTabs.map((tab) => {
                  const pinned = Boolean(tab.pinned) || tab.kind === 'start';
                  const isRepo = tab.kind === 'repo';
                  return (
                    <div key={tab.id} className={`tab-switcher-row ${tab.id === s.activeTabId ? 'active' : ''}`}>
                      <button className="tsr-main" onClick={() => { s.activateTab(tab.id); setMenuOpen(false); }} title={isRepo && tab.repoPath ? tab.repoPath : tab.title}>
                        <span className="tsr-icon">{tabIcon(tab.kind)}</span>
                        <span className="tsr-text">
                          <span className="tsr-title">{tab.title ?? tab.kind}</span>
                          {isRepo && tab.repoPath && <span className="tsr-sub">{tab.repoPath}</span>}
                        </span>
                        {pinned && <Pin size={11} className="tsr-pin" />}
                      </button>
                      {!pinned && <button className="icon-btn xs" title="Close tab" onClick={() => s.closeTab(tab.id)}><X size={12} /></button>}
                    </div>
                  );
                })}
                {filteredTabs.length === 0 && <div className="field-hint u-p-10">No tabs match “{menuQuery}”.</div>}
              </div>
              {repoTabCount > 0 && (
                <>
                  <div className="menu-sep" />
                  <button className="dropdown-row" onClick={() => { s.closeRepoTabs(); setMenuOpen(false); }}>
                    <X size={13} />
                    <span className="dr-main">
                      <span className="dr-title">Close all repository tabs ({repoTabCount})</span>
                      <span className="dr-sub">Start and pinned pages stay open</span>
                    </span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        <button className="icon-btn" title={t('Logs & Support')} onClick={() => s.setPreferencesOpen(true, 'Logs & Support')}>
          <Bell size={17} />{errorLogs > 0 && <span className="icon-badge-dot" />}
        </button>
        <button className="icon-btn" title="Preferences (Ctrl+,)" onClick={() => s.setPreferencesOpen(true, 'General')}><Settings size={17} /></button>
        <div className="dropdown-inline" ref={profileRef}>
          <button
            className={`icon-btn profile-trigger ${profileOpen ? 'active' : ''}`}
            onClick={() => setProfileOpen((v) => !v)}
            title={`Switch profile — ${profile?.name ?? 'Default Profile'}`}
            aria-label="Switch profile"
          >
            <Avatar name={profile?.name ?? 'Default Profile'} color={profile?.avatarColor} size="sm" />
          </button>
          {profileOpen && (
            <div className="dropdown-panel right u-top-calc-100pct-4 u-min-w-250">
              <div className="dropdown-title">{t('Profiles')}</div>
              {s.profiles.map((p) => (
                <button key={p.id} className={`dropdown-row ${p.id === s.activeProfileId ? 'active' : ''}`} onClick={() => void switchProfile(p.id)}>
                  <Avatar name={p.name} color={p.avatarColor} size="sm" />
                  <span className="dr-main"><span className="dr-title">{p.name}</span><span className="dr-sub">{p.authorName || 'No Git identity set'}</span></span>
                  {p.id === s.activeProfileId && <Check size={14} color="var(--accent)" />}
                </button>
              ))}
              <div className="menu-sep" />
              <button className="dropdown-row" onClick={() => { setProfileOpen(false); s.setPreferencesOpen(true, 'Profiles'); }}>
                <UserRound size={14} /><span className="dr-main"><span className="dr-title">Manage profiles…</span></span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function StatusBar() {
  const s = useApp();
  const a = activeRepo();
  const [zoomOpen, setZoomOpen] = useState(false);
  const zoomRef = useRef<HTMLDivElement>(null);
  const activeTab = s.tabs.find((t) => t.id === s.activeTabId);
  const progressList = Object.values(s.progress).filter((p) => !p.done);
  const zoomLevels = [80, 90, 100, 110, 120, 130, 140, 150, 175, 200, 250, 300];

  useEffect(() => {
    if (!zoomOpen) return;
    const onDown = (e: MouseEvent): void => { if (!zoomRef.current?.contains(e.target as Node)) setZoomOpen(false); };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [zoomOpen]);

  return (
    <div className="statusbar status-ribbon" role="region" aria-label="Repository context ribbon">
      {a ? (
        <>
          <span className="sb-item" title={`Active repository: ${a.snap.path}`}><FolderGit2 size={13} /> {a.snap.name}</span>
          <span className="sb-item" title={`Current branch: ${a.snap.head.branch ?? (a.snap.head.type === 'detached' ? 'detached HEAD' : 'unborn')}${a.snap.head.upstream ? ` → ${a.snap.head.upstream}` : ''}`}><GitBranch size={13} /> {a.snap.head.branch ?? (a.snap.head.type === 'detached' ? `detached @ ${a.snap.head.sha?.slice(0, 7)}` : 'unborn')}</span>
          {a.snap.ahead > 0 && <span className="sb-item success-text" title="Commits ahead of upstream">↑{a.snap.ahead}</span>}
          {a.snap.behind > 0 && <span className="sb-item warning-text" title="Commits behind upstream">↓{a.snap.behind}</span>}
          {a.snap.files.length > 0 && <span className="sb-item" title="Uncommitted changes in the working tree"><GitCommitHorizontal size={13} /> {a.snap.files.length} {t('changed')}</span>}
          {a.snap.operation.kind && <span className="sb-item warning-text" title="Operation in progress"><Activity size={13} /> {a.snap.operation.kind} {t('in progress')}</span>}
        </>
      ) : (
        <span className="sb-item">{activeTab?.kind === 'start' ? t('No repository open') : `${activeTab?.title ?? 'AtlasGit'}`}</span>
      )}
      {progressList.length > 0 && (
        <span className="sb-progress"><span className="spinner u-w-11 u-h-11" /> {progressList[progressList.length - 1].label}</span>
      )}
      {s.prefs.showRadarStatus !== false && (
        <button className="sb-item sb-btn" title="Open Radar - summary of local work in progress across known repositories" onClick={() => s.newTab('radar')}>
          <Radar size={13} /> Radar{s.knownRepos.some((r) => r.dirty) ? ` · ${s.knownRepos.filter((r) => r.dirty).length} WIP` : ''}
        </button>
      )}
      {a && (
        <button
          className={`sb-item sb-btn sb-copilot ${s.copilotOpen ? 'active' : ''} u-border-none u-bg-transparent`}
          title="Atlas AI — lifecycle assistant, repository chat and plain-English Git tasks"
          onClick={() => (s.copilotOpen ? s.closeCopilot() : s.openCopilot('guide'))}
        >
          <Sparkles size={13} /> Atlas AI{s.copilotOpen ? ' open' : ''}
        </button>
      )}
      <span className="sb-spacer" />
      <button className={`sb-btn ${!s.leftCollapsed ? 'active' : ''}`} title="Toggle left panel (Ctrl+Alt+L)" onClick={() => s.updateLayout({ leftCollapsed: !s.leftCollapsed })}><PanelLeft size={13} /></button>
      <button className={`sb-btn ${!s.rightCollapsed ? 'active' : ''}`} title="Toggle right panel" onClick={() => s.updateLayout({ rightCollapsed: !s.rightCollapsed })}><PanelRight size={13} /></button>
      <button className={`sb-btn ${s.terminalOpen ? 'active' : ''}`} title="Toggle terminal panel" onClick={() => s.setTerminal(!s.terminalOpen)}><PanelBottom size={13} /></button>
      <div className="dropdown-inline" ref={zoomRef}>
        <button className="sb-btn" title="Zoom level" onClick={() => setZoomOpen((v) => !v)}><ZoomIn size={13} /> {s.zoom}%</button>
        {zoomOpen && (
          <div className="dropdown-panel right u-bottom-calc-100pct-6 u-top-auto u-min-w-110 u-max-h-320">
            {zoomLevels.map((z) => (
              <button key={z} className={`dropdown-row ${s.zoom === z ? 'active' : ''}`} onClick={() => { s.setZoom(z); setZoomOpen(false); }}>{s.zoom === z ? <Check size={13} color="var(--accent)" /> : <span className="sb-spacer-dot" />}{z}%</button>
            ))}
          </div>
        )}
      </div>
      <button className="sb-btn" onClick={() => s.setPreferencesOpen(true, 'About')} title={t('About AtlasGit')}><CircleHelp size={13} /> {t('Support')}</button>
      <span className="sb-version">v{s.bootInfo?.appVersion ?? '2.1.0'}</span>
    </div>
  );
}

// Keep imported icon references tree-shake friendly in dev tooling.
