// Shared domain contracts used by the Electron main process, preload, and renderer.
// No Node or Electron imports are allowed in this file.

export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError };

export interface AppError {
  message: string;
  code?: string;
  detail?: string;
  stderr?: string;
  exitCode?: number | null;
}

export type FileKind =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'untracked'
  | 'conflicted'
  | 'typechange'
  | 'unmerged';

export interface FileChange {
  path: string;
  origPath?: string;
  kind: FileKind;
  indexStatus: string;
  worktreeStatus: string;
  staged: boolean;
  unstaged: boolean;
  conflicted: boolean;
}

export interface BranchInfo {
  name: string;
  ref: string;
  sha: string;
  isCurrent: boolean;
  isRemote: boolean;
  remote?: string;
  remoteBranch?: string;
  upstream?: string;
  trackStatus?: string;
  ahead: number;
  behind: number;
  isGone?: boolean;
  isPinned?: boolean;
  subject?: string;
  date?: string;
  colorSeed?: string;
}

export interface TagInfo {
  name: string;
  ref: string;
  sha: string;
  targetSha: string;
  annotated: boolean;
  message?: string;
  tagger?: string;
  date?: string;
}

export interface RemoteInfo {
  name: string;
  fetchUrl: string;
  pushUrl: string;
}

export interface StashInfo {
  index: number;
  sha: string;
  message: string;
  branch?: string;
  description?: string;
  timestamp?: number;
}

export interface WorktreeInfo {
  path: string;
  head?: string;
  branch?: string;
  bare: boolean;
  detached: boolean;
  locked?: string;
  prunable?: string;
  isMain: boolean;
  missing?: boolean;
}

export interface SubmoduleInfo {
  path: string;
  name: string;
  url: string;
  branch?: string;
  sha?: string;
  status?: string;
}

export interface OperationState {
  kind: 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'bisect' | null;
  conflicts: string[];
  totalConflicts: number;
  mergeHead?: string;
  rebaseHeadName?: string;
  rebaseOnto?: string;
  rebaseStep?: number;
  rebaseTotal?: number;
  cherryPickHead?: string;
  revertHead?: string;
  message?: string;
  canContinue: boolean;
  canSkip: boolean;
  canAbort: boolean;
}

export interface LfsState {
  available: boolean;
  version?: string;
  installed: boolean;
  fileCount?: number;
  patterns?: string[];
}

export interface HeadState {
  type: 'branch' | 'detached' | 'unborn';
  branch?: string;
  sha?: string;
  upstream?: string;
  ahead: number;
  behind: number;
}

export interface RepoSnapshot {
  path: string;
  name: string;
  gitDir: string;
  commonDir: string;
  bare: boolean;
  shallow: boolean;
  head: HeadState;
  files: FileChange[];
  branches: BranchInfo[];
  remotes: RemoteInfo[];
  tags: TagInfo[];
  stashes: StashInfo[];
  worktrees: WorktreeInfo[];
  submodules: SubmoduleInfo[];
  operation: OperationState;
  lfs: LfsState;
  hooksPath?: string;
  detachedHead?: string;
  isEmpty: boolean;
  ahead: number;
  behind: number;
  /** Newest working-tree modification time (ms) among changed files, or 0 when clean. */
  lastModifiedAt?: number;
  updatedAt: number;
}

export interface RefDecoration {
  type: 'head' | 'local' | 'remote' | 'tag' | 'stash';
  name: string;
  fullName: string;
  colorSeed?: string;
  isCurrent?: boolean;
}

export interface GraphCommit {
  sha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: string;
  committerName: string;
  committerEmail: string;
  committerDate: string;
  subject: string;
  body: string;
  decorations: RefDecoration[];
  isStash?: boolean;
  isHead?: boolean;
  signature?: string;
}

export interface GraphOptions {
  limit?: number;
  skip?: number;
  firstParent?: boolean;
  allRefs?: boolean;
  includeStash?: boolean;
  headOnly?: boolean;
}

export interface GraphData {
  commits: GraphCommit[];
  totalLoaded: number;
  hasMore: boolean;
  headSha?: string;
  wip: {
    parents: string[];
    filesChanged: number;
    additions: number;
    deletions: number;
    operationKind: OperationState['kind'];
  };
}

export interface CommitDetails {
  sha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: string;
  committerName: string;
  committerEmail: string;
  committerDate: string;
  subject: string;
  body: string;
  signature?: string;
  files: ChangedFileStat[];
  stats: { filesChanged: number; additions: number; deletions: number };
  notes?: string;
}

export interface ChangedFileStat extends FileChange {
  additions: number;
  deletions: number;
  binary?: boolean;
  /** Unified diff patch/hunks for this file when the provider exposes it. */
  patch?: string;
  blobUrl?: string;
  rawUrl?: string;
  contentsUrl?: string;
  previousFilename?: string;
}

export type DiffLineKind = 'context' | 'add' | 'del' | 'noeol';

export interface DiffLine {
  kind: DiffLineKind;
  content: string;
  oldLine: number | null;
  newLine: number | null;
  hunkIndex: number;
  lineIndex: number;
}

export interface DiffHunk {
  index: number;
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  section?: string;
  lines: DiffLine[];
}

export interface FileDiff {
  oldPath: string;
  newPath: string;
  path: string;
  status: 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'binary' | 'mode';
  oldMode?: string;
  newMode?: string;
  similarity?: number;
  isBinary: boolean;
  rawHeaders: string[];
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
  oldContent?: string;
  newContent?: string;
}

export type DiffSource =
  | { type: 'worktree'; path?: string }
  | { type: 'staged'; path?: string }
  | { type: 'untracked'; path: string }
  | { type: 'commit'; sha: string; path?: string; parent?: string }
  | { type: 'commit-to-worktree'; sha: string; path?: string }
  | { type: 'range'; from: string; to: string; path?: string }
  | { type: 'stash'; sha: string; path?: string };

export interface DiffResult {
  files: FileDiff[];
  sourceLabel: string;
  binaryFiles: string[];
}

export interface BlameLine {
  line: number;
  content: string;
  sha: string;
  author: string;
  authorMail: string;
  authorTime: string;
  summary: string;
  previousSha?: string;
  previousFile?: string;
}

export interface FileHistoryEntry {
  sha: string;
  authorName: string;
  authorEmail: string;
  date: string;
  subject: string;
  status?: string;
}

export interface ReflogEntry {
  index: number;
  sha: string;
  selector: string;
  action: string;
  date: string;
  message: string;
}

export interface GitStatusResult {
  /** Output of `git status --short --branch`. */
  output: string;
  clean: boolean;
}

export interface GitShowResult {
  ref: string;
  sha: string;
  output: string;
  truncated: boolean;
}

export interface ShortlogEntry {
  author: string;
  email: string;
  count: number;
}

export interface GitShortlogResult {
  entries: ShortlogEntry[];
  output: string;
}

export interface GitCherryEntry {
  sha: string;
  subject: string;
  /** `+` means the commit has no equivalent in the upstream branch; `-` means it does. */
  sign: '+' | '-';
}

export interface GitCherryResult {
  upstream: string;
  head: string;
  entries: GitCherryEntry[];
  output: string;
}

export interface ReleaseNotesResult {
  target: string;
  targetRef: string;
  previousTag?: string;
  notes: string;
}

export interface CommitFileVersion {
  sha: string;
  path: string;
  content: string;
  isBinary: boolean;
}

export interface BisectState {
  active: boolean;
  log: string[];
  current?: string;
  stepsRemaining?: number;
}

export interface HookInfo {
  name: string;
  path: string;
  enabled: boolean;
  custom: boolean;
  source: 'sample' | 'active' | 'custom';
}

// ---------- Staging / commits ----------

export interface CommitOptions {
  message: string;
  description?: string;
  amend?: boolean;
  allowEmpty?: boolean;
  sign?: boolean;
  signoff?: boolean;
  noVerify?: boolean;
  coAuthors?: { name: string; email: string }[];
}

export interface StashOptions {
  message?: string;
  includeUntracked?: boolean;
  keepIndex?: boolean;
  stagedOnly?: boolean;
  paths?: string[];
}

export interface MergeOptions {
  noFf?: boolean;
  ffOnly?: boolean;
  squash?: boolean;
  message?: string;
}

export interface ResetOptions {
  mode: 'soft' | 'mixed' | 'hard' | 'merge' | 'keep';
  target: string;
}

export interface RestoreOptions {
  paths: string[];
  /** Commit-ish to restore from. The backend defaults to HEAD when omitted for worktree restores. */
  source?: string;
  /** worktree = discard working changes, staged = reset index, both = restore index and working tree. */
  mode: 'worktree' | 'staged' | 'both';
}

export interface RebaseOptions {
  onto: string;
  upstream?: string;
}

export interface InteractiveRebaseStep {
  sha: string;
  action: 'pick' | 'reword' | 'edit' | 'squash' | 'fixup' | 'drop';
  message?: string;
}

export interface InteractiveRebasePlan {
  upstream: string;
  onto?: string;
  steps: InteractiveRebaseStep[];
}

export interface TagOptions {
  name: string;
  target?: string;
  message?: string;
  annotated?: boolean;
  sign?: boolean;
  force?: boolean;
}

export interface BranchCreateOptions {
  name: string;
  startPoint?: string;
  checkout?: boolean;
}

export interface RemoteOptions {
  name: string;
  url?: string;
  pushUrl?: string;
  oldName?: string;
}

export interface CloneOptions {
  url: string;
  targetPath: string;
  shallow?: boolean;
  depth?: number;
  sparse?: boolean;
  sparsePatterns?: string[];
  branch?: string;
  filter?: string;
  recurseSubmodules?: boolean;
}

export interface InitOptions {
  path: string;
  defaultBranch?: string;
  gitignoreTemplate?: string;
  licenseTemplate?: string;
  lfs?: boolean;
  readme?: boolean;
}

export interface EditorFileResult {
  path: string;
  content: string;
  language: string;
  isBinary: boolean;
}

// ---------- Conflict editor ----------

export type ConflictChoice = 'ours' | 'theirs' | 'both' | 'base' | 'custom';

export interface ConflictSuggestion {
  choice: '' | 'ours' | 'theirs' | 'both' | 'base';
  label: string;
  reason: string;
  confidence: 'high' | 'medium' | 'low';
}

export interface ConflictSegment {
  type: 'common' | 'conflict';
  lines: string[];
  ours?: string[];
  theirs?: string[];
  base?: string[];
  resolved?: string[];
  resolution?: ConflictChoice;
  suggestion?: ConflictSuggestion;
}

export interface ConflictFileData {
  path: string;
  oursLabel: string;
  theirsLabel: string;
  baseLabel: string;
  oursCommit?: string;
  theirsCommit?: string;
  operationKind?: string;
  currentBranch?: string | null;
  incomingBranch?: string | null;
  existsBase?: boolean;
  existsOurs?: boolean;
  existsTheirs?: boolean;
  workingExists?: boolean;
  oursText: string;
  baseText: string;
  theirsText: string;
  workingText: string;
  binary: boolean;
  hasMarkers: boolean;
  conflictCount: number;
  segments: ConflictSegment[];
  summary?: string;
}

export interface RebasePreviewStep {
  sha: string;
  subject: string;
  author: string;
  date: string;
}

export interface RebasePreview {
  currentBranch?: string | null;
  currentSha: string;
  targetRef: string;
  targetSha: string;
  targetSubject: string;
  targetKind: 'branch' | 'remote' | 'revision' | string;
  mergeBase?: string | null;
  planUpstream: string;
  steps: RebasePreviewStep[];
  totalSteps: number;
  truncated: boolean;
  alreadyUpToDate: boolean;
  fastForward: boolean;
  unrelatedHistories: boolean;
  conflictCheck: 'checked' | 'unavailable' | 'skipped' | string;
  predictedConflicts: string[];
  warnings: string[];
}

export interface AutoResolveFileResult {
  path: string;
  status?: 'resolved' | 'partial' | 'skipped';
  blocks?: number;
  resolvedBlocks?: number;
  remaining?: number;
  reason?: string;
  error?: string;
  binary?: boolean;
  stagedExisting?: boolean;
}

export interface AutoResolveResult {
  strategy: 'safe' | 'ours' | 'theirs' | 'both';
  resolved: AutoResolveFileResult[];
  skipped: AutoResolveFileResult[];
  failed: AutoResolveFileResult[];
}

// ---------- GitFlow ----------

export type GitflowBranchType = 'feature' | 'release' | 'hotfix';

export interface GitflowConfig {
  main: string;
  develop: string;
  featurePrefix: string;
  releasePrefix: string;
  hotfixPrefix: string;
  versionTagPrefix: string;
  tagMessage: string;
  rebaseFeatureOnDevelop: boolean;
  keepSubmodulesUpToDate: boolean;
}

export interface GitflowPendingAction {
  type: GitflowBranchType;
  action: 'finish';
  branch: string;
  version?: string;
  config: GitflowConfig;
  step: string;
  stepIndex?: number;
  inProgress?: boolean;
  steps?: string[];
}

export interface GitflowStatus {
  initialized: boolean;
  config: GitflowConfig;
  branches: {
    features: string[];
    releases: string[];
    hotfixes: string[];
  };
  pending?: GitflowPendingAction;
}

// ---------- Settings, profiles, workspaces ----------

export interface Profile {
  id: string;
  name: string;
  avatarColor: string;
  initials: string;
  authorName: string;
  authorEmail: string;
  signingKey?: string;
  gpgProgram?: string;
  signCommitsByDefault: boolean;
  signTagsByDefault: boolean;
  sshKeyPath?: string;
  sshPublicKeyPath?: string;
  useLocalSshAgent: boolean;
  syncGitConfig: boolean;
  createdAt: number;
}

export interface ShortcutBinding {
  command: string;
  keys: string;
}

export interface RepoPreference {
  path: string;
  alias?: string;
  bookmark?: boolean;
  autoFetch?: boolean;
  conflictDetection?: boolean;
  defaultRemote?: string;
  gitflow?: Partial<GitflowConfig>;
}

export interface GraphPreferences {
  initialCommits: number;
  lazyLoad: boolean;
  showAllCommits: boolean;
  compact: boolean;
  firstParent: boolean;
  showAuthor: boolean;
  showDate: boolean;
  showSha: boolean;
  columnWidths: { refs: number; graph: number; message: number; author: number; date: number; sha: number };
}

export interface AiPreferences {
  enabled: boolean;
  activeProviderId: string;
  globalInstructions: string;
  commitInstructions: string;
  explainInstructions: string;
  conflictInstructions: string;
  prInstructions: string;
  redactSecrets: boolean;
  confirmBeforeSend: boolean;
  dailyRequestLimit: number;
  dailyTokenLimit: number;
  featureProviders?: Record<string, string>;
}

export interface AppPreferences {
  theme: 'dark' | 'light' | 'custom';
  customAccent: string;
  customBackground: string;
  fontFamily: string;
  fontSize: number;
  monoFont: string;
  autoFetchInterval: number;
  autoPrune: boolean;
  keepSubmodulesUpToDate: boolean;
  defaultBranch: string;
  deleteOrigFiles: boolean;
  autoGarbageCollection: boolean;
  autoGcIntervalHours: number;
  autoGcGitRepositories: boolean;
  autoGcRetentionDays: number;
  rememberTabs: boolean;
  /** Open the Start page as the active tab on launch (it is always pinned as the first tab). */
  startPageDefault: boolean;
  /** Keep the Repositories & Groups page open as a pinned tab. */
  pinRepositoriesPage: boolean;
  /** Keep the Repo Groups page open as a pinned tab. */
  pinRepoGroupsPage: boolean;
  /** Open repositories in one reusable tab instead of adding a new tab per repository. */
  reuseRepoTab: boolean;
  gitExecutable: string;
  gitLongpaths: boolean;
  gitAutoCrlf: 'true' | 'false' | 'input';
  extendedLogging: boolean;
  proactiveConflictDetection: boolean;
  toolbarLabels: boolean;
  groupWorktreeTabs: boolean;
  dateFormat: string;
  dateTimeFormat: string;
  dateVerboseFormat: string;
  externalEditor: string;
  externalTerminal: string;
  externalDiffTool: string;
  externalMergeTool: string;
  defaultCodingAgent: string;
  customCodingAgentCommand: string;
  codingAgentArgs: string;
  setupCommands: string[];
  sshKeyPath: string;
  sshPublicKeyPath: string;
  useLocalSshAgent: boolean;
  useCredentialManager: boolean;
  gpgProgram: string;
  signingKey: string;
  signCommitsDefault: boolean;
  signTagsDefault: boolean;
  desktopNotifications: boolean;
  marketingNotifications: boolean;
  notificationPosition: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
  showRadarStatus: boolean;
  autoResolveUi: 'list' | 'agents';
  graph: GraphPreferences;
  ai: AiPreferences;
  shortcuts: Record<string, string>;
  dismissedAiCoach: boolean;
  defaultWorkspaceColor: string;
  teamServerUrl: string;
  teamAutoPublish: boolean;
  crashReportingConsent: boolean;
  telemetryEnabled: boolean;
  editorTabSize: number;
  editorInsertSpaces: boolean;
  terminalFontSize: number;
  terminalShell: string;
  autoCheckUpdates: boolean;
  updateRepo: string;
  skippedUpdateVersion: string;
  lastUpdateCheckAt: number;
  language: string;
  notificationSound: boolean;
  developerName: string;
  developerRole: string;
  developerWebsite: string;
  developerEmail: string;
  developerHireUrl: string;
  developerContactUrl: string;
  developerGitHub: string;
  /** User-saved pull request searches and custom default PR filters. */
  prSavedSearches: PullRequestSavedSearch[];
  issueSavedSearches?: IssueSavedSearch[];
  /** Local branch links created from issues (issue key -> branches). */
  issueBranchLinks?: Record<string, { providerId: string; issueKey: string; repoPath: string; repoName?: string; branch: string; createdAt: string }[]>;
}

export interface LocaleInfo {
  code: string;
  name: string;
  builtin?: boolean;
  translations?: Record<string, string>;
  custom?: boolean;
  fileName?: string;
}

export interface TabState {
  id: string;
  kind: 'start' | 'radar' | 'repo' | 'repo-management' | 'repo-groups' | 'remote-repo' | 'github-hub' | 'pull-requests' | 'issues' | 'settings' | 'about' | 'release-notes' | 'team';
  repoPath?: string;
  title?: string;
  pinned?: boolean;
  data?: Record<string, unknown>;
}

