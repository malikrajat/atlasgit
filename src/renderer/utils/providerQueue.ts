export interface ProviderAuditEntry {
  id: string;
  time: string;
  providerId: string;
  providerLabel?: string;
  action: string;
  target: string;
  ok: boolean;
  queued?: boolean;
  message?: string;
}

export interface ProviderQueueItem {
  id: string;
  time: string;
  providerId: string;
  providerLabel?: string;
  action: string;
  args: Record<string, unknown>;
  attempts: number;
  lastError?: string;
  /** Epoch milliseconds before which automatic flush should skip this item. */
  nextAttemptAt?: number;
}

const AUDIT_KEY = 'atlasgit.provider.audit.v1';
const QUEUE_KEY = 'atlasgit.provider.queue.v1';
const MAX_AUDIT = 200;
const MAX_QUEUE_ITEMS = 100;
const MAX_ATTEMPTS = 5;
const BASE_RETRY_DELAY_MS = 15_000;
const MAX_RETRY_DELAY_MS = 300_000;

export const PROVIDER_WRITE_ACTIONS = new Set<string>([
  'batchProviderActions',
  'createPullRequest', 'updatePullRequest', 'setPullRequestState', 'updatePullRequestBranch',
  'setPullRequestAutoMerge', 'setPullRequestMergeQueue', 'mergePullRequest',
  'commentPullRequest', 'reviewPullRequest', 'createReviewComment', 'updateReviewComment',
  'deleteReviewComment', 'resolveReviewThread', 'applySuggestion', 'createPendingReview',
  'submitReview', 'deleteReview', 'dismissReview', 'requestPullRequestReviewers',
  'removePullRequestReviewers', 'addPullRequestAssignees', 'removePullRequestAssignees',
  'addPullRequestLabels', 'removePullRequestLabels', 'setPullRequestMilestone',
  'addPullRequestProjects', 'removePullRequestProjects', 'addReaction', 'createLabel', 'saveMilestone',
  'uploadCommentAttachment', 'createIssue', 'updateIssue', 'setIssueState', 'setIssueStatus',
  'updateIssueStatus', 'setIssueLock', 'setIssuePinned', 'transferIssue', 'addSubIssue',
  'removeSubIssue', 'addIssueDependency', 'removeIssueDependency', 'addIssueProjects',
  'removeIssueProjects', 'linkIssueToPullRequest', 'setIssueSubscription', 'setIssueReadState',
  'commentIssue', 'updateIssueComment', 'deleteIssueComment', 'markNotificationsRead',
  'saveRelease', 'deleteRelease', 'uploadReleaseAsset', 'deleteReleaseAsset',
  'createRepository', 'forkRepository', 'updateRemoteRepository', 'transferRepository', 'deleteRepository',
  'getBranchProtection', 'updateBranchProtection', 'deleteBranchProtection',
  'listRepositoryRulesets', 'getRepositoryRuleset', 'saveRepositoryRuleset', 'deleteRepositoryRuleset',
  'addCollaborator', 'removeCollaborator', 'addRepositoryTeam', 'removeRepositoryTeam',
  'addDeployKey', 'removeDeployKey', 'saveWebhook', 'deleteWebhook', 'pingWebhook',
  'saveEnvironment', 'deleteEnvironment', 'dispatchWorkflow', 'rerunWorkflowRun',
  'rerunWorkflowJob', 'rerunFailedWorkflowJobs', 'cancelWorkflowRun', 'deleteWorkflowArtifact',
  'saveActionSecret', 'deleteActionSecret', 'saveActionVariable', 'deleteActionsVariable',
  'deleteSelfHostedRunner', 'createRunnerRegistrationToken', 'createRunnerRemoveToken',
  'publishPackage', 'deletePackage', 'deletePackageVersion', 'restorePackageVersion',
  'updateDependabotAlert', 'setDependabotAlerts', 'setDependabotSecurityUpdates',
  'saveDependabotSecret', 'deleteDependabotSecret', 'dependabotPrCommand',
  'updateCodeScanningAlert', 'updateSecretScanningAlert', 'saveSecurityPolicy',
  'setVulnerabilityReporting', 'createRepositorySecurityAdvisory', 'updateRepositorySecurityAdvisory',
  'requestRepositorySecurityAdvisoryCve', 'createOrganizationTeam', 'updateOrganizationTeam',
  'deleteOrganizationTeam', 'addTeamMember', 'removeTeamMember', 'addTeamRepo', 'removeTeamRepo',
  'inviteOrgMember', 'removeOrgMember', 'setOrgMemberRole', 'createCustomRepositoryRole',
  'updateCustomRepositoryRole', 'deleteCustomRepositoryRole', 'createScimUser', 'updateScimUser',
  'deleteScimUser', 'createScimGroup', 'deleteScimGroup', 'createDiscussion', 'updateDiscussion',
  'replyDiscussion', 'updateDiscussionComment', 'deleteDiscussionComment', 'deleteDiscussion',
  'setDiscussionLocked', 'markDiscussionCommentAsAnswer', 'unmarkDiscussionCommentAsAnswer',
  'saveWikiPage', 'deleteWikiPage', 'createGist', 'updateGist', 'deleteGist', 'createGistComment',
  'starGist', 'addCopilotSeats', 'removeCopilotSeats', 'createProject', 'updateProject',
  'deleteProject', 'addProjectItem', 'removeProjectItem', 'setProjectItemField', 'clearProjectItemField',
  'createProjectView', 'updateProjectView', 'deleteProjectView', 'deleteProjectWorkflow',
  'deletePullRequest', 'createPullRequestTask', 'updatePullRequestTask', 'deletePullRequestTask',
  'addDefaultReviewer', 'removeDefaultReviewer', 'saveBranchRestriction', 'deleteBranchRestriction',
  'uploadRepositoryDownload', 'deleteRepositoryDownload', 'deleteAppPassword',
  'triggerPipeline', 'rerunPipeline', 'stopPipeline', 'createPipelineSchedule', 'deletePipelineSchedule',
  'deletePipelineCache', 'savePipelineVariable', 'deletePipelineVariable', 'updatePipelineSshKey',
  'addUserSshKey', 'deleteUserSshKey', 'addUserGpgKey', 'deleteUserGpgKey', 'createAppPassword', 'savePullRequestSettings',
]);

