import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export class ServerDb {
  readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:' && process.platform !== 'win32') {
      // The database holds password hashes, JWTs, SSO secrets and audit logs: keep it user-only.
      try { chmodSync(dbPath, 0o600); } catch { /* best effort */ }
    }
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000;');
    this.migrate();
    if (!this.getMeta('jwtSecret')) {
      const provided = process.env.ATLAS_SERVER_SECRET;
      if (provided !== undefined && provided.length < 32) {
        throw new Error('ATLAS_SERVER_SECRET must be at least 32 characters long.');
      }
      this.setMeta('jwtSecret', provided || randomBytes(48).toString('hex'));
    }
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
      CREATE TABLE IF NOT EXISTS orgs (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, domains TEXT NOT NULL DEFAULT '[]',
        ai_policy TEXT NOT NULL DEFAULT '{}', settings TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password_hash TEXT, password_salt TEXT,
        role TEXT NOT NULL DEFAULT 'member', org_id TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen_at INTEGER,
        sso_provider TEXT, sso_subject TEXT, token_version INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS teams (
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT, created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS team_members (team_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (team_id, user_id));
      CREATE TABLE IF NOT EXISTS shared_workspaces (
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT, color TEXT, repos TEXT NOT NULL DEFAULT '[]',
        created_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS activity (
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL, user_id TEXT NOT NULL, repo_name TEXT NOT NULL, repo_path TEXT,
        branch TEXT NOT NULL, modified_files TEXT NOT NULL DEFAULT '[]', ahead INTEGER DEFAULT 0, behind INTEGER DEFAULT 0,
        active_at INTEGER NOT NULL, UNIQUE(user_id, repo_name)
      );
      CREATE TABLE IF NOT EXISTS radar_items (
        org_id TEXT NOT NULL, item_id TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY (org_id, item_id)
      );
      CREATE TABLE IF NOT EXISTS ai_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT, org_id TEXT NOT NULL, user_id TEXT NOT NULL, ts INTEGER NOT NULL,
        provider TEXT, model TEXT, requests INTEGER NOT NULL DEFAULT 1, tokens INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, org_id TEXT, actor_id TEXT, actor_email TEXT,
        action TEXT NOT NULL, target TEXT, detail TEXT, ip TEXT
      );
      CREATE TABLE IF NOT EXISTS directory_entries (
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, repo_url TEXT,
        owner_team_id TEXT, lifecycle TEXT NOT NULL DEFAULT 'experimental', language TEXT, tags TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS org_sso (
        org_id TEXT PRIMARY KEY, domains TEXT NOT NULL DEFAULT '[]', oidc TEXT, saml TEXT, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sso_states (
        state TEXT PRIMARY KEY, org_id TEXT NOT NULL, provider TEXT NOT NULL, poll_token TEXT NOT NULL,
        code_verifier TEXT, nonce TEXT, relay_state TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', token TEXT, error TEXT, consumed INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_audit_org_ts ON audit_logs(org_id, ts DESC);
      CREATE INDEX IF NOT EXISTS idx_ai_usage_org_ts ON ai_usage(org_id, ts DESC);
      CREATE INDEX IF NOT EXISTS idx_activity_org ON activity(org_id, active_at DESC);
    `);
    // Upgrade databases created before token_version existed.
    const userCols = this.db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
    if (!userCols.some((c) => c.name === 'token_version')) {
      this.db.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0');
    }
  }

  getMeta(key: string): string | undefined {
    return (this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  audit(entry: { orgId?: string | null; actorId?: string | null; actorEmail?: string | null; action: string; target?: string; detail?: string; ip?: string }): void {
    this.db.prepare('INSERT INTO audit_logs (ts, org_id, actor_id, actor_email, action, target, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(Date.now(), entry.orgId ?? null, entry.actorId ?? null, entry.actorEmail ?? null, entry.action, entry.target ?? null, entry.detail ?? null, entry.ip ?? null);
  }
}

export function newId(prefix = ''): string {
  return `${prefix}${randomUUID()}`;
}

export function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
