import { create } from 'zustand';
import type {
  AgentDetection, AgentSession, AiProviderConfig, AppBootstrap, AppPreferences, BranchInfo,
  CopilotCommandPlan, CopilotMessage, CopilotResult,
  DiffSource, GitArgs, GitCommand, GitResult, GraphData, KnownRepo, LocaleInfo, LogEntry, Profile, ProviderConfig, RepoChangedEvent, RepoSnapshot,
  SessionLayout, TabSelection, TabState, TabView, ToastEvent, UndoState, UpdateDownloadResult, UpdateInfo, UpdateProgressEvent, Workspace,
} from '../shared/types';
import type { ContextItem } from './components/ContextMenu';
import { BUILTIN_LOCALES, applyLocaleDictionary, t } from './i18n';
import { playNotificationSound } from './utils/sound';
import { APP_CONFIG } from '../shared/config';
import { setSshHostAliases } from '../shared/repoUrl';
import { buildErrorReport, gitErrorHint, type ErrorReport } from './utils/errorReport';
import {
  cloneNavigationTab,
  createNavigationHistory,
  moveNavigation,
  pushNavigation,
  replaceNavigationCurrent,
  type NavigationEntry,
} from './utils/navigation';

export { gitErrorHint };

export type { TabSelection, TabView };

export type ToastKind = 'info' | 'success' | 'warning' | 'error';
export interface ToastItem { id: string; kind: ToastKind; title: string; message?: string; actionLabel?: string; actionId?: string }

export interface DialogField {
  name: string;
  label: string;
  type?: 'text' | 'textarea' | 'checkbox' | 'select' | 'number' | 'password' | 'info';
  value?: string | number | boolean;
  placeholder?: string;
  options?: { label: string; value: string }[];
  hint?: string;
  required?: boolean;
  rows?: number;
  min?: number;
  max?: number;
  step?: number;
  wide?: boolean;
}

export interface FormDialogSpec {
  title: string;
  description?: string;
  fields: DialogField[];
  submitLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  validate?: (values: Record<string, string | number | boolean>) => string | null;
  onSubmit: (values: Record<string, string | number | boolean>) => Promise<void> | void;
}

export interface ConfirmSpec {
  title: string;
  message: string;
  details?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
}

export interface ChoiceOption {
  key: string;
  label: string;
  description?: string;
  icon?: 'bring' | 'leave' | 'discard' | 'info' | 'warning';
  tone?: 'default' | 'primary' | 'danger' | 'warning';
  recommended?: boolean;
}

export interface ChoiceDialogSpec {
  title: string;
  message?: string;
  details?: string[];
  options: ChoiceOption[];
  cancelLabel?: string;
  size?: 'sm' | 'md' | 'lg';
}

export interface ErrorDialogState extends ErrorReport {
  id: string;
}

export type DialogState =
  | { kind: 'form'; spec: FormDialogSpec; resolve: (v: Record<string, string | number | boolean> | null) => void }
  | { kind: 'confirm'; spec: ConfirmSpec; resolve: (v: boolean) => void }
  | { kind: 'choice'; spec: ChoiceDialogSpec; resolve: (v: string | null) => void };

export interface CustomModalState {
  name: 'clone' | 'init' | 'rebase' | 'composer' | 'pr-create' | 'pr-manage' | 'issue-create' | 'issue-edit' | 'issue-manage' | 'gitflow' | 'new-agent' | 'info' | 'ai-result' | 'provider-repos' | 'submodule-add' | 'folder-import' | 'git-config';
  data?: Record<string, unknown>;
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextItem[];
}

export interface ProgressState {
  taskId: string;
  label: string;
  detail?: string;
  percent?: number;
  done?: boolean;
}

export interface UpdateState {
  phase: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'error' | 'uptodate';
  progress?: number;
  downloaded?: number;
  total?: number;
  message?: string;
  result?: UpdateDownloadResult | null;
  warning?: string | null;
}

export interface AppState {
  bootstrapped: boolean;
  bootError?: string;
  prefs: AppPreferences;
  profiles: Profile[];
  activeProfileId: string;
  knownRepos: KnownRepo[];
  workspaces: Workspace[];
  tabs: TabState[];
  activeTabId: string;
  closedTabs: TabState[];
  navigationHistory: NavigationEntry[];
  navigationIndex: number;
  leftWidth: number;
  rightWidth: number;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  zoom: number;
  repoStates: Record<string, RepoSnapshot>;
  graphs: Record<string, GraphData>;
  graphLoading: Record<string, boolean>;
  undoStates: Record<string, UndoState>;
  revisions: Record<string, number>;
  selections: Record<string, TabSelection>;
  views: Record<string, TabView>;
  providers: ProviderConfig[];
  aiProviders: AiProviderConfig[];
  agentDetections: AgentDetection[];
  agentSessions: AgentSession[];
  radarPrefs: Record<string, { pinned: boolean; snoozed: boolean }>;
  logs: LogEntry[];
  toasts: ToastItem[];
  progress: Record<string, ProgressState>;
  contextMenu: ContextMenuState | null;
  dialog: DialogState | null;
  errorDialog: ErrorDialogState | null;
  customModal: CustomModalState | null;
  commandPaletteOpen: boolean;
  preferencesOpen: boolean;
  preferencesSection: string;
  terminalOpen: boolean;
  terminalSessionId: string | null;
  terminalHeight: number;
  leftMode: 'list' | 'agents';
  bootInfo?: AppBootstrap;
  updateInfo: UpdateInfo | null;
  updateState: UpdateState;
  updateDismissed: boolean;
  locales: LocaleInfo[];
  aiSetupRequested: boolean;
  copilotOpen: boolean;
  copilotTab: 'guide' | 'ask' | 'do';
  copilotThreads: Record<string, CopilotMessage[]>;
  copilotResult: CopilotResult | null;
  copilotBusy: string;
  copilotPlan: CopilotCommandPlan | null;