/**
 * Actions that carry credentials or other write-only secret material. These must never be
 * serialized into localStorage or replayed automatically from the offline queue.
 */
const SENSITIVE_ACTIONS = new Set<string>([
  'batchProviderActions', 'saveActionSecret', 'saveDependabotSecret', 'saveActionVariable', 'savePipelineVariable',
  'saveWebhook', 'updatePipelineSshKey', 'addUserSshKey', 'addUserGpgKey', 'createAppPassword',
  'addDeployKey', 'createRepositorySecurityAdvisory', 'updateRepositorySecurityAdvisory',
]);

const SENSITIVE_ARG_KEY = /(^|[_-])(secret|token|password|passphrase|api_?key|private_?key|client_?secret|authorization|cookie|credential|credentials|session_?token)([_-]|$)/i;
const OFFLINE_PATTERN = /network|failed to fetch|offline|internet|disconnected|enotfound|econnrefused|econnreset|dns|timed? ?out|os error 100|request failed|connect|socket|unreachable/;

export function redactSensitiveText(text: string | undefined | null): string {
  if (!text) return '';
  return String(text)
    .replace(/([?&](?:token|key|access_token|refresh_token|id_token|api[_-]?key|apikey|client_secret|secret|password|passphrase|sig|signature|auth)=)[^&#\s"'<>]+/gi, '$1[REDACTED]')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,}|glpat-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{8,})\b/gi, '[REDACTED TOKEN]')
    .replace(/\b(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]');
}

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = storage()?.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    storage()?.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable or quota exceeded */
  }
}

function emit(name: string): void {
  try { window.dispatchEvent(new CustomEvent(name)); } catch { /* ignore */ }
}

function redactArgs<T>(value: T, depth = 0): T {
  if (typeof value === 'string') return redactSensitiveText(value) as T;
  if (Array.isArray(value)) return (depth > 8 ? value : value.map((item) => redactArgs(item, depth + 1))) as T;
  if (value && typeof value === 'object') {
    if (depth > 8) return value;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out[key] = redactArgs(child, depth + 1);
    }
    return out as T;
  }
  return value;
}

