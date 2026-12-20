import { contextBridge, ipcRenderer } from 'electron';
import type { RendererApi } from '../shared/api';
import type { Result } from '../shared/types';

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const res = (await ipcRenderer.invoke(channel, ...args)) as Result<T>;
  if (!res.ok) {
    const err = new Error(res.error.message) as Error & Record<string, unknown>;
    Object.assign(err, res.error);
    throw err;
  }
  return res.data;
}

function on<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: unknown, payload: T): void => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: RendererApi = {
  app: {
    bootstrap: () => call('app:bootstrap'),
    selectFolder: (opts) => call('app:selectFolder', opts ?? {}),
    selectFile: (opts) => call('app:selectFile', opts ?? {}),
    saveFileDialog: (opts) => call('app:saveFileDialog', opts ?? {}),
    openPath: (path) => call('app:openPath', path),
    openExternalUrl: (url) => call('app:openExternalUrl', url),
    showItemInFolder: (path) => call('app:showItemInFolder', path),
    clipboardWrite: (text) => call('app:clipboardWrite', text),
    clipboardRead: () => call('app:clipboardRead'),
    generateSshKey: (opts) => call('app:generateSshKey', opts),
    readPublicKey: (path) => call('app:readPublicKey', path),
    generateGpgKey: (opts) => call('app:generateGpgKey', opts),
    getLogs: (limit) => call('app:getLogs', limit ?? 300),
    clearLogs: () => call('app:clearLogs'),
    exportDiagnostics: () => call('app:exportDiagnostics'),
    exportSettings: () => call('app:exportSettings'),
    importSettings: () => call('app:importSettings'),
    getLaunchPath: () => call('app:getLaunchPath'),
    resetLocalData: () => call('app:resetLocalData'),
  },
  settings: {
    get: () => call('settings:get'),
    update: (patch) => call('settings:update', patch),
    updateProfile: (profile) => call('settings:updateProfile', profile),
    createProfile: (input) => call('settings:createProfile', input),
    deleteProfile: (id) => call('settings:deleteProfile', id),
    switchProfile: (id) => call('settings:switchProfile', id),
    detectGit: (path) => call('settings:detectGit', path),
  },
  repos: {
    list: () => call('repos:list'),
    refresh: (paths) => call('repos:refresh', paths ?? []),
    remove: (path) => call('repos:remove', path),
    update: (input) => call('repos:update', input),
    listWorkspaces: () => call('repos:listWorkspaces'),
    saveWorkspace: (ws) => call('repos:saveWorkspace', ws),
    deleteWorkspace: (id) => call('repos:deleteWorkspace', id),
  },
  layout: {
    get: () => call('layout:get'),
    set: (layout) => call('layout:set', layout),
  },
  radar: {
    getPrefs: () => call('radar:getPrefs'),
    setPref: (itemId, prefs) => call('radar:setPref', itemId, prefs),
  },
  git: {
    invoke: (repoPath, command, args) => call('git:invoke', repoPath, command, args),
  },
  providers: {
    invoke: (action, args) => call('providers:invoke', action, args),
  },
  ai: {
    invoke: (action, args) => call('ai:invoke', action, args),
  },
  agents: {
    invoke: (action, args) => call('agents:invoke', action, args),
  },
  team: {
    invoke: (action, args) => call('team:invoke', action, args),
  },
  events: {
    onRepoChanged: (cb) => on('event:repoChanged', cb),
    onAgentEvent: (cb) => on('event:agent', cb),
    onLog: (cb) => on('event:log', cb),
    onToast: (cb) => on('event:toast', cb),
    onTaskProgress: (cb) => on('event:task', cb),
    onMenuAction: (cb) => on('event:menuAction', cb),
    onOpenRepoRequest: (cb) => on('event:openRepoRequest', cb),
  },
};

contextBridge.exposeInMainWorld('atlas', api);
