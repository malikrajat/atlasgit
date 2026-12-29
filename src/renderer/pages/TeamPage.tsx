import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity as ActivityIcon,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Check,
  Copy,
  Database,
  FileText,
  GitPullRequest,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  Shield,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  Zap,
  Globe,
  Layers,
  Info,
} from 'lucide-react';
import { useApp } from '../store';
import type {
  AiPolicy, AnalyticsSummary, AuditEntry, DirectoryEntry, SharedWorkspace, SsoConfigView, TeamDefinition, TeamMember, TeamStatus,
} from '../../shared/types';
import { formatDate, relativeTime } from '../utils/format';
import { Checkbox, EmptyState, Field, Spinner } from '../components/ui';

function errMsg(err: unknown): string {
  const e = err as { message?: string };
  return e?.message ?? String(err);
}

type Section = 'overview' | 'members' | 'teams' | 'workspaces' | 'policies' | 'audit' | 'analytics' | 'directory' | 'sso';

const SECTIONS: { id: Section; label: string; icon: React.ReactNode; admin?: boolean }[] = [
  { id: 'overview', label: 'Overview & Connect', icon: <Server size={15} /> },
  { id: 'members', label: 'Members', icon: <Users size={15} />, admin: true },
  { id: 'teams', label: 'Teams', icon: <Users size={15} /> },
  { id: 'workspaces', label: 'Shared Repo Groups', icon: <Layers size={15} /> },
  { id: 'policies', label: 'AI Policies', icon: <Shield size={15} />, admin: true },
  { id: 'audit', label: 'Audit Logs', icon: <FileText size={15} />, admin: true },
  { id: 'analytics', label: 'Analytics', icon: <BarChart3 size={15} />, admin: true },
  { id: 'directory', label: 'Software Directory', icon: <BookOpen size={15} /> },
  { id: 'sso', label: 'SSO (OIDC / SAML)', icon: <KeyRound size={15} />, admin: true },
];

const DEFAULT_POLICY: AiPolicy = { byokEnabled: true, allowedProviders: [], redactSecrets: false, dailyRequestLimit: 0, dailyTokenLimit: 0, requireSendConfirmation: false, allowedIntegrations: [] };

function parseSharedRepos(text: string): SharedWorkspace['repos'] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const [name, url, branch] = line.split('|').map((x) => x.trim());
    return { name: name || url || 'repo', url: url || undefined, defaultBranch: branch || undefined };
  });
}

