import type {
  ChangedFileStat, CreateIssueInput, CreatePullRequestInput, Issue, ProviderRepository, PullRequest, PullRequestComment,
  PullRequestDetails, PullRequestReview,
} from '../../../shared/types';
import {
  asArray, asRecord, httpJson, num, ProviderError, ProviderContext, splitFullName, str, trimSlash, type ProviderAdapter,
} from './base';

const API_VERSION = '2022-11-28';

function headers(ctx: ProviderContext): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${ctx.token}`,
    'X-GitHub-Api-Version': API_VERSION,
    'User-Agent': 'atlasgit',
  };
}

function mapPr(raw: unknown, repoFullName: string, config: ProviderContext['config']): PullRequest {
  const p = asRecord(raw);
  const user = asRecord(p.user);
  const head = asRecord(p.head);
  const base = asRecord(p.base);
  const repo = asRecord(p.repository);
  const merged = Boolean(p.merged_at || p.merged);
  const stateRaw = str(p.state, 'open');
  const state: PullRequest['state'] = merged ? 'merged' : stateRaw === 'closed' ? 'closed' : 'open';
  return {
    id: `${config.id}:${repoFullName}#${num(p.number)}`,
    number: num(p.number),
    title: str(p.title),
    description: str(p.body),
    state,
    draft: Boolean(p.draft),
    sourceBranch: str(head.ref) || str(asRecord(p.headRef).ref),
    targetBranch: str(base.ref) || str(asRecord(p.baseRef).ref),
    author: str(user.login) || str(user.name, 'unknown'),
    authorAvatar: str(user.avatar_url) || undefined,
    url: str(p.html_url),
    repoFullName: str(repo.full_name) || repoFullName,
    providerId: config.id,
    providerKind: config.kind,
    createdAt: str(p.created_at),
    updatedAt: str(p.updated_at, str(p.created_at)),
    mergeable: typeof p.mergeable === 'boolean' ? p.mergeable : null,
    conflict: p.mergeable === false,
    additions: typeof p.additions === 'number' ? p.additions : undefined,
    deletions: typeof p.deletions === 'number' ? p.deletions : undefined,
    changedFiles: typeof p.changed_files === 'number' ? p.changed_files : undefined,
    reviewers: [...asArray(p.requested_reviewers).map((r) => str(asRecord(r).login)), ...asArray(p.reviewers).map((r) => str(asRecord(r).login))].filter(Boolean),
    labels: asArray(p.labels).map((l) => str(asRecord(l).name)).filter(Boolean),
    assignees: asArray(p.assignees).map((a) => str(asRecord(a).login)).filter(Boolean),
    sourceSha: str(head.sha) || undefined,
    targetSha: str(base.sha) || undefined,
  };
}

function mapRepo(raw: unknown): ProviderRepository {
  const r = asRecord(raw);
  const owner = asRecord(r.owner);
  return {
    id: String(r.id ?? ''),
    fullName: str(r.full_name),
    name: str(r.name),
    owner: str(owner.login),
    cloneUrl: str(r.clone_url),
    sshUrl: str(r.ssh_url) || undefined,
    webUrl: str(r.html_url),
    defaultBranch: str(r.default_branch) || undefined,
    private: Boolean(r.private),
    description: str(r.description) || undefined,
    avatarUrl: str(owner.avatar_url) || undefined,
  };
}

function mapIssue(raw: unknown, config: ProviderContext['config'], fallbackRepo = ''): Issue {
  const i = asRecord(raw);
  const user = asRecord(i.user);
  const assignee = asRecord(asArray(i.assignees)[0] ?? i.assignee);
  const repoUrl = str(i.repository_url);
  const repoFromUrl = repoUrl.includes('/repos/') ? repoUrl.split('/repos/')[1] : fallbackRepo;
  const stateRaw = str(i.state, 'open');
  return {
    id: `${config.id}:${str(i.id) || str(i.node_id) || `${repoFromUrl}#${num(i.number)}`}`,
    key: `#${num(i.number)}`,
    number: num(i.number),
    title: str(i.title),
    description: str(i.body),
    status: stateRaw,
    state: stateRaw === 'closed' ? 'closed' : 'open',
    assignee: str(assignee.login) || str(assignee.name) || undefined,
    author: str(user.login) || undefined,
    labels: asArray(i.labels).map((l) => str(asRecord(l).name)).filter(Boolean),
    url: str(i.html_url),
    project: repoFromUrl,
    providerId: config.id,
    providerKind: config.kind,
    updatedAt: str(i.updated_at, str(i.created_at)),
    createdAt: str(i.created_at),
  };
}

