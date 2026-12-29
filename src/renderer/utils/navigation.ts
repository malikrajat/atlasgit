import type { TabState } from '../../shared/types';

export const MAX_NAVIGATION_HISTORY = 50;

export interface NavigationEntry {
  tab: TabState;
}

/**
 * Renderer-side page history. Entries keep a snapshot of the whole tab (including
 * page data such as a selected pull request) so Back/Forward can restore the
 * exact page even when it was reached through in-page navigation.
 */
export interface NavigationHistoryState {
  history: NavigationEntry[];
  index: number;
}

/** Copy a tab snapshot without sharing page-data objects with the live tab. */
export function cloneNavigationTab(tab: TabState): TabState {
  if (typeof structuredClone === 'function') return structuredClone(tab);
  return JSON.parse(JSON.stringify(tab)) as TabState;
}

/** Identity of a navigable page: same tab, route data and repository. */
export function navigationTabKey(tab: TabState): string {
  return `${tab.id}\u0000${tab.kind}\u0000${tab.repoPath ?? ''}\u0000${JSON.stringify(tab.data ?? {})}`;
}

export function createNavigationHistory(tab?: TabState): NavigationHistoryState {
  return tab ? { history: [{ tab: cloneNavigationTab(tab) }], index: 0 } : { history: [], index: -1 };
}

function trimHistory(history: NavigationEntry[], index: number): NavigationHistoryState {
  if (history.length <= MAX_NAVIGATION_HISTORY) return { history, index };
  const removeCount = history.length - MAX_NAVIGATION_HISTORY;
  return { history: history.slice(removeCount), index: Math.max(0, index - removeCount) };
}

/** Replace the current history entry with the live page state (no new entry). */
export function replaceNavigationCurrent(
  state: NavigationHistoryState,
  currentTab?: TabState,
): NavigationHistoryState {
  if (!currentTab) return { history: [...state.history], index: state.index };
  if (!state.history.length || state.index < 0 || state.index >= state.history.length) {
    return createNavigationHistory(currentTab);
  }
  const history = [...state.history];
  history[state.index] = { tab: cloneNavigationTab(currentTab) };
  return { history, index: state.index };
}

/**
 * Move from the live current page to another page. Any forward entries are
 * discarded, while revisiting the same page is a no-op.
 */
export function pushNavigation(
  state: NavigationHistoryState,
  currentTab: TabState | undefined,
  targetTab: TabState,
): NavigationHistoryState {
  if (!state.history.length || state.index < 0 || state.index >= state.history.length) {
    return currentTab
      ? { history: [{ tab: cloneNavigationTab(currentTab) }, { tab: cloneNavigationTab(targetTab) }], index: 1 }
      : createNavigationHistory(targetTab);
  }
  const base = replaceNavigationCurrent(state, currentTab);
  const current = base.history[base.index]?.tab;
  if (current && navigationTabKey(current) === navigationTabKey(targetTab)) return base;
  const history = [...base.history.slice(0, base.index + 1), { tab: cloneNavigationTab(targetTab) }];
  return trimHistory(history, history.length - 1);
}

/** Resolve one Back (-1) or Forward (+1) step, preserving the live current page. */
export function moveNavigation(
  state: NavigationHistoryState,
  currentTab: TabState | undefined,
  direction: -1 | 1,
): { history: NavigationEntry[]; index: number; target: TabState } | null {
  if (!state.history.length || state.index < 0 || state.index >= state.history.length) return null;
  const currentKey = currentTab ? navigationTabKey(currentTab) : null;
  // Closing a tab can leave adjacent entries for the page the user landed on.
  // Skip those rather than making Back/Forward look like a dead click.
  let nextIndex = state.index + direction;
  while (
    nextIndex >= 0
    && nextIndex < state.history.length
    && currentKey
    && navigationTabKey(state.history[nextIndex].tab) === currentKey
  ) {
    nextIndex += direction;
  }
  if (nextIndex < 0 || nextIndex >= state.history.length) return null;
  const history = [...state.history];
  if (currentTab) history[state.index] = { tab: cloneNavigationTab(currentTab) };
  return { history, index: nextIndex, target: cloneNavigationTab(history[nextIndex].tab) };
}
