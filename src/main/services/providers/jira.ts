import type { CreateIssueInput, Issue } from '../../../shared/types';
import { asArray, asRecord, basicAuth, httpJson, num, ProviderError, plainText, str, trimSlash, type ProviderAdapter, type ProviderContext } from './base';

function jiraHeaders(ctx: ProviderContext): Record<string, string> {
  const isCloud = ctx.config.kind === 'jira';
  let authorization: string;
  if (isCloud || ctx.config.username) {
    authorization = basicAuth(ctx.config.email || ctx.config.username || '', ctx.token);
  } else {
    authorization = `Bearer ${ctx.token}`;
  }
  return { Authorization: authorization, Accept: 'application/json', 'User-Agent': 'atlasgit' };
}

function jiraWebBase(ctx: ProviderContext): string {
  return trimSlash(ctx.config.extra?.webBaseUrl || ctx.baseUrl);
}

function mapJiraIssue(raw: unknown, ctx: ProviderContext): Issue {
  const i = asRecord(raw);
  const f = asRecord(i.fields);
  const status = asRecord(f.status);
  const statusName = str(status.name, 'Open');
  const category = str(asRecord(status.statusCategory).key).toLowerCase();
  const assignee = asRecord(f.assignee);
  const reporter = asRecord(f.reporter);
  const key = str(i.key);
  return {
    id: `${ctx.config.id}:${str(i.id) || key}`,
    key,
    title: str(f.summary),
    description: plainText(f.description),
    status: statusName,
    state: category === 'done' ? 'closed' : 'open',
    assignee: str(assignee.displayName) || undefined,
    author: str(reporter.displayName) || undefined,
    labels: asArray(f.labels).map((l) => str(l)).filter(Boolean),
    url: `${jiraWebBase(ctx)}/browse/${key}`,
    project: str(asRecord(f.project).key) || str(i.key).split('-')[0],
    providerId: ctx.config.id,
    providerKind: ctx.config.kind,
    updatedAt: str(f.updated) || new Date().toISOString(),
    createdAt: str(f.created) || new Date().toISOString(),
  };
}

async function fetchIssue(ctx: ProviderContext, key: string): Promise<Issue> {
  const raw = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/rest/api/2/issue/${encodeURIComponent(key)}?fields=summary,description,status,assignee,reporter,labels,updated,created,project`, { headers: jiraHeaders(ctx) }, 'Jira');
  return mapJiraIssue(raw, ctx);
}

export const jiraAdapter: ProviderAdapter = {
  async test(ctx) {
    const me = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/rest/api/2/myself`, { headers: jiraHeaders(ctx) }, 'Jira');
    return { user: str(me.displayName) || str(me.emailAddress) || str(me.name), extra: { displayName: str(me.displayName), accountId: str(me.accountId) || str(me.key) || str(me.name) } };
  },

  async listIssues(ctx, opts) {
    const clauses: string[] = [];
    if (opts.project) clauses.push(`project = "${opts.project.replace(/"/g, '\\"')}"`);
    if (opts.search) {
      const s = opts.search.replace(/"/g, '\\"');
      clauses.push(`(summary ~ "${s}" OR description ~ "${s}" OR text ~ "${s}")`);
    }
    if (!opts.project && !opts.search) clauses.push('assignee = currentUser() AND resolution = Unresolved');
    const jql = `${clauses.join(' AND ')} ORDER BY updated DESC`;
    const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/rest/api/2/search?jql=${encodeURIComponent(jql)}&maxResults=50&fields=summary,description,status,assignee,reporter,labels,updated,created,project`, { headers: jiraHeaders(ctx) }, 'Jira');
    return asArray(res.issues).map((i) => mapJiraIssue(i, ctx));
  },

  async createIssue(ctx, input: CreateIssueInput) {
    if (!input.projectKey) throw new ProviderError(400, 'Enter a Jira project key (e.g. ATLAS).');
    let issueType = 'Task';
    try {
      const meta = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/rest/api/2/issue/createmeta?projectKeys=${encodeURIComponent(input.projectKey)}&expand=projects.issuetypes`, { headers: jiraHeaders(ctx) }, 'Jira');
      const types = asArray(asRecord(asArray(meta.projects)[0]).issuetypes).map((t) => str(asRecord(t).name)).filter(Boolean);
      issueType = types.find((t) => /^(task|story|issue)$/i.test(t)) ?? types[0] ?? issueType;
    } catch {
      /* use default Task */
    }
    const body = { fields: { project: { key: input.projectKey }, summary: input.title, description: input.description, issuetype: { name: issueType }, ...(input.labels?.length ? { labels: input.labels } : {}) } };
    const created = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/rest/api/2/issue`, { method: 'POST', headers: { ...jiraHeaders(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 'Jira');
    const key = str(created.key);
    if (!key) throw new ProviderError(500, 'Jira did not return an issue key.');
    return fetchIssue(ctx, key);
  },

  async updateIssueStatus(ctx, issueKey, status) {
    const transitions = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/rest/api/2/issue/${encodeURIComponent(issueKey)}/transitions`, { headers: jiraHeaders(ctx) }, 'Jira');
    const available = asArray(transitions.transitions).map((t) => ({ id: str(asRecord(t).id), name: str(asRecord(t).name), to: str(asRecord(asRecord(t).to).name) }));
    const wanted = status.trim().toLowerCase();
    const match = available.find((t) => t.to.toLowerCase() === wanted || t.name.toLowerCase() === wanted);
    if (!match) {
      const names = available.map((t) => t.to || t.name).join(', ');
      throw new ProviderError(400, `Jira has no transition to "${status}". Available: ${names || 'none'}.`);
    }
    await httpJson(`${ctx.baseUrl}/rest/api/2/issue/${encodeURIComponent(issueKey)}/transitions`, {
      method: 'POST', headers: { ...jiraHeaders(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ transition: { id: match.id } }),
    }, 'Jira');
    return fetchIssue(ctx, issueKey);
  },

  async listRepositories() {
    throw new ProviderError(501, 'Jira is an issue tracker, not a Git hosting provider.');
  },
  async listPullRequests() {
    throw new ProviderError(501, 'Jira does not host pull requests.');
  },
  async getPullRequest() {
    throw new ProviderError(501, 'Jira does not host pull requests.');
  },
  async createPullRequest() {
    throw new ProviderError(501, 'Jira does not host pull requests.');
  },
  async commentPullRequest() {
    throw new ProviderError(501, 'Jira does not host pull requests.');
  },
  async reviewPullRequest() {
    throw new ProviderError(501, 'Jira does not host pull requests.');
  },
  async mergePullRequest() {
    throw new ProviderError(501, 'Jira does not host pull requests.');
  },
};

export function jiraContext(config: ProviderContext['config'], token: string): ProviderContext {
  let baseUrl = trimSlash(config.baseUrl || '');
  let webBaseUrl = baseUrl;
  try {
    const u = new URL(baseUrl);
    if (config.kind === 'jira-datacenter' && /\/rest\/api\/2$/i.test(u.pathname)) {
      webBaseUrl = trimSlash(`${u.origin}${u.pathname.replace(/\/rest\/api\/2$/i, '')}`);
    }
  } catch {
    /* keep */
  }
  baseUrl = trimSlash(baseUrl);
  void num;
  return { config: { ...config, extra: { ...(config.extra ?? {}), webBaseUrl } }, token, baseUrl };
}
