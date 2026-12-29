import { randomUUID } from 'node:crypto';
import type {
  CreateIssueInput, CreatePullRequestInput, ProviderCallMap, ProviderConfig, ProviderKind, ProviderRepository, PullRequest, PullRequestComment, PullRequestDetails, PullRequestOptions, PullRequestReview,
} from '../../shared/types';
import { PROVIDER_META } from '../../shared/defaults';
import type { Store } from '../db/store';
import { CredentialVault, makeHint } from './credentials';
import { ProviderError, trimSlash, type ProviderAdapter, type ProviderContext } from './providers/base';
import { githubContextBase, githubAdapter } from './providers/github';
import { gitlabAdapter, gitlabContext } from './providers/gitlab';
import { bitbucketCloudAdapter, bitbucketDcAdapter, bitbucketCloudContext, bitbucketDcContext } from './providers/bitbucket';
import { azureDevOpsAdapter, azureContext } from './providers/azure';
import { jiraAdapter, jiraContext } from './providers/jira';
import { trelloAdapter, trelloContext } from './providers/trello';

const HOSTING_KINDS: ProviderKind[] = ['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed', 'bitbucket', 'bitbucket-datacenter', 'azure-devops', 'azure-devops-server'];
const ISSUE_KINDS: ProviderKind[] = ['jira', 'jira-datacenter', 'trello'];

function adapterFor(kind: ProviderKind): { adapter: ProviderAdapter; ctx: (config: ProviderConfig, token: string) => ProviderContext } {
  if (kind === 'github' || kind === 'github-enterprise') return { adapter: githubAdapter, ctx: githubContextBase };
  if (kind === 'gitlab' || kind === 'gitlab-self-managed') return { adapter: gitlabAdapter, ctx: gitlabContext };
  if (kind === 'bitbucket') return { adapter: bitbucketCloudAdapter, ctx: bitbucketCloudContext };
  if (kind === 'bitbucket-datacenter') return { adapter: bitbucketDcAdapter, ctx: bitbucketDcContext };
  if (kind === 'azure-devops' || kind === 'azure-devops-server') return { adapter: azureDevOpsAdapter, ctx: azureContext };
  if (kind === 'jira' || kind === 'jira-datacenter') return { adapter: jiraAdapter, ctx: jiraContext };
  return { adapter: trelloAdapter, ctx: trelloContext };
}

export function isHostingKind(kind: ProviderKind): boolean {
  return HOSTING_KINDS.includes(kind);
}

export function isIssueKind(kind: ProviderKind): boolean {
  return ISSUE_KINDS.includes(kind);
}

export class ProviderService {
  constructor(private readonly store: Store, private readonly vault: CredentialVault, private readonly log?: (level: 'info' | 'warn' | 'error', message: string, detail?: string) => void) {}

  private credentialId(id: string): string {
    return `provider:${id}`;
  }

  private requireContext(id: string): ProviderContext {
    const config = this.store.getProviderConfig(id);
    if (!config) throw new ProviderError(404, 'Integration not found. Configure it in Preferences ▸ Integrations.');
    const token = this.vault.get(this.credentialId(id));
    if (!token) throw new ProviderError(401, 'No token is stored for this integration. Reconnect it in Preferences ▸ Integrations.');
    const { ctx } = adapterFor(config.kind);
    return ctx(config, token);
  }

  private decorate(config: ProviderConfig): ProviderConfig {
    const hint = this.vault.hint(this.credentialId(config.id)) ?? this.vault.hint(`provider:${config.id}`) ?? config.tokenHint;
    return { ...config, hasToken: this.vault.has(this.credentialId(config.id)) || this.vault.has(`provider:${config.id}`), tokenHint: hint };
  }

