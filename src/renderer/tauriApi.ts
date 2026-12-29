import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { RendererApi } from '../shared/api';
import { PROVIDER_WRITE_ACTIONS, enqueueProviderWrite, initProviderQueueAutoFlush, isDefinitelyOfflineError, recordProviderAudit } from './utils/providerQueue';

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

export function invokeProviderActionRaw(action: string, args?: unknown): Promise<unknown> {
  return call<unknown>('providers', 'invoke', { action, args: args ?? null });
}

export function createTauriApi(): RendererApi {
  const rawProviderInvoke = invokeProviderActionRaw;
  initProviderQueueAutoFlush(() => (action, args) => rawProviderInvoke(action, args));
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
      getSshHostAliases: () => call('app', 'sshHostAliases') as Promise<Record<string, string>>,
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
      scanFolder: (root, opts) => call('repos', 'scanFolder', { root, maxDepth: opts?.maxDepth }),
      importRepos: (input) => call('repos', 'importRepos', input),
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
      invoke: async (action, args) => {
        if (!PROVIDER_WRITE_ACTIONS.has(action)) return rawProviderInvoke(action, args) as never;
        const argObj = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
        const providerId = typeof argObj.id === 'string' ? argObj.id : '';
        try {
          const res = await rawProviderInvoke(action, args);
          recordProviderAudit({ providerId, action, args: argObj, ok: true });
          return res as never;
        } catch (err) {
          const message = err && typeof err === 'object' && 'message' in err ? String((err as { message?: unknown }).message ?? err) : String(err);
          if (isDefinitelyOfflineError(err)) {
            const queued = enqueueProviderWrite(providerId, undefined, action, argObj, message);
            if (queued) {
              recordProviderAudit({ providerId, action, args: argObj, ok: false, queued: true, message });
              throw new Error(`Offline: ${action} was saved to the offline write queue and will retry when the provider is reachable again. (${message})`);
            }
          }
          recordProviderAudit({ providerId, action, args: argObj, ok: false, message });
          throw err;
        }
      },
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
