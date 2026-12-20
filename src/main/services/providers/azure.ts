import type {
  ChangedFileStat, CreateIssueInput, CreatePullRequestInput, Issue, ProviderRepository, PullRequest, PullRequestComment, PullRequestDetails, PullRequestReview,
} from '../../../shared/types';
import { asArray, asRecord, basicAuth, httpJson, num, ProviderError, str, stripRef, trimSlash, type ProviderAdapter, type ProviderContext } from './base';

const API = '7.0';

function headers(ctx: ProviderContext): Record<string, string> {
  return { Authorization: basicAuth('', ctx.token), Accept: 'application/json', 'User-Agent': 'atlasgit' };
}

function jsonHeaders(ctx: ProviderContext): Record<string, string> {
  return { ...headers(ctx), 'Content-Type': 'application/json' };
}

function repoParts(fullName: string): { project: string; repo: string } {
  const parts = fullName.split('/').filter(Boolean);
  if (parts.length < 2) throw new ProviderError(400, `Repository must be "project/repository": ${fullName}`);
  return { project: parts[0], repo: parts.slice(1).join('/') };
}

function repoApi(ctx: ProviderContext, fullName: string): string {
  const { project, repo } = repoParts(fullName);
  return `${ctx.baseUrl}/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repo)}`;
}

function webRepoUrl(ctx: ProviderContext, fullName: string): string {
  const parts = fullName.split('/').filter(Boolean);
  return `${ctx.baseUrl}/${parts.join('/')}`;
}

function mapPr(raw: unknown, config: ProviderContext['config'], ctx: ProviderContext, defaultRepo = ''): PullRequest {
  const p = asRecord(raw);
  const status = str(p.status, 'active');
  const state: PullRequest['state'] = status === 'completed' ? 'merged' : status === 'abandoned' ? 'closed' : 'open';
  const createdBy = asRecord(p.createdBy);
  const repo = asRecord(p.repository);
  const project = asRecord(repo.project);
  const repoFull = project.name && repo.name ? `${str(project.name)}/${str(repo.name)}` : defaultRepo;
  const repoName = str(repo.name) || repoParts(defaultRepo).repo;
  const projectName = str(project.name) || repoParts(defaultRepo).project;
  const webUrl = repoFull ? `${webRepoUrl(ctx, repoFull)}/pullrequest/${num(p.pullRequestId)}` : str(asRecord(asArray(asRecord(p.links).web)[0]).href);
  const mergeStatus = str(p.mergeStatus).toLowerCase();
  return {
    id: `${config.id}:${repoFull}#${num(p.pullRequestId)}`,
    number: num(p.pullRequestId),
    title: str(p.title),
    description: str(p.description),
    state,
    draft: Boolean(p.isDraft),
    sourceBranch: stripRef(str(p.sourceRefName)),
    targetBranch: stripRef(str(p.targetRefName)),
    author: str(createdBy.displayName) || str(createdBy.uniqueName, 'unknown'),
    authorAvatar: str(asRecord(asRecord(createdBy._links).avatar).href) || undefined,
    url: webUrl || `${webRepoUrl(ctx, `${projectName}/${repoName}`)}/pullrequest/${num(p.pullRequestId)}`,
    repoFullName: repoFull,
    providerId: config.id,
    providerKind: config.kind,
    createdAt: str(p.creationDate),
    updatedAt: str(p.creationDate),
    conflict: mergeStatus === 'conflicts',
    mergeable: mergeStatus === 'succeeded' ? true : mergeStatus === 'conflicts' ? false : null,
    reviewers: asArray(p.reviewers).map((r) => str(asRecord(r).displayName)).filter(Boolean),
    labels: asArray(p.labels).map((l) => str(asRecord(l).name)).filter(Boolean),
    sourceSha: str(asRecord(asRecord(p.lastMergeSourceCommit)).commitId) || undefined,
    targetSha: str(asRecord(asRecord(p.lastMergeTargetCommit)).commitId) || undefined,
  };
}

