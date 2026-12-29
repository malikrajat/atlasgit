import type {
  PullRequest, PullRequestFilters, PullRequestListOptions, PullRequestSort,
} from './types';

export const PR_SORT_OPTIONS: { value: PullRequestSort; label: string }[] = [
  { value: 'updated', label: 'Recently updated' },
  { value: 'created', label: 'Newest' },
  { value: 'comments', label: 'Most comments' },
  { value: 'long-running', label: 'Long-running' },
  { value: 'popularity', label: 'Popularity' },
  { value: 'title', label: 'Title' },
];

const KNOWN_GITHUB_QUALIFIERS = new Set([
  'is', 'draft', 'author', 'assignee', 'reviewer', 'reviewed-by', 'review-requested', 'user-review-requested',
  'label', 'milestone', 'base', 'base-branch', 'head', 'head-branch', 'review', 'status', 'project', 'projects',
  'repo', 'org', 'user', 'team', 'involves', 'mentions', 'type', 'language', 'comments', 'reactions', 'created',
  'updated', 'closed', 'merged', 'linked', 'no', 'in', 'sort', 'subject', 'app', 'commenter', 'assignee',
]);

export function emptyPrFilters(): PullRequestFilters {
  return {};
}

export function cleanPrFilters(input: PullRequestFilters | null | undefined): PullRequestFilters {
  const out: PullRequestFilters = {};
  if (!input) return out;
  for (const key of ['author', 'assignee', 'reviewer', 'label', 'milestone', 'baseBranch', 'headBranch', 'reviewStatus', 'status'] as const) {
    const value = input[key];
    if (typeof value === 'string' && value.trim()) out[key] = value.trim();
  }
  if (typeof input.draft === 'boolean') out.draft = input.draft;
  if (typeof input.reviewRequested === 'boolean') {
    if (input.reviewRequested) out.reviewRequested = true;
  } else if (typeof input.reviewRequested === 'string' && input.reviewRequested.trim()) {
    out.reviewRequested = input.reviewRequested.trim();
  }
  return out;
}

export function prFilterCount(filters: PullRequestFilters | null | undefined): number {
  return Object.keys(cleanPrFilters(filters)).length;
}

export function normalizeReviewStatus(value: string | undefined | null): string {
  const v = (value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!v) return '';
  if (v === 'any' || v === 'all') return 'any';
  if (v === 'required' || v === 'review_required' || v === 'review required') return 'required';
  if (v === 'approved' || v === 'approve') return 'approved';
  if (v === 'changes_requested' || v === 'changes' || v === 'requested_changes' || v === 'changes_requested_by_reviewer') return 'changes_requested';
  if (v === 'none' || v === 'no_reviews' || v === 'not_reviewed') return 'none';
  return v;
}

function stripQuotes(value: string): string {
  const t = value.trim();
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    return t.slice(1, -1);
  }
  return t;
}

function tokenizeSearch(search: string): { token: string; quoted: boolean }[] {
  const out: { token: string; quoted: boolean }[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let leadingQuote = false;
  const flush = (): void => {
    const t = current.trim();
    if (t) out.push({ token: t, quoted: leadingQuote });
    current = '';
    leadingQuote = false;
  };
  for (const ch of search) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (!current) leadingQuote = true;
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      flush();
      continue;
    }
    current += ch;
  }
  flush();
  return out;
}

export interface ParsedPrSearch {
  filters: PullRequestFilters;
  freeText: string;
  tokens: string[];
  hasQualifier: boolean;
  scopeDefined: boolean;
}