function containsSensitiveArg(value: unknown, depth = 0): boolean {
  if (value == null || depth > 8) return false;
  if (Array.isArray(value)) return value.some((item) => containsSensitiveArg(item, depth + 1));
  if (typeof value !== 'object') return false;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_ARG_KEY.test(key)) return true;
    if (containsSensitiveArg(child, depth + 1)) return true;
  }
  return false;
}

export function isSensitiveProviderAction(action: string): boolean {
  return SENSITIVE_ACTIONS.has(action);
}

/** True only for write actions that are safe to keep in the offline queue. */
export function canQueueProviderWrite(action: string, args: unknown): boolean {
  if (!PROVIDER_WRITE_ACTIONS.has(action)) return false;
  if (SENSITIVE_ACTIONS.has(action)) return false;
  if (args && typeof args === 'object' && containsSensitiveArg(args)) return false;
  return true;
}

function cleanQueueItem(raw: unknown): ProviderQueueItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<ProviderQueueItem>;
  if (typeof item.id !== 'string' || typeof item.action !== 'string') return null;
  const args = item.args && typeof item.args === 'object' && !Array.isArray(item.args)
    ? item.args as Record<string, unknown>
    : {};
  if (!canQueueProviderWrite(item.action, args)) return null;
  const attempts = Number.isFinite(Number(item.attempts)) ? Math.max(1, Math.min(MAX_ATTEMPTS, Number(item.attempts))) : 1;
  const safeArgs = redactArgs(args);
  return {
    id: item.id,
    time: typeof item.time === 'string' ? item.time : new Date().toISOString(),
    providerId: typeof item.providerId === 'string' ? item.providerId : '',
    providerLabel: typeof item.providerLabel === 'string' ? item.providerLabel : undefined,
    action: item.action,
    args: safeArgs,
    attempts,
    lastError: item.lastError ? redactSensitiveText(String(item.lastError)) : undefined,
    nextAttemptAt: Number.isFinite(Number(item.nextAttemptAt)) ? Number(item.nextAttemptAt) : undefined,
  };
}

function cleanAuditEntry(raw: unknown): ProviderAuditEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Partial<ProviderAuditEntry>;
  if (typeof e.id !== 'string' || typeof e.action !== 'string') return null;
  return {
    id: e.id,
    time: typeof e.time === 'string' ? e.time : new Date().toISOString(),
    providerId: typeof e.providerId === 'string' ? e.providerId : '',
    providerLabel: e.providerLabel,
    action: e.action,
    target: redactSensitiveText(typeof e.target === 'string' ? e.target : ''),
    ok: Boolean(e.ok),
    queued: Boolean(e.queued),
    message: e.message ? redactSensitiveText(String(e.message)) : undefined,
  };
}

let migrated = false;

/**
 * Removes legacy queued secrets and redacts stored error messages. Safe to call repeatedly.
 */
export function sanitizeProviderStorage(): void {
  const rawQueue = readJson<unknown>(QUEUE_KEY, []);
  const queue = Array.isArray(rawQueue)
    ? rawQueue.map(cleanQueueItem).filter((x): x is ProviderQueueItem => x !== null).slice(0, MAX_QUEUE_ITEMS)
    : [];
  writeJson(QUEUE_KEY, queue);
  const rawAudit = readJson<unknown>(AUDIT_KEY, []);
  const audit = Array.isArray(rawAudit)
    ? rawAudit.map(cleanAuditEntry).filter((x): x is ProviderAuditEntry => x !== null).slice(0, MAX_AUDIT)
    : [];
  writeJson(AUDIT_KEY, audit);
}

