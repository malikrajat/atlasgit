import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { RendererApi } from '../shared/api';

type Handler = (payload: unknown) => void;

const listeners = new Map<string, Set<Handler>>();
let eventInit: Promise<void> | null = null;

function ensureEvents(): Promise<void> {
  if (!eventInit) {
    eventInit = listen<{ kind: string; payload: unknown }>('atlas-event', (event) => {
      const handlers = listeners.get(event.payload.kind);
      if (!handlers) return;
      for (const fn of handlers) {
        try { fn(event.payload.payload); } catch (err) { console.error('atlas event handler failed', err); }
      }
    }).then(() => undefined).catch((err) => {
      console.error('Failed to subscribe to AtlasGit backend events', err);
    });
  }
  return eventInit;
}

function on(kind: string, cb: Handler): () => void {
  let set = listeners.get(kind);
  if (!set) { set = new Set(); listeners.set(kind, set); }
  set.add(cb);
  void ensureEvents();
  return () => {
    set!.delete(cb);
    if (set!.size === 0) listeners.delete(kind);
  };
}

function call<T>(domain: string, method: string, args?: unknown): Promise<T> {
  return invoke<T>('atlas_call', { payload: { domain, method, args: args ?? null } });
}

export function createTauriApi(): RendererApi {
  return {
    app: {
      bootstrap: () => call('app', 'bootstrap'),
      selectFolder: (opts) => call('app', 'selectFolder', opts),
      selectFile: (opts) => call('app', 'selectFile', opts),
      saveFileDialog: (opts) => call('app', 'saveFileDialog', opts),
      openPath: (path) => call('app', 'openPath', { path }),
      openExternalUrl: (url) => call('app', 'openExternalUrl', { url }),
      showItemInFolder: (path) => call('app', 'showItemInFolder', { path }),
      clipboardWrite: (text) => call('app', 'clipboardWrite', { text }),
      clipboardRead: () => call('app', 'clipboardRead'),
      generateSshKey: (opts) => call('app', 'generateSshKey', opts),
      readPublicKey: (path) => call('app', 'readPublicKey', { path }),
      generateGpgKey: (opts) => call('app', 'generateGpgKey', opts),
      getLogs: (limit) => call('app', 'getLogs', { limit }),
      clearLogs: () => call('app', 'clearLogs'),
      exportDiagnostics: () => call('app', 'exportDiagnostics'),
      exportSettings: () => call('app', 'exportSettings'),
      importSettings: () => call('app', 'importSettings'),
      getLaunchPath: () => call('app', 'getLaunchPath'),
      resetLocalData: () => call('app', 'resetLocalData'),
      checkForUpdates: (opts) => call('app', 'checkForUpdates', { repo: opts?.repo }),
      downloadUpdate: () => call('app', 'downloadUpdate'),
      cancelUpdate: () => call('app', 'cancelUpdate'),
      installUpdate: (opts) => call('app', 'installUpdate', { path: opts?.path }),
      notifySystem: (opts) => call('app', 'notifySystem', opts),
      runGarbageCollection: (opts) => call('app', 'runGarbageCollection', { includeGit: opts?.includeGit }),
      getGarbageCollectionStatus: () => call('app', 'getGarbageCollectionStatus'),
    },
    i18n: {
      list: () => call('i18n', 'invoke', { action: 'list', args: {} }),
      save: (input) => call('i18n', 'invoke', { action: 'save', args: input }),
      remove: (code) => call('i18n', 'invoke', { action: 'remove', args: { code } }),
      importFile: () => call('i18n', 'invoke', { action: 'import', args: {} }),
      exportFile: (input) => call('i18n', 'invoke', { action: 'export', args: input }),
    },
    settings: {
      get: () => call('settings', 'get'),
      update: (patch) => call('settings', 'update', { patch }),
      updateProfile: (profile) => call('settings', 'updateProfile', { profile }),
      createProfile: (input) => call('settings', 'createProfile', input),
      deleteProfile: (id) => call('settings', 'deleteProfile', { id }),
      switchProfile: (id) => call('settings', 'switchProfile', { id }),
      detectGit: (path) => call('settings', 'detectGit', { path }),
    },
    repos: {
      list: () => call('repos', 'list'),
      refresh: (paths) => call('repos', 'refresh', { paths: paths ?? [] }),
      remove: (path) => call('repos', 'remove', { path }),
      update: (input) => call('repos', 'update', input),
      listWorkspaces: () => call('repos', 'listWorkspaces'),
      saveWorkspace: (ws) => call('repos', 'saveWorkspace', { ws }),
      deleteWorkspace: (id) => call('repos', 'deleteWorkspace', { id }),
    },
    layout: {
      get: () => call('layout', 'get'),
      set: (layout) => call('layout', 'set', { layout }),
    },
    radar: {
      getPrefs: () => call('radar', 'getPrefs'),
      setPref: (itemId, prefs) => call('radar', 'setPref', { itemId, prefs }),
    },
    git: {
      invoke: (repoPath, command, args) => call('git', 'invoke', { repoPath, command, args }),
    },
    providers: {
      invoke: (action, args) => call('providers', 'invoke', { action, args }),
    },
    ai: {
      invoke: (action, args) => call('ai', 'invoke', { action, args }),
    },
    agents: {
      invoke: (action, args) => call('agents', 'invoke', { action, args }),
    },
    team: {
      invoke: (action, args) => call('team', 'invoke', { action, args }),
    },
    events: {
      onRepoChanged: (cb) => on('repoChanged', cb as Handler),
      onAgentEvent: (cb) => on('agentEvent', cb as Handler),
      onLog: (cb) => on('log', cb as Handler),
      onToast: (cb) => on('toast', cb as Handler),
      onTaskProgress: (cb) => on('taskProgress', cb as Handler),
      onMenuAction: (cb) => on('menuAction', cb as Handler),
      onOpenRepoRequest: (cb) => on('openRepoRequest', cb as Handler),
      onUpdateProgress: (cb) => on('updateProgress', cb as Handler),
    },
  };
}

export function installTauriApi(): void {
  window.atlas = createTauriApi();
}
