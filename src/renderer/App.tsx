import { lazy, Suspense, useEffect, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useApp } from './store';
import { COMMANDS, runCommand } from './commands';
import { activeRepo } from './actions';
import { shortcutMatches } from './utils/format';
import { DEFAULT_SHORTCUTS } from '../shared/defaults';
import { APP_CONFIG } from '../shared/config';
import { setSshHostAliases } from '../shared/repoUrl';
import { TitleBar, TabBar, StatusBar, BrandMark } from './components/Shell';
import { ContextMenuHost } from './components/ContextMenu';
import { DialogHost, ErrorDialogHost, Toasts } from './components/DialogHost';
import { GlobalTooltip } from './components/GlobalTooltip';
import { RepoWorkspace } from './components/RepoWorkspace';
import { Spinner } from './components/ui';
import { isAppVisible, onVisibleInterval } from './runtime/timers';
import { t } from './i18n';

// Heavy overlays and secondary pages are split into on-demand chunks so startup
// only parses/allocates what the first screen needs.
const Preferences = lazy(() => import('./components/Preferences').then((m) => ({ default: m.Preferences })));
const CustomModalHost = lazy(() => import('./components/CustomModals').then((m) => ({ default: m.CustomModalHost })));
const CommandPalette = lazy(() => import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette })));
const UpdateDialog = lazy(() => import('./components/UpdateDialog').then((m) => ({ default: m.UpdateDialog })));
const StartPage = lazy(() => import('./pages/StartPage').then((m) => ({ default: m.StartPage })));
const RadarPage = lazy(() => import('./pages/RadarPage').then((m) => ({ default: m.RadarPage })));
const PullRequestsPage = lazy(() => import('./pages/PullRequestsPages').then((m) => ({ default: m.PullRequestsPage })));
const IssuesPage = lazy(() => import('./pages/PullRequestsPages').then((m) => ({ default: m.IssuesPage })));
const RepoManagementPage = lazy(() => import('./pages/RepoManagementPage').then((m) => ({ default: m.RepoManagementPage })));
const RepoGroupsPage = lazy(() => import('./pages/RepoGroupsPage').then((m) => ({ default: m.RepoGroupsPage })));
const RemoteRepoPage = lazy(() => import('./pages/RemoteRepoPage').then((m) => ({ default: m.RemoteRepoPage })));
const GithubHubPage = lazy(() => import('./pages/GithubHubPage').then((m) => ({ default: m.GithubHubPage })));
const TeamPage = lazy(() => import('./pages/TeamPage').then((m) => ({ default: m.TeamPage })));
const AboutPage = lazy(() => import('./pages/AboutPage').then((m) => ({ default: m.AboutPage })));

const EDITABLE_ALLOWED = new Set(['app.preferences', 'app.openRepo', 'app.cloneRepo', 'app.initRepo', 'app.toggleLeftPanel']);

function activeRepoPathOf(state: { tabs: { id: string; kind: string; repoPath?: string }[]; activeTabId: string }): string | null {
  const tab = state.tabs.find((x) => x.id === state.activeTabId);
  return tab?.kind === 'repo' ? tab.repoPath ?? null : null;
}

function PageFallback() {
  return <div className="lazy-fallback"><Spinner size={20} /></div>;
}