function ensureMigrated(): void {
  if (migrated) return;
  migrated = true;
  sanitizeProviderStorage();
}

export function listProviderAudit(): ProviderAuditEntry[] {
  ensureMigrated();
  return readJson<ProviderAuditEntry[]>(AUDIT_KEY, []);
}

export function clearProviderAudit(): void {
  ensureMigrated();
  writeJson(AUDIT_KEY, []);
  emit('atlas:provider-audit');
}

function describeTarget(args: Record<string, unknown> | undefined): string {
  if (!args) return '';
  const pick = (key: string): string => {
    const v = args[key];
    return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  };
  const repo = pick('repoFullName') || pick('project');
  const number = pick('number') || pick('issueNumber') || pick('issueKey') || pick('prNumber') || pick('runId') || pick('hookId') || pick('commentId');
  const title = pick('title') || pick('name') || pick('tagName') || pick('filePath') || pick('username');
  if (repo && number) return `${repo}#${number}`;
  if (repo) return repo;
  if (number) return String(number);
  if (title) return title;
  if (args.input && typeof args.input === 'object') return describeTarget(args.input as Record<string, unknown>);
  return '';
}

export function recordProviderAudit(entry: {
  providerId: string; providerLabel?: string; action: string; args?: Record<string, unknown>;
  ok: boolean; queued?: boolean; message?: string;
}): ProviderAuditEntry {
  ensureMigrated();
  const item: ProviderAuditEntry = {
    id: `audit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    time: new Date().toISOString(),
    providerId: entry.providerId,
    providerLabel: entry.providerLabel,
    action: entry.action,
    target: redactSensitiveText(describeTarget(entry.args)),
    ok: entry.ok,
    queued: entry.queued,
    message: entry.message ? redactSensitiveText(entry.message) : undefined,
  };
  const current = listProviderAudit();
  const next = [item, ...current].slice(0, MAX_AUDIT);
  writeJson(AUDIT_KEY, next);
  emit('atlas:provider-audit');
  return item;
}

export function listProviderQueue(): ProviderQueueItem[] {
  ensureMigrated();
  return readJson<ProviderQueueItem[]>(QUEUE_KEY, []);
}

function writeQueue(items: ProviderQueueItem[]): void {
  writeJson(QUEUE_KEY, items.slice(0, MAX_QUEUE_ITEMS));
  emit('atlas:provider-queue');
}

export function removeQueueItem(id: string): void {
  ensureMigrated();
  writeQueue(listProviderQueue().filter((x) => x.id !== id));
}

export function clearProviderQueue(): void {
  ensureMigrated();
  writeQueue([]);
}

export function enqueueProviderWrite(
  providerId: string, providerLabel: string | undefined, action: string, args: Record<string, unknown>, error: string,
): ProviderQueueItem | null {
  ensureMigrated();
  if (!canQueueProviderWrite(action, args)) return null;
  const safeArgs = redactArgs(args);
  const queue = listProviderQueue();
  const existing = queue.find((x) => x.providerId === providerId && x.action === action && JSON.stringify(x.args) === JSON.stringify(safeArgs));
  if (existing) {
    existing.attempts = Math.min(MAX_ATTEMPTS, existing.attempts + 1);
    existing.lastError = redactSensitiveText(error);
    existing.nextAttemptAt = Date.now();
    writeQueue(queue);
    return existing;
  }
  const item: ProviderQueueItem = {
    id: `queue-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    time: new Date().toISOString(),
    providerId, providerLabel, action, args: safeArgs, attempts: 1, lastError: redactSensitiveText(error),
    nextAttemptAt: Date.now(),
  };
  while (queue.length >= MAX_QUEUE_ITEMS) queue.pop();
  queue.unshift(item);
  writeQueue(queue);
  return item;
}