export interface SessionLayout {
  tabs: TabState[];
  activeTabId: string;
  leftWidth: number;
  rightWidth: number;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  zoom: number;
  terminalHeight?: number;
  terminalOpen?: boolean;
}

export type TabSelection =
  | { kind: 'wip' }
  | { kind: 'commit'; sha: string }
  | { kind: 'stash'; index: number; sha: string };

export type TabView =
  | { kind: 'graph' }
  | { kind: 'diff'; source: DiffSource; file?: string | null; label?: string }
  | { kind: 'conflict'; path: string }
  | { kind: 'blame'; path: string; rev?: string; back: TabView }
  | { kind: 'history'; path: string; back: TabView }
  | { kind: 'file-editor'; path: string; rev?: string; back: TabView };

export interface KnownRepo {
  path: string;
  name: string;
  alias?: string;
  bookmark: boolean;
  lastOpenedAt: number;
  /** Newest working-tree modification time (ms) among changed files, or 0 when clean/unknown. */
  lastModifiedAt?: number;
  workspaceId?: string;
  gitAccountId?: string;
  color?: string;
  remoteUrl?: string;
  currentBranch?: string;
  dirty?: boolean;
  ahead?: number;
  behind?: number;
  missing?: boolean;
  fileCount?: number;
  stagedCount?: number;
  unstagedCount?: number;
  untrackedCount?: number;
  conflictedCount?: number;
  upstream?: string;
  upstreamGone?: boolean;
  operationKind?: string;
  hasRemote?: boolean;
  headType?: string;
}

export interface Workspace {
  id: string;
  name: string;
  description?: string;
  color: string;
  repoPaths: string[];
  createdAt: number;
  updatedAt: number;
  serverId?: string;
  shared?: boolean;
}

export interface FolderScanRepo {
  path: string;
  name: string;
  known: boolean;
}

export interface FolderScanResult {
  root: string;
  repos: FolderScanRepo[];
  foldersScanned: number;
  truncated: boolean;
  maxDepth: number;
}

export interface FolderImportResult {
  knownRepos: KnownRepo[];
  workspaces: Workspace[];
  imported: string[];
  skipped: { path: string; reason: string }[];
  workspace?: Workspace | null;
}

export interface GcRunSummary {
  trigger: string;
  at: number;
  durationMs: number;
  retentionDays: number;
  includeGit: boolean;
  database: {
    aiUsageDeleted: number;
    undoEntriesDeleted: number;
    orphanPreferencesDeleted: number;
    orphanProvidersDeleted: number;
    orphanAiProvidersDeleted: number;
    orphanKvDeleted: number;
    credentialsDeleted: number;
    vacuumed: boolean;
    dbBytesBefore: number;
    dbBytesAfter: number;
    freedBytes: number;
  };
  agents: { sessionsRemoved: number; buffersCleared: number; bufferBytesFreed: number };
  worktrees: { dirsRemoved: number; bytesFreed: number };
  files: {
    updateFilesRemoved: number;
    updateBytesFreed: number;
    tempFilesRemoved: number;
    tempBytesFreed: number;
    logFilesRemoved: number;
    logBytesFreed: number;
  };
  git: {
    enabled: boolean;
    reposChecked: number;
    reposCleaned: number;
    reposSkipped: number;
    reposFailed: number;
    failures: { path: string; error: string }[];
  };
  totalFreedBytes: number;
}

export interface GcStatus {
  running: boolean;
  enabled: boolean;
  intervalHours: number;
  gitRepositories: boolean;
  retentionDays: number;
  lastRun: GcRunSummary | null;
  nextRunAt: number | null;
}

export interface AppBootstrap {
  preferences: AppPreferences;
  profiles: Profile[];
  activeProfileId: string;
  repos: KnownRepo[];
  workspaces: Workspace[];
  layout: SessionLayout;
  gitVersion: string;
  gitPath: string;
  appVersion: string;
  platform: string;
  dataDir: string;
  logsDir: string;
  providersConfigured: Record<string, boolean>;
  aiConfigured: boolean;
  teamConnected: boolean;
  /** Host aliases from the user's OpenSSH config: alias -> real HostName. */
  sshHostAliases?: Record<string, string>;
}

// ---------- Providers ----------

export type ProviderKind =
  | 'github'
  | 'github-enterprise'
  | 'gitlab'
  | 'gitlab-self-managed'
  | 'bitbucket'
  | 'bitbucket-datacenter'
  | 'azure-devops'
  | 'azure-devops-server'
  | 'jira'
  | 'jira-datacenter'
  | 'trello';

export interface ProviderConfig {
  id: string;
  kind: ProviderKind;
  label: string;
  profileId?: string;
  baseUrl?: string;
  username?: string;
  email?: string;
  authorName?: string;
  authorEmail?: string;
  isDefault?: boolean;
  hasToken: boolean;
  tokenHint?: string;
  connected: boolean;
  lastCheckedAt?: number;
  lastError?: string;
  extra?: Record<string, string>;
  authMode?: 'oauth' | 'token';
  tokenRefreshable?: boolean;
  tokenExpiresAt?: number;
  refreshTokenExpiresAt?: number;
  lastRefreshedAt?: number;
}

export interface GitHubDeviceStart {
  flowId: string;
  providerId: string;
  mode?: 'device' | 'redirect';
  userCode: string;
  verificationUri: string;
  authorizeUrl?: string;
  redirectUri?: string;
  expiresIn: number;
  expiresAt: number;
  interval: number;
  loginBase: string;
}

export interface GitHubDevicePoll {
  status: 'pending' | 'complete' | 'expired';
  interval?: number;
  message?: string;
  config?: ProviderConfig;
  ok?: boolean;
  user?: string | null;
  tokenExpiresAt?: number | null;
  tokenRefreshable?: boolean;
}

export interface ProviderRepository {
  id: string;
  fullName: string;
  name: string;
  owner: string;
  cloneUrl: string;
  sshUrl?: string;
  webUrl: string;
  defaultBranch?: string;
  private: boolean;
  description?: string;
  avatarUrl?: string;
  projectKey?: string;
  projectName?: string;
}

export interface PullRequest {
  id: string;
  number: number;
  title: string;
  description: string;
  state: 'open' | 'closed' | 'merged' | 'draft';
  draft?: boolean;
  sourceBranch: string;
  targetBranch: string;
  /** Alias of sourceBranch for branch filter compatibility. */
  headBranch?: string;
  /** Alias of targetBranch for branch filter compatibility. */
  baseBranch?: string;
  author: string;
  authorAvatar?: string;
  url: string;
  repoFullName: string;
  providerId: string;
  providerKind: ProviderKind;
  createdAt: string;
  updatedAt: string;
  mergedAt?: string;
  closedAt?: string;
  mergeable?: boolean | null;
  conflict?: boolean;
  additions?: number;
  deletions?: number;
  changedFiles?: number;
  reviewers?: string[];
  requestedReviewers?: string[];
  labels?: string[];
  assignees?: string[];
  milestone?: string;
  sourceSha?: string;
  targetSha?: string;
  /** Number of conversation comments when the provider exposes it on list rows. */
  commentsCount?: number;
  /** Reaction/approval count used for popularity sorting. */
  reactionsCount?: number;
  /** Review decision (APPROVED / CHANGES_REQUESTED / REVIEW_REQUIRED etc.). */
  reviewStatus?: string;
  /** Whether at least one review has been requested. */
  reviewRequested?: boolean;
  /** Whether auto-merge is enabled for this pull request. */
  autoMerge?: boolean;
  /** Whether this pull request is currently in a merge queue. */
  inMergeQueue?: boolean;
  /** Alias of inMergeQueue used by some provider mappings. */
  mergeQueue?: boolean;
  /** Combined commit status/check roll-up state when available. */
  checksStatus?: string;
  /** Provider graph node id (used for optional GraphQL metadata enrichment). */
  nodeId?: string;
  /** Whether the maintainers-can-modify option is enabled. */
  maintainerCanModify?: boolean;
  /** Full repo name of the fork/head repository when different from repoFullName. */
  headRepoFullName?: string;
  /** Requested review teams (slugs). */
  requestedTeams?: string[];
  /** GitHub review decision (APPROVED / CHANGES_REQUESTED / REVIEW_REQUIRED). */
  reviewDecision?: string;
  mergeStateStatus?: string;
  mergeableState?: string;
  mergeabilityReasons?: string[];
  approvalsCount?: number;
  requiredApprovals?: number;
  requiredStatusChecks?: { strict?: boolean; contexts?: string[] };
  checks?: PullRequestCheck[];
  reviewThreads?: PullRequestReviewThread[];
  timeline?: PullRequestTimelineItem[];
  linkedIssues?: PullRequestLinkedIssue[];
  /** Projects the pull request currently belongs to (for removal/management after creation). */
  projects?: PullRequestProjectOption[];
  mergeCommitSha?: string;
  mergedBy?: string;
}

export interface PullRequestReaction {
  content: string;
  count: number;
  reacted?: boolean;
}

export interface PullRequestReactionResult {
  id?: string;
  content: string;
  author?: string;
  createdAt?: string;
}

export interface PullRequestSuggestion {
  startLine?: number;
  endLine?: number;
  side?: string;
  replacement: string;
  applicable?: boolean;
}

export interface PullRequestReviewComment {
  id: string;
  nodeId?: string;
  reviewId?: string | number | null;
  threadId?: string;
  author: string;
  authorAvatar?: string;
  body: string;
  createdAt: string;
  updatedAt?: string;
  url?: string;
  path?: string;
  line?: number | null;
  originalLine?: number | null;
  startLine?: number | null;
  side?: string;
  diffHunk?: string;
  commitId?: string;
  inReplyToId?: string | number | null;
  reactions?: PullRequestReaction[];
  suggestion?: PullRequestSuggestion;
}

export interface PullRequestReviewThread {
  id: string;
  isResolved: boolean;
  isOutdated?: boolean;
  path: string;
  line?: number | null;
  originalLine?: number | null;
  side?: string;
  diffHunk?: string;
  comments: PullRequestReviewComment[];
}

export interface PullRequestTimelineItem {
  id: string;
  event: string;
  actor?: string;
  actorAvatar?: string;
  createdAt?: string;
  url?: string;
  commitId?: string;
  message?: string;
  state?: string;
  body?: string;
  label?: string;
  labelColor?: string;
  reviewer?: string;
  team?: string;
  reviewState?: string;
  reviewId?: string;
  sourceRepo?: string;
  sourceNumber?: number;
  sourceTitle?: string;
  sourceUrl?: string;
  sourceIsPr?: boolean;
  renameFrom?: string;
  renameTo?: string;
  milestone?: string;
  details?: string;
}

