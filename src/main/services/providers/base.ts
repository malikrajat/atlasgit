import type {
  CreateIssueInput, CreatePullRequestInput, Issue, ProviderConfig, ProviderRepository, PullRequest, PullRequestComment,
  PullRequestDetails, PullRequestFilters, PullRequestIssueOption, PullRequestLabelOption, PullRequestMilestoneOption,
  PullRequestOptions, PullRequestPage, PullRequestReview, PullRequestSort,
} from '../../../shared/types';

export class ProviderError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface ProviderContext {
  config: ProviderConfig;
  token: string;
  baseUrl: string;
}

export type PullRequestListArgs = {
  repoFullName?: string;
  state?: string;
  search?: string;
  page?: number;
  perPage?: number;
  sort?: PullRequestSort;
  direction?: 'asc' | 'desc';
  filters?: PullRequestFilters;
} & Partial<PullRequestFilters>;

export interface ProviderAdapter {
  test(ctx: ProviderContext): Promise<{ user?: string; extra?: Record<string, string> }>;
  listRepositories(ctx: ProviderContext): Promise<ProviderRepository[]>;
  listPullRequests(ctx: ProviderContext, opts: PullRequestListArgs): Promise<PullRequest[]>;
  listPullRequestsPage?(ctx: ProviderContext, opts: PullRequestListArgs): Promise<PullRequestPage>;
  getPullRequest(ctx: ProviderContext, repoFullName: string, number: number): Promise<PullRequestDetails>;
  createPullRequest(ctx: ProviderContext, input: CreatePullRequestInput): Promise<PullRequest>;
  getPullRequestOptions?(ctx: ProviderContext, repoFullName: string): Promise<PullRequestOptions>;
  createLabel?(ctx: ProviderContext, opts: { repoFullName: string; name: string; color?: string; description?: string }): Promise<PullRequestLabelOption>;
  saveMilestone?(ctx: ProviderContext, opts: { repoFullName: string; number?: number; title: string; description?: string; dueOn?: string; state?: string }): Promise<PullRequestMilestoneOption>;
  searchPullRequestIssues?(ctx: ProviderContext, opts: { repoFullName?: string; query: string }): Promise<PullRequestIssueOption[]>;
  commentPullRequest(ctx: ProviderContext, repoFullName: string, number: number, body: string): Promise<PullRequestComment>;
  reviewPullRequest(ctx: ProviderContext, repoFullName: string, number: number, event: 'approve' | 'request-changes' | 'comment', body?: string): Promise<PullRequestReview>;
  mergePullRequest(ctx: ProviderContext, repoFullName: string, number: number, method?: 'merge' | 'squash' | 'rebase'): Promise<{ merged: boolean; message: string }>;
  listIssues(ctx: ProviderContext, opts: { project?: string; search?: string }): Promise<Issue[]>;
  createIssue(ctx: ProviderContext, input: CreateIssueInput): Promise<Issue>;
  updateIssueStatus(ctx: ProviderContext, issueKey: string, status: string, project?: string): Promise<Issue>;
}

export function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function splitFullName(fullName: string): { owner: string; repo: string } {
  const parts = fullName.split('/').filter(Boolean);
  if (parts.length < 2) throw new ProviderError(400, `Repository must be in "owner/repo" form: ${fullName}`);
  return { owner: parts[0], repo: parts.slice(1).join('/') };
}

export function errorMessageFromBody(body: unknown, fallback: string): string {
  if (!body) return fallback;
  if (typeof body === 'string') return body.slice(0, 500) || fallback;
  if (typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    if (typeof obj.message === 'string') return obj.message;
    if (typeof obj.error === 'string') return obj.error;
    if (typeof obj.error_description === 'string') return obj.error_description;
    if (Array.isArray(obj.errors)) return obj.errors.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('; ').slice(0, 500);
    if (obj.fields && typeof obj.fields === 'object') return Object.entries(obj.fields as Record<string, unknown>).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('; ').slice(0, 500);
  }
  return fallback;
}

export async function httpJson<T>(url: string, init: RequestInit, label: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ProviderError(0, `${label} request failed: ${msg}`);
  }
  const text = await res.text();
  let body: unknown = undefined;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (!res.ok) {
    const msg = errorMessageFromBody(body, text.slice(0, 300) || res.statusText);
    throw new ProviderError(res.status, `${label} (${res.status}): ${msg}`);
  }
  return (body ?? {}) as T;
}

export function basicAuth(user: string, password: string): string {
  return 'Basic ' + Buffer.from(`${user}:${password}`, 'utf8').toString('base64');
}

export function stripRef(ref: string): string {
  return ref.replace(/^refs\/heads\//, '');
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' ? value : fallback;
}

export function plainText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.text === 'string') return obj.text;
    if (Array.isArray(obj.content)) return obj.content.map(plainText).join('');
    if (Array.isArray(obj.blocks)) return obj.blocks.map(plainText).join('\n');
  }
  return '';
}
