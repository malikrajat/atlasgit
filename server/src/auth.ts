import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ServerDb } from './db';

export type Role = 'owner' | 'admin' | 'member' | 'viewer';
const ROLE_RANK: Record<Role, number> = { viewer: 1, member: 2, admin: 3, owner: 4 };

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  orgId: string;
  orgName: string;
  orgSlug: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthUser;
  }
}

export function hashPassword(password: string): { hash: string; salt: string } {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, hash: string | null, salt: string | null): boolean {
  if (!hash || !salt) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

export function signToken(db: ServerDb, userId: string, ttlSeconds = 60 * 60 * 24 * 30): string {
  const secret = db.getMeta('jwtSecret') ?? '';
  const row = db.db.prepare('SELECT token_version FROM users WHERE id = ?').get(userId) as { token_version?: number } | undefined;
  const tv = Number(row?.token_version ?? 0);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = b64url(JSON.stringify({ sub: userId, iat: now, exp: now + ttlSeconds, tv }));
  const sig = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

export function verifyToken(db: ServerDb, token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const secret = db.getMeta('jwtSecret') ?? '';
  const expected = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest('base64url');
  const a = Buffer.from(parts[2]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as { alg?: string };
    if (header.alg !== 'HS256') return null;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { sub?: string; exp?: number; tv?: number };
    if (!payload.sub || !payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    // Token version is incremented on logout / password change, revoking all older tokens.
    const row = db.db.prepare('SELECT token_version FROM users WHERE id = ?').get(payload.sub) as { token_version?: number } | undefined;
    if (!row) return null;
    if (Number(payload.tv ?? 0) !== Number(row.token_version ?? 0)) return null;
    return payload.sub;
  } catch {
    return null;
  }
}

/** Revokes every JWT previously issued for this user. */
export function revokeUserTokens(db: ServerDb, userId: string): void {
  db.db.prepare('UPDATE users SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?').run(userId);
}

export function roleAtLeast(role: string, required: Role): boolean {
  return (ROLE_RANK[role as Role] ?? 0) >= ROLE_RANK[required];
}

export function loadUser(db: ServerDb, userId: string): AuthUser | null {
  const row = db.db.prepare(`
    SELECT u.id, u.email, u.name, u.role, u.org_id, o.name AS org_name, o.slug AS org_slug
    FROM users u JOIN orgs o ON o.id = u.org_id WHERE u.id = ?
  `).get(userId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return { id: String(row.id), email: String(row.email), name: String(row.name), role: String(row.role) as Role, orgId: String(row.org_id), orgName: String(row.org_name), orgSlug: String(row.org_slug) };
}

export function authenticate(db: ServerDb, req: FastifyRequest, reply: FastifyReply): void {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const userId = token ? verifyToken(db, token) : null;
  const user = userId ? loadUser(db, userId) : null;
  if (!user) {
    reply.code(401).send({ error: 'unauthorized', message: 'Sign in to the team server to continue.' });
    return;
  }
  req.user = user;
  try {
    db.db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(Date.now(), user.id);
  } catch {
    /* non-fatal */
  }
}

export function requireRole(req: FastifyRequest, reply: FastifyReply, role: Role): boolean {
  if (!req.user) {
    reply.code(401).send({ error: 'unauthorized', message: 'Authentication required.' });
    return false;
  }
  if (!roleAtLeast(req.user.role, role)) {
    reply.code(403).send({ error: 'forbidden', message: `This action requires the ${role} role or higher.` });
    return false;
  }
  return true;
}