export interface PullRequestCheck {
  id: string;
  name: string;
  state: string;
  conclusion?: string;
  description?: string;
  url?: string;
  app?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface PullRequestLinkedIssue {
  repoFullName: string;
  number: number;
  title?: string;
  url?: string;
  state?: string;
}

export type PullRequestSort = 'updated' | 'created' | 'comments' | 'long-running' | 'popularity' | 'title';

export interface PullRequestFilters {
  author?: string;
  assignee?: string;
  reviewer?: string;
  label?: string;
  milestone?: string;
  baseBranch?: string;
  headBranch?: string;
  /** true = drafts only, false = ready for review only. */
  draft?: boolean;
  /** required | approved | changes_requested | none | any */
  reviewStatus?: string;
  /** true = any review requested; string = specific reviewer / @me. */
  reviewRequested?: boolean | string;
  /** GitHub status check filter (status:success etc.) for non-search providers. */
  status?: string;
}

export interface PullRequestSavedSearch {
  id: string;
  name: string;
  providerId?: string;
  repoFullName?: string;
  state?: 'open' | 'closed' | 'all';
  search?: string;
  sort?: PullRequestSort;
  direction?: 'asc' | 'desc';
  filters?: PullRequestFilters;
  isDefault?: boolean;
}

export interface PullRequestListOptions {
  repoFullName?: string;
  state?: string;
  search?: string;
  page?: number;
  perPage?: number;
  sort?: PullRequestSort;
  direction?: 'asc' | 'desc';
  filters?: PullRequestFilters;
}

export interface PullRequestPage {
  items: PullRequest[];
  page: number;
  perPage: number;
  hasMore: boolean;
  total?: number;
}

export interface PullRequestDetails extends PullRequest {
  comments: PullRequestComment[];
  reviews: PullRequestReview[];
  commits?: { sha: string; message: string; author: string; authorEmail?: string; date?: string; url?: string; parents?: string[] }[];
  files?: ChangedFileStat[];
  reviewComments?: PullRequestReviewComment[];
  tasks?: PullRequestTask[];
  unresolvedTaskCount?: number;
  mergeChecks?: PullRequestMergeCheck[];
  headSha?: string;
  baseSha?: string;
}

export interface PullRequestTask {
  id: string;
  content: string;
  state: 'open' | 'resolved' | string;
  resolved: boolean;
  assignee?: { login?: string; uuid?: string; name?: string };
  creator?: string;
  createdAt?: string;
  updatedAt?: string;
  resolvedAt?: string;
  resolvedBy?: string;
  commentId?: string | null;
  blocker?: boolean;
  pending?: boolean;
}

export interface PullRequestMergeCheck {
  type?: string;
  name?: string;
  status?: string;
  state?: string;
  blocking?: boolean;
  required?: boolean;
  message?: string | null;
  url?: string | null;
}

export interface PullRequestComment {
  id: string;
  nodeId?: string;
  author: string;
  authorAvatar?: string;
  body: string;
  createdAt: string;
  updatedAt?: string;
  url?: string;
  reactions?: PullRequestReaction[];
  inReplyToId?: string | number | null;
}

export interface PullRequestReview {
  id: string;
  nodeId?: string;
  author: string;
  authorAvatar?: string;
  state: string;
  body?: string;
  submittedAt?: string;
  commitId?: string;
  url?: string;
  reactions?: PullRequestReaction[];
}

export interface PullRequestUserOption {
  login: string;
  id?: string;
  name?: string;
  avatarUrl?: string;
}

export interface PullRequestTeamOption {
  slug: string;
  name?: string;
  description?: string;
  id?: string;
  org?: string;
  avatarUrl?: string;
}

export interface PullRequestReviewerSuggestion {
  kind?: 'user' | 'team' | 'email' | string;
  login?: string;
  team?: string;
  teamOwner?: string;
  email?: string;
  pattern?: string;
  source?: string;
}

export interface PullRequestTemplateOption {
  name: string;
  path: string;
  body: string;
  title?: string;
  labels?: string[];
}

export interface PullRequestIssueTypeOption {
  id: string;
  name: string;
  color?: string;
  description?: string;
  isEnabled?: boolean;
}

export interface PullRequestLabelOption {
  name: string;
  color?: string;
  description?: string;
}

export interface PullRequestMilestoneOption {
  number: number;
  title: string;
  state?: string;
  description?: string;
  dueOn?: string;
}

export interface PullRequestProjectFieldOption {
  id: string;
  name: string;
  dataType?: string;
  options?: { id: string; name: string }[];
  iterations?: { id: string; title?: string; startDate?: string }[];
}

export interface PullRequestProjectOption {
  id: string;
  name: string;
  number?: number;
  kind?: 'classic' | 'v2';
  columnId?: string;
  columns?: { id: string; name: string }[];
  fields?: PullRequestProjectFieldOption[];
}

export interface PullRequestIssueOption {
  number: number;
  title: string;
  repoFullName?: string;
  url?: string;
  state?: string;
}

export interface PullRequestOptions {
  users: PullRequestUserOption[];
  labels: PullRequestLabelOption[];
  milestones: PullRequestMilestoneOption[];
  projects: PullRequestProjectOption[];
  issues: PullRequestIssueOption[];
  teams?: PullRequestTeamOption[];
  suggestedReviewers?: PullRequestReviewerSuggestion[];
  templates?: PullRequestTemplateOption[];
  issueTypes?: PullRequestIssueTypeOption[];
  /** Provider error while loading project options (for example missing project/read:project scope). */
  projectsError?: string | null;
}

export interface PullRequestProjectFieldValue {
  fieldId: string;
  type?: string;
  optionId?: string;
  iterationId?: string;
  text?: string;
  number?: number;
  date?: string;
}

export interface PullRequestProjectSelection {
  id: string;
  kind?: 'classic' | 'v2';
  columnId?: string;
  fieldValues?: PullRequestProjectFieldValue[];
}

export interface PullRequestLinkedIssueRef {
  repoFullName?: string;
  number: number;
}

export interface CreatePullRequestInput {
  repoFullName: string;
  title: string;
  description: string;
  sourceBranch: string;
  targetBranch: string;
  draft?: boolean;
  reviewers?: string[];
  teamReviewers?: string[];
  assignees?: string[];
  labels?: string[];
  milestone?: number | null;
  projects?: PullRequestProjectSelection[];
  linkedIssue?: number | null;
  linkedIssues?: (PullRequestLinkedIssueRef | number | string)[];
  headRepo?: string;
  maintainerCanModify?: boolean;
  templatePath?: string;
}

export interface IssueRef {
  id?: number | string;
  nodeId?: string;
  repoFullName: string;
  number: number;
  title?: string;
  state?: string;
  url?: string;
  isPullRequest?: boolean;
}

export interface IssueAttachment {
  id?: string | number;
  name: string;
  url: string;
  mimeType?: string;
  size?: number;
}

export interface Issue {
  id: string;
  nodeId?: string;
  key: string;
  number?: number;
  title: string;
  description: string;
  status: string;
  state: 'open' | 'closed';
  stateReason?: string;
  assignee?: string;
  assignees?: string[];
  author?: string;
  labels?: string[];
  url: string;
  project: string;
  providerId: string;
  providerKind: ProviderKind;
  updatedAt: string;
  createdAt: string;
  milestone?: string;
  locked?: boolean;
  issueType?: PullRequestIssueTypeOption;
  comments?: PullRequestComment[];
  commentsHasMore?: boolean;
  timeline?: PullRequestTimelineItem[];
  attachments?: IssueAttachment[];
  linkedPullRequests?: IssueRef[];
  parentIssue?: IssueRef | null;
  subIssues?: IssueRef[];
  subIssuesSummary?: { total: number; completed: number; percentCompleted?: number };
  blockedBy?: IssueRef[];
  blocking?: IssueRef[];
  projects?: PullRequestProjectOption[];
  subscribed?: boolean;
  ignored?: boolean;
  notificationThreadId?: string;
  notificationRead?: boolean;
}

export interface IssueSavedSearch {
  id: string;
  name: string;
  providerId?: string;
  project?: string;
  search?: string;
  state?: 'open' | 'closed' | 'all';
  sort?: 'updated' | 'created' | 'comments' | 'popularity';
  direction?: 'asc' | 'desc';
  tab?: string;
  filters?: IssueListFilters;
  isDefault?: boolean;
}

export interface CreateIssueInput {
  repoFullName?: string;
  projectKey?: string;
  title: string;
  description: string;
  labels?: string[];
  assignees?: string[];
  milestone?: number | null;
  projects?: PullRequestProjectSelection[];
  issueTypeId?: string | null;
  issueTypeName?: string;
  templatePath?: string;
}

export interface IssueListFilters {
  author?: string;
  assignee?: string;
  label?: string;
  milestone?: string;
  mentioned?: string;
  reviewRequested?: boolean | string;
  noLabel?: boolean;
}

export interface IssueNotification {
  id: string;
  threadId?: string;
  repoFullName?: string;
  title: string;
  type: string;
  reason?: string;
  unread: boolean;
  updatedAt?: string;
  lastReadAt?: string;
  url?: string;
  subjectUrl?: string;
  repositoryUrl?: string;
}

export interface RemoteRepositoryInfo {
  id: string;
  fullName: string;
  name: string;
  owner: string;
  description?: string;
  homepage?: string;
  private: boolean;
  visibility?: string;
  fork?: boolean;
  archived?: boolean;
  disabled?: boolean;
  defaultBranch?: string;
  topics?: string[];
  language?: string;
  stargazersCount?: number;
  forksCount?: number;
  openIssuesCount?: number;
  watchersCount?: number;
  size?: number;
  license?: string;
  createdAt?: string;
  updatedAt?: string;
  pushedAt?: string;
  htmlUrl: string;
  cloneUrl?: string;
  sshUrl?: string;
  permissions?: { admin?: boolean; maintain?: boolean; push?: boolean; triage?: boolean; pull?: boolean };
  allowSquashMerge?: boolean;
  allowMergeCommit?: boolean;
  allowRebaseMerge?: boolean;
  deleteBranchOnMerge?: boolean;
  hasIssues?: boolean;
  hasProjects?: boolean;
  hasWiki?: boolean;
  hasDiscussions?: boolean;
  parent?: string;
  source?: string;
  projectKey?: string;
  projectName?: string;
}

export interface RemoteRepoEntry {
  name: string;
  path: string;
  type: 'file' | 'dir' | 'symlink' | string;
  size: number;
  sha: string;
  htmlUrl?: string;
  url?: string;
  downloadUrl?: string;
}

export interface RemoteFileContent {
  name: string;
  path: string;
  sha: string;
  size: number;
  content?: string;
  encoding?: string;
  htmlUrl?: string;
  downloadUrl?: string;
}

export interface RemoteDirectoryListing {
  path: string;
  ref?: string;
  entries: RemoteRepoEntry[];
  file?: RemoteFileContent;
}

export interface RemoteReadme {
  name: string;
  path: string;
  sha: string;
  content: string;
  htmlUrl?: string;
  downloadUrl?: string;
}

export interface RemoteBranch { name: string; sha: string; protected?: boolean }
export interface RemoteTag { name: string; sha: string; zipballUrl?: string; tarballUrl?: string }

export interface RemoteCommitListItem {
  sha: string;
  message: string;
  authorName?: string;
  authorEmail?: string;
  authorDate?: string;
  committerName?: string;
  committerDate?: string;
  htmlUrl?: string;
  parents?: string[];
}

export interface RemoteCommitFile {
  filename: string;
  previousFilename?: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
  blobUrl?: string;
  rawUrl?: string;
  contentsUrl?: string;
}

export interface RemoteCompareResult {
  status: string;
  aheadBy: number;
  behindBy: number;
  totalCommits: number;
  baseCommit?: RemoteCommitListItem;
  mergeBaseCommit?: RemoteCommitListItem;
  commits: RemoteCommitListItem[];
  files: RemoteCommitFile[];
  htmlUrl?: string;
}

export interface RemoteReleaseAsset {
  id: string;
  name: string;
  label?: string;
  contentType?: string;
  size: number;
  downloadCount: number;
  browserDownloadUrl?: string;
  url?: string;
  createdAt?: string;
  updatedAt?: string;
  uploader?: string;
}

export interface RemoteRelease {
  id: string;
  tagName: string;
  name?: string;
  targetCommitish?: string;
  body?: string;
  draft: boolean;
  prerelease: boolean;
  makeLatest?: string;
  createdAt?: string;
  publishedAt?: string;
  htmlUrl?: string;
  uploadUrl?: string;
  author?: string;
  assets: RemoteReleaseAsset[];
}

export interface RemoteCollaborator {
  login: string;
  id: string;
  avatarUrl?: string;
  htmlUrl?: string;
  roleName?: string;
  permissions?: Record<string, boolean>;
  type?: string;
}

export interface RemoteRepositoryTeam {
  id: string;
  slug: string;
  name: string;
  description?: string;
  permission?: string;
  privacy?: string;
  htmlUrl?: string;
  avatarUrl?: string;
}

export interface RemoteDeployKey {
  id: string;
  key: string;
  title: string;
  readOnly: boolean;
  verified: boolean;
  createdAt?: string;
  url?: string;
}

export interface RemoteWebhook {
  id: string;
  name: string;
  active: boolean;
  events: string[];
  url?: string;
  config: { url?: string; contentType?: string; insecureSsl?: string; secret?: string };
  createdAt?: string;
  updatedAt?: string;
  deliveriesUrl?: string;
  lastResponse?: { status?: string; code?: number; elapsed?: number };
}

export interface RemoteGithubAppInstallation {
  id: string;
  appId?: string;
  appSlug?: string;
  appName?: string;
  targetType?: string;
  targetName?: string;
  repositorySelection?: string;
  permissions?: Record<string, string>;
  events?: string[];
  htmlUrl?: string;
  createdAt?: string;
  updatedAt?: string;
  suspendedAt?: string;
  accountLogin?: string;
  accountType?: string;
}

export interface RemoteEnvironment {
  id?: string | number;
  name: string;
  protectionRules?: unknown[];
  deploymentBranchPolicy?: unknown;
  htmlUrl?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RemoteBranchProtection {
  protected: boolean;
  requiredStatusChecks?: { strict: boolean; contexts: string[] } | null;
  enforceAdmins?: boolean;
  requiredPullRequestReviews?: { dismissStaleReviews?: boolean; requireCodeOwnerReviews?: boolean; requiredApprovingReviewCount?: number } | null;
  restrictions?: unknown;
  requiredLinearHistory?: boolean;
  allowForcePushes?: boolean;
  allowDeletions?: boolean;
  requiredConversationResolution?: boolean;
  lockBranch?: boolean;
  raw?: unknown;
}

export interface RemoteRuleset {
  id: string;
  nodeId?: string;
  name: string;
  target?: string;
  sourceType?: string;
  source?: string;
  enforcement: string;
  conditions?: unknown;
  rules?: unknown[];
  bypassActors?: unknown[];
  createdAt?: string;
  updatedAt?: string;
  htmlUrl?: string;
}

export interface RemotePagesConfig {
  url?: string;
  status?: string;
  htmlUrl?: string;
  source?: { branch?: string; path?: string };
  public?: boolean;
  buildType?: string;
  httpsEnforced?: boolean;
  cname?: string;
  custom404?: boolean;
  protectedDomainState?: string;
  httpCertificate?: string;
}

export interface RemotePagesBuild {
  id: string;
  status: string;
  error?: { message?: string };
  commit?: string;
  createdAt?: string;
  updatedAt?: string;
  url?: string;
  pusher?: { login?: string; id?: string };
  duration?: number;
}

export interface RemoteSearchRepositoryItem {
  id: string;
  fullName: string;
  name?: string;
  owner?: string;
  description?: string;
  htmlUrl?: string;
  private: boolean;
  fork?: boolean;
  topics?: string[];
  language?: string;
  defaultBranch?: string;
  stargazersCount?: number;
  updatedAt?: string;
}

export interface RemoteCodeSearchItem {
  name: string;
  path: string;
  sha: string;
  htmlUrl?: string;
  repositoryFullName?: string;
  repositoryUrl?: string;
  textMatches?: unknown[];
}

export interface RemoteCommitSearchItem {
  sha: string;
  message: string;
  authorName?: string;
  authorDate?: string;
  htmlUrl?: string;
  repositoryFullName?: string;
  repositoryUrl?: string;
}

export interface RemoteInsights {
  traffic?: {
    views?: { count: number; uniques: number; views?: unknown[] };
    clones?: { count: number; uniques: number; clones?: unknown[] };
    referrers?: unknown[];
    paths?: unknown[];
  };
  contributors?: unknown[];
  commitActivity?: { week: number; total: number; days: number[] }[];
  participation?: { all?: number[]; owner?: number[] };
  community?: { healthPercentage?: number; description?: string; documentation?: string; files?: Record<string, unknown>; updatedAt?: string };
}

export interface RemoteWorkflow {
  id: string;
  nodeId?: string;
  name: string;
  path: string;
  state: string;
  badgeUrl?: string;
  htmlUrl?: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string;
}

export interface RemoteWorkflowInput {
  name: string;
  description?: string;
  required?: boolean;
  default?: string;
  type?: string;
  options?: string[];
}

export interface RemoteWorkflowFile {
  path: string;
  name?: string;
  sha?: string;
  content: string;
  htmlUrl?: string;
  downloadUrl?: string;
  dispatchInputs?: RemoteWorkflowInput[];
}

export interface RemoteWorkflowRun {
  id: string;
  name?: string;
  displayTitle?: string;
  runNumber?: number;
  workflowId?: string;
  workflowName?: string;
  event?: string;
  status?: string;
  conclusion?: string | null;
  headBranch?: string;
  headSha?: string;
  actor?: string;
  runAttempt?: number;
  htmlUrl?: string;
  jobsUrl?: string;
  logsUrl?: string;
  checkSuiteId?: string;
  createdAt?: string;
  updatedAt?: string;
  runStartedAt?: string;
}

export interface RemoteWorkflowStep {
  name: string;
  number: number;
  status: string;
  conclusion?: string | null;
  startedAt?: string;
  completedAt?: string;
}

export interface RemoteWorkflowJob {
  id: string;
  runId?: string;
  runAttempt?: number;
  name: string;
  status: string;
  conclusion?: string | null;
  startedAt?: string;
  completedAt?: string;
  htmlUrl?: string;
  checkRunUrl?: string;
  labels?: string[];
  runnerId?: string;
  runnerName?: string;
  runnerGroupName?: string;
  steps: RemoteWorkflowStep[];
}

export interface RemoteWorkflowRunDetail {
  run: RemoteWorkflowRun;
  jobs: RemoteWorkflowJob[];
  pendingDeployments?: RemotePendingDeployment[];
}

export interface RemoteWorkflowDispatchResult {
  ok: boolean;
  message: string;
  workflowId?: string;
  ref?: string;
}

export interface RemoteWorkflowLogs {
  runId?: string;
  jobId?: string;
  jobName?: string;
  status?: string;
  conclusion?: string | null;
  content: string;
  lines: number;
  fetchedAt?: string;
}

export interface RemoteArtifact {
  id: string;
  name: string;
  sizeInBytes?: number;
  url?: string;
  archiveDownloadUrl?: string;
  expired?: boolean;
  createdAt?: string;
  expiresAt?: string;
  updatedAt?: string;
  nodeId?: string;
  workflowRunId?: string;
}

export interface RemoteCache {
  id: string;
  key?: string;
  ref?: string;
  version?: string;
  sizeInBytes?: number;
  createdAt?: string;
  lastAccessedAt?: string;
}

export interface RemoteCheckAnnotation {
  path?: string;
  startLine?: number;
  endLine?: number;
  annotationLevel?: string;
  message?: string;
  title?: string;
  rawDetails?: string;
}

export interface RemoteTestReport {
  id: string;
  name: string;
  status?: string;
  conclusion?: string | null;
  title?: string;
  summary?: string;
  text?: string;
  total?: number;
  passed?: number;
  failed?: number;
  skipped?: number;
  annotationsCount: number;
  annotations?: RemoteCheckAnnotation[];
  htmlUrl?: string;
  detailsUrl?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface RemoteDeployment {
  id: string;
  nodeId?: string;
  ref?: string;
  sha?: string;
  task?: string;
  environment?: string;
  description?: string;
  creator?: string;
  createdAt?: string;
  updatedAt?: string;
  statusesUrl?: string;
  repositoryUrl?: string;
  environmentUrl?: string;
  originalEnvironment?: string;
  transientEnvironment?: boolean;
  productionEnvironment?: boolean;
}

export interface RemoteDeploymentStatus {
  id: string;
  state?: string;
  description?: string;
  environment?: string;
  environmentUrl?: string;
  logUrl?: string;
  targetUrl?: string;
  creator?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RemotePendingDeployment {
  environmentId: number;
  environmentName?: string;
  waitTimer?: number;
  waitTimerStartedAt?: string;
  currentUserCanApprove?: boolean;
  reviewers?: { type?: string; reviewer?: { login?: string; name?: string; id?: string } }[];
}

export interface RemoteSecret {
  name: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RemoteVariable {
  name: string;
  value?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RemoteRunner {
  id: string;
  name: string;
  os?: string;
  status?: string;
  busy?: boolean;
  ephemeral?: boolean;
  labels?: { id?: string; name?: string; type?: string }[];
  runnerGroupId?: string;
  runnerGroupName?: string;
  version?: string;
  architecture?: string;
}

export interface RemoteRunnerToken {
  token: string;
  expiresAt?: string;
}

export interface RemotePackage {
  id: string;
  name: string;
  packageType: string;
  owner?: string;
  ownerType?: 'org' | 'user';
  visibility?: string;
  versionCount?: number;
  htmlUrl?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RemotePackageVersion {
  id: string;
  name?: string;
  version?: string;
  packageType?: string;
  htmlUrl?: string;
  packageHtmlUrl?: string;
  createdAt?: string;
  updatedAt?: string;
  metadata?: Record<string, unknown>;
  tags?: string[];
}

export interface RemotePublishPackageResult {
  published: boolean;
  packageType: string;
  name: string;
  version?: string;
  digest?: string;
  registry?: string;
  message: string;
}

export interface RemoteDependabotAlert {
  number: number;
  state: string;
  dependencyEcosystem?: string;
  dependencyName?: string;
  manifestPath?: string;
  scope?: string;
  severity?: string;
  ghsaId?: string;
  cveId?: string;
  summary?: string;
  description?: string;
  vulnerableVersionRange?: string;
  firstPatchedVersion?: string;
  url?: string;
  htmlUrl?: string;
  createdAt?: string;
  updatedAt?: string;
  dismissedAt?: string;
  dismissedBy?: string;
  dismissedReason?: string;
  dismissedComment?: string;
  fixedAt?: string;
  autoDismissedAt?: string;
  assignees?: string[];
}

export interface RemoteDependabotConfig {
  alertsEnabled: boolean;
  securityUpdatesEnabled: boolean;
  securityUpdatesPaused?: boolean;
  status?: string;
}

export interface RemoteCodeScanningAlert {
  number: number;
  state: string;
  ruleId?: string;
  ruleSeverity?: string;
  ruleDescription?: string;
  ruleFullDescription?: string;
  ruleHelp?: string;
  ruleHelpUri?: string;
  toolName?: string;
  toolVersion?: string;
  ref?: string;
  message?: string;
  path?: string;
  startLine?: number;
  endLine?: number;
  htmlUrl?: string;
  url?: string;
  createdAt?: string;
  updatedAt?: string;
  dismissedAt?: string;
  dismissedBy?: string;
  dismissedReason?: string;
  dismissedComment?: string;
  fixedAt?: string;
}

export interface RemoteSecretScanningAlert {
  number: number;
  state: string;
  secretType?: string;
  secretTypeDisplayName?: string;
  secret?: string;
  validity?: string;
  publiclyLeaked?: boolean;
  resolution?: string;
  resolvedAt?: string;
  resolvedBy?: string;
  resolutionComment?: string;
  pushProtectionBypassed?: boolean;
  path?: string;
  startLine?: number;
  endLine?: number;
  commitSha?: string;
  htmlUrl?: string;
  url?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RemoteSecurityAdvisoryVulnerability {
  ecosystem?: string;
  packageName?: string;
  vulnerableVersionRange?: string;
  patchedVersions?: string;
  vulnerableFunctions?: string;
}

export interface RemoteSecurityAdvisory {
  ghsaId: string;
  cveId?: string;
  summary?: string;
  description?: string;
  severity?: string;
  state?: string;
  publishedAt?: string;
  updatedAt?: string;
  withdrawnAt?: string;
  htmlUrl?: string;
  url?: string;
  cwes?: string[];
  identifiers?: { type?: string; value?: string }[];
  references?: { url?: string }[];
  vulnerabilities?: RemoteSecurityAdvisoryVulnerability[];
  credits?: { login?: string; type?: string }[];
  cvssScore?: number;
  cvssVector?: string;
  raw?: unknown;
}

export interface RemoteSecurityPolicy {
  exists: boolean;
  path?: string;
  content?: string;
  htmlUrl?: string;
}

export interface RemoteVulnerabilityReporting {
  enabled: boolean;
}

export interface RemoteOrganization {
  id: string;
  login: string;
  name?: string;
  description?: string;
  url?: string;
  htmlUrl?: string;
  avatarUrl?: string;
  email?: string;
  location?: string;
  blog?: string;
  twitterUsername?: string;
  company?: string;
  type?: string;
  isVerified?: boolean;
  publicRepos?: number;
  publicGists?: number;
  followers?: number;
  following?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface RemoteOrgMember {
  id: string;
  login: string;
  avatarUrl?: string;
  htmlUrl?: string;
  url?: string;
  type?: string;
  siteAdmin?: boolean;
}

export interface RemoteOrgInvitation {
  id: string;
  login?: string;
  email?: string;
  role?: string;
  createdAt?: string;
  failedReason?: string;
  failedAt?: string;
}

export interface RemoteOrgTeam {
  id: string;
  nodeId?: string;
  name: string;
  slug: string;
  description?: string;
  privacy?: string;
  permission?: string;
  notificationSetting?: string;
  url?: string;
  htmlUrl?: string;
  membersUrl?: string;
  repositoriesUrl?: string;
  parent?: unknown;
  organization?: unknown;
}

export interface RemoteTeamRepo {
  id: string;
  name: string;
  fullName: string;
  private?: boolean;
  htmlUrl?: string;
  description?: string;
  permissions?: Record<string, boolean>;
}

export interface RemoteCustomRole {
  id: string;
  name: string;
  description?: string;
  baseRole?: string;
  permissions?: string[];
  organization?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RemoteCredentialAuthorization {
  id: string;
  credentialId?: string;
  credentialType?: string;
  tokenLastEight?: string;
  credentialAuthorizedAt?: string;
  userLogin?: string;
  user?: string;
  scopes?: string[];
}

export interface RemoteAuditLogEntry {
  timestamp?: string;
  action?: string;
  actor?: string;
  actorIp?: string;
  user?: string;
  repo?: string;
  org?: string;
  business?: string;
  raw: Record<string, unknown>;
}

export interface RemoteScimUser {
  id: string;
  userName?: string;
  displayName?: string;
  active?: boolean;
  externalId?: string;
  emails?: unknown[];
  name?: Record<string, unknown>;
  raw?: unknown;
}

export interface RemoteScimGroup {
  id: string;
  displayName?: string;
  externalId?: string;
  members?: unknown[];
  raw?: unknown;
}

export interface RemoteDiscussionCategory {
  id: string;
  name: string;
  emoji?: string;
  description?: string;
  isAnswerable?: boolean;
  slug?: string;
}

export interface RemoteDiscussionComment {
  id: string;
  databaseId?: number;
  author?: string;
  authorAvatar?: string;
  body: string;
  createdAt?: string;
  updatedAt?: string;
  url?: string;
  isAnswer?: boolean;
  isMinimized?: boolean;
  upvoteCount?: number;
  replies?: RemoteDiscussionComment[];
}

export interface RemoteDiscussion {
  id: string;
  number: number;
  title: string;
  body?: string;
  url?: string;
  createdAt?: string;
  updatedAt?: string;
  author?: string;
  authorAvatar?: string;
  upvoteCount?: number;
  categoryId?: string;
  categoryName?: string;
  categoryEmoji?: string;
  answerId?: string;
  answerAuthor?: string;
  answerBody?: string;
  commentsCount?: number;
  locked?: boolean;
  isAnswered?: boolean;
  state?: string;
  comments?: RemoteDiscussionComment[];
}

export interface RemoteWikiPage {
  title: string;
  path: string;
  size?: number;
  updatedAt?: string;
}

export interface RemoteWikiPageDetail extends RemoteWikiPage {
  content: string;
}

export interface RemoteGistFile {
  filename: string;
  type?: string;
  language?: string;
  rawUrl?: string;
  size?: number;
  content?: string;
  truncated?: boolean;
}

export interface RemoteGist {
  id: string;
  description?: string;
  public: boolean;
  htmlUrl?: string;
  url?: string;
  createdAt?: string;
  updatedAt?: string;
  comments?: number;
  owner?: string;
  ownerAvatar?: string;
  files: RemoteGistFile[];
  gitPullUrl?: string;
  gitPushUrl?: string;
  starred?: boolean;
}

export interface RemoteGistComment {
  id: string;
  body: string;
  author?: string;
  authorAvatar?: string;
  createdAt?: string;
  updatedAt?: string;
  url?: string;
}

export interface RemoteSponsorship {
  id?: string;
  createdAt?: string;
  isOneTimePayment?: boolean;
  tierName?: string;
  monthlyPriceInCents?: number;
  sponsorLogin?: string;
  sponsorName?: string;
  sponsorAvatarUrl?: string;
  sponsorType?: string;
}

export interface RemoteSponsorSummary {
  sponsorships: RemoteSponsorship[];
  totalCount: number;
  monthlyTotalCents?: number;
  asSponsor: RemoteSponsorship[];
}

export interface RemoteCopilotBilling {
  planType?: string;
  seatManagementSetting?: string;
  publicCodeSuggestions?: string;
  ideChat?: string;
  dotcomChat?: string;
  dotcomCodeCompletions?: string;
  seatBreakdown?: {
    total?: number;
    activeThisMonth?: number;
    inactiveThisMonth?: number;
    addedThisMonth?: number;
    pendingCancellation?: number;
    pendingInvitation?: number;
  };
  raw?: unknown;
}

export interface RemoteCopilotSeat {
  createdAt?: string;
  planType?: string;
  pendingCancellationDate?: string;
  lastActivityAt?: string;
  lastActivityEditor?: string;
  assigneeLogin?: string;
  assigneeAvatarUrl?: string;
  assigneeId?: string;
  assigneeType?: string;
}

export interface RemoteMarketplacePlan {
  id: string;
  name?: string;
  description?: string;
  shortDescription?: string;
  priceModel?: string;
  monthlyPriceInCents?: number;
  yearlyPriceInCents?: number;
  unitName?: string;
  bullets?: string[];
  state?: string;
  accountsCount?: number;
  htmlUrl?: string;
}

export interface RemoteMarketplaceAccount {
  id: string;
  login?: string;
  type?: string;
  name?: string;
  email?: string;
  organizationBillingEmail?: string;
  onFreeTrial?: boolean;
  hasFreeTrial?: boolean;
  freeTrialEndsAt?: string;
  nextBillingDate?: string;
  plan?: RemoteMarketplacePlan;
  raw?: unknown;
}

export interface RemoteProjectView {
  id: string;
  number?: number;
  name?: string;
  layout?: string;
  filter?: string;
  htmlUrl?: string;
  fields?: string[];
  groupByFields?: string[];
  sortByFields?: string[];
}

export interface RemoteProjectFieldOption {
  id: string;
  name: string;
  color?: string;
}

export interface RemoteProjectField {
  id: string;
  name: string;
  dataType?: string;
  options?: RemoteProjectFieldOption[];
  iterations?: unknown[];
}

export interface RemoteProjectItem {
  id: string;
  type?: string;
  contentType?: string;
  contentId?: string;
  number?: number;
  title?: string;
  state?: string;
  url?: string;
  repoFullName?: string;
  body?: string;
  fieldValues: Record<string, unknown>;
}

export interface RemoteProject {
  id: string;
  number?: number;
  title: string;
  shortDescription?: string;
  readme?: string;
  url?: string;
  closed?: boolean;
  public?: boolean;
  createdAt?: string;
  updatedAt?: string;
  creator?: string;
  itemsCount?: number;
  viewsCount?: number;
  owner?: string;
  ownerType?: string;
  fields?: RemoteProjectField[];
  views?: RemoteProjectView[];
}

export interface RemoteProjectWorkflow {
  id: string;
  number?: number;
  name: string;
  enabled?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface RemoteProjectListResult<T = RemoteProject> {
  items: T[];
  hasMore?: boolean;
  nextCursor?: string;
  total?: number;
}

export interface RemoteWorkspaceProject {
  uuid: string;
  key: string;
  name: string;
  description?: string | null;
  isPrivate?: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
  htmlUrl?: string | null;
}

export interface RemoteDefaultReviewer {
  uuid?: string | null;
  login: string;
  nickname?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  reviewerType?: string | null;
}

export interface RemoteBranchRestriction {
  id: string;
  pattern: string;
  kind: string;
  value?: unknown;
  users?: { uuid?: string; login?: string; displayName?: string }[];
  groups?: { slug?: string; name?: string }[];
}

export interface RemoteWorkspaceMember {
  uuid?: string | null;
  login: string;
  nickname?: string | null;
  displayName?: string | null;
  accountId?: string | null;
  avatarUrl?: string | null;
}

export interface RemoteWorkspaceGroup {
  slug: string;
  name?: string;
  id?: string;
  members?: number;
  createdAt?: string | null;
}

export interface RemoteWorkspacePermission {
  type?: string;
  permission: string;
  user?: { uuid?: string; login?: string; displayName?: string };
  group?: { slug?: string; name?: string } | null;
  repository?: { fullName?: string; name?: string; uuid?: string } | null;
}

export interface RemoteDownload {
  name: string;
  size?: number;
  downloads?: number;
  createdAt?: string | null;
  user?: string | null;
  url?: string | null;
}

export interface RemoteAppPassword {
  uuid?: string;
  id?: string;
  label?: string | null;
  name?: string | null;
  createdAt?: string | null;
  lastUsedAt?: string | null;
  password?: string | null;
  scopes?: unknown[];
}

export interface RemoteUserKey {
  uuid?: string | null;
  id?: string;
  label?: string | null;
  name?: string | null;
  key?: string | null;
  fingerprint?: string | null;
  keyId?: string | null;
  createdAt?: string | null;
}

export interface RemotePipeline {
  uuid: string;
  buildNumber?: number;
  status: string;
  state?: unknown;
  refType?: string;
  refName?: string;
  commit?: string;
  trigger?: string;
  creator?: string;
  createdAt?: string | null;
  completedAt?: string | null;
  durationSeconds?: number | null;
  url?: string | null;
  variables?: unknown[];
  steps?: RemotePipelineStep[];
}

export interface RemotePipelineStep {
  uuid: string;
  name?: string | null;
  status: string;
  state?: unknown;
  durationSeconds?: number | null;
  startedAt?: string | null;
  completedAt?: string | null;
  image?: string | null;
  logUrl?: string | null;
}

export interface RemotePipelineSchedule {
  uuid: string;
  enabled?: boolean;
  cronPattern?: string | null;
  target?: unknown;
  selector?: unknown;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface RemotePipelineCache {
  uuid: string;
  name?: string | null;
  keyHash?: string | null;
  path?: string | null;
  size?: number;
  createdAt?: string | null;
}

export interface RemotePipelineVariable {
  uuid: string;
  key?: string | null;
  value?: string | null;
  secured?: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface RemotePipelineSshKey {
  uuid?: string | null;
  publicKey?: string | null;
  fingerprint?: string | null;
  comment?: string | null;
  createdAt?: string | null;
}

export interface RemoteDeploymentEnvironment {
  uuid: string;
  name?: string | null;
  environmentType?: { uuid?: string; name?: string; rank?: number };
  lock?: { name?: string; type?: string };
  rank?: number;
}

export interface RemotePipelineArtifact {
  name: string;
  path?: string | null;
  size?: number;
  url?: string | null;
  createdAt?: string | null;
}

export interface RemotePipelineDeployment {
  uuid: string;
  state?: string;
  stateLabel?: string;
  phase?: string;
  environment?: { uuid?: string; name?: string };
  release?: unknown;
  step?: unknown;
  createdAt?: string | null;
  updatedAt?: string | null;
  url?: string | null;
}

export interface RemotePullRequestSettings {
  mergeConfig?: unknown;
  mergeStrategies?: { id: string; label?: string; enabled?: boolean; default?: boolean }[];
  defaultMergeStrategy?: string | null;
  requiredApprovers?: number;
  requiredAllApprovers?: boolean;
  requiredAllTasksComplete?: boolean;
  requiredSuccessfulBuilds?: number;
  raw?: unknown;
}

export interface ProviderCallMap {
  batchProviderActions: { args: { calls: { id: string; action: string; args?: Record<string, unknown> }[] }; result: { results: { id: string; action: string; ok: boolean; result?: unknown; error?: string }[]; succeeded: number; failed: number; total: number } };
  saveConfig: { args: { id?: string; kind: ProviderKind; label: string; baseUrl?: string; username?: string; email?: string; authorName?: string; authorEmail?: string; token?: string; isDefault?: boolean; extra?: Record<string, string> }; result: ProviderConfig };
  setDefault: { args: { id: string }; result: ProviderConfig };
  removeConfig: { args: { id: string }; result: void };
  testConnection: { args: { id: string }; result: { ok: boolean; user?: string; message: string } };
  listConfigured: { args: void; result: ProviderConfig[] };
  listRepositories: { args: { id: string }; result: ProviderRepository[] };
  listPullRequests: { args: { id: string; repoFullName?: string; state?: string; search?: string; page?: number; perPage?: number; sort?: PullRequestSort; direction?: 'asc' | 'desc'; role?: string; inboxRole?: string; filters?: PullRequestFilters } & Partial<PullRequestFilters>; result: PullRequest[] };
  listPullRequestsPage: { args: { id: string; repoFullName?: string; state?: string; search?: string; page?: number; perPage?: number; sort?: PullRequestSort; direction?: 'asc' | 'desc'; role?: string; inboxRole?: string; filters?: PullRequestFilters } & Partial<PullRequestFilters>; result: PullRequestPage };
  getPullRequest: { args: { id: string; repoFullName: string; number: number }; result: PullRequestDetails };
  createPullRequest: { args: { id: string; input: CreatePullRequestInput }; result: PullRequest };
  getPullRequestOptions: { args: { id: string; repoFullName: string }; result: PullRequestOptions };
  getPullRequestSettings: { args: { id: string; repoFullName: string }; result: RemotePullRequestSettings };
  savePullRequestSettings: { args: { id: string; repoFullName: string; settings?: Record<string, unknown>; requiredApprovals?: number; requiredApprovers?: number; requiredAllApprovers?: boolean; requiredAllTasksComplete?: boolean; requiredSuccessfulBuilds?: number; mergeStrategies?: { id: string; enabled?: boolean; default?: boolean }[]; defaultMergeStrategy?: string; mergeConfig?: Record<string, unknown> }; result: RemotePullRequestSettings };
  createLabel: { args: { id: string; repoFullName: string; name: string; color?: string; description?: string }; result: PullRequestLabelOption };
  saveMilestone: { args: { id: string; repoFullName: string; number?: number; title: string; description?: string; dueOn?: string; state?: string }; result: PullRequestMilestoneOption };
  searchPullRequestIssues: { args: { id: string; repoFullName?: string; query: string }; result: PullRequestIssueOption[] };
  uploadCommentAttachment: { args: { id: string; repoFullName: string; issueKey?: string; filePath?: string; dataBase64?: string; name?: string; contentType?: string; url?: string }; result: { markdown: string; url?: string; name?: string } };
  searchPullRequestOptions: { args: { id: string; repoFullName: string; kind: 'users' | 'teams' | 'labels' | 'milestones' | 'projects' | 'issues' | string; query?: string; page?: number; perPage?: number }; result: { items: Record<string, unknown>[]; page: number; perPage: number; hasMore: boolean; total?: number } };
  commentPullRequest: { args: { id: string; repoFullName: string; number: number; body: string; inReplyToId?: string | number }; result: PullRequestComment };
  reviewPullRequest: { args: { id: string; repoFullName: string; number: number; event: 'approve' | 'request-changes' | 'comment'; body?: string }; result: PullRequestReview };
  mergePullRequest: { args: { id: string; repoFullName: string; number: number; method?: 'merge' | 'squash' | 'rebase' | 'fast-forward'; deleteBranch?: boolean; commitTitle?: string; commitMessage?: string; sha?: string }; result: { merged: boolean; message: string } };
  updatePullRequest: { args: { id: string; repoFullName: string; number: number; title?: string; description?: string; baseBranch?: string; maintainerCanModify?: boolean; closeSourceBranch?: boolean; reviewers?: string[]; assignees?: string[] }; result: PullRequest };
  setPullRequestState: { args: { id: string; repoFullName: string; number: number; state: 'open' | 'closed' | 'draft' | 'ready' | 'declined' | string }; result: PullRequest };
  deletePullRequest: { args: { id: string; repoFullName: string; number: number }; result: { deleted: boolean; message: string } };
  getPullRequestCommit: { args: { id: string; repoFullName: string; sha: string }; result: { commit: RemoteCommitListItem; files: RemoteCommitFile[]; stats?: { additions: number; deletions: number; total: number }; htmlUrl?: string } };
  listPullRequestTasks: { args: { id: string; repoFullName: string; number: number }; result: { items: PullRequestTask[]; page: number; perPage: number; hasMore: boolean } };
  createPullRequestTask: { args: { id: string; repoFullName: string; number: number; content: string; commentId?: string | number; assignee?: string }; result: PullRequestTask };
  updatePullRequestTask: { args: { id: string; repoFullName: string; number: number; taskId: string | number; content?: string; resolved?: boolean; state?: string; assignee?: string }; result: PullRequestTask };
  deletePullRequestTask: { args: { id: string; repoFullName: string; number: number; taskId: string | number }; result: void };
  listWorkspaceProjects: { args: { id: string; workspace?: string }; result: { items: RemoteWorkspaceProject[]; page: number; perPage: number; hasMore: boolean } };
  listDefaultReviewers: { args: { id: string; repoFullName: string; effective?: boolean }; result: { items: RemoteDefaultReviewer[]; page: number; perPage: number; hasMore: boolean } };
  addDefaultReviewer: { args: { id: string; repoFullName: string; username?: string; uuid?: string }; result: RemoteDefaultReviewer };
  removeDefaultReviewer: { args: { id: string; repoFullName: string; username?: string; uuid?: string }; result: void };
  listBranchRestrictions: { args: { id: string; repoFullName: string }; result: { items: RemoteBranchRestriction[]; page: number; perPage: number; hasMore: boolean } };
  saveBranchRestriction: { args: { id: string; repoFullName: string; restrictionId?: string | number; pattern: string; kind: string; value?: unknown; users?: (string | { uuid: string })[]; groups?: (string | { slug: string })[] }; result: RemoteBranchRestriction };
  deleteBranchRestriction: { args: { id: string; repoFullName: string; restrictionId: string | number }; result: void };
  listWorkspaceMembers: { args: { id: string; workspace?: string }; result: { items: RemoteWorkspaceMember[]; page: number; perPage: number; hasMore: boolean } };
  listWorkspaceGroups: { args: { id: string; workspace?: string }; result: { items: RemoteWorkspaceGroup[]; page: number; perPage: number; hasMore: boolean } };
  listWorkspacePermissions: { args: { id: string; workspace?: string; repoFullName?: string; mode?: string; repositoryPermissions?: boolean }; result: { items: RemoteWorkspacePermission[]; page: number; perPage: number; hasMore: boolean } };
  listRepositoryDownloads: { args: { id: string; repoFullName: string; page?: number; perPage?: number }; result: { items: RemoteDownload[]; hasMore: boolean; page: number; perPage: number } };
  uploadRepositoryDownload: { args: { id: string; repoFullName: string; name?: string; filePath?: string; dataBase64?: string }; result: RemoteDownload };
  deleteRepositoryDownload: { args: { id: string; repoFullName: string; filename?: string; name?: string }; result: void };
  listAppPasswords: { args: { id: string; username?: string }; result: { items: RemoteAppPassword[]; page: number; perPage: number; hasMore: boolean } };
  deleteAppPassword: { args: { id: string; username?: string; passwordId?: string; appPasswordId?: string }; result: void };
  listPipelines: { args: { id: string; repoFullName: string; page?: number; perPage?: number; status?: string; branch?: string; buildNumber?: number }; result: { items: RemotePipeline[]; hasMore: boolean; page: number; perPage: number } };
  getPipeline: { args: { id: string; repoFullName: string; pipelineUuid?: string; uuid?: string }; result: RemotePipeline };
  triggerPipeline: { args: { id: string; repoFullName: string; branch?: string; refType?: string; refName?: string; commit?: string; selectorPattern?: string; variables?: { key: string; value: string; secured?: boolean }[] | Record<string, string> }; result: RemotePipeline };
  stopPipeline: { args: { id: string; repoFullName: string; pipelineUuid?: string; uuid?: string }; result: { stopped: boolean; message: string } };
  listPipelineSteps: { args: { id: string; repoFullName: string; pipelineUuid?: string; uuid?: string }; result: { items: RemotePipelineStep[]; page: number; perPage: number; hasMore: boolean } };
  getPipelineStepLog: { args: { id: string; repoFullName: string; pipelineUuid?: string; uuid?: string; stepUuid: string }; result: { log: string; pipelineUuid: string; stepUuid: string } };
  getPipelineTestReport: { args: { id: string; repoFullName: string; pipelineUuid?: string; uuid?: string; stepUuid: string }; result: { pipelineUuid: string; stepUuid: string; report: Record<string, unknown>; testCases: Record<string, unknown>[] } };
  listPipelineSchedules: { args: { id: string; repoFullName: string }; result: { items: RemotePipelineSchedule[]; page: number; perPage: number; hasMore: boolean } };
  createPipelineSchedule: { args: { id: string; repoFullName: string; cronPattern?: string; cron?: string; enabled?: boolean; branch?: string; refName?: string; refType?: string; selectorPattern?: string }; result: RemotePipelineSchedule };
  deletePipelineSchedule: { args: { id: string; repoFullName: string; scheduleUuid: string }; result: void };
  listPipelineCaches: { args: { id: string; repoFullName: string }; result: { items: RemotePipelineCache[]; page: number; perPage: number; hasMore: boolean } };
  deletePipelineCache: { args: { id: string; repoFullName: string; cacheUuid: string }; result: void };
  listPipelineVariables: { args: { id: string; repoFullName: string }; result: { items: RemotePipelineVariable[]; page: number; perPage: number; hasMore: boolean } };
  savePipelineVariable: { args: { id: string; repoFullName: string; variableUuid?: string; key?: string; name?: string; value: string; secured?: boolean }; result: RemotePipelineVariable };
  deletePipelineVariable: { args: { id: string; repoFullName: string; variableUuid: string }; result: void };
  getPipelineSshKey: { args: { id: string; repoFullName: string }; result: RemotePipelineSshKey };
  updatePipelineSshKey: { args: { id: string; repoFullName: string; publicKey?: string; privateKey?: string }; result: RemotePipelineSshKey };
  listDeploymentEnvironments: { args: { id: string; repoFullName: string }; result: { items: RemoteDeploymentEnvironment[]; page: number; perPage: number; hasMore: boolean } };
  listDeploymentHistory: { args: { id: string; repoFullName: string; environmentUuid?: string; page?: number; perPage?: number }; result: { items: RemotePipelineDeployment[]; hasMore: boolean; page: number; perPage: number } };
  rerunPipeline: { args: { id: string; repoFullName: string; pipelineUuid?: string; uuid?: string }; result: RemotePipeline };
  listPipelineArtifacts: { args: { id: string; repoFullName: string; pipelineUuid?: string; uuid?: string; stepUuid?: string }; result: { items: RemotePipelineArtifact[]; page: number; perPage: number; hasMore: boolean } };
  listUserSshKeys: { args: { id: string; username?: string }; result: { items: RemoteUserKey[]; page: number; perPage: number; hasMore: boolean } };
  addUserSshKey: { args: { id: string; username?: string; label?: string; title?: string; key: string }; result: RemoteUserKey };
  deleteUserSshKey: { args: { id: string; username?: string; keyUuid?: string; keyId?: string }; result: void };
  listUserGpgKeys: { args: { id: string; username?: string }; result: { items: RemoteUserKey[]; page: number; perPage: number; hasMore: boolean } };
  addUserGpgKey: { args: { id: string; username?: string; key: string }; result: RemoteUserKey };
  deleteUserGpgKey: { args: { id: string; username?: string; keyUuid?: string; keyId?: string }; result: void };
  createAppPassword: { args: { id: string; username?: string; name?: string; label?: string; scopes?: string[] | string }; result: RemoteAppPassword };
  updatePullRequestBranch: { args: { id: string; repoFullName: string; number: number; method?: 'merge' | 'rebase'; expectedHeadSha?: string }; result: { updated: boolean; message: string } };
  setPullRequestAutoMerge: { args: { id: string; repoFullName: string; number: number; enabled: boolean; method?: 'merge' | 'squash' | 'rebase' | 'fast-forward' }; result: { enabled: boolean; message: string } };
  setPullRequestMergeQueue: { args: { id: string; repoFullName: string; number: number; enabled: boolean }; result: { inQueue: boolean; message: string } };
  createReviewComment: { args: { id: string; repoFullName: string; number: number; body: string; path: string; line?: number; side?: 'LEFT' | 'RIGHT'; startLine?: number; startSide?: 'LEFT' | 'RIGHT'; commitId?: string; inReplyToId?: string | number; reviewId?: string | number; fileLevel?: boolean; position?: number }; result: PullRequestReviewComment };
  updateReviewComment: { args: { id: string; repoFullName: string; number?: number; commentId: string | number; body: string; kind?: 'issue-comment' | 'review-comment' | string }; result: PullRequestReviewComment | PullRequestComment };
  deleteReviewComment: { args: { id: string; repoFullName: string; number?: number; commentId: string | number; kind?: 'issue-comment' | 'review-comment' | string }; result: void };
  resolveReviewThread: { args: { id: string; repoFullName: string; number: number; threadId: string; resolved: boolean }; result: { resolved: boolean } };
  applySuggestion: { args: { id: string; repoFullName: string; number: number; commentId: string | number; commitMessage?: string }; result: { applied: boolean; message: string; commitSha?: string } };
  createPendingReview: { args: { id: string; repoFullName: string; number: number; body?: string; commitId?: string }; result: PullRequestReview };
  submitReview: { args: { id: string; repoFullName: string; number: number; reviewId: string | number; event: 'approve' | 'request-changes' | 'comment'; body?: string }; result: PullRequestReview };
  deleteReview: { args: { id: string; repoFullName: string; number: number; reviewId: string | number }; result: void };
  dismissReview: { args: { id: string; repoFullName: string; number: number; reviewId: string | number; nodeId?: string; message: string }; result: PullRequestReview };
  requestPullRequestReviewers: { args: { id: string; repoFullName: string; number: number; reviewers?: string[]; teamReviewers?: string[] }; result: void };
  removePullRequestReviewers: { args: { id: string; repoFullName: string; number: number; reviewers?: string[]; teamReviewers?: string[] }; result: void };
  addPullRequestAssignees: { args: { id: string; repoFullName: string; number: number; assignees: string[] }; result: void };
  removePullRequestAssignees: { args: { id: string; repoFullName: string; number: number; assignees: string[] }; result: void };
  addPullRequestLabels: { args: { id: string; repoFullName: string; number: number; labels: string[] }; result: void };
  removePullRequestLabels: { args: { id: string; repoFullName: string; number: number; labels: string[] }; result: void };
  setPullRequestMilestone: { args: { id: string; repoFullName: string; number: number; milestone?: number | null }; result: void };
  addPullRequestProjects: { args: { id: string; repoFullName: string; number: number; projects: PullRequestProjectSelection[] }; result: void };
  removePullRequestProjects: { args: { id: string; repoFullName: string; number: number; projects: PullRequestProjectSelection[] }; result: void };
  addReaction: { args: { id: string; repoFullName: string; project?: string; number?: number; content: string; commentId?: string | number; kind?: 'issue-comment' | 'review-comment' | 'review' | 'pr'; subjectId?: string }; result: PullRequestReactionResult };
  listIssues: { args: { id: string; project?: string; search?: string; tab?: string; state?: string; sort?: string; direction?: 'asc' | 'desc'; page?: number; perPage?: number; filters?: IssueListFilters }; result: Issue[] };
  listIssuesPage: { args: { id: string; project?: string; search?: string; tab?: string; state?: string; sort?: string; direction?: 'asc' | 'desc'; page?: number; perPage?: number; filters?: IssueListFilters }; result: { items: Issue[]; page: number; perPage: number; hasMore: boolean; total?: number } };
  getIssue: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; number?: number; issueNumber?: number; page?: number; perPage?: number }; result: Issue };
  getIssueOptions: { args: { id: string; repoFullName: string }; result: PullRequestOptions };
  listIssueComments: { args: { id: string; project?: string; repoFullName?: string; issueNumber?: number; issueKey?: string; page?: number; perPage?: number }; result: { items: PullRequestComment[]; page: number; perPage: number; hasMore: boolean } };
  commentIssue: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; body: string }; result: PullRequestComment };
  updateIssueComment: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; commentId: string | number; body: string }; result: PullRequestComment };
  deleteIssueComment: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; commentId: string | number }; result: void };
  updateIssue: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; title?: string; description?: string; assignees?: string[]; labels?: string[]; milestone?: number | null; issueTypeId?: string | null; state?: 'open' | 'closed'; stateReason?: string; projects?: PullRequestProjectSelection[] }; result: Issue };
  setIssueState: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; state: 'open' | 'closed'; stateReason?: 'completed' | 'not_planned' | 'reopened' | string; comment?: string }; result: Issue };
  setIssueLock: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; locked: boolean; reason?: string }; result: { locked: boolean } };
  setIssuePinned: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; pinned: boolean }; result: { pinned: boolean } };
  transferIssue: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; targetRepoFullName: string; newRepoId?: number }; result: Issue };
  addSubIssue: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; subIssueNumber: number; subIssueRepoFullName?: string; replaceParent?: boolean }; result: { added: boolean; subIssue?: IssueRef } };
  removeSubIssue: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; subIssueId: number | string; subIssueNumber?: number; subIssueRepoFullName?: string }; result: void };
  addIssueDependency: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; blockedIssueNumber: number; blockedIssueRepoFullName?: string }; result: IssueRef };
  removeIssueDependency: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; blockedIssueId: number | string; blockedIssueNumber?: number; blockedIssueRepoFullName?: string }; result: void };
  addIssueProjects: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; projects: PullRequestProjectSelection[] }; result: void };
  removeIssueProjects: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; projects: PullRequestProjectSelection[] }; result: void };
  linkIssueToPullRequest: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; prNumber: number }; result: { linked: boolean; message: string } };
  setIssueSubscription: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; subscribed: boolean; ignored?: boolean }; result: { subscribed: boolean; ignored?: boolean; threadId?: string } };
  setIssueReadState: { args: { id: string; project?: string; repoFullName?: string; issueKey?: string; issueNumber?: number; threadId?: string; read: boolean }; result: { read: boolean } };
  listNotifications: { args: { id: string; all?: boolean; participating?: boolean; since?: string; before?: string; page?: number; perPage?: number }; result: { items: IssueNotification[]; hasMore?: boolean } };
  getNotificationThread: { args: { id: string; threadId: string | number }; result: IssueNotification };
  setNotificationThreadReadState: { args: { id: string; threadId: string | number; read: boolean }; result: { read: boolean } };
  markNotificationThreadDone: { args: { id: string; threadId: string | number }; result: { ok: boolean } };
  getNotificationThreadSubscription: { args: { id: string; threadId: string | number }; result: { subscribed: boolean; ignored: boolean; reason?: string; createdAt?: string } };
  setNotificationThreadSubscription: { args: { id: string; threadId: string | number; ignored: boolean }; result: { subscribed: boolean; ignored: boolean } };
  markNotificationsRead: { args: { id: string; lastReadAt?: string }; result: { ok: boolean } };
  getRateLimitStatus: { args: { id: string }; result: { label?: string; available?: boolean; status?: number; remaining?: number; limit?: number; reset?: number; resetAt?: string; retryAfterSeconds?: number; throttled?: boolean; updatedAt?: string; lastError?: string } };
  getRemoteRepository: { args: { id: string; repoFullName: string }; result: RemoteRepositoryInfo };
  listRemoteFiles: { args: { id: string; repoFullName: string; path?: string; ref?: string }; result: RemoteDirectoryListing };
  getRemoteReadme: { args: { id: string; repoFullName: string; ref?: string }; result: RemoteReadme | null };
  listRemoteBranches: { args: { id: string; repoFullName: string; page?: number; perPage?: number }; result: { items: RemoteBranch[]; hasMore: boolean; page: number; perPage: number } };
  listRemoteTags: { args: { id: string; repoFullName: string; page?: number; perPage?: number }; result: { items: RemoteTag[]; hasMore: boolean; page: number; perPage: number } };
  listRemoteCommits: { args: { id: string; repoFullName: string; ref?: string; path?: string; page?: number; perPage?: number }; result: { items: RemoteCommitListItem[]; hasMore: boolean; page: number; perPage: number } };
  getRemoteCommit: { args: { id: string; repoFullName: string; sha: string }; result: { commit: RemoteCommitListItem; files: RemoteCommitFile[]; stats?: { additions: number; deletions: number; total: number }; htmlUrl?: string } };
  compareRemoteRefs: { args: { id: string; repoFullName: string; base: string; head: string }; result: RemoteCompareResult };
  listReleases: { args: { id: string; repoFullName: string; page?: number; perPage?: number }; result: { items: RemoteRelease[]; hasMore: boolean; page: number; perPage: number } };
  saveRelease: { args: { id: string; repoFullName: string; releaseId?: string | number; tagName: string; targetCommitish?: string; name?: string; body?: string; draft?: boolean; prerelease?: boolean; makeLatest?: string }; result: RemoteRelease };
  deleteRelease: { args: { id: string; repoFullName: string; releaseId: string | number }; result: void };
  uploadReleaseAsset: { args: { id: string; repoFullName: string; releaseId: string | number; uploadUrl?: string; filePath?: string; name?: string; contentType?: string; dataBase64?: string }; result: RemoteReleaseAsset };
  deleteReleaseAsset: { args: { id: string; repoFullName: string; assetId: string | number }; result: void };
  createRepository: { args: { id: string; name: string; description?: string; private?: boolean; autoInit?: boolean; defaultBranch?: string; gitignoreTemplate?: string; licenseTemplate?: string; organization?: string; homepage?: string; topics?: string[]; language?: string; projectKey?: string }; result: RemoteRepositoryInfo };
  forkRepository: { args: { id: string; repoFullName: string; organization?: string; projectKey?: string; name?: string; defaultBranchOnly?: boolean }; result: RemoteRepositoryInfo };
  updateRemoteRepository: { args: { id: string; repoFullName: string; name?: string; description?: string; homepage?: string; private?: boolean; visibility?: 'public' | 'private'; defaultBranch?: string; archived?: boolean; topics?: string[]; hasIssues?: boolean; hasWiki?: boolean; hasProjects?: boolean; hasDiscussions?: boolean; allowSquashMerge?: boolean; allowMergeCommit?: boolean; allowRebaseMerge?: boolean; deleteBranchOnMerge?: boolean; language?: string; forkPolicy?: string; forkingMode?: string; forkable?: boolean; projectKey?: string }; result: RemoteRepositoryInfo };
  transferRepository: { args: { id: string; repoFullName: string; newOwner: string; newName?: string; teamIds?: number[] }; result: { transferred: boolean; message: string; repository?: RemoteRepositoryInfo } };
  deleteRepository: { args: { id: string; repoFullName: string }; result: void };
  getBranchProtection: { args: { id: string; repoFullName: string; branch: string }; result: RemoteBranchProtection };
  updateBranchProtection: { args: { id: string; repoFullName: string; branch: string; enabled?: boolean; requiredStatusChecks?: string[] | null; strictStatusChecks?: boolean; pullRequestReviews?: boolean; requiredApprovingReviewCount?: number; dismissStaleReviews?: boolean; requireCodeOwnerReviews?: boolean; enforceAdmins?: boolean; allowForcePushes?: boolean; allowDeletions?: boolean; requiredLinearHistory?: boolean; requiredConversationResolution?: boolean; lockBranch?: boolean }; result: RemoteBranchProtection };
  deleteBranchProtection: { args: { id: string; repoFullName: string; branch: string }; result: void };
  listRepositoryRulesets: { args: { id: string; repoFullName: string; includesParents?: boolean; page?: number; perPage?: number }; result: { items: RemoteRuleset[]; hasMore: boolean; page: number; perPage: number } };
  getRepositoryRuleset: { args: { id: string; repoFullName: string; rulesetId: string | number; includesParents?: boolean }; result: RemoteRuleset };
  saveRepositoryRuleset: { args: { id: string; repoFullName: string; rulesetId?: string | number; name: string; target?: 'branch' | 'tag' | string; enforcement: 'disabled' | 'active' | 'evaluate' | string; conditions?: unknown; rules?: unknown[]; bypassActors?: unknown[] }; result: RemoteRuleset };
  deleteRepositoryRuleset: { args: { id: string; repoFullName: string; rulesetId: string | number }; result: void };
  listCollaborators: { args: { id: string; repoFullName: string; affiliation?: string; page?: number; perPage?: number }; result: { items: RemoteCollaborator[]; hasMore: boolean; page: number; perPage: number } };
  addCollaborator: { args: { id: string; repoFullName: string; username: string; permission?: string }; result: { invited: boolean; message: string } };
  removeCollaborator: { args: { id: string; repoFullName: string; username: string }; result: void };
  listRepositoryTeams: { args: { id: string; repoFullName: string; page?: number; perPage?: number }; result: { items: RemoteRepositoryTeam[]; hasMore: boolean; page: number; perPage: number } };
  addRepositoryTeam: { args: { id: string; repoFullName: string; teamSlug: string; permission?: string }; result: RemoteRepositoryTeam };
  removeRepositoryTeam: { args: { id: string; repoFullName: string; teamSlug: string }; result: void };
  listDeployKeys: { args: { id: string; repoFullName: string; page?: number; perPage?: number }; result: { items: RemoteDeployKey[]; hasMore: boolean; page: number; perPage: number } };
  addDeployKey: { args: { id: string; repoFullName: string; title: string; key: string; readOnly?: boolean }; result: RemoteDeployKey };
  removeDeployKey: { args: { id: string; repoFullName: string; keyId: string | number }; result: void };
  listWebhooks: { args: { id: string; repoFullName: string; page?: number; perPage?: number }; result: { items: RemoteWebhook[]; hasMore: boolean; page: number; perPage: number } };
  saveWebhook: { args: { id: string; repoFullName: string; hookId?: string | number; config: { url: string; contentType?: string; secret?: string; insecureSsl?: string }; events?: string[]; active?: boolean; name?: string }; result: RemoteWebhook };
  deleteWebhook: { args: { id: string; repoFullName: string; hookId: string | number }; result: void };
  pingWebhook: { args: { id: string; repoFullName: string; hookId: string | number }; result: { ok: boolean; message?: string } };
  listGithubApps: { args: { id: string; repoFullName?: string }; result: RemoteGithubAppInstallation[] };
  listEnvironments: { args: { id: string; repoFullName: string; page?: number; perPage?: number }; result: { items: RemoteEnvironment[]; hasMore: boolean; page: number; perPage: number } };
  saveEnvironment: { args: { id: string; repoFullName: string; name: string; waitTimer?: number; reviewers?: unknown[]; deploymentBranchPolicy?: unknown; preventSelfReview?: boolean }; result: RemoteEnvironment };
  deleteEnvironment: { args: { id: string; repoFullName: string; name: string }; result: void };
  searchRepositories: { args: { id: string; query: string; page?: number; perPage?: number }; result: { items: RemoteSearchRepositoryItem[]; hasMore: boolean; total?: number; page: number; perPage: number } };
  searchCode: { args: { id: string; query: string; page?: number; perPage?: number }; result: { items: RemoteCodeSearchItem[]; hasMore: boolean; total?: number; page: number; perPage: number } };
  searchCommits: { args: { id: string; query: string; page?: number; perPage?: number }; result: { items: RemoteCommitSearchItem[]; hasMore: boolean; total?: number; page: number; perPage: number } };
  getPagesConfig: { args: { id: string; repoFullName: string }; result: RemotePagesConfig | null };
  configurePages: { args: { id: string; repoFullName: string; create?: boolean; buildType?: 'legacy' | 'workflow' | string; sourceBranch?: string; sourcePath?: string; cname?: string; httpsEnforced?: boolean; public?: boolean }; result: RemotePagesConfig };
  listPagesBuilds: { args: { id: string; repoFullName: string; page?: number; perPage?: number }; result: { items: RemotePagesBuild[]; hasMore: boolean; page: number; perPage: number } };
  requestPagesBuild: { args: { id: string; repoFullName: string }; result: { ok: boolean; message?: string; build?: RemotePagesBuild } };
  getRepositoryInsights: { args: { id: string; repoFullName: string }; result: RemoteInsights };
  listWorkflows: { args: { id: string; repoFullName: string; page?: number; perPage?: number }; result: { items: RemoteWorkflow[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  getWorkflow: { args: { id: string; repoFullName: string; workflowId: string | number }; result: RemoteWorkflow };
  getWorkflowFile: { args: { id: string; repoFullName: string; workflowId?: string | number; path?: string }; result: RemoteWorkflowFile };
  dispatchWorkflow: { args: { id: string; repoFullName: string; workflowId: string | number; ref: string; inputs?: Record<string, string> }; result: RemoteWorkflowDispatchResult };
  listWorkflowRuns: { args: { id: string; repoFullName: string; workflowId?: string | number; branch?: string; event?: string; status?: string; actor?: string; page?: number; perPage?: number }; result: { items: RemoteWorkflowRun[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  getWorkflowRun: { args: { id: string; repoFullName: string; runId: string | number }; result: RemoteWorkflowRun };
  listWorkflowRunJobs: { args: { id: string; repoFullName: string; runId: string | number; filter?: 'latest' | 'all'; page?: number; perPage?: number }; result: { items: RemoteWorkflowJob[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  getWorkflowJobLogs: { args: { id: string; repoFullName: string; jobId: string | number }; result: RemoteWorkflowLogs };
  rerunWorkflowRun: { args: { id: string; repoFullName: string; runId: string | number; enableDebugLogging?: boolean }; result: { ok: boolean; message: string } };
  rerunWorkflowJob: { args: { id: string; repoFullName: string; jobId: string | number; enableDebugLogging?: boolean }; result: { ok: boolean; message: string } };
  rerunFailedWorkflowJobs: { args: { id: string; repoFullName: string; runId: string | number; enableDebugLogging?: boolean }; result: { ok: boolean; message: string } };
  cancelWorkflowRun: { args: { id: string; repoFullName: string; runId: string | number }; result: { ok: boolean; message: string } };
  listWorkflowArtifacts: { args: { id: string; repoFullName: string; runId?: string | number; page?: number; perPage?: number }; result: { items: RemoteArtifact[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  deleteWorkflowArtifact: { args: { id: string; repoFullName: string; artifactId: string | number }; result: { ok: boolean; message: string } };
  listActionsCaches: { args: { id: string; repoFullName: string; key?: string; ref?: string; page?: number; perPage?: number }; result: { items: RemoteCache[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  deleteActionsCache: { args: { id: string; repoFullName: string; cacheId: string | number }; result: { ok: boolean; message: string } };
  deleteActionsCachesByKey: { args: { id: string; repoFullName: string; key: string; ref?: string }; result: { deleted: number; message: string } };
  listTestReports: { args: { id: string; repoFullName: string; runId?: string | number; ref?: string; page?: number; perPage?: number }; result: { items: RemoteTestReport[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  listCheckRunAnnotations: { args: { id: string; repoFullName: string; checkRunId: string | number }; result: RemoteCheckAnnotation[] };
  listDeployments: { args: { id: string; repoFullName: string; environment?: string; ref?: string; sha?: string; task?: string; page?: number; perPage?: number }; result: { items: RemoteDeployment[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  listDeploymentStatuses: { args: { id: string; repoFullName: string; deploymentId: string | number; page?: number; perPage?: number }; result: { items: RemoteDeploymentStatus[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  createDeployment: { args: { id: string; repoFullName: string; ref: string; task?: string; environment?: string; description?: string; autoMerge?: boolean; requiredContexts?: string[]; payload?: unknown }; result: RemoteDeployment };
  createDeploymentStatus: { args: { id: string; repoFullName: string; deploymentId: string | number; state: string; description?: string; environment?: string; environmentUrl?: string; logUrl?: string; targetUrl?: string; autoInactive?: boolean }; result: RemoteDeploymentStatus };
  listPendingDeployments: { args: { id: string; repoFullName: string; runId: string | number }; result: RemotePendingDeployment[] };
  reviewPendingDeployments: { args: { id: string; repoFullName: string; runId: string | number; environmentIds: number[]; state: 'approved' | 'rejected'; comment?: string }; result: RemotePendingDeployment[] };
  listActionsSecrets: { args: { id: string; repoFullName: string; environmentName?: string; page?: number; perPage?: number }; result: { items: RemoteSecret[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  saveActionSecret: { args: { id: string; repoFullName: string; name: string; value: string; environmentName?: string }; result: { ok: boolean; name: string } };
  deleteActionSecret: { args: { id: string; repoFullName: string; name: string; environmentName?: string }; result: { ok: boolean; message: string } };
  listActionsVariables: { args: { id: string; repoFullName: string; environmentName?: string; page?: number; perPage?: number }; result: { items: RemoteVariable[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  saveActionVariable: { args: { id: string; repoFullName: string; name: string; value: string; environmentName?: string }; result: RemoteVariable };
  deleteActionsVariable: { args: { id: string; repoFullName: string; name: string; environmentName?: string }; result: { ok: boolean; message: string } };
  listSelfHostedRunners: { args: { id: string; repoFullName: string; page?: number; perPage?: number }; result: { items: RemoteRunner[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  getSelfHostedRunner: { args: { id: string; repoFullName: string; runnerId: string | number }; result: RemoteRunner };
  deleteSelfHostedRunner: { args: { id: string; repoFullName: string; runnerId: string | number }; result: { ok: boolean; message: string } };
  createRunnerRegistrationToken: { args: { id: string; repoFullName: string }; result: RemoteRunnerToken };
  createRunnerRemoveToken: { args: { id: string; repoFullName: string }; result: RemoteRunnerToken };
  listPackages: { args: { id: string; repoFullName: string; packageType?: string; ownerType?: 'org' | 'user'; page?: number; perPage?: number }; result: { items: RemotePackage[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  listPackageVersions: { args: { id: string; repoFullName: string; packageName: string; packageType?: string; ownerType?: 'org' | 'user'; page?: number; perPage?: number }; result: { items: RemotePackageVersion[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  deletePackageVersion: { args: { id: string; repoFullName: string; packageName: string; packageType?: string; ownerType?: 'org' | 'user'; versionId: string | number }; result: { ok: boolean; message: string } };
  restorePackageVersion: { args: { id: string; repoFullName: string; packageName: string; packageType?: string; ownerType?: 'org' | 'user'; versionId: string | number }; result: { ok: boolean; message: string } };
  deletePackage: { args: { id: string; repoFullName: string; packageName: string; packageType?: string; ownerType?: 'org' | 'user' }; result: { ok: boolean; message: string } };
  publishPackage: { args: { id: string; repoFullName: string; packageType?: string; name: string; version: string; registryUrl?: string; filePath?: string; dataBase64?: string; contentType?: string }; result: RemotePublishPackageResult };
  listDependabotAlerts: { args: { id: string; repoFullName: string; state?: string; severity?: string; ecosystem?: string; package?: string; manifest?: string; scope?: string; sort?: string; direction?: 'asc' | 'desc'; page?: number; perPage?: number }; result: { items: RemoteDependabotAlert[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  getDependabotAlert: { args: { id: string; repoFullName: string; alertNumber: number | string }; result: RemoteDependabotAlert };
  updateDependabotAlert: { args: { id: string; repoFullName: string; alertNumber: number | string; state: 'dismissed' | 'open'; dismissedReason?: string; dismissedComment?: string; assignees?: string[] }; result: RemoteDependabotAlert };
  getDependabotConfig: { args: { id: string; repoFullName: string }; result: RemoteDependabotConfig };
  setDependabotAlerts: { args: { id: string; repoFullName: string; enabled: boolean }; result: RemoteDependabotConfig };
  setDependabotSecurityUpdates: { args: { id: string; repoFullName: string; enabled: boolean }; result: RemoteDependabotConfig };
  listDependabotSecrets: { args: { id: string; repoFullName: string; page?: number; perPage?: number }; result: { items: RemoteSecret[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  saveDependabotSecret: { args: { id: string; repoFullName: string; name: string; value: string }; result: { ok: boolean; name: string } };
  deleteDependabotSecret: { args: { id: string; repoFullName: string; name: string }; result: { ok: boolean; message: string } };
  listDependabotPulls: { args: { id: string; repoFullName: string; state?: string; page?: number; perPage?: number }; result: PullRequest[] };
  dependabotPrCommand: { args: { id: string; repoFullName: string; number: number; command: 'rebase' | 'recreate' | 'merge' | 'squash' | 'cancel-merge' | 'close' | 'reopen' | string }; result: { ok: boolean; message: string } };
  listCodeScanningAlerts: { args: { id: string; repoFullName: string; state?: string; severity?: string; toolName?: string; ref?: string; page?: number; perPage?: number }; result: { items: RemoteCodeScanningAlert[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  getCodeScanningAlert: { args: { id: string; repoFullName: string; alertNumber: number | string }; result: RemoteCodeScanningAlert };
  updateCodeScanningAlert: { args: { id: string; repoFullName: string; alertNumber: number | string; state: 'open' | 'dismissed'; dismissedReason?: string; dismissedComment?: string }; result: RemoteCodeScanningAlert };
  listSecretScanningAlerts: { args: { id: string; repoFullName: string; state?: string; secretType?: string; resolution?: string; page?: number; perPage?: number }; result: { items: RemoteSecretScanningAlert[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  getSecretScanningAlert: { args: { id: string; repoFullName: string; alertNumber: number | string }; result: RemoteSecretScanningAlert };
  updateSecretScanningAlert: { args: { id: string; repoFullName: string; alertNumber: number | string; state: 'open' | 'resolved'; resolution?: string; resolutionComment?: string }; result: RemoteSecretScanningAlert };
  listRepositorySecurityAdvisories: { args: { id: string; repoFullName: string; state?: string; severity?: string; ecosystem?: string; affects?: string; cveId?: string; isWithdrawn?: boolean; page?: number; perPage?: number }; result: { items: RemoteSecurityAdvisory[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  getGlobalSecurityAdvisory: { args: { id: string; ghsaId: string }; result: RemoteSecurityAdvisory };
  listGlobalSecurityAdvisories: { args: { id: string; affects?: string; cveId?: string; ecosystem?: string; isWithdrawn?: boolean; severity?: string; page?: number; perPage?: number }; result: { items: RemoteSecurityAdvisory[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  createRepositorySecurityAdvisory: { args: { id: string; repoFullName: string; summary: string; description: string; severity: string; cveId?: string; cweIds?: string[]; identifiers?: { type: string; value: string }[]; references?: { url: string }[]; vulnerabilities: { package: { ecosystem: string; name: string }; vulnerableVersionRange: string; patchedVersions?: string; vulnerableFunctions?: string }[]; credits?: { login: string; type?: string }[]; cvssVector?: string }; result: RemoteSecurityAdvisory };
  updateRepositorySecurityAdvisory: { args: { id: string; repoFullName: string; ghsaId: string; summary?: string; description?: string; severity?: string; state?: string; cveId?: string; cweIds?: string[]; identifiers?: { type: string; value: string }[]; references?: { url: string }[]; vulnerabilities?: { package: { ecosystem: string; name: string }; vulnerableVersionRange: string; patchedVersions?: string; vulnerableFunctions?: string }[]; credits?: { login: string; type?: string }[]; cvssVector?: string }; result: RemoteSecurityAdvisory };
  requestRepositorySecurityAdvisoryCve: { args: { id: string; repoFullName: string; ghsaId: string }; result: { ok: boolean; message: string; cveId?: string } };
  getSecurityPolicy: { args: { id: string; repoFullName: string }; result: RemoteSecurityPolicy };
  saveSecurityPolicy: { args: { id: string; repoFullName: string; content: string; path?: string; message?: string }; result: RemoteSecurityPolicy };
  getVulnerabilityReporting: { args: { id: string; repoFullName: string }; result: RemoteVulnerabilityReporting };
  setVulnerabilityReporting: { args: { id: string; repoFullName: string; enabled: boolean }; result: RemoteVulnerabilityReporting };
  listOrganizations: { args: { id: string; page?: number; perPage?: number }; result: { items: RemoteOrganization[]; hasMore: boolean; page: number; perPage: number } };
  getOrganization: { args: { id: string; org: string }; result: RemoteOrganization };
  listOrgMembers: { args: { id: string; org: string; role?: string; filter?: string; page?: number; perPage?: number }; result: { items: RemoteOrgMember[]; hasMore: boolean; page: number; perPage: number } };
  listOrgOutsideCollaborators: { args: { id: string; org: string; filter?: string; page?: number; perPage?: number }; result: { items: RemoteOrgMember[]; hasMore: boolean; page: number; perPage: number } };
  inviteOrgMember: { args: { id: string; org: string; email: string; role?: 'admin' | 'direct_member' | string; teamIds?: number[] }; result: RemoteOrgInvitation };
  removeOrgMember: { args: { id: string; org: string; username: string }; result: { ok: boolean; message: string } };
  setOrgMemberRole: { args: { id: string; org: string; username: string; role: 'admin' | 'member' | string }; result: { ok: boolean; role: string; message: string } };
  listOrganizationTeams: { args: { id: string; org: string; page?: number; perPage?: number }; result: { items: RemoteOrgTeam[]; hasMore: boolean; page: number; perPage: number } };
  getOrganizationTeam: { args: { id: string; org: string; teamSlug: string }; result: RemoteOrgTeam };
  createOrganizationTeam: { args: { id: string; org: string; name: string; description?: string; maintainers?: string[]; repoNames?: string[]; privacy?: string; notificationSetting?: string; parentTeamId?: number }; result: RemoteOrgTeam };
  updateOrganizationTeam: { args: { id: string; org: string; teamSlug: string; name?: string; description?: string; privacy?: string; notificationSetting?: string; parentTeamId?: number }; result: RemoteOrgTeam };
  deleteOrganizationTeam: { args: { id: string; org: string; teamSlug: string }; result: { ok: boolean; message: string } };
  listTeamMembers: { args: { id: string; org: string; teamSlug: string; role?: string; page?: number; perPage?: number }; result: { items: RemoteOrgMember[]; hasMore: boolean; page: number; perPage: number } };
  addTeamMember: { args: { id: string; org: string; teamSlug: string; username: string; role?: 'member' | 'maintainer' | string }; result: { ok: boolean; role: string; message: string } };
  removeTeamMember: { args: { id: string; org: string; teamSlug: string; username: string }; result: { ok: boolean; message: string } };
  listTeamRepos: { args: { id: string; org: string; teamSlug: string; page?: number; perPage?: number }; result: { items: RemoteTeamRepo[]; hasMore: boolean; page: number; perPage: number } };
  addTeamRepo: { args: { id: string; org: string; teamSlug: string; owner: string; repo: string; permission?: string }; result: { ok: boolean; message: string } };
  removeTeamRepo: { args: { id: string; org: string; teamSlug: string; owner: string; repo: string }; result: { ok: boolean; message: string } };
  listCustomRepositoryRoles: { args: { id: string; org: string; page?: number; perPage?: number }; result: { items: RemoteCustomRole[]; hasMore: boolean; page: number; perPage: number } };
  createCustomRepositoryRole: { args: { id: string; org: string; name: string; description?: string; baseRole: string; permissions?: string[] }; result: RemoteCustomRole };
  updateCustomRepositoryRole: { args: { id: string; org: string; roleId: string | number; name?: string; description?: string; baseRole?: string; permissions?: string[] }; result: RemoteCustomRole };
  deleteCustomRepositoryRole: { args: { id: string; org: string; roleId: string | number }; result: { ok: boolean; message: string } };
  listOrgAuditLog: { args: { id: string; org: string; phrase?: string; include?: string; actor?: string; action?: string; created?: string; page?: number; perPage?: number }; result: { items: RemoteAuditLogEntry[]; hasMore: boolean; page: number; perPage: number } };
  listEnterpriseAuditLog: { args: { id: string; enterprise: string; phrase?: string; include?: string; actor?: string; action?: string; created?: string; page?: number; perPage?: number }; result: { items: RemoteAuditLogEntry[]; hasMore: boolean; page: number; perPage: number } };
  listOrgCredentialAuthorizations: { args: { id: string; org: string; page?: number; perPage?: number }; result: { items: RemoteCredentialAuthorization[]; hasMore: boolean; page: number; perPage: number } };
  removeOrgCredentialAuthorization: { args: { id: string; org: string; credentialId: string | number }; result: { ok: boolean; message: string } };
  listScimUsers: { args: { id: string; enterprise: string; filter?: string; startIndex?: number; count?: number }; result: { items: RemoteScimUser[]; totalResults?: number; startIndex?: number; itemsPerPage?: number } };
  createScimUser: { args: { id: string; enterprise: string; userName: string; displayName?: string; emails?: unknown[]; active?: boolean; externalId?: string }; result: RemoteScimUser };
  updateScimUser: { args: { id: string; enterprise: string; scimUserId: string; userName?: string; displayName?: string; active?: boolean; emails?: unknown[]; externalId?: string }; result: RemoteScimUser };
  deleteScimUser: { args: { id: string; enterprise: string; scimUserId: string }; result: { ok: boolean; message: string } };
  listScimGroups: { args: { id: string; enterprise: string; filter?: string; startIndex?: number; count?: number }; result: { items: RemoteScimGroup[]; totalResults?: number; startIndex?: number; itemsPerPage?: number } };
  createScimGroup: { args: { id: string; enterprise: string; displayName: string; members?: unknown[] }; result: RemoteScimGroup };
  deleteScimGroup: { args: { id: string; enterprise: string; scimGroupId: string }; result: { ok: boolean; message: string } };
  listDiscussions: { args: { id: string; repoFullName: string; first?: number; after?: string }; result: RemoteProjectListResult<RemoteDiscussion> };
  getDiscussion: { args: { id: string; repoFullName: string; discussionNumber: number | string }; result: RemoteDiscussion };
  listDiscussionCategories: { args: { id: string; repoFullName: string }; result: RemoteDiscussionCategory[] };
  createDiscussion: { args: { id: string; repoFullName: string; title: string; body: string; categoryId: string }; result: RemoteDiscussion };
  updateDiscussion: { args: { id: string; repoFullName: string; discussionId: string; title?: string; body?: string; categoryId?: string }; result: RemoteDiscussion };
  replyDiscussion: { args: { id: string; repoFullName: string; discussionNumber: number | string; body: string; replyToId?: string }; result: RemoteDiscussionComment };
  updateDiscussionComment: { args: { id: string; repoFullName: string; commentId: string; body: string }; result: RemoteDiscussionComment };
  deleteDiscussionComment: { args: { id: string; repoFullName: string; commentId: string }; result: { ok: boolean; message: string } };
  deleteDiscussion: { args: { id: string; repoFullName: string; discussionId: string }; result: { ok: boolean; message: string } };
  setDiscussionLocked: { args: { id: string; repoFullName: string; discussionId: string; locked: boolean }; result: { ok: boolean; locked: boolean } };
  markDiscussionCommentAsAnswer: { args: { id: string; repoFullName: string; commentId: string }; result: { ok: boolean; message: string } };
  unmarkDiscussionCommentAsAnswer: { args: { id: string; repoFullName: string; commentId: string }; result: { ok: boolean; message: string } };
  listWikiPages: { args: { id: string; repoFullName: string; remoteUrl?: string }; result: RemoteWikiPage[] };
  getWikiPage: { args: { id: string; repoFullName: string; title: string; remoteUrl?: string }; result: RemoteWikiPageDetail };
  saveWikiPage: { args: { id: string; repoFullName: string; title: string; content: string; oldTitle?: string; message?: string; remoteUrl?: string }; result: RemoteWikiPageDetail };
  deleteWikiPage: { args: { id: string; repoFullName: string; title: string; message?: string; remoteUrl?: string }; result: { ok: boolean; message: string } };
  listGists: { args: { id: string; username?: string; page?: number; perPage?: number }; result: { items: RemoteGist[]; hasMore: boolean; page: number; perPage: number } };
  getGist: { args: { id: string; gistId: string }; result: RemoteGist };
  createGist: { args: { id: string; description?: string; public: boolean; files: Record<string, { content: string }> }; result: RemoteGist };
  updateGist: { args: { id: string; gistId: string; description?: string; files?: Record<string, { content?: string; filename?: string } | null> }; result: RemoteGist };
  deleteGist: { args: { id: string; gistId: string }; result: { ok: boolean; message: string } };
  listGistComments: { args: { id: string; gistId: string; page?: number; perPage?: number }; result: { items: RemoteGistComment[]; hasMore: boolean; page: number; perPage: number } };
  createGistComment: { args: { id: string; gistId: string; body: string }; result: RemoteGistComment };
  starGist: { args: { id: string; gistId: string; starred: boolean }; result: { ok: boolean; starred: boolean } };
  listSponsors: { args: { id: string; username?: string }; result: RemoteSponsorSummary };
  getCopilotBilling: { args: { id: string; org: string }; result: RemoteCopilotBilling };
  listCopilotSeats: { args: { id: string; org: string; page?: number; perPage?: number }; result: { items: RemoteCopilotSeat[]; hasMore: boolean; page: number; perPage: number; total?: number } };
  addCopilotSeats: { args: { id: string; org: string; usernames: string[] }; result: { ok: boolean; seatsCreated: number; message: string } };
  removeCopilotSeats: { args: { id: string; org: string; usernames: string[] }; result: { ok: boolean; seatsCancelled: number; message: string } };
  listMarketplacePlans: { args: { id: string; page?: number; perPage?: number }; result: { items: RemoteMarketplacePlan[]; hasMore: boolean; page: number; perPage: number } };
  listMarketplacePlanAccounts: { args: { id: string; planId: string | number; page?: number; perPage?: number }; result: { items: RemoteMarketplaceAccount[]; hasMore: boolean; page: number; perPage: number } };
  listOrgGithubAppInstallations: { args: { id: string; org: string }; result: RemoteGithubAppInstallation[] };
  listUserGithubAppInstallations: { args: { id: string }; result: RemoteGithubAppInstallation[] };
  listInstallationRepos: { args: { id: string; installationId: string | number; page?: number; perPage?: number }; result: { items: RemoteRepositoryInfo[]; hasMore: boolean; page: number; perPage: number } };
  updateInstallationRepo: { args: { id: string; installationId: string | number; repositoryId: string | number; add: boolean }; result: { ok: boolean; message: string } };
  listProjects: { args: { id: string; owner: string; ownerType: 'org' | 'user' | 'repo'; repo?: string; first?: number; after?: string }; result: RemoteProjectListResult<RemoteProject> };
  getProject: { args: { id: string; projectId?: string; owner?: string; ownerType?: 'org' | 'user' | 'repo'; repo?: string; number?: number }; result: RemoteProject };
  listProjectItems: { args: { id: string; projectId: string; first?: number; after?: string }; result: RemoteProjectListResult<RemoteProjectItem> };
  addProjectItem: { args: { id: string; projectId: string; contentId: string }; result: { ok: boolean; itemId?: string; message: string } };
  removeProjectItem: { args: { id: string; projectId: string; itemId: string }; result: { ok: boolean; message: string } };
  createProject: { args: { id: string; owner: string; ownerType: 'org' | 'user' | 'repo'; repo?: string; title: string; shortDescription?: string }; result: RemoteProject };
  updateProject: { args: { id: string; projectId: string; title?: string; shortDescription?: string; readme?: string; closed?: boolean; public?: boolean }; result: RemoteProject };
  deleteProject: { args: { id: string; projectId: string }; result: { ok: boolean; message: string } };
  setProjectItemField: { args: { id: string; projectId: string; itemId: string; fieldId: string; valueType: 'text' | 'number' | 'date' | 'singleSelectOptionId' | 'iterationId'; value: string | number }; result: { ok: boolean; message: string } };
  clearProjectItemField: { args: { id: string; projectId: string; itemId: string; fieldId: string }; result: { ok: boolean; message: string } };
  listProjectViews: { args: { id: string; projectId: string }; result: { items: RemoteProjectView[] } };
  createProjectView: { args: { id: string; projectId: string; name: string; layout?: string; filter?: string }; result: RemoteProjectView };
  updateProjectView: { args: { id: string; viewId: string; name?: string; layout?: string; filter?: string }; result: RemoteProjectView };
  deleteProjectView: { args: { id: string; viewId: string }; result: { ok: boolean; message: string } };
  listProjectWorkflows: { args: { id: string; projectId: string }; result: { items: RemoteProjectWorkflow[] } };
  deleteProjectWorkflow: { args: { id: string; workflowId: string }; result: { ok: boolean; message: string } };
  createIssue: { args: { id: string; input: CreateIssueInput }; result: Issue };
  updateIssueStatus: { args: { id: string; issueKey: string; status: string; project?: string }; result: Issue };
  startDeviceLogin: { args: { id?: string; kind: ProviderKind; label?: string; baseUrl?: string; loginBaseUrl?: string; clientId?: string; clientSecret?: string; scopes?: string }; result: GitHubDeviceStart };
  pollDeviceLogin: { args: { flowId: string }; result: GitHubDevicePoll };
  cancelDeviceLogin: { args: { flowId: string }; result: { ok: boolean } };
  refreshToken: { args: { id: string }; result: { ok: boolean; config?: ProviderConfig; message: string } };
  refreshDueTokens: { args: void; result: { renewed: number; failed: number } };
}

export type ProviderAction = keyof ProviderCallMap;

// ---------- AI ----------

export type AiProviderKind = 'openai-compatible' | 'anthropic' | 'ollama' | 'azure-openai';

export interface AiProviderPreset {
  id: string;
  name: string;
  category: string;
  kind: AiProviderKind;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  requiresKey: boolean;
  keyLabel: string;
  keyHint: string;
  docsUrl?: string;
  notes?: string;
  custom?: boolean;
  badge?: string;
}

export interface AiRestructureGroup {
  title: string;
  message: string;
  description?: string;
  shas: string[];
}

export interface AiProviderConfig {
  id: string;
  label: string;
  kind: AiProviderKind;
  profileId?: string;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  keyHint?: string;
  configured: boolean;
  extraHeaders?: Record<string, string>;
  presetId?: string;
  category?: string;
  apiVersion?: string;
  sessionId?: string;
}

export type AiFeature =
  | 'commit-message'
  | 'commit-composer'
  | 'explain-commit'
  | 'explain-commits'
  | 'explain-branch'
  | 'explain-working'
  | 'explain-file'
  | 'conflict-resolution'
  | 'pr-title'
  | 'pr-description'
  | 'stash-message'
  | 'code-review'
  | 'pre-commit-review'
  | 'changelog'
  | 'branch-name'
  | 'gitignore'
  | 'repo-brief'
  | 'standup-summary'
  | 'copilot-chat'
  | 'command-plan'
  | 'custom';

export type CopilotCommandAction =
  | 'create-branch' | 'checkout-branch' | 'stage-files' | 'unstage-files' | 'discard-files'
  | 'commit' | 'stash-push' | 'stash-pop' | 'pull' | 'push' | 'fetch' | 'create-tag' | 'undo' | 'redo';

export interface CopilotCommandStep {
  action: CopilotCommandAction;
  explain: string;
  danger?: boolean;
  name?: string;
  checkout?: boolean;
  fromRemote?: boolean;
  paths?: string[];
  message?: string;
  description?: string;
  includeUntracked?: boolean;
  index?: number;
  mode?: 'ff' | 'ff-only' | 'rebase' | 'merge';
  prune?: boolean;
  annotated?: boolean;
}

export interface CopilotCommandPlan {
  summary: string;
  request: string;
  steps: CopilotCommandStep[];
  providerId?: string;
  model?: string;
}

export interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  ts: number;
  error?: boolean;
  model?: string;
}

export interface CopilotResult {
  title: string;
  text: string;
  feature: string;
  model?: string;
  ts: number;
}

// ---------- Updates ----------

export interface UpdateAssetInfo {
  name: string;
  url: string;
  size: number;
  checksumUrl?: string;
  checksumName?: string;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  available: boolean;
  noReleases?: boolean;
  message?: string;
  repo: string;
  tagName?: string;
  name?: string;
  notes?: string;
  htmlUrl?: string;
  publishedAt?: string;
  prerelease?: boolean;
  asset?: UpdateAssetInfo | null;
  checkedAt: number;
}

export interface UpdateDownloadResult {
  path: string;
  fileName: string;
  size: number;
  sha256: string;
  checksumVerified: boolean;
  checksumWarning?: string | null;
}

export interface UpdateInstallResult {
  ok: boolean;
  restarting?: boolean;
  message: string;
  installer?: string;
}

export interface UpdateProgressEvent {
  phase: 'downloading' | 'verified' | 'cancelled' | 'error';
  downloaded?: number;
  total?: number;
  percent?: number;
  fileName?: string;
  version?: string;
  attempt?: number;
  sha256?: string;
  checksumVerified?: boolean;
  checksumWarning?: string;
  message?: string;
}

export interface AiUsageEntry {
  id: number;
  ts: number;
  providerId: string;
  model: string;
  feature: AiFeature;
  inputTokens: number;
  outputTokens: number;
  requests: number;
  ok: boolean;
  error?: string;
}

export interface AiComposerGroup {
  title: string;
  message: string;
  description?: string;
  files: string[];
}

export interface AiCallMap {
  saveProvider: { args: { id?: string; label: string; kind: AiProviderKind; baseUrl: string; model: string; apiKey?: string; extraHeaders?: Record<string, string>; presetId?: string; category?: string; apiVersion?: string }; result: AiProviderConfig };
  removeProvider: { args: { id: string }; result: void };
  listProviders: { args: void; result: AiProviderConfig[] };
  testProvider: { args: { id: string }; result: { ok: boolean; message: string } };
  testProviderConfig: { args: { id?: string; label: string; kind: AiProviderKind; baseUrl: string; model: string; apiKey?: string; extraHeaders?: Record<string, string>; presetId?: string; apiVersion?: string }; result: { ok: boolean; message: string } };
  listModels: { args: { id?: string; label?: string; kind: AiProviderKind; baseUrl: string; apiKey?: string; extraHeaders?: Record<string, string>; presetId?: string; apiVersion?: string }; result: { models: string[] } };
  generate: { args: { feature: AiFeature; repoPath?: string; payload: Record<string, unknown>; customPrompt?: string }; result: { text: string; providerId: string; model: string } };
  planCommand: { args: { repoPath: string; request: string }; result: CopilotCommandPlan };
  composeCommits: { args: { repoPath: string }; result: { groups: AiComposerGroup[] } };
  recomposePreview: { args: { repoPath: string; shas: string[] }; result: { groups: AiRestructureGroup[]; shas: string[] } };
  recomposeApply: { args: { repoPath: string; shas: string[]; groups: AiRestructureGroup[] }; result: { snapshot: RepoSnapshot; paused?: boolean } };
  listPresets: { args: void; result: AiProviderPreset[] };
  savePreset: { args: { preset: Partial<AiProviderPreset> & { name: string; kind: AiProviderKind; baseUrl: string; defaultModel: string } }; result: AiProviderPreset[] };
  removePreset: { args: { id: string }; result: AiProviderPreset[] };
  usage: { args: { limit?: number }; result: { entries: AiUsageEntry[]; today: { requests: number; tokens: number }; policy?: AiPolicy | null } };
  clearUsage: { args: void; result: void };
  applyComposerBucket: { args: { repoPath: string; files: string[]; message: string; description?: string }; result: { sha: string } };
}

export type AiAction = keyof AiCallMap;

// ---------- Agents ----------

export type AgentKind = 'claude' | 'codex' | 'copilot' | 'gemini' | 'opencode' | 'custom' | 'terminal';

export interface AgentDetection {
  kind: AgentKind;
  label: string;
  executable: string;
  installed: boolean;
  version?: string;
  installHint: string;
}

export interface AgentSession {
  id: string;
  repoPath: string;
  worktreePath: string;
  branch: string;
  baseBranch: string;
  agentKind: AgentKind;
  agentLabel: string;
  command: string;
  status: 'starting' | 'running' | 'exited' | 'error' | 'stopped';
  exitCode?: number | null;
  createdAt: number;
  lastOutputAt?: number;
  hasChanges?: boolean;
  ahead?: number;
  behind?: number;
  changedFiles?: number;
  setupCommands: string[];
  error?: string;
  isTerminal?: boolean;
}

export interface AgentCallMap {
  detect: { args: void; result: AgentDetection[] };
  listSessions: { args: void; result: AgentSession[] };
  createSession: { args: { repoPath: string; branch: string; baseBranch: string; agentKind: AgentKind; customCommand?: string; setupCommands?: string[] }; result: AgentSession };
  createTerminal: { args: { repoPath: string }; result: AgentSession };
  write: { args: { sessionId: string; data: string }; result: void };
  resize: { args: { sessionId: string; cols: number; rows: number }; result: void };
  getBuffer: { args: { sessionId: string }; result: string };
  stop: { args: { sessionId: string }; result: AgentSession };
  restart: { args: { sessionId: string }; result: AgentSession };
  remove: { args: { sessionId: string; force?: boolean; deleteWorktree?: boolean }; result: void };
  refreshStatus: { args: { sessionId: string }; result: AgentSession };
}

export type AgentAction = keyof AgentCallMap;

// ---------- Team server (optional) ----------

export interface TeamStatus {
  connected: boolean;
  serverUrl: string;
  user?: { id: string; email: string; name: string; role?: string; orgId?: string; orgName?: string; teamIds?: string[] };
  org?: Organization;
  policy?: AiPolicy | null;
  error?: string;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  domains?: string[];
  aiPolicy?: AiPolicy;
  settings?: Record<string, unknown>;
}

export interface AiPolicy {
  byokEnabled: boolean;
  allowedProviders: AiProviderKind[];
  redactSecrets: boolean;
  dailyRequestLimit: number;
  dailyTokenLimit: number;
  requireSendConfirmation: boolean;
  allowedIntegrations?: string[];
}

export interface TeamMember {
  id: string;
  email: string;
  name: string;
  role: 'owner' | 'admin' | 'member' | 'viewer';
  status?: 'active' | 'away';
  lastSeenAt?: number;
  teamIds?: string[];
  activity?: TeamActivity[];
}

export interface TeamActivity {
  id?: string;
  userId: string;
  userName?: string;
  repoPath?: string;
  repoName: string;
  branch: string;
  modifiedFiles: string[];
  ahead?: number;
  behind?: number;
  activeAt: number;
}

export interface TeamDefinition {
  id: string;
  name: string;
  description?: string;
  memberIds: string[];
}

export interface SharedWorkspace {
  id: string;
  name: string;
  description?: string;
  color?: string;
  repos: { name: string; path?: string; url?: string; defaultBranch?: string }[];
  createdAt: number;
  updatedAt?: number;
}

export interface RadarItem {
  id: string;
  kind: 'pr' | 'issue' | 'wip';
  title: string;
  status: string;
  repo: string;
  branch?: string;
  url?: string;
  author: string;
  authorId?: string;
  provider?: string;
  pinned?: boolean;
  snoozed?: boolean;
  updatedAt: string;
  metadata?: Record<string, unknown>;
}

export interface AuditEntry {
  id: number;
  ts: number;
  actorId?: string;
  actorEmail?: string;
  orgId?: string;
  action: string;
  target?: string;
  detail?: string;
  ip?: string;
}

export interface DirectoryEntry {
  id: string;
  name: string;
  description: string;
  repoUrl?: string;
  ownerTeamId?: string;
  ownerTeamName?: string;
  lifecycle: 'experimental' | 'production' | 'deprecated' | 'sunset';
  language?: string;
  tags?: string[];
  updatedAt: number;
}

export interface AnalyticsSummary {
  members: number;
  activeMembers7d: number;
  teams: number;
  sharedWorkspaces: number;
  radarItems: number;
  aiRequests30d: number;
  aiTokens30d: number;
  directoryEntries: number;
  auditEvents30d: number;
  activityByDay: { date: string; activeUsers: number; aiRequests: number }[];
  topRepos: { repo: string; items: number }[];
}

export interface SsoConfigView {
  orgId: string;
  domains: string[];
  oidc?: { configured: boolean; issuer?: string; clientId?: string };
  saml?: { configured: boolean; entryPoint?: string; issuer?: string; callbackUrl?: string; metadataUrl?: string };
}

export type TeamAction =
  | 'status' | 'configure' | 'login' | 'register' | 'logout' | 'refresh'
  | 'listMembers' | 'addMember' | 'updateMemberRole' | 'removeMember'
  | 'listTeams' | 'createTeam' | 'updateTeam' | 'deleteTeam'
  | 'listSharedWorkspaces' | 'createSharedWorkspace' | 'updateSharedWorkspace' | 'deleteSharedWorkspace'
  | 'publishActivity' | 'teamActivity' | 'checkOverlaps'
  | 'teamRadar' | 'publishRadarItem'
  | 'getPolicies' | 'updatePolicies'
  | 'auditLogs' | 'analytics' | 'directory' | 'upsertDirectoryEntry' | 'deleteDirectoryEntry'
  | 'ssoConfig' | 'updateSsoConfig' | 'updateOrg'
  | 'updateProfile' | 'reportAiUsage' | 'ssoStart' | 'ssoPoll';

export interface TeamCallArgs {
  configure: { serverUrl: string };
  login: { serverUrl?: string; email: string; password: string };
  register: { serverUrl?: string; email: string; password: string; name: string; orgName?: string };
  addMember: { name: string; email: string; password: string; role: string; teamIds?: string[] };
  updateMemberRole: { memberId: string; role: string; teamIds?: string[] };
  removeMember: { memberId: string };
  createTeam: { name: string; description?: string; memberIds?: string[] };
  updateTeam: { teamId: string; name?: string; description?: string; memberIds?: string[] };
  deleteTeam: { teamId: string };
  createSharedWorkspace: { name: string; description?: string; color?: string; repos?: SharedWorkspace['repos'] };
  updateSharedWorkspace: { id: string; name?: string; description?: string; color?: string; repos?: SharedWorkspace['repos'] };
  deleteSharedWorkspace: { id: string };
  publishActivity: { repoName: string; repoPath?: string; branch: string; modifiedFiles: string[]; ahead?: number; behind?: number };
  checkOverlaps: { branch: string; modifiedFiles: string[] };
  publishRadarItem: { item: RadarItem };
  updatePolicies: { policy: AiPolicy };
  auditLogs: { limit?: number; offset?: number; action?: string };
  upsertDirectoryEntry: { entry: Partial<DirectoryEntry> & { name: string; description: string } };
  deleteDirectoryEntry: { id: string };
  updateSsoConfig: { domains?: string[]; oidc?: { issuer: string; clientId: string; clientSecret?: string }; saml?: { entryPoint: string; issuer: string; cert: string; callbackUrl?: string } };
  updateOrg: { name?: string };
  updateProfile: { name?: string };
  reportAiUsage: { provider: string; model: string; requests: number; tokens: number };
  ssoStart: { orgId: string; protocol: 'oidc' | 'saml' };
  ssoPoll: { pollToken: string };
}

export type TeamResultMap = {
  status: TeamStatus;
  configure: TeamStatus;
  login: TeamStatus;
  register: TeamStatus;
  logout: TeamStatus;
  refresh: TeamStatus;
  listMembers: TeamMember[];
  addMember: TeamMember;
  updateMemberRole: TeamMember;
  removeMember: void;
  listTeams: TeamDefinition[];
  createTeam: TeamDefinition;
  updateTeam: TeamDefinition;
  deleteTeam: void;
  listSharedWorkspaces: SharedWorkspace[];
  createSharedWorkspace: SharedWorkspace;
  updateSharedWorkspace: SharedWorkspace;
  deleteSharedWorkspace: void;
  publishActivity: TeamActivity;
  teamActivity: TeamActivity[];
  checkOverlaps: { activity: TeamActivity; overlapFiles: string[]; sameBranch: boolean }[];
  teamRadar: RadarItem[];
  publishRadarItem: RadarItem;
  getPolicies: AiPolicy | null;
  updatePolicies: AiPolicy;
  auditLogs: { entries: AuditEntry[]; total: number };
  analytics: AnalyticsSummary;
  directory: DirectoryEntry[];
  upsertDirectoryEntry: DirectoryEntry;
  deleteDirectoryEntry: void;
  ssoConfig: SsoConfigView;
  updateSsoConfig: SsoConfigView;
  updateOrg: Organization;
  updateProfile: { user: { id: string; email: string; name: string } };
  reportAiUsage: void;
  ssoStart: { authorizeUrl: string; pollToken: string };
  ssoPoll: { status: 'pending' | 'complete' | 'error'; token?: string; user?: TeamStatus['user']; org?: Organization; error?: string };
};

export type TeamActionArgs<A extends TeamAction> = A extends keyof TeamCallArgs ? TeamCallArgs[A] : Record<string, never>;

// ---------- Git command map ----------

export interface LogEntry {
  ts: number;
  level: 'info' | 'warn' | 'error';
  scope: string;
  message: string;
  detail?: string;
}

export interface UndoState {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
}

export interface GitCallMap {
  getState: { args: void; result: RepoSnapshot };
  getStatus: { args: void; result: GitStatusResult };
  getGraph: { args: GraphOptions; result: GraphData };
  getCommitDetails: { args: { sha: string }; result: CommitDetails };
  gitShow: { args: { ref: string }; result: GitShowResult };
  getDiff: { args: { source: DiffSource }; result: DiffResult };
  getFileContent: { args: { path: string; rev?: string }; result: EditorFileResult };
  saveFileContent: { args: { path: string; content: string }; result: void };
  getBlame: { args: { path: string; rev?: string }; result: BlameLine[] };
  getFileHistory: { args: { path: string; limit?: number }; result: FileHistoryEntry[] };
  getReflog: { args: { limit?: number }; result: ReflogEntry[] };
  getFileAtRevision: { args: { rev: string; path: string }; result: CommitFileVersion };
  stage: { args: { paths: string[] }; result: RepoSnapshot };
  unstage: { args: { paths: string[]; resetToHead?: boolean }; result: RepoSnapshot };
  stageAll: { args: void; result: RepoSnapshot };
  unstageAll: { args: { resetToHead?: boolean }; result: RepoSnapshot };
  stageHunk: { args: { file: FileDiff; hunkIndex: number; lineIndices?: number[]; reverse?: boolean; untracked?: boolean }; result: RepoSnapshot };
  discardHunk: { args: { file: FileDiff; hunkIndex: number; lineIndices?: number[] }; result: RepoSnapshot };
  discardFiles: { args: { paths: string[]; includeUntracked?: boolean }; result: RepoSnapshot };
  discardAll: { args: void; result: RepoSnapshot };
  commit: { args: CommitOptions; result: { sha: string; snapshot: RepoSnapshot } };
  createBranch: { args: BranchCreateOptions; result: RepoSnapshot };
  deleteBranch: { args: { name: string; force?: boolean; remote?: boolean }; result: RepoSnapshot };
  previewMerge: { args: { base: string; head: string }; result: { clean: boolean; conflicts: string[]; tree: string; base: string; head: string } };
  renameBranch: { args: { oldName: string; newName: string }; result: RepoSnapshot };
  pinBranch: { args: { name: string; pinned: boolean }; result: RepoSnapshot };
  checkout: { args: { target: string; createFromRemote?: boolean; force?: boolean }; result: RepoSnapshot };
  switch: { args: { target: string; createFromRemote?: boolean; force?: boolean }; result: RepoSnapshot };
  setUpstream: { args: { branch: string; upstream: string | null }; result: RepoSnapshot };
  merge: { args: { branch: string; options?: MergeOptions }; result: RepoSnapshot };
  rebase: { args: RebaseOptions; result: RepoSnapshot };
  cherryPick: { args: { shas: string[]; noCommit?: boolean }; result: RepoSnapshot };
  revert: { args: { sha: string; mainline?: number; noCommit?: boolean }; result: RepoSnapshot };
  reset: { args: ResetOptions; result: RepoSnapshot };
  restore: { args: RestoreOptions; result: RepoSnapshot };
  abortOperation: { args: { kind?: OperationState['kind'] }; result: RepoSnapshot };
  continueOperation: { args: { kind?: OperationState['kind']; message?: string }; result: RepoSnapshot };
  skipOperation: { args: { kind?: OperationState['kind'] }; result: RepoSnapshot };
  getInteractiveRebasePlan: { args: { upstream: string; onto?: string }; result: { head: string; upstream: string; onto?: string; steps: { sha: string; subject: string; author: string; date: string }[] } };
  getRebasePreview: { args: { target?: string }; result: RebasePreview };
  runInteractiveRebase: { args: InteractiveRebasePlan; result: RepoSnapshot };
  stashPush: { args: StashOptions; result: RepoSnapshot };
  stashApply: { args: { index: number; pop?: boolean }; result: RepoSnapshot };
  stashDrop: { args: { index: number }; result: RepoSnapshot };
  stashBranch: { args: { index: number; branch: string }; result: RepoSnapshot };
  createTag: { args: TagOptions; result: RepoSnapshot };
  deleteTag: { args: { name: string; remote?: string }; result: RepoSnapshot };
  pushTag: { args: { name: string; remote?: string }; result: RepoSnapshot };
  pushTags: { args: { remote?: string }; result: RepoSnapshot };
  addRemote: { args: RemoteOptions; result: RepoSnapshot };
  removeRemote: { args: { name: string }; result: RepoSnapshot };
  renameRemote: { args: { oldName: string; newName: string }; result: RepoSnapshot };
  setRemoteUrl: { args: { name: string; url: string; push?: boolean }; result: RepoSnapshot };
  fetch: { args: { remote?: string; all?: boolean; prune?: boolean }; result: { snapshot: RepoSnapshot; summary: string } };
  pull: { args: { mode: 'ff' | 'ff-only' | 'rebase' | 'merge'; remote?: string; branch?: string }; result: RepoSnapshot };
  push: { args: { remote?: string; branch?: string; remoteBranch?: string; force?: 'lease' | 'force'; setUpstream?: boolean; tags?: boolean }; result: RepoSnapshot };
  deleteRemoteBranch: { args: { remote: string; branch: string }; result: RepoSnapshot };
  pruneRemotes: { args: { remote?: string }; result: RepoSnapshot };
  compareRefs: { args: { from: string; to: string }; result: { commits: GraphCommit[]; files: FileDiff[] } };
  cherry: { args: { upstream: string; head?: string }; result: GitCherryResult };
  shortlog: { args: { target?: string; all?: boolean }; result: GitShortlogResult };
  getReleaseNotes: { args: { target: string }; result: ReleaseNotesResult };
  bisect: { args: { action: 'start' | 'good' | 'bad' | 'reset' | 'skip'; rev?: string }; result: { snapshot: RepoSnapshot; output: string; state: BisectState } };
  getBisectState: { args: void; result: BisectState };
  addNote: { args: { sha: string; message: string; overwrite?: boolean }; result: string };
  getNote: { args: { sha: string }; result: string };
  removeNote: { args: { sha: string }; result: void };
  addWorktree: { args: { path: string; branch?: string; newBranch?: string; startPoint?: string; detach?: boolean }; result: RepoSnapshot };
  removeWorktree: { args: { path: string; force?: boolean }; result: RepoSnapshot };
  pruneWorktrees: { args: void; result: RepoSnapshot };
  lockWorktree: { args: { path: string; lock: boolean; reason?: string }; result: RepoSnapshot };
  submoduleAction: { args: { action: 'init' | 'update' | 'sync' | 'add' | 'deinit'; path?: string; url?: string; branch?: string; recursive?: boolean }; result: { snapshot: RepoSnapshot; output: string } };
  lfsAction: { args: { action: 'install' | 'track' | 'untrack' | 'list' | 'pull' | 'fetch'; patterns?: string[] }; result: { snapshot?: RepoSnapshot; output: string; files?: { path: string; oid: string; status: string }[] } };
  getHooks: { args: void; result: HookInfo[] };
  getRepoInfo: { args: void; result: Record<string, unknown> };
  runMaintenance: { args: { action: 'gc' | 'fsck' }; result: { output: string; snapshot: RepoSnapshot } };
  createHook: { args: { name: string; content: string; overwrite?: boolean }; result: HookInfo[] };
  getGitflow: { args: void; result: GitflowStatus };
  saveGitflow: { args: { config: GitflowConfig }; result: GitflowStatus };
  initGitflow: { args: { config: GitflowConfig }; result: RepoSnapshot };
  startGitflow: { args: { type: GitflowBranchType; name: string }; result: RepoSnapshot };
  finishGitflow: { args: { type: GitflowBranchType; name: string }; result: RepoSnapshot };
  abortGitflow: { args: void; result: RepoSnapshot };
  getConfig: { args: { scope: 'local' | 'global'; key?: string }; result: { key: string; value: string; scope: string }[] };
  setConfig: { args: { scope: 'local' | 'global'; key: string; value: string }; result: void };
  unsetConfig: { args: { scope: 'local' | 'global'; key: string }; result: void };
  undo: { args: void; result: RepoSnapshot };
  redo: { args: void; result: RepoSnapshot };
  getUndoState: { args: void; result: UndoState };
  readEditorFile: { args: { path: string; rev?: string }; result: EditorFileResult };
  writeEditorFile: { args: { path: string; content: string }; result: void };
  createFile: { args: { path: string; content?: string }; result: RepoSnapshot };
  deleteFile: { args: { path: string }; result: RepoSnapshot };
  openInExternal: { args: { tool: 'editor' | 'diff' | 'merge' | 'terminal' | 'default' | 'folder'; path: string; file?: string; rev?: string; otherPath?: string }; result: string };
  createPatch: { args: { target: string; outputPath: string }; result: string };
  applyPatch: { args: { filePath: string }; result: RepoSnapshot };
  resolveConflict: { args: { path: string; content: string; markResolved?: boolean }; result: RepoSnapshot };
  resolveBinaryConflict: { args: { path: string; choice: 'ours' | 'theirs' | 'base' }; result: RepoSnapshot };
  autoResolveConflicts: { args: { strategy: 'safe' | 'ours' | 'theirs' | 'both' }; result: { result: AutoResolveResult; snapshot: RepoSnapshot } };
  getConflictFile: { args: { path: string }; result: ConflictFileData };
  getConflictFileAtPath: { args: { path: string; content: string; choice: ConflictChoice; segmentIndex?: number }; result: string };
  refreshKnownRepos: { args: { paths: string[] }; result: KnownRepo[] };
  init: { args: InitOptions; result: RepoSnapshot };
  clone: { args: CloneOptions; result: { path: string; snapshot: RepoSnapshot } };
}

export type GitCommand = keyof GitCallMap;
export type GitArgs<C extends GitCommand> = GitCallMap[C]['args'];
export type GitResult<C extends GitCommand> = GitCallMap[C]['result'];

export interface TaskProgressEvent {
  taskId: string;
  repoPath?: string;
  label: string;
  phase?: string;
  percent?: number;
  output?: string;
  done?: boolean;
  error?: string;
}

export interface RepoChangedEvent {
  repoPath: string;
  operation?: string;
  snapshot?: RepoSnapshot;
}

export interface AgentEvent {
  sessionId: string;
  type: 'data' | 'status' | 'removed';
  data?: string;
  session?: AgentSession;
}

export interface ToastEvent {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message?: string;
  actionLabel?: string;
  actionId?: string;
}

export interface MenuActionEvent {
  action: string;
}

export interface GitOperationProgress {
  taskId: string;
  label: string;
  output?: string;
}

export interface CloneProgressEvent {
  taskId: string;
  phase: string;
  percent?: number;
  message: string;
  done?: boolean;
  error?: string;
}