  async saveConfig(args: { id?: string; kind: ProviderKind; label: string; baseUrl?: string; username?: string; email?: string; token?: string; extra?: Record<string, string> }): Promise<ProviderConfig> {
    if (!(args.kind in PROVIDER_META)) throw new ProviderError(400, `Unknown integration kind: ${args.kind}`);
    const meta = PROVIDER_META[args.kind];
    const id = args.id || `${args.kind}-${randomUUID().slice(0, 8)}`;
    const existing = this.store.getProviderConfig(id);
    const baseUrl = trimSlash(args.baseUrl?.trim() || existing?.baseUrl || meta.baseUrl);
    if (meta.needsBaseUrl && (!baseUrl || /example\.com|your-domain|your-org/.test(baseUrl))) {
      // Allow saving placeholder-free only; users must enter their real instance URL.
      if (!args.baseUrl?.trim() && !existing?.baseUrl) throw new ProviderError(400, `${meta.label} requires a base URL.`);
      if (/example\.com|your-domain|your-org/.test(baseUrl)) throw new ProviderError(400, `Enter your real ${meta.label} URL instead of the placeholder.`);
    }
    let tokenHint = existing?.tokenHint;
    if (args.token !== undefined && args.token.trim() !== '') {
      this.vault.set(this.credentialId(id), args.token.trim(), makeHint(args.token.trim()));
      tokenHint = makeHint(args.token.trim());
    }
    const config: ProviderConfig = {
      id, kind: args.kind, label: args.label.trim() || meta.label, baseUrl,
      profileId: existing?.profileId ?? this.store.getActiveProfileId(),
      username: args.username?.trim() || existing?.username || undefined,
      email: args.email?.trim() || existing?.email || undefined,
      extra: { ...(existing?.extra ?? {}), ...(args.extra ?? {}) },
      hasToken: Boolean(tokenHint), tokenHint,
      connected: existing?.connected ?? false, lastCheckedAt: existing?.lastCheckedAt, lastError: undefined,
    };
    this.store.saveProviderConfig(config);
    return this.decorate(config);
  }

  removeConfig(id: string): void {
    this.store.deleteProviderConfig(id);
    this.vault.delete(this.credentialId(id));
    this.vault.delete(`provider:${id}`);
  }

  listConfigured(): ProviderConfig[] {
    const active = this.store.getActiveProfileId();
    return this.store.listProviderConfigs().filter((c) => !c.profileId || c.profileId === active).map((c) => this.decorate(c));
  }

  configuredSummary(): Record<string, boolean> {
    const out: Record<string, boolean> = {};
    for (const c of this.listConfigured()) out[c.id] = c.connected || c.hasToken;
    return out;
  }

  async testConnection(id: string): Promise<{ ok: boolean; user?: string; message: string }> {
    const config = this.store.getProviderConfig(id);
    if (!config) return { ok: false, message: 'Integration not configured' };
    try {
      const ctx = this.requireContext(id);
      const { adapter } = adapterFor(config.kind);
      const res = await adapter.test(ctx);
      const updated: ProviderConfig = { ...config, connected: true, lastCheckedAt: Date.now(), lastError: undefined, extra: { ...(config.extra ?? {}), ...(res.extra ?? {}) } };
      // For Trello the username field stores the API key, so don't overwrite it with the member name.
      if (res.user && config.kind !== 'trello') updated.username = config.username || res.user;
      this.store.saveProviderConfig(updated);
      this.log?.('info', `Integration ${config.label} connected${res.user ? ` as ${res.user}` : ''}`);
      return { ok: true, user: res.user, message: `Connected to ${config.label}${res.user ? ` as ${res.user}` : ''}` };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.store.saveProviderConfig({ ...config, connected: false, lastCheckedAt: Date.now(), lastError: message });
      this.log?.('warn', `Integration ${config.label} connection failed`, message);
      return { ok: false, message };
    }
  }

  private async call<T>(id: string, fn: (adapter: ProviderAdapter, ctx: ProviderContext) => Promise<T>): Promise<T> {
    const ctx = this.requireContext(id);
    const { adapter } = adapterFor(ctx.config.kind);
    try {
      return await fn(adapter, ctx);
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      throw new ProviderError(500, err instanceof Error ? err.message : String(err));
    }
  }

