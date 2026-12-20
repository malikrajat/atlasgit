import type {
  ChangedFileStat, CreateIssueInput, CreatePullRequestInput, Issue, ProviderRepository, PullRequest, PullRequestComment, PullRequestDetails, PullRequestReview,
} from '../../../shared/types';
import { asArray, asRecord, httpJson, num, ProviderError, splitFullName, str, trimSlash, type ProviderAdapter, type ProviderContext } from './base';

function headers(ctx: ProviderContext): Record<string, string> {
  return { 'PRIVATE-TOKEN': ctx.token, Accept: 'application/json', 'User-Agent': 'atlasgit' };
}

function projectId(fullName: string): string {
  return encodeURIComponent(fullName.trim());
}

function mapState(raw: string): PullRequest['state'] {
  if (raw === 'merged') return 'merged';
  if (raw === 'closed') return 'closed';
  return 'open';
}

function mapMr(raw: unknown, project: string, config: ProviderContext['config']): PullRequest {
  const m = asRecord(raw);
  const author = asRecord(m.author);
  const state = mapState(str(m.state, 'opened'));
  return {
    id: `${config.id}:${project}!${num(m.iid)}`,
    number: num(m.iid),
    title: str(m.title),
    description: str(m.description),
    state,
    draft: Boolean(m.draft ?? m.work_in_progress),
    sourceBranch: str(m.source_branch),
    targetBranch: str(m.target_branch),
    author: str(author.name) || str(author.username, 'unknown'),
    authorAvatar: str(author.avatar_url) || undefined,
    url: str(m.web_url),
    repoFullName: project,
    providerId: config.id,
    providerKind: config.kind,
    createdAt: str(m.created_at),
    updatedAt: str(m.updated_at, str(m.created_at)),
    conflict: Boolean(m.has_conflicts),
    mergeable: m.has_conflicts === undefined ? null : !m.has_conflicts,
    reviewers: asArray(m.reviewers).map((r) => str(asRecord(r).name)).filter(Boolean),
    labels: asArray(m.labels).map((l) => str(l)).filter(Boolean),
    sourceSha: str(asRecord(m.diff_refs).head_sha) || undefined,
    targetSha: str(asRecord(m.diff_refs).base_sha) || undefined,
  };
}

function mapRepo(raw: unknown): ProviderRepository {
  const r = asRecord(raw);
  const namespace = asRecord(r.namespace);
  return {
    id: String(r.id ?? ''), fullName: str(r.path_with_namespace), name: str(r.name), owner: str(namespace.full_path) || str(namespace.name),
    cloneUrl: str(r.http_url_to_repo), sshUrl: str(r.ssh_url_to_repo) || undefined, webUrl: str(r.web_url),
    defaultBranch: str(r.default_branch) || undefined, private: str(r.visibility) === 'private',
    description: str(r.description) || undefined, avatarUrl: str(r.avatar_url) || str(namespace.avatar_url) || undefined,
  };
}

function mapIssue(raw: unknown, config: ProviderContext['config']): Issue {
  const i = asRecord(raw);
  const assignee = asRecord(asArray(i.assignees)[0]);
  const author = asRecord(i.author);
  const refs = asRecord(i.references);
  const project = str(refs.full).split('#')[0] || str(asRecord(i.project_id));
  const state = str(i.state, 'opened');
  return {
    id: `${config.id}:${str(i.id)}`, key: `#${num(i.iid)}`, number: num(i.iid), title: str(i.title), description: str(i.description),
    status: state, state: state === 'closed' ? 'closed' : 'open', assignee: str(assignee.name) || undefined, author: str(author.name) || undefined,
    labels: asArray(i.labels).map((l) => str(l)).filter(Boolean), url: str(i.web_url), project,
    providerId: config.id, providerKind: config.kind, updatedAt: str(i.updated_at), createdAt: str(i.created_at),
  };
}