export const azureDevOpsAdapter: ProviderAdapter = {
  async test(ctx) {
    const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/_apis/connectionData?api-version=${API}`, { headers: headers(ctx) }, 'Azure DevOps');
    const user = asRecord(res.authenticatedUser);
    const props = asRecord(user.properties);
    const account = asRecord(props.Account);
    return { user: str(user.providerDisplayName) || str(user.customDisplayName) || str(account.$value), extra: { userId: str(user.id) } };
  },

  async listRepositories(ctx) {
    const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/_apis/git/repositories?api-version=${API}`, { headers: headers(ctx) }, 'Azure DevOps');
    return asArray(res.value).map((raw) => {
      const r = asRecord(raw);
      const project = asRecord(r.project);
      return {
        id: str(r.id), fullName: `${str(project.name)}/${str(r.name)}`, name: str(r.name), owner: str(project.name),
        cloneUrl: str(r.remoteUrl) || str(r.webUrl), sshUrl: str(r.sshUrl) || undefined, webUrl: str(r.webUrl),
        defaultBranch: stripRef(str(r.defaultBranch)) || undefined, private: true, description: str(r.description) || undefined,
      } satisfies ProviderRepository;
    }).filter((r) => r.name && r.owner);
  },

  async listPullRequests(ctx, opts) {
    let list: unknown[] = [];
    if (opts.repoFullName) {
      const url = `${repoApi(ctx, opts.repoFullName)}/pullrequests?searchCriteria.status=active&searchCriteria.queryTimeRangeType=rolling&api-version=${API}`;
      const res = await httpJson<Record<string, unknown>>(url, { headers: headers(ctx) }, 'Azure DevOps');
      list = asArray(res.value);
    } else {
      const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/_apis/git/pullrequests?searchCriteria.status=active&api-version=${API}`, { headers: headers(ctx) }, 'Azure DevOps').catch(() => ({ value: [] }));
      list = asArray(res.value);
    }
    return list.map((p) => mapPr(p, ctx.config, ctx, opts.repoFullName ?? '')).filter((p) => !opts.search || p.title.toLowerCase().includes(opts.search.toLowerCase()) || p.author.toLowerCase().includes(opts.search.toLowerCase()));
  },

  async getPullRequest(ctx, repoFullName, number) {
    const base = `${repoApi(ctx, repoFullName)}/pullrequests/${number}?api-version=${API}`;
    const pr = await httpJson<Record<string, unknown>>(base, { headers: headers(ctx) }, 'Azure DevOps');
    const mapped = mapPr({ ...pr, repository: { name: repoParts(repoFullName).repo, project: { name: repoParts(repoFullName).project } } }, ctx.config, ctx, repoFullName);
    const [threads, commits] = await Promise.all([
      httpJson<Record<string, unknown>>(`${repoApi(ctx, repoFullName)}/pullrequests/${number}/threads?api-version=${API}`, { headers: headers(ctx) }, 'Azure DevOps').catch(() => ({ value: [] })),
      httpJson<Record<string, unknown>>(`${repoApi(ctx, repoFullName)}/pullrequests/${number}/commits?api-version=${API}`, { headers: headers(ctx) }, 'Azure DevOps').catch(() => ({ value: [] })),
    ]);
    const comments: PullRequestComment[] = [];
    for (const t of asArray(threads.value)) {
      for (const c of asArray(asRecord(t).comments)) {
        const o = asRecord(c);
        if (o.isDeleted || o.commentType === 'system') continue;
        comments.push({ id: String(o.id ?? ''), author: str(asRecord(o.author).displayName), body: str(o.content), createdAt: str(o.publishedDate) });
      }
    }
    const reviews: PullRequestReview[] = asArray(pr.reviewers).map((r) => {
      const o = asRecord(r);
      const vote = num(o.vote);
      return { id: String(o.id ?? ''), author: str(o.displayName), state: vote === 10 ? 'APPROVED' : vote === -10 ? 'CHANGES_REQUESTED' : vote === -5 ? 'WAITING_FOR_AUTHOR' : 'PENDING' };
    });
    const files: ChangedFileStat[] = [];
    return {
      ...mapped, comments, reviews, files,
      commits: asArray(commits.value).map((c) => ({ sha: str(asRecord(c).commitId), message: str(asRecord(c).comment), author: str(asRecord(asRecord(c).author).name) })),
      headSha: mapped.sourceSha, baseSha: mapped.targetSha,
    } as PullRequestDetails;
  },

  async createPullRequest(ctx, input) {
    if (!input.repoFullName) throw new ProviderError(400, 'Repository is required.');
    const created = await httpJson<Record<string, unknown>>(`${repoApi(ctx, input.repoFullName)}/pullrequests?api-version=${API}`, {
      method: 'POST', headers: jsonHeaders(ctx),
      body: JSON.stringify({ title: input.title, description: input.description, sourceRefName: `refs/heads/${input.sourceBranch}`, targetRefName: `refs/heads/${input.targetBranch}`, isDraft: Boolean(input.draft) }),
    }, 'Azure DevOps');
    return mapPr({ ...created, repository: { name: repoParts(input.repoFullName).repo, project: { name: repoParts(input.repoFullName).project } } }, ctx.config, ctx, input.repoFullName);
  },

  async commentPullRequest(ctx, repoFullName, number, body) {
    const res = await httpJson<Record<string, unknown>>(`${repoApi(ctx, repoFullName)}/pullrequests/${number}/threads?api-version=${API}`, {
      method: 'POST', headers: jsonHeaders(ctx),
      body: JSON.stringify({ comments: [{ parentCommentId: 0, content: body, commentType: 1 }], status: 1 }),
    }, 'Azure DevOps');
    const c = asRecord(asArray(res.comments)[0]);
    return { id: String(c.id ?? ''), author: str(asRecord(c.author).displayName), body: str(c.content), createdAt: str(c.publishedDate) };
  },

  async reviewPullRequest(ctx, repoFullName, number, event, body) {
    if (event === 'comment') {
      const c = await azureDevOpsAdapter.commentPullRequest(ctx, repoFullName, number, body ?? '');
      return { id: c.id, author: c.author, state: 'COMMENTED', body };
    }
    const userId = ctx.config.extra?.userId;
    if (!userId) throw new ProviderError(400, 'Reconnect this Azure DevOps integration before voting on pull requests.');
    const vote = event === 'approve' ? 10 : -10;
    await httpJson(`${repoApi(ctx, repoFullName)}/pullrequests/${number}/reviewers/${userId}?api-version=${API}`, {
      method: 'PUT', headers: jsonHeaders(ctx), body: JSON.stringify({ vote }),
    }, 'Azure DevOps');
    return { id: `vote-${Date.now()}`, author: 'You', state: vote === 10 ? 'APPROVED' : 'CHANGES_REQUESTED', body };
  },

  async mergePullRequest(ctx, repoFullName, number, method) {
    const base = `${repoApi(ctx, repoFullName)}/pullrequests/${number}`;
    const pr = await httpJson<Record<string, unknown>>(`${base}?api-version=${API}`, { headers: headers(ctx) }, 'Azure DevOps');
    const headSha = str(asRecord(asRecord(pr.lastMergeSourceCommit)).commitId);
    if (!headSha) throw new ProviderError(400, 'Could not determine the source commit for this pull request.');
    const strategy = method === 'squash' ? 'squash' : method === 'rebase' ? 'rebase' : 'noFastForward';
    await httpJson(`${base}?api-version=${API}`, {
      method: 'PATCH', headers: jsonHeaders(ctx),
      body: JSON.stringify({
        status: 'completed',
        lastMergeSourceCommit: { commitId: headSha },
        completionOptions: { mergeStrategy: strategy, deleteSourceBranch: true, bypassPolicy: false },
      }),
    }, 'Azure DevOps');
    return { merged: true, message: `Pull request #${number} completed` };
  },

  async listIssues(ctx, opts) {
    const project = opts.project;
    if (!project) return [];
    const where = [`[System.TeamProject] = '${project.replace(/'/g, "''")}'`, "[System.State] <> 'Closed'", "[System.State] <> 'Removed'"];
    if (opts.search) where.push(`[System.Title] CONTAINS '${opts.search.replace(/'/g, "''")}'`);
    const wiql = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/${encodeURIComponent(project)}/_apis/wit/wiql?api-version=${API}`, {
      method: 'POST', headers: jsonHeaders(ctx), body: JSON.stringify({ query: `SELECT [System.Id] FROM WorkItems WHERE ${where.join(' AND ')} ORDER BY [System.ChangedDate] DESC` }),
    }, 'Azure DevOps');
    const ids = asArray(wiql.workItems).slice(0, 100).map((w) => num(asRecord(w).id)).filter(Boolean);
    if (!ids.length) return [];
    const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/_apis/wit/workitems?ids=${ids.join(',')}&fields=System.Id,System.Title,System.Description,System.State,System.AssignedTo,System.CreatedBy,System.CreatedDate,System.ChangedDate,System.Tags&api-version=${API}`, { headers: headers(ctx) }, 'Azure DevOps');
    return asArray(res.value).map((raw) => {
      const w = asRecord(raw);
      const f = asRecord(w.fields);
      const id = num(w.id);
      const state = str(f['System.State'], 'New');
      return {
        id: `${ctx.config.id}:${id}`, key: `#${id}`, number: id, title: str(f['System.Title']), description: stripHtml(str(f['System.Description'])),
        status: state, state: /closed|done|resolved/i.test(state) ? 'closed' : 'open',
        assignee: str(asRecord(f['System.AssignedTo']).displayName) || undefined, author: str(asRecord(f['System.CreatedBy']).displayName) || undefined,
        labels: str(f['System.Tags']).split(';').map((s) => s.trim()).filter(Boolean),
        url: `${ctx.baseUrl}/${encodeURIComponent(project)}/_workitems/edit/${id}`, project,
        providerId: ctx.config.id, providerKind: ctx.config.kind, updatedAt: str(f['System.ChangedDate']), createdAt: str(f['System.CreatedDate']),
      } satisfies Issue;
    });
  },

  async createIssue(ctx, input) {
    const project = input.projectKey || (input.repoFullName ? repoParts(input.repoFullName).project : '');
    if (!project) throw new ProviderError(400, 'Project is required to create an Azure DevOps work item.');
    const patch = [
      { op: 'add', path: '/fields/System.Title', value: input.title },
      { op: 'add', path: '/fields/System.Description', value: input.description },
      ...(input.labels?.length ? [{ op: 'add', path: '/fields/System.Tags', value: input.labels.join('; ') }] : []),
    ];
    const created = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/${encodeURIComponent(project)}/_apis/wit/workitems/$Issue?api-version=${API}`, {
      method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json-patch+json' }, body: JSON.stringify(patch),
    }, 'Azure DevOps');
    const f = asRecord(created.fields);
    const id = num(created.id);
    return {
      id: `${ctx.config.id}:${id}`, key: `#${id}`, number: id, title: str(f['System.Title'], input.title), description: input.description,
      status: str(f['System.State'], 'New'), state: 'open', url: `${ctx.baseUrl}/${encodeURIComponent(project)}/_workitems/edit/${id}`,
      project, providerId: ctx.config.id, providerKind: ctx.config.kind, updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
    };
  },

  async updateIssueStatus(ctx, issueKey, status, project) {
    const id = issueKey.replace(/^[^0-9]*/, '');
    if (!id) throw new ProviderError(400, 'Invalid work item id.');
    const updated = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/_apis/wit/workitems/${id}?api-version=${API}`, {
      method: 'PATCH', headers: { ...headers(ctx), 'Content-Type': 'application/json-patch+json' },
      body: JSON.stringify([{ op: 'add', path: '/fields/System.State', value: status }]),
    }, 'Azure DevOps');
    const f = asRecord(updated.fields);
    return {
      id: `${ctx.config.id}:${id}`, key: `#${id}`, number: Number(id), title: str(f['System.Title']), description: stripHtml(str(f['System.Description'])),
      status: str(f['System.State'], status), state: /closed|done|resolved/i.test(status) ? 'closed' : 'open',
      url: `${ctx.baseUrl}/${encodeURIComponent(project ?? '')}/_workitems/edit/${id}`, project: project ?? '',
      providerId: ctx.config.id, providerKind: ctx.config.kind, updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
    };
  },
};

function stripHtml(html: string): string {
  return html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}

export function azureContext(config: ProviderContext['config'], token: string): ProviderContext {
  return { config, token, baseUrl: trimSlash(config.baseUrl || 'https://dev.azure.com/your-org') };
}
