import type {
  CreateIssueInput, CreatePullRequestInput, Issue, ProviderRepository, PullRequest, PullRequestComment, PullRequestDetails, PullRequestReview,
} from '../../../shared/types';
import {
  asArray, asRecord, basicAuth, httpJson, num, ProviderError, splitFullName, str, stripRef, trimSlash, type ProviderAdapter, type ProviderContext,
} from './base';

// ===================== Bitbucket Cloud =====================

function dcHeadersSafe(ctx: ProviderContext): Record<string, string> {
  const auth = ctx.config.username ? basicAuth(ctx.config.username, ctx.token) : `Bearer ${ctx.token}`;
  return { Authorization: auth, Accept: 'application/json', 'User-Agent': 'atlasgit' };
}

function cloudHeaders(ctx: ProviderContext): Record<string, string> {
  const auth = ctx.config.username ? basicAuth(ctx.config.username, ctx.token) : `Bearer ${ctx.token}`;
  return { Authorization: auth, Accept: 'application/json', 'User-Agent': 'atlasgit' };
}

function cloudAvatar(obj: unknown): string | undefined {
  const o = asRecord(obj);
  const links = asRecord(o.links);
  return str(asRecord(links.avatar).href) || undefined;
}

function mapCloudPr(raw: unknown, repoFull: string, config: ProviderContext['config']): PullRequest {
  const p = asRecord(raw);
  const stateRaw = str(p.state, 'OPEN').toUpperCase();
  const state: PullRequest['state'] = stateRaw === 'MERGED' ? 'merged' : stateRaw === 'OPEN' ? 'open' : 'closed';
  const source = asRecord(p.source);
  const dest = asRecord(p.destination);
  const author = asRecord(p.author);
  const repo = asRecord(p.repository);
  return {
    id: `${config.id}:${str(repo.full_name) || repoFull}#${num(p.id)}`,
    number: num(p.id),
    title: str(p.title),
    description: str(p.description),
    state,
    draft: Boolean(p.draft),
    sourceBranch: str(asRecord(source.branch).name),
    targetBranch: str(asRecord(dest.branch).name),
    author: str(author.display_name) || str(author.nickname, 'unknown'),
    authorAvatar: cloudAvatar(author),
    url: str(asRecord(asRecord(p.links).html).href),
    repoFullName: str(repo.full_name) || repoFull,
    providerId: config.id,
    providerKind: config.kind,
    createdAt: str(p.created_on),
    updatedAt: str(p.updated_on, str(p.created_on)),
    conflict: false,
    mergeable: null,
    reviewers: asArray(p.reviewers).map((r) => str(asRecord(r).display_name)).filter(Boolean),
    sourceSha: str(asRecord(source.commit).hash) || undefined,
    targetSha: str(asRecord(dest.commit).hash) || undefined,
  };
}