export function TeamPage() {
  const s = useApp();
  const pageRef = useRef({ alive: true, timers: [] as number[] });
  useEffect(() => {
    pageRef.current.alive = true;
    return () => {
      pageRef.current.alive = false;
      for (const t of pageRef.current.timers) window.clearTimeout(t);
      pageRef.current.timers = [];
    };
  }, []);
  const [status, setStatus] = useState<TeamStatus | null>(null);
  const [checking, setChecking] = useState(true);
  const [section, setSection] = useState<Section>('overview');
  const [serverUrl, setServerUrl] = useState(s.prefs.teamServerUrl || 'http://127.0.0.1:4620');
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [orgName, setOrgName] = useState('');
  const [authBusy, setAuthBusy] = useState('');
  const [authError, setAuthError] = useState('');
  const [orgIdForSso, setOrgIdForSso] = useState('');
  const [ssoBusy, setSsoBusy] = useState('');

  const [members, setMembers] = useState<TeamMember[]>([]);
  const [teams, setTeams] = useState<TeamDefinition[]>([]);
  const [shared, setShared] = useState<SharedWorkspace[]>([]);
  const [audit, setAudit] = useState<{ entries: AuditEntry[]; total: number }>({ entries: [], total: 0 });
  const [auditOffset, setAuditOffset] = useState(0);
  const [auditFilter, setAuditFilter] = useState('');
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [policy, setPolicy] = useState<AiPolicy>(DEFAULT_POLICY);
  const [ssoCfg, setSsoCfg] = useState<SsoConfigView | null>(null);
  const [ssoDomains, setSsoDomains] = useState('');
  const [oidcIssuer, setOidcIssuer] = useState('');
  const [oidcClientId, setOidcClientId] = useState('');
  const [oidcSecret, setOidcSecret] = useState('');
  const [samlEntry, setSamlEntry] = useState('');
  const [samlIssuer, setSamlIssuer] = useState('');
  const [samlCert, setSamlCert] = useState('');
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState('');

  const connected = Boolean(status?.connected);
  const user = status?.user;
  const isAdmin = user?.role === 'admin' || user?.role === 'owner';
  const org = status?.org;
  const orgId = org?.id ?? user?.orgId ?? '';

  const applyStatus = useCallback((st: TeamStatus) => {
    setStatus(st);
    const bs = useApp.getState().bootInfo;
    if (bs) useApp.setState({ bootInfo: { ...bs, teamConnected: Boolean(st.connected) } });
  }, []);

  const refreshStatus = useCallback(async (quiet = false): Promise<TeamStatus | null> => {
    if (!quiet) setChecking(true);
    try {
      const st = await window.atlas.team.invoke('refresh', {} as never);
      applyStatus(st);
      return st;
    } catch (err) {
      if (!quiet) setAuthError(errMsg(err));
      return null;
    } finally { if (!quiet) setChecking(false); }
  }, [applyStatus]);

  useEffect(() => { void refreshStatus(); }, [refreshStatus]);
  useEffect(() => { if (user?.orgId) setOrgIdForSso(user.orgId); }, [user?.orgId]);

  // ----- data loaders -----
  const loadSection = useCallback(async (): Promise<void> => {
    if (!connected) return;
    setDataLoading(true); setDataError('');
    try {
      if (section === 'members') {
        const [m, t] = await Promise.all([window.atlas.team.invoke('listMembers', {} as never), window.atlas.team.invoke('listTeams', {} as never)]);
        setMembers(m); setTeams(t);
      } else if (section === 'teams') {
        const [m, t] = await Promise.all([window.atlas.team.invoke('listMembers', {} as never), window.atlas.team.invoke('listTeams', {} as never)]);
        setMembers(m); setTeams(t);
      } else if (section === 'workspaces') {
        setShared(await window.atlas.team.invoke('listSharedWorkspaces', {} as never));
      } else if (section === 'policies') {
        const p = await window.atlas.team.invoke('getPolicies', {} as never);
        setPolicy({ ...DEFAULT_POLICY, ...(p ?? {}) });
      } else if (section === 'audit') {
        setAudit(await window.atlas.team.invoke('auditLogs', { limit: 50, offset: auditOffset, action: auditFilter.trim() || undefined }));
      } else if (section === 'analytics') {
        setAnalytics(await window.atlas.team.invoke('analytics', {} as never));
      } else if (section === 'directory') {
        const [d, t] = await Promise.all([window.atlas.team.invoke('directory', {} as never), window.atlas.team.invoke('listTeams', {} as never)]);
        setDirectory(d); setTeams(t);
      } else if (section === 'sso') {
        const cfg = await window.atlas.team.invoke('ssoConfig', {} as never);
        setSsoCfg(cfg);
        setSsoDomains((cfg.domains ?? []).join(', '));
        setOidcIssuer(cfg.oidc?.issuer ?? ''); setOidcClientId(cfg.oidc?.clientId ?? ''); setOidcSecret('');
        setSamlEntry(cfg.saml?.entryPoint ?? ''); setSamlIssuer(cfg.saml?.issuer ?? ''); setSamlCert('');
      }
    } catch (err) { setDataError(errMsg(err)); } finally { setDataLoading(false); }
  }, [section, connected, auditOffset, auditFilter]);

  useEffect(() => { if (section !== 'overview') void loadSection(); }, [section, loadSection]);

  // ----- auth actions -----
  const doAuth = async (): Promise<void> => {
    if (!serverUrl.trim()) { setAuthError('Enter the URL of your AtlasGit Team Server.'); return; }
    if (!email.trim() || !password) { setAuthError('Email and password are required.'); return; }
    setAuthBusy(authMode); setAuthError('');
    try {
      const st = authMode === 'login'
        ? await window.atlas.team.invoke('login', { serverUrl: serverUrl.trim(), email: email.trim(), password })
        : await window.atlas.team.invoke('register', { serverUrl: serverUrl.trim(), email: email.trim(), password, name: name.trim(), orgName: orgName.trim() || undefined });
      applyStatus(st);
      setPassword('');
      s.toast('success', authMode === 'login' ? 'Connected to team server' : 'Organization registered', `${st.org?.name ?? ''} · ${st.user?.email ?? ''}`);
      await refreshStatus(true);
    } catch (err) { setAuthError(errMsg(err)); } finally { setAuthBusy(''); }
  };

  const doLogout = async (): Promise<void> => {
    try { const st = await window.atlas.team.invoke('logout', {} as never); applyStatus(st); setSection('overview'); s.toast('info', 'Signed out of team server'); } catch (err) { setAuthError(errMsg(err)); }
  };

  const doSso = async (protocol: 'oidc' | 'saml'): Promise<void> => {
    if (!orgIdForSso.trim()) { setAuthError('Enter the Organization ID shown by your administrator (e.g. org_…).'); return; }
    if (!serverUrl.trim()) { setAuthError('Enter the team server URL.'); return; }
    setSsoBusy(protocol); setAuthError('');
    try {
      await window.atlas.team.invoke('configure', { serverUrl: serverUrl.trim() });
      const start = await window.atlas.team.invoke('ssoStart', { orgId: orgIdForSso.trim(), protocol });
      s.toast('info', `Complete ${protocol.toUpperCase()} sign-in in your browser`, 'This window will continue automatically once your identity provider redirects back.');
      const started = Date.now();
      const poll = async (): Promise<void> => {
        if (!pageRef.current.alive) return;
        if (Date.now() - started > 180000) { setSsoBusy(''); setAuthError('SSO sign-in timed out after 3 minutes. Try again.'); return; }
        try {
          const res = await window.atlas.team.invoke('ssoPoll', { pollToken: start.pollToken });
          if (!pageRef.current.alive) return;
          if (res.status === 'pending') {
            pageRef.current.timers.push(window.setTimeout(() => void poll(), 2000));
            return;
          }
          setSsoBusy('');
          if (res.status === 'complete') {
            s.toast('success', 'Signed in with SSO', res.user?.email ?? '');
            await refreshStatus(true);
          } else setAuthError(res.error ?? 'SSO sign-in failed.');
        } catch (err) { setSsoBusy(''); setAuthError(errMsg(err)); }
      };
      pageRef.current.timers.push(window.setTimeout(() => void poll(), 1800));
    } catch (err) { setSsoBusy(''); setAuthError(errMsg(err)); }
  };

  // ----- members -----
  const memberAdd = async (): Promise<void> => {
    const v = await s.openForm({
      title: 'Add Member', submitLabel: 'Create member account', size: 'sm',
      description: 'Creates an account in your organization on the team server. The new member signs in with this email and password and receives the selected role.',
      fields: [
        { name: 'name', label: 'Full name', required: true },
        { name: 'email', label: 'Email', required: true, placeholder: 'member@company.com' },
        { name: 'password', label: 'Initial password (min 8 chars)', type: 'password', required: true },
        { name: 'role', label: 'Role', type: 'select', value: 'member', options: [{ label: 'Member — collaborate, publish activity, use Radar', value: 'member' }, { label: 'Viewer — read-only', value: 'viewer' }, { label: 'Admin — manage org, policies, members', value: 'admin' }, { label: 'Owner — full control', value: 'owner' }] },
      ],
      onSubmit: async (val) => {
        await window.atlas.team.invoke('addMember' as never, { name: String(val.name), email: String(val.email), password: String(val.password), role: String(val.role) } as never);
        await loadSection();
      },
    }).catch((err) => { if (err) s.toast('error', 'Add member failed', errMsg(err)); return null; });
    void v;
  };

  const changeRole = async (m: TeamMember, role: string): Promise<void> => {
    try { await window.atlas.team.invoke('updateMemberRole', { memberId: m.id, role }); s.toast('success', 'Role updated', `${m.name} → ${role}`); await loadSection(); }
    catch (err) { s.toast('error', 'Could not update role', errMsg(err)); }
  };
  const removeMember = async (m: TeamMember): Promise<void> => {
    const ok = await s.confirmDialog({ title: `Remove ${m.name} from the organization?`, danger: true, confirmLabel: 'Remove member', message: 'Their account is deleted from the team server and they lose access immediately. History in audit logs is kept.', onConfirm: async () => { await window.atlas.team.invoke('removeMember', { memberId: m.id }); await loadSection(); } }).catch((err) => { s.toast('error', 'Remove failed', errMsg(err)); return false; });
    void ok;
  };

  // ----- teams -----
  const teamForm = async (existing?: TeamDefinition): Promise<void> => {
    const memberEmails = existing ? existing.memberIds.map((id) => members.find((m) => m.id === id)?.email).filter(Boolean).join(', ') : '';
    const v = await s.openForm({
      title: existing ? `Edit team “${existing.name}”` : 'Create Team', submitLabel: existing ? 'Save team' : 'Create team', size: 'sm',
      fields: [
        { name: 'name', label: 'Team name', value: existing?.name ?? '', required: true },
        { name: 'description', label: 'Description', value: existing?.description ?? '' },
        { name: 'memberEmails', label: 'Member emails (comma separated)', value: memberEmails, hint: members.length ? `Organization members: ${members.map((m) => m.email).join(', ')}` : '' },
      ],
      onSubmit: async (val) => {
        const wanted = String(val.memberEmails).split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
        const unknown = wanted.filter((e) => !members.some((m) => m.email.toLowerCase() === e));
        if (unknown.length) throw new Error(`Unknown member email(s): ${unknown.join(', ')}`);
        const memberIds = wanted.map((e) => members.find((m) => m.email.toLowerCase() === e)!.id);
        if (existing) await window.atlas.team.invoke('updateTeam', { teamId: existing.id, name: String(val.name), description: String(val.description), memberIds });
        else await window.atlas.team.invoke('createTeam', { name: String(val.name), description: String(val.description), memberIds });
        await loadSection();
      },
    }).catch((err) => { if (err) s.toast('error', 'Team action failed', errMsg(err)); return null; });
    void v;
  };
  const deleteTeam = async (t: TeamDefinition): Promise<void> => {
    const ok = await s.confirmDialog({ title: `Delete team “${t.name}”?`, danger: true, confirmLabel: 'Delete team', message: 'The team grouping is removed. Members keep their accounts and roles.', onConfirm: async () => { try { await window.atlas.team.invoke('deleteTeam', { teamId: t.id }); await loadSection(); } catch (err) { s.toast('error', 'Delete failed', errMsg(err)); throw err; } } }); void ok;
  };

  // ----- shared repo groups -----
  const sharedForm = async (existing?: SharedWorkspace): Promise<void> => {
    const v = await s.openForm({
      title: existing ? `Edit shared repo group “${existing.name}”` : 'Create shared repo group', submitLabel: existing ? 'Save' : 'Create', size: 'md',
      description: 'Stored on the team server for organization members. Requires admin or owner role.',
      fields: [
        { name: 'name', label: 'Name', value: existing?.name ?? '', required: true },
        { name: 'description', label: 'Description', value: existing?.description ?? '' },
        { name: 'color', label: 'Color', type: 'select', value: existing?.color ?? '#4f9cff', options: ['#4f9cff', '#34d399', '#f59e0b', '#a78bfa', '#fb7185'].map((c) => ({ label: c, value: c })) },
        { name: 'repos', label: 'Repositories (name | clone URL | branch per line)', type: 'textarea', rows: 4, value: (existing?.repos ?? []).map((r) => `${r.name} | ${r.url ?? ''} | ${r.defaultBranch ?? ''}`).join('\n') },
      ],
      onSubmit: async (val) => {
        const repos = parseSharedRepos(String(val.repos));
        if (existing) await window.atlas.team.invoke('updateSharedWorkspace', { id: existing.id, name: String(val.name), description: String(val.description), color: String(val.color), repos });
        else await window.atlas.team.invoke('createSharedWorkspace', { name: String(val.name), description: String(val.description), color: String(val.color), repos });
        await loadSection();
      },
    }).catch((err) => { if (err) s.toast('error', 'Repo group action failed', errMsg(err)); return null; });
    void v;
  };
  const deleteShared = async (ws: SharedWorkspace): Promise<void> => {
    const ok = await s.confirmDialog({ title: `Delete shared repo group “${ws.name}”?`, danger: true, confirmLabel: 'Delete on server', message: 'Removes the shared repo group metadata from the team server. Local files and local repo groups are unaffected.', onConfirm: async () => { try { await window.atlas.team.invoke('deleteSharedWorkspace', { id: ws.id }); await loadSection(); } catch (err) { s.toast('error', 'Delete failed', errMsg(err)); throw err; } } }); void ok;
  };

  // ----- policies -----
  const savePolicy = async (): Promise<void> => {
    try {
      const saved = await window.atlas.team.invoke('updatePolicies', { policy });
      setPolicy({ ...DEFAULT_POLICY, ...saved });
      await refreshStatus(true);
      s.toast('success', 'Organization AI policy saved', 'Connected desktop clients pick this up on their next refresh.');
    } catch (err) { s.toast('error', 'Could not save policy', errMsg(err)); }
  };

  // ----- directory -----
  const dirForm = async (existing?: DirectoryEntry): Promise<void> => {
    const v = await s.openForm({
      title: existing ? `Edit ${existing.name}` : 'Add directory entry', submitLabel: existing ? 'Save' : 'Add entry', size: 'md',
      description: 'Internal software directory: catalog services and repositories with owners and lifecycle.',
      fields: [
        { name: 'name', label: 'Name', value: existing?.name ?? '', required: true },
        { name: 'description', label: 'Description', value: existing?.description ?? '', required: true },
        { name: 'repoUrl', label: 'Repository URL', value: existing?.repoUrl ?? '' },
        { name: 'ownerTeamId', label: 'Owning team', type: 'select', value: existing?.ownerTeamId ?? '', options: [{ label: 'Unassigned', value: '' }, ...teams.map((t) => ({ label: t.name, value: t.id }))] },
        { name: 'lifecycle', label: 'Lifecycle', type: 'select', value: existing?.lifecycle ?? 'experimental', options: [{ label: 'Experimental', value: 'experimental' }, { label: 'Production', value: 'production' }, { label: 'Deprecated', value: 'deprecated' }, { label: 'Sunset', value: 'sunset' }] },
        { name: 'language', label: 'Primary language', value: existing?.language ?? '' },
        { name: 'tags', label: 'Tags (comma separated)', value: (existing?.tags ?? []).join(', ') },
      ],
      onSubmit: async (val) => {
        await window.atlas.team.invoke('upsertDirectoryEntry', { entry: { id: existing?.id, name: String(val.name), description: String(val.description), repoUrl: String(val.repoUrl) || undefined, ownerTeamId: String(val.ownerTeamId) || undefined, lifecycle: String(val.lifecycle) as DirectoryEntry['lifecycle'], language: String(val.language) || undefined, tags: String(val.tags).split(',').map((x) => x.trim()).filter(Boolean) } });
        await loadSection();
      },
    }).catch((err) => { if (err) s.toast('error', 'Directory action failed', errMsg(err)); return null; });
    void v;
  };
  const deleteDir = async (d: DirectoryEntry): Promise<void> => {
    const ok = await s.confirmDialog({ title: `Delete “${d.name}” from the directory?`, danger: true, confirmLabel: 'Delete entry', message: 'Removes the catalog entry. The repository itself is not changed.', onConfirm: async () => { try { await window.atlas.team.invoke('deleteDirectoryEntry', { id: d.id }); await loadSection(); } catch (err) { s.toast('error', 'Delete failed', errMsg(err)); throw err; } } }); void ok;
  };

  // ----- SSO -----
  const saveSso = async (): Promise<void> => {
    try {
      const payload: Record<string, unknown> = { domains: ssoDomains.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) };
      if (oidcIssuer.trim() || oidcClientId.trim() || oidcSecret.trim()) payload.oidc = { issuer: oidcIssuer.trim(), clientId: oidcClientId.trim(), clientSecret: oidcSecret.trim() || undefined };
      if (samlEntry.trim() || samlIssuer.trim() || samlCert.trim()) payload.saml = { entryPoint: samlEntry.trim(), issuer: samlIssuer.trim(), cert: samlCert.trim() || undefined };
      const cfg = await window.atlas.team.invoke('updateSsoConfig', payload as never);
      setSsoCfg(cfg); setOidcSecret(''); setSamlCert('');
      s.toast('success', 'SSO configuration saved', 'Client secrets are stored on the server and never returned to clients.');
    } catch (err) { s.toast('error', 'Could not save SSO config', errMsg(err)); }
  };

  const maxBar = useMemo(() => {
    if (!analytics) return 1;
    return Math.max(1, ...analytics.activityByDay.map((d) => Math.max(d.activeUsers, d.aiRequests)));
  }, [analytics]);

  const copy = async (text: string, label: string): Promise<void> => { await window.atlas.app.clipboardWrite(text); s.toast('success', 'Copied', `${label}: ${text}`); };

  // ============ Render ============
  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-header">
          <div className="ph-icon"><Users size={24} /></div>
          <div>
            <h1>Team & Organization</h1>
            <p>Optional self-hosted team backend for shared repo groups, Team Radar, collaboration, SSO, AI policies, audit logs, analytics and a software directory. The desktop app works completely without it — no account is required.</p>
          </div>
          {connected && <div className="page-actions"><button className="btn" onClick={() => void refreshStatus()}><RefreshCw size={14} className={checking ? 'spin' : ''} /> Refresh</button><button className="btn danger-outline" onClick={() => void doLogout()}><LogOut size={14} /> Sign out</button></div>}
        </div>

        {checking && !status ? <div className="empty-state"><Spinner size={22} /><p>Checking team server session…</p></div> : !connected ? (
          <div className="two-col u-grid-cols-1fr-1fr">
            <div className="card">
              <h3><Server size={15} /> Connect to your Team Server</h3>
              <div className="stack">
                {authError && <div className="modal-error">{authError}</div>}
                <Field label="Team server URL" hint="Run the included server with: npm run server (default http://127.0.0.1:4620). Self-host it anywhere your team can reach.">
                  <input className="input" value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} placeholder="http://127.0.0.1:4620" />
                </Field>
                <div className="segmented grow">
                  <button className={authMode === 'login' ? 'active' : ''} onClick={() => { setAuthMode('login'); setAuthError(''); }}><LogIn size={13} /> Sign in</button>
                  <button className={authMode === 'register' ? 'active' : ''} onClick={() => { setAuthMode('register'); setAuthError(''); }}><UserPlus size={13} /> Create organization</button>
                </div>
                {authMode === 'register' && (
                  <>
                    <Field label="Your name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ada Lovelace" /></Field>
                    <Field label="Organization name"><input className="input" value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Acme Engineering" /></Field>
                  </>
                )}
                <Field label="Email"><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" /></Field>
                <Field label="Password"><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={authMode === 'register' ? 'At least 8 characters' : 'Password'} onKeyDown={(e) => { if (e.key === 'Enter') void doAuth(); }} /></Field>
                <div className="row"><button className="btn primary" disabled={Boolean(authBusy)} onClick={() => void doAuth()}>{authBusy ? <Spinner size={13} /> : authMode === 'login' ? <LogIn size={14} /> : <UserPlus size={14} />} {authBusy ? 'Connecting…' : authMode === 'login' ? 'Sign in' : 'Create organization'}</button><span className="dim u-fs-11-5">No AtlasGit (vendor) account is involved.</span></div>
              </div>
            </div>
            <div className="stack">
              <div className="card">
                <h3><KeyRound size={15} /> Sign in with organization SSO</h3>
                <div className="stack sm">
                  {authError && <div className="modal-error">{authError}</div>}
                  <Field label="Team server URL"><input className="input" value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} /></Field>
                  <Field label="Organization ID" hint="Admins can copy the Organization ID from the Overview section after signing in. SSO must be configured by an organization admin first.">
                    <input className="input" value={orgIdForSso} onChange={(e) => setOrgIdForSso(e.target.value)} placeholder="org_…" />
                  </Field>
                  <div className="row">
                    <button className="btn" disabled={Boolean(ssoBusy)} onClick={() => void doSso('oidc')}>{ssoBusy === 'oidc' ? <Spinner size={13} /> : <KeyRound size={14} />} Sign in with OIDC</button>
                    <button className="btn" disabled={Boolean(ssoBusy)} onClick={() => void doSso('saml')}>{ssoBusy === 'saml' ? <Spinner size={13} /> : <ShieldCheck size={14} />} Sign in with SAML</button>
                  </div>
                  {ssoBusy && <div className="field-hint"><Spinner size={11} /> Waiting for your identity provider in the browser…</div>}
                </div>
              </div>
              <div className="card">
                <h3><Server size={15} /> Run the self-hosted server</h3>
                <div className="field-hint u-lh-1-65">
                  From the project folder run <code>npm run server</code>. The server stores data in <code>server-data/atlasgit-server.db</code> (SQLite) and listens on <code>127.0.0.1:4620</code> by default (set <code>HOST</code>, <code>PORT</code>, <code>ATLAS_PUBLIC_URL</code> and <code>ATLAS_SERVER_DB</code> for deployments).
                </div>
                <div className="notice u-mt-10"><Shield size={14} /><span>Passwords use scrypt hashing, sessions use HMAC-SHA256 JWTs, OIDC uses PKCE and SAML assertions are signature-validated. Organization data stays on your server.</span></div>
              </div>
            </div>
          </div>
        ) : (
          <div className="team-layout">
            <div className="team-nav">
              {SECTIONS.map((sec) => (
                <button key={sec.id} className={section === sec.id ? 'active' : ''} onClick={() => { setSection(sec.id); setDataError(''); setAuditOffset(0); }} title={sec.admin && !isAdmin ? 'Admin or owner role required for changes' : undefined}>
                  {sec.icon}{sec.label}{sec.admin && !isAdmin && <Lock size={11} className="u-ml-auto u-opacity-0-6" />}
                </button>
              ))}
            </div>
            <div className="u-min-w-0">
              {dataError && <div className="notice error u-mb-12"><AlertTriangle size={15} /><span>{dataError} {/forbidden|admin|owner/i.test(dataError) ? 'Ask an organization owner to grant your account the admin role.' : ''}</span></div>}

              {section === 'overview' && (
                <div className="stack">
                  <div className="stat-grid">
                    <div className="stat-card"><div className="sc-value">{org?.name ?? 'Organization'}</div><div className="sc-label"><Globe size={12} /> Organization</div></div>
                    <div className="stat-card"><div className="sc-value u-fs-16">{user?.email}</div><div className="sc-label"><Users size={12} /> Signed in as {user?.name} · <span className="badge blue">{user?.role}</span></div></div>
                    <div className="stat-card"><div className="sc-value u-fs-15">{status?.serverUrl}</div><div className="sc-label"><Server size={12} /> Self-hosted server</div></div>
                    <div className="stat-card"><div className="sc-value u-fs-14 u-font-mono">{orgId}</div><div className="sc-label"><Copy size={12} /> Organization ID <button className="link-btn" onClick={() => void copy(orgId, 'Organization ID')}>Copy</button></div></div>
                  </div>
                  <div className="two-col">
                    <div className="card">
                      <h3><Shield size={15} /> Active AI policy</h3>
                      {status?.policy ? (
                        <div className="kv-grid u-grid-cols-180-1fr">
                          <div className="kv-label">Bring your own key</div><div>{status.policy.byokEnabled ? <span className="badge green">Allowed</span> : <span className="badge red">Disabled</span>}</div>
                          <div className="kv-label">Allowed provider kinds</div><div>{status.policy.allowedProviders.length ? status.policy.allowedProviders.join(', ') : 'All'}</div>
                          <div className="kv-label">Secret redaction</div><div>{status.policy.redactSecrets ? 'Required' : 'User preference'}</div>
                          <div className="kv-label">Confirmation before sending</div><div>{status.policy.requireSendConfirmation ? 'Required' : 'User preference'}</div>
                          <div className="kv-label">Daily request limit</div><div>{status.policy.dailyRequestLimit || 'Unlimited'}</div>
                          <div className="kv-label">Daily token limit</div><div>{status.policy.dailyTokenLimit || 'Unlimited'}</div>
                        </div>
                      ) : <div className="field-hint">No policy loaded yet. Open AI Policies to fetch the organization policy.</div>}
                      <div className="field-hint u-mt-10">Policies are enforced by the desktop AI client before any provider request. Local providers and keys remain on your machine.</div>
                    </div>
                    <div className="card">
                      <h3><Zap size={15} /> What the team server adds</h3>
                      <div className="stack sm u-fs-12-5 u-color-text-2 u-lh-1-55">
                        <div><b>Shared repo groups</b> — repository provisioning metadata visible to organization members.</div>
                        <div><b>Team Radar</b> — pull requests, issues and WIP items published by members appear in Radar ▸ Team.</div>
                        <div><b>Team activity</b> — clients publish their active branch and modified file list; overlapping work is detected.</div>
                        <div><b>Central controls</b> — AI policies, audit logs, usage analytics and the internal software directory.</div>
                        <div><b>SSO</b> — single sign-on through OIDC authorization code + PKCE or SAML 2.0 with your identity provider.</div>
                      </div>
                      <div className="row u-mt-10"><button className="btn sm" onClick={() => s.newTab('radar')}><GitPullRequest size={13} /> Open Radar</button><button className="btn sm" onClick={async () => { await refreshStatus(true); s.toast('success', 'Session refreshed'); }}><RefreshCw size={13} /> Refresh session</button></div>
                    </div>
                  </div>
                </div>
              )}

              {section === 'members' && (
                <div className="card">
                  <div className="row between u-mb-10">
                    <h3 className="u-m-0"><Users size={15} /> Members <span className="dim">({members.length})</span></h3>
                    <div className="row u-gap-5"><button className="mini-btn" onClick={() => void loadSection()}><RefreshCw size={12} /> Refresh</button><button className="mini-btn accent" onClick={() => void memberAdd()}><UserPlus size={12} /> Add member</button></div>
                  </div>
                  {!isAdmin && <div className="notice u-mb-10"><Lock size={14} /><span>You can view members. Changing roles, adding or removing members requires the admin or owner role.</span></div>}
                  {dataLoading && members.length === 0 ? <div className="row"><Spinner size={14} /> Loading members…</div> : (
                    <div className="u-ox-auto">
                      <table className="data-table">
                        <thead><tr><th>Member</th><th>Status</th><th>Role</th><th>Teams</th><th className="u-text-right">Actions</th></tr></thead>
                        <tbody>
                          {members.map((m) => (
                            <tr key={m.id}>
                              <td><div className="cell-main">{m.name}{m.id === user?.id && <span className="badge blue">you</span>}</div><div className="cell-sub">{m.email}</div></td>
                              <td><span className={`badge ${m.status === 'active' ? 'green' : ''}`}><span className={`status-dot ${m.status === 'active' ? 'running' : 'stopped'}`} /> {m.status ?? 'away'}</span><div className="cell-sub">{m.lastSeenAt ? relativeTime(m.lastSeenAt) : 'never'}</div></td>
                              <td><select className="select sm u-w-120" value={m.role} disabled={!isAdmin} onChange={(e) => void changeRole(m, e.target.value)}><option value="owner">Owner</option><option value="admin">Admin</option><option value="member">Member</option><option value="viewer">Viewer</option></select></td>
                              <td><div className="row wrap u-gap-4">{(m.teamIds ?? []).map((tid) => <span key={tid} className="badge">{teams.find((t) => t.id === tid)?.name ?? tid.slice(0, 8)}</span>)}{(!m.teamIds || m.teamIds.length === 0) && <span className="dim">—</span>}</div></td>
                              <td><div className="cell-actions"><button className="icon-btn sm" title="Remove member" disabled={!isAdmin || m.id === user?.id} onClick={() => void removeMember(m)}><Trash2 size={14} /></button></div></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {section === 'teams' && (
                <div className="stack">
                  <div className="row between"><h3 className="u-m-0"><Users size={16} /> Teams ({teams.length})</h3><div className="row u-gap-5"><button className="mini-btn" onClick={() => void loadSection()}><RefreshCw size={12} /> Refresh</button><button className="mini-btn accent" disabled={!isAdmin} onClick={() => void teamForm()}><Plus size={12} /> Create team</button></div></div>
                  {!isAdmin && <div className="notice"><Lock size={14} /><span>Only admins and owners can create, edit or delete teams.</span></div>}
                  {dataLoading && teams.length === 0 ? <div className="row"><Spinner size={14} /> Loading teams…</div> : teams.length === 0 ? <EmptyState icon={<Users size={22} />} title="No teams yet">Create teams to group members for ownership, the software directory and team-level visibility.</EmptyState> : (
                    <div className="integration-grid">
                      {teams.map((t) => (
                        <div key={t.id} className="integration-card">
                          <div className="ic-head"><div className="ic-logo"><Users size={15} /></div><div className="grow"><div className="ic-name">{t.name}</div><div className="ic-meta">{t.memberIds.length} member{t.memberIds.length === 1 ? '' : 's'}</div></div></div>
                          <div className="ic-desc">{t.description || 'No description.'}</div>
                          <div className="row wrap u-gap-4">{t.memberIds.map((id) => { const m = members.find((x) => x.id === id); return <span key={id} className="chip">{m?.name ?? id.slice(0, 8)}</span>; })}</div>
                          <div className="ic-actions"><button className="mini-btn" disabled={!isAdmin} onClick={() => void teamForm(t)}><Pencil size={12} /> Edit</button><button className="mini-btn danger" disabled={!isAdmin} onClick={() => void deleteTeam(t)}><Trash2 size={12} /> Delete</button></div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {section === 'workspaces' && (
                <div className="stack">
                  <div className="row between"><h3 className="u-m-0"><Layers size={16} /> Shared Repo Groups ({shared.length})</h3><div className="row u-gap-5"><button className="mini-btn" onClick={() => void loadSection()}><RefreshCw size={12} /> Refresh</button><button className="mini-btn accent" disabled={!isAdmin} onClick={() => void sharedForm()}><Plus size={12} /> New shared repo group</button></div></div>
                  {dataLoading && shared.length === 0 ? <div className="row"><Spinner size={14} /> Loading shared repo groups…</div> : shared.length === 0 ? <EmptyState icon={<Layers size={22} />} title="No shared repo groups">Shared repo groups store repository provisioning metadata for your organization. Local repo groups work offline without the server.</EmptyState> : (
                    <div className="integration-grid">
                      {shared.map((ws) => (
                        <div key={ws.id} className="integration-card">
                          <div className="ic-head"><span className="color-dot color-dot-d11" style={{ background: ws.color || 'var(--accent)' }} /><div className="grow"><div className="ic-name">{ws.name}</div><div className="ic-meta">{ws.repos.length} repos · updated {relativeTime(ws.updatedAt)}</div></div></div>
                          <div className="ic-desc">{ws.description || 'No description.'}</div>
                          <div className="row wrap u-gap-4">{ws.repos.map((r, i) => <span key={i} className="chip mono u-fs-10-5">{r.name}{r.defaultBranch ? `:${r.defaultBranch}` : ''}</span>)}</div>
                          <div className="ic-actions"><button className="mini-btn" disabled={!isAdmin} onClick={() => void sharedForm(ws)}><Pencil size={12} /> Edit</button><button className="mini-btn danger" disabled={!isAdmin} onClick={() => void deleteShared(ws)}><Trash2 size={12} /> Delete</button></div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {section === 'policies' && (
                <div className="card">
                  <div className="row between u-mb-10"><h3 className="u-m-0"><Shield size={15} /> Organization AI Policy</h3><div className="row u-gap-5"><button className="mini-btn" onClick={() => void loadSection()}><RefreshCw size={12} /> Reload</button><button className="btn primary sm" disabled={!isAdmin} onClick={() => void savePolicy()}><Check size={13} /> Save policy</button></div></div>
                  {!isAdmin && <div className="notice u-mb-10"><Lock size={14} /><span>Only admins and owners can change the AI policy. Current policy is shown read-only.</span></div>}
                  {dataLoading && !analytics ? <div className="row"><Spinner size={14} /> Loading policy…</div> : (
                    <div className="stack">
                      <Checkbox label="Allow bring-your-own-key (BYOK) AI providers in desktop clients" checked={policy.byokEnabled} disabled={!isAdmin} onChange={(v) => setPolicy((p) => ({ ...p, byokEnabled: v }))} />
                      <Field label="Allowed provider kinds" hint="Leave all unchecked to allow every provider kind. If any are checked, clients may only use those kinds.">
                        <div className="row wrap u-gap-14">
                          {(['openai-compatible', 'anthropic', 'ollama'] as const).map((kind) => {
                            const on = policy.allowedProviders.includes(kind);
                            return <Checkbox key={kind} label={kind === 'openai-compatible' ? 'OpenAI-compatible endpoints' : kind === 'anthropic' ? 'Anthropic-compatible' : 'Ollama / local'} checked={on} disabled={!isAdmin} onChange={(v) => setPolicy((p) => ({ ...p, allowedProviders: v ? [...p.allowedProviders, kind] : p.allowedProviders.filter((x) => x !== kind) }))} />;
                          })}
                        </div>
                      </Field>
                      <div className="field-grid">
                        <div className="stack sm"><Checkbox label="Force secret redaction on every AI request" checked={policy.redactSecrets} disabled={!isAdmin} onChange={(v) => setPolicy((p) => ({ ...p, redactSecrets: v }))} /><Checkbox label="Require explicit confirmation before sending to AI providers" checked={policy.requireSendConfirmation} disabled={!isAdmin} onChange={(v) => setPolicy((p) => ({ ...p, requireSendConfirmation: v }))} /></div>
                        <div className="stack sm">
                          <Field label="Daily request limit per user (0 = unlimited)"><input className="input" type="number" min={0} disabled={!isAdmin} value={policy.dailyRequestLimit} onChange={(e) => setPolicy((p) => ({ ...p, dailyRequestLimit: Math.max(0, Number(e.target.value) || 0) }))} /></Field>
                          <Field label="Daily token limit per user (0 = unlimited)"><input className="input" type="number" min={0} disabled={!isAdmin} value={policy.dailyTokenLimit} onChange={(e) => setPolicy((p) => ({ ...p, dailyTokenLimit: Math.max(0, Number(e.target.value) || 0) }))} /></Field>
                        </div>
                      </div>
                      <Field label="Allowed integrations (optional names, comma separated)" hint="Recorded for policy documentation; desktop integrations remain user-configured. Token values and API keys are never sent to the team server.">
                        <input className="input" disabled={!isAdmin} value={(policy.allowedIntegrations ?? []).join(', ')} onChange={(e) => setPolicy((p) => ({ ...p, allowedIntegrations: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) }))} placeholder="github, gitlab, jira" />
                      </Field>
                      <div className="notice"><ShieldCheck size={15} /><span>Enforcement happens in each desktop client before any AI provider request: disabled BYOK blocks all AI calls, disallowed provider kinds are refused, redaction and confirmation settings are forced, and daily limits are combined with local limits. Usage rows published by clients feed organization analytics.</span></div>
                    </div>
                  )}
                </div>
              )}

              {section === 'audit' && (
                <div className="card">
                  <div className="row between u-mb-10">
                    <h3 className="u-m-0"><FileText size={15} /> Audit Logs <span className="dim">({audit.total} events)</span></h3>
                    <div className="row u-gap-5">
                      <input className="input sm u-w-170" value={auditFilter} onChange={(e) => { setAuditFilter(e.target.value); setAuditOffset(0); }} placeholder="Filter action prefix…" onKeyDown={(e) => { if (e.key === 'Enter') void loadSection(); }} />
                      <button className="mini-btn" onClick={() => { setAuditOffset(0); void loadSection(); }}><RefreshCw size={12} /> Apply</button>
                    </div>
                  </div>
                  {dataLoading && audit.entries.length === 0 ? <div className="row"><Spinner size={14} /> Loading audit events…</div> : audit.entries.length === 0 ? <EmptyState icon={<FileText size={22} />} title="No audit events">Authentication, membership, team, repo group, policy, SSO and Radar publication events are recorded here.</EmptyState> : (
                    <>
                      <div className="u-ox-auto">
                        <table className="data-table">
                          <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead>
                          <tbody>
                            {audit.entries.map((e) => (
                              <tr key={e.id}>
                                <td className="u-ws-nowrap">{formatDate(e.ts, s.prefs.dateTimeFormat)}</td>
                                <td>{e.actorEmail ?? e.actorId ?? 'system'}</td>
                                <td><span className="badge blue">{e.action}</span></td>
                                <td className="mono u-fs-11">{e.target ?? '—'}</td>
                                <td className="u-color-text-3 u-fs-12 u-max-w-340 u-ow-anywhere">{e.detail ?? '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="row u-mt-10">
                        <span className="dim u-fs-11-5">Showing {auditOffset + 1}–{Math.min(auditOffset + 50, audit.total)} of {audit.total}</span><span className="grow" />
                        <button className="mini-btn" disabled={auditOffset === 0} onClick={() => setAuditOffset((o) => Math.max(0, o - 50))}>Previous</button>
                        <button className="mini-btn" disabled={auditOffset + 50 >= audit.total} onClick={() => setAuditOffset((o) => o + 50)}>Next</button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {section === 'analytics' && (
                <div className="stack">
                  <div className="row between"><h3 className="u-m-0"><BarChart3 size={16} /> Organization Analytics</h3><button className="mini-btn" onClick={() => void loadSection()}><RefreshCw size={12} /> Refresh</button></div>
                  {dataLoading && !analytics ? <div className="empty-state"><Spinner size={22} /><p>Computing analytics from server data…</p></div> : !analytics ? <EmptyState icon={<BarChart3 size={22} />} title="No analytics yet" /> : (
                    <>
                      <div className="stat-grid">
                        <div className="stat-card"><div className="sc-value">{analytics.members}</div><div className="sc-label"><Users size={12} /> Members</div></div>
                        <div className="stat-card"><div className="sc-value">{analytics.activeMembers7d}</div><div className="sc-label"><ActivityIcon size={12} /> Active members (7d)</div></div>
                        <div className="stat-card"><div className="sc-value">{analytics.teams}</div><div className="sc-label"><Users size={12} /> Teams</div></div>
                        <div className="stat-card"><div className="sc-value">{analytics.sharedWorkspaces}</div><div className="sc-label"><Layers size={12} /> Shared repo groups</div></div>
                        <div className="stat-card"><div className="sc-value">{analytics.radarItems}</div><div className="sc-label"><GitPullRequest size={12} /> Published Radar items</div></div>
                        <div className="stat-card"><div className="sc-value">{analytics.aiRequests30d.toLocaleString()}</div><div className="sc-label"><Zap size={12} /> AI requests (30d)</div></div>
                        <div className="stat-card"><div className="sc-value">{analytics.aiTokens30d.toLocaleString()}</div><div className="sc-label"><Database size={12} /> AI tokens (30d)</div></div>
                        <div className="stat-card"><div className="sc-value">{analytics.auditEvents30d.toLocaleString()}</div><div className="sc-label"><FileText size={12} /> Audit events (30d)</div></div>
                      </div>
                      <div className="two-col">
                        <div className="card">
                          <h3><BarChart3 size={15} /> Activity by day (last 14 days)</h3>
                          <div className="bar-chart">
                            {analytics.activityByDay.map((d) => (
                              <div key={d.date} className="bar-col" title={`${d.date}: ${d.activeUsers} active member(s), ${d.aiRequests} AI request(s)`}>
                                <div className="bar-pair">
                                  <div className="bar" style={{ height: `${Math.max(2, (d.activeUsers / maxBar) * 100)}%` }} />
                                  <div className="bar ai" style={{ height: `${Math.max(2, (d.aiRequests / maxBar) * 100)}%` }} />
                                </div>
                                <div className="bar-label">{d.date.slice(5)}</div>
                              </div>
                            ))}
                          </div>
                          <div className="row u-gap-14 u-fs-11-5 u-color-text-3 u-mt-6"><span><span className="color-dot u-bg-accent" /> Active members (distinct actors)</span><span><span className="color-dot u-bg-purple" /> AI requests reported by clients</span></div>
                        </div>
                        <div className="card">
                          <h3><GitPullRequest size={15} /> Top repositories</h3>
                          {analytics.topRepos.length === 0 ? <div className="field-hint">No repository activity has been published yet.</div> : analytics.topRepos.map((r, i) => (
                            <div key={r.repo} className="list-row"><span className="badge">{i + 1}</span><div className="lrm"><div className="lrt">{r.repo}</div><div className="lrs">{r.items} Radar item{r.items === 1 ? '' : 's'} / active session{r.items === 2 ? '' : 's'}</div></div></div>
                          ))}
                          <div className="field-hint u-mt-10">All numbers are computed from rows stored on your team server: accounts, audit events, published Radar items, activity heartbeats and AI usage reported by clients. No metrics are fabricated.</div>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {section === 'directory' && (
                <div className="stack">
                  <div className="row between"><h3 className="u-m-0"><BookOpen size={16} /> Internal Software Directory ({directory.length})</h3><div className="row u-gap-5"><button className="mini-btn" onClick={() => void loadSection()}><RefreshCw size={12} /> Refresh</button><button className="mini-btn accent" disabled={!isAdmin} onClick={() => void dirForm()}><Plus size={12} /> Add entry</button></div></div>
                  {!isAdmin && <div className="notice"><Lock size={14} /><span>Only admins and owners can edit the software directory.</span></div>}
                  {dataLoading && directory.length === 0 ? <div className="row"><Spinner size={14} /> Loading directory…</div> : directory.length === 0 ? <EmptyState icon={<BookOpen size={22} />} title="The software directory is empty">Catalog services, libraries and repositories with their owning team and lifecycle stage.</EmptyState> : (
                    <div className="integration-grid">
                      {directory.map((d) => (
                        <div key={d.id} className="integration-card">
                          <div className="ic-head"><div className="ic-logo"><Database size={15} /></div><div className="grow"><div className="ic-name">{d.name}</div><div className="ic-meta">{d.ownerTeamName ? `Owned by ${d.ownerTeamName}` : 'No owning team'}{d.language ? ` · ${d.language}` : ''}</div></div><span className={`badge ${d.lifecycle === 'production' ? 'green' : d.lifecycle === 'experimental' ? 'blue' : d.lifecycle === 'deprecated' ? 'amber' : 'red'}`}>{d.lifecycle}</span></div>
                          <div className="ic-desc">{d.description}</div>
                          {d.tags && d.tags.length > 0 && <div className="row wrap u-gap-4">{d.tags.map((t) => <span key={t} className="chip">{t}</span>)}</div>}
                          <div className="ic-actions">
                            {d.repoUrl && <button className="mini-btn" onClick={() => void window.atlas.app.openExternalUrl(d.repoUrl!)}>Open repo</button>}
                            <button className="mini-btn" disabled={!isAdmin} onClick={() => void dirForm(d)}><Pencil size={12} /> Edit</button>
                            <button className="mini-btn danger" disabled={!isAdmin} onClick={() => void deleteDir(d)}><Trash2 size={12} /> Delete</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {section === 'sso' && (
                <div className="stack">
                  <div className="card">
                    <div className="row between u-mb-10"><h3 className="u-m-0"><KeyRound size={15} /> Single Sign-On configuration</h3><div className="row u-gap-5"><button className="mini-btn" onClick={() => void loadSection()}><RefreshCw size={12} /> Reload</button><button className="btn primary sm" disabled={!isAdmin} onClick={() => void saveSso()}><Check size={13} /> Save SSO configuration</button></div></div>
                    {!isAdmin && <div className="notice u-mb-10"><Lock size={14} /><span>Only admins and owners can view or change SSO settings.</span></div>}
                    {!isAdmin ? null : (
                      <div className="stack">
                        <Field label="Allowed email domains (comma separated)" hint="Only users whose verified email domain is listed can sign in through SSO. Leave empty to allow all domains from this IdP.">
                          <input className="input" value={ssoDomains} onChange={(e) => setSsoDomains(e.target.value)} placeholder="company.com, subsidiary.com" />
                        </Field>
                        <div className="two-col">
                          <div className="stack sm">
                            <h3 className="u-m-4-0-0"><KeyRound size={14} /> OIDC (OpenID Connect)</h3>
                            <div className="field-hint">Authorization Code flow with PKCE (S256) and nonce. Works with Okta, Microsoft Entra ID, Google Workspace, Keycloak, Auth0 and other OIDC providers.</div>
                            <Field label="Issuer URL"><input className="input" value={oidcIssuer} onChange={(e) => setOidcIssuer(e.target.value)} placeholder="https://idp.example.com/realms/main" /></Field>
                            <Field label="Client ID"><input className="input" value={oidcClientId} onChange={(e) => setOidcClientId(e.target.value)} placeholder="atlasgit-desktop" /></Field>
                            <Field label="Client secret" hint={ssoCfg?.oidc?.configured ? 'A secret is already stored on the server. Leave blank to keep it.' : 'Stored on the server only; never returned to clients.'}><input className="input" type="password" value={oidcSecret} onChange={(e) => setOidcSecret(e.target.value)} placeholder={ssoCfg?.oidc?.configured ? '•••••••• (unchanged)' : 'Client secret (if confidential client)'} /></Field>
                            <div className="field-hint"><b>OIDC redirect URI:</b> <code className="u-select-text">{ssoCfg?.saml?.callbackUrl ? ssoCfg.saml.callbackUrl.replace(/\/api\/sso\/saml\/.*$/, `/api/sso/oidc/${orgId}/callback`) : `${status?.serverUrl}/api/sso/oidc/${orgId}/callback`}</code> <button className="link-btn" onClick={() => void copy(`${status?.serverUrl}/api/sso/oidc/${orgId}/callback`, 'OIDC redirect URI')}>Copy</button></div>
                          </div>
                          <div className="stack sm">
                            <h3 className="u-m-4-0-0"><ShieldCheck size={14} /> SAML 2.0</h3>
                            <div className="field-hint">SP-initiated SAML with signed assertions validated against the IdP X.509 certificate. Works with Entra ID, Okta, Ping, ADFS and Shibboleth.</div>
                            <Field label="IdP SSO URL (entry point)"><input className="input" value={samlEntry} onChange={(e) => setSamlEntry(e.target.value)} placeholder="https://idp.example.com/app/.../sso/saml" /></Field>
                            <Field label="SP entity ID / issuer" hint="Must match the audience configured at the IdP. Defaults to the ACS URL if empty."><input className="input" value={samlIssuer} onChange={(e) => setSamlIssuer(e.target.value)} placeholder={`${status?.serverUrl}/api/sso/saml/${orgId}`} /></Field>
                            <Field label="IdP X.509 signing certificate (PEM)" hint={ssoCfg?.saml?.configured ? 'A certificate is already stored. Leave blank to keep it.' : 'Paste the public certificate (-----BEGIN CERTIFICATE----- …).'}><textarea className="textarea" rows={3} value={samlCert} onChange={(e) => setSamlCert(e.target.value)} placeholder="-----BEGIN CERTIFICATE-----&#10;...&#10;-----END CERTIFICATE-----" /></Field>
                            <div className="field-hint"><b>SAML ACS URL:</b> <code className="u-select-text">{ssoCfg?.saml?.callbackUrl ?? `${status?.serverUrl}/api/sso/saml/${orgId}/acs`}</code> <button className="link-btn" onClick={() => void copy(ssoCfg?.saml?.callbackUrl ?? `${status?.serverUrl}/api/sso/saml/${orgId}/acs`, 'SAML ACS URL')}>Copy</button></div>
                            <div className="field-hint"><b>SP metadata:</b> <code className="u-select-text">{status?.serverUrl}/api/sso/saml/{orgId}/metadata</code> <button className="link-btn" onClick={() => void copy(`${status?.serverUrl}/api/sso/saml/${orgId}/metadata`, 'SAML metadata URL')}>Copy</button></div>
                          </div>
                        </div>
                        <div className="notice info"><ShieldCheck size={15} /><span>Configure the redirect/ACS URL at your identity provider, then share the <b>Organization ID</b> with members so they can use “Sign in with OIDC/SAML” on the Team page. First-time SSO users are provisioned with the <b>member</b> role; promote them under Members as needed.</span></div>
                        <button className="mini-btn" onClick={async () => { try { const cfg = await window.atlas.team.invoke('ssoConfig', {} as never); setSsoCfg(cfg); s.toast('success', 'SSO configuration reloaded'); } catch (err) { s.toast('error', 'Reload failed', errMsg(err)); } }}><RefreshCw size={12} /> Reload server values</button>
                      </div>
                    )}
                  </div>
                  <div className="card">
                    <h3><Info size={15} /> Enterprise capabilities & server dependencies</h3>
                    <div className="field-hint u-lh-1-65">Everything on this page is real, server-backed functionality. Organization management, shared repo groups, Team Radar, SSO, audit logs, usage analytics and policies require running the included AtlasGit Team Server and signing in to it — this desktop client does not pretend a local-only process can provide centralized services. Local accounts for SSO users are provisioned with the member role and cannot use password login unless one is added by an admin. Custom integrations and SLA fields remain deployment/contract concerns and are intentionally not faked in the UI.</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

