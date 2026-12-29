import { beforeEach, describe, expect, it } from 'vitest';
import type { AppPreferences, TabState } from '../../src/shared/types';
import { useApp } from '../../src/renderer/store';
import { createNavigationHistory } from '../../src/renderer/utils/navigation';

const start: TabState = { id: 'start', kind: 'start', title: 'Start', pinned: true };
const repositories: TabState = { id: 'repo-management', kind: 'repo-management', title: 'Repositories', pinned: true };
const pullRequests: TabState = { id: 'prs', kind: 'pull-requests', title: 'All Pull Requests', data: { scoped: false } };

describe('store navigation actions', () => {
  beforeEach(() => {
    const initial = createNavigationHistory(repositories);
    useApp.setState({
      tabs: [start, repositories, pullRequests],
      activeTabId: repositories.id,
      navigationHistory: initial.history,
      navigationIndex: initial.index,
      prefs: { pinRepositoriesPage: true, pinRepoGroupsPage: false } as AppPreferences,
      persistLayout: () => undefined,
    });
  });

  it('returns to a selected PR and its page state through Back and Forward', () => {
    const selectedPr = { providerId: 'github', repoFullName: 'acme/app', number: 42 };
    useApp.getState().navigateTab(pullRequests.id, { data: { scoped: false, selectedPr } });
    expect(useApp.getState().activeTabId).toBe(pullRequests.id);
    expect(useApp.getState().navigationIndex).toBe(1);
    expect(useApp.getState().tabs.find((tab) => tab.id === pullRequests.id)?.data?.selectedPr).toEqual(selectedPr);

    useApp.getState().newTab('repo-management');
    expect(useApp.getState().activeTabId).toBe(repositories.id);
    expect(useApp.getState().navigationIndex).toBe(2);
    expect(useApp.getState().navigationHistory[1].tab.data?.selectedPr).toEqual(selectedPr);

    useApp.getState().goBack();
    expect(useApp.getState().activeTabId).toBe(pullRequests.id);
    expect(useApp.getState().tabs.find((tab) => tab.id === pullRequests.id)?.data?.selectedPr).toEqual(selectedPr);
    expect(useApp.getState().navigationIndex).toBe(1);

    useApp.getState().goBack();
    expect(useApp.getState().activeTabId).toBe(repositories.id);
    expect(useApp.getState().navigationIndex).toBe(0);

    useApp.getState().goForward();
    expect(useApp.getState().activeTabId).toBe(pullRequests.id);
    expect(useApp.getState().tabs.find((tab) => tab.id === pullRequests.id)?.data?.selectedPr).toEqual(selectedPr);
    expect(useApp.getState().navigationIndex).toBe(1);
  });

  it('updates the current history snapshot when closing the active PR tab', () => {
    useApp.getState().activateTab(pullRequests.id);
    useApp.getState().closeTab(pullRequests.id);
    expect(useApp.getState().activeTabId).toBe(repositories.id);
    expect(useApp.getState().tabs.some((tab) => tab.id === pullRequests.id)).toBe(false);
    // The closed tab cannot be reached by an accidental Back step.
    useApp.getState().goBack();
    expect(useApp.getState().activeTabId).toBe(repositories.id);
  });
});