export const bitbucketCloudAdapter: ProviderAdapter = {
  async test(ctx) {
    let user: Record<string, unknown>;
    try {
      user = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/user`, { headers: cloudHeaders(ctx) }, 'Bitbucket Cloud');
    } catch {
      const ws = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/workspaces?pagelen=1`, { headers: cloudHeaders(ctx) }, 'Bitbucket Cloud');
      user = { username: ctx.config.username || 'workspace-token', display_name: `Workspace token (${asArray(ws.values).length} workspace visible)` };
    }
    return { user: str(user.username) || str(user.display_name), extra: { userId: str(user.account_id), avatarUrl: cloudAvatar(user) ?? '' } };
  },

  async listRepositories(ctx) {
    const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repositories?role=member&pagelen=100&sort=-updated_on`, { headers: cloudHeaders(ctx) }, 'Bitbucket Cloud');
    return asArray(res.values).map((raw) => {
      const r = asRecord(raw);
      const clone = asArray(asRecord(r.links).clone);
      const https = clone.map(asRecord).find((c) => str(c.name) === 'https');
      const ssh = clone.map(asRecord).find((c) => str(c.name) === 'ssh');
      return {
        id: str(r.uuid), fullName: str(r.full_name), name: str(r.name), owner: str(asRecord(r.workspace).slug) || str(r.full_name).split('/')[0],
        cloneUrl: str(https?.href), sshUrl: str(ssh?.href) || undefined, webUrl: str(asRecord(asRecord(r.links).html).href),
        defaultBranch: str(asRecord(r.mainbranch).name) || undefined, private: Boolean(r.is_private), description: str(r.description) || undefined,
        avatarUrl: str(asRecord(asRecord(r.links).avatar).href) || undefined,
      } satisfies ProviderRepository;
    });
  },

  async listPullRequests(ctx, opts) {
    const out: PullRequest[] = [];
    if (opts.repoFullName) {
      const { owner, repo } = splitFullName(opts.repoFullName);
      const state = opts.state === 'all' ? '' : `state=${opts.state === 'closed' ? 'MERGED' : opts.state === 'merged' ? 'MERGED' : 'OPEN'}&`;
      const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repositories/${owner}/${repo}/pullrequests?${state}pagelen=50&sort=-updated_on`, { headers: cloudHeaders(ctx) }, 'Bitbucket Cloud');
      out.push(...asArray(res.values).map((p) => mapCloudPr(p, opts.repoFullName!, ctx.config)));
    } else {
      const user = ctx.config.username || ctx.config.extra?.userId || '';
      if (!user) throw new ProviderError(400, 'Set your Bitbucket username or workspace slug to list pull requests.');
      const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/pullrequests/${encodeURIComponent(user)}?pagelen=50`, { headers: cloudHeaders(ctx) }, 'Bitbucket Cloud');
      out.push(...asArray(res.values).map((p) => mapCloudPr(p, str(asRecord(asRecord(p).repository).full_name), ctx.config)));
    }
    return out.filter((p) => !opts.search || p.title.toLowerCase().includes(opts.search.toLowerCase()) || p.author.toLowerCase().includes(opts.search.toLowerCase()));
  },

  async getPullRequest(ctx, repoFullName, number) {
    const { owner, repo } = splitFullName(repoFullName);
    const base = `${ctx.baseUrl}/repositories/${owner}/${repo}/pullrequests/${number}`;
    const pr = await httpJson<Record<string, unknown>>(base, { headers: cloudHeaders(ctx) }, 'Bitbucket Cloud');
    const mapped = mapCloudPr({ ...pr, repository: { full_name: repoFullName } }, repoFullName, ctx.config);
    const [commentsRes, diffstatRes, commitsRes] = await Promise.all([
      httpJson<Record<string, unknown>>(`${base}/comments?pagelen=100`, { headers: cloudHeaders(ctx) }, 'Bitbucket Cloud').catch((): Record<string, unknown> => ({})),
      httpJson<Record<string, unknown>>(`${base}/diffstat?pagelen=100`, { headers: cloudHeaders(ctx) }, 'Bitbucket Cloud').catch((): Record<string, unknown> => ({})),
      httpJson<Record<string, unknown>>(`${base}/commits?pagelen=50`, { headers: cloudHeaders(ctx) }, 'Bitbucket Cloud').catch((): Record<string, unknown> => ({})),
    ]);
    const comments: PullRequestComment[] = asArray(commentsRes.values).map((c) => {
      const o = asRecord(c);
      return { id: String(o.id ?? ''), author: str(asRecord(o.user).display_name), body: str(asRecord(o.content).raw), createdAt: str(o.created_on) };
    });
    const files = asArray(diffstatRes.values).map((f) => {
      const o = asRecord(f);
      const status = str(o.status, 'modified');
      const newPath = str(asRecord(o.new).path) || str(asRecord(o.old).path);
      return {
        path: newPath, origPath: str(asRecord(o.old).path) || undefined,
        kind: (status === 'added' ? 'added' : status === 'removed' ? 'deleted' : status === 'renamed' ? 'renamed' : 'modified') as 'added' | 'deleted' | 'renamed' | 'modified',
        indexStatus: 'M', worktreeStatus: '.', staged: false, unstaged: false, conflicted: false,
        additions: num(o.lines_added), deletions: num(o.lines_removed),
      };
    });
    const details: PullRequestDetails = {
      ...mapped, comments, reviews: [],
      commits: asArray(commitsRes.values).map((c) => ({ sha: str(asRecord(c).hash), message: str(asRecord(c).message), author: str(asRecord(c).author).split('<')[0].trim() })),
      files,
    };
    return details;
  },

  async createPullRequest(ctx, input) {
    if (!input.repoFullName) throw new ProviderError(400, 'Repository is required.');
    const { owner, repo } = splitFullName(input.repoFullName);
    const created = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repositories/${owner}/${repo}/pullrequests`, {
      method: 'POST', headers: { ...cloudHeaders(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: input.title, description: input.description, source: { branch: { name: input.sourceBranch } }, destination: { branch: { name: input.targetBranch } }, draft: Boolean(input.draft) }),
    }, 'Bitbucket Cloud');
    return mapCloudPr({ ...created, repository: { full_name: input.repoFullName } }, input.repoFullName, ctx.config);
  },

  async commentPullRequest(ctx, repoFullName, number, body) {
    const { owner, repo } = splitFullName(repoFullName);
    const c = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repositories/${owner}/${repo}/pullrequests/${number}/comments`, {
      method: 'POST', headers: { ...cloudHeaders(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ content: { raw: body } }),
    }, 'Bitbucket Cloud');
    return { id: String(c.id ?? ''), author: str(asRecord(c.user).display_name), body: str(asRecord(c.content).raw), createdAt: str(c.created_on) };
  },

  async reviewPullRequest(ctx, repoFullName, number, event, body) {
    const { owner, repo } = splitFullName(repoFullName);
    const base = `${ctx.baseUrl}/repositories/${owner}/${repo}/pullrequests/${number}`;
    if (event === 'approve') {
      await httpJson(`${base}/approve`, { method: 'POST', headers: dcHeadersSafe(ctx) }, 'Bitbucket Cloud');
      return { id: `approve-${Date.now()}`, author: 'You', state: 'APPROVED' };
    }
    if (event === 'request-changes') {
      await httpJson(`${base}/request-changes`, { method: 'POST', headers: { ...dcHeadersSafe(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify(body ? { content: { raw: body } } : {}) }, 'Bitbucket Cloud');
      return { id: `changes-${Date.now()}`, author: 'You', state: 'CHANGES_REQUESTED', body };
    }
    const comment = await bitbucketCloudAdapter.commentPullRequest(ctx, repoFullName, number, body ?? '');
    return { id: comment.id, author: comment.author, state: 'COMMENTED', body };
  },

  async mergePullRequest(ctx, repoFullName, number, method) {
    const { owner, repo } = splitFullName(repoFullName);
    const strategies: Record<string, string> = { squash: 'squash', rebase: 'fast_forward', merge: 'merge_commit' };
    const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repositories/${owner}/${repo}/pullrequests/${number}/merge`, {
      method: 'POST', headers: { ...cloudHeaders(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify({ merge_strategy: strategies[method ?? 'merge'] ?? 'merge_commit', close_source_branch: true }),
    }, 'Bitbucket Cloud');
    return { merged: Boolean(res.merge_commit || res.state === 'MERGED'), message: `Pull request #${number} merged` };
  },

  async listIssues() {
    throw new ProviderError(501, 'Bitbucket Cloud has no issue tracker API. Connect Jira or another issue provider.');
  },
  async createIssue() {
    throw new ProviderError(501, 'Bitbucket Cloud has no issue tracker API.');
  },
  async updateIssueStatus() {
    throw new ProviderError(501, 'Bitbucket Cloud has no issue tracker API.');
  },
};

