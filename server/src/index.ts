import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, join } from 'node:path';
import { SAML } from '@node-saml/node-saml';
import { ServerDb, newId, parseJson } from './db';
import { authenticate, hashPassword, loadUser, requireRole, revokeUserTokens, roleAtLeast, signToken, verifyPassword, type Role } from './auth';

export interface ServerOptions {
  dbPath?: string;
  publicUrl?: string;
  host?: string;
  port?: number;
  logger?: boolean;
}

interface OrgRow {
  id: string; name: string; slug: string; domains: string; ai_policy: string; settings: string; created_at: number;
}

const DEFAULT_POLICY = {
  byokEnabled: true,
  allowedProviders: [] as string[],
  redactSecrets: false,
  dailyRequestLimit: 0,
  dailyTokenLimit: 0,
  requireSendConfirmation: false,
  allowedIntegrations: [] as string[],
};

function slugify(name: string): string {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'org';
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function emailValid(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function validHttpUrl(raw: string): boolean {
  try {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 2048) return false;
    // Reject whitespace/control characters and backslashes before WHATWG URL normalization.
    if (/[\s\x00-\x1f\x7f\\]/.test(trimmed)) return false;
    const u = new URL(trimmed);
    if (u.username || u.password) return false;
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const ip = isIP(h);
    const loopback = h === 'localhost'
      || (ip === 4 && h.split('.')[0] === '127')
      || (ip === 6 && h === '::1');
    // Remote endpoints must use HTTPS; plain HTTP is accepted only for exact loopback hosts.
    return u.protocol === 'https:' || loopback;
  } catch {
    return false;
  }
}

function orgView(db: ServerDb, orgId: string) {
  const row = db.db.prepare('SELECT * FROM orgs WHERE id = ?').get(orgId) as OrgRow | undefined;
  if (!row) return null;
  return {
    id: row.id, name: row.name, slug: row.slug,
    domains: parseJson<string[]>(row.domains, []),
    aiPolicy: { ...DEFAULT_POLICY, ...parseJson<Record<string, unknown>>(row.ai_policy, {}) },
    settings: parseJson<Record<string, unknown>>(row.settings, {}),
  };
}

function pageHtml(title: string, message: string): string {
  const safe = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c));
  return `<!doctype html><html><head><meta charset="utf-8"><title>${safe(title)}</title><style>body{font-family:Segoe UI,system-ui,sans-serif;background:#0e121b;color:#e7edf8;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}main{max-width:520px;padding:32px;background:#182033;border:1px solid #2a3550;border-radius:14px}h1{font-size:20px;margin-top:0}p{line-height:1.5;color:#aebbd3}</style></head><body><main><h1>${safe(title)}</h1><p>${safe(message)}</p></main></body></html>`;
}

