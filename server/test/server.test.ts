import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buildServer } from '../src/index';
import type { FastifyInstance } from 'fastify';
import type { ServerDb } from '../src/db';

let app: FastifyInstance;
let db: ServerDb;
let idp: Server;
let idpUrl = '';

async function startIdp(): Promise<void> {
  idp = createServer((req, res) => {
    const url = new URL(req.url ?? '/', idpUrl);
    if (url.pathname === '/.well-known/openid-configuration') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ issuer: idpUrl, authorization_endpoint: `${idpUrl}/authorize`, token_endpoint: `${idpUrl}/token`, userinfo_endpoint: `${idpUrl}/userinfo` }));
      return;
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += String(c); });
      req.on('end', () => {
        const params = new URLSearchParams(body);
        if (params.get('code') !== 'good-code') {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'bad code' }));
          return;
        }
        const payload = Buffer.from(JSON.stringify({ sub: 'sso-user-1', email: 'sso@acme.test', name: 'SSO User' })).toString('base64url');
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ access_token: 'opaque-access', token_type: 'Bearer', id_token: `eyJhbGciOiJub25lIn0.${payload}.sig` }));
      });
      return;
    }
    if (url.pathname === '/userinfo') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ sub: 'sso-user-1', email: 'sso@acme.test', name: 'SSO User' }));
      return;
    }
    res.statusCode = 404;
    res.end('not found');
  });
  await new Promise<void>((resolve) => idp.listen(0, '127.0.0.1', resolve));
  idpUrl = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`;
}

beforeAll(async () => {
  await startIdp();
  const built = await buildServer({ dbPath: ':memory:', publicUrl: 'http://127.0.0.1:4620' });
  app = built.app;
  db = built.db;
  await app.ready();
});

afterAll(async () => {
  await app.close();
  idp.closeAllConnections();
  await new Promise<void>((resolve) => idp.close(() => resolve()));
});

async function inject(method: string, url: string, token?: string, payload?: unknown) {
  const res = await app.inject({ method: method as 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {}, payload: payload as never });
  let json: Record<string, unknown> = {};
  try {
    json = res.json() as Record<string, unknown>;
  } catch {
    json = {};
  }
  return { status: res.statusCode, json, raw: res.body, headers: res.headers };
}

let ownerToken = '';
let memberToken = '';
let orgId = '';
let memberId = '';

describe('atlasgit team server — auth, RBAC, orgs, teams, collaboration', () => {
  it('registers an owner organization, authenticates and rejects bad credentials', async () => {
    const reg = await inject('POST', '/api/auth/register', undefined, { email: 'alice@acme.test', password: 'password123', name: 'Alice Owner', orgName: 'Acme Engineering' });
    expect(reg.status).toBe(201);
    expect(reg.json.token).toBeTruthy();
    ownerToken = String(reg.json.token);
    orgId = String((reg.json.org as Record<string, unknown>).id);
    expect((reg.json.user as Record<string, unknown>).role).toBe('owner');
    const dup = await inject('POST', '/api/auth/register', undefined, { email: 'alice@acme.test', password: 'password123', name: 'Alice Again' });
    expect(dup.status).toBe(409);
    const bad = await inject('POST', '/api/auth/login', undefined, { email: 'alice@acme.test', password: 'wrong-password' });
    expect(bad.status).toBe(401);
    const login = await inject('POST', '/api/auth/login', undefined, { email: 'alice@acme.test', password: 'password123' });
    expect(login.status).toBe(200);
    const me = await inject('GET', '/api/me', ownerToken);
    expect(me.status).toBe(200);
    expect((me.json.org as Record<string, unknown>).name).toBe('Acme Engineering');
    const noAuth = await inject('GET', '/api/members');
    expect(noAuth.status).toBe(401);
  });

  it('adds members, enforces roles and manages teams', async () => {
    const created = await inject('POST', '/api/members', ownerToken, { email: 'bob@acme.test', password: 'password123', name: 'Bob Member', role: 'member' });
    expect(created.status).toBe(201);
    memberId = String(created.json.id);
    const bobLogin = await inject('POST', '/api/auth/login', undefined, { email: 'bob@acme.test', password: 'password123' });
    memberToken = String(bobLogin.json.token);
    expect(bobLogin.status).toBe(200);

    // Member cannot create teams; owner can.
    const forbidden = await inject('POST', '/api/teams', memberToken, { name: 'Platform' });
    expect(forbidden.status).toBe(403);
    const team = await inject('POST', '/api/teams', ownerToken, { name: 'Platform', description: 'Core platform', memberIds: [memberId] });
    expect(team.status).toBe(201);
    const teamId = String(team.json.id);
    const teams = await inject('GET', '/api/teams', memberToken);
    expect(Array.isArray(teams.json)).toBe(true);
    expect((teams.json as unknown as Record<string, unknown>[])[0].name).toBe('Platform');
    expect((teams.json as unknown as Record<string, unknown>[])[0].memberIds).toContain(memberId);

    // Promote Bob to admin, verify, then demote back to member for later RBAC checks.
    const promoted = await inject('PATCH', `/api/members/${memberId}`, ownerToken, { role: 'admin' });
    expect(promoted.status).toBe(200);
    expect(promoted.json.role).toBe('admin');
    const demoted = await inject('PATCH', `/api/members/${memberId}`, ownerToken, { role: 'member' });
    expect(demoted.status).toBe(200);
    expect(demoted.json.role).toBe('member');
    // Last owner cannot be demoted.
    const owners = await inject('GET', '/api/members', ownerToken);
    const ownerId = (owners.json as unknown as Record<string, unknown>[]).find((m) => m.role === 'owner')!.id as string;
    const demote = await inject('PATCH', `/api/members/${ownerId}`, ownerToken, { role: 'member' });
    expect(demote.status).toBe(400);
    expect(String(teamId)).toBeTruthy();
  });

  it('shares workspaces, publishes team Radar items, activity, AI usage, analytics and audit logs', async () => {
    const ws = await inject('POST', '/api/workspaces', ownerToken, { name: 'Web Platform', description: 'Frontends', color: '#34d399', repos: [{ name: 'web', url: 'https://example.test/web.git', defaultBranch: 'main' }] });
    expect(ws.status).toBe(201);
    const listed = await inject('GET', '/api/workspaces', memberToken);
    expect((listed.json as unknown as unknown[]).length).toBe(1);

    const item = await inject('POST', '/api/radar', memberToken, { item: { id: 'github:acme/web#12', kind: 'pr', title: 'Add login', status: 'open', repo: 'acme/web', branch: 'feature/login', author: 'Bob', updatedAt: new Date().toISOString() } });
    expect(item.status).toBe(200);
    expect(item.json.author).toBe('Bob Member');
    const launch = await inject('GET', '/api/radar', ownerToken);
    expect((launch.json as unknown as Record<string, unknown>[]).some((i) => i.id === 'github:acme/web#12')).toBe(true);

    const act = await inject('POST', '/api/activity', memberToken, { repoName: 'web', branch: 'feature/login', modifiedFiles: ['src/login.tsx', 'README.md'], ahead: 2, behind: 0 });
    expect(act.status).toBe(200);
    const acts = await inject('GET', '/api/activity', ownerToken);
    expect((acts.json as unknown as Record<string, unknown>[])[0].modifiedFiles).toContain('src/login.tsx');

    const usage = await inject('POST', '/api/usage/ai', memberToken, { provider: 'openai-compatible', model: 'gpt-test', requests: 1, tokens: 321 });
    expect(usage.status).toBe(200);
    const analytics = await inject('GET', '/api/analytics', ownerToken);
    expect(analytics.status).toBe(200);
    expect(analytics.json.members).toBe(2);
    expect(analytics.json.aiTokens30d).toBe(321);
    expect(analytics.json.radarItems).toBe(1);
    expect(analytics.json.sharedWorkspaces).toBe(1);
    expect((analytics.json.activityByDay as unknown[]).length).toBe(14);

    const dir = await inject('POST', '/api/directory', ownerToken, { name: 'Web App', description: 'Customer web app', lifecycle: 'production', language: 'TypeScript', tags: ['frontend'] });
    expect(dir.status).toBe(201);
    const dirList = await inject('GET', '/api/directory', memberToken);
    expect((dirList.json as unknown as Record<string, unknown>[])[0].name).toBe('Web App');
    const dirId = String(dir.json.id);
    const patched = await inject('PATCH', `/api/directory/${dirId}`, ownerToken, { lifecycle: 'deprecated' });
    expect(patched.json.lifecycle).toBe('deprecated');

    const auditNo = await inject('GET', '/api/audit', memberToken);
    expect(auditNo.status).toBe(403);
    const audit = await inject('GET', '/api/audit?limit=100', ownerToken);
    expect(audit.status).toBe(200);
    const actions = (audit.json.entries as unknown as Record<string, unknown>[]).map((e) => e.action);
    expect(actions).toContain('team.create');
    expect(actions).toContain('radar.publish');
    expect(actions).toContain('activity.publish');

    const policyPut = await inject('PUT', '/api/policies', ownerToken, { byokEnabled: true, allowedProviders: ['ollama', 'openai-compatible'], redactSecrets: true, dailyRequestLimit: 50, dailyTokenLimit: 0, requireSendConfirmation: true });
    expect(policyPut.status).toBe(200);
    const policyGet = await inject('GET', '/api/policies', memberToken);
    expect(policyGet.json.redactSecrets).toBe(true);
    expect(policyGet.json.dailyRequestLimit).toBe(50);
    const policyForbidden = await inject('PUT', '/api/policies', memberToken, { byokEnabled: false });
    expect(policyForbidden.status).toBe(403);
    const resetPolicy = await inject('PUT', '/api/policies', ownerToken, { byokEnabled: true, allowedProviders: [], redactSecrets: false, dailyRequestLimit: 0, dailyTokenLimit: 0, requireSendConfirmation: false });
    expect(resetPolicy.status).toBe(200);
  });

  it('runs a real OIDC authorization-code + PKCE flow with a fake identity provider', async () => {
    const ssoPut = await inject('PUT', '/api/sso-config', ownerToken, { domains: ['acme.test'], oidc: { issuer: idpUrl, clientId: 'atlas-client', clientSecret: 'atlas-secret' } });
    expect(ssoPut.status).toBe(200);
    expect((ssoPut.json.oidc as Record<string, unknown>).configured).toBe(true);
    const cfg = await inject('GET', '/api/sso-config', ownerToken);
    expect(JSON.stringify(cfg.json)).not.toContain('atlas-secret');

    const start = await inject('POST', `/api/sso/oidc/${orgId}/start`, undefined, {});
    expect(start.status).toBe(200);
    const authorizeUrl = new URL(String(start.json.authorizeUrl));
    expect(authorizeUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorizeUrl.searchParams.get('client_id')).toBe('atlas-client');
    const state = authorizeUrl.searchParams.get('state')!;
    const pollToken = String(start.json.pollToken);
    const pending = await inject('GET', `/api/sso/poll/${pollToken}`);
    expect(pending.json.status).toBe('pending');

    const callback = await inject('GET', `/api/sso/oidc/${orgId}/callback?code=good-code&state=${encodeURIComponent(state)}`);
    expect(callback.status).toBe(200);
    expect(callback.raw).toContain('Signed in to atlasgit');
    const complete = await inject('GET', `/api/sso/poll/${pollToken}`);
    expect(complete.json.status).toBe('complete');
    expect(String(complete.json.token)).toBeTruthy();
    expect((complete.json.user as Record<string, unknown>).email).toBe('sso@acme.test');
    expect((complete.json.user as Record<string, unknown>).role).toBe('member');
    const ssoMe = await inject('GET', '/api/me', String(complete.json.token));
    expect(ssoMe.status).toBe(200);
    expect((ssoMe.json.org as Record<string, unknown>).name).toBe('Acme Engineering');
    const secondPoll = await inject('GET', `/api/sso/poll/${pollToken}`);
    expect(secondPoll.status).toBe(410);

    // Disallowed domain must be rejected.
    await inject('PUT', '/api/sso-config', ownerToken, { domains: ['other.test'] });
    const start2 = await inject('POST', `/api/sso/oidc/${orgId}/start`, undefined, {});
    const state2 = new URL(String(start2.json.authorizeUrl)).searchParams.get('state')!;
    const poll2 = String(start2.json.pollToken);
    const cb2 = await inject('GET', `/api/sso/oidc/${orgId}/callback?code=good-code&state=${encodeURIComponent(state2)}`);
    expect(cb2.status).toBe(400);
    expect(cb2.raw).toContain('not allowed');
    const pollRes2 = await inject('GET', `/api/sso/poll/${poll2}`);
    expect(pollRes2.json.status).toBe('error');
    // Restore and verify bad code path.
    await inject('PUT', '/api/sso-config', ownerToken, { domains: ['acme.test'] });
    const start3 = await inject('POST', `/api/sso/oidc/${orgId}/start`, undefined, {});
    const state3 = new URL(String(start3.json.authorizeUrl)).searchParams.get('state')!;
    const cb3 = await inject('GET', `/api/sso/oidc/${orgId}/callback?code=bad-code&state=${encodeURIComponent(state3)}`);
    expect(cb3.status).toBe(400);
    // SAML not configured response.
    const samlStart = await inject('POST', `/api/sso/saml/${orgId}/start`, undefined, {});
    expect(samlStart.status).toBe(400);
    expect(samlStart.json.error).toBe('not_configured');
  });

  it('returns a clear 404 for unknown routes and health for /api/health', async () => {
    const health = await inject('GET', '/api/health');
    expect(health.status).toBe(200);
    expect(health.json.ok).toBe(true);
    const nf = await inject('GET', '/api/nope', ownerToken);
    expect(nf.status).toBe(404);
    expect(db.getMeta('jwtSecret')).toBeTruthy();
  });

  it('enforces security headers, same-origin CORS default, RBAC escalation guards and token revocation', async () => {
    // Security headers + no wildcard CORS header by default.
    const health = await inject('GET', '/api/health');
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['x-frame-options']).toBe('DENY');
    expect(String(health.headers['content-security-policy'])).toContain("default-src 'none'");
    const corsRes = await app.inject({ method: 'GET', url: '/api/health', headers: { origin: 'https://evil.example' } });
    expect(corsRes.headers['access-control-allow-origin']).toBeUndefined();

    // Admin cannot promote themselves or anyone to owner, cannot modify owners, and cannot create owners.
    const adminCreated = await inject('POST', '/api/members', ownerToken, { email: 'admin2@acme.test', password: 'password123', name: 'Admin Two', role: 'admin' });
    expect(adminCreated.status).toBe(201);
    const adminId = String(adminCreated.json.id);
    const adminLogin = await inject('POST', '/api/auth/login', undefined, { email: 'admin2@acme.test', password: 'password123' });
    expect(adminLogin.status).toBe(200);
    const adminToken = String(adminLogin.json.token);
    const members = await inject('GET', '/api/members', ownerToken);
    const ownerId = String((members.json as unknown as Record<string, unknown>[]).find((m) => m.role === 'owner')!.id);
    const selfPromote = await inject('PATCH', `/api/members/${adminId}`, adminToken, { role: 'owner' });
    expect(selfPromote.status).toBe(400);
    const demoteOwner = await inject('PATCH', `/api/members/${ownerId}`, adminToken, { role: 'member' });
    expect(demoteOwner.status).toBe(403);
    const createOwner = await inject('POST', '/api/members', adminToken, { email: 'rogue@acme.test', password: 'password123', name: 'Rogue Owner', role: 'owner' });
    expect(createOwner.status).toBe(403);
    const removeOwner = await inject('DELETE', `/api/members/${ownerId}`, adminToken);
    expect(removeOwner.status).toBe(403);

    // Logout revokes the presented token.
    const logout = await inject('POST', '/api/auth/logout', adminToken);
    expect(logout.status).toBe(200);
    const afterLogout = await inject('GET', '/api/me', adminToken);
    expect(afterLogout.status).toBe(401);
    // Owner's own session is unaffected.
    expect((await inject('GET', '/api/me', ownerToken)).status).toBe(200);

    // Replaying an already-processed SSO callback state is rejected.
    const start = await inject('POST', `/api/sso/oidc/${orgId}/start`, undefined, {});
    const state = new URL(String(start.json.authorizeUrl)).searchParams.get('state')!;
    const firstCb = await inject('GET', `/api/sso/oidc/${orgId}/callback?code=good-code&state=${encodeURIComponent(state)}`);
    expect(firstCb.status).toBe(200);
    const replay = await inject('GET', `/api/sso/oidc/${orgId}/callback?code=good-code&state=${encodeURIComponent(state)}`);
    expect(replay.status).toBe(400);
    expect(replay.raw).toContain('already');
  });
});