export function parsePrSearchQualifiers(search: string): ParsedPrSearch {
  const filters: PullRequestFilters = {};
  const free: string[] = [];
  let hasQualifier = false;
  let scopeDefined = false;
  for (const { token, quoted } of tokenizeSearch(search ?? '')) {
    const negated = !quoted && token.startsWith('-') && token.length > 1;
    const body = negated ? token.slice(1) : token;
    const colon = body.indexOf(':');
    if (colon > 0 && !quoted) {
      const key = body.slice(0, colon).toLowerCase();
      const rawValue = body.slice(colon + 1).trim();
      const value = stripQuotes(rawValue);
      const known = KNOWN_GITHUB_QUALIFIERS.has(key);
      if (known) hasQualifier = true;
      if (['repo', 'org', 'user', 'team', 'involves', 'mentions', 'review-requested', 'user-review-requested', 'reviewed-by'].includes(key)) {
        scopeDefined = true;
      }
      if (known) {
        const lower = value.toLowerCase();
        switch (key) {
          case 'is':
            if (lower === 'draft') filters.draft = !negated;
            break;
          case 'draft':
            if (/[:\s]/.test(value)) break;
            if (lower === 'true' || lower === 'yes' || lower === '1') filters.draft = !negated;
            else if (lower === 'false' || lower === 'no' || lower === '0') filters.draft = negated;
            break;
          case 'author':
            if (!negated && value) filters.author = value;
            break;
          case 'assignee':
            if (!negated && value) filters.assignee = value;
            break;
          case 'reviewer':
          case 'reviewed-by':
            if (!negated && value) filters.reviewer = value;
            break;
          case 'review-requested':
          case 'user-review-requested':
            if (!negated && value) filters.reviewRequested = value;
            break;
          case 'label':
            if (!negated && value) filters.label = value;
            break;
          case 'milestone':
            if (!negated && value) filters.milestone = value;
            break;
          case 'base':
          case 'base-branch':
            if (!negated && value) filters.baseBranch = value;
            break;
          case 'head':
          case 'head-branch':
            if (!negated && value) filters.headBranch = value;
            break;
          case 'review':
            if (!negated && value) filters.reviewStatus = normalizeReviewStatus(value);
            break;
          case 'status':
            if (!negated && value) filters.status = value;
            break;
          default:
            break;
        }
      }
      continue;
    }
    if (body && !negated) free.push(body);
  }
  return { filters, freeText: free.join(' '), tokens: free, hasQualifier, scopeDefined };
}

export function mergePrFilters(filters: PullRequestFilters | null | undefined, parsed: PullRequestFilters): PullRequestFilters {
  const base = cleanPrFilters(filters);
  const out: PullRequestFilters = { ...parsed, ...base };
  if (base.draft === undefined && parsed.draft !== undefined) out.draft = parsed.draft;
  if (base.reviewRequested === undefined && parsed.reviewRequested !== undefined) out.reviewRequested = parsed.reviewRequested;
  if (!base.reviewStatus && parsed.reviewStatus) out.reviewStatus = parsed.reviewStatus;
  return cleanPrFilters(out);
}

