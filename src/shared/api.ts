import type {
  AgentAction, AgentCallMap, AgentEvent, AiAction, AiCallMap, AppBootstrap, AppPreferences, FolderImportResult, FolderScanResult, GitArgs, GitCommand, GitResult,
  KnownRepo, LocaleInfo, LogEntry, MenuActionEvent, Profile, ProviderAction, ProviderCallMap, RepoChangedEvent, SessionLayout, TaskProgressEvent,
  TeamAction, TeamActionArgs, TeamResultMap, ToastEvent, UpdateDownloadResult, UpdateInfo, UpdateInstallResult, UpdateProgressEvent, Workspace,
  GcRunSummary, GcStatus,
} from './types';

export interface RendererApi {
  app: {
    bootstrap(): Promise<AppBootstrap>;
    selectFolder(opts?: { title?: string; defaultPath?: string }): Promise<string | null>;
    selectFile(opts?: { title?: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string | null>;
    saveFileDialog(opts?: { title?: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string | null>;
    openPath(path: string): Promise<string>;
    openExternalUrl(url: string): Promise<void>;
    showItemInFolder(path: string): Promise<void>;
    clipboardWrite(text: string): Promise<void>;
    clipboardRead(): Promise<string>;
    generateSshKey(opts: { path: string; comment?: string; passphrase?: string; overwrite?: boolean }): Promise<{ privatePath: string; publicPath: string; publicKey: string; output: string }>;
    readPublicKey(path: string): Promise<string>;
    getSshHostAliases(): Promise<Record<string, string>>;
    generateGpgKey(opts: { name: string; email: string; passphrase?: string; program?: string }): Promise<{ keyId: string; fingerprint: string; output: string }>;
    getLogs(limit?: number): Promise<LogEntry[]>;
    clearLogs(): Promise<void>;
    exportDiagnostics(): Promise<string | null>;
    exportSettings(): Promise<string | null>;
    importSettings(): Promise<AppPreferences | null>;
    getLaunchPath(): Promise<string | null>;
    resetLocalData(): Promise<void>;
    checkForUpdates(opts?: { repo?: string }): Promise<UpdateInfo>;
    downloadUpdate(): Promise<UpdateDownloadResult>;
    cancelUpdate(): Promise<{ ok: boolean }>;
    installUpdate(opts?: { path?: string }): Promise<UpdateInstallResult>;
    notifySystem(opts: { title: string; body?: string; sound?: boolean }): Promise<{ ok: boolean }>;
    runGarbageCollection(opts?: { includeGit?: boolean }): Promise<GcRunSummary>;
    getGarbageCollectionStatus(): Promise<GcStatus>;
  };
  i18n: {
    list(): Promise<LocaleInfo[]>;
    save(input: { code: string; name: string; translations: Record<string, string> }): Promise<LocaleInfo[]>;
    remove(code: string): Promise<LocaleInfo[]>;
    importFile(): Promise<{ cancelled: boolean; locale?: LocaleInfo; locales?: LocaleInfo[] }>;
    exportFile(input: { code: string; name: string; translations: Record<string, string> }): Promise<{ cancelled: boolean; path?: string }>;
  };
  settings: {
    get(): Promise<{ preferences: AppPreferences; profiles: Profile[]; activeProfileId: string }>;
    update(patch: Partial<AppPreferences>): Promise<AppPreferences>;
    updateProfile(profile: Profile): Promise<Profile>;
    createProfile(input: { name: string; authorName: string; authorEmail: string; avatarColor?: string }): Promise<{ profiles: Profile[]; activeProfileId: string; preferences: AppPreferences }>;
    deleteProfile(id: string): Promise<boolean>;
    switchProfile(id: string): Promise<{ profile: Profile; preferences: AppPreferences; profiles: Profile[]; activeProfileId: string }>;
    detectGit(path: string): Promise<{ ok: boolean; version?: string; error?: string }>;
  };
  repos: {
    list(): Promise<KnownRepo[]>;
    refresh(paths?: string[]): Promise<KnownRepo[]>;
    remove(path: string): Promise<KnownRepo[]>;
    update(input: { path: string; alias?: string; bookmark?: boolean; workspaceId?: string | null; gitAccountId?: string | null }): Promise<KnownRepo[]>;
    listWorkspaces(): Promise<Workspace[]>;
    saveWorkspace(ws: Workspace): Promise<Workspace[]>;
    deleteWorkspace(id: string): Promise<Workspace[]>;
    /** Recursively finds Git repositories under a master folder without importing them yet. */
    scanFolder(root: string, opts?: { maxDepth?: number }): Promise<FolderScanResult>;
    /** Validates and adds the selected repositories; optionally assigns them to a new or existing repo group. */
    importRepos(input: { paths: string[]; workspaceId?: string | null; newWorkspaceName?: string; newWorkspaceColor?: string }): Promise<FolderImportResult>;
  };
  layout: {
    get(): Promise<SessionLayout>;
    set(layout: SessionLayout): Promise<void>;
  };
  radar: {
    getPrefs(): Promise<Record<string, { pinned: boolean; snoozed: boolean }>>;
    setPref(itemId: string, prefs: { pinned?: boolean; snoozed?: boolean }): Promise<void>;
  };
  git: {
    invoke<C extends GitCommand>(repoPath: string, command: C, args: GitArgs<C>): Promise<GitResult<C>>;
  };
  providers: {
    invoke<A extends ProviderAction>(action: A, args: ProviderCallMap[A]['args']): Promise<ProviderCallMap[A]['result']>;
  };
  ai: {
    invoke<A extends AiAction>(action: A, args: AiCallMap[A]['args']): Promise<AiCallMap[A]['result']>;
  };
  agents: {
    invoke<A extends AgentAction>(action: A, args: AgentCallMap[A]['args']): Promise<AgentCallMap[A]['result']>;
  };
  team: {
    invoke<A extends TeamAction>(action: A, args: TeamActionArgs<A>): Promise<TeamResultMap[A]>;
  };
  events: {
    onRepoChanged(cb: (event: RepoChangedEvent) => void): () => void;
    onAgentEvent(cb: (event: AgentEvent) => void): () => void;
    onLog(cb: (entry: LogEntry) => void): () => void;
    onToast(cb: (event: ToastEvent) => void): () => void;
    onTaskProgress(cb: (event: TaskProgressEvent) => void): () => void;
    onMenuAction(cb: (event: MenuActionEvent) => void): () => void;
    onOpenRepoRequest(cb: (path: string) => void): () => void;
    onUpdateProgress(cb: (event: UpdateProgressEvent) => void): () => void;
  };
}

declare global {
  interface Window {
    atlas: RendererApi;
  }
}