export const gitlabAdapter: ProviderAdapter = {
  async test(ctx) {
    const user = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/user`, { headers: headers(ctx) }, 'GitLab');
    return { user: str(user.username) || str(user.name), extra: { userId: String(user.id ?? ''), avatarUrl: str(user.avatar_url) } };
  },

  async listRepositories(ctx) {
    const out: ProviderRepository[] = [];
    for (let page = 1; page <= 5; page += 1) {
      const list = await httpJson<unknown[]>(`${ctx.baseUrl}/projects?membership=true&simple=true&per_page=100&page=${page}&order_by=last_activity_at`, { headers: headers(ctx) }, 'GitLab');
      const arr = asArray(list);
      out.push(...arr.map(mapRepo));
      if (arr.length < 100) break;
    }
    return out;
  },

  async listPullRequests(ctx, opts) {
    const stateMap: Record<string, string> = { open: 'opened', closed: 'closed', merged: 'merged', all: 'all' };
    const state = stateMap[opts.state ?? 'open'] ?? 'opened';
    let list: unknown[];
    if (opts.repoFullName) {
      list = asArray(await httpJson<unknown[]>(`${ctx.baseUrl}/projects/${projectId(opts.repoFullName)}/merge_requests?state=${state}&per_page=100&order_by=updated_at`, { headers: headers(ctx) }, 'GitLab'));
    } else {
      const scope = state === 'opened' ? 'created_by_me' : 'all';
      list = asArray(await httpJson<unknown[]>(`${ctx.baseUrl}/merge_requests?scope=created_by_me&state=${state === 'opened' ? 'opened' : 'all'}&per_page=100`, { headers: headers(ctx) }, 'GitLab').catch(() => []));
      void scope;
    }
    return list.map((m) => {
      const refs = asRecord(asRecord(m).references);
      const project = opts.repoFullName || str(refs.full).split('!')[0] || str(refs.full).split('#')[0];
      return mapMr(m, project, ctx.config);
    }).filter((p) => !opts.search || p.title.toLowerCase().includes(opts.search.toLowerCase()) || p.author.toLowerCase().includes(opts.search.toLowerCase()));
  },

  async getPullRequest(ctx, repoFullName, number) {
    const base = `${ctx.baseUrl}/projects/${projectId(repoFullName)}/merge_requests/${number}`;
    const mr = await httpJson<Record<string, unknown>>(base, { headers: headers(ctx) }, 'GitLab');
    const mapped = mapMr({ ...mr, web_url: str(mr.web_url) }, repoFullName, ctx.config);
    const [notes, commits, approvals, changes] = await Promise.all([
      httpJson<unknown[]>(`${base}/notes?per_page=100&sort=desc`, { headers: headers(ctx) }, 'GitLab').catch((): unknown[] => []),
      httpJson<unknown[]>(`${base}/commits?per_page=100`, { headers: headers(ctx) }, 'GitLab').catch((): unknown[] => []),
      httpJson<Record<string, unknown>>(`${base}/approvals`, { headers: headers(ctx) }, 'GitLab').catch((): Record<string, unknown> => ({})),
      httpJson<Record<string, unknown>>(`${base}/changes`, { headers: headers(ctx) }, 'GitLab').catch((): Record<string, unknown> => ({})),
    ]);
    const comments: PullRequestComment[] = asArray(notes).filter((n) => !asRecord(n).system).map((n) => {
      const o = asRecord(n);
      return { id: String(o.id ?? ''), author: str(asRecord(o.author).name), body: str(o.body), createdAt: str(o.created_at) };
    });
    const reviews: PullRequestReview[] = asArray(approvals.approved_by).map((a, idx) => {
      const u = asRecord(asRecord(a).user);
      return { id: `approval-${idx}`, author: str(u.name), state: 'APPROVED', submittedAt: str(asRecord(a).created_at) || undefined };
    });
    const files: ChangedFileStat[] = asArray(changes.changes).map((c) => {
      const o = asRecord(c);
      const kind = o.new_file ? 'added' : o.deleted_file ? 'deleted' : o.renamed_file ? 'renamed' : 'modified';
      return {
        path: str(o.new_path), origPath: str(o.old_path) || undefined, kind,
        indexStatus: 'M', worktreeStatus: '.', staged: false, unstaged: false, conflicted: false, additions: 0, deletions: 0,
      };
    });
    const details: PullRequestDetails = {
      ...mapped, comments, reviews,
      commits: asArray(commits).map((c) => ({ sha: str(asRecord(c).id), message: str(asRecord(c).title), author: str(asRecord(c).author_name) })),
      files, headSha: str(asRecord(mr.diff_refs).head_sha) || undefined, baseSha: str(asRecord(mr.diff_refs).base_sha) || undefined,
      additions: mapped.additions, deletions: mapped.deletions,
    };
    return details;
  },

  async createPullRequest(ctx, input) {
    if (!input.repoFullName) throw new ProviderError(400, 'GitLab project is required.');
    const title = input.draft && !/^draft:/i.test(input.title) ? `Draft: ${input.title}` : input.title;
    const created = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/projects/${projectId(input.repoFullName)}/merge_requests`, {
      method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify({ source_branch: input.sourceBranch, target_branch: input.targetBranch, title, description: input.description }),
    }, 'GitLab');
    return mapMr(created, input.repoFullName, ctx.config);
  },

  async commentPullRequest(ctx, repoFullName, number, body) {
    const n = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/projects/${projectId(repoFullName)}/merge_requests/${number}/notes`, {
      method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ body }),
    }, 'GitLab');
    return { id: String(n.id ?? ''), author: str(asRecord(n.author).name), body: str(n.body), createdAt: str(n.created_at) };
  },

  async reviewPullRequest(ctx, repoFullName, number, event, body) {
    const base = `${ctx.baseUrl}/projects/${projectId(repoFullName)}/merge_requests/${number}`;
    if (event === 'approve') {
      await httpJson(`${base}/approve`, { method: 'POST', headers: headers(ctx) }, 'GitLab');
      return { id: `approve-${Date.now()}`, author: 'You', state: 'APPROVED', body };
    }
    if (event === 'request-changes') {
      await httpJson(`${base}/unapprove`, { method: 'POST', headers: headers(ctx) }, 'GitLab').catch(() => undefined);
      const note = await httpJson<Record<string, unknown>>(`${base}/notes`, { method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ body: body?.trim() ? `Changes requested:\n\n${body}` : 'Changes requested.' }) }, 'GitLab');
      return { id: String(note.id ?? ''), author: str(asRecord(note.author).name), state: 'CHANGES_REQUESTED', body: body };
    }
    const note = await httpJson<Record<string, unknown>>(`${base}/notes`, { method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ body: body ?? '' }) }, 'GitLab');
    return { id: String(note.id ?? ''), author: str(asRecord(note.author).name), state: 'COMMENTED', body };
  },

  async mergePullRequest(ctx, repoFullName, number, method) {
    const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/projects/${projectId(repoFullName)}/merge_requests/${number}/merge`, {
      method: 'PUT', headers: { ...headers(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify({ squash: method === 'squash', should_remove_source_branch: true, merge_when_pipeline_succeeds: false }),
    }, 'GitLab');
    return { merged: str(res.state) === 'merged' || Boolean(res.merge_commit_sha), message: str(res.message, 'Merge request merged') };
  },

  async listIssues(ctx, opts) {
    let list: unknown[] = [];
    const search = opts.search ? `&search=${encodeURIComponent(opts.search)}` : '';
    if (opts.project) {
      list = asArray(await httpJson<unknown[]>(`${ctx.baseUrl}/projects/${projectId(opts.project)}/issues?state=opened&per_page=100${search}`, { headers: headers(ctx) }, 'GitLab'));
    } else {
      // Global issue listing requires a project path for mapping; use the user's issues endpoint when available.
      const raw = await httpJson<unknown[]>(`${ctx.baseUrl}/issues?scope=created_by_me&state=opened&per_page=100${search}`, { headers: headers(ctx) }, 'GitLab').catch(() => []);
      list = asArray(raw);
    }
    return list.map((i) => mapIssue(i, ctx.config));
  },

  async createIssue(ctx, input) {
    const project = input.repoFullName || input.projectKey;
    if (!project) throw new ProviderError(400, 'Select a GitLab project for the issue.');
    const created = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/projects/${projectId(project)}/issues`, {
      method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: input.title, description: input.description, labels: (input.labels ?? []).join(',') }),
    }, 'GitLab');
    const mapped = mapIssue({ ...created, references: { full: `${project}#${created.iid}` } }, ctx.config);
    return mapped;
  },

  async updateIssueStatus(ctx, issueKey, status, project) {
    if (!project) throw new ProviderError(400, 'Project is required to update a GitLab issue.');
    const iid = issueKey.replace(/^#/, '');
    const closed = /close|done/i.test(status);
    const updated = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/projects/${projectId(project)}/issues/${iid}`, {
      method: 'PUT', headers: { ...headers(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify({ state_event: closed ? 'close' : 'reopen' }),
    }, 'GitLab');
    return mapIssue({ ...updated, references: { full: `${project}#${updated.iid}` } }, ctx.config);
  },
};

export function gitlabContext(config: ProviderContext['config'], token: string): ProviderContext {
  return { config, token, baseUrl: trimSlash(config.baseUrl || 'https://gitlab.com/api/v4') };
}