// ===================== Bitbucket Data Center =====================

function dcHeaders(ctx: ProviderContext): Record<string, string> {
  const auth = ctx.config.username ? basicAuth(ctx.config.username, ctx.token) : `Bearer ${ctx.token}`;
  return { Authorization: auth, Accept: 'application/json', 'User-Agent': 'atlasgit' };
}

function dcProjectRepo(repoFullName: string): { project: string; repo: string } {
  const parts = repoFullName.split('/').filter(Boolean);
  if (parts.length < 2) throw new ProviderError(400, `Repository must be "PROJECT/repo": ${repoFullName}`);
  // Repository display fullName uses PROJECT/repo; project keys don't contain slashes.
  return { project: parts[0], repo: parts.slice(1).join('/') };
}

function mapDcPr(raw: unknown, defaultRepo: string, config: ProviderContext['config']): PullRequest {
  const p = asRecord(raw);
  const stateRaw = str(p.state, 'OPEN').toUpperCase();
  const state: PullRequest['state'] = stateRaw === 'MERGED' ? 'merged' : stateRaw === 'OPEN' ? 'open' : 'closed';
  const author = asRecord(p.author);
  const user = asRecord(author.user);
  const toRef = asRecord(p.toRef);
  const repo = asRecord(toRef.repository);
  const project = asRecord(repo.project);
  const repoFull = project.key && repo.slug ? `${str(project.key)}/${str(repo.slug)}` : defaultRepo;
  const fromId = str(asRecord(p.fromRef).displayId) || str(asRecord(p.fromRef).id);
  const toId = str(toRef.displayId) || str(toRef.id);
  return {
    id: `${config.id}:${repoFull}#${num(p.id)}`,
    number: num(p.id),
    title: str(p.title),
    description: str(p.description),
    state,
    draft: Boolean(p.draft),
    sourceBranch: stripRef(fromId),
    targetBranch: stripRef(toId),
    author: str(user.displayName) || str(user.name, 'unknown'),
    authorAvatar: str(user.avatarUrl) || undefined,
    url: str(asRecord(asArray(asRecord(p.links).self)[0]).href) || `${trimSlash(config.baseUrl || '')}/projects/${str(project.key)}/repos/${str(repo.slug)}/pull-requests/${num(p.id)}`,
    repoFullName: repoFull,
    providerId: config.id,
    providerKind: config.kind,
    createdAt: new Date(num(p.createdDate, Date.now())).toISOString(),
    updatedAt: new Date(num(p.updatedDate, num(p.createdDate, Date.now()))).toISOString(),
    conflict: false,
    mergeable: Boolean(p.open) ? true : null,
    reviewers: asArray(p.reviewers).map((r) => str(asRecord(asRecord(r).user).displayName)).filter(Boolean),
  };
}