  // actions
  requestAiSetup(): void;
  clearAiSetupRequest(): void;
  openCopilot(tab?: 'guide' | 'ask' | 'do'): void;
  closeCopilot(): void;
  setCopilotTab(tab: 'guide' | 'ask' | 'do'): void;
  setCopilotThread(repoPath: string, messages: CopilotMessage[]): void;
  setCopilotResult(result: CopilotResult | null): void;
  setCopilotBusy(label: string): void;
  setCopilotPlan(plan: CopilotCommandPlan | null): void;
  bootstrap(): Promise<void>;
  checkForUpdates(opts?: { manual?: boolean; repo?: string }): Promise<void>;
  dismissUpdate(): void;
  downloadUpdate(): Promise<void>;
  cancelUpdate(): Promise<void>;
  installUpdate(): Promise<void>;
  updateNow(): Promise<void>;
  applyUpdateProgress(p: UpdateProgressEvent): void;
  notify(kind: ToastKind, title: string, message?: string, opts?: { toast?: boolean; sound?: boolean; system?: boolean; actionLabel?: string; actionId?: string }): void;
  setLanguage(code: string): Promise<void>;
  refreshLocales(): Promise<void>;
  toast(kind: ToastKind, title: string, message?: string, actionLabel?: string, actionId?: string): void;
  pushToast(event: ToastEvent): void;
  dismissToast(id: string): void;
  setPrefs(patch: Partial<AppPreferences>, opts?: { silent?: boolean }): Promise<void>;
  applyTheme(): void;
  setZoom(zoom: number): void;
  updateLayout(patch: Partial<Pick<AppState, 'leftWidth' | 'rightWidth' | 'leftCollapsed' | 'rightCollapsed' | 'terminalHeight' | 'terminalOpen'>>): void;
  persistLayout(): void;
  refreshKnownRepos(paths?: string[]): Promise<KnownRepo[]>;
  openRepo(path: string, opts?: { activate?: boolean }): Promise<RepoSnapshot | null>;
  openRepoDialog(): Promise<void>;
  initRepo(opts: { path: string; defaultBranch?: string; readme?: boolean; gitignoreTemplate?: string; licenseTemplate?: string; lfs?: boolean }): Promise<RepoSnapshot | null>;
  cloneRepo(opts: { url: string; targetPath: string; shallow?: boolean; depth?: number; sparse?: boolean; sparsePatterns?: string[]; branch?: string }): Promise<RepoSnapshot | null>;
  closeTab(id: string): void;
  closeRepoTabs(): void;
  activateTab(id: string): void;
  navigateTab(id: string, patch?: Partial<TabState>): void;
  goBack(): void;
  goForward(): void;
  newTab(kind: TabState['kind'], data?: Partial<TabState>): void;
  syncPinnedTabs(): void;
  reopenClosedTab(): void;
  reorderTabs(fromId: string, toId: string): void;
  updateTab(id: string, patch: Partial<TabState>): void;
  handleRepoChanged(event: RepoChangedEvent): void;
  applySnapshot(snap: RepoSnapshot, opts?: { operation?: string; graph?: boolean }): void;
  fetchGraph(repoPath: string, opts?: { append?: boolean }): Promise<void>;
  loadMoreGraph(repoPath: string): Promise<void>;
  refreshRepo(repoPath: string): Promise<RepoSnapshot | null>;
  refreshUndo(repoPath: string): Promise<void>;
  setSelection(tabId: string, selection: TabSelection, view?: TabView): void;
  setView(tabId: string, view: TabView): void;
  selectCommit(repoPath: string, sha: string): void;
  selectWip(repoPath: string): void;
  selectStash(repoPath: string, index: number, sha: string): void;
  openDiff(repoPath: string, source: DiffSource, opts?: { file?: string | null; label?: string }): void;
  openConflict(repoPath: string, path: string): void;
  openBlame(repoPath: string, path: string, rev?: string): void;
  openHistory(repoPath: string, path: string): void;
  openFileEditor(repoPath: string, path: string, rev?: string): void;
  backToGraph(repoPath: string): void;
  git<C extends GitCommand>(repoPath: string, command: C, args: GitArgs<C>, opts?: { successMessage?: string; errorPrefix?: string; silent?: boolean }): Promise<GitResult<C>>;
  refreshProviders(): Promise<void>;
  refreshAiProviders(): Promise<void>;
  refreshAgents(): Promise<void>;
  refreshRadarPrefs(): Promise<void>;
  refreshLogs(): Promise<void>;
  handleAgentEvent(event: import('../shared/types').AgentEvent): void;
  showContext(x: number, y: number, items: ContextItem[]): void;
  closeContext(): void;
  openForm<T extends Record<string, string | number | boolean> = Record<string, string | number | boolean>>(spec: FormDialogSpec): Promise<T | null>;
  confirmDialog(spec: ConfirmSpec): Promise<boolean>;
  choiceDialog(spec: ChoiceDialogSpec): Promise<string | null>;
  showError(report: ErrorReport): void;
  closeError(): void;
  finishDialog(result: unknown): void;
  openCustomModal(name: CustomModalState['name'], data?: Record<string, unknown>): void;
  closeCustomModal(): void;
  setCommandPalette(open: boolean): void;
  setPreferencesOpen(open: boolean, section?: string): void;
  setTerminal(open: boolean, sessionId?: string | null): void;
  setLeftMode(mode: 'list' | 'agents'): void;
  updateAgentSession(session: AgentSession): void;
  removeAgentSession(sessionId: string): void;
  setProgress(p: ProgressState): void;
}

const SELECTION_DEFAULT: TabSelection = { kind: 'wip' };
const graphRequestSeq: Record<string, number> = {};

function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  Reflect.deleteProperty(next, key);
  return next;
}
const toastTimers = new Map<string, number>();

function sameSnap(a: RepoSnapshot | undefined, b: RepoSnapshot): boolean {
  if (!a) return false;
  return a.updatedAt === b.updatedAt && a.head.sha === b.head.sha && a.head.branch === b.head.branch && a.files.length === b.files.length &&
    a.branches.length === b.branches.length && a.ahead === b.ahead && a.behind === b.behind && a.operation.kind === b.operation.kind &&
    a.operation.conflicts.length === b.operation.conflicts.length && a.stashes.length === b.stashes.length && a.tags.length === b.tags.length;
}

export function errText(err: unknown): { message: string; detail?: string } {
  let message = String(err);
  let baseDetail: string | undefined;
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>;
    message = typeof e.message === 'string' ? e.message : String(err);
    const bits: string[] = [];
    if (typeof e.stderr === 'string' && e.stderr.trim() && !message.includes(e.stderr.trim())) bits.push(e.stderr.trim().split('\n').slice(0, 12).join('\n'));
    if (typeof e.detail === 'string' && e.detail.trim()) bits.push(e.detail.trim().slice(0, 2000));
    baseDetail = bits.filter(Boolean).join('\n') || undefined;
  }
  const hint = gitErrorHint(`${message}\n${baseDetail ?? ''}`);
  if (!hint) return { message, detail: baseDetail };
  return { message, detail: baseDetail ? `${baseDetail}\nTip: ${hint}` : `Tip: ${hint}` };
}

function hexToRgbChannels(hex: string): string | null {
  const clean = hex.trim().replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return `${parseInt(full.slice(0, 2), 16)}, ${parseInt(full.slice(2, 4), 16)}, ${parseInt(full.slice(4, 6), 16)}`;
}

function applyThemeToDom(prefs: AppPreferences, zoom: number): void {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme;
  // Built-in themes own their accent palette in CSS. Only the custom theme
  // should override --accent, otherwise switching themes or choosing Light
  // would keep painting the custom accent from another palette.
  if (prefs.theme === 'custom') {
    const accent = prefs.customAccent || '#7da2ff';
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-rgb', hexToRgbChannels(accent) ?? '125, 162, 255');
    root.style.setProperty('--custom-bg', prefs.customBackground || '#111827');
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-rgb');
    root.style.removeProperty('--custom-bg');
  }
  root.style.setProperty('--font-ui', prefs.fontFamily);
  root.style.setProperty('--font-size-base', `${prefs.fontSize}px`);
  root.style.setProperty('--font-mono', prefs.monoFont);
  root.style.setProperty('--app-zoom', String((zoom || 100) / 100));
}

function normalizeRepoPath(path: string): string {
  let s = path.replace(/\\/g, '/');
  while (s.length > 3 && s.endsWith('/')) s = s.slice(0, -1);
  return s.toLowerCase();
}

function sameRepoPath(a: string, b: string): boolean {
  return normalizeRepoPath(a) === normalizeRepoPath(b);
}

function tabIdFor(repoPath: string): string {
  return `repo:${repoPath}`;
}

const PINNED_START_TAB: TabState = { id: 'start', kind: 'start', title: 'Start', pinned: true };
const PINNED_REPOSITORIES_TAB: TabState = { id: 'repo-management', kind: 'repo-management', title: 'Repositories', pinned: true };
const PINNED_GROUPS_TAB: TabState = { id: 'repo-groups', kind: 'repo-groups', title: 'Repo Groups', pinned: true };

/** Pinned tabs in their fixed order: Start first, then optional pinned pages. */
function pinnedTabsFor(prefs: AppPreferences): TabState[] {
  const pinned: TabState[] = [{ ...PINNED_START_TAB }];
  if (prefs.pinRepositoriesPage !== false) pinned.push({ ...PINNED_REPOSITORIES_TAB });
  if (prefs.pinRepoGroupsPage !== false) pinned.push({ ...PINNED_GROUPS_TAB });
  return pinned;
}

/**
 * Rebuilds the leading pinned tabs and filters duplicates/disabled pinned pages.
 * Pinned pages always stay at the front in a fixed order; Start is always present.
 */
