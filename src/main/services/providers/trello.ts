import type { CreateIssueInput, Issue } from '../../../shared/types';
import { asArray, asRecord, httpJson, ProviderError, str, trimSlash, type ProviderAdapter, type ProviderContext } from './base';

function trelloUrl(ctx: ProviderContext, path: string, params: Record<string, string> = {}): string {
  const key = ctx.config.username || ctx.config.extra?.apiKey || '';
  if (!key) throw new ProviderError(400, 'Trello API key is missing. Reconnect the Trello integration.');
  const q = new URLSearchParams({ key, token: ctx.token, ...params });
  return `${ctx.baseUrl}${path}?${q.toString()}`;
}

function mapCard(card: unknown, boardId: string, boardName: string, listNames: Record<string, string>, ctx: ProviderContext): Issue {
  const c = asRecord(card);
  const listId = str(c.idList);
  const closed = Boolean(c.closed);
  return {
    id: `${ctx.config.id}:${str(c.id)}`,
    key: str(c.idShort) || str(c.id).slice(0, 8),
    title: str(c.name),
    description: str(c.desc),
    status: listNames[listId] || listId,
    state: closed ? 'closed' : 'open',
    labels: [],
    url: str(c.shortUrl) || `https://trello.com/c/${str(c.shortLink)}`,
    project: boardId ? `${boardId}:${boardName}` : boardName,
    providerId: ctx.config.id,
    providerKind: ctx.config.kind,
    updatedAt: str(c.dateLastActivity) || new Date().toISOString(),
    createdAt: str(c.dateLastActivity) || new Date().toISOString(),
  };
}

function parseBoardProject(project?: string): { boardId: string; boardName: string } {
  if (!project) return { boardId: '', boardName: 'Trello' };
  const [boardId, ...rest] = project.split(':');
  return { boardId, boardName: rest.join(':') || boardId };
}

async function boardLists(ctx: ProviderContext, boardId: string): Promise<{ id: string; name: string }[]> {
  const lists = await httpJson<unknown[]>(trelloUrl(ctx, `/boards/${encodeURIComponent(boardId)}/lists`, { fields: 'id,name' }), { headers: { Accept: 'application/json' } }, 'Trello');
  return asArray(lists).map((l) => ({ id: str(asRecord(l).id), name: str(asRecord(l).name) }));
}

export const trelloAdapter: ProviderAdapter = {
  async test(ctx) {
    const me = await httpJson<Record<string, unknown>>(trelloUrl(ctx, '/members/me', { fields: 'fullName,username' }), { headers: { Accept: 'application/json' } }, 'Trello');
    return { user: str(me.username) || str(me.fullName), extra: { displayName: str(me.fullName), memberId: str(me.id) } };
  },

  async listIssues(ctx, opts) {
    const out: Issue[] = [];
    const { boardId, boardName } = parseBoardProject(opts.project);
    const targets: { id: string; name: string }[] = [];
    if (boardId) targets.push({ id: boardId, name: boardName });
    else {
      const boards = await httpJson<unknown[]>(trelloUrl(ctx, '/members/me/boards', { fields: 'id,name,closed', filter: 'open' }), { headers: { Accept: 'application/json' } }, 'Trello');
      for (const b of asArray(boards).slice(0, 8)) targets.push({ id: str(asRecord(b).id), name: str(asRecord(b).name) });
    }
    for (const board of targets) {
      const lists = await boardLists(ctx, board.id);
      const listNames: Record<string, string> = {};
      for (const l of lists) listNames[l.id] = l.name;
      const cards = await httpJson<unknown[]>(trelloUrl(ctx, `/boards/${encodeURIComponent(board.id)}/cards`, { fields: 'id,name,desc,idList,closed,shortUrl,shortLink,dateLastActivity,idShort' }), { headers: { Accept: 'application/json' } }, 'Trello');
      for (const c of asArray(cards)) {
        const issue = mapCard(c, board.id, board.name, listNames, ctx);
        if (opts.search && !`${issue.title} ${issue.description}`.toLowerCase().includes(opts.search.toLowerCase())) continue;
        out.push(issue);
      }
    }
    return out;
  },

  async createIssue(ctx, input: CreateIssueInput) {
    const { boardId, boardName } = parseBoardProject(input.projectKey || input.repoFullName);
    if (!boardId) throw new ProviderError(400, 'Enter a Trello board id (or id:name) to create a card.');
    const lists = await boardLists(ctx, boardId);
    const target = lists.find((l) => /to do|todo|backlog|open/i.test(l.name)) ?? lists[0];
    if (!target) throw new ProviderError(400, 'The selected Trello board has no lists.');
    const created = await httpJson<Record<string, unknown>>(trelloUrl(ctx, '/cards', { idList: target.id, name: input.title, desc: input.description }), { method: 'POST', headers: { Accept: 'application/json' } }, 'Trello');
    return mapCard(created, boardId, boardName, { [target.id]: target.name }, ctx);
  },

  async updateIssueStatus(ctx, issueKey, status) {
    const cardId = issueKey.includes(':') ? issueKey.split(':').pop()! : issueKey;
    const card = await httpJson<Record<string, unknown>>(trelloUrl(ctx, `/cards/${encodeURIComponent(cardId)}`, { fields: 'id,name,desc,idList,idBoard,closed,shortUrl,shortLink,dateLastActivity,idShort' }), { headers: { Accept: 'application/json' } }, 'Trello');
    const boardId = str(card.idBoard);
    const lists = await boardLists(ctx, boardId);
    const target = lists.find((l) => l.id === status || l.name.toLowerCase() === status.toLowerCase());
    if (!target) throw new ProviderError(400, `Trello list "${status}" was not found. Available lists: ${lists.map((l) => l.name).join(', ')}`);
    const updated = await httpJson<Record<string, unknown>>(trelloUrl(ctx, `/cards/${encodeURIComponent(cardId)}`, { idList: target.id }), { method: 'PUT', headers: { Accept: 'application/json' } }, 'Trello');
    return mapCard(updated, boardId, boardId, { [target.id]: target.name }, ctx);
  },

  async listRepositories() {
    throw new ProviderError(501, 'Trello is an issue tracker, not a Git hosting provider.');
  },
  async listPullRequests() {
    throw new ProviderError(501, 'Trello does not host pull requests.');
  },
  async getPullRequest() {
    throw new ProviderError(501, 'Trello does not host pull requests.');
  },
  async createPullRequest() {
    throw new ProviderError(501, 'Trello does not host pull requests.');
  },
  async commentPullRequest() {
    throw new ProviderError(501, 'Trello does not host pull requests.');
  },
  async reviewPullRequest() {
    throw new ProviderError(501, 'Trello does not host pull requests.');
  },
  async mergePullRequest() {
    throw new ProviderError(501, 'Trello does not host pull requests.');
  },
};

export function trelloContext(config: ProviderContext['config'], token: string): ProviderContext {
  return { config, token, baseUrl: trimSlash(config.baseUrl || 'https://api.trello.com/1') };
}
