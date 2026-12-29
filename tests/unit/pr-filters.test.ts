import { describe, expect, it } from 'vitest';
import {
  buildGithubPrQuery, cleanPrFilters, parsePrSearchQualifiers, prFilterCount, sortPrList,
} from '../../src/shared/prFilters';
import type { PullRequest } from '../../src/shared/types';

function pr(patch: Partial<PullRequest>): PullRequest {
  return {
    id: 'gh:acme/app#1', number: 1, title: 'Fix bug', description: '', state: 'open', draft: false,
    sourceBranch: 'feature/x', targetBranch: 'main', baseBranch: 'main', headBranch: 'feature/x',
    author: 'alice', url: 'https://github.com/acme/app/pull/1', repoFullName: 'acme/app',
    providerId: 'gh', providerKind: 'github', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z',
    ...patch,
  };
}

describe('pull request query helpers', () => {
  it('parses GitHub search qualifiers from free text', () => {
    const parsed = parsePrSearchQualifiers('is:draft review:approved label:"good first issue" author:bob status:success project:core');
    expect(parsed.filters.draft).toBe(true);
    expect(parsed.filters.reviewStatus).toBe('approved');
    expect(parsed.filters.label).toBe('good first issue');
    expect(parsed.filters.author).toBe('bob');
    expect(parsed.filters.status).toBe('success');
    expect(parsed.freeText).toBe('');
    expect(parsePrSearchQualifiers('-is:draft fix crash').filters.draft).toBe(false);
    expect(parsePrSearchQualifiers('fix crash').freeText).toBe('fix crash');
  });

  it('builds GitHub queries with state, scope and filters', () => {
    const q = buildGithubPrQuery({
      state: 'closed',
      search: 'is:draft label:"good first issue" project:core',
      filters: {
        author: 'alice', assignee: 'bob', reviewer: 'carol', label: 'bug', milestone: 'v1',
        baseBranch: 'main', headBranch: 'feature/x', draft: true, reviewStatus: 'approved',
        reviewRequested: 'dave', status: 'success',
      },
      crossRepo: true,
    });
    expect(q).toContain('is:pr');
    expect(q).toContain('is:closed');
    expect(q).not.toContain('is:open');
    expect(q).toContain('involves:@me');
    expect(q).toContain('author:alice');
    expect(q).toContain('assignee:bob');
    expect(q).toContain('reviewed-by:carol');
    expect(q).toContain('label:bug');
    expect(q).toContain('milestone:v1');
    expect(q).toContain('base:main');
    expect(q).toContain('head:feature/x');
    expect(q).toContain('is:draft');
    expect(q).toContain('review:approved');
    expect(q).toContain('review-requested:dave');
    expect(q).toContain('status:success');
    expect(q).toContain('project:core');
    expect(q).toContain('label:"good first issue"');

    const all = buildGithubPrQuery({ state: 'all', crossRepo: true });
    expect(all).not.toContain('is:open');
    expect(all).not.toContain('is:closed');

    const scoped = buildGithubPrQuery({ state: 'open', repoFullName: 'acme/app', crossRepo: false });
    expect(scoped).toContain('repo:acme/app');
    expect(scoped).not.toContain('involves:@me');
  });

  it('cleans and counts active filters', () => {
    expect(cleanPrFilters({ author: '  alice ', label: '', draft: false, reviewRequested: false })).toEqual({ author: 'alice', draft: false });
    expect(prFilterCount({ author: 'alice', draft: false })).toBe(2);
  });

  it('sorts pull requests by all supported sort keys', () => {
    const items = [
      pr({ id: 'a', title: 'Beta', updatedAt: '2026-01-01T00:00:00Z', createdAt: '2025-01-01T00:00:00Z', commentsCount: 1 }),
      pr({ id: 'b', title: 'Alpha', updatedAt: '2026-01-03T00:00:00Z', createdAt: '2026-01-01T00:00:00Z', commentsCount: 5 }),
      pr({ id: 'c', title: 'Gamma', updatedAt: '2026-01-02T00:00:00Z', createdAt: '2025-06-01T00:00:00Z', commentsCount: 2, reactionsCount: 9 }),
    ];
    expect(sortPrList(items, 'updated').map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(sortPrList(items, 'created').map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(sortPrList(items, 'comments').map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(sortPrList(items, 'long-running').map((x) => x.id)).toEqual(['a', 'c', 'b']);
    expect(sortPrList(items, 'popularity').map((x) => x.id)).toEqual(['c', 'b', 'a']);
    expect(sortPrList(items, 'title').map((x) => x.id)).toEqual(['b', 'a', 'c']);
    expect(sortPrList(items, 'title', 'desc').map((x) => x.id)).toEqual(['c', 'a', 'b']);
  });
});
