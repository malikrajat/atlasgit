import { app, clipboard, dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type {
  AppBootstrap, AppPreferences, KnownRepo, LogEntry, Profile, Result, SessionLayout, Workspace,
} from '../shared/types';
import { defaultPreferences, DEFAULT_SHORTCUTS, DEFAULT_WORKSPACE_COLOR } from '../shared/defaults';
import type { Store } from './db/store';
import type { AppLogger } from './services/logger';
import type { CredentialVault } from './services/credentials';
import type { GitService } from './git/service';
import { GitRunner } from './git/runner';
import type { ProviderService } from './services/providerService';
import type { AiService } from './services/aiService';
import type { AgentService } from './services/agentService';
import type { TeamService } from './services/teamService';

export interface IpcContext {
  store: Store;
  logger: AppLogger;
  vault: CredentialVault;
  git: GitService;
  providers: ProviderService;
  ai: AiService;
  agents: AgentService;
  team: TeamService;
  dataDir: string;
  logsDir: string;
  getWindow: () => BrowserWindow | null;
  launchPath: string | null;
}

function normalizeError(err: unknown): { message: string; code?: string; detail?: string; stderr?: string; exitCode?: number | null } {
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>;
    const message = typeof e.message === 'string' ? e.message : String(err);
    return {
      message,
      code: typeof e.code === 'string' ? e.code : typeof e.status === 'number' ? `HTTP_${e.status}` : undefined,
      detail: typeof e.detail === 'string' ? e.detail : undefined,
      stderr: typeof e.stderr === 'string' && e.stderr.trim() ? e.stderr.trim().slice(0, 4000) : undefined,
      exitCode: typeof e.exitCode === 'number' ? e.exitCode : e.exitCode === null ? null : undefined,
    };
  }
  return { message: String(err) };
}

function mergePreferences(base: AppPreferences, patch: Partial<AppPreferences>): AppPreferences {
  const out: AppPreferences = {
    ...base,
    ...patch,
    graph: { ...base.graph, ...(patch.graph ?? {}), columnWidths: { ...base.graph.columnWidths, ...(patch.graph?.columnWidths ?? {}) } },
    ai: { ...base.ai, ...(patch.ai ?? {}) },
    shortcuts: { ...base.shortcuts, ...(patch.shortcuts ?? {}) },
  };
  if (!Array.isArray(out.setupCommands)) out.setupCommands = base.setupCommands;
  return out;
}

function sanitizeProfile(profile: Partial<Profile>, base?: Profile): Profile {
  const name = String(profile.name ?? base?.name ?? 'Profile').trim() || 'Profile';
  const words = name.split(/\s+/).filter(Boolean);
  const initials = (profile.initials ?? (words.length > 1 ? `${words[0][0]}${words[1][0]}` : name.slice(0, 2))).toUpperCase().slice(0, 2);
  return {
    id: base?.id ?? profile.id ?? randomUUID(),
    name,
    avatarColor: profile.avatarColor ?? base?.avatarColor ?? '#4f9cff',
    initials,
    authorName: String(profile.authorName ?? base?.authorName ?? '').trim(),
    authorEmail: String(profile.authorEmail ?? base?.authorEmail ?? '').trim(),
    signingKey: profile.signingKey ?? base?.signingKey,
    gpgProgram: profile.gpgProgram ?? base?.gpgProgram,
    signCommitsByDefault: profile.signCommitsByDefault ?? base?.signCommitsByDefault ?? false,
    signTagsByDefault: profile.signTagsByDefault ?? base?.signTagsByDefault ?? false,
    sshKeyPath: profile.sshKeyPath ?? base?.sshKeyPath,
    sshPublicKeyPath: profile.sshPublicKeyPath ?? base?.sshPublicKeyPath,
    useLocalSshAgent: profile.useLocalSshAgent ?? base?.useLocalSshAgent ?? true,
    syncGitConfig: profile.syncGitConfig ?? base?.syncGitConfig ?? false,
    createdAt: base?.createdAt ?? profile.createdAt ?? Date.now(),
  };
}

