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
  kind: 'start' | 'radar' | 'repo' | 'repo-management' | 'pull-requests' | 'issues' | 'settings' | 'about' | 'release-notes' | 'team';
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
  author: string;
  authorAvatar?: string;
  url: string;
  repoFullName: string;
  providerId: string;
  providerKind: ProviderKind;
  createdAt: string;
  updatedAt: string;
  mergeable?: boolean | null;
  conflict?: boolean;
  additions?: number;
  deletions?: number;
  changedFiles?: number;
  reviewers?: string[];
  labels?: string[];
  assignees?: string[];
  sourceSha?: string;
  targetSha?: string;
}

export interface PullRequestDetails extends PullRequest {
  comments: PullRequestComment[];
  reviews: PullRequestReview[];
  commits?: { sha: string; message: string; author: string }[];
  files?: ChangedFileStat[];
  headSha?: string;
  baseSha?: string;
}

export interface PullRequestComment {
  id: string;
  author: string;
  body: string;
  createdAt: string;
  url?: string;
}

export interface PullRequestReview {
  id: string;
  author: string;
  state: string;
  body?: string;
  submittedAt?: string;
}

export interface PullRequestUserOption {
  login: string;
  name?: string;
  avatarUrl?: string;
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
}

export interface PullRequestProjectOption {
  id: string;
  name: string;
  number?: number;
  kind?: 'classic' | 'v2';
  columnId?: string;
  columns?: { id: string; name: string }[];
}

export interface PullRequestIssueOption {
  number: number;
  title: string;
}

export interface PullRequestOptions {
  users: PullRequestUserOption[];
  labels: PullRequestLabelOption[];
  milestones: PullRequestMilestoneOption[];
  projects: PullRequestProjectOption[];
  issues: PullRequestIssueOption[];
}

export interface PullRequestProjectSelection {
  id: string;
  kind?: 'classic' | 'v2';
  columnId?: string;
}

export interface CreatePullRequestInput {
  repoFullName: string;
  title: string;
  description: string;
  sourceBranch: string;
  targetBranch: string;
  draft?: boolean;
  reviewers?: string[];
  assignees?: string[];
  labels?: string[];
  milestone?: number | null;
  projects?: PullRequestProjectSelection[];
  linkedIssue?: number | null;
}

export interface Issue {
  id: string;
  key: string;
  number?: number;
  title: string;
  description: string;
  status: string;
  state: 'open' | 'closed';
  assignee?: string;
  author?: string;
  labels?: string[];
  url: string;
  project: string;
  providerId: string;
  providerKind: ProviderKind;
  updatedAt: string;
  createdAt: string;
}

export interface CreateIssueInput {
  repoFullName?: string;
  projectKey?: string;
  title: string;
  description: string;
  labels?: string[];
}

export interface ProviderCallMap {
  saveConfig: { args: { id?: string; kind: ProviderKind; label: string; baseUrl?: string; username?: string; email?: string; authorName?: string; authorEmail?: string; token?: string; isDefault?: boolean; extra?: Record<string, string> }; result: ProviderConfig };
  setDefault: { args: { id: string }; result: ProviderConfig };
  removeConfig: { args: { id: string }; result: void };
  testConnection: { args: { id: string }; result: { ok: boolean; user?: string; message: string } };
  listConfigured: { args: void; result: ProviderConfig[] };
  listRepositories: { args: { id: string }; result: ProviderRepository[] };
  listPullRequests: { args: { id: string; repoFullName?: string; state?: string; search?: string }; result: PullRequest[] };
  getPullRequest: { args: { id: string; repoFullName: string; number: number }; result: PullRequestDetails };
  createPullRequest: { args: { id: string; input: CreatePullRequestInput }; result: PullRequest };
  getPullRequestOptions: { args: { id: string; repoFullName: string }; result: PullRequestOptions };
  commentPullRequest: { args: { id: string; repoFullName: string; number: number; body: string }; result: PullRequestComment };
  reviewPullRequest: { args: { id: string; repoFullName: string; number: number; event: 'approve' | 'request-changes' | 'comment'; body?: string }; result: PullRequestReview };
  mergePullRequest: { args: { id: string; repoFullName: string; number: number; method?: 'merge' | 'squash' | 'rebase' }; result: { merged: boolean; message: string } };
  listIssues: { args: { id: string; project?: string; search?: string }; result: Issue[] };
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
  getGraph: { args: GraphOptions; result: GraphData };
  getCommitDetails: { args: { sha: string }; result: CommitDetails };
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
  renameBranch: { args: { oldName: string; newName: string }; result: RepoSnapshot };
  pinBranch: { args: { name: string; pinned: boolean }; result: RepoSnapshot };
  checkout: { args: { target: string; createFromRemote?: boolean; force?: boolean }; result: RepoSnapshot };
  setUpstream: { args: { branch: string; upstream: string | null }; result: RepoSnapshot };
  merge: { args: { branch: string; options?: MergeOptions }; result: RepoSnapshot };
  rebase: { args: RebaseOptions; result: RepoSnapshot };
  cherryPick: { args: { shas: string[]; noCommit?: boolean }; result: RepoSnapshot };
  revert: { args: { sha: string; mainline?: number; noCommit?: boolean }; result: RepoSnapshot };
  reset: { args: ResetOptions; result: RepoSnapshot };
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
