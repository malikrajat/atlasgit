import type {
  ChangedFileStat, CreateIssueInput, CreatePullRequestInput, Issue, ProviderRepository, PullRequest, PullRequestComment,
  PullRequestDetails, PullRequestFilters, PullRequestIssueOption, PullRequestLabelOption, PullRequestMilestoneOption,
  PullRequestOptions, PullRequestPage, PullRequestProjectFieldValue, PullRequestReview, PullRequestTeamOption,
} from '../../../shared/types';
import { buildGithubPrQuery, cleanPrFilters, mergePrFilters, parsePrSearchQualifiers } from '../../../shared/prFilters';
import {
  asArray, asRecord, httpJson, num, ProviderError, ProviderContext, splitFullName, str, trimSlash, type ProviderAdapter, type PullRequestListArgs,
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

function firstStr(...values: unknown[]): string {
  for (const value of values) {
    const text = str(value).trim();
    if (text) return text;
  }
  return '';
}

function appendLinkedIssueReferences(body: string, input: CreatePullRequestInput, defaultRepo: string): string {
  const refs: { repo: string; number: number }[] = [];
  const add = (item: unknown): void => {
    const record = item && typeof item === 'object' ? asRecord(item) : null;
    let repo = defaultRepo;
    let number = 0;
    if (typeof item === 'number') number = item;
    else if (typeof item === 'string') {
      const raw = item.trim();
      const hash = raw.lastIndexOf('#');
      if (hash > 0) {
        repo = raw.slice(0, hash).trim() || defaultRepo;
        number = Number(raw.slice(hash + 1));
      } else number = Number(raw.replace(/^#/, ''));
    } else if (record) {
      repo = str(record.repoFullName) || str(record.repo) || defaultRepo;
      number = num(record.number) || num(record.issueNumber);
    }
    if (!Number.isInteger(number) || number <= 0) return;
    if (!refs.some((x) => x.number === number && x.repo.toLowerCase() === repo.toLowerCase())) refs.push({ repo, number });
  };
  for (const item of input.linkedIssues ?? []) add(item);
  if (input.linkedIssue !== undefined && input.linkedIssue !== null) add(input.linkedIssue);
  let out = body;
  const lower = out.toLowerCase();
  for (const ref of refs) {
    const sameRepo = !ref.repo || ref.repo.toLowerCase() === defaultRepo.toLowerCase();
    const reference = sameRepo ? `#${ref.number}` : `${ref.repo}#${ref.number}`;
    const refLower = reference.toLowerCase();
    if (lower.includes(`closes ${refLower}`) || lower.includes(`fixes ${refLower}`) || lower.includes(`resolves ${refLower}`)) continue;
    if (out.trim()) out += '\n\n';
    out += `Closes ${reference}`;
  }
  return out;
}

async function githubFileText(ctx: ProviderContext, owner: string, repo: string, path: string): Promise<string | null> {
  const encoded = path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  try {
    const res = await fetch(`${ctx.baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encoded}`, { headers: headers(ctx) });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text) return null;
    try {
      const parsed = JSON.parse(text) as unknown;
      if (typeof parsed === 'string') return parsed;
      const content = str(asRecord(parsed).content);
      if (content) {
        try { return Buffer.from(content.replace(/\s/g, ''), 'base64').toString('utf8'); }
        catch { return content; }
      }
    } catch {
      return text;
    }
  } catch {
    return null;
  }
  return null;
}

function parseCodeowners(text: string): PullRequestOptions['suggestedReviewers'] {
  const out: NonNullable<PullRequestOptions['suggestedReviewers']> = [];
  const seen = new Set<string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    if (!line) continue;
    const parts = line.split(/\s+/).filter(Boolean);
    const pattern = parts.shift() ?? '';
    for (const rawOwner of parts) {
      const owner = rawOwner.replace(/^\(/, '').replace(/[),]+$/, '');
      let entry: { kind: string; login?: string; team?: string; teamOwner?: string; email?: string } | null = null;
      if (owner.startsWith('@')) {
        const rest = owner.slice(1);
        const [org, team] = rest.split('/');
        if (team) entry = { kind: 'team', team, teamOwner: org };
        else entry = { kind: 'user', login: rest };
      } else if (owner.includes('@') && owner.includes('.')) {
        entry = { kind: 'email', email: owner };
      }
      if (!entry) continue;
      const key = `${entry.kind}:${entry.teamOwner ?? ''}:${entry.login ?? entry.team ?? entry.email ?? ''}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...entry, pattern, source: 'CODEOWNERS' });
    }
  }
  return out;
}

function mapMilestone(raw: unknown): PullRequestMilestoneOption {
  const m = asRecord(raw);
  return {
    number: num(m.number ?? m.id),
    title: str(m.title),
    state: str(m.state) || undefined,
    description: str(m.description) || undefined,
    dueOn: str(m.due_on ?? m.due_date) || undefined,
  };
}

function mapLabel(raw: unknown): PullRequestLabelOption {
  const l = asRecord(raw);
  return { name: str(l.name), color: str(l.color) || undefined, description: str(l.description) || undefined };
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
  const labels = asArray(p.labels).map((l) => (typeof l === 'string' ? l : str(asRecord(l).name))).filter(Boolean);
  const requestedReviewers = asArray(p.requested_reviewers).map((r) => str(asRecord(r).login)).filter(Boolean);
  const reviewers = [...new Set([
    ...requestedReviewers,
    ...asArray(p.reviewers).map((r) => str(asRecord(r).login)),
  ].filter(Boolean))];
  const assignees = asArray(p.assignees).map((a) => str(asRecord(a).login)).filter(Boolean);
  const milestone = p.milestone && typeof p.milestone === 'object'
    ? str(asRecord(p.milestone).title)
    : str(p.milestone);
  const commentsCount = num(p.comments) || num(p.comments_count) || num(p.review_comments) || 0;
  const reactionsCount = num(asRecord(p.reactions).total_count) || num(p.reactions_count) || 0;
  const autoMerge = (Boolean(p.auto_merge) && typeof p.auto_merge === 'object') || p.auto_merge === true || p.autoMerge === true;
  const inMergeQueue = p.in_merge_queue === true
    || p.isInMergeQueue === true
    || p.inMergeQueue === true
    || p.mergeQueue === true
    || (p.merge_queue_entry !== undefined && p.merge_queue_entry !== null)
    || (p.mergeQueueEntry !== undefined && p.mergeQueueEntry !== null)
    || str(p.mergeable_state).toLowerCase() === 'queued';
  const reviewStatus = firstStr(p.reviewDecision, p.review_decision, p.reviewStatus, p.review_status);
  const reviewRequested = p.reviewRequested === true || p.review_requested === true || requestedReviewers.length > 0;
  const baseBranch = str(base.ref) || str(asRecord(p.baseRef).ref);
  const sourceBranch = str(head.ref) || str(asRecord(p.headRef).ref);
  return {
    id: `${config.id}:${repoFullName}#${num(p.number)}`,
    number: num(p.number),
    title: str(p.title),
    description: str(p.body),
    state,
    draft: Boolean(p.draft),
    sourceBranch,
    targetBranch: baseBranch,
    baseBranch,
    headBranch: sourceBranch,
    author: str(user.login) || str(user.name, 'unknown'),
    authorAvatar: str(user.avatar_url) || undefined,
    url: str(p.html_url),
    repoFullName: str(repo.full_name) || repoFullName,
    providerId: config.id,
    providerKind: config.kind,
    createdAt: str(p.created_at),
    updatedAt: str(p.updated_at, str(p.created_at)),
    mergedAt: firstStr(p.merged_at, asRecord(p.pull_request).merged_at) || undefined,
    closedAt: str(p.closed_at) || undefined,
    mergeable: typeof p.mergeable === 'boolean' ? p.mergeable : null,
    conflict: p.mergeable === false,
    additions: typeof p.additions === 'number' ? p.additions : undefined,
    deletions: typeof p.deletions === 'number' ? p.deletions : undefined,
    changedFiles: typeof p.changed_files === 'number' ? p.changed_files : undefined,
    reviewers,
    requestedReviewers,
    labels,
    assignees,
    milestone: milestone || undefined,
    commentsCount,
    reactionsCount,
    reviewStatus: reviewStatus || undefined,
    reviewRequested,
    autoMerge,
    inMergeQueue,
    mergeQueue: inMergeQueue,
    checksStatus: firstStr(p.checksStatus, p.statusCheck) || undefined,
    nodeId: str(p.node_id) || undefined,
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

  async listPullRequestsPage(ctx, opts: PullRequestListArgs): Promise<PullRequestPage> {
    const perPage = Math.min(100, Math.max(1, opts.perPage ?? 100));
    const page = Math.max(1, opts.page ?? 1);
    const state = opts.state ?? 'open';
    const sort = opts.sort ?? 'updated';
    const direction = opts.direction ?? (sort === 'long-running' ? 'asc' : 'desc');
    const parsed = parsePrSearchQualifiers(opts.search ?? '');
    const flatFilters: PullRequestFilters = {
      author: typeof opts.author === 'string' ? opts.author : undefined,
      assignee: typeof opts.assignee === 'string' ? opts.assignee : undefined,
      reviewer: typeof opts.reviewer === 'string' ? opts.reviewer : undefined,
      label: typeof opts.label === 'string' ? opts.label : undefined,
      milestone: typeof opts.milestone === 'string' ? opts.milestone : undefined,
      baseBranch: typeof opts.baseBranch === 'string' ? opts.baseBranch : undefined,
      headBranch: typeof opts.headBranch === 'string' ? opts.headBranch : undefined,
      draft: typeof opts.draft === 'boolean' ? opts.draft : undefined,
      reviewStatus: typeof opts.reviewStatus === 'string' ? opts.reviewStatus : undefined,
      reviewRequested: typeof opts.reviewRequested === 'boolean' || typeof opts.reviewRequested === 'string' ? opts.reviewRequested : undefined,
      status: typeof opts.status === 'string' ? opts.status : undefined,
    };
    const mergedInput = cleanPrFilters({ ...flatFilters, ...(opts.filters ?? {}) });
    const effectiveFilters = mergePrFilters(mergedInput, parsed.filters);
    const hasFilters = Object.keys(effectiveFilters).length > 0;
    const repo = opts.repoFullName?.trim() ?? '';
    const needsSearch = !repo
      || Boolean((opts.search ?? '').trim())
      || hasFilters
      || state === 'merged'
      || sort === 'comments'
      || sort === 'title';

    if (!needsSearch) {
      const { owner, repo: repoName } = splitFullName(repo);
      const ghState = state === 'all' ? 'all' : state === 'closed' ? 'closed' : 'open';
      const restSort = sort === 'created' ? 'created' : sort === 'popularity' ? 'popularity' : sort === 'long-running' ? 'long-running' : 'updated';
      const params = new URLSearchParams({
        state: ghState,
        per_page: String(perPage),
        page: String(page),
        sort: restSort,
        direction,
      });
      if (effectiveFilters.baseBranch) params.set('base', effectiveFilters.baseBranch);
      if (effectiveFilters.headBranch) params.set('head', effectiveFilters.headBranch);
      const list = await httpJson<unknown[]>(`${ctx.baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/pulls?${params}`, { headers: headers(ctx) }, 'GitHub');
      const items = asArray(list).map((p) => mapPr(p, repo, ctx.config));
      return { items, page, perPage, hasMore: asArray(list).length >= perPage };
    }

    const q = buildGithubPrQuery({
      state,
      search: opts.search,
      filters: mergedInput,
      repoFullName: repo || undefined,
      crossRepo: !repo,
    });
    const params = new URLSearchParams({ q, per_page: String(perPage), page: String(page) });
    const searchSort = sort === 'created' ? 'created' : sort === 'comments' ? 'comments' : sort === 'popularity' ? 'reactions' : sort === 'long-running' ? 'created' : sort === 'title' ? '' : 'updated';
    if (searchSort) {
      params.set('sort', searchSort);
      params.set('order', direction);
    }
    const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/search/issues?${params}`, { headers: headers(ctx) }, 'GitHub');
    const rawItems = asArray(res.items);
    const out: PullRequest[] = [];
    for (const raw of rawItems) {
      const i = asRecord(raw);
      const repoUrl = str(i.repository_url);
      const repoFull = (repoUrl.includes('/repos/') ? repoUrl.split('/repos/')[1] : repo) || repo;
      const number = num(i.number);
      const detail = number > 0 && repoFull
        ? await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repos/${repoFull}/pulls/${number}`, { headers: headers(ctx) }, 'GitHub').catch(() => ({}))
        : {};
      const merged: Record<string, unknown> = { ...(detail as Record<string, unknown>) };
      for (const [key, value] of Object.entries(i)) {
        if (merged[key] === undefined || merged[key] === null) merged[key] = value;
      }
      merged.repository = { full_name: repoFull };
      out.push(mapPr(merged, repoFull, ctx.config));
    }
    const total = typeof res.total_count === 'number' ? res.total_count : undefined;
    return {
      items: out,
      page,
      perPage,
      hasMore: total !== undefined ? total > page * perPage : rawItems.length >= perPage,
      total,
    };
  },

  async listPullRequests(ctx, opts) {
    return (await this.listPullRequestsPage!(ctx, opts)).items;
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

  async getPullRequestOptions(ctx, repoFullName): Promise<PullRequestOptions> {
    const { owner, repo } = splitFullName(repoFullName);
    const baseRepo = `${ctx.baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const getList = async (url: string): Promise<unknown[]> => {
      try { return asArray(await httpJson<unknown>(url, { headers: headers(ctx) }, 'GitHub')); } catch { return []; }
    };
    const [assignees, collaborators, teamsRepo, teamsOrg, labelsRaw, milestonesRaw, issuesRaw] = await Promise.all([
      getList(`${baseRepo}/assignees?per_page=100`),
      getList(`${baseRepo}/collaborators?per_page=100&affiliation=all`),
      getList(`${baseRepo}/teams?per_page=100`),
      getList(`${ctx.baseUrl}/orgs/${encodeURIComponent(owner)}/teams?per_page=100`),
      getList(`${baseRepo}/labels?per_page=100`),
      getList(`${baseRepo}/milestones?state=open&per_page=100`),
      getList(`${baseRepo}/issues?state=open&per_page=100&sort=updated`),
    ]);
    const usersByLogin = new Map<string, PullRequestOptions['users'][number]>();
    for (const u of [...assignees, ...collaborators]) {
      const rec = asRecord(u);
      const login = str(rec.login);
      if (!login || usersByLogin.has(login)) continue;
      usersByLogin.set(login, { login, name: str(rec.name) || login, avatarUrl: str(rec.avatar_url) || undefined });
    }
    const teamsBySlug = new Map<string, PullRequestTeamOption>();
    for (const t of [...teamsRepo, ...teamsOrg]) {
      const rec = asRecord(t);
      const slug = str(rec.slug);
      if (!slug || teamsBySlug.has(slug)) continue;
      teamsBySlug.set(slug, {
        slug, name: str(rec.name) || undefined, description: str(rec.description) || undefined,
        id: str(rec.id) || undefined, org: str(asRecord(rec.organization).login) || owner,
        avatarUrl: str(asRecord(rec.organization).avatar_url) || undefined,
      });
    }
    const labels = labelsRaw.map(mapLabel).filter((l) => l.name);
    const milestones = milestonesRaw.map(mapMilestone).filter((m) => m.number > 0);
    const issues: PullRequestIssueOption[] = issuesRaw.filter((i) => !asRecord(i).pull_request).map((i) => {
      const rec = asRecord(i);
      return { number: num(rec.number), title: str(rec.title), repoFullName, url: str(rec.html_url) || undefined, state: str(rec.state) || undefined };
    }).filter((i) => i.number > 0);

    const projects: PullRequestOptions['projects'] = [];
    const gql = 'query($owner:String!,$repo:String!){repository(owner:$owner,name:$repo){projectsV2(first:50){nodes{id title number closed fields(first:50){nodes{... on ProjectV2Field{id name dataType} ... on ProjectV2SingleSelectField{id name dataType options{id name}} ... on ProjectV2IterationField{id name dataType configuration{iterations{id title startDate duration}}}}}}}}}';
    try {
      const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/graphql`, {
        method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: gql, variables: { owner, repo } }),
      }, 'GitHub');
      const nodes = asArray(asRecord(asRecord(asRecord(asRecord(res.data).repository).projectsV2)).nodes);
      for (const p of nodes) {
        const rec = asRecord(p);
        if (rec.closed === true) continue;
        const id = str(rec.id);
        const title = str(rec.title);
        if (!id || !title) continue;
        const fields: NonNullable<PullRequestOptions['projects'][number]['fields']> = [];
        for (const fRaw of asArray(asRecord(rec.fields).nodes)) {
          const f = asRecord(fRaw);
          const fid = str(f.id);
          const fname = str(f.name);
          if (!fid || !fname) continue;
          const options = asArray(f.options).map((o) => ({ id: str(asRecord(o).id), name: str(asRecord(o).name) })).filter((o) => o.id);
          const iterations = asArray(asRecord(asRecord(f.configuration).iterations)).map((it) => ({
            id: str(asRecord(it).id), title: str(asRecord(it).title) || undefined, startDate: str(asRecord(it).startDate) || undefined,
          })).filter((it) => it.id);
          fields.push({ id: fid, name: fname, dataType: str(f.dataType) || undefined, options: options.length ? options : undefined, iterations: iterations.length ? iterations : undefined });
        }
        projects.push({ id, name: title, number: num(rec.number) || undefined, kind: 'v2', fields });
      }
    } catch { /* project permission unavailable */ }
    try {
      const list = asArray(await httpJson<unknown>(`${baseRepo}/projects?state=open&per_page=100`, { headers: { ...headers(ctx), Accept: 'application/vnd.github.inertia-preview+json' } }, 'GitHub'));
      for (const pRaw of list) {
        const p = asRecord(pRaw);
        const id = str(p.id);
        const name = str(p.name);
        if (!id || !name) continue;
        const columnsUrl = str(p.columns_url);
        let columns: { id: string; name: string }[] = [];
        if (columnsUrl) {
          try {
            columns = asArray(await httpJson<unknown>(`${columnsUrl}?per_page=100`, { headers: headers(ctx) }, 'GitHub')).map((c) => ({
              id: str(asRecord(c).id), name: str(asRecord(c).name),
            })).filter((c) => c.id);
          } catch { /* ignore */ }
        }
        const defaultColumn = columns.find((c) => /^(todo|to do|open)$/i.test(c.name) || /backlog/i.test(c.name)) ?? columns[0];
        if (!defaultColumn) continue;
        projects.push({ id, name, number: num(p.number) || undefined, kind: 'classic', columnId: defaultColumn.id, columns });
      }
    } catch { /* ignore */ }

    const templates: NonNullable<PullRequestOptions['templates']> = [];
    const seenTemplates = new Set<string>();
    for (const path of ['.github/pull_request_template.md', '.github/PULL_REQUEST_TEMPLATE.md', 'docs/pull_request_template.md', 'docs/PULL_REQUEST_TEMPLATE.md', 'pull_request_template.md', 'PULL_REQUEST_TEMPLATE.md']) {
      const body = await githubFileText(ctx, owner, repo, path);
      if (body === null) continue;
      const key = path.toLowerCase();
      if (seenTemplates.has(key)) continue;
      seenTemplates.add(key);
      templates.push({ name: path.split('/').pop() ?? path, path, body });
    }
    let codeownersText: string | null = null;
    for (const path of ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS']) {
      codeownersText = await githubFileText(ctx, owner, repo, path);
      if (codeownersText !== null) break;
    }
    const suggestedReviewers = codeownersText ? parseCodeowners(codeownersText) : [];
    return {
      users: [...usersByLogin.values()], labels, milestones, issues,
      teams: [...teamsBySlug.values()], projects, templates, suggestedReviewers,
    };
  },

  async createLabel(ctx, opts): Promise<PullRequestLabelOption> {
    const { owner, repo } = splitFullName(opts.repoFullName);
    const rawColor = (opts.color ?? '').trim().replace(/^#/, '');
    const color = /^[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : 'ededed';
    const created = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/labels`, {
      method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: opts.name, color, description: opts.description || undefined }),
    }, 'GitHub');
    return mapLabel(created);
  },

  async saveMilestone(ctx, opts): Promise<PullRequestMilestoneOption> {
    const { owner, repo } = splitFullName(opts.repoFullName);
    const base = `${ctx.baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/milestones`;
    const body: Record<string, unknown> = { title: opts.title };
    if (opts.description) body.description = opts.description;
    if (opts.dueOn) body.due_on = opts.dueOn;
    let saved: Record<string, unknown>;
    if (opts.number) {
      if (opts.state === 'open' || opts.state === 'closed') body.state = opts.state;
      saved = await httpJson<Record<string, unknown>>(`${base}/${opts.number}`, {
        method: 'PATCH', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }, 'GitHub');
    } else {
      body.state = 'open';
      saved = await httpJson<Record<string, unknown>>(base, {
        method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }, 'GitHub');
    }
    return mapMilestone(saved);
  },

  async searchPullRequestIssues(ctx, opts): Promise<PullRequestIssueOption[]> {
    const repo = (opts.repoFullName ?? '').trim();
    const query = (opts.query ?? '').trim();
    if (query.includes('#')) {
      const hash = query.lastIndexOf('#');
      const issueRepo = query.slice(0, hash).trim() || repo;
      const number = Number(query.slice(hash + 1).trim());
      if (issueRepo && Number.isInteger(number) && number > 0) {
        const { owner, repo: r } = splitFullName(issueRepo);
        try {
          const issue = asRecord(await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/repos/${owner}/${r}/issues/${number}`, { headers: headers(ctx) }, 'GitHub'));
          if (!issue.pull_request) return [{ number, title: str(issue.title), repoFullName: issueRepo, url: str(issue.html_url) || undefined, state: str(issue.state) || undefined }];
        } catch { /* fall through */ }
        return [];
      }
    }
    const q = query ? `is:issue is:open ${query}` : repo ? `is:issue is:open repo:${repo}` : 'is:issue is:open';
    const res = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/search/issues?q=${encodeURIComponent(q)}&per_page=50&sort=updated`, { headers: headers(ctx) }, 'GitHub');
    const out: PullRequestIssueOption[] = [];
    for (const raw of asArray(res.items)) {
      const item = asRecord(raw);
      if (item.pull_request) continue;
      const repoUrl = str(item.repository_url);
      const full = repoUrl.includes('/repos/') ? repoUrl.split('/repos/')[1] : repo;
      const number = num(item.number);
      if (number <= 0) continue;
      out.push({ number, title: str(item.title), repoFullName: full, url: str(item.html_url) || undefined, state: str(item.state) || undefined });
    }
    return out;
  },

  async createPullRequest(ctx, input) {
    const { owner, repo } = splitFullName(input.repoFullName);
    const baseRepo = `${ctx.baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const headRepo = (input.headRepo ?? '').trim();
    let head = input.sourceBranch;
    if (headRepo && !head.includes(':')) {
      const forkOwner = headRepo.split('/')[0]?.trim();
      if (forkOwner) head = `${forkOwner}:${input.sourceBranch}`;
    }
    const bodyText = appendLinkedIssueReferences(input.description, input, input.repoFullName);
    const createBody: Record<string, unknown> = {
      title: input.title, body: bodyText, head, base: input.targetBranch,
      draft: Boolean(input.draft), maintainer_can_modify: input.maintainerCanModify ?? true,
    };
    if (headRepo) createBody.head_repo = headRepo;
    const created = await httpJson<Record<string, unknown>>(`${baseRepo}/pulls`, {
      method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify(createBody),
    }, 'GitHub');
    const number = num(created.number);
    const reviewers = input.reviewers ?? [];
    const teamReviewers = input.teamReviewers ?? [];
    if (reviewers.length || teamReviewers.length) {
      const payload: Record<string, unknown> = {};
      if (reviewers.length) payload.reviewers = reviewers;
      if (teamReviewers.length) payload.team_reviewers = teamReviewers;
      await httpJson(`${baseRepo}/pulls/${number}/requested_reviewers`, {
        method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      }, 'GitHub').catch(() => undefined);
    }
    if (input.assignees?.length) {
      await httpJson(`${baseRepo}/issues/${number}/assignees`, {
        method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ assignees: input.assignees }),
      }, 'GitHub').catch(() => undefined);
    }
    if (input.labels?.length) {
      await httpJson(`${baseRepo}/issues/${number}/labels`, {
        method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ labels: input.labels }),
      }, 'GitHub').catch(() => undefined);
    }
    if (input.milestone) {
      await httpJson(`${baseRepo}/issues/${number}`, {
        method: 'PATCH', headers: { ...headers(ctx), 'Content-Type': 'application/json' }, body: JSON.stringify({ milestone: input.milestone }),
      }, 'GitHub').catch(() => undefined);
    }
    for (const project of input.projects ?? []) {
      if (project.kind === 'v2' || project.id.startsWith('PVT_')) {
        const contentId = str(created.node_id);
        if (!project.id || !contentId) continue;
        try {
          const added = await httpJson<Record<string, unknown>>(`${ctx.baseUrl}/graphql`, {
            method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' },
            body: JSON.stringify({
              query: 'mutation($project:ID!,$content:ID!){addProjectV2ItemById(input:{projectId:$project,contentId:$content}){item{id}}}',
              variables: { project: project.id, content: contentId },
            }),
          }, 'GitHub');
          const itemId = str(asRecord(asRecord(asRecord(asRecord(added.data).addProjectV2ItemById).item)).id);
          if (!itemId) continue;
          for (const fv of project.fieldValues ?? []) {
            if (!fv.fieldId) continue;
            const value: Record<string, unknown> = {};
            if (fv.optionId) value.singleSelectOptionId = fv.optionId;
            else if (fv.iterationId) value.iterationId = fv.iterationId;
            else if (fv.text) value.text = fv.text;
            else if (fv.number !== undefined) value.number = fv.number;
            else if (fv.date) value.date = fv.date;
            if (!Object.keys(value).length) continue;
            await httpJson(`${ctx.baseUrl}/graphql`, {
              method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' },
              body: JSON.stringify({
                query: 'mutation($project:ID!,$item:ID!,$field:ID!,$value:ProjectV2FieldValue!){updateProjectV2ItemFieldValue(input:{projectId:$project,itemId:$item,fieldId:$field,value:$value}){projectV2Item{id}}}',
                variables: { project: project.id, item: itemId, field: fv.fieldId, value },
              }),
            }, 'GitHub').catch(() => undefined);
          }
        } catch { /* ignore */ }
      } else if (project.columnId) {
        await httpJson(`${ctx.baseUrl}/projects/columns/${encodeURIComponent(project.columnId)}/cards`, {
          method: 'POST', headers: { ...headers(ctx), 'Content-Type': 'application/json' },
          body: JSON.stringify({ content_id: created.id, content_type: 'PullRequest' }),
        }, 'GitHub').catch(() => undefined);
      }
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