export function App() {
  // Subscribe only to the slices this shell actually renders; logs, toasts,
  // progress and repo updates must not re-render the entire application tree.
  const bootstrapped = useApp((st) => st.bootstrapped);
  const bootError = useApp((st) => st.bootError);
  const hasBootInfo = useApp((st) => Boolean(st.bootInfo));
  const teamConnected = useApp((st) => Boolean(st.bootInfo?.teamConnected));
  const tabs = useApp((st) => st.tabs);
  const activeTabId = useApp((st) => st.activeTabId);
  const commandPaletteOpen = useApp((st) => st.commandPaletteOpen);
  const preferencesOpen = useApp((st) => st.preferencesOpen);

  const overlapRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const lastAutoFetchRef = useRef<Record<string, number>>({});

  useEffect(() => { void useApp.getState().bootstrap(); }, []);

  // Subscribe to main-process events.
  useEffect(() => {
    const offs: (() => void)[] = [];
    const api = window.atlas;
    offs.push(api.events.onRepoChanged((event) => {
      useApp.getState().handleRepoChanged(event);
      const snap = event.snapshot;
      if (!snap) return;
      const st = useApp.getState();
      if (st.prefs.proactiveConflictDetection && st.bootInfo?.teamConnected && snap.files.length > 0 && snap.head.branch) {
        const files = snap.files.map((f) => f.path);
        const key = `${snap.path}:${snap.head.branch}:${files.slice(0, 5).join('|')}`;
        const now = Date.now();
        if (overlapRef.current.key !== key || now - overlapRef.current.at > 60000) {
          overlapRef.current = { key, at: now };
          void api.team.invoke('checkOverlaps', { branch: snap.head.branch, modifiedFiles: files }).then((list) => {
            if (!Array.isArray(list) || list.length === 0) return;
            const others = list.map((o) => `${o.activity.userName ?? 'Teammate'} (${o.activity.branch}${o.overlapFiles.length ? `: ${o.overlapFiles.slice(0, 4).join(', ')}` : ''})`).join('; ');
            useApp.getState().toast('warning', 'Possible conflict with teammate activity', `${others}. Coordinate before merging or pushing to ${snap.head.branch}.`);
          }).catch(() => undefined);
        }
      }
    }));
    offs.push(api.events.onAgentEvent((event) => {
      const st = useApp.getState();
      st.handleAgentEvent(event);
      if (event.session && event.type === 'status') {
        const prev = st.agentSessions.find((a) => a.id === event.sessionId);
        if (prev && prev.status !== event.session.status && (event.session.status === 'error' || event.session.status === 'exited')) {
          st.toast(event.session.status === 'error' ? 'error' : 'info', `Agent ${event.session.status}`, `${event.session.agentLabel} on ${event.session.branch}${event.session.exitCode !== undefined ? ` (exit code ${event.session.exitCode})` : ''}`);
        }
      }
    }));
    offs.push(api.events.onToast((event) => useApp.getState().pushToast(event)));
    offs.push(api.events.onTaskProgress((p) => useApp.getState().setProgress({ taskId: p.taskId, label: p.label, detail: p.output, percent: p.percent, done: p.done })));
    offs.push(api.events.onOpenRepoRequest((path) => { void useApp.getState().openRepo(path); }));
    const logLimit = APP_CONFIG.limits.rendererLogs;
    offs.push(api.events.onLog((entry) => {
      useApp.setState((st) => ({ logs: [...st.logs.slice(-(logLimit - 1)), entry] }));
    }));
    offs.push(api.events.onUpdateProgress((event) => useApp.getState().applyUpdateProgress(event)));
    return () => { for (const off of offs) off(); };
  }, []);

  // Refresh optional team session/policy when connected, only while the window is visible.
  useEffect(() => {
    if (!bootstrapped || !teamConnected) return;
    const refresh = (): void => {
      void window.atlas.team.invoke('refresh', {} as never).then((st) => {
        const bs = useApp.getState().bootInfo;
        if (bs && Boolean(st.connected) !== Boolean(bs.teamConnected)) useApp.setState({ bootInfo: { ...bs, teamConnected: Boolean(st.connected) } });
      }).catch(() => undefined);
    };
    refresh();
    return onVisibleInterval(refresh, APP_CONFIG.timings.teamRefreshMs, { catchUp: true });
  }, [bootstrapped, teamConnected]);

  // When returning to AtlasGit after editing files in another app, refresh the active repository
  // so new/uncommitted changes appear in the commit panel without opening a new tab.
  useEffect(() => {
    if (!bootstrapped) return;
    let lastRefresh = 0;
    const refreshActiveOnReturn = (): void => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastRefresh < 1200) return;
      lastRefresh = now;
      // Pick up edits to ~/.ssh/config while the app stays open.
      const aliases = window.atlas.app.getSshHostAliases?.();
      if (aliases) void aliases.then(setSshHostAliases).catch(() => undefined);
      const a = activeRepo();
      if (a) void useApp.getState().refreshRepo(a.repoPath);
    };
    window.addEventListener('focus', refreshActiveOnReturn);
    document.addEventListener('visibilitychange', refreshActiveOnReturn);
    return () => {
      window.removeEventListener('focus', refreshActiveOnReturn);
      document.removeEventListener('visibilitychange', refreshActiveOnReturn);
    };
  }, [bootstrapped]);

  // Update checks: once on startup (after the workspace is restored) and while visible,
  // plus when the window regains focus if the last check is older than the configured age.
  useEffect(() => {
    if (!bootstrapped || !hasBootInfo) return;
    const maybeCheck = (force: boolean): void => {
      const cur = useApp.getState();
      if (cur.prefs.autoCheckUpdates === false) return;
      if (cur.updateState.phase === 'downloading' || cur.updateState.phase === 'installing' || cur.updateState.phase === 'checking') return;
      if (!force && Date.now() - (cur.prefs.lastUpdateCheckAt || 0) < APP_CONFIG.timings.updateFocusMinAgeMs) return;
      void cur.checkForUpdates();
    };
    const startup = window.setTimeout(() => { if (isAppVisible()) maybeCheck(true); }, APP_CONFIG.timings.updateStartupDelayMs);
    const stopInterval = onVisibleInterval(() => maybeCheck(false), APP_CONFIG.timings.updateCheckIntervalMs, { catchUp: true });
    const onFocus = (): void => { if (document.visibilityState === 'visible') maybeCheck(false); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.clearTimeout(startup);
      stopInterval();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [bootstrapped, hasBootInfo]);

  // Global keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const st = useApp.getState();
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
        if (st.dialog || st.customModal || st.preferencesOpen) return;
        e.preventDefault();
        st.setCommandPalette(!st.commandPaletteOpen);
        return;
      }
      if (st.commandPaletteOpen || st.dialog || st.customModal || st.preferencesOpen) return;
      const target = e.target as HTMLElement | null;
      const editable = Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable));
      const bindings = { ...DEFAULT_SHORTCUTS, ...(st.prefs.shortcuts ?? {}) };
      for (const cmd of COMMANDS) {
        const binding = bindings[cmd.id];
        if (!binding) continue;
        if (!shortcutMatches(e, binding)) continue;
        if (editable && !EDITABLE_ALLOWED.has(cmd.id)) return;
        // Do not hijack copy/paste/select-all style keys or undo inside editable fields.
        if (editable && (e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) return;
        e.preventDefault();
        e.stopPropagation();
        void runCommand(cmd);
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Optional auto-fetch: scheduled with a single timeout for the next due fetch,
  // paused while hidden/offline instead of polling every 30 seconds.
  useEffect(() => {
    if (!bootstrapped) return;
    let timer: number | undefined;
    let disposed = false;
    const clear = (): void => {
      if (timer !== undefined) { window.clearTimeout(timer); timer = undefined; }
    };
    const schedule = (): void => {
      clear();
      if (disposed || !isAppVisible() || navigator.onLine === false) return;
      const st = useApp.getState();
      const minutes = st.prefs.autoFetchInterval;
      if (!minutes || minutes <= 0) return;
      const a = activeRepo();
      if (!a || a.snap.remotes.length === 0) return;
      const last = lastAutoFetchRef.current[a.repoPath] ?? 0;
      const wait = Math.max(APP_CONFIG.timings.autoFetchMinTickMs, minutes * 60_000 - (Date.now() - last));
      timer = window.setTimeout(() => {
        timer = undefined;
        if (disposed || !isAppVisible() || navigator.onLine === false) { schedule(); return; }
        const cur = useApp.getState();
        const curMinutes = cur.prefs.autoFetchInterval;
        const repo = activeRepo();
        if (!curMinutes || curMinutes <= 0 || !repo || repo.snap.remotes.length === 0) { schedule(); return; }
        const key = repo.repoPath;
        const prev = lastAutoFetchRef.current[key] ?? 0;
        if (Date.now() - prev < curMinutes * 60_000) { schedule(); return; }
        lastAutoFetchRef.current[key] = Date.now();
        void window.atlas.git.invoke(key, 'fetch', { all: true, prune: cur.prefs.autoPrune }).then((res) => {
          useApp.getState().applySnapshot(res.snapshot, { operation: 'auto-fetch' });
        }).catch(() => undefined).finally(() => schedule());
      }, wait);
    };
    schedule();
    const onVisibility = (): void => { if (isAppVisible()) schedule(); else clear(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);
    window.addEventListener('online', schedule);
    window.addEventListener('offline', clear);
    const unsub = useApp.subscribe((state, prev) => {
      if (activeRepoPathOf(state) !== activeRepoPathOf(prev) || state.prefs.autoFetchInterval !== prev.prefs.autoFetchInterval || state.prefs.autoPrune !== prev.prefs.autoPrune) {
        schedule();
      }
    });
    return () => {
      disposed = true;
      clear();
      unsub();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
      window.removeEventListener('online', schedule);
      window.removeEventListener('offline', clear);
    };
  }, [bootstrapped]);

  if (!bootstrapped) {
    return <div className="app-loading"><BrandMark size={40} /><div className="app-loading-title">AtlasGit</div><div>{t('Starting AtlasGit…')}</div></div>;
  }
  if (bootError) {
    return (
      <div className="app-loading">
        <AlertTriangle size={30} color="var(--danger)" />
        <div className="app-loading-title">{t('AtlasGit could not start')}</div>
        <div className="app-loading-message">{bootError}</div>
        <button className="btn primary" onClick={() => window.location.reload()}>{t('Retry')}</button>
      </div>
    );
  }

  const activeTab = tabs.find((x) => x.id === activeTabId) ?? tabs[0];

  return (
    <div className="app-shell fade-in atlas-shell">
      <TitleBar />
      <TabBar />
      <div className="app-body">
        <Suspense fallback={<PageFallback />}>
          {!activeTab && <StartPage />}
          {activeTab?.kind === 'start' && <StartPage />}
          {activeTab?.kind === 'radar' && <RadarPage />}
          {activeTab?.kind === 'repo' && <RepoWorkspace tab={activeTab} />}
          {activeTab?.kind === 'pull-requests' && <PullRequestsPage tab={activeTab} />}
          {activeTab?.kind === 'issues' && <IssuesPage tab={activeTab} />}
          {activeTab?.kind === 'repo-management' && <RepoManagementPage tab={activeTab} />}
          {activeTab?.kind === 'repo-groups' && <RepoGroupsPage tab={activeTab} />}
          {activeTab?.kind === 'remote-repo' && <RemoteRepoPage tab={activeTab} />}
          {activeTab?.kind === 'github-hub' && <GithubHubPage />}
          {activeTab?.kind === 'team' && <TeamPage />}
          {(activeTab?.kind === 'release-notes' || activeTab?.kind === 'about') && <AboutPage tab={activeTab} />}
          {activeTab?.kind === 'settings' && <StartPage />}
        </Suspense>
      </div>
      <StatusBar />
      <Toasts />
      <ContextMenuHost />
      <DialogHost />
      <ErrorDialogHost />
      <GlobalTooltip />
      <Suspense fallback={null}>
        <CustomModalHost />
        {commandPaletteOpen && <CommandPalette />}
        {preferencesOpen && <Preferences />}
        <UpdateDialog />
      </Suspense>
    </div>
  );
}