export function queuedTargetSummary(item: ProviderQueueItem): string {
  return describeTarget(item.args);
}

export function isOfflineError(err: unknown): boolean {
  const msg = (err && typeof err === 'object' && 'message' in err ? String((err as { message?: unknown }).message ?? '') : String(err ?? '')).toLowerCase();
  if (typeof navigator !== 'undefined' && navigator.onLine === false && (OFFLINE_PATTERN.test(msg) || msg.length === 0)) return true;
  return OFFLINE_PATTERN.test(msg);
}

/**
 * Automatic queueing is only safe when the browser reports no connectivity, so a request that
 * timed out/errored after reaching the provider is not blindly replayed later.
 */
export function isDefinitelyOfflineError(err: unknown): boolean {
  const online = typeof navigator === 'undefined' ? undefined : navigator.onLine;
  return online === false && isOfflineError(err);
}

let flushInFlight = false;

export async function flushProviderQueue(
  invokeFn: (action: string, args: Record<string, unknown>) => Promise<unknown>,
  providerLabels?: Record<string, string>,
  options?: { force?: boolean },
): Promise<{ processed: number; failed: number; remaining: number }> {
  ensureMigrated();
  if (flushInFlight) return { processed: 0, failed: 0, remaining: listProviderQueue().length };
  flushInFlight = true;
  let processed = 0;
  let failed = 0;
  try {
    const force = options?.force === true;
    let queue = listProviderQueue();
    const now = Date.now();
    for (let index = 0; index < queue.length; index += 1) {
      const item = queue[index];
      if (!force && item.nextAttemptAt && item.nextAttemptAt > now) continue;
      try {
        await invokeFn(item.action, item.args);
        queue = listProviderQueue().filter((x) => x.id !== item.id);
        writeQueue(queue);
        index -= 1;
        processed += 1;
        recordProviderAudit({
          providerId: item.providerId, providerLabel: item.providerLabel ?? providerLabels?.[item.providerId],
          action: item.action, args: item.args, ok: true, message: 'Replayed from offline queue',
        });
      } catch (err) {
        failed += 1;
        const msg = redactSensitiveText(err && typeof err === 'object' && 'message' in err ? String((err as { message?: unknown }).message ?? err) : String(err));
        const current = listProviderQueue();
        const target = current.find((x) => x.id === item.id);
        const attempts = (target?.attempts ?? item.attempts) + 1;
        if (target) {
          if (attempts >= MAX_ATTEMPTS) {
            queue = current.filter((x) => x.id !== item.id);
            writeQueue(queue);
            index -= 1;
          } else {
            target.attempts = attempts;
            target.lastError = msg;
            const delay = Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * (2 ** (attempts - 1)));
            target.nextAttemptAt = Date.now() + delay;
            queue = current;
            writeQueue(queue);
          }
        }
        recordProviderAudit({
          providerId: item.providerId, providerLabel: item.providerLabel ?? providerLabels?.[item.providerId],
          action: item.action, args: item.args, ok: false, message: attempts >= MAX_ATTEMPTS ? `${msg} (removed after ${MAX_ATTEMPTS} failed attempts)` : msg,
        });
        if (isOfflineError(err)) break;
      }
    }
  } finally {
    flushInFlight = false;
  }
  return { processed, failed, remaining: listProviderQueue().length };
}

let queueAutoFlushStarted = false;
export function initProviderQueueAutoFlush(getInvoke: () => ((action: string, args: Record<string, unknown>) => Promise<unknown>) | null): void {
  if (queueAutoFlushStarted || typeof window === 'undefined') return;
  queueAutoFlushStarted = true;
  ensureMigrated();
  const tryFlush = (): void => {
    if (listProviderQueue().length === 0 || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
    const invokeFn = getInvoke();
    if (!invokeFn) return;
    void flushProviderQueue(invokeFn).catch(() => undefined);
  };
  window.addEventListener('online', () => window.setTimeout(tryFlush, 800));
  window.setInterval(tryFlush, 60000);
}