export async function buildServer(opts: ServerOptions = {}): Promise<{ app: FastifyInstance; db: ServerDb }> {
  const db = new ServerDb(opts.dbPath ?? process.env.ATLAS_SERVER_DB ?? join(process.cwd(), 'server-data', 'atlasgit-server.db'));
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 2 * 1024 * 1024 });
  // Same-origin only by default (the desktop client talks to the server from Rust, not a browser).
  // Set ATLAS_CORS_ORIGINS to a comma-separated allowlist only if a browser app needs CORS.
  const allowedOrigins = (process.env.ATLAS_CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  await app.register(cors, { origin: allowedOrigins.length > 0 ? allowedOrigins : false, credentials: false });
  await app.register(rateLimit, { global: false });
  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  });
  const ssoCleanup = setInterval(() => {
    try { db.db.prepare('DELETE FROM sso_states WHERE expires_at < ?').run(Date.now() - 60 * 60 * 1000); } catch { /* ignore */ }
  }, 30 * 60 * 1000);
  ssoCleanup.unref?.();
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    try {
      const params: Record<string, string> = {};
      new URLSearchParams(body as string).forEach((v, k) => { params[k] = v; });
      done(null, params);
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  let port = opts.port ?? Number(process.env.PORT ?? 4620);
  const publicUrl = () => (opts.publicUrl ?? process.env.ATLAS_PUBLIC_URL ?? `http://127.0.0.1:${port}`).replace(/\/+$/, '');
  const auth = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => { authenticate(db, req, reply); };

  // ---------- health ----------
  app.get('/api/health', async () => ({ ok: true, name: 'atlasgit Team Server', version: '1.0.0', time: new Date().toISOString() }));

  // ---------- auth ----------
  function orgSlugUnique(base: string): string {
    let slug = slugify(base);
    let i = 1;
    while (db.db.prepare('SELECT 1 FROM orgs WHERE slug = ?').get(slug)) {
      slug = `${slugify(base)}-${i}`;
      i += 1;
    }
    return slug;
  }

  function createOrg(name: string, ownerEmail: string): string {
    const id = newId('org_');
    const slug = orgSlugUnique(name);
    db.db.prepare('INSERT INTO orgs (id, name, slug, domains, ai_policy, settings, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, name.trim(), slug, '[]', JSON.stringify(DEFAULT_POLICY), '{}', Date.now());
    let domain = '';
    if (emailValid(ownerEmail)) domain = ownerEmail.split('@')[1].toLowerCase();
    if (domain) db.db.prepare('UPDATE orgs SET domains = ? WHERE id = ?').run(JSON.stringify([domain]), id);
    return id;
  }

  function createUser(orgId: string, email: string, name: string, role: Role, password?: string): { id: string } {
    const id = newId('usr_');
    const creds = password ? hashPassword(password) : { hash: null, salt: null };
    db.db.prepare('INSERT INTO users (id, email, name, password_hash, password_salt, role, org_id, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, email.toLowerCase().trim(), name.trim(), creds.hash, creds.salt, role, orgId, Date.now(), Date.now());
    return { id };
  }

  function authPayload(userId: string, token?: string) {
    const user = loadUser(db, userId)!;
    const org = orgView(db, user.orgId)!;
    const teamIds = (db.db.prepare('SELECT team_id FROM team_members WHERE user_id = ?').all(userId) as { team_id: string }[]).map((r) => r.team_id);
    return { token: token ?? signToken(db, userId), user: { ...user, teamIds }, org };
  }

  const authRate = { rateLimit: { max: 20, timeWindow: '1 minute' } };
  const ssoRate = { rateLimit: { max: 60, timeWindow: '1 minute' } };

  app.post('/api/auth/register', { config: authRate }, async (req, reply) => {
    if (process.env.ATLAS_DISABLE_REGISTRATION === '1' || process.env.ATLAS_DISABLE_REGISTRATION === 'true') {
      return reply.code(403).send({ error: 'registration_disabled', message: 'Self-service registration is disabled on this server. Ask an administrator for an account.' });
    }
    const b = (req.body ?? {}) as Record<string, unknown>;
    const email = str(b.email).trim().toLowerCase();
    const password = str(b.password);
    const name = str(b.name).trim();
    const orgName = str(b.orgName).trim() || `${name || 'My'} Organization`;
    if (!emailValid(email)) return reply.code(400).send({ error: 'validation', message: 'Enter a valid email address.' });
    if (password.length < 8) return reply.code(400).send({ error: 'validation', message: 'Password must be at least 8 characters.' });
    if (!name) return reply.code(400).send({ error: 'validation', message: 'Name is required.' });
    if (db.db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return reply.code(409).send({ error: 'conflict', message: 'An account with this email already exists.' });
    const orgId = createOrg(orgName, email);
    const user = createUser(orgId, email, name, 'owner', password);
    db.audit({ orgId, actorId: user.id, actorEmail: email, action: 'auth.register', target: orgId, ip: req.ip });
    return reply.code(201).send(authPayload(user.id));
  });

  app.post('/api/auth/login', { config: authRate }, async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const email = str(b.email).trim().toLowerCase();
    const password = str(b.password);
    const row = db.db.prepare('SELECT id, password_hash, password_salt, org_id FROM users WHERE email = ?').get(email) as Record<string, unknown> | undefined;
    if (!row) return reply.code(401).send({ error: 'invalid_credentials', message: 'Incorrect email or password.' });
    if (!row.password_hash) return reply.code(401).send({ error: 'sso_required', message: 'This account uses single sign-on. Sign in with SSO instead.' });
    if (!verifyPassword(password, String(row.password_hash), String(row.password_salt))) {
      db.audit({ orgId: String(row.org_id), actorId: String(row.id), actorEmail: email, action: 'auth.login.failed', ip: req.ip });
      return reply.code(401).send({ error: 'invalid_credentials', message: 'Incorrect email or password.' });
    }
    db.audit({ orgId: String(row.org_id), actorId: String(row.id), actorEmail: email, action: 'auth.login', ip: req.ip });
    return authPayload(String(row.id));
  });

  app.post('/api/auth/logout', { preHandler: auth }, async (req) => {
    if (req.user) {
      // Revoke all tokens issued for this account so a stolen/leaked token stops working.
      revokeUserTokens(db, req.user.id);
      db.audit({ orgId: req.user.orgId, actorId: req.user.id, actorEmail: req.user.email, action: 'auth.logout', ip: req.ip });
    }
    return { ok: true };
  });

  app.get('/api/me', { preHandler: auth }, async (req) => {
    const user = req.user!;
    return authPayload(user.id, '') && { ...authPayload(user.id), token: undefined };
  });

  app.patch('/api/me', { preHandler: auth }, async (req, reply) => {
    const user = req.user!;
    const name = str((req.body as Record<string, unknown>)?.name).trim();
    if (!name) return reply.code(400).send({ error: 'validation', message: 'Name is required.' });
    db.db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, user.id);
    return { user: { ...loadUser(db, user.id)! } };
  });

  // ---------- org ----------
  app.patch('/api/org', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const name = str((req.body as Record<string, unknown>)?.name).trim();
    if (!name) return reply.code(400).send({ error: 'validation', message: 'Organization name is required.' });
    db.db.prepare('UPDATE orgs SET name = ? WHERE id = ?').run(name, req.user!.orgId);
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'org.update', target: req.user!.orgId, detail: name, ip: req.ip });
    return { org: orgView(db, req.user!.orgId) };
  });

  // ---------- members ----------
  function memberList(orgId: string) {
    const users = db.db.prepare('SELECT id, email, name, role, last_seen_at, sso_provider FROM users WHERE org_id = ? ORDER BY created_at ASC').all(orgId) as Record<string, unknown>[];
    const teamRows = db.db.prepare('SELECT tm.team_id, tm.user_id FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.org_id = ?').all(orgId) as { team_id: string; user_id: string }[];
    const now = Date.now();
    return users.map((u) => ({
      id: String(u.id), email: String(u.email), name: String(u.name), role: String(u.role),
      status: u.last_seen_at && now - Number(u.last_seen_at) < 5 * 60 * 1000 ? 'active' : 'away',
      lastSeenAt: u.last_seen_at ? Number(u.last_seen_at) : undefined,
      teamIds: teamRows.filter((t) => t.user_id === u.id).map((t) => t.team_id),
    }));
  }

  app.get('/api/members', { preHandler: auth }, async (req) => memberList(req.user!.orgId));

  app.post('/api/members', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const email = str(b.email).trim().toLowerCase();
    const name = str(b.name).trim();
    const password = str(b.password);
    const role = (str(b.role, 'member') as Role);
    if (!emailValid(email) || !name || password.length < 8) return reply.code(400).send({ error: 'validation', message: 'Valid email, name and an 8+ character password are required.' });
    if (!['owner', 'admin', 'member', 'viewer'].includes(role)) return reply.code(400).send({ error: 'validation', message: 'Invalid role.' });
    // Privilege escalation guard: only an owner can create another owner.
    if (role === 'owner' && req.user!.role !== 'owner') {
      return reply.code(403).send({ error: 'forbidden', message: 'Only an organization owner can grant the owner role.' });
    }
    if (db.db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return reply.code(409).send({ error: 'conflict', message: 'Email already exists.' });
    const created = createUser(req.user!.orgId, email, name, role, password);
    for (const teamId of arr(b.teamIds).map(String)) {
      const team = db.db.prepare('SELECT 1 FROM teams WHERE id = ? AND org_id = ?').get(teamId, req.user!.orgId);
      if (team) db.db.prepare('INSERT OR IGNORE INTO team_members (team_id, user_id) VALUES (?, ?)').run(teamId, created.id);
    }
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'member.create', target: created.id, detail: `${email} (${role})`, ip: req.ip });
    return reply.code(201).send(memberList(req.user!.orgId).find((m) => m.id === created.id));
  });

  app.patch('/api/members/:id', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const { id } = req.params as { id: string };
    const b = (req.body ?? {}) as Record<string, unknown>;
    const role = str(b.role) as Role;
    const target = db.db.prepare('SELECT id, role, org_id FROM users WHERE id = ? AND org_id = ?').get(id, req.user!.orgId) as Record<string, unknown> | undefined;
    if (!target) return reply.code(404).send({ error: 'not_found', message: 'Member not found.' });
    if (!['owner', 'admin', 'member', 'viewer'].includes(role)) return reply.code(400).send({ error: 'validation', message: 'Invalid role.' });
    // Privilege escalation guards: an account cannot change its own role, admins cannot
    // modify owners/admins or grant those roles, and the last owner can never be demoted.
    if (id === req.user!.id) return reply.code(400).send({ error: 'validation', message: 'You cannot change your own role.' });
    if (req.user!.role !== 'owner') {
      if (target.role === 'owner' || target.role === 'admin') {
        return reply.code(403).send({ error: 'forbidden', message: 'Only an organization owner can modify admin or owner accounts.' });
      }
      if (role === 'owner' || role === 'admin') {
        return reply.code(403).send({ error: 'forbidden', message: 'Only an organization owner can grant admin or owner roles.' });
      }
    }
    if (target.role === 'owner' && role !== 'owner') {
      const owners = db.db.prepare("SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND role = 'owner'").get(req.user!.orgId) as { n: number };
      if (Number(owners.n) <= 1) return reply.code(400).send({ error: 'validation', message: 'An organization needs at least one owner.' });
    }
    db.db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
    if (b.teamIds !== undefined) {
      db.db.prepare('DELETE FROM team_members WHERE user_id = ?').run(id);
      for (const teamId of arr(b.teamIds).map(String)) {
        if (db.db.prepare('SELECT 1 FROM teams WHERE id = ? AND org_id = ?').get(teamId, req.user!.orgId)) db.db.prepare('INSERT OR IGNORE INTO team_members (team_id, user_id) VALUES (?, ?)').run(teamId, id);
      }
    }
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'member.update', target: id, detail: `role=${role}`, ip: req.ip });
    return memberList(req.user!.orgId).find((m) => m.id === id);
  });

  app.delete('/api/members/:id', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const { id } = req.params as { id: string };
    if (id === req.user!.id) return reply.code(400).send({ error: 'validation', message: 'You cannot remove your own account.' });
    const target = db.db.prepare('SELECT id, role FROM users WHERE id = ? AND org_id = ?').get(id, req.user!.orgId) as Record<string, unknown> | undefined;
    if (!target) return reply.code(404).send({ error: 'not_found', message: 'Member not found.' });
    if (req.user!.role !== 'owner' && (target.role === 'owner' || target.role === 'admin')) {
      return reply.code(403).send({ error: 'forbidden', message: 'Only an organization owner can remove admin or owner accounts.' });
    }
    if (target.role === 'owner') {
      const owners = db.db.prepare("SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND role = 'owner'").get(req.user!.orgId) as { n: number };
      if (Number(owners.n) <= 1) return reply.code(400).send({ error: 'validation', message: 'An organization needs at least one owner.' });
    }
    db.db.prepare('DELETE FROM team_members WHERE user_id = ?').run(id);
    db.db.prepare('DELETE FROM users WHERE id = ?').run(id);
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'member.remove', target: id, ip: req.ip });
    return { ok: true };
  });

  // ---------- teams ----------
  function teamView(orgId: string, id: string) {
    const t = db.db.prepare('SELECT id, name, description, created_at FROM teams WHERE id = ? AND org_id = ?').get(id, orgId) as Record<string, unknown> | undefined;
    if (!t) return null;
    const memberIds = (db.db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(id) as { user_id: string }[]).map((r) => r.user_id);
    return { id: String(t.id), name: String(t.name), description: t.description ? String(t.description) : undefined, memberIds };
  }

  app.get('/api/teams', { preHandler: auth }, async (req) => {
    const rows = db.db.prepare('SELECT id FROM teams WHERE org_id = ? ORDER BY created_at ASC').all(req.user!.orgId) as { id: string }[];
    return rows.map((r) => teamView(req.user!.orgId, r.id)).filter(Boolean);
  });

  function setTeamMembers(teamId: string, orgId: string, memberIds: unknown[]): void {
    db.db.prepare('DELETE FROM team_members WHERE team_id = ?').run(teamId);
    for (const uid of memberIds.map(String)) {
      if (db.db.prepare('SELECT 1 FROM users WHERE id = ? AND org_id = ?').get(uid, orgId)) db.db.prepare('INSERT OR IGNORE INTO team_members (team_id, user_id) VALUES (?, ?)').run(teamId, uid);
    }
  }

  app.post('/api/teams', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const name = str(b.name).trim();
    if (!name) return reply.code(400).send({ error: 'validation', message: 'Team name is required.' });
    const id = newId('team_');
    db.db.prepare('INSERT INTO teams (id, org_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)').run(id, req.user!.orgId, name, str(b.description) || null, Date.now());
    setTeamMembers(id, req.user!.orgId, arr(b.memberIds));
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'team.create', target: id, detail: name, ip: req.ip });
    return reply.code(201).send(teamView(req.user!.orgId, id));
  });

  app.patch('/api/teams/:id', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const { id } = req.params as { id: string };
    const existing = teamView(req.user!.orgId, id);
    if (!existing) return reply.code(404).send({ error: 'not_found', message: 'Team not found.' });
    const b = (req.body ?? {}) as Record<string, unknown>;
    db.db.prepare('UPDATE teams SET name = ?, description = ? WHERE id = ?').run(str(b.name, existing.name).trim() || existing.name, b.description !== undefined ? str(b.description) || null : existing.description ?? null, id);
    if (b.memberIds !== undefined) setTeamMembers(id, req.user!.orgId, arr(b.memberIds));
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'team.update', target: id, ip: req.ip });
    return teamView(req.user!.orgId, id);
  });

  app.delete('/api/teams/:id', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const { id } = req.params as { id: string };
    if (!teamView(req.user!.orgId, id)) return reply.code(404).send({ error: 'not_found', message: 'Team not found.' });
    db.db.prepare('DELETE FROM team_members WHERE team_id = ?').run(id);
    db.db.prepare('DELETE FROM teams WHERE id = ?').run(id);
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'team.delete', target: id, ip: req.ip });
    return { ok: true };
  });

  // ---------- shared repo groups ----------
  function sharedView(row: Record<string, unknown>) {
    return {
      id: String(row.id), name: String(row.name), description: row.description ? String(row.description) : undefined,
      color: row.color ? String(row.color) : undefined, repos: parseJson<unknown[]>(row.repos, []),
      createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
    };
  }

  app.get('/api/workspaces', { preHandler: auth }, async (req) => {
    const rows = db.db.prepare('SELECT * FROM shared_workspaces WHERE org_id = ? ORDER BY updated_at DESC').all(req.user!.orgId) as Record<string, unknown>[];
    return rows.map(sharedView);
  });

  app.post('/api/workspaces', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const name = str(b.name).trim();
    if (!name) return reply.code(400).send({ error: 'validation', message: 'Repo group name is required.' });
    const id = newId('ws_');
    const now = Date.now();
    db.db.prepare('INSERT INTO shared_workspaces (id, org_id, name, description, color, repos, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, req.user!.orgId, name, str(b.description) || null, str(b.color) || '#4f9cff', JSON.stringify(arr(b.repos)), req.user!.id, now, now);
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'repoGroup.shared.create', target: id, detail: name, ip: req.ip });
    const row = db.db.prepare('SELECT * FROM shared_workspaces WHERE id = ?').get(id) as Record<string, unknown>;
    return reply.code(201).send(sharedView(row));
  });

  app.patch('/api/workspaces/:id', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const { id } = req.params as { id: string };
    const row = db.db.prepare('SELECT * FROM shared_workspaces WHERE id = ? AND org_id = ?').get(id, req.user!.orgId) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'not_found', message: 'Shared repo group not found.' });
    const b = (req.body ?? {}) as Record<string, unknown>;
    db.db.prepare('UPDATE shared_workspaces SET name = ?, description = ?, color = ?, repos = ?, updated_at = ? WHERE id = ?')
      .run(str(b.name, String(row.name)).trim() || String(row.name), b.description !== undefined ? str(b.description) || null : (row.description as string | null), str(b.color, String(row.color ?? '#4f9cff')), b.repos !== undefined ? JSON.stringify(arr(b.repos)) : String(row.repos), Date.now(), id);
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'repoGroup.shared.update', target: id, ip: req.ip });
    return sharedView(db.db.prepare('SELECT * FROM shared_workspaces WHERE id = ?').get(id) as Record<string, unknown>);
  });

  app.delete('/api/workspaces/:id', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const { id } = req.params as { id: string };
    const row = db.db.prepare('SELECT id FROM shared_workspaces WHERE id = ? AND org_id = ?').get(id, req.user!.orgId);
    if (!row) return reply.code(404).send({ error: 'not_found', message: 'Shared repo group not found.' });
    db.db.prepare('DELETE FROM shared_workspaces WHERE id = ?').run(id);
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'repoGroup.shared.delete', target: id, ip: req.ip });
    return { ok: true };
  });

  // ---------- activity ----------
  function activityView(row: Record<string, unknown>, userName?: string) {
    return {
      id: String(row.id), userId: String(row.user_id), userName: userName ?? (row.user_name ? String(row.user_name) : undefined),
      repoPath: row.repo_path ? String(row.repo_path) : undefined, repoName: String(row.repo_name), branch: String(row.branch),
      modifiedFiles: parseJson<string[]>(row.modified_files, []), ahead: Number(row.ahead ?? 0), behind: Number(row.behind ?? 0), activeAt: Number(row.active_at),
    };
  }

  app.post('/api/activity', { preHandler: auth }, async (req, reply) => {
    const user = req.user!;
    if (!roleAtLeast(user.role, 'member')) return reply.code(403).send({ error: 'forbidden', message: 'Viewers cannot publish activity.' });
    const b = (req.body ?? {}) as Record<string, unknown>;
    const repoName = str(b.repoName).trim();
    const branch = str(b.branch).trim();
    if (!repoName || !branch) return reply.code(400).send({ error: 'validation', message: 'repoName and branch are required.' });
    const files = arr(b.modifiedFiles).map(String).slice(0, 500);
    const existing = db.db.prepare('SELECT id FROM activity WHERE user_id = ? AND repo_name = ?').get(user.id, repoName) as { id: string } | undefined;
    const now = Date.now();
    const id = existing?.id ?? newId('act_');
    if (existing) {
      db.db.prepare('UPDATE activity SET repo_path = ?, branch = ?, modified_files = ?, ahead = ?, behind = ?, active_at = ? WHERE id = ?')
        .run(str(b.repoPath) || null, branch, JSON.stringify(files), num(b.ahead), num(b.behind), now, id);
    } else {
      db.db.prepare('INSERT INTO activity (id, org_id, user_id, repo_name, repo_path, branch, modified_files, ahead, behind, active_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, user.orgId, user.id, repoName, str(b.repoPath) || null, branch, JSON.stringify(files), num(b.ahead), num(b.behind), now);
    }
    db.db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, user.id);
    db.audit({ orgId: user.orgId, actorId: user.id, actorEmail: user.email, action: 'activity.publish', target: `${repoName}:${branch}`, ip: req.ip });
    return activityView({ id, user_id: user.id, repo_name: repoName, repo_path: str(b.repoPath) || null, branch, modified_files: JSON.stringify(files), ahead: num(b.ahead), behind: num(b.behind), active_at: now }, user.name);
  });

  app.get('/api/activity', { preHandler: auth }, async (req) => {
    const since = Date.now() - 24 * 60 * 60 * 1000;
    const rows = db.db.prepare('SELECT a.*, u.name AS user_name FROM activity a JOIN users u ON u.id = a.user_id WHERE a.org_id = ? AND a.active_at >= ? ORDER BY a.active_at DESC LIMIT 500').all(req.user!.orgId, since) as Record<string, unknown>[];
    return rows.map((r) => activityView(r));
  });

  // ---------- radar ----------
  app.post('/api/radar', { preHandler: auth }, async (req, reply) => {
    const user = req.user!;
    if (!roleAtLeast(user.role, 'member')) return reply.code(403).send({ error: 'forbidden', message: 'Viewers cannot publish Radar items.' });
    const itemRaw = ((req.body ?? {}) as Record<string, unknown>).item;
    const item = itemRaw && typeof itemRaw === 'object' ? { ...(itemRaw as Record<string, unknown>) } : null;
    if (!item || !str(item.id) || !str(item.title) || !str(item.kind)) return reply.code(400).send({ error: 'validation', message: 'item.id, item.title and item.kind are required.' });
    item.author = user.name;
    item.authorId = user.id;
    item.updatedAt = new Date().toISOString();
    const now = Date.now();
    db.db.prepare('INSERT INTO radar_items (org_id, item_id, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(org_id, item_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
      .run(user.orgId, String(item.id), JSON.stringify(item), now);
    db.audit({ orgId: user.orgId, actorId: user.id, actorEmail: user.email, action: 'radar.publish', target: String(item.id), detail: `${str(item.kind)}: ${str(item.title)}`.slice(0, 200), ip: req.ip });
    return item;
  });

  app.get('/api/radar', { preHandler: auth }, async (req) => {
    const rows = db.db.prepare('SELECT data FROM radar_items WHERE org_id = ? ORDER BY updated_at DESC LIMIT 500').all(req.user!.orgId) as { data: string }[];
    const items = rows.map((r) => parseJson<Record<string, unknown>>(r.data, {}));
    items.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
    return items;
  });

  // ---------- AI policies & usage ----------
  app.get('/api/policies', { preHandler: auth }, async (req) => orgView(db, req.user!.orgId)!.aiPolicy);

  app.put('/api/policies', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const current = orgView(db, req.user!.orgId)!.aiPolicy as Record<string, unknown>;
    const next = {
      ...DEFAULT_POLICY, ...current,
      byokEnabled: b.byokEnabled === undefined ? current.byokEnabled : Boolean(b.byokEnabled),
      allowedProviders: b.allowedProviders !== undefined ? arr(b.allowedProviders).map(String) : current.allowedProviders,
      redactSecrets: b.redactSecrets === undefined ? current.redactSecrets : Boolean(b.redactSecrets),
      dailyRequestLimit: b.dailyRequestLimit !== undefined ? Math.max(0, num(b.dailyRequestLimit)) : current.dailyRequestLimit,
      dailyTokenLimit: b.dailyTokenLimit !== undefined ? Math.max(0, num(b.dailyTokenLimit)) : current.dailyTokenLimit,
      requireSendConfirmation: b.requireSendConfirmation === undefined ? current.requireSendConfirmation : Boolean(b.requireSendConfirmation),
      allowedIntegrations: b.allowedIntegrations !== undefined ? arr(b.allowedIntegrations).map(String) : current.allowedIntegrations,
    };
    db.db.prepare('UPDATE orgs SET ai_policy = ? WHERE id = ?').run(JSON.stringify(next), req.user!.orgId);
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'policy.update', target: req.user!.orgId, detail: JSON.stringify(next).slice(0, 300), ip: req.ip });
    return next;
  });

  app.post('/api/usage/ai', { preHandler: auth }, async (req, reply) => {
    if (!roleAtLeast(req.user!.role, 'member')) return reply.code(403).send({ error: 'forbidden', message: 'Viewers cannot report usage.' });
    const b = (req.body ?? {}) as Record<string, unknown>;
    db.db.prepare('INSERT INTO ai_usage (org_id, user_id, ts, provider, model, requests, tokens) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(req.user!.orgId, req.user!.id, Date.now(), str(b.provider) || null, str(b.model) || null, Math.max(1, Math.round(num(b.requests, 1))), Math.max(0, Math.round(num(b.tokens))));
    return { ok: true };
  });

  // ---------- audit ----------
  app.get('/api/audit', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    const limit = Math.max(1, Math.min(200, Number(q.limit ?? 50) || 50));
    const offset = Math.max(0, Number(q.offset ?? 0) || 0);
    const action = q.action ? String(q.action) : '';
    const where = action ? 'WHERE org_id = ? AND action LIKE ?' : 'WHERE org_id = ?';
    const params = action ? [req.user!.orgId, `${action}%`] : [req.user!.orgId];
    const total = Number((db.db.prepare(`SELECT COUNT(*) AS n FROM audit_logs ${where}`).get(...params) as { n: number }).n);
    const rows = db.db.prepare(`SELECT * FROM audit_logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset) as Record<string, unknown>[];
    return {
      total,
      entries: rows.map((r) => ({
        id: Number(r.id), ts: Number(r.ts), actorId: r.actor_id ? String(r.actor_id) : undefined, actorEmail: r.actor_email ? String(r.actor_email) : undefined,
        orgId: r.org_id ? String(r.org_id) : undefined, action: String(r.action), target: r.target ? String(r.target) : undefined,
        detail: r.detail ? String(r.detail) : undefined, ip: r.ip ? String(r.ip) : undefined,
      })),
    };
  });

  // ---------- analytics ----------
  app.get('/api/analytics', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const orgId = req.user!.orgId;
    const now = Date.now();
    const day = 24 * 60 * 60 * 1000;
    const count = (sql: string, ...params: (string | number)[]): number => Number((db.db.prepare(sql).get(...params) as { n: number }).n);
    const members = count('SELECT COUNT(*) AS n FROM users WHERE org_id = ?', orgId);
    const activeMembers7d = count('SELECT COUNT(DISTINCT actor_id) AS n FROM audit_logs WHERE org_id = ? AND ts >= ? AND actor_id IS NOT NULL', orgId, now - 7 * day);
    const ai = db.db.prepare('SELECT COALESCE(SUM(requests), 0) AS requests, COALESCE(SUM(tokens), 0) AS tokens FROM ai_usage WHERE org_id = ? AND ts >= ?').get(orgId, now - 30 * day) as { requests: number; tokens: number };
    const activityByDay: { date: string; activeUsers: number; aiRequests: number }[] = [];
    for (let i = 13; i >= 0; i -= 1) {
      const start = new Date(now - i * day);
      start.setHours(0, 0, 0, 0);
      const end = start.getTime() + day;
      const date = start.toISOString().slice(0, 10);
      const users = db.db.prepare('SELECT COUNT(DISTINCT actor_id) AS n FROM audit_logs WHERE org_id = ? AND ts >= ? AND ts < ? AND actor_id IS NOT NULL').get(orgId, start.getTime(), end) as { n: number };
      const aiReq = db.db.prepare('SELECT COALESCE(SUM(requests), 0) AS n FROM ai_usage WHERE org_id = ? AND ts >= ? AND ts < ?').get(orgId, start.getTime(), end) as { n: number };
      activityByDay.push({ date, activeUsers: Number(users.n), aiRequests: Number(aiReq.n) });
    }
    const launchRows = db.db.prepare('SELECT data FROM radar_items WHERE org_id = ?').all(orgId) as { data: string }[];
    const repoCounts = new Map<string, number>();
    for (const r of launchRows) {
      const d = parseJson<Record<string, unknown>>(r.data, {});
      const repo = str(d.repo, 'Unknown');
      repoCounts.set(repo, (repoCounts.get(repo) ?? 0) + 1);
    }
    const actRows = db.db.prepare('SELECT repo_name FROM activity WHERE org_id = ?').all(orgId) as { repo_name: string }[];
    for (const a of actRows) repoCounts.set(a.repo_name, (repoCounts.get(a.repo_name) ?? 0) + 1);
    return {
      members, activeMembers7d,
      teams: count('SELECT COUNT(*) AS n FROM teams WHERE org_id = ?', orgId),
      sharedWorkspaces: count('SELECT COUNT(*) AS n FROM shared_workspaces WHERE org_id = ?', orgId),
      radarItems: launchRows.length,
      aiRequests30d: Number(ai.requests), aiTokens30d: Number(ai.tokens),
      directoryEntries: count('SELECT COUNT(*) AS n FROM directory_entries WHERE org_id = ?', orgId),
      auditEvents30d: count('SELECT COUNT(*) AS n FROM audit_logs WHERE org_id = ? AND ts >= ?', orgId, now - 30 * day),
      activityByDay,
      topRepos: [...repoCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([repo, items]) => ({ repo, items })),
    };
  });

  // ---------- software directory ----------
  function directoryView(row: Record<string, unknown>) {
    const team = row.owner_team_id ? db.db.prepare('SELECT name FROM teams WHERE id = ?').get(String(row.owner_team_id)) as { name: string } | undefined : undefined;
    return {
      id: String(row.id), name: String(row.name), description: String(row.description), repoUrl: row.repo_url ? String(row.repo_url) : undefined,
      ownerTeamId: row.owner_team_id ? String(row.owner_team_id) : undefined, ownerTeamName: team?.name,
      lifecycle: String(row.lifecycle) as 'experimental' | 'production' | 'deprecated' | 'sunset', language: row.language ? String(row.language) : undefined,
      tags: parseJson<string[]>(row.tags, []), updatedAt: Number(row.updated_at),
    };
  }

  app.get('/api/directory', { preHandler: auth }, async (req) => {
    const rows = db.db.prepare('SELECT * FROM directory_entries WHERE org_id = ? ORDER BY name ASC').all(req.user!.orgId) as Record<string, unknown>[];
    return rows.map(directoryView);
  });

  app.post('/api/directory', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const name = str(b.name).trim();
    const description = str(b.description).trim();
    if (!name || !description) return reply.code(400).send({ error: 'validation', message: 'Name and description are required.' });
    const id = newId('dir_');
    const lifecycle = ['experimental', 'production', 'deprecated', 'sunset'].includes(str(b.lifecycle)) ? str(b.lifecycle) : 'experimental';
    db.db.prepare('INSERT INTO directory_entries (id, org_id, name, description, repo_url, owner_team_id, lifecycle, language, tags, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, req.user!.orgId, name, description, str(b.repoUrl) || null, str(b.ownerTeamId) || null, lifecycle, str(b.language) || null, JSON.stringify(arr(b.tags).map(String)), Date.now());
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'directory.create', target: id, detail: name, ip: req.ip });
    return reply.code(201).send(directoryView(db.db.prepare('SELECT * FROM directory_entries WHERE id = ?').get(id) as Record<string, unknown>));
  });

  app.patch('/api/directory/:id', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const { id } = req.params as { id: string };
    const row = db.db.prepare('SELECT * FROM directory_entries WHERE id = ? AND org_id = ?').get(id, req.user!.orgId) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'not_found', message: 'Directory entry not found.' });
    const b = (req.body ?? {}) as Record<string, unknown>;
    db.db.prepare('UPDATE directory_entries SET name = ?, description = ?, repo_url = ?, owner_team_id = ?, lifecycle = ?, language = ?, tags = ?, updated_at = ? WHERE id = ?')
      .run(str(b.name, String(row.name)).trim() || String(row.name), str(b.description, String(row.description)).trim() || String(row.description), b.repoUrl !== undefined ? str(b.repoUrl) || null : (row.repo_url as string | null), b.ownerTeamId !== undefined ? str(b.ownerTeamId) || null : (row.owner_team_id as string | null), ['experimental', 'production', 'deprecated', 'sunset'].includes(str(b.lifecycle)) ? str(b.lifecycle) : String(row.lifecycle), b.language !== undefined ? str(b.language) || null : (row.language as string | null), b.tags !== undefined ? JSON.stringify(arr(b.tags).map(String)) : String(row.tags), Date.now(), id);
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'directory.update', target: id, ip: req.ip });
    return directoryView(db.db.prepare('SELECT * FROM directory_entries WHERE id = ?').get(id) as Record<string, unknown>);
  });

  app.delete('/api/directory/:id', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const { id } = req.params as { id: string };
    const row = db.db.prepare('SELECT id FROM directory_entries WHERE id = ? AND org_id = ?').get(id, req.user!.orgId);
    if (!row) return reply.code(404).send({ error: 'not_found', message: 'Directory entry not found.' });
    db.db.prepare('DELETE FROM directory_entries WHERE id = ?').run(id);
    db.audit({ orgId: req.user!.orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'directory.delete', target: id, ip: req.ip });
    return { ok: true };
  });

  // ---------- SSO configuration + flows ----------
  function ssoRow(orgId: string): { domains: string[]; oidc?: Record<string, string>; saml?: Record<string, string> } {
    const row = db.db.prepare('SELECT domains, oidc, saml FROM org_sso WHERE org_id = ?').get(orgId) as { domains: string; oidc: string | null; saml: string | null } | undefined;
    if (!row) {
      const org = db.db.prepare('SELECT domains FROM orgs WHERE id = ?').get(orgId) as { domains: string } | undefined;
      return { domains: org ? parseJson<string[]>(org.domains, []) : [] };
    }
    return {
      domains: parseJson<string[]>(row.domains, []),
      oidc: row.oidc ? parseJson<Record<string, string>>(row.oidc, {}) : undefined,
      saml: row.saml ? parseJson<Record<string, string>>(row.saml, {}) : undefined,
    };
  }

  app.get('/api/sso-config', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const orgId = req.user!.orgId;
    const sso = ssoRow(orgId);
    return {
      orgId,
      domains: sso.domains,
      oidc: sso.oidc ? { configured: Boolean(sso.oidc.issuer && sso.oidc.clientId), issuer: sso.oidc.issuer, clientId: sso.oidc.clientId } : { configured: false },
      saml: sso.saml ? { configured: Boolean(sso.saml.entryPoint && sso.saml.cert), entryPoint: sso.saml.entryPoint, issuer: sso.saml.issuer, callbackUrl: `${publicUrl()}/api/sso/saml/${orgId}/acs` } : { configured: false, callbackUrl: `${publicUrl()}/api/sso/saml/${orgId}/acs` },
    };
  });

  app.put('/api/sso-config', { preHandler: auth }, async (req, reply) => {
    if (!requireRole(req, reply, 'admin')) return;
    const orgId = req.user!.orgId;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const prev = ssoRow(orgId);
    const domains = b.domains !== undefined ? arr(b.domains).map((d) => String(d).trim().toLowerCase()).filter(Boolean) : prev.domains;
    const oidcIn = b.oidc as Record<string, unknown> | undefined;
    const oidc = oidcIn ? {
      issuer: str(oidcIn.issuer, prev.oidc?.issuer ?? '').replace(/\/+$/, ''),
      clientId: str(oidcIn.clientId, prev.oidc?.clientId ?? ''),
      clientSecret: str(oidcIn.clientSecret) || prev.oidc?.clientSecret || '',
    } : prev.oidc;
    const samlIn = b.saml as Record<string, unknown> | undefined;
    const saml = samlIn ? {
      entryPoint: str(samlIn.entryPoint, prev.saml?.entryPoint ?? ''),
      issuer: str(samlIn.issuer, prev.saml?.issuer ?? `${publicUrl()}/api/sso/saml/${orgId}`),
      cert: str(samlIn.cert) || prev.saml?.cert || '',
      callbackUrl: `${publicUrl()}/api/sso/saml/${orgId}/acs`,
    } : prev.saml;
    if (oidc && oidc.issuer && !validHttpUrl(oidc.issuer)) {
      return reply.code(400).send({ error: 'validation', message: 'OIDC issuer must be an https:// URL (http:// is only allowed for localhost).' });
    }
    if (saml && saml.entryPoint && !validHttpUrl(saml.entryPoint)) {
      return reply.code(400).send({ error: 'validation', message: 'SAML entry point must be an https:// URL (http:// is only allowed for localhost).' });
    }
    db.db.prepare('INSERT INTO org_sso (org_id, domains, oidc, saml, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(org_id) DO UPDATE SET domains = excluded.domains, oidc = excluded.oidc, saml = excluded.saml, updated_at = excluded.updated_at')
      .run(orgId, JSON.stringify(domains), oidc ? JSON.stringify(oidc) : null, saml ? JSON.stringify(saml) : null, Date.now());
    db.db.prepare('UPDATE orgs SET domains = ? WHERE id = ?').run(JSON.stringify(domains), orgId);
    db.audit({ orgId, actorId: req.user!.id, actorEmail: req.user!.email, action: 'sso.update', target: orgId, detail: domains.join(','), ip: req.ip });
    const fresh = ssoRow(orgId);
    return {
      orgId, domains: fresh.domains,
      oidc: fresh.oidc ? { configured: Boolean(fresh.oidc.issuer && fresh.oidc.clientId), issuer: fresh.oidc.issuer, clientId: fresh.oidc.clientId } : { configured: false },
      saml: fresh.saml ? { configured: Boolean(fresh.saml.entryPoint && fresh.saml.cert), entryPoint: fresh.saml.entryPoint, issuer: fresh.saml.issuer, callbackUrl: `${publicUrl()}/api/sso/saml/${orgId}/acs` } : { configured: false, callbackUrl: `${publicUrl()}/api/sso/saml/${orgId}/acs` },
    };
  });

  function domainAllowed(orgId: string, email: string): boolean {
    const domains = ssoRow(orgId).domains;
    if (domains.length === 0) return true;
    const domain = email.split('@')[1]?.toLowerCase() ?? '';
    return domains.includes(domain);
  }

  function provisionSsoUser(orgId: string, email: string, name: string, provider: 'oidc' | 'saml', subject: string): { id: string } | { error: string } {
    const norm = email.toLowerCase().trim();
    if (!emailValid(norm)) return { error: 'The identity provider did not return a valid email address.' };
    if (!domainAllowed(orgId, norm)) return { error: `Email domain "${norm.split('@')[1]}" is not allowed for this organization's SSO.` };
    const existing = db.db.prepare('SELECT id, org_id FROM users WHERE email = ?').get(norm) as { id: string; org_id: string } | undefined;
    if (existing) {
      if (existing.org_id !== orgId) return { error: 'This email already belongs to another organization.' };
      db.db.prepare('UPDATE users SET sso_provider = ?, sso_subject = ?, last_seen_at = ? WHERE id = ?').run(provider, subject, Date.now(), existing.id);
      return { id: existing.id };
    }
    const created = createUser(orgId, norm, name || norm.split('@')[0], 'member');
    db.db.prepare('UPDATE users SET sso_provider = ?, sso_subject = ? WHERE id = ?').run(provider, subject, created.id);
    return created;
  }

  async function oidcDiscovery(issuer: string): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await fetch(`${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(15000) });
    } catch (err) {
      throw new Error(`Could not reach OIDC discovery document: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!res.ok) throw new Error(`OIDC discovery failed (${res.status}).`);
    return (await res.json()) as Record<string, unknown>;
  }

  function createSsoState(orgId: string, provider: 'oidc' | 'saml', extra: { codeVerifier?: string; nonce?: string; relayState?: string } = {}): { state: string; pollToken: string } {
    const state = randomBytes(24).toString('base64url');
    const pollToken = randomBytes(24).toString('base64url');
    db.db.prepare('INSERT INTO sso_states (state, org_id, provider, poll_token, code_verifier, nonce, relay_state, created_at, expires_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(state, orgId, provider, pollToken, extra.codeVerifier ?? null, extra.nonce ?? null, extra.relayState ?? null, Date.now(), Date.now() + 10 * 60 * 1000, 'pending');
    return { state, pollToken };
  }

  app.post('/api/sso/oidc/:orgId/start', { config: ssoRate }, async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    const org = orgView(db, orgId);
    if (!org) return reply.code(404).send({ error: 'not_found', message: 'Organization not found.' });
    const cfg = ssoRow(orgId).oidc;
    if (!cfg?.issuer || !cfg.clientId) return reply.code(400).send({ error: 'not_configured', message: 'OIDC SSO is not configured for this organization. Ask an administrator to configure it.' });
    if (!validHttpUrl(cfg.issuer)) return reply.code(400).send({ error: 'not_configured', message: 'The saved OIDC issuer URL is not valid (https:// is required).' });
    try {
      const disc = await oidcDiscovery(cfg.issuer);
      const authorizationEndpoint = str(disc.authorization_endpoint);
      if (!authorizationEndpoint) throw new Error('OIDC discovery document has no authorization_endpoint.');
      const codeVerifier = randomBytes(48).toString('base64url');
      const codeChallenge = (await import('node:crypto')).createHash('sha256').update(codeVerifier).digest('base64url');
      const nonce = randomBytes(16).toString('base64url');
      const { state, pollToken } = createSsoState(orgId, 'oidc', { codeVerifier, nonce });
      const redirectUri = `${publicUrl()}/api/sso/oidc/${orgId}/callback`;
      const url = new URL(authorizationEndpoint);
      url.searchParams.set('client_id', cfg.clientId);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', 'openid email profile');
      url.searchParams.set('state', state);
      url.searchParams.set('nonce', nonce);
      url.searchParams.set('code_challenge', codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      return { authorizeUrl: url.toString(), pollToken };
    } catch (err) {
      return reply.code(502).send({ error: 'sso_error', message: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/sso/oidc/:orgId/callback', { config: ssoRate }, async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    const q = req.query as Record<string, string | undefined>;
    reply.header('Content-Type', 'text/html; charset=utf-8');
    const state = q.state ?? '';
    const st = db.db.prepare("SELECT * FROM sso_states WHERE state = ? AND provider = 'oidc' AND org_id = ?").get(state, orgId) as Record<string, unknown> | undefined;
    if (!st || Number(st.expires_at) < Date.now()) return reply.code(400).send(pageHtml('SSO session expired', 'Return to atlasgit and start the SSO sign-in again.'));
    // Each authorization state is single-use; reject replayed callbacks.
    if (st.status !== 'pending' || Number(st.consumed) === 1) {
      return reply.code(400).send(pageHtml('SSO session already used', 'This sign-in link was already processed. Return to atlasgit and start again.'));
    }
    const fail = (msg: string) => {
      db.db.prepare('UPDATE sso_states SET status = ?, error = ? WHERE state = ?').run('error', msg, state);
      return reply.code(400).send(pageHtml('SSO sign-in failed', msg));
    };
    if (q.error) return fail(`Identity provider error: ${q.error_description || q.error}`);
    const cfg = ssoRow(orgId).oidc;
    if (!cfg?.issuer || !cfg.clientId) return fail('OIDC is no longer configured for this organization.');
    try {
      const disc = await oidcDiscovery(cfg.issuer);
      const tokenEndpoint = str(disc.token_endpoint);
      if (!tokenEndpoint) return fail('OIDC discovery document has no token_endpoint.');
      const redirectUri = `${publicUrl()}/api/sso/oidc/${orgId}/callback`;
      const form = new URLSearchParams({ grant_type: 'authorization_code', code: q.code ?? '', redirect_uri: redirectUri, client_id: cfg.clientId, code_verifier: String(st.code_verifier ?? '') });
      if (cfg.clientSecret) form.set('client_secret', cfg.clientSecret);
      let tokenRes = await fetch(tokenEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: form.toString(), signal: AbortSignal.timeout(20000) });
      if (!tokenRes.ok && cfg.clientSecret) {
        // Some providers require HTTP Basic client authentication.
        const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64');
        const form2 = new URLSearchParams({ grant_type: 'authorization_code', code: q.code ?? '', redirect_uri: redirectUri, client_id: cfg.clientId, code_verifier: String(st.code_verifier ?? '') });
        tokenRes = await fetch(tokenEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', Authorization: `Basic ${basic}` }, body: form2.toString(), signal: AbortSignal.timeout(20000) });
      }
      const tokenJson = (await tokenRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (!tokenRes.ok) return fail(`Token exchange failed: ${str(tokenJson.error_description) || str(tokenJson.error) || tokenRes.status}`);
      let email = '';
      let name = '';
      let subject = '';
      if (str(tokenJson.id_token)) {
        try {
          const claims = JSON.parse(Buffer.from(str(tokenJson.id_token).split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
          email = str(claims.email);
          name = str(claims.name) || str(claims.preferred_username);
          subject = str(claims.sub);
          if (str(claims.nonce) && String(st.nonce ?? '') && str(claims.nonce) !== String(st.nonce ?? '')) return fail('OIDC nonce mismatch.');
        } catch {
          /* fall back to userinfo */
        }
      }
      const userinfoEndpoint = str(disc.userinfo_endpoint);
      if (userinfoEndpoint && str(tokenJson.access_token) && (!email || !name)) {
        const ui = await fetch(userinfoEndpoint, { headers: { Authorization: `Bearer ${str(tokenJson.access_token)}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) }).then((r) => r.json() as Promise<Record<string, unknown>>).catch((): Record<string, unknown> => ({}));
        email = email || str(ui.email);
        name = name || str(ui.name) || str(ui.preferred_username);
        subject = subject || str(ui.sub);
      }
      if (!email) return fail('The identity provider did not return an email address. Ensure the "email" scope is granted.');
      const provisioned = provisionSsoUser(orgId, email, name, 'oidc', subject);
      if ('error' in provisioned) return fail(provisioned.error);
      const token = signToken(db, provisioned.id);
      db.db.prepare("UPDATE sso_states SET status = 'complete', token = ? WHERE state = ?").run(token, state);
      db.audit({ orgId, actorId: provisioned.id, actorEmail: email, action: 'auth.sso.oidc', target: orgId, ip: req.ip });
      return reply.send(pageHtml('Signed in to atlasgit', 'SSO sign-in is complete. You can close this browser tab and return to atlasgit.'));
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  });

  app.get('/api/sso/poll/:pollToken', { config: ssoRate }, async (req, reply) => {
    const { pollToken } = req.params as { pollToken: string };
    const st = db.db.prepare('SELECT * FROM sso_states WHERE poll_token = ?').get(pollToken) as Record<string, unknown> | undefined;
    if (!st) return reply.code(404).send({ error: 'not_found', message: 'SSO request not found.' });
    if (Number(st.expires_at) < Date.now()) return { status: 'error', error: 'SSO sign-in timed out.' };
    if (st.status === 'pending') return { status: 'pending' };
    if (Number(st.consumed) === 1) return reply.code(410).send({ error: 'consumed', message: 'This SSO result has already been collected.' });
    db.db.prepare('UPDATE sso_states SET consumed = 1 WHERE state = ?').run(String(st.state));
    if (st.status === 'error') return { status: 'error', error: String(st.error ?? 'SSO failed.') };
    const token = String(st.token ?? '');
    const userId = (() => {
      try {
        const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { sub?: string };
        return payload.sub ?? '';
      } catch {
        return '';
      }
    })();
    const user = userId ? loadUser(db, userId) : null;
    if (!user) return { status: 'error', error: 'SSO user could not be loaded.' };
    return { status: 'complete', token, user, org: orgView(db, user.orgId) };
  });

  function makeSaml(orgId: string): { saml: SAML; cfg: Record<string, string> } {
    const cfg = ssoRow(orgId).saml;
    if (!cfg?.entryPoint || !cfg.cert) throw new Error('SAML SSO is not configured. Add the IdP entry point and signing certificate in SSO settings.');
    if (!validHttpUrl(cfg.entryPoint)) throw new Error('The SAML entry point must be an https:// URL (http:// is only allowed for localhost).');
    const issuer = cfg.issuer || `${publicUrl()}/api/sso/saml/${orgId}`;
    const callbackUrl = `${publicUrl()}/api/sso/saml/${orgId}/acs`;
    const saml = new SAML({
      callbackUrl, entryPoint: cfg.entryPoint, issuer, idpCert: cfg.cert,
      wantAssertionsSigned: true, wantAuthnResponseSigned: true, audience: issuer, acceptedClockSkewMs: 5000,
    });
    return { saml, cfg };
  }

  app.get('/api/sso/saml/:orgId/metadata', { config: ssoRate }, async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    try {
      const { saml } = makeSaml(orgId);
      const xml = saml.generateServiceProviderMetadata(null, null);
      reply.header('Content-Type', 'application/samlmetadata+xml; charset=utf-8');
      return reply.send(xml);
    } catch (err) {
      return reply.code(400).send({ error: 'not_configured', message: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/sso/saml/:orgId/start', { config: ssoRate }, async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!orgView(db, orgId)) return reply.code(404).send({ error: 'not_found', message: 'Organization not found.' });
    try {
      const { saml } = makeSaml(orgId);
      const { state, pollToken } = createSsoState(orgId, 'saml', { relayState: '' });
      const authorizeUrl = await saml.getAuthorizeUrlAsync(state, undefined, {});
      db.db.prepare('UPDATE sso_states SET relay_state = ? WHERE state = ?').run(state, state);
      return { authorizeUrl, pollToken };
    } catch (err) {
      return reply.code(400).send({ error: 'not_configured', message: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/sso/saml/:orgId/acs', { config: ssoRate }, async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    const b = (req.body ?? {}) as Record<string, unknown>;
    const samlResponse = str(b.SAMLResponse);
    const relayState = str(b.RelayState);
    reply.header('Content-Type', 'text/html; charset=utf-8');
    const st = db.db.prepare("SELECT * FROM sso_states WHERE state = ? AND provider = 'saml' AND org_id = ?").get(relayState, orgId) as Record<string, unknown> | undefined;
    if (!st || Number(st.expires_at) < Date.now()) return reply.code(400).send(pageHtml('SSO session expired', 'Return to atlasgit and start the SSO sign-in again.'));
    if (st.status !== 'pending' || Number(st.consumed) === 1) {
      return reply.code(400).send(pageHtml('SSO session already used', 'This sign-in response was already processed. Return to atlasgit and start again.'));
    }
    try {
      const { saml } = makeSaml(orgId);
      const result = await saml.validatePostResponseAsync({ SAMLResponse: samlResponse });
      const profile = (result.profile ?? {}) as Record<string, unknown>;
      const email = str(profile.email) || str(profile.mail) || str(profile.nameID) || str(profile['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress']);
      const name = str(profile.displayName) || `${str(profile.firstName)} ${str(profile.lastName)}`.trim() || str(profile.cn);
      const subject = str(profile.nameID) || email;
      if (!email) {
        db.db.prepare("UPDATE sso_states SET status = 'error', error = ? WHERE state = ?").run('SAML assertion did not include an email address.', relayState);
        return reply.code(400).send(pageHtml('SSO sign-in failed', 'The SAML assertion did not include an email address.'));
      }
      const provisioned = provisionSsoUser(orgId, email, name, 'saml', subject);
      if ('error' in provisioned) {
        db.db.prepare("UPDATE sso_states SET status = 'error', error = ? WHERE state = ?").run(provisioned.error, relayState);
        return reply.code(400).send(pageHtml('SSO sign-in failed', provisioned.error));
      }
      const token = signToken(db, provisioned.id);
      db.db.prepare("UPDATE sso_states SET status = 'complete', token = ? WHERE state = ?").run(token, relayState);
      db.audit({ orgId, actorId: provisioned.id, actorEmail: email, action: 'auth.sso.saml', target: orgId, ip: req.ip });
      return reply.send(pageHtml('Signed in to atlasgit', 'SSO sign-in is complete. You can close this browser tab and return to atlasgit.'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      db.db.prepare("UPDATE sso_states SET status = 'error', error = ? WHERE state = ?").run(msg, relayState);
      return reply.code(400).send(pageHtml('SSO sign-in failed', `SAML validation failed: ${msg}`));
    }
  });

  // ---------- 404 ----------
  app.setNotFoundHandler((req, reply) => {
    reply.code(404).send({ error: 'not_found', message: `No route for ${req.method} ${req.url}` });
  });

  app.addHook('onClose', async () => {
    clearInterval(ssoCleanup);
    db.close();
  });

  (app as FastifyInstance & { atlasDb?: ServerDb }).atlasDb = db;
  (app as FastifyInstance & { setPort?: (p: number) => void }).setPort = (p: number) => { port = p; };
  return { app, db };
}

// ---------- CLI entry ----------
const isMain = process.argv[1] && /(?:^|[\\/])server[\\/]src[\\/]index\.ts$/.test(process.argv[1]);
if (isMain) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 4620);
  const dbPath = process.env.ATLAS_SERVER_DB || join(process.cwd(), 'server-data', 'atlasgit-server.db');
  mkdirSync(dirname(dbPath), { recursive: true });
  if (!existsSync(dirname(dbPath))) mkdirSync(dirname(dbPath), { recursive: true });
  buildServer({ dbPath, host, port, logger: process.env.LOG_LEVEL === 'debug' }).then(async ({ app }) => {
    await app.listen({ host, port });
    // eslint-disable-next-line no-console
    console.log(`atlasgit Team Server listening on http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port} (db: ${dbPath})`);
  }).catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exit(1);
  });
}