  async invoke<A extends keyof ProviderCallMap>(action: A, rawArgs: ProviderCallMap[A]['args']): Promise<ProviderCallMap[A]['result']> {
    const args = rawArgs as Record<string, unknown>;
    switch (action) {
      case 'saveConfig':
        return (await this.saveConfig(args as unknown as Parameters<ProviderService['saveConfig']>[0])) as ProviderCallMap[A]['result'];
      case 'removeConfig':
        this.removeConfig(String(args.id));
        return undefined as ProviderCallMap[A]['result'];
      case 'testConnection':
        return (await this.testConnection(String(args.id))) as ProviderCallMap[A]['result'];
      case 'listConfigured':
        return this.listConfigured() as ProviderCallMap[A]['result'];
      case 'listRepositories':
        return (await this.call(String(args.id), (a, c) => a.listRepositories(c))) as ProviderCallMap[A]['result'];
      case 'listPullRequests':
        return (await this.call(String(args.id), (a, c) => a.listPullRequests(c, args as Parameters<ProviderAdapter['listPullRequests']>[1]))) as ProviderCallMap[A]['result'];
      case 'listPullRequestsPage':
        return (await this.call(String(args.id), async (a, c) => {
          const opts = args as Parameters<ProviderAdapter['listPullRequests']>[1];
          if (a.listPullRequestsPage) return a.listPullRequestsPage(c, opts);
          const items = await a.listPullRequests(c, opts);
          const perPage = opts.perPage ?? 100;
          const page = opts.page ?? 1;
          return { items, page, perPage, hasMore: items.length >= perPage };
        })) as ProviderCallMap[A]['result'];
      case 'getPullRequest':
        return (await this.call(String(args.id), (a, c) => a.getPullRequest(c, String(args.repoFullName), Number(args.number)))) as ProviderCallMap[A]['result'];
      case 'createPullRequest':
        return (await this.call(String(args.id), (a, c) => a.createPullRequest(c, args.input as CreatePullRequestInput))) as ProviderCallMap[A]['result'];
      case 'getPullRequestOptions':
        return (await this.call(String(args.id), async (a, c) => {
          if (a.getPullRequestOptions) return a.getPullRequestOptions(c, String(args.repoFullName));
          const empty: PullRequestOptions = { users: [], labels: [], milestones: [], projects: [], issues: [], teams: [], suggestedReviewers: [], templates: [] };
          return empty;
        })) as ProviderCallMap[A]['result'];
      case 'createLabel':
        return (await this.call(String(args.id), async (a, c) => {
          if (!a.createLabel) throw new ProviderError(400, 'This integration does not support creating labels.');
          return a.createLabel(c, args as { repoFullName: string; name: string; color?: string; description?: string });
        })) as ProviderCallMap[A]['result'];
      case 'saveMilestone':
        return (await this.call(String(args.id), async (a, c) => {
          if (!a.saveMilestone) throw new ProviderError(400, 'This integration does not support creating or editing milestones.');
          return a.saveMilestone(c, args as { repoFullName: string; number?: number; title: string; description?: string; dueOn?: string; state?: string });
        })) as ProviderCallMap[A]['result'];
      case 'searchPullRequestIssues':
        return (await this.call(String(args.id), async (a, c) => {
          if (!a.searchPullRequestIssues) return [];
          return a.searchPullRequestIssues(c, args as { repoFullName?: string; query: string });
        })) as ProviderCallMap[A]['result'];
      case 'commentPullRequest':
        return (await this.call(String(args.id), (a, c) => a.commentPullRequest(c, String(args.repoFullName), Number(args.number), String(args.body)))) as ProviderCallMap[A]['result'];
      case 'reviewPullRequest':
        return (await this.call(String(args.id), (a, c) => a.reviewPullRequest(c, String(args.repoFullName), Number(args.number), args.event as 'approve' | 'request-changes' | 'comment', args.body as string | undefined))) as ProviderCallMap[A]['result'];
      case 'mergePullRequest':
        return (await this.call(String(args.id), (a, c) => a.mergePullRequest(c, String(args.repoFullName), Number(args.number), args.method as 'merge' | 'squash' | 'rebase' | undefined))) as ProviderCallMap[A]['result'];
      case 'listIssues':
        return (await this.call(String(args.id), (a, c) => a.listIssues(c, args as { project?: string; search?: string }))) as ProviderCallMap[A]['result'];
      case 'createIssue':
        return (await this.call(String(args.id), (a, c) => a.createIssue(c, args.input as CreateIssueInput))) as ProviderCallMap[A]['result'];
      case 'updateIssueStatus':
        return (await this.call(String(args.id), (a, c) => a.updateIssueStatus(c, String(args.issueKey), String(args.status), args.project as string | undefined))) as ProviderCallMap[A]['result'];
      case 'updatePullRequest':
      case 'setPullRequestState':
      case 'updatePullRequestBranch':
      case 'setPullRequestAutoMerge':
      case 'setPullRequestMergeQueue':
      case 'createReviewComment':
      case 'updateReviewComment':
      case 'deleteReviewComment':
      case 'resolveReviewThread':
      case 'applySuggestion':
      case 'createPendingReview':
      case 'submitReview':
      case 'deleteReview':
      case 'dismissReview':
      case 'requestPullRequestReviewers':
      case 'removePullRequestReviewers':
      case 'addPullRequestAssignees':
      case 'removePullRequestAssignees':
      case 'addPullRequestLabels':
      case 'removePullRequestLabels':
      case 'setPullRequestMilestone':
      case 'addPullRequestProjects':
      case 'removePullRequestProjects':
      case 'addReaction':
      case 'listIssuesPage':
      case 'getIssue':
      case 'getIssueOptions':
      case 'searchPullRequestOptions':
      case 'uploadCommentAttachment':
      case 'getRateLimitStatus':
      case 'batchProviderActions':
      case 'listIssueComments':
      case 'commentIssue':
      case 'updateIssueComment':
      case 'deleteIssueComment':
      case 'updateIssue':
      case 'setIssueState':
      case 'setIssueLock':
      case 'setIssuePinned':
      case 'transferIssue':
      case 'addSubIssue':
      case 'removeSubIssue':
      case 'addIssueDependency':
      case 'removeIssueDependency':
      case 'addIssueProjects':
      case 'removeIssueProjects':
      case 'linkIssueToPullRequest':
      case 'setIssueSubscription':
      case 'setIssueReadState':
      case 'listNotifications':
      case 'markNotificationsRead':
      case 'getRemoteRepository':
      case 'listRemoteFiles':
      case 'getRemoteReadme':
      case 'listRemoteBranches':
      case 'listRemoteTags':
      case 'listRemoteCommits':
      case 'getRemoteCommit':
      case 'compareRemoteRefs':
      case 'listReleases':
      case 'saveRelease':
      case 'deleteRelease':
      case 'uploadReleaseAsset':
      case 'deleteReleaseAsset':
      case 'createRepository':
      case 'forkRepository':
      case 'updateRemoteRepository':
      case 'transferRepository':
      case 'deleteRepository':
      case 'getBranchProtection':
      case 'updateBranchProtection':
      case 'deleteBranchProtection':
      case 'listRepositoryRulesets':
      case 'getRepositoryRuleset':
      case 'saveRepositoryRuleset':
      case 'deleteRepositoryRuleset':
      case 'listCollaborators':
      case 'addCollaborator':
      case 'removeCollaborator':
      case 'listRepositoryTeams':
      case 'addRepositoryTeam':
      case 'removeRepositoryTeam':
      case 'listDeployKeys':
      case 'addDeployKey':
      case 'removeDeployKey':
      case 'listWebhooks':
      case 'saveWebhook':
      case 'deleteWebhook':
      case 'pingWebhook':
      case 'listGithubApps':
      case 'listEnvironments':
      case 'saveEnvironment':
      case 'deleteEnvironment':
      case 'searchRepositories':
      case 'searchCode':
      case 'searchCommits':
      case 'getPagesConfig':
      case 'configurePages':
      case 'listPagesBuilds':
      case 'requestPagesBuild':
      case 'getRepositoryInsights':
      case 'listWorkflows':
      case 'getWorkflow':
      case 'getWorkflowFile':
      case 'dispatchWorkflow':
      case 'listWorkflowRuns':
      case 'getWorkflowRun':
      case 'listWorkflowRunJobs':
      case 'getWorkflowJobLogs':
      case 'rerunWorkflowRun':
      case 'rerunWorkflowJob':
      case 'rerunFailedWorkflowJobs':
      case 'cancelWorkflowRun':
      case 'listWorkflowArtifacts':
      case 'deleteWorkflowArtifact':
      case 'listActionsCaches':
      case 'deleteActionsCache':
      case 'deleteActionsCachesByKey':
      case 'listTestReports':
      case 'listCheckRunAnnotations':
      case 'listDeployments':
      case 'listDeploymentStatuses':
      case 'createDeployment':
      case 'createDeploymentStatus':
      case 'listPendingDeployments':
      case 'reviewPendingDeployments':
      case 'listActionsSecrets':
      case 'saveActionSecret':
      case 'deleteActionSecret':
      case 'listActionsVariables':
      case 'saveActionVariable':
      case 'deleteActionsVariable':
      case 'listSelfHostedRunners':
      case 'getSelfHostedRunner':
      case 'deleteSelfHostedRunner':
      case 'createRunnerRegistrationToken':
      case 'createRunnerRemoveToken':
      case 'listPackages':
      case 'listPackageVersions':
      case 'deletePackageVersion':
      case 'restorePackageVersion':
      case 'deletePackage':
      case 'publishPackage':
      case 'listDependabotAlerts':
      case 'getDependabotAlert':
      case 'updateDependabotAlert':
      case 'getDependabotConfig':
      case 'setDependabotAlerts':
      case 'setDependabotSecurityUpdates':
      case 'listDependabotSecrets':
      case 'saveDependabotSecret':
      case 'deleteDependabotSecret':
      case 'listDependabotPulls':
      case 'dependabotPrCommand':
      case 'listCodeScanningAlerts':
      case 'getCodeScanningAlert':
      case 'updateCodeScanningAlert':
      case 'listSecretScanningAlerts':
      case 'getSecretScanningAlert':
      case 'updateSecretScanningAlert':
      case 'listRepositorySecurityAdvisories':
      case 'getGlobalSecurityAdvisory':
      case 'listGlobalSecurityAdvisories':
      case 'createRepositorySecurityAdvisory':
      case 'updateRepositorySecurityAdvisory':
      case 'requestRepositorySecurityAdvisoryCve':
      case 'getSecurityPolicy':
      case 'saveSecurityPolicy':
      case 'getVulnerabilityReporting':
      case 'setVulnerabilityReporting':
      case 'listOrganizations':
      case 'getOrganization':
      case 'listOrgMembers':
      case 'listOrgOutsideCollaborators':
      case 'inviteOrgMember':
      case 'removeOrgMember':
      case 'setOrgMemberRole':
      case 'listOrganizationTeams':
      case 'getOrganizationTeam':
      case 'createOrganizationTeam':
      case 'updateOrganizationTeam':
      case 'deleteOrganizationTeam':
      case 'listTeamMembers':
      case 'addTeamMember':
      case 'removeTeamMember':
      case 'listTeamRepos':
      case 'addTeamRepo':
      case 'removeTeamRepo':
      case 'listCustomRepositoryRoles':
      case 'createCustomRepositoryRole':
      case 'updateCustomRepositoryRole':
      case 'deleteCustomRepositoryRole':
      case 'listOrgAuditLog':
      case 'listEnterpriseAuditLog':
      case 'listOrgCredentialAuthorizations':
      case 'removeOrgCredentialAuthorization':
      case 'listScimUsers':
      case 'createScimUser':
      case 'updateScimUser':
      case 'deleteScimUser':
      case 'listScimGroups':
      case 'createScimGroup':
      case 'deleteScimGroup':
      case 'listDiscussions':
      case 'getDiscussion':
      case 'listDiscussionCategories':
      case 'createDiscussion':
      case 'updateDiscussion':
      case 'replyDiscussion':
      case 'updateDiscussionComment':
      case 'deleteDiscussionComment':
      case 'deleteDiscussion':
      case 'setDiscussionLocked':
      case 'markDiscussionCommentAsAnswer':
      case 'unmarkDiscussionCommentAsAnswer':
      case 'listWikiPages':
      case 'getWikiPage':
      case 'saveWikiPage':
      case 'deleteWikiPage':
      case 'listGists':
      case 'getGist':
      case 'createGist':
      case 'updateGist':
      case 'deleteGist':
      case 'listGistComments':
      case 'createGistComment':
      case 'starGist':
      case 'listSponsors':
      case 'getCopilotBilling':
      case 'listCopilotSeats':
      case 'addCopilotSeats':
      case 'removeCopilotSeats':
      case 'listMarketplacePlans':
      case 'listMarketplacePlanAccounts':
      case 'listOrgGithubAppInstallations':
      case 'listUserGithubAppInstallations':
      case 'listInstallationRepos':
      case 'updateInstallationRepo':
      case 'getNotificationThread':
      case 'setNotificationThreadReadState':
      case 'markNotificationThreadDone':
      case 'getNotificationThreadSubscription':
      case 'setNotificationThreadSubscription':
      case 'listProjects':
      case 'getProject':
      case 'listProjectItems':
      case 'addProjectItem':
      case 'removeProjectItem':
      case 'createProject':
      case 'updateProject':
      case 'deleteProject':
      case 'setProjectItemField':
      case 'clearProjectItemField':
      case 'listProjectViews':
      case 'createProjectView':
      case 'updateProjectView':
      case 'deleteProjectView':
      case 'listProjectWorkflows':
      case 'deleteProjectWorkflow':
        throw new ProviderError(400, 'This pull request / issue / repository / GitHub action is available in the desktop app runtime.');
      default: {
        const never: never = action;
        throw new Error(`Unknown provider action: ${String(never)}`);
      }
    }
  }
}

export type { ProviderRepository, PullRequest, PullRequestComment, PullRequestDetails, PullRequestReview };
