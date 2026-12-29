import { describe, expect, it } from 'vitest';
import type { TabState } from '../../src/shared/types';
import {
  MAX_NAVIGATION_HISTORY,
  createNavigationHistory,
  moveNavigation,
  pushNavigation,
  replaceNavigationCurrent,
} from '../../src/renderer/utils/navigation';

const tab = (id: string, data?: Record<string, unknown>): TabState => ({ id, kind: 'pull-requests', title: id, data });
const historyOf = (...tabs: TabState[]) => ({ history: tabs.map((tab) => ({ tab })), index: tabs.length - 1 });

describe('page navigation history', () => {
  it('starts with the current tab and records in-page routes as separate stops', () => {
    const list = tab('prs', { scoped: true, repoFullName: 'acme/app' });
    let history = createNavigationHistory(list);
    const detail = tab('prs', { scoped: true, repoFullName: 'acme/app', number: 42, providerId: 'github' });
    history = pushNavigation(history, list, detail);
    expect(history.history.map((entry) => entry.tab.data?.number)).toEqual([undefined, 42]);
    expect(history.index).toBe(1);

    const repositories = tab('repo-management', { workspaceId: 'w1' });
    history = pushNavigation(history, detail, repositories);
    expect(history.history.map((entry) => entry.tab.id)).toEqual(['prs', 'prs', 'repo-management']);

    const back = moveNavigation(history, repositories, -1);
    expect(back?.target.id).toBe('prs');
    expect(back?.target.data?.number).toBe(42);
    const forward = back ? moveNavigation(back, back.target, 1) : null;
    expect(forward?.target.id).toBe('repo-management');
  });

  it('does not add duplicate entries for the current route and drops forward entries after a new move', () => {
    const a = tab('a');
    const b = tab('b');
    let history = pushNavigation(historyOf(a), a, b);
    expect(history.history).toHaveLength(2);
    history = pushNavigation(history, b, tab('b'));
    expect(history.history).toHaveLength(2);

    const c = tab('c');
    const before = historyOf(a, b, c);
    const back = moveNavigation(before, c, -1);
    expect(back?.target.id).toBe('b');
    const next = pushNavigation({ history: back!.history, index: back!.index }, back!.target, tab('d'));
    expect(next.history.map((entry) => entry.tab.id)).toEqual(['a', 'b', 'd']);
    expect(next.index).toBe(2);
  });

  it('keeps snapshots independent from later live page-data mutations', () => {
    const first = tab('prs', { number: 1 });
    const history = createNavigationHistory(first);
    first.data!.number = 99;
    expect(history.history[0].tab.data?.number).toBe(1);

    const replacement = replaceNavigationCurrent(history, tab('prs', { number: 2 }));
    expect(history.history[0].tab.data?.number).toBe(1);
    expect(replacement.history[0].tab.data?.number).toBe(2);
  });

  it('skips adjacent duplicate entries left by closing the active tab', () => {
    const a = tab('a');
    const b = tab('b');
    const history = { history: [a, b, b].map((item) => ({ tab: item })), index: 2 };
    const back = moveNavigation(history, b, -1);
    expect(back?.index).toBe(0);
    expect(back?.target.id).toBe('a');
  });

  it('caps history length and keeps the index on the latest stop', () => {
    let history = createNavigationHistory(tab('t0'));
    let current = tab('t0');
    for (let i = 1; i <= MAX_NAVIGATION_HISTORY + 5; i += 1) {
      const next = tab(`t${i}`);
      history = pushNavigation(history, current, next);
      current = next;
    }
    expect(history.history).toHaveLength(MAX_NAVIGATION_HISTORY);
    expect(history.index).toBe(MAX_NAVIGATION_HISTORY - 1);
    expect(history.history[history.index].tab.id).toBe(`t${MAX_NAVIGATION_HISTORY + 5}`);
  });
});