function normalizeTabs(tabs: TabState[], prefs: AppPreferences): TabState[] {
  const pinned = pinnedTabsFor(prefs);
  const pinnedIds = new Set(pinned.map((t) => t.id));
  const pinnedKinds = new Set(pinned.map((t) => t.kind));
  const rest: TabState[] = [];
  const seen = new Set<string>();
  for (const tab of tabs) {
    if (!tab || !tab.kind) continue;
    // A pinned tab whose preference was turned off is removed instead of becoming a stray tab.
    if (tab.pinned && !pinnedIds.has(tab.id)) continue;
    if (tab.kind === 'start') continue;
    if (pinnedIds.has(tab.id)) continue;
    // While a page is pinned, drop other (generated-id) copies of the same page.
    if (pinnedKinds.has(tab.kind) && tab.kind !== 'repo') continue;
    if (seen.has(tab.id)) continue;
    seen.add(tab.id);
    rest.push(tab.pinned ? { ...tab, pinned: false } : tab);
  }
  return [...pinned, ...rest];
}

/** Rebuilds pinned tabs while carrying over page state (e.g. a selected repo group filter). */
function withPinnedTabData(tabs: TabState[], prefs: AppPreferences): TabState[] {
  const previous = new Map(tabs.map((t) => [t.id, t]));
  return normalizeTabs(tabs, prefs).map((tab) => {
    if (!tab.pinned) return tab;
    const prev = previous.get(tab.id);
    return prev && prev.pinned && prev.data ? { ...tab, data: prev.data } : tab;
  });
}

function isPinnedTab(tab: TabState): boolean {
  return Boolean(tab.pinned) || tab.kind === 'start';
}

function repositoryReleasePatch(state: AppState, remainingTabs: TabState[], repoPath: string): Partial<AppState> {
  const stillOpen = remainingTabs.some((t) => t.kind === 'repo' && t.repoPath && sameRepoPath(t.repoPath, repoPath));
  if (stillOpen) return {};
  const key = Object.keys(state.repoStates).find((k) => sameRepoPath(k, repoPath)) ?? repoPath;
  const patch: Partial<AppState> = {
    repoStates: withoutKey(state.repoStates, key),
    graphs: withoutKey(state.graphs, key),
    graphLoading: withoutKey(state.graphLoading, key),
    undoStates: withoutKey(state.undoStates, key),
    revisions: withoutKey(state.revisions, key),
  };
  const terminals = state.agentSessions.filter((sess) => sess.isTerminal && sameRepoPath(sess.repoPath, repoPath));
  if (terminals.length > 0) {
    const ids = new Set(terminals.map((sess) => sess.id));
    patch.agentSessions = state.agentSessions.filter((sess) => !ids.has(sess.id));
    if (state.terminalSessionId && ids.has(state.terminalSessionId)) patch.terminalSessionId = null;
    for (const sess of terminals) {
      void window.atlas.agents.invoke('remove', { sessionId: sess.id, force: true, deleteWorktree: false }).catch(() => undefined);
    }
  }
  return patch;
}

function activeRepoPath(state: Pick<AppState, 'tabs' | 'activeTabId'>): string | null {
  const tab = state.tabs.find((t) => t.id === state.activeTabId);
  return tab?.kind === 'repo' ? tab.repoPath ?? null : null;
}

/** Apply a snapshot from Back/Forward without recording another history step. */
function navigationTargetPatch(
  state: AppState,
  target: TabState,
  history: NavigationEntry[],
  index: number,
): Partial<AppState> {
  let tabs = state.tabs.some((t) => t.id === target.id)
    ? state.tabs.map((t) => (t.id === target.id ? cloneNavigationTab(target) : t))
    : [...state.tabs, cloneNavigationTab(target)];
  if (!state.tabs.some((t) => t.id === target.id)) {
    const normalized = withPinnedTabData(tabs, state.prefs);
    if (normalized.some((t) => t.id === target.id)) tabs = normalized;
  }
  return {
    tabs,
    activeTabId: target.id,
    navigationHistory: history,
    navigationIndex: index,
  };
}

function mergeLocales(custom: LocaleInfo[]): LocaleInfo[] {
  const out: LocaleInfo[] = BUILTIN_LOCALES.map((b) => ({ code: b.code, name: b.name, builtin: true }));
  for (const c of custom) {
    const clean: LocaleInfo = { ...c, builtin: false, custom: true };
    const idx = out.findIndex((x) => x.code === clean.code);
    if (idx >= 0 && out[idx].builtin) continue; // built-in codes are never overridden by custom imports
    if (idx >= 0) out[idx] = clean; else out.push(clean);
  }
  return out;
}

function applyLocaleFor(code: string, locales: LocaleInfo[]): void {
  const entry = locales.find((l) => l.code === code);
  if (entry && !entry.builtin) applyLocaleDictionary(code, entry.translations ?? {});
  else applyLocaleDictionary(code || 'en');
}