export function registerIpc(ctx: IpcContext): void {
  const handle = <T>(channel: string, fn: (...args: unknown[]) => Promise<T> | T): void => {
    ipcMain.handle(channel, async (_event, ...args: unknown[]): Promise<Result<T>> => {
      try {
        return { ok: true, data: await fn(...args) };
      } catch (err) {
        return { ok: false, error: normalizeError(err) };
      }
    });
  };

  const activePrefs = (): AppPreferences => ctx.store.getPreferences(ctx.store.getActiveProfileId());

  // ---------- app ----------
  handle('app:bootstrap', async (): Promise<AppBootstrap> => {
    const prefs = activePrefs();
    const activeProfileId = ctx.store.getActiveProfileId();
    let gitVersion = '';
    let gitPath = prefs.gitExecutable || 'git';
    try {
      const res = await ctx.git.runner.run(process.cwd(), ['--version'], { timeoutMs: 4000 });
      gitVersion = res.stdout.trim();
      gitPath = ctx.git.runner.executable;
    } catch {
      gitVersion = '';
    }
    const aiProviders = ctx.ai.listProviders();
    const pages = prefs.ai.enabled && aiProviders.some((p) => p.id === prefs.ai.activeProviderId && p.configured);
    return {
      preferences: prefs,
      profiles: ctx.store.listProfiles(),
      activeProfileId,
      repos: await ctx.store.listKnownRepos(),
      workspaces: ctx.store.listWorkspaces(),
      layout: ctx.store.getLayout(activeProfileId),
      gitVersion,
      gitPath,
      appVersion: app.getVersion(),
      platform: process.platform,
      dataDir: ctx.dataDir,
      logsDir: ctx.logsDir,
      providersConfigured: ctx.providers.configuredSummary(),
      aiConfigured: Boolean(pages),
      teamConnected: ctx.team.hasSession(),
    };
  });

  handle('app:selectFolder', async (opts) => {
    const o = (opts ?? {}) as { title?: string; defaultPath?: string };
    const win = ctx.getWindow();
    const result = win
      ? await dialog.showOpenDialog(win, { title: o.title, defaultPath: o.defaultPath, properties: ['openDirectory', 'createDirectory'] })
      : await dialog.showOpenDialog({ title: o.title, defaultPath: o.defaultPath, properties: ['openDirectory', 'createDirectory'] });
    return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
  });

  handle('app:selectFile', async (opts) => {
    const o = (opts ?? {}) as { title?: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] };
    const win = ctx.getWindow();
    const result = win
      ? await dialog.showOpenDialog(win, { title: o.title, defaultPath: o.defaultPath, filters: o.filters, properties: ['openFile'] })
      : await dialog.showOpenDialog({ title: o.title, defaultPath: o.defaultPath, filters: o.filters, properties: ['openFile'] });
    return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
  });

  handle('app:saveFileDialog', async (opts) => {
    const o = (opts ?? {}) as { title?: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] };
    const win = ctx.getWindow();
    const result = win
      ? await dialog.showSaveDialog(win, { title: o.title, defaultPath: o.defaultPath, filters: o.filters })
      : await dialog.showSaveDialog({ title: o.title, defaultPath: o.defaultPath, filters: o.filters });
    return result.canceled || !result.filePath ? null : result.filePath;
  });

  handle('app:openPath', async (p) => shell.openPath(String(p)));
  handle('app:openExternalUrl', async (url) => {
    const u = String(url);
    if (!/^https?:\/\//i.test(u)) throw new Error('Only http(s) URLs can be opened externally.');
    await shell.openExternal(u);
  });
  handle('app:showItemInFolder', async (p) => {
    shell.showItemInFolder(String(p));
  });
  handle('app:clipboardWrite', async (text) => {
    clipboard.writeText(String(text));
  });
  handle('app:clipboardRead', async () => clipboard.readText());
  handle('app:generateSshKey', async (raw) => {
    const o = (raw ?? {}) as { path?: string; comment?: string; passphrase?: string; overwrite?: boolean };
    const expand = (p: string): string => (p.startsWith('~') ? join(homedir(), p.slice(1)) : p);
    let keyPath = expand((o.path || '~/.ssh/id_ed25519').trim());
    if (!keyPath || keyPath.includes('\0')) throw new Error('SSH key path is required.');
    if (keyPath.toLowerCase().endsWith('.pub')) keyPath = keyPath.slice(0, -4);
    const publicPath = `${keyPath}.pub`;
    if (existsSync(keyPath) || existsSync(publicPath)) {
      if (!o.overwrite) throw new Error(`SSH key already exists at ${keyPath}. Choose a new path or confirm overwrite.`);
      // Never overwrite automatically unless explicit; remove only when overwrite confirmed.
      const { rmSync } = await import('node:fs');
      rmSync(keyPath, { force: true });
      rmSync(publicPath, { force: true });
    }
    const { mkdirSync } = await import('node:fs');
    mkdirSync(dirname(keyPath), { recursive: true });
    const args = ['-t', 'ed25519', '-f', keyPath, '-N', o.passphrase ?? '', '-C', (o.comment || `atlasgit@${process.env.COMPUTERNAME || 'local'}`).slice(0, 120), '-q'];
    const res = spawnSync('ssh-keygen', args, { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    if (res.error) throw new Error(`Could not run ssh-keygen: ${res.error.message}. Install OpenSSH client or generate a key in Preferences ▸ SSH.`);
    if (res.status !== 0) throw new Error((res.stderr || res.stdout || `ssh-keygen exited with code ${res.status}`).trim());
    const publicKey = existsSync(publicPath) ? readFileSync(publicPath, 'utf8').trim() : '';
    ctx.logger.info('ssh', `Generated SSH key at ${keyPath}`);
    return { privatePath: keyPath, publicPath, publicKey, output: (res.stdout + res.stderr).trim() };
  });
  handle('app:readPublicKey', async (raw) => {
    const input = String(raw ?? '').trim();
    if (!input) throw new Error('No SSH public key path is configured.');
    const full = input.startsWith('~') ? join(homedir(), input.slice(1)) : input;
    if (!full.toLowerCase().endsWith('.pub')) throw new Error('Only .pub public key files can be read here.');
    if (!existsSync(full)) throw new Error(`Public key file not found: ${full}`);
    const { statSync } = await import('node:fs');
    if (statSync(full).size > 65536) throw new Error('Public key file is unexpectedly large.');
    return readFileSync(full, 'utf8').trim();
  });
  handle('app:generateGpgKey', async (raw) => {
    const o = (raw ?? {}) as { name?: string; email?: string; passphrase?: string; program?: string };
    const name = String(o.name ?? '').trim();
    const email = String(o.email ?? '').trim();
    if (!name || !email || !email.includes('@')) throw new Error('Name and a valid email are required for a GPG key.');
    const program = String(o.program || activePrefs().gpgProgram || 'gpg').trim();
    const pass = String(o.passphrase ?? '');
    const args = ['--batch', '--yes', ...(pass ? ['--pinentry-mode', 'loopback', '--passphrase', pass] : ['--passphrase', '']), '--quick-generate-key', `${name} <${email}>`, 'default', 'default', 'never'];
    const res = spawnSync(program, args, { encoding: 'utf8', windowsHide: true, timeout: 120000 });
    if (res.error) throw new Error(`GPG executable "${program}" was not found. Install Gpg4win (gpg) or set the GPG program path in Preferences ▸ Signing.`);
    if (res.status !== 0) throw new Error((res.stderr || res.stdout || `GPG exited with code ${res.status}`).trim().slice(0, 1200));
    const listing = spawnSync(program, ['--batch', '--with-colons', '--list-keys', email], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
    const lines = (listing.stdout || '').split(/\r?\n/);
    const fpr = lines.find((l) => l.startsWith('fpr:'))?.split(':')[9] ?? '';
    const keyId = lines.find((l) => l.startsWith('pub:'))?.split(':')[4] ?? fpr.slice(-16);
    ctx.logger.info('gpg', `Generated GPG key ${keyId} for ${email}`);
    return { keyId, fingerprint: fpr, output: (res.stderr + res.stdout).trim() };
  });
  handle('app:getLogs', async (limit) => ctx.logger.getEntries(Number(limit) || 300));
  handle('app:clearLogs', async () => ctx.logger.clear());
  handle('app:exportDiagnostics', async () => {
    const win = ctx.getWindow();
    const diagOpts = { title: 'Export atlasgit diagnostics', defaultPath: `atlasgit-diagnostics-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] };
    const result = win ? await dialog.showSaveDialog(win, diagOpts) : await dialog.showSaveDialog(diagOpts);
    if (result.canceled || !result.filePath) return null;
    let gitVersion = '';
    try {
      gitVersion = (await ctx.git.runner.run(process.cwd(), ['--version'], { timeoutMs: 4000 })).stdout.trim();
    } catch {
      gitVersion = 'unavailable';
    }
    ctx.logger.exportDiagnostics(result.filePath, {
      appVersion: app.getVersion(), electron: process.versions.electron, node: process.versions.node, platform: process.platform, arch: process.arch,
      gitVersion, dataDir: ctx.dataDir, activeProfileId: ctx.store.getActiveProfileId(), repoCount: ctx.store.listKnownRepos().length,
    });
    ctx.logger.info('diagnostics', 'Diagnostics bundle exported');
    return result.filePath;
  });
  handle('app:exportSettings', async () => {
    const win = ctx.getWindow();
    const exportOpts = { title: 'Export atlasgit settings (no secrets)', defaultPath: `atlasgit-settings-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] };
    const result = win ? await dialog.showSaveDialog(win, exportOpts) : await dialog.showSaveDialog(exportOpts);
    if (result.canceled || !result.filePath) return null;
    const exportData = {
      format: 'atlasgit-settings-v1', exportedAt: new Date().toISOString(),
      profiles: ctx.store.listProfiles().map((p) => ({ ...p, id: undefined })),
      preferences: activePrefs(),
      workspaces: ctx.store.listWorkspaces(),
    };
    // Secrets (provider/AI/team tokens) and DPAPI ciphertext are intentionally never exported.
    writeFileSync(result.filePath, JSON.stringify(exportData, null, 2), 'utf8');
    return result.filePath;
  });
  handle('app:importSettings', async () => {
    const win = ctx.getWindow();
    const importOpts = { title: 'Import atlasgit settings', filters: [{ name: 'JSON', extensions: ['json'] }], properties: ['openFile' as const] };
    const result = win ? await dialog.showOpenDialog(win, importOpts) : await dialog.showOpenDialog(importOpts);
    if (result.canceled || !result.filePaths[0]) return null;
    const raw = JSON.parse(readFileSync(result.filePaths[0], 'utf8')) as Record<string, unknown>;
    if (raw.format !== 'atlasgit-settings-v1' || !raw.preferences || typeof raw.preferences !== 'object') throw new Error('This file is not an atlasgit settings export.');
    const incoming = raw.preferences as Partial<AppPreferences>;
    const merged = mergePreferences(defaultPreferences(), incoming);
    // Shortcuts must remain complete and valid.
    merged.shortcuts = { ...DEFAULT_SHORTCUTS, ...(incoming.shortcuts ?? {}) };
    const active = ctx.store.getActiveProfileId();
    ctx.store.savePreferences(active, merged);
    ctx.logger.info('settings', 'Settings imported (secrets excluded from export/import)');
    return merged;
  });
  handle('app:getLaunchPath', () => {
    const p = ctx.launchPath;
    ctx.launchPath = null;
    return p;
  });
  handle('app:resetLocalData', () => {
    const db = ctx.store.db;
    db.exec('BEGIN');
    try {
      db.exec("DELETE FROM known_repos; DELETE FROM repo_preferences; DELETE FROM workspaces; DELETE FROM undo_entries; DELETE FROM radar_prefs; DELETE FROM layout; DELETE FROM kv WHERE key LIKE 'pinned:%' OR key LIKE 'sessionLayout:%' OR key LIKE 'undoPending:%' OR key = 'agentSessions';");
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    ctx.logger.info('settings', 'Local recents, workspaces, layout and caches were reset');
  });

  // ---------- settings & profiles ----------
  handle('settings:get', () => ({ preferences: activePrefs(), profiles: ctx.store.listProfiles(), activeProfileId: ctx.store.getActiveProfileId() }));
  handle('settings:update', (patch) => {
    const active = ctx.store.getActiveProfileId();
    const next = mergePreferences(activePrefs(), (patch ?? {}) as Partial<AppPreferences>);
    ctx.store.savePreferences(active, next);
    return next;
  });
  handle('settings:updateProfile', async (raw) => {
    const input = raw as Profile;
    const existing = ctx.store.getProfile(input.id);
    if (!existing) throw new Error('Profile not found');
    const profile = sanitizeProfile(input, existing);
    ctx.store.updateProfile(profile);
    if (profile.syncGitConfig) {
      try {
        if (profile.authorName) await ctx.git.runner.run(process.cwd(), ['config', '--global', 'user.name', profile.authorName]);
        if (profile.authorEmail) await ctx.git.runner.run(process.cwd(), ['config', '--global', 'user.email', profile.authorEmail]);
        await ctx.git.runner.run(process.cwd(), ['config', '--global', 'commit.gpgsign', String(profile.signCommitsByDefault)]);
        if (profile.signingKey) await ctx.git.runner.run(process.cwd(), ['config', '--global', 'user.signingkey', profile.signingKey]);
        if (profile.gpgProgram) await ctx.git.runner.run(process.cwd(), ['config', '--global', 'gpg.program', profile.gpgProgram]);
        ctx.logger.info('settings', `Synced profile "${profile.name}" identity to global .gitconfig`);
      } catch (err) {
        ctx.logger.warn('settings', 'Could not sync global .gitconfig', err instanceof Error ? err.message : String(err));
      }
    }
    return profile;
  });
  handle('settings:createProfile', (raw) => {
    const input = raw as { name: string; authorName: string; authorEmail: string; avatarColor?: string };
    const profile = sanitizeProfile({ name: input.name, authorName: input.authorName, authorEmail: input.authorEmail, avatarColor: input.avatarColor || '#4f9cff' });
    ctx.store.createProfile(profile);
    return { profiles: ctx.store.listProfiles(), activeProfileId: ctx.store.getActiveProfileId(), preferences: activePrefs() };
  });
  handle('settings:deleteProfile', (id) => {
    const raw = String(id);
    const ok = ctx.store.deleteProfile(raw);
    if (ok) ctx.logger.info('settings', 'Profile deleted');
    return ok;
  });
  handle('settings:switchProfile', (id) => {
    ctx.store.setActiveProfileId(String(id));
    const active = ctx.store.getActiveProfileId();
    const profile = ctx.store.getProfile(active);
    if (!profile) throw new Error('Profile not found');
    ctx.logger.info('settings', `Switched to profile "${profile.name}"`);
    return { profile, preferences: ctx.store.getPreferences(active), profiles: ctx.store.listProfiles(), activeProfileId: active };
  });
  handle('settings:detectGit', async (raw) => {
    const path = String(raw || 'git').trim() || 'git';
    try {
      const runner = new GitRunner(() => path);
      const res = await runner.run(process.cwd(), ['--version'], { timeoutMs: 5000 });
      const version = res.stdout.trim();
      if (!/^git version/i.test(version)) return { ok: false, error: `Unexpected output from "${path}": ${version.slice(0, 80)}` };
      return { ok: true, version };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  // ---------- repos / workspaces / layout / radar ----------
  const syncWorkspaceMembership = (): void => {
    const spaces = ctx.store.listWorkspaces();
    const map = new Map<string, string>();
    for (const ws of spaces) for (const p of ws.repoPaths) map.set(p, ws.id);
    for (const repo of ctx.store.listKnownRepos()) {
      const wsId = map.get(repo.path);
      if ((repo.workspaceId ?? undefined) !== wsId) ctx.store.upsertKnownRepo({ ...repo, workspaceId: wsId });
    }
    // Add unknown workspace paths as known repos so they appear in repo management.
    for (const ws of spaces) {
      for (const p of ws.repoPaths) {
        if (!ctx.store.getKnownRepo(p)) {
          ctx.store.upsertKnownRepo({ path: p, name: basename(p), bookmark: false, lastOpenedAt: Date.now(), workspaceId: ws.id, color: ws.color });
        }
      }
    }
  };

  handle('repos:list', () => ctx.store.listKnownRepos());
  handle('repos:refresh', async (paths) => {
    const list = await ctx.git.refreshKnownRepos((Array.isArray(paths) ? paths : []).map(String));
    // Preserve aliases/bookmarks already stored (refreshKnownRepos keeps fields from known map).
    return list;
  });
  handle('repos:remove', (rawPath) => {
    const p = String(rawPath);
    ctx.store.removeKnownRepo(p);
    for (const ws of ctx.store.listWorkspaces()) {
      if (ws.repoPaths.includes(p)) ctx.store.saveWorkspace({ ...ws, repoPaths: ws.repoPaths.filter((x) => x !== p), updatedAt: Date.now() });
    }
    return ctx.store.listKnownRepos();
  });
  handle('repos:update', (raw) => {
    const input = raw as { path: string; alias?: string; bookmark?: boolean; workspaceId?: string | null };
    const existing = ctx.store.getKnownRepo(input.path);
    if (!existing) throw new Error('Repository not found in recent list');
    const updated: KnownRepo = {
      ...existing,
      alias: input.alias !== undefined ? input.alias.trim() || undefined : existing.alias,
      bookmark: input.bookmark !== undefined ? input.bookmark : existing.bookmark,
      workspaceId: input.workspaceId !== undefined ? input.workspaceId ?? undefined : existing.workspaceId,
    };
    ctx.store.upsertKnownRepo(updated);
    if (input.workspaceId !== undefined) {
      for (const ws of ctx.store.listWorkspaces()) {
        const has = ws.repoPaths.includes(input.path);
        if (ws.id === input.workspaceId && !has) ctx.store.saveWorkspace({ ...ws, repoPaths: [...ws.repoPaths, input.path], updatedAt: Date.now() });
        else if (ws.id !== input.workspaceId && has) ctx.store.saveWorkspace({ ...ws, repoPaths: ws.repoPaths.filter((x) => x !== input.path), updatedAt: Date.now() });
      }
    }
    return ctx.store.listKnownRepos();
  });
  handle('repos:listWorkspaces', () => ctx.store.listWorkspaces());
  handle('repos:saveWorkspace', (raw) => {
    const input = raw as Workspace;
    const now = Date.now();
    const repos = [...new Set((input.repoPaths ?? []).map((p) => String(p).trim()).filter(Boolean))];
    const existing = input.id ? ctx.store.getWorkspace(input.id) : undefined;
    const ws: Workspace = {
      id: existing?.id ?? input.id ?? randomUUID(),
      name: (input.name ?? '').trim() || 'Workspace',
      description: input.description?.trim() || undefined,
      color: input.color || DEFAULT_WORKSPACE_COLOR,
      repoPaths: repos,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      serverId: existing?.serverId,
      shared: existing?.shared,
    };
    ctx.store.saveWorkspace(ws);
    syncWorkspaceMembership();
    return ctx.store.listWorkspaces();
  });
  handle('repos:deleteWorkspace', (id) => {
    ctx.store.deleteWorkspace(String(id));
    syncWorkspaceMembership();
    return ctx.store.listWorkspaces();
  });

  handle('layout:get', () => ctx.store.getLayout(ctx.store.getActiveProfileId()));
  handle('layout:set', (raw) => {
    const layout = raw as SessionLayout;
    ctx.store.setLayout({ ...layout, tabs: Array.isArray(layout.tabs) ? layout.tabs : [], activeTabId: layout.activeTabId || 'start' }, ctx.store.getActiveProfileId());
  });

  handle('radar:getPrefs', () => ctx.store.getRadarPrefs());
  handle('radar:setPref', (itemId, prefs) => {
    ctx.store.setRadarPref(String(itemId), (prefs ?? {}) as { pinned?: boolean; snoozed?: boolean });
  });

  // ---------- service invocations ----------
  handle('git:invoke', async (repoPath, command, args) => ctx.git.invoke(String(repoPath), command as never, args as never));
  handle('providers:invoke', async (action, args) => ctx.providers.invoke(String(action) as never, args as never));
  handle('ai:invoke', async (action, args) => ctx.ai.invoke(String(action) as never, args as never));
  handle('agents:invoke', async (action, args) => ctx.agents.invoke(String(action) as never, args as never));
  handle('team:invoke', async (action, args) => ctx.team.invoke(String(action) as never, (args ?? {}) as never));
}

export type { LogEntry, SessionLayout };