export const bitbucketDcAdapter: ProviderAdapter = {
  async test(ctx) {
    const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/rest/api/1.0/profile/recent/repos?limit=1`, { headers: dcHeaders(ctx) }, 'Bitbucket Data Center');
    const user = asRecord(res);
    return { user: ctx.config.username || 'Bitbucket user', extra: { displayName: str(asRecord(asArray(res.values)[0]).name) || ctx.config.username || '' } };
  },

  async listRepositories(ctx) {
    const out: ProviderRepository[] = [];
    for (let start = 0; start < 500; start += 100) {
      const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/rest/api/1.0/repos?limit=100&start=${start}`, { headers: dcHeaders(ctx) }, 'Bitbucket Data Center');
      for (const raw of asArray(res.values)) {
        const r = asRecord(raw);
        const project = asRecord(r.project);
        const clones = asArray(asRecord(r.links).clone).map(asRecord);
        const http = clones.find((c) => str(c.name) === 'http') || clones[0];
        const ssh = clones.find((c) => str(c.name) === 'ssh');
        out.push({
          id: String(r.id ?? ''), fullName: `${str(project.key)}/${str(r.slug)}`, name: str(r.name), owner: str(project.key),
          cloneUrl: str(http?.href), sshUrl: str(ssh?.href) || undefined, webUrl: str(asRecord(asArray(asRecord(r.links).self)[0]).href),
          defaultBranch: stripRef(str(asRecord(r.defaultBranch).displayId) || str(asRecord(r.defaultBranch).id)) || undefined,
          private: !r.public, description: str(r.description) || undefined,
        });
      }
      if (!res.isLastPage) continue;
      break;
    }
    return out;
  },

  async listPullRequests(ctx, opts) {
    let list: unknown[] = [];
    let defaultRepo = opts.repoFullName ?? '';
    if (opts.repoFullName) {
      const { project, repo } = dcProjectRepo(opts.repoFullName);
      const state = opts.state === 'all' ? 'ALL' : opts.state === 'closed' ? 'DECLINED' : opts.state === 'merged' ? 'MERGED' : 'OPEN';
      const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/rest/api/1.0/projects/${encodeURIComponent(project)}/repos/${encodeURIComponent(repo)}/pull-requests?state=${state}&limit=100`, { headers: dcHeaders(ctx) }, 'Bitbucket Data Center');
      list = asArray(res.values);
    } else {
      const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/rest/api/1.0/inbox/pull-requests?role=REVIEWER&limit=100`, { headers: dcHeaders(ctx) }, 'Bitbucket Data Center').catch((): Record<string, unknown> => ({ values: [] }));
      list = asArray(res.values);
      defaultRepo = '';
    }
    return list.map((p) => mapDcPr(p, defaultRepo, ctx.config)).filter((p) => !opts.search || p.title.toLowerCase().includes(opts.search.toLowerCase()));
  },

  async getPullRequest(ctx, repoFullName, number) {
    const { project, repo } = dcProjectRepo(repoFullName);
    const base = `${ctx.baseUrl}/rest/api/1.0/projects/${encodeURIComponent(project)}/repos/${encodeURIComponent(repo)}/pull-requests/${number}`;
    const pr = await httpJson<Record<string, unknown>>(base, { headers: dcHeaders(ctx) }, 'Bitbucket Data Center');
    const mapped = mapDcPr(pr, repoFullName, ctx.config);
    const activity = await httpJson<Record<string, unknown>>(`${base}/activities?limit=100`, { headers: dcHeaders(ctx) }, 'Bitbucket Data Center').catch(() => ({ values: [] }));
    const comments: PullRequestComment[] = [];
    const reviews: PullRequestReview[] = [];
    for (const raw of asArray(activity.values)) {
      const a = asRecord(raw);
      const action = str(a.action);
      const user = asRecord(asRecord(a.user).user) && asRecord(a.user);
      if (action === 'COMMENTED') {
        for (const c of asArray(a.commentComments)) {
          const o = asRecord(c);
          comments.push({ id: String(o.id ?? ''), author: str(asRecord(o.author).displayName), body: str(o.text), createdAt: new Date(num(o.createdDate, Date.now())).toISOString() });
        }
      } else if (action === 'APPROVED') {
        reviews.push({ id: `approve-${num(a.id)}`, author: str(asRecord(asRecord(a.user)).displayName), state: 'APPROVED' });
      } else if (action === 'NEEDS_WORK') {
        reviews.push({ id: `nw-${num(a.id)}`, author: str(asRecord(asRecord(a.user)).displayName), state: 'CHANGES_REQUESTED' });
      }
      void user;
    }
    const reviewers = asArray(pr.reviewers).map((r) => {
      const o = asRecord(r);
      const u = asRecord(o.user);
      const status = str(o.status, 'UNAPPROVED');
      return { id: str(u.name), author: str(u.displayName), state: status === 'APPROVED' ? 'APPROVED' : status === 'NEEDS_WORK' ? 'CHANGES_REQUESTED' : 'PENDING' };
    });
    const changes = await httpJson<Record<string, unknown>>(`${base}/changes?limit=100`, { headers: dcHeaders(ctx) }, 'Bitbucket Data Center').catch(() => ({ values: [] }));
    const files = asArray(changes.values).map((c) => {
      const o = asRecord(c);
      const kind = str(o.type, 'MODIFY').toLowerCase();
      return {
        path: str(o.path), origPath: str(o.srcPath) || undefined,
        kind: (kind === 'add' ? 'added' : kind === 'delete' ? 'deleted' : kind === 'move' ? 'renamed' : 'modified') as 'added' | 'deleted' | 'renamed' | 'modified',
        indexStatus: 'M', worktreeStatus: '.', staged: false, unstaged: false, conflicted: false, additions: 0, deletions: 0,
      };
    });
    return { ...mapped, comments, reviews: [...reviews, ...reviewers.filter((r) => r.state !== 'PENDING')], files } as PullRequestDetails;
  },

  async createPullRequest(ctx, input) {
    if (!input.repoFullName) throw new ProviderError(400, 'Repository is required.');
    const { project, repo } = dcProjectRepo(input.repoFullName);
    const created = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/rest/api/1.0/projects/${encodeURIComponent(project)}/repos/${encodeURIComponent(repo)}/pull-requests`, {
      method: 'POST', headers: { ...dcHeaders(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: input.title, description: input.description,
        fromRef: { id: `refs/heads/${input.sourceBranch}`, repository: { slug: repo, project: { key: project } } },
        toRef: { id: `refs/heads/${input.targetBranch}`, repository: { slug: repo, project: { key: project } } },
      }),
    }, 'Bitbucket Data Center');
    return mapDcPr(created, input.repoFullName, ctx.config);
  },

  async commentPullRequest(ctx, repoFullName, number, body) {
    const { project, repo } = dcProjectRepo(repoFullName);
    const c = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/rest/api/1.0/projects/${project}/repos/${repo}/pull-requests/${number}/comments`, {
      method: 'POST', headers: { ...dcHeaders(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ text: body }),
    }, 'Bitbucket Data Center');
    return { id: String(c.id ?? ''), author: str(asRecord(c.author).displayName), body: str(c.text), createdAt: new Date(num(c.createdDate, Date.now())).toISOString() };
  },

  async reviewPullRequest(ctx, repoFullName, number, event, body) {
    const { project, repo } = dcProjectRepo(repoFullName);
    const base = `${ctx.baseUrl}/rest/api/1.0/projects/${project}/repos/${repo}/pull-requests/${number}`;
    if (event === 'approve') {
      await httpJson(`${base}/approve`, { method: 'POST', headers: dcHeaders(ctx) }, 'Bitbucket Data Center');
      return { id: `approve-${Date.now()}`, author: 'You', state: 'APPROVED' };
    }
    if (event === 'request-changes') {
      await httpJson(`${base}/needs-work`, { method: 'POST', headers: dcHeaders(ctx) }, 'Bitbucket Data Center');
      if (body) await httpJson(`${base}/comments`, { method: 'POST', headers: { ...dcHeaders(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ text: body }) }, 'Bitbucket Data Center').catch(() => undefined);
      return { id: `nw-${Date.now()}`, author: 'You', state: 'CHANGES_REQUESTED', body };
    }
    const c = await httpJson<Record<string, unknown>>(`${base}/comments`, { method: 'POST', headers: { ...dcHeaders(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ text: body ?? '' }) }, 'Bitbucket Data Center');
    return { id: String(c.id ?? ''), author: 'You', state: 'COMMENTED', body };
  },

  async mergePullRequest(ctx, repoFullName, number, method) {
    const { project, repo } = dcProjectRepo(repoFullName);
    const base = `${ctx.baseUrl}/rest/api/1.0/projects/${project}/repos/${repo}/pull-requests/${number}`;
    const pr = await httpJson<Record<string, unknown>>(base, { headers: dcHeaders(ctx) }, 'Bitbucket Data Center');
    const version = num(pr.version, -1);
    await httpJson(`${base}/merge?version=${version}`, {
      method: 'POST', headers: { ...dcHeaders(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify({ strategyId: method === 'squash' ? 'squash' : 'no-ff', autoSubject: true }),
    }, 'Bitbucket Data Center');
    return { merged: true, message: `Pull request #${number} merged` };
  },

  async listIssues() {
    throw new ProviderError(501, 'Bitbucket Data Center does not provide an issue tracker API. Connect Jira instead.');
  },
  async createIssue() {
    throw new ProviderError(501, 'Bitbucket Data Center does not provide an issue tracker API.');
  },
  async updateIssueStatus() {
    throw new ProviderError(501, 'Bitbucket Data Center does not provide an issue tracker API.');
  },
};

export function bitbucketCloudContext(config: ProviderContext['config'], token: string): ProviderContext {
  return { config, token, baseUrl: trimSlash(config.baseUrl || 'https://api.bitbucket.org/2.0') };
}

export function bitbucketDcContext(config: ProviderContext['config'], token: string): ProviderContext {
  return { config, token, baseUrl: trimSlash(config.baseUrl || '') };
}

// Unused imports are intentionally referenced for future issue adapters.
void (null as unknown as CreateIssueInput | Issue);