export const githubAdapter: ProviderAdapter = {
  async test(ctx) {
    const user = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/user`, { headers: headers(ctx) }, 'GitHub');
    return { user: str(user.login) || str(user.name), extra: { userId: String(user.id ?? ''), avatarUrl: str(user.avatar_url) } };
  },

  async listRepositories(ctx) {
    const out: ProviderRepository[] = [];
    for (let page = 1; page <= 5; page += 1) {
      const list = await httpJson<unknown[]>(`${ctx.baseUrl}/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`, { headers: headers(ctx) }, 'GitHub');
      const arr = asArray(list);
      out.push(...arr.map(mapRepo));
      if (arr.length < 100) break;
    }
    return out;
  },

  async listPullRequests(ctx, opts) {
    const out: PullRequest[] = [];
    if (opts.repoFullName) {
      const { owner, repo } = splitFullName(opts.repoFullName);
      const state = opts.state === 'all' ? 'all' : opts.state === 'closed' ? 'closed' : 'open';
      const list = await httpJson<unknown[]>(`${ctx.baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=${state}&per_page=100&sort=updated`, { headers: headers(ctx) }, 'GitHub');
      const mapped = asArray(list).map((p) => mapPr(p, opts.repoFullName!, ctx.config));
      return mapped.filter((p) => !opts.search || p.title.toLowerCase().includes(opts.search.toLowerCase()) || p.author.toLowerCase().includes(opts.search.toLowerCase()));
    }
    const q = `is:pr is:open involves:@me${opts.search ? ` ${opts.search}` : ''}`;
    const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/search/issues?q=${encodeURIComponent(q)}&per_page=100`, { headers: headers(ctx) }, 'GitHub');
    for (const raw of asArray(res.items)) {
      const i = asRecord(raw);
      const repoUrl = str(i.repository_url);
      const repoFull = repoUrl.includes('/repos/') ? repoUrl.split('/repos/')[1] : '';
      const prRaw = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repos/${repoFull}/pulls/${num(i.number)}`, { headers: headers(ctx) }, 'GitHub').catch(() => i);
      out.push(mapPr({ ...prRaw, repository: { full_name: repoFull } }, repoFull, ctx.config));
    }
    return out;
  },

  async getPullRequest(ctx, repoFullName, number) {
    const { owner, repo } = splitFullName(repoFullName);
    const base = `${ctx.baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}`;
    const pr = await httpJson<Record<string, unknown>>(base, { headers: headers(ctx) }, 'GitHub');
    const mapped = mapPr({ ...pr, repository: { full_name: repoFullName } }, repoFullName, ctx.config);
    const [comments, reviews, commits, files] = await Promise.all([
      httpJson<unknown[]>(`${ctx.baseUrl}/repos/${owner}/${repo}/issues/${number}/comments?per_page=100`, { headers: headers(ctx) }, 'GitHub').catch(() => []),
      httpJson<unknown[]>(`${ctx.baseUrl}/repos/${owner}/${repo}/pulls/${number}/reviews?per_page=100`, { headers: headers(ctx) }, 'GitHub').catch(() => []),
      httpJson<unknown[]>(`${ctx.baseUrl}/repos/${owner}/${repo}/pulls/${number}/commits?per_page=100`, { headers: headers(ctx) }, 'GitHub').catch(() => []),
      httpJson<unknown[]>(`${ctx.baseUrl}/repos/${owner}/${repo}/pulls/${number}/files?per_page=100`, { headers: headers(ctx) }, 'GitHub').catch(() => []),
    ]);
    const mappedComments: PullRequestComment[] = asArray(comments).map((c) => {
      const o = asRecord(c);
      return { id: String(o.id ?? ''), author: str(asRecord(o.user).login), body: str(o.body), createdAt: str(o.created_at), url: str(o.html_url) };
    });
    const mappedReviews: PullRequestReview[] = asArray(reviews).map((r) => {
      const o = asRecord(r);
      return { id: String(o.id ?? ''), author: str(asRecord(o.user).login), state: str(o.state), body: str(o.body) || undefined, submittedAt: str(o.submitted_at) || undefined };
    });
    const mappedFiles: ChangedFileStat[] = asArray(files).map((f) => {
      const o = asRecord(f);
      const status = str(o.status, 'modified');
      const kind = status === 'added' ? 'added' : status === 'removed' ? 'deleted' : status === 'renamed' ? 'renamed' : 'modified';
      return {
        path: str(o.filename), origPath: str(o.previous_filename) || undefined, kind,
        indexStatus: 'M', worktreeStatus: '.', staged: false, unstaged: false, conflicted: false,
        additions: num(o.additions), deletions: num(o.deletions),
      };
    });
    const details: PullRequestDetails = {
      ...mapped,
      comments: mappedComments,
      reviews: mappedReviews,
      commits: asArray(commits).map((c) => {
        const o = asRecord(c);
        return { sha: str(o.sha), message: str(asRecord(o.commit).message), author: str(asRecord(asRecord(o.commit).author).name) };
      }),
      files: mappedFiles,
      headSha: str(asRecord(pr.head).sha) || undefined,
      baseSha: str(asRecord(pr.base).sha) || undefined,
    };
    return details;
  },

  async createPullRequest(ctx, input) {
    const { owner, repo } = splitFullName(input.repoFullName);
    const created = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`, {
      method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: input.title, body: input.description, head: input.sourceBranch, base: input.targetBranch, draft: Boolean(input.draft) }),
    }, 'GitHub');
    if (input.reviewers?.length) {
      await httpJson(`${ctx.baseUrl}/repos/${owner}/${repo}/pulls/${num(created.number)}/requested_reviewers`, {
        method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ reviewers: input.reviewers }),
      }, 'GitHub').catch(() => undefined);
    }
    return mapPr({ ...created, repository: { full_name: input.repoFullName } }, input.repoFullName, ctx.config);
  },

  async commentPullRequest(ctx, repoFullName, number, body) {
    const { owner, repo } = splitFullName(repoFullName);
    const c = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repos/${owner}/${repo}/issues/${number}/comments`, {
      method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ body }),
    }, 'GitHub');
    return { id: String(c.id ?? ''), author: str(asRecord(c.user).login), body: str(c.body), createdAt: str(c.created_at), url: str(c.html_url) };
  },

  async reviewPullRequest(ctx, repoFullName, number, event, body) {
    const { owner, repo } = splitFullName(repoFullName);
    const ghEvent = event === 'approve' ? 'APPROVE' : event === 'request-changes' ? 'REQUEST_CHANGES' : 'COMMENT';
    const r = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repos/${owner}/${repo}/pulls/${number}/reviews`, {
      method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ event: ghEvent, body: body ?? '' }),
    }, 'GitHub');
    return { id: String(r.id ?? ''), author: str(asRecord(r.user).login), state: str(r.state, ghEvent), body: str(r.body) || undefined, submittedAt: str(r.submitted_at) || undefined };
  },

  async mergePullRequest(ctx, repoFullName, number, method) {
    const { owner, repo } = splitFullName(repoFullName);
    const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repos/${owner}/${repo}/pulls/${number}/merge`, {
      method: 'PUT', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ merge_method: method ?? 'merge' }),
    }, 'GitHub');
    if (res.merged === false) throw new ProviderError(409, str(res.message, 'GitHub refused to merge the pull request'));
    return { merged: true, message: str(res.message, 'Pull request merged') };
  },

  async listIssues(ctx, opts) {
    if (opts.search) {
      const q = `is:issue ${opts.search}${opts.project ? '' : ' involves:@me'}`;
      const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/search/issues?q=${encodeURIComponent(opts.project ? `${q} repo:${opts.project}` : q)}&per_page=100`, { headers: headers(ctx) }, 'GitHub');
      return asArray(res.items).filter((i) => !asRecord(i).pull_request).map((i) => mapIssue(i, ctx.config));
    }
    if (opts.project) {
      const { owner, repo } = splitFullName(opts.project);
      const list = await httpJson<unknown[]>(`${ctx.baseUrl}/repos/${owner}/${repo}/issues?state=open&per_page=100`, { headers: headers(ctx) }, 'GitHub');
      return asArray(list).filter((i) => !asRecord(i).pull_request).map((i) => mapIssue({ ...asRecord(i), repository_url: `${ctx.baseUrl}/repos/${opts.project}` }, ctx.config, opts.project));
    }
    const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/search/issues?q=${encodeURIComponent('is:issue is:open involves:@me')}&per_page=100`, { headers: headers(ctx) }, 'GitHub');
    return asArray(res.items).filter((i) => !asRecord(i).pull_request).map((i) => mapIssue(i, ctx.config));
  },

  async createIssue(ctx, input) {
    const repoFull = input.repoFullName || input.projectKey;
    if (!repoFull) throw new ProviderError(400, 'Select a GitHub repository for the issue.');
    const { owner, repo } = splitFullName(repoFull);
    const created = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repos/${owner}/${repo}/issues`, {
      method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: input.title, body: input.description, labels: input.labels ?? [] }),
    }, 'GitHub');
    return mapIssue({ ...created, repository_url: `${ctx.baseUrl}/repos/${repoFull}` }, ctx.config, repoFull);
  },

  async updateIssueStatus(ctx, issueKey, status, project) {
    if (!project) throw new ProviderError(400, 'Repository is required to update a GitHub issue state.');
    const { owner, repo } = splitFullName(project);
    const number = issueKey.replace(/^#/, '');
    const state = /close|done/i.test(status) ? 'closed' : 'open';
    const updated = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repos/${owner}/${repo}/issues/${number}`, {
      method: 'PATCH', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ state }),
    }, 'GitHub');
    const assignee = asArray(updated.assignees)[0];
    return {
      id: `${ctx.config.id}:${updated.id}`, key: `#${updated.number}`, number: Number(updated.number), title: str(updated.title), description: str(updated.body),
      status: str(updated.state), state: state === 'closed' ? 'closed' : 'open', assignee: str(asRecord(assignee).login) || undefined,
      author: str(asRecord(updated.user).login) || undefined, labels: asArray(updated.labels).map((l) => str(asRecord(l).name)).filter(Boolean),
      url: str(updated.html_url), project, providerId: ctx.config.id, providerKind: ctx.config.kind,
      updatedAt: str(updated.updated_at), createdAt: str(updated.created_at),
    };
  },
};

export function githubContextBase(config: ProviderContext['config'], token: string): ProviderContext {
  return { config, token, baseUrl: trimSlash(config.baseUrl || 'https://api.github.com') };
}
