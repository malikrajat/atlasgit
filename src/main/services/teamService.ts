import type {
  AiPolicy, AnalyticsSummary, AuditEntry, DirectoryEntry, RadarItem, Organization, SharedWorkspace, SsoConfigView,
  TeamAction, TeamActionArgs, TeamActivity, TeamCallArgs, TeamDefinition, TeamMember, TeamResultMap, TeamStatus,
} from '../../shared/types';
import type { Store } from '../db/store';
import { CredentialVault } from './credentials';

interface TeamUser {
  id: string; email: string; name: string; role?: string; orgId?: string; orgName?: string; teamIds?: string[];
}

export class TeamError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'TeamError';
  }
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export class TeamService {
  private cachedStatus: TeamStatus | null = null;
  private pendingSso = new Map<string, string>(); // pollToken -> protocol (not strictly needed, kept for diagnostics)

  constructor(
    private readonly store: Store,
    private readonly vault: CredentialVault,
    private readonly openExternalUrl: (url: string) => Promise<void>,
    private readonly log?: (level: 'info' | 'warn' | 'error', message: string, detail?: string) => void,
  ) {}

  private tokenKey(): string {
    return `team:token:${this.store.getActiveProfileId()}`;
  }

  private serverKey(): string {
    return `team:serverUrl:${this.store.getActiveProfileId()}`;
  }

  private serverUrl(): string {
    return trimSlash(this.store.getKv(this.serverKey()) ?? this.store.getPreferences(this.store.getActiveProfileId()).teamServerUrl ?? '');
  }

  private token(): string | undefined {
    return this.vault.get(this.tokenKey());
  }

  private async request<T>(method: string, path: string, body?: unknown, opts: { auth?: boolean; baseUrl?: string; token?: string } = {}): Promise<T> {
    const base = trimSlash(opts.baseUrl ?? this.serverUrl());
    if (!base) throw new TeamError(400, 'No team server URL configured. Add your self-hosted atlasgit server in Team settings.');
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = opts.token ?? this.token();
    if (opts.auth !== false) {
      if (!token) throw new TeamError(401, 'Not signed in to the team server.');
      headers.Authorization = `Bearer ${token}`;
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
    } catch (err) {
      throw new TeamError(0, `Cannot reach team server at ${base}: ${err instanceof Error ? err.message : String(err)}`);
    }
    const text = await res.text();
    let json: unknown = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { message: text.slice(0, 300) };
    }
    if (!res.ok) {
      const msg = typeof (json as Record<string, unknown>).message === 'string' ? String((json as Record<string, unknown>).message) : `${res.status} ${res.statusText}`;
      throw new TeamError(res.status, msg);
    }
    return json as T;
  }

  private storeSession(payload: { token: string; user: TeamUser; org: Organization }): TeamStatus {
    this.vault.set(this.tokenKey(), payload.token, `${payload.user.email} @ ${this.serverUrl()}`);
    const status: TeamStatus = {
      connected: true, serverUrl: this.serverUrl(),
      user: { id: payload.user.id, email: payload.user.email, name: payload.user.name, role: payload.user.role, orgId: payload.user.orgId, orgName: payload.user.orgName, teamIds: payload.user.teamIds ?? [] },
      org: payload.org, policy: (payload.org.aiPolicy as AiPolicy) ?? null,
    };
    this.cachedStatus = status;
    return status;
  }

  configure(serverUrl: string): TeamStatus {
    const prev = this.serverUrl();
    const next = trimSlash(serverUrl.trim());
    if (prev !== next) {
      this.vault.delete(this.tokenKey());
      this.cachedStatus = null;
    }
    this.store.setKv(this.serverKey(), next);
    const profileId = this.store.getActiveProfileId();
    const prefs = this.store.getPreferences(profileId);
    this.store.savePreferences(profileId, { ...prefs, teamServerUrl: next });
    this.cachedStatus = next ? { connected: false, serverUrl: next } : null;
    return this.cachedStatus ?? { connected: false, serverUrl: '' };
  }

  async status(refresh = true): Promise<TeamStatus> {
    const base = this.serverUrl();
    if (!base) return { connected: false, serverUrl: '' };
    const token = this.token();
    if (!token) return { connected: false, serverUrl: base };
    if (!refresh && this.cachedStatus?.connected) return this.cachedStatus;
    try {
      const me = await this.request<{ user: TeamUser; org: Organization; teams?: unknown[] }>('GET', '/api/me');
      const status: TeamStatus = {
        connected: true, serverUrl: base,
        user: { id: me.user.id, email: me.user.email, name: me.user.name, role: me.user.role, orgId: me.org.id, orgName: me.org.name, teamIds: me.user.teamIds ?? [] },
        org: me.org, policy: (me.org.aiPolicy as AiPolicy) ?? null,
      };
      this.cachedStatus = status;
      return status;
    } catch (err) {
      const e = err as TeamError;
      if (e.status === 401) this.vault.delete(this.tokenKey());
      const failed: TeamStatus = { connected: false, serverUrl: base, error: e.message };
      this.cachedStatus = failed;
      return failed;
    }
  }

  getPolicy(): AiPolicy | null {
    return this.cachedStatus?.connected ? this.cachedStatus.policy ?? null : null;
  }

  hasSession(): boolean {
    return Boolean(this.serverUrl() && this.token());
  }

  async invoke<A extends TeamAction>(action: A, rawArgs: TeamActionArgs<A>): Promise<TeamResultMap[A]> {
    const args = rawArgs as Record<string, unknown>;
    switch (action) {
      case 'status':
        return (await this.status(true)) as TeamResultMap[A];
      case 'configure':
        return this.configure(String(args.serverUrl ?? '')) as TeamResultMap[A];
      case 'login': {
        if (args.serverUrl) this.configure(String(args.serverUrl));
        const res = await this.request<{ token: string; user: TeamUser; org: Organization }>('POST', '/api/auth/login', { email: args.email, password: args.password }, { auth: false });
        const st = this.storeSession(res);
        this.log?.('info', `Signed in to team server as ${st.user?.email}`);
        return st as TeamResultMap[A];
      }
      case 'register': {
        if (args.serverUrl) this.configure(String(args.serverUrl));
        const res = await this.request<{ token: string; user: TeamUser; org: Organization }>('POST', '/api/auth/register', { email: args.email, password: args.password, name: args.name, orgName: args.orgName }, { auth: false });
        const st = this.storeSession(res);
        this.log?.('info', `Registered team server organization ${st.org?.name}`);
        return st as TeamResultMap[A];
      }
      case 'logout': {
        try {
          await this.request('POST', '/api/auth/logout', {});
        } catch {
          /* ignore network errors on logout */
        }
        this.vault.delete(this.tokenKey());
        this.cachedStatus = { connected: false, serverUrl: this.serverUrl() };
        return this.cachedStatus as TeamResultMap[A];
      }
      case 'refresh':
        return (await this.status(true)) as TeamResultMap[A];
      case 'listMembers':
        return (await this.request('GET', '/api/members')) as TeamResultMap[A];
      case 'addMember':
        return (await this.request('POST', '/api/members', args)) as TeamResultMap[A];
      case 'updateMemberRole':
        return (await this.request('PATCH', `/api/members/${encodeURIComponent(String(args.memberId))}`, { role: args.role, ...(args.teamIds !== undefined ? { teamIds: args.teamIds } : {}) })) as TeamResultMap[A];
      case 'removeMember':
        await this.request('DELETE', `/api/members/${encodeURIComponent(String(args.memberId))}`);
        return undefined as TeamResultMap[A];
      case 'listTeams':
        return (await this.request('GET', '/api/teams')) as TeamResultMap[A];
      case 'createTeam':
        return (await this.request('POST', '/api/teams', args)) as TeamResultMap[A];
      case 'updateTeam':
        return (await this.request('PATCH', `/api/teams/${encodeURIComponent(String(args.teamId))}`, args)) as TeamResultMap[A];
      case 'deleteTeam':
        await this.request('DELETE', `/api/teams/${encodeURIComponent(String(args.teamId))}`);
        return undefined as TeamResultMap[A];
      case 'listSharedWorkspaces':
        return (await this.request('GET', '/api/workspaces')) as TeamResultMap[A];
      case 'createSharedWorkspace':
        return (await this.request('POST', '/api/workspaces', args)) as TeamResultMap[A];
      case 'updateSharedWorkspace':
        return (await this.request('PATCH', `/api/workspaces/${encodeURIComponent(String(args.id))}`, args)) as TeamResultMap[A];
      case 'deleteSharedWorkspace':
        await this.request('DELETE', `/api/workspaces/${encodeURIComponent(String(args.id))}`);
        return undefined as TeamResultMap[A];
      case 'publishActivity': {
        if (!this.token()) throw new TeamError(401, 'Not signed in to the team server.');
        return (await this.request('POST', '/api/activity', args)) as TeamResultMap[A];
      }
      case 'teamActivity':
        return (await this.request('GET', '/api/activity')) as TeamResultMap[A];
      case 'checkOverlaps': {
        const activity = await this.request<TeamActivity[]>('GET', '/api/activity');
        const me = this.cachedStatus?.user?.id ?? (await this.status(false)).user?.id;
        const files = new Set(((args.modifiedFiles as string[]) ?? []).map(String));
        const branch = String(args.branch ?? '');
        const overlaps = activity.filter((a) => a.userId !== me).map((a) => {
          const overlapFiles = a.modifiedFiles.filter((f) => files.has(f));
          return { activity: a, overlapFiles, sameBranch: Boolean(branch && a.branch === branch) };
        }).filter((o) => o.overlapFiles.length > 0 || o.sameBranch);
        return overlaps as TeamResultMap[A];
      }
      case 'teamRadar': {
        await this.status(false);
        return (await this.request<RadarItem[]>('GET', '/api/radar')) as TeamResultMap[A];
      }
      case 'publishRadarItem': {
        if (!this.token()) throw new TeamError(401, 'Not signed in to the team server.');
        return (await this.request('POST', '/api/radar', { item: args.item })) as TeamResultMap[A];
      }
      case 'getPolicies': {
        const policy = await this.request<AiPolicy>('GET', '/api/policies');
        if (this.cachedStatus) this.cachedStatus.policy = policy;
        return policy as TeamResultMap[A];
      }
      case 'updatePolicies': {
        const policy = await this.request<AiPolicy>('PUT', '/api/policies', args.policy);
        if (this.cachedStatus) this.cachedStatus.policy = policy;
        return policy as TeamResultMap[A];
      }
      case 'auditLogs': {
        const q = new URLSearchParams();
        if (args.limit !== undefined) q.set('limit', String(args.limit));
        if (args.offset !== undefined) q.set('offset', String(args.offset));
        if (args.action) q.set('action', String(args.action));
        return (await this.request<{ entries: AuditEntry[]; total: number }>('GET', `/api/audit?${q.toString()}`)) as TeamResultMap[A];
      }
      case 'analytics':
        return (await this.request<AnalyticsSummary>('GET', '/api/analytics')) as TeamResultMap[A];
      case 'directory':
        return (await this.request<DirectoryEntry[]>('GET', '/api/directory')) as TeamResultMap[A];
      case 'upsertDirectoryEntry': {
        const entry = args.entry as Record<string, unknown>;
        if (entry.id) return (await this.request('PATCH', `/api/directory/${encodeURIComponent(String(entry.id))}`, entry)) as TeamResultMap[A];
        return (await this.request('POST', '/api/directory', entry)) as TeamResultMap[A];
      }
      case 'deleteDirectoryEntry':
        await this.request('DELETE', `/api/directory/${encodeURIComponent(String(args.id))}`);
        return undefined as TeamResultMap[A];
      case 'ssoConfig':
        return (await this.request<SsoConfigView>('GET', '/api/sso-config')) as TeamResultMap[A];
      case 'updateSsoConfig': {
        const updated = await this.request<SsoConfigView>('PUT', '/api/sso-config', args);
        return updated as TeamResultMap[A];
      }
      case 'updateOrg':
        return (await this.request<{ org: Organization }>('PATCH', '/api/org', args)).org as TeamResultMap[A];
      case 'updateProfile':
        return (await this.request('PATCH', '/api/me', args)) as TeamResultMap[A];
      case 'reportAiUsage':
        await this.request('POST', '/api/usage/ai', { provider: args.provider, model: args.model, requests: args.requests, tokens: args.tokens });
        return undefined as TeamResultMap[A];
      case 'ssoStart': {
        const base = this.serverUrl();
        const protocol = args.protocol === 'saml' ? 'saml' : 'oidc';
        const res = await this.request<{ authorizeUrl: string; pollToken: string }>('POST', `/api/sso/${protocol}/${encodeURIComponent(String(args.orgId))}/start`, {}, { auth: false });
        this.pendingSso.set(res.pollToken, protocol);
        try {
          await this.openExternalUrl(res.authorizeUrl);
        } catch (err) {
          this.log?.('warn', 'Could not open the system browser for SSO', err instanceof Error ? err.message : String(err));
        }
        this.log?.('info', `Started ${protocol.toUpperCase()} SSO against ${base}`);
        return res as TeamResultMap[A];
      }
      case 'ssoPoll': {
        const pollToken = String(args.pollToken);
        const res = await this.request<{ status: 'pending' | 'complete' | 'error'; token?: string; user?: TeamUser; org?: Organization; error?: string }>('GET', `/api/sso/poll/${encodeURIComponent(pollToken)}`, undefined, { auth: false });
        if (res.status === 'complete' && res.token && res.user && res.org) {
          const stored = this.storeSession({ token: res.token, user: res.user, org: res.org });
          this.pendingSso.delete(pollToken);
          return { status: 'complete', token: stored.user ? 'stored' : undefined, user: stored.user, org: stored.org } as TeamResultMap[A];
        }
        if (res.status !== 'pending') this.pendingSso.delete(pollToken);
        return res as TeamResultMap[A];
      }
      default: {
        const never: never = action;
        throw new Error(`Unknown team action: ${String(never)}`);
      }
    }
  }
}

export type { SharedWorkspace, TeamDefinition, TeamMember };
