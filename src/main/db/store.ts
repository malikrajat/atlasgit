import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, basename } from 'node:path';
import type {
  AiProviderConfig, AiUsageEntry, AppPreferences, KnownRepo, Profile, ProviderConfig,
  RepoPreference, SessionLayout, Workspace,
} from '../../shared/types';
import { DEFAULT_LAYOUT, defaultPreferences } from '../../shared/defaults';

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class Store {
  readonly db: DatabaseSync;
  readonly path: string;

  constructor(dbPath: string) {
    this.path = dbPath;
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000;');
    this.migrate();
    this.ensureDefaults();
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      /* already closed */
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS preferences (profile_id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS known_repos (path TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS repo_preferences (path TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS layout (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS credentials (id TEXT PRIMARY KEY, cipher BLOB NOT NULL, hint TEXT, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS provider_configs (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_providers (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, provider_id TEXT NOT NULL, model TEXT NOT NULL,
        feature TEXT NOT NULL, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
        requests INTEGER NOT NULL DEFAULT 1, ok INTEGER NOT NULL DEFAULT 1, error TEXT
      );
      CREATE TABLE IF NOT EXISTS radar_prefs (item_id TEXT PRIMARY KEY, pinned INTEGER NOT NULL DEFAULT 0, snoozed INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS undo_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT, repo_path TEXT NOT NULL, label TEXT NOT NULL, kind TEXT NOT NULL,
        before TEXT NOT NULL, after TEXT NOT NULL, head_mode TEXT NOT NULL DEFAULT 'hard', created_at INTEGER NOT NULL, undone INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
  }

  private ensureDefaults(): void {
    if (this.listProfiles().length === 0) {
      const id = randomUUID();
      const profile: Profile = {
        id,
        name: 'Default Profile',
        avatarColor: '#4f9cff',
        initials: 'DP',
        authorName: '',
        authorEmail: '',
        signCommitsByDefault: false,
        signTagsByDefault: false,
        useLocalSshAgent: true,
        syncGitConfig: false,
        createdAt: Date.now(),
      };
      this.db.prepare('INSERT INTO profiles (id, data, created_at) VALUES (?, ?, ?)').run(id, JSON.stringify(profile), profile.createdAt);
      this.db.prepare('INSERT OR REPLACE INTO preferences (profile_id, data) VALUES (?, ?)').run(id, JSON.stringify(defaultPreferences()));
      this.setMeta('activeProfileId', id);
    }
    if (!this.getMeta('activeProfileId')) {
      const first = this.listProfiles()[0];
      if (first) this.setMeta('activeProfileId', first.id);
    }
    if (!this.db.prepare('SELECT 1 FROM layout WHERE id = 1').get()) {
      this.setLayout(DEFAULT_LAYOUT);
    }
  }

  // ---------- meta ----------
  getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  getKv(key: string): string | undefined {
    return (this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined)?.value;
  }

  setKv(key: string, value: string): void {
    this.db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  deleteKv(key: string): void {
    this.db.prepare('DELETE FROM kv WHERE key = ?').run(key);
  }

  // ---------- profiles ----------
  listProfiles(): Profile[] {
    const rows = this.db.prepare('SELECT data FROM profiles ORDER BY created_at ASC').all() as { data: string }[];
    return rows.map((r) => parseJson<Profile>(r.data, {} as Profile));
  }

  getProfile(id: string): Profile | undefined {
    const row = this.db.prepare('SELECT data FROM profiles WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? parseJson<Profile>(row.data, {} as Profile) : undefined;
  }

  createProfile(profile: Profile): Profile {
    this.db.prepare('INSERT INTO profiles (id, data, created_at) VALUES (?, ?, ?)').run(profile.id, JSON.stringify(profile), profile.createdAt);
    this.db.prepare('INSERT OR REPLACE INTO preferences (profile_id, data) VALUES (?, ?)').run(profile.id, JSON.stringify(defaultPreferences()));
    return profile;
  }

  updateProfile(profile: Profile): Profile {
    this.db.prepare('UPDATE profiles SET data = ? WHERE id = ?').run(JSON.stringify(profile), profile.id);
    return profile;
  }

  deleteProfile(id: string): boolean {
    const all = this.listProfiles();
    if (all.length <= 1) return false;
    this.db.prepare('DELETE FROM profiles WHERE id = ?').run(id);
    this.db.prepare('DELETE FROM preferences WHERE profile_id = ?').run(id);
    if (this.getMeta('activeProfileId') === id) {
      const next = this.listProfiles()[0];
      if (next) this.setMeta('activeProfileId', next.id);
    }
    return true;
  }

  getActiveProfileId(): string {
    return this.getMeta('activeProfileId') ?? this.listProfiles()[0]?.id ?? '';
  }

  setActiveProfileId(id: string): void {
    if (!this.getProfile(id)) throw new Error('Profile not found');
    this.setMeta('activeProfileId', id);
  }

  getPreferences(profileId: string): AppPreferences {
    const row = this.db.prepare('SELECT data FROM preferences WHERE profile_id = ?').get(profileId) as { data: string } | undefined;
    const base = defaultPreferences();
    const stored = row ? parseJson<Partial<AppPreferences>>(row.data, {}) : {};
    return {
      ...base,
      ...stored,
      graph: { ...base.graph, ...(stored.graph ?? {}), columnWidths: { ...base.graph.columnWidths, ...(stored.graph?.columnWidths ?? {}) } },
      ai: { ...base.ai, ...(stored.ai ?? {}) },
      shortcuts: { ...base.shortcuts, ...(stored.shortcuts ?? {}) },
    };
  }

  savePreferences(profileId: string, prefs: AppPreferences): void {
    this.db.prepare('INSERT INTO preferences (profile_id, data) VALUES (?, ?) ON CONFLICT(profile_id) DO UPDATE SET data = excluded.data').run(profileId, JSON.stringify(prefs));
  }

  // ---------- repos ----------
  listKnownRepos(): KnownRepo[] {
    const rows = this.db.prepare('SELECT data FROM known_repos').all() as { data: string }[];
    return rows.map((r) => parseJson<KnownRepo>(r.data, {} as KnownRepo)).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
  }

  getKnownRepo(path: string): KnownRepo | undefined {
    const row = this.db.prepare('SELECT data FROM known_repos WHERE path = ?').get(path) as { data: string } | undefined;
    return row ? parseJson<KnownRepo>(row.data, {} as KnownRepo) : undefined;
  }

  upsertKnownRepo(repo: KnownRepo): KnownRepo {
    this.db.prepare('INSERT INTO known_repos (path, data) VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data').run(repo.path, JSON.stringify(repo));
    return repo;
  }

  touchKnownRepo(path: string, partial: Partial<KnownRepo> = {}): KnownRepo {
    const existing = this.getKnownRepo(path);
    const repo: KnownRepo = {
      path,
      name: basename(path),
      bookmark: false,
      lastOpenedAt: Date.now(),
      ...existing,
      ...partial,
    };
    return this.upsertKnownRepo(repo);
  }

  removeKnownRepo(path: string): void {
    this.db.prepare('DELETE FROM known_repos WHERE path = ?').run(path);
  }

  getRepoPreference(path: string): RepoPreference {
    const row = this.db.prepare('SELECT data FROM repo_preferences WHERE path = ?').get(path) as { data: string } | undefined;
    return row ? parseJson<RepoPreference>(row.data, { path }) : { path };
  }

  saveRepoPreference(pref: RepoPreference): RepoPreference {
    this.db.prepare('INSERT INTO repo_preferences (path, data) VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data').run(pref.path, JSON.stringify(pref));
    return pref;
  }

  // ---------- workspaces ----------
  listWorkspaces(): Workspace[] {
    const rows = this.db.prepare('SELECT data FROM workspaces ORDER BY updated_at DESC').all() as { data: string }[];
    return rows.map((r) => parseJson<Workspace>(r.data, {} as Workspace));
  }

  getWorkspace(id: string): Workspace | undefined {
    const row = this.db.prepare('SELECT data FROM workspaces WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? parseJson<Workspace>(row.data, {} as Workspace) : undefined;
  }

  saveWorkspace(ws: Workspace): Workspace {
    this.db.prepare('INSERT INTO workspaces (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').run(ws.id, JSON.stringify(ws), ws.updatedAt);
    return ws;
  }

  deleteWorkspace(id: string): void {
    this.db.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
  }

  // ---------- layout (profile-scoped so each profile restores its own tabs) ----------
  getLayout(profileId = this.getActiveProfileId()): SessionLayout {
    const scoped = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(`sessionLayout:${profileId}`) as { value: string } | undefined;
    if (scoped) return { ...DEFAULT_LAYOUT, ...parseJson<Partial<SessionLayout>>(scoped.value, {}) };
    const row = this.db.prepare('SELECT data FROM layout WHERE id = 1').get() as { data: string } | undefined;
    return row ? { ...DEFAULT_LAYOUT, ...parseJson<Partial<SessionLayout>>(row.data, {}) } : DEFAULT_LAYOUT;
  }

  setLayout(layout: SessionLayout, profileId = this.getActiveProfileId()): void {
    this.db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`sessionLayout:${profileId}`, JSON.stringify(layout));
    this.db.prepare('INSERT INTO layout (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').run(JSON.stringify(layout));
  }

  // ---------- credentials ----------
  setCredential(id: string, cipher: Uint8Array, hint: string): void {
    this.db.prepare('INSERT INTO credentials (id, cipher, hint, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET cipher = excluded.cipher, hint = excluded.hint, updated_at = excluded.updated_at')
      .run(id, cipher, hint, Date.now());
  }

  getCredential(id: string): { cipher: Uint8Array; hint: string } | undefined {
    const row = this.db.prepare('SELECT cipher, hint FROM credentials WHERE id = ?').get(id) as { cipher: Uint8Array; hint: string | null } | undefined;
    return row ? { cipher: row.cipher, hint: row.hint ?? '' } : undefined;
  }

  deleteCredential(id: string): void {
    this.db.prepare('DELETE FROM credentials WHERE id = ?').run(id);
  }

  // ---------- providers / AI configs ----------
  listProviderConfigs(): ProviderConfig[] {
    const rows = this.db.prepare('SELECT data FROM provider_configs').all() as { data: string }[];
    return rows.map((r) => parseJson<ProviderConfig>(r.data, {} as ProviderConfig));
  }

  getProviderConfig(id: string): ProviderConfig | undefined {
    const row = this.db.prepare('SELECT data FROM provider_configs WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? parseJson<ProviderConfig>(row.data, {} as ProviderConfig) : undefined;
  }

  saveProviderConfig(config: ProviderConfig): void {
    this.db.prepare('INSERT INTO provider_configs (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').run(config.id, JSON.stringify(config));
  }

  deleteProviderConfig(id: string): void {
    this.db.prepare('DELETE FROM provider_configs WHERE id = ?').run(id);
  }

  listAiProviders(): AiProviderConfig[] {
    const rows = this.db.prepare('SELECT data FROM ai_providers').all() as { data: string }[];
    return rows.map((r) => parseJson<AiProviderConfig>(r.data, {} as AiProviderConfig));
  }

  getAiProvider(id: string): AiProviderConfig | undefined {
    const row = this.db.prepare('SELECT data FROM ai_providers WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? parseJson<AiProviderConfig>(row.data, {} as AiProviderConfig) : undefined;
  }

  saveAiProvider(config: AiProviderConfig): void {
    this.db.prepare('INSERT INTO ai_providers (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').run(config.id, JSON.stringify(config));
  }

  deleteAiProvider(id: string): void {
    this.db.prepare('DELETE FROM ai_providers WHERE id = ?').run(id);
  }

  // ---------- AI usage ----------
  addAiUsage(entry: Omit<AiUsageEntry, 'id'>): void {
    this.db.prepare('INSERT INTO ai_usage (ts, provider_id, model, feature, input_tokens, output_tokens, requests, ok, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(entry.ts, entry.providerId, entry.model, entry.feature, entry.inputTokens, entry.outputTokens, entry.requests, entry.ok ? 1 : 0, entry.error ?? null);
  }

  listAiUsage(limit = 100): AiUsageEntry[] {
    const rows = this.db.prepare('SELECT * FROM ai_usage ORDER BY id DESC LIMIT ?').all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id), ts: Number(r.ts), providerId: String(r.provider_id), model: String(r.model), feature: String(r.feature) as AiUsageEntry['feature'],
      inputTokens: Number(r.input_tokens), outputTokens: Number(r.output_tokens), requests: Number(r.requests), ok: Number(r.ok) === 1, error: r.error ? String(r.error) : undefined,
    }));
  }

  aiUsageToday(now = Date.now()): { requests: number; tokens: number } {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const row = this.db.prepare('SELECT COALESCE(SUM(requests), 0) AS requests, COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens FROM ai_usage WHERE ts >= ?').get(start.getTime()) as { requests: number; tokens: number };
    return { requests: Number(row.requests), tokens: Number(row.tokens) };
  }

  clearAiUsage(): void {
    this.db.exec('DELETE FROM ai_usage');
  }

  // ---------- radar prefs ----------
  getRadarPrefs(): Record<string, { pinned: boolean; snoozed: boolean }> {
    const rows = this.db.prepare('SELECT item_id, pinned, snoozed FROM radar_prefs').all() as { item_id: string; pinned: number; snoozed: number }[];
    const out: Record<string, { pinned: boolean; snoozed: boolean }> = {};
    for (const r of rows) out[r.item_id] = { pinned: r.pinned === 1, snoozed: r.snoozed === 1 };
    return out;
  }

  setRadarPref(itemId: string, prefs: { pinned?: boolean; snoozed?: boolean }): void {
    const current = (this.db.prepare('SELECT pinned, snoozed FROM radar_prefs WHERE item_id = ?').get(itemId) as { pinned: number; snoozed: number } | undefined) ?? { pinned: 0, snoozed: 0 };
    const pinned = prefs.pinned === undefined ? current.pinned : prefs.pinned ? 1 : 0;
    const snoozed = prefs.snoozed === undefined ? current.snoozed : prefs.snoozed ? 1 : 0;
    this.db.prepare('INSERT INTO radar_prefs (item_id, pinned, snoozed) VALUES (?, ?, ?) ON CONFLICT(item_id) DO UPDATE SET pinned = excluded.pinned, snoozed = excluded.snoozed').run(itemId, pinned, snoozed);
  }

  // ---------- undo journal ----------
  addUndoEntry(entry: { repoPath: string; label: string; kind: string; before: unknown; after: unknown; headMode: string }): number {
    // A new operation invalidates the redo tail.
    this.db.prepare('DELETE FROM undo_entries WHERE repo_path = ? AND undone = 1').run(entry.repoPath);
    const res = this.db.prepare('INSERT INTO undo_entries (repo_path, label, kind, before, after, head_mode, created_at, undone) VALUES (?, ?, ?, ?, ?, ?, ?, 0)')
      .run(entry.repoPath, entry.label, entry.kind, JSON.stringify(entry.before), JSON.stringify(entry.after), entry.headMode, Date.now());
    // Keep the last 50 entries per repo.
    this.db.prepare('DELETE FROM undo_entries WHERE repo_path = ? AND id NOT IN (SELECT id FROM undo_entries WHERE repo_path = ? ORDER BY id DESC LIMIT 50)').run(entry.repoPath, entry.repoPath);
    return Number(res.lastInsertRowid);
  }

  getUndoTop(repoPath: string): UndoRow | undefined {
    return this.db.prepare('SELECT * FROM undo_entries WHERE repo_path = ? AND undone = 0 ORDER BY id DESC LIMIT 1').get(repoPath) as UndoRow | undefined;
  }

  getRedoTop(repoPath: string): UndoRow | undefined {
    return this.db.prepare('SELECT * FROM undo_entries WHERE repo_path = ? AND undone = 1 ORDER BY id ASC LIMIT 1').get(repoPath) as UndoRow | undefined;
  }

  markUndone(id: number, undone: boolean): void {
    this.db.prepare('UPDATE undo_entries SET undone = ? WHERE id = ?').run(undone ? 1 : 0, id);
  }

  clearUndo(repoPath: string): void {
    this.db.prepare('DELETE FROM undo_entries WHERE repo_path = ?').run(repoPath);
  }
}

export interface UndoRow {
  id: number;
  repo_path: string;
  label: string;
  kind: string;
  before: string;
  after: string;
  head_mode: string;
  created_at: number;
  undone: number;
}

export function existingDbPath(path: string): boolean {
  return existsSync(path);
}