function quoteQualifier(value: string): string {
  const v = value.trim();
  if (!v) return '';
  if (/[\s"()]/.test(v)) return `"${v.replace(/"/g, '\\"')}"`;
  return v;
}

export function githubPrFilterQualifiers(filters: PullRequestFilters | null | undefined): string[] {
  const f = cleanPrFilters(filters);
  const parts: string[] = [];
  const push = (key: string, value: string): void => {
    const q = quoteQualifier(value);
    if (q) parts.push(`${key}:${q}`);
  };
  if (f.author) push('author', f.author.replace(/^@/, ''));
  if (f.assignee) {
    const a = f.assignee.toLowerCase();
    if (a === 'none' || a === 'no' || a === 'unassigned') parts.push('no:assignee');
    else push('assignee', f.assignee.replace(/^@/, ''));
  }
  if (f.reviewer) push('reviewed-by', f.reviewer.replace(/^@/, ''));
  if (f.label) {
    for (const label of f.label.split(',').map((x) => x.trim()).filter(Boolean)) push('label', label);
  }
  if (f.milestone) {
    const m = f.milestone.toLowerCase();
    if (m === 'none' || m === 'no' || m === 'unmilestoned') parts.push('no:milestone');
    else push('milestone', f.milestone);
  }
  if (f.baseBranch) push('base', f.baseBranch);
  if (f.headBranch) push('head', f.headBranch);
  if (f.draft === true) parts.push('is:draft');
  else if (f.draft === false) parts.push('-is:draft');
  if (f.reviewStatus) {
    const status = normalizeReviewStatus(f.reviewStatus);
    if (status && status !== 'any') parts.push(`review:${status}`);
  }
  if (f.reviewRequested) {
    const who = typeof f.reviewRequested === 'string' ? f.reviewRequested.trim() : '@me';
    push('review-requested', who || '@me');
  }
  if (f.status) push('status', f.status);
  return parts;
}

export function buildGithubPrQuery(opts: {
  state?: string;
  search?: string;
  filters?: PullRequestFilters;
  repoFullName?: string;
  crossRepo?: boolean;
}): string {
  const parts = ['is:pr'];
  const repo = opts.repoFullName?.trim();
  if (repo) parts.push(`repo:${repo}`);
  const state = opts.state ?? 'open';
  if (state === 'open') parts.push('is:open');
  else if (state === 'closed') parts.push('is:closed');
  else if (state === 'merged') parts.push('is:merged');
  const rawSearch = (opts.search ?? '').trim();
  const parsed = parsePrSearchQualifiers(rawSearch);
  const filters = cleanPrFilters(opts.filters);
  if (opts.crossRepo && !repo && !parsed.scopeDefined) parts.push('involves:@me');
  parts.push(...githubPrFilterQualifiers(filters));
  if (rawSearch) parts.push(rawSearch);
  return parts.join(' ');
}

function dateMs(value: string | undefined): number {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : 0;
}

function matchesUser(list: string[] | undefined, wanted: string): boolean {
  const target = wanted.trim().replace(/^@/, '').toLowerCase();
  if (!target) return true;
  return (list ?? []).some((x) => x.trim().replace(/^@/, '').toLowerCase() === target);
}

export function matchesPrFilters(pr: PullRequest, filtersInput: PullRequestFilters | null | undefined, freeText = ''): boolean {
  const f = cleanPrFilters(filtersInput);
  if (f.author) {
    const wanted = f.author.replace(/^@/, '').toLowerCase();
    if ((pr.author ?? '').replace(/^@/, '').toLowerCase() !== wanted) return false;
  }
  if (f.assignee) {
    if (!matchesUser(pr.assignees, f.assignee)) return false;
  }
  if (f.reviewer) {
    const all = [...(pr.reviewers ?? []), ...(pr.requestedReviewers ?? [])];
    if (!matchesUser(all, f.reviewer)) return false;
  }
  if (f.label) {
    const wantedLabels = f.label.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    const labels = (pr.labels ?? []).map((x) => x.toLowerCase());
    if (!wantedLabels.every((l) => labels.includes(l))) return false;
  }
  if (f.milestone) {
    if ((pr.milestone ?? '').trim().toLowerCase() !== f.milestone.trim().toLowerCase()) return false;
  }
  if (f.baseBranch) {
    const base = pr.baseBranch ?? pr.targetBranch ?? '';
    if (base.toLowerCase() !== f.baseBranch.trim().toLowerCase()) return false;
  }
  if (f.headBranch) {
    const head = pr.headBranch ?? pr.sourceBranch ?? '';
    if (head.toLowerCase() !== f.headBranch.trim().toLowerCase()) return false;
  }
  if (typeof f.draft === 'boolean') {
    if (Boolean(pr.draft) !== f.draft) return false;
  }
  if (f.reviewStatus) {
    const wanted = normalizeReviewStatus(f.reviewStatus);
    if (wanted && wanted !== 'any') {
      const status = (pr.reviewStatus ?? '').toLowerCase().replace(/[\s-]+/g, '_');
      if (wanted === 'required') {
        const ok = status.includes('required') || (Boolean(pr.reviewRequested) && !status.includes('approved') && !status.includes('changes'));
        if (!ok) return false;
      } else if (wanted === 'approved') {
        if (!status.includes('approved')) return false;
      } else if (wanted === 'changes_requested') {
        if (!status.includes('changes')) return false;
      } else if (wanted === 'none') {
        const requested = Boolean(pr.reviewRequested) || (pr.requestedReviewers?.length ?? 0) > 0;
        if (requested || (status && status !== 'none')) return false;
      }
    }
  }
  if (f.reviewRequested) {
    const requestedUsers = [...(pr.requestedReviewers ?? []), ...(pr.reviewers ?? [])];
    if (typeof f.reviewRequested === 'string') {
      const who = f.reviewRequested.trim().replace(/^@/, '').toLowerCase();
      if (who && who !== 'me') {
        if (!matchesUser(requestedUsers, who)) return false;
      } else if (!pr.reviewRequested && requestedUsers.length === 0) {
        return false;
      }
    } else if (!pr.reviewRequested && requestedUsers.length === 0) {
      return false;
    }
  }
  if (f.status) {
    const checks = (pr as PullRequest & { checksStatus?: string }).checksStatus;
    if (checks && !checks.toLowerCase().includes(f.status.toLowerCase())) return false;
  }
  if (freeText.trim()) {
    const haystack = [
      pr.title, pr.description, pr.author, pr.repoFullName, pr.sourceBranch, pr.targetBranch, pr.baseBranch, pr.headBranch,
      pr.milestone, ...(pr.labels ?? []), ...(pr.assignees ?? []), ...(pr.reviewers ?? []), ...(pr.requestedReviewers ?? []),
    ].filter(Boolean).join(' ').toLowerCase();
    for (const token of freeText.toLowerCase().split(/\s+/).filter(Boolean)) {
      if (!haystack.includes(token)) return false;
    }
  }
  return true;
}

export function sortPrList(items: readonly PullRequest[], sort: PullRequestSort = 'updated', direction?: 'asc' | 'desc'): PullRequest[] {
  const dir = direction ?? (sort === 'long-running' || sort === 'title' ? 'asc' : 'desc');
  const mult = dir === 'asc' ? 1 : -1;
  const compareNumber = (a: number, b: number): number => (a - b) * mult;
  const compareString = (a: string, b: string): number => a.localeCompare(b, undefined, { sensitivity: 'base' }) * mult;
  return [...items].sort((a, b) => {
    let cmp = 0;
    switch (sort) {
      case 'created':
        cmp = compareNumber(dateMs(a.createdAt), dateMs(b.createdAt));
        break;
      case 'comments':
        cmp = compareNumber(a.commentsCount ?? 0, b.commentsCount ?? 0);
        break;
      case 'popularity':
        cmp = compareNumber(a.reactionsCount ?? a.commentsCount ?? 0, b.reactionsCount ?? b.commentsCount ?? 0);
        break;
      case 'long-running':
        cmp = compareNumber(dateMs(a.createdAt), dateMs(b.createdAt));
        break;
      case 'title':
        cmp = compareString(a.title ?? '', b.title ?? '');
        break;
      case 'updated':
      default:
        cmp = compareNumber(dateMs(a.updatedAt), dateMs(b.updatedAt));
        break;
    }
    if (cmp !== 0) return cmp;
    return dateMs(b.updatedAt) - dateMs(a.updatedAt);
  });
}

export function applyPrListOptionsClient(items: readonly PullRequest[], opts: PullRequestListOptions): PullRequest[] {
  const parsed = parsePrSearchQualifiers(opts.search ?? '');
  const filters = mergePrFilters(opts.filters, parsed.filters);
  const filtered = items.filter((pr) => matchesPrFilters(pr, filters, parsed.freeText));
  return sortPrList(filtered, opts.sort ?? 'updated', opts.direction);
}