export const useApp = create<AppState>((set, get) => ({
  bootstrapped: false,
  prefs: ({} as AppPreferences),
  profiles: [],
  activeProfileId: '',
  knownRepos: [],
  workspaces: [],
  tabs: [],
  activeTabId: '',
  closedTabs: [],
  navigationHistory: [],
  navigationIndex: -1,
  leftWidth: 300,
  rightWidth: 430,
  leftCollapsed: false,
  rightCollapsed: false,
  zoom: 100,
  repoStates: {},
  graphs: {},
  graphLoading: {},
  undoStates: {},
  revisions: {},
  selections: {},
  views: {},
  providers: [],
  aiProviders: [],
  agentDetections: [],
  agentSessions: [],
  radarPrefs: {},
  logs: [],
  toasts: [],
  progress: {},
  contextMenu: null,
  dialog: null,
  errorDialog: null,
  customModal: null,
  commandPaletteOpen: false,
  preferencesOpen: false,
  preferencesSection: 'General',
  terminalOpen: false,
  terminalSessionId: null,
  terminalHeight: 230,
  leftMode: 'list',
  updateInfo: null,
  updateState: { phase: 'idle' },
  updateDismissed: false,
  locales: BUILTIN_LOCALES.map((b) => ({ code: b.code, name: b.name, builtin: true })),
  aiSetupRequested: false,
  copilotOpen: false,
  copilotTab: 'guide',
  copilotThreads: {},
  copilotResult: null,
  copilotBusy: '',
  copilotPlan: null,
  requestAiSetup() { set({ aiSetupRequested: true }); },
  clearAiSetupRequest() { set({ aiSetupRequested: false }); },
  openCopilot(tab) {
    set((s) => ({
      copilotOpen: true,
      ...(tab ? { copilotTab: tab } : {}),
      ...(!s.copilotOpen && !s.rightCollapsed && typeof window !== 'undefined' && window.innerWidth < 1500 ? { rightCollapsed: true } : {}),
    }));
  },
  closeCopilot() { set({ copilotOpen: false }); },
  setCopilotTab(tab) { set({ copilotTab: tab }); },
  setCopilotThread(repoPath, messages) { set((s) => ({ copilotThreads: { ...s.copilotThreads, [repoPath]: messages } })); },
  setCopilotResult(result) { set({ copilotResult: result }); },
  setCopilotBusy(label) { set({ copilotBusy: label }); },
  setCopilotPlan(plan) { set({ copilotPlan: plan }); },

  async bootstrap() {
    try {
      const boot = await window.atlas.app.bootstrap();
      setSshHostAliases(boot.sshHostAliases);
      const layout = boot.layout;
      const prefs = boot.preferences;
      const rememberTabs = prefs.rememberTabs !== false;
      const restoredTabs: TabState[] = rememberTabs ? (layout.tabs ?? []).map((t) => t) : [];
      let tabs = restoredTabs;
      // Restored repo tabs: keep only if the repository still exists and can be opened.
      tabs = tabs.filter((t) => t.kind !== 'repo' || (t.repoPath && boot.repos.some((r) => sameRepoPath(r.path, t.repoPath!))));
      // Start is always the first, non-closable tab; pinned pages follow it in a fixed order.
      tabs = withPinnedTabData(tabs, prefs);

      // Resolve the launch path up front so the initial active tab is chosen before
      // rendering; restored repositories must never steal focus after the UI appears.
      const launch = await window.atlas.app.getLaunchPath().catch(() => null);
      let launchTab: TabState | undefined;
      if (launch) {
        launchTab = tabs.find((t) => t.kind === 'repo' && t.repoPath && sameRepoPath(t.repoPath, launch));
        if (!launchTab) {
          const known = boot.repos.find((r) => sameRepoPath(r.path, launch));
          if (known) {
            launchTab = { id: tabIdFor(known.path), kind: 'repo', repoPath: known.path, title: known.alias || known.name };
            tabs = [...tabs, launchTab];
          }
        }
      }
      // The Start page is the default launch tab unless the user turned that off or
      // AtlasGit was launched with a repository path from the OS.
      const preferredActive = launchTab?.id ?? (prefs.startPageDefault !== false ? 'start' : layout.activeTabId);
      const activeTabId = tabs.some((t) => t.id === preferredActive) ? preferredActive : tabs[0].id;
      const navigation = createNavigationHistory(tabs.find((t) => t.id === activeTabId));
      const sel: Record<string, TabSelection> = {};
      const views: Record<string, TabView> = {};
      for (const t of tabs) {
        sel[t.id] = { kind: 'wip' };
        views[t.id] = { kind: 'graph' };
      }
      const [customLocales, logs, agentSessions, providers, aiProviders, agentDetections] = await Promise.all([
        window.atlas.i18n.list().catch(() => [] as LocaleInfo[]),
        window.atlas.app.getLogs(APP_CONFIG.limits.bootstrapLogs).catch(() => []),
        window.atlas.agents.invoke('listSessions', undefined).catch(() => []),
        window.atlas.providers.invoke('listConfigured', undefined).catch(() => []),
        window.atlas.ai.invoke('listProviders', undefined).catch(() => []),
        window.atlas.agents.invoke('detect', undefined).catch(() => []),
      ]);
      const locales = mergeLocales(customLocales);
      applyLocaleFor(boot.preferences.language || 'en', locales);
      set({
        bootstrapped: true, prefs: boot.preferences, profiles: boot.profiles, activeProfileId: boot.activeProfileId,
        knownRepos: boot.repos, workspaces: boot.workspaces, tabs, activeTabId,
        navigationHistory: navigation.history, navigationIndex: navigation.index, selections: sel, views,
        leftWidth: layout.leftWidth ?? 300, rightWidth: layout.rightWidth ?? 430, leftCollapsed: Boolean(layout.leftCollapsed),
        rightCollapsed: Boolean(layout.rightCollapsed), zoom: layout.zoom ?? 100, terminalHeight: layout.terminalHeight ?? 230, terminalOpen: Boolean(layout.terminalOpen), bootInfo: boot,
        logs, agentSessions, providers, aiProviders, agentDetections,
        leftMode: boot.preferences.autoResolveUi === 'agents' ? 'agents' : 'list',
        locales,
      });
      get().applyTheme();
      // Persist the normalized tab list (pinned pages first, Start always present).
      get().persistLayout();
      // Open only the selected repository now. Other restored repository tabs load
      // lazily when activated, and background opens never change the active tab.
      const initialTab = get().tabs.find((t) => t.id === get().activeTabId);
      if (initialTab?.kind === 'repo' && initialTab.repoPath) {
        void get().openRepo(initialTab.repoPath, { activate: false });
      }
      if (launch && !launchTab) void get().openRepo(launch);
      void get().refreshRadarPrefs();
    } catch (err) {
      set({ bootstrapped: true, bootError: errText(err).message });
    }
  },

  toast(kind, title, message, actionLabel, actionId) {
    if (kind === 'error') {
      // Errors and rejected Git operations open a readable pop-up instead of a tiny toast.
      const report = buildErrorReport(title, message);
      set({ errorDialog: { id: `e${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ...report } });
      return;
    }
    const id = `t${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const prev = get().toasts;
    const maxToasts = APP_CONFIG.limits.maxToasts;
    if (prev.length >= maxToasts) {
      const dropped = prev[0];
      const tid = toastTimers.get(dropped.id);
      if (tid !== undefined) { window.clearTimeout(tid); toastTimers.delete(dropped.id); }
    }
    set((s) => ({ toasts: [...s.toasts.slice(-(maxToasts - 1)), { id, kind, title, message, actionLabel, actionId }] }));
    const duration = APP_CONFIG.toastDurationMs[kind];
    if (duration > 0) {
      const timer = window.setTimeout(() => get().dismissToast(id), duration);
      toastTimers.set(id, timer);
    }
  },
  pushToast(event) {
    get().toast(event.kind, event.title, event.message, event.actionLabel, event.actionId);
  },
  dismissToast(id) {
    const tid = toastTimers.get(id);
    if (tid !== undefined) { window.clearTimeout(tid); toastTimers.delete(id); }
    set((s) => (s.toasts.some((t) => t.id === id) ? { toasts: s.toasts.filter((t) => t.id !== id) } : s));
  },

  async checkForUpdates(opts) {
    const cur = get();
    if (cur.updateState.phase === 'checking' || cur.updateState.phase === 'downloading' || cur.updateState.phase === 'installing') return;
    set({ updateState: { phase: 'checking' } });
    try {
      const info = await window.atlas.app.checkForUpdates({ repo: opts?.repo || cur.prefs.updateRepo || undefined });
      const skipped = Boolean(info.available && cur.prefs.skippedUpdateVersion && cur.prefs.skippedUpdateVersion === info.latestVersion);
      if (info.available) {
        const showPopup = Boolean(opts?.manual) || !skipped;
        if (showPopup) {
          set({ updateInfo: info, updateDismissed: false, updateState: { phase: 'available' } });
        } else {
          // User chose "Skip this version": remember the info quietly without interrupting startup.
          set({ updateInfo: info, updateDismissed: true, updateState: { phase: 'idle' } });
        }
      } else {
        set({ updateInfo: info, updateDismissed: false, updateState: { phase: 'uptodate' } });
        if (opts?.manual) {
          get().toast('success', 'AtlasGit is up to date', info.noReleases ? (info.message || `No releases found in ${info.repo}.`) : `You are running the latest version (v${info.currentVersion}).`);
        }
      }
      const stamp = Date.now();
      if (Math.abs(stamp - (cur.prefs.lastUpdateCheckAt || 0)) > APP_CONFIG.timings.updatePersistMinGapMs) {
        void window.atlas.settings.update({ lastUpdateCheckAt: stamp }).then((next) => set({ prefs: next })).catch(() => undefined);
      }
    } catch (err) {
      const msg = errText(err).message;
      set({ updateState: { phase: 'error', message: msg } });
      if (opts?.manual) get().toast('error', 'Update check failed', msg);
    }
  },
  dismissUpdate() {
    set({ updateDismissed: true });
  },
  async downloadUpdate() {
    const info = get().updateInfo;
    const state = get().updateState;
    if (!info?.available) return;
    if (state.phase === 'downloading' || state.phase === 'installing') return;
    if (!info.asset?.url) {
      const url = info.htmlUrl || `https://github.com/${info.repo}/releases`;
      void window.atlas.app.openExternalUrl(url);
      return;
    }
    set({ updateDismissed: false, updateState: { phase: 'downloading', progress: 0, downloaded: 0, total: info.asset.size || 0 } });
    try {
      const result = await window.atlas.app.downloadUpdate();
      set({ updateState: { phase: 'downloaded', progress: 100, downloaded: result.size, total: result.size, result, warning: result.checksumWarning ?? null } });
      get().notify('success', t('Download complete and verified — ready to install.'), `AtlasGit v${info.latestVersion}`, { toast: false });
    } catch (err) {
      const msg = errText(err).message;
      if (/cancel/i.test(msg)) {
        set({ updateState: { phase: 'available', message: undefined } });
      } else {
        set({ updateState: { phase: 'error', message: msg } });
        get().notify('error', t('The update could not be downloaded.'), msg);
      }
    }
  },
  async cancelUpdate() {
    try { await window.atlas.app.cancelUpdate(); } catch { /* ignore */ }
    set({ updateState: { phase: 'available', progress: 0, downloaded: 0, message: undefined } });
  },
  async installUpdate() {
    const state = get().updateState;
    if (state.phase === 'downloaded' && state.result?.path) {
      set({ updateState: { ...state, phase: 'installing' } });
      try {
        const res = await window.atlas.app.installUpdate({ path: state.result.path });
        if (res.restarting === false) {
          set({ updateDismissed: true, updateState: { ...state, phase: 'downloaded' } });
          get().notify('success', t('Update ready'), res.message, { system: false });
        }
      } catch (err) {
        const msg = errText(err).message;
        set({ updateState: { ...state, phase: 'error', message: msg } });
        get().notify('error', t('The update could not be downloaded.'), msg);
      }
      return;
    }
    await get().downloadUpdate();
  },
  async updateNow() {
    await get().downloadUpdate();
    const st = get().updateState;
    if (st.phase === 'downloaded' && st.result?.path) {
      await get().installUpdate();
    }
  },
  applyUpdateProgress(p) {
    const cur = get().updateState;
    if (p.phase === 'downloading') {
      set({ updateState: { ...cur, phase: 'downloading', progress: p.percent ?? cur.progress ?? 0, downloaded: p.downloaded ?? cur.downloaded ?? 0, total: p.total || cur.total || 0, warning: cur.warning ?? null } });
    } else if (p.phase === 'verified') {
      // Keep the downloading phase until downloadUpdate resolves with the saved file path so the
      // "Restart & Install" button can never appear before there is an installer to run.
      set({ updateState: { ...cur, downloaded: p.downloaded ?? cur.downloaded, total: p.total ?? cur.total, warning: p.checksumWarning ?? null } });
    } else if (p.phase === 'error' && p.message) {
      set({ updateState: { ...cur, phase: 'error', message: p.message } });
    }
  },

  async setPrefs(patch, opts) {
    try {
      const next = await window.atlas.settings.update(patch);
      if (patch.language !== undefined) applyLocaleFor(next.language || 'en', get().locales);
      set({ prefs: next });
      if (patch.autoResolveUi) set({ leftMode: patch.autoResolveUi === 'agents' ? 'agents' : 'list' });
      if ('pinRepositoriesPage' in patch || 'pinRepoGroupsPage' in patch) get().syncPinnedTabs();
      get().applyTheme();
    } catch (err) {
      if (!opts?.silent) get().toast('error', 'Could not save preferences', errText(err).message);
      throw err;
    }
  },
  async setLanguage(code) {
    const next = await window.atlas.settings.update({ language: code });
    applyLocaleFor(code, get().locales);
    set({ prefs: next });
  },
  async refreshLocales() {
    try {
      const custom = await window.atlas.i18n.list();
      const locales = mergeLocales(custom);
      const code = get().prefs.language || 'en';
      applyLocaleFor(code, locales);
      set({ locales });
    } catch { /* keep built-in locales */ }
  },
  notify(kind, title, message, opts) {
    const prefs = get().prefs;
    if (opts?.toast !== false) get().toast(kind, title, message, opts?.actionLabel, opts?.actionId);
    if (prefs.notificationSound !== false && opts?.sound !== false) playNotificationSound(kind);
    if (prefs.desktopNotifications !== false && opts?.system !== false) {
      void window.atlas.app.notifySystem({ title, body: message ?? '', sound: prefs.notificationSound !== false }).catch(() => undefined);
    }
  },
  applyTheme() {
    const { prefs, zoom } = get();
    if (prefs.theme) applyThemeToDom(prefs, zoom);
  },
  setZoom(zoom) {
    const z = Math.max(70, Math.min(300, Math.round(zoom)));
    set({ zoom: z });
    get().applyTheme();
    get().persistLayout();
  },
  updateLayout(patch) {
    set(patch);
    get().persistLayout();
  },
  persistLayout() {
    const s = get();
    const tabs = withPinnedTabData(s.tabs, s.prefs);
    const activeTabId = tabs.some((t) => t.id === s.activeTabId) ? s.activeTabId : tabs[0].id;
    const layout: SessionLayout = {
      tabs,
      activeTabId, leftWidth: s.leftWidth, rightWidth: s.rightWidth, leftCollapsed: s.leftCollapsed,
      rightCollapsed: s.rightCollapsed, zoom: s.zoom, terminalHeight: s.terminalHeight, terminalOpen: s.terminalOpen,
    };
    void window.atlas.layout.set(layout).catch(() => undefined);
  },

  async refreshKnownRepos(paths) {
    try {
      const list = await window.atlas.repos.refresh(paths && paths.length ? paths : get().knownRepos.map((r) => r.path));
      set({ knownRepos: list });
      return list;
    } catch (err) {
      return get().knownRepos;
    }
  },

  async openRepo(path, opts) {
    if (!path) return null;
    const activate = opts?.activate !== false;
    try {
      const rawSnap = await window.atlas.git.invoke(path, 'getState', undefined);
      const snap = rawSnap;
      const key = snap.path;
      const repos = await window.atlas.repos.refresh([key]).catch(() => get().knownRepos);
      const known = repos.find((r) => sameRepoPath(r.path, key));
      const title = known?.alias || snap.name;
      // Re-read state after IPC awaits: a background open must never overwrite tab
      // changes or the active tab chosen by the user while it was loading.
      const state = get();
      const existingIdx = state.tabs.findIndex((t) => t.kind === 'repo' && t.repoPath && sameRepoPath(t.repoPath, key));
      const tabs = [...state.tabs];
      let tabId: string;
      let replacedTabId: string | null = null;
      if (existingIdx >= 0) {
        tabId = tabs[existingIdx].id;
        tabs[existingIdx] = { ...tabs[existingIdx], repoPath: key, title };
      } else {
        const baseId = tabIdFor(key);
        tabId = tabs.some((t) => t.id === baseId) ? `${baseId}#${Date.now()}` : baseId;
        let reuseIdx = -1;
        if (state.prefs.reuseRepoTab) {
          // Single-tab mode: replace the active repository tab (or the most recent one)
          // so opening thirty projects never squeezes thirty tabs into the tab bar.
          const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
          if (activeTab?.kind === 'repo' && !isPinnedTab(activeTab)) reuseIdx = tabs.findIndex((t) => t.id === activeTab.id);
          if (reuseIdx < 0) {
            for (let i = tabs.length - 1; i >= 0; i -= 1) {
              const candidate = tabs[i];
              if (candidate.kind === 'repo' && !isPinnedTab(candidate)) { reuseIdx = i; break; }
            }
          }
        }
        if (reuseIdx >= 0) {
          const previous = tabs[reuseIdx];
          replacedTabId = previous.id;
          tabs[reuseIdx] = { id: tabId, kind: 'repo', repoPath: key, title };
        } else {
          tabs.push({ id: tabId, kind: 'repo', repoPath: key, title });
        }
      }
      const activeTabId = (activate || state.activeTabId === replacedTabId) ? tabId : (state.activeTabId || tabId);
      let views = { ...state.views };
      let selections = { ...state.selections };
      const releasePatch: Partial<AppState> = {};
      if (replacedTabId) {
        const oldRepoPath = state.tabs.find((t) => t.id === replacedTabId)?.repoPath;
        views = withoutKey(views, replacedTabId);
        selections = withoutKey(selections, replacedTabId);
        if (oldRepoPath) Object.assign(releasePatch, repositoryReleasePatch(state, tabs, oldRepoPath));
      }
      if (!views[tabId]) views[tabId] = { kind: 'graph' };
      selections[tabId] = selections[tabId] ?? SELECTION_DEFAULT;
      const navigation = activeTabId !== state.activeTabId
        ? pushNavigation(
          { history: state.navigationHistory, index: state.navigationIndex },
          state.tabs.find((t) => t.id === state.activeTabId),
          tabs.find((t) => t.id === activeTabId)!,
        )
        : { history: state.navigationHistory, index: state.navigationIndex };
      set({
        ...releasePatch,
        tabs, activeTabId, knownRepos: repos, views, selections,
        navigationHistory: navigation.history, navigationIndex: navigation.index,
        repoStates: { ...(releasePatch.repoStates ?? state.repoStates), [key]: snap },
        revisions: { ...(releasePatch.revisions ?? state.revisions), [key]: (state.revisions[key] ?? 0) + 1 },
      });
      get().persistLayout();
      await Promise.all([get().fetchGraph(key), get().refreshUndo(key)]);
      return snap;
    } catch (err) {
      const e = errText(err);
      get().toast('error', `Could not open repository`, e.message + (e.detail ? `\n${e.detail}` : ''));
      return null;
    }
  },

  async openRepoDialog() {
    const path = await window.atlas.app.selectFolder({ title: 'Open a Git repository' });
    if (path) await get().openRepo(path);
  },

  async initRepo(opts) {
    try {
      const snap = await window.atlas.git.invoke('', 'init', opts);
      get().toast('success', 'Repository initialized', `${snap.name} on ${snap.head.branch ?? 'default branch'}`);
      return await get().openRepo(snap.path);
    } catch (err) {
      const e = errText(err);
      get().toast('error', 'Initialize failed', e.message + (e.detail ? `\n${e.detail}` : ''));
      return null;
    }
  },

  async cloneRepo(opts) {
    try {
      const res = await window.atlas.git.invoke('', 'clone', opts);
      get().toast('success', 'Clone complete', `${res.snapshot.name} cloned to ${res.path}`);
      return await get().openRepo(res.path);
    } catch (err) {
      const e = errText(err);
      get().toast('error', 'Clone failed', e.message + (e.detail ? `\n${e.detail}` : ''));
      return null;
    }
  },

  closeTab(id) {
    const state = get();
    const idx = state.tabs.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const closed = state.tabs[idx];
    // Start and pinned pages always stay open; uncheck them on the Start page to unpin.
    if (isPinnedTab(closed)) return;
    if (state.tabs.length <= 1) return;
    const tabs = state.tabs.filter((t) => t.id !== id);
    let activeTabId = state.activeTabId;
    if (state.activeTabId === id) activeTabId = tabs[Math.min(idx, tabs.length - 1)].id;
    const navigation = state.activeTabId === id
      ? replaceNavigationCurrent(
        { history: state.navigationHistory, index: state.navigationIndex },
        tabs.find((t) => t.id === activeTabId),
      )
      : { history: state.navigationHistory, index: state.navigationIndex };
    const patch: Partial<AppState> = {
      tabs,
      activeTabId,
      navigationHistory: navigation.history,
      navigationIndex: navigation.index,
      closedTabs: [closed, ...state.closedTabs].slice(0, APP_CONFIG.limits.maxClosedTabs),
      views: withoutKey(state.views, closed.id),
      selections: withoutKey(state.selections, closed.id),
    };
    // Release cached repository data and owner-bound terminal shells when no tab
    // still references the repository, so closing a tab actually frees memory/processes.
    const repoPath = closed.kind === 'repo' ? closed.repoPath : undefined;
    if (repoPath) Object.assign(patch, repositoryReleasePatch(state, tabs, repoPath));
    set(patch);
    get().persistLayout();
  },
  closeRepoTabs() {
    const ids = get().tabs.filter((t) => t.kind === 'repo' && !isPinnedTab(t)).map((t) => t.id);
    for (const id of ids) get().closeTab(id);
  },
  syncPinnedTabs() {
    const state = get();
    const tabs = withPinnedTabData(state.tabs, state.prefs);
    const activeTabId = tabs.some((t) => t.id === state.activeTabId) ? state.activeTabId : tabs[0].id;
    const navigation = activeTabId === state.activeTabId
      ? { history: state.navigationHistory, index: state.navigationIndex }
      : replaceNavigationCurrent(
        { history: state.navigationHistory, index: state.navigationIndex },
        tabs.find((t) => t.id === activeTabId),
      );
    set({
      tabs,
      activeTabId,
      navigationHistory: navigation.history,
      navigationIndex: navigation.index,
    });
    get().persistLayout();
  },
  activateTab(id) {
    get().navigateTab(id);
  },
  navigateTab(id, patch) {
    const state = get();
    const tab = state.tabs.find((t) => t.id === id);
    if (!tab) return;
    const next: TabState = patch ? { ...tab, ...patch, id: tab.id, kind: tab.kind } : tab;
    if (state.activeTabId !== id || patch) {
      const navigation = pushNavigation(
        { history: state.navigationHistory, index: state.navigationIndex },
        state.tabs.find((t) => t.id === state.activeTabId),
        next,
      );
      set({
        tabs: state.tabs.map((t) => (t.id === id ? next : t)),
        activeTabId: id,
        navigationHistory: navigation.history,
        navigationIndex: navigation.index,
      });
      get().persistLayout();
    }
    // Restored repository tabs are loaded on demand instead of all at startup.
    if (next.kind === 'repo' && next.repoPath) {
      const path = next.repoPath;
      const loaded = Object.keys(get().repoStates).some((k) => sameRepoPath(k, path));
      if (!loaded) void get().openRepo(path, { activate: false });
    }
  },
  goBack() {
    const state = get();
    const moved = moveNavigation(
      { history: state.navigationHistory, index: state.navigationIndex },
      state.tabs.find((t) => t.id === state.activeTabId),
      -1,
    );
    if (!moved) return;
    set(navigationTargetPatch(state, moved.target, moved.history, moved.index));
    get().persistLayout();
    if (moved.target.kind === 'repo' && moved.target.repoPath) {
      const path = moved.target.repoPath;
      const loaded = Object.keys(get().repoStates).some((k) => sameRepoPath(k, path));
      if (!loaded) void get().openRepo(path, { activate: false });
    }
  },
  goForward() {
    const state = get();
    const moved = moveNavigation(
      { history: state.navigationHistory, index: state.navigationIndex },
      state.tabs.find((t) => t.id === state.activeTabId),
      1,
    );
    if (!moved) return;
    set(navigationTargetPatch(state, moved.target, moved.history, moved.index));
    get().persistLayout();
    if (moved.target.kind === 'repo' && moved.target.repoPath) {
      const path = moved.target.repoPath;
      const loaded = Object.keys(get().repoStates).some((k) => sameRepoPath(k, path));
      if (!loaded) void get().openRepo(path, { activate: false });
    }
  },
  newTab(kind, data) {
    const state = get();
    const titles: Partial<Record<TabState['kind'], string>> = {
      radar: 'Radar', 'repo-management': 'Repositories', 'repo-groups': 'Repo Groups', 'remote-repo': 'GitHub Repositories', 'github-hub': 'GitHub Hub', 'pull-requests': 'Pull Requests',
      issues: 'Issues', start: 'Start', 'release-notes': 'About AtlasGit', team: 'Team & Organization',
      settings: 'Settings', about: 'About',
    };
    if (kind === 'start') {
      const existing = state.tabs.find((t) => t.kind === 'start');
      if (existing) {
        get().activateTab(existing.id);
        return;
      }
      const tabs = withPinnedTabData([{ ...PINNED_START_TAB }, ...state.tabs], state.prefs);
      const target = tabs.find((t) => t.id === 'start')!;
      const navigation = pushNavigation(
        { history: state.navigationHistory, index: state.navigationIndex },
        state.tabs.find((t) => t.id === state.activeTabId),
        target,
      );
      set({
        tabs,
        activeTabId: 'start',
        navigationHistory: navigation.history,
        navigationIndex: navigation.index,
      });
      get().persistLayout();
      return;
    }
    // Pinned pages (Repositories / Repo Groups) reuse their pinned tab instead of
    // opening duplicates. Any page-specific data (such as a repo-group filter) is applied to it.
    const pinnedExisting = state.tabs.find((t) => t.pinned && t.kind === kind);
    if (pinnedExisting) {
      get().navigateTab(pinnedExisting.id, { data: { ...(data?.data ?? {}) } });
      return;
    }
    if (data) {
      const extra: Partial<TabState> = { ...data };
      delete extra.id; delete extra.kind; delete extra.pinned;
      // `title` stays honoured for new (unpinned) pages.
      const tab: TabState = {
        id: data.id ?? `${kind}:${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind,
        title: data.title ?? titles[kind] ?? 'Tab',
        ...extra,
      };
      const tabs = withPinnedTabData([...state.tabs, tab], state.prefs);
      const target = tabs.find((t) => t.id === tab.id) ?? tab;
      const navigation = pushNavigation(
        { history: state.navigationHistory, index: state.navigationIndex },
        state.tabs.find((t) => t.id === state.activeTabId),
        target,
      );
      set({
        tabs,
        activeTabId: tab.id,
        navigationHistory: navigation.history,
        navigationIndex: navigation.index,
      });
      get().persistLayout();
      return;
    }
    const tab: TabState = {
      id: `${kind}:${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind,
      title: titles[kind] ?? 'Tab',
    };
    const tabs = withPinnedTabData([...state.tabs, tab], state.prefs);
    const target = tabs.find((t) => t.id === tab.id) ?? tab;
    const navigation = pushNavigation(
      { history: state.navigationHistory, index: state.navigationIndex },
      state.tabs.find((t) => t.id === state.activeTabId),
      target,
    );
    set({
      tabs,
      activeTabId: tab.id,
      navigationHistory: navigation.history,
      navigationIndex: navigation.index,
    });
    get().persistLayout();
  },
  reopenClosedTab() {
    const state = get();
    const tab = state.closedTabs.find((t) => !isPinnedTab(t));
    if (!tab) return;
    if (tab.kind === 'repo' && tab.repoPath) {
      set({ closedTabs: state.closedTabs.filter((t) => t.id !== tab.id) });
      void get().openRepo(tab.repoPath);
    } else if (!state.tabs.some((t) => t.id === tab.id)) {
      const tabs = withPinnedTabData([...state.tabs, tab], state.prefs);
      set({ tabs, closedTabs: state.closedTabs.filter((t) => t.id !== tab.id) });
      get().activateTab(tab.id);
    }
  },
  reorderTabs(fromId, toId) {
    const state = get();
    const from = state.tabs.findIndex((t) => t.id === fromId);
    const to = state.tabs.findIndex((t) => t.id === toId);
    if (from < 0 || to < 0 || from === to) return;
    const fromTab = state.tabs[from];
    const toTab = state.tabs[to];
    // Pinned tabs (Start, Repositories, Repo Groups) keep their fixed leading order.
    if (isPinnedTab(fromTab) || isPinnedTab(toTab)) return;
    const tabs = [...state.tabs];
    const [moved] = tabs.splice(from, 1);
    tabs.splice(to, 0, moved);
    set({ tabs });
    get().persistLayout();
  },
  updateTab(id, patch) {
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
    get().persistLayout();
  },

  handleRepoChanged(event) {
    if (event.snapshot) get().applySnapshot(event.snapshot, { operation: event.operation });
  },

  applySnapshot(snap, opts) {
    const state = get();
    const prev = state.repoStates[snap.path];
    if (sameSnap(prev, snap)) {
      if (opts?.graph) void get().fetchGraph(snap.path);
      return;
    }
    const stagedCount = snap.files.filter((f) => !f.conflicted && f.staged).length;
    const untrackedCount = snap.files.filter((f) => f.kind === 'untracked').length;
    const unstagedCount = snap.files.filter((f) => !f.conflicted && f.kind !== 'untracked' && f.unstaged).length;
    const conflictedCount = snap.files.filter((f) => f.conflicted).length;
    const curBranch = snap.branches.find((b) => b.isCurrent && !b.isRemote);
    const known = state.knownRepos.map((r) => r.path.toLowerCase() === snap.path.toLowerCase() ? {
      ...r, name: snap.name, currentBranch: snap.head.branch ?? (snap.head.type === 'detached' ? 'detached HEAD' : r.currentBranch), dirty: snap.files.length > 0,
      ahead: snap.ahead, behind: snap.behind, missing: false, remoteUrl: snap.remotes[0]?.fetchUrl ?? r.remoteUrl,
      lastModifiedAt: snap.lastModifiedAt ?? (snap.files.length > 0 ? r.lastModifiedAt : 0),
      fileCount: snap.files.length, stagedCount, unstagedCount, untrackedCount, conflictedCount,
      upstream: snap.head.upstream ?? '', upstreamGone: Boolean(curBranch?.isGone), operationKind: snap.operation.kind ?? '',
      hasRemote: snap.remotes.length > 0, headType: snap.head.type,
    } : r);
    const tabs = state.tabs.map((t) => {
      if (t.kind !== 'repo' || t.repoPath?.toLowerCase() !== snap.path.toLowerCase()) return t;
      const kr = state.knownRepos.find((r) => r.path.toLowerCase() === snap.path.toLowerCase());
      return { ...t, title: kr?.alias || snap.name };
    });
    const hasOpenTab = tabs.some((t) => t.kind === 'repo' && t.repoPath?.toLowerCase() === snap.path.toLowerCase());
    set({
      repoStates: { ...state.repoStates, [snap.path]: snap },
      revisions: { ...state.revisions, [snap.path]: (state.revisions[snap.path] ?? 0) + 1 },
      knownRepos: known, tabs,
    });
    // Background refresh/actions on unopened repositories only need the snapshot; avoid loading
    // graphs and undo state until the repository is actually shown in a tab.
    if (hasOpenTab) {
      void get().refreshUndo(snap.path);
      if (opts?.graph !== false) void get().fetchGraph(snap.path);
    }
  },

  async fetchGraph(repoPath, opts) {
    const seq = (graphRequestSeq[repoPath] ?? 0) + 1;
    graphRequestSeq[repoPath] = seq;
    const { prefs, graphs } = get();
    const existing = graphs[repoPath];
    const skip = opts?.append && existing ? existing.commits.length : 0;
    set((s) => ({ graphLoading: { ...s.graphLoading, [repoPath]: true } }));
    try {
      const limit = Math.max(100, prefs.graph.initialCommits || 1500);
      const data = await window.atlas.git.invoke(repoPath, 'getGraph', {
        limit, skip, firstParent: prefs.graph.firstParent, allRefs: true, includeStash: true, headOnly: false,
      });
      if (graphRequestSeq[repoPath] !== seq) return;
      let merged: GraphData = data;
      if (skip > 0 && existing) {
        const seen = new Set(existing.commits.map((c) => c.sha));
        const additions = data.commits.filter((c) => !seen.has(c.sha));
        merged = { ...data, commits: [...existing.commits, ...additions], totalLoaded: existing.commits.length + additions.length, hasMore: data.hasMore };
      }
      set((s) => ({
        graphs: { ...s.graphs, [repoPath]: merged }, graphLoading: { ...s.graphLoading, [repoPath]: false },
        ...(data.headSha !== undefined ? {} : {}),
      }));
    } catch (err) {
      if (graphRequestSeq[repoPath] !== seq) return;
      set((s) => ({ graphLoading: { ...s.graphLoading, [repoPath]: false } }));
      get().toast('error', 'Could not load lane map', errText(err).message);
    }
  },
  async loadMoreGraph(repoPath) {
    const g = get().graphs[repoPath];
    if (!g?.hasMore || get().graphLoading[repoPath]) return;
    await get().fetchGraph(repoPath, { append: true });
  },

  async refreshRepo(repoPath) {
    try {
      const snap = await window.atlas.git.invoke(repoPath, 'getState', undefined);
      get().applySnapshot(snap, { operation: 'refresh' });
      return snap;
    } catch (err) {
      get().toast('error', 'Could not refresh repository', errText(err).message);
      return null;
    }
  },
  async refreshUndo(repoPath) {
    try {
      const u = await window.atlas.git.invoke(repoPath, 'getUndoState', undefined);
      set((s) => ({ undoStates: { ...s.undoStates, [repoPath]: u } }));
    } catch {
      /* ignore */
    }
  },

  setSelection(tabId, selection, view) {
    set((s) => ({ selections: { ...s.selections, [tabId]: selection }, views: view ? { ...s.views, [tabId]: view } : s.views }));
  },
  setView(tabId, view) {
    set((s) => ({ views: { ...s.views, [tabId]: view } }));
  },
  selectCommit(repoPath, sha) {
    const tab = get().tabs.find((t) => t.kind === 'repo' && t.repoPath?.toLowerCase() === repoPath.toLowerCase());
    if (!tab) return;
    get().setSelection(tab.id, { kind: 'commit', sha }, { kind: 'graph' });
  },
  selectWip(repoPath) {
    const tab = get().tabs.find((t) => t.kind === 'repo' && t.repoPath?.toLowerCase() === repoPath.toLowerCase());
    if (!tab) return;
    get().setSelection(tab.id, { kind: 'wip' }, { kind: 'graph' });
  },
  selectStash(repoPath, index, sha) {
    const tab = get().tabs.find((t) => t.kind === 'repo' && t.repoPath?.toLowerCase() === repoPath.toLowerCase());
    if (!tab) return;
    get().setSelection(tab.id, { kind: 'stash', index, sha }, { kind: 'graph' });
  },
  openDiff(repoPath, source, opts) {
    const tab = get().tabs.find((t) => t.kind === 'repo' && t.repoPath?.toLowerCase() === repoPath.toLowerCase());
    if (!tab) return;
    set((s) => ({ views: { ...s.views, [tab.id]: { kind: 'diff', source, file: opts?.file ?? null, label: opts?.label } } }));
  },
  openConflict(repoPath, path) {
    const tab = get().tabs.find((t) => t.kind === 'repo' && t.repoPath?.toLowerCase() === repoPath.toLowerCase());
    if (!tab) return;
    set((s) => ({ views: { ...s.views, [tab.id]: { kind: 'conflict', path } } }));
  },
  openBlame(repoPath, path, rev) {
    const tab = get().tabs.find((t) => t.kind === 'repo' && t.repoPath?.toLowerCase() === repoPath.toLowerCase());
    if (!tab) return;
    const cur = get().views[tab.id] ?? { kind: 'graph' };
    set((s) => ({ views: { ...s.views, [tab.id]: { kind: 'blame', path, rev, back: cur } } }));
  },
  openHistory(repoPath, path) {
    const tab = get().tabs.find((t) => t.kind === 'repo' && t.repoPath?.toLowerCase() === repoPath.toLowerCase());
    if (!tab) return;
    const cur = get().views[tab.id] ?? { kind: 'graph' };
    set((s) => ({ views: { ...s.views, [tab.id]: { kind: 'history', path, back: cur } } }));
  },
  openFileEditor(repoPath, path, rev) {
    const tab = get().tabs.find((t) => t.kind === 'repo' && t.repoPath?.toLowerCase() === repoPath.toLowerCase());
    if (!tab) return;
    const cur = get().views[tab.id] ?? { kind: 'graph' };
    set((s) => ({ views: { ...s.views, [tab.id]: { kind: 'file-editor', path, rev, back: cur } } }));
  },
  backToGraph(repoPath) {
    const tab = get().tabs.find((t) => t.kind === 'repo' && t.repoPath?.toLowerCase() === repoPath.toLowerCase());
    if (!tab) return;
    set((s) => ({ views: { ...s.views, [tab.id]: { kind: 'graph' } } }));
  },

  async git(repoPath, command, args, opts) {
    try {
      const result = await window.atlas.git.invoke(repoPath, command, args);
      const maybe = result as unknown;
      if (maybe && typeof maybe === 'object') {
        const obj = maybe as Record<string, unknown>;
        if (obj.snapshot && typeof obj.snapshot === 'object' && 'head' in (obj.snapshot as object)) {
          get().applySnapshot(obj.snapshot as RepoSnapshot, { operation: String(command) });
        } else if ('head' in obj && 'gitDir' in obj && 'files' in obj) {
          get().applySnapshot(maybe as RepoSnapshot, { operation: String(command) });
        }
      }
      if (opts?.successMessage) get().notify('success', opts.successMessage);
      return result;
    } catch (err) {
      const e = errText(err);
      if (!opts?.silent) get().notify('error', opts?.errorPrefix ?? `${String(command)} failed`, e.message + (e.detail ? `\n${e.detail}` : ''));
      throw err;
    }
  },

  async refreshProviders() {
    try {
      set({ providers: await window.atlas.providers.invoke('listConfigured', undefined) });
    } catch {
      /* ignore */
    }
  },
  async refreshAiProviders() {
    try {
      set({ aiProviders: await window.atlas.ai.invoke('listProviders', undefined) });
    } catch {
      /* ignore */
    }
  },
  async refreshAgents() {
    try {
      const [agentDetections, agentSessions] = await Promise.all([
        window.atlas.agents.invoke('detect', undefined),
        window.atlas.agents.invoke('listSessions', undefined),
      ]);
      set({ agentDetections, agentSessions });
    } catch {
      /* ignore */
    }
  },
  async refreshRadarPrefs() {
    try {
      set({ radarPrefs: await window.atlas.radar.getPrefs() });
    } catch {
      /* ignore */
    }
  },
  async refreshLogs() {
    try {
      set({ logs: await window.atlas.app.getLogs(APP_CONFIG.limits.refreshLogs) });
    } catch {
      /* ignore */
    }
  },
  handleAgentEvent(event) {
    if (event.type === 'removed') {
      get().removeAgentSession(event.sessionId);
      return;
    }
    if (event.session) get().updateAgentSession(event.session);
  },
  updateAgentSession(session) {
    set((s) => {
      const exists = s.agentSessions.some((a) => a.id === session.id);
      return { agentSessions: exists ? s.agentSessions.map((a) => (a.id === session.id ? session : a)) : [session, ...s.agentSessions] };
    });
  },
  removeAgentSession(sessionId) {
    set((s) => ({ agentSessions: s.agentSessions.filter((a) => a.id !== sessionId), terminalSessionId: s.terminalSessionId === sessionId ? null : s.terminalSessionId }));
  },

  showContext(x, y, items) {
    set({ contextMenu: { x, y, items } });
  },
  closeContext() {
    if (get().contextMenu) set({ contextMenu: null });
  },
  openForm(spec) {
    return new Promise((resolve) => {
      set({ dialog: { kind: 'form', spec, resolve: (v) => resolve(v as never) } });
    });
  },
  confirmDialog(spec) {
    return new Promise((resolve) => {
      set({ dialog: { kind: 'confirm', spec, resolve } });
    });
  },
  choiceDialog(spec) {
    return new Promise((resolve) => {
      set({ dialog: { kind: 'choice', spec, resolve } });
    });
  },
  showError(report) {
    set({ errorDialog: { id: `e${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ...report } });
  },
  closeError() {
    if (get().errorDialog) set({ errorDialog: null });
  },
  finishDialog(result) {
    const d = get().dialog;
    if (!d) return;
    set({ dialog: null });
    if (d.kind === 'confirm') d.resolve(Boolean(result));
    else if (d.kind === 'choice') d.resolve(typeof result === 'string' ? result : null);
    else d.resolve((result as Record<string, string | number | boolean> | null) ?? null);
  },
  openCustomModal(name, data) {
    set({ customModal: { name, data } });
    if (name === 'ai-result' || name === 'composer') {
      const title = typeof data?.title === 'string' && data.title ? data.title : t('AI result ready');
      get().notify('success', t('AI result ready'), title, { toast: false });
    }
  },
  closeCustomModal() {
    set({ customModal: null });
  },
  setCommandPalette(open) {
    set({ commandPaletteOpen: open });
  },
  setPreferencesOpen(open, section) {
    set({ preferencesOpen: open, ...(section ? { preferencesSection: section } : {}) });
  },
  setTerminal(open, sessionId) {
    set((s) => ({ terminalOpen: open, terminalSessionId: sessionId !== undefined ? sessionId : s.terminalSessionId }));
    get().persistLayout();
  },
  setLeftMode(mode) {
    set({ leftMode: mode });
  },
  setProgress(p) {
    set((s) => {
      const next = { ...s.progress };
      if (p.done) delete next[p.taskId];
      else next[p.taskId] = p;
      return { progress: next };
    });
  },
}));

export function useActiveRepoPath(): string | null {
  return useApp((s) => activeRepoPath(s));
}

export function branchDisplayName(b: BranchInfo): string {
  return b.isRemote ? b.name : b.name;
}

export function shortSha(sha?: string): string {
  return (sha ?? '').slice(0, 7);
}

export type { ProviderConfig, AiProviderConfig, KnownRepo, Workspace };
