import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BookOpen,
  Building2,
  Check,
  CircleDot,
  Cloud,
  ExternalLink,
  FileCode2,
  Layers,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Tag,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../store';
import type {
  IssueNotification, RemoteAuditLogEntry, RemoteCopilotBilling, RemoteCopilotSeat, RemoteCredentialAuthorization, RemoteGist,
  RemoteGistComment, RemoteMarketplaceAccount, RemoteMarketplacePlan, RemoteOrgMember, RemoteOrgTeam,
  RemoteOrganization, RemoteRepositoryInfo, RemoteScimGroup, RemoteScimUser, RemoteSponsorSummary, RemoteTeamRepo, RemoteCustomRole,
  RemoteGithubAppInstallation,
} from '../../shared/types';
import { EmptyState, Field, Spinner } from '../components/ui';
import { formatDate, relativeTime } from '../utils/format';

function errMsg(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { message?: string; stderr?: string };
    return `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.trim().split('\n').slice(0, 5).join('\n')}` : ''}`;
  }
  return String(err);
}
function openExternal(url: string | undefined): void { if (url) void window.atlas.app.openExternalUrl(url).catch(() => undefined); }
function Loading({ label }: { label: string }) { return <div className="row u-p-12"><Spinner size={15} /> {label}</div>; }
function splitList(v: string): string[] { return v.split(/[\n,]/).map((x) => x.trim()).filter(Boolean); }
function fmtCents(v: number | undefined): string { return `$${((v ?? 0) / 100).toFixed(2)}`; }

export function GithubHubPage() {
  const s = useApp();
  const providers = useMemo(() => s.providers.filter((p) => p.kind === 'github' || p.kind === 'github-enterprise'), [s.providers]);
  const [providerId, setProviderId] = useState(providers[0]?.id ?? '');
  const [section, setSection] = useState<'notifications' | 'organizations' | 'gists' | 'sponsors' | 'copilot' | 'marketplace'>('notifications');

  useEffect(() => {
    if (!providers.length) return;
    if (!providers.some((p) => p.id === providerId)) setProviderId(providers[0].id);
  }, [providers, providerId]);

  const sections: [typeof section, string][] = [
    ['notifications', 'Notifications'], ['organizations', 'Organizations'], ['gists', 'Gists'], ['sponsors', 'Sponsors'],
    ['copilot', 'Copilot'], ['marketplace', 'Marketplace & Apps'],
  ];

  if (providers.length === 0) {
    return (
      <div className="page"><div className="page-inner">
        <div className="page-header">
          <div className="ph-icon"><Users size={24} /></div>
          <div><h1>GitHub Hub</h1><p>Notifications inbox, organizations, audit logs, Gists, Sponsors, Copilot billing and Marketplace/Apps management.</p></div>
          <div className="page-actions"><button className="btn primary" onClick={() => s.setPreferencesOpen(true, 'Integrations')}><Plus size={14} /> Connect GitHub</button></div>
        </div>
        <EmptyState icon={<Users size={24} />} title="Connect a GitHub integration" actions={<button className="btn primary" onClick={() => s.setPreferencesOpen(true, 'Integrations')}>Open Integrations</button>}>
          GitHub Hub requires a GitHub.com or GitHub Enterprise integration.
        </EmptyState>
      </div></div>
    );
  }

  return (
    <div className="page"><div className="page-inner">
      <div className="page-header">
        <div className="ph-icon"><Users size={24} /></div>
        <div>
          <h1>GitHub Hub</h1>
          <p>Central workspace for GitHub notifications and mentions, organization/team/role management, audit logs and SSO/SCIM, Gists, Sponsors, Copilot billing, Marketplace listings and GitHub Apps.</p>
        </div>
        <div className="page-actions">
          <select className="select sm" value={providerId} onChange={(e) => setProviderId(e.target.value)}>
            {providers.map((p) => <option key={p.id} value={p.id}>{p.label}{p.connected ? '' : ' (not connected)'}</option>)}
          </select>
        </div>
      </div>
      <div className="detail-box u-mb-12">
        <div className="segmented u-wrap-wrap">
          {sections.map(([key, label]) => (
            <button key={key} className={section === key ? 'active' : ''} onClick={() => setSection(key)}>{label}</button>
          ))}
        </div>
      </div>
      {!providerId ? <div className="field-hint">Select a GitHub integration.</div> : (
        <>
          {section === 'notifications' && <NotificationsSection key={`n:${providerId}`} id={providerId} />}
          {section === 'organizations' && <OrganizationsSection key={`o:${providerId}`} id={providerId} />}
          {section === 'gists' && <GistsSection key={`g:${providerId}`} id={providerId} />}
          {section === 'sponsors' && <SponsorsSection key={`s:${providerId}`} id={providerId} />}
          {section === 'copilot' && <CopilotSection key={`c:${providerId}`} id={providerId} />}
          {section === 'marketplace' && <MarketplaceAppsSection key={`m:${providerId}`} id={providerId} />}
        </>
      )}
    </div></div>
  );
}

// ======================= Notifications =======================

function NotificationsSection({ id }: { id: string }) {
  const s = useApp();
  const [all, setAll] = useState(true);
  const [participating, setParticipating] = useState(false);
  const [since, setSince] = useState('');
  const [view, setView] = useState<'all' | 'unread' | 'mentions'>('all');
  const [items, setItems] = useState<IssueNotification[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [subs, setSubs] = useState<Record<string, { subscribed: boolean; ignored: boolean; reason?: string; createdAt?: string }>>({});
  const [busy, setBusy] = useState('');

  const load = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    if (append) setLoadingMore(true); else setLoading(true);
    setError('');
    try {
      const res = await window.atlas.providers.invoke('listNotifications', {
        id, all, participating, since: since.trim() || undefined, page: pageArg, perPage: 50,
      });
      setItems((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.id === x.id))] : res.items);
      setPage(pageArg); setHasMore(Boolean(res.hasMore));
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); setLoadingMore(false); }
  }, [id, all, participating, since]);

  useEffect(() => { void load(1, false); }, [load]);

  const shown = useMemo(() => items.filter((n) => {
    if (view === 'unread' && !n.unread) return false;
    if (view === 'mentions' && !(n.reason || '').toLowerCase().includes('mention') && !n.title.toLowerCase().includes('mention')) return false;
    return true;
  }), [items, view]);

  const setRead = async (n: IssueNotification, read: boolean): Promise<void> => {
    setBusy(`read:${n.id}`);
    try {
      await window.atlas.providers.invoke('setNotificationThreadReadState', { id, threadId: n.id, read });
      setItems((prev) => prev.map((x) => x.id === n.id ? { ...x, unread: !read } : x));
    } catch (err) { s.toast('error', 'Could not update notification', errMsg(err)); } finally { setBusy(''); }
  };
  const markDone = async (n: IssueNotification): Promise<void> => {
    setBusy(`done:${n.id}`);
    try {
      await window.atlas.providers.invoke('markNotificationThreadDone', { id, threadId: n.id });
      setItems((prev) => prev.filter((x) => x.id !== n.id));
      s.toast('success', 'Notification marked done', n.title);
    } catch (err) { s.toast('error', 'Could not mark done', errMsg(err)); } finally { setBusy(''); }
  };
  const loadSubscription = async (n: IssueNotification): Promise<void> => {
    try {
      const sub = await window.atlas.providers.invoke('getNotificationThreadSubscription', { id, threadId: n.id });
      setSubs((prev) => ({ ...prev, [n.id]: sub }));
    } catch (err) { s.toast('error', 'Could not load subscription', errMsg(err)); }
  };
  const setSubscription = async (n: IssueNotification, ignored: boolean): Promise<void> => {
    try {
      const sub = await window.atlas.providers.invoke('setNotificationThreadSubscription', { id, threadId: n.id, ignored });
      setSubs((prev) => ({ ...prev, [n.id]: { ...prev[n.id], ...sub } }));
      s.toast('success', ignored ? 'Thread ignored / unsubscribed' : 'Thread subscribed');
    } catch (err) { s.toast('error', 'Subscription update failed', errMsg(err)); }
  };
  const markAllRead = async (): Promise<void> => {
    try {
      await window.atlas.providers.invoke('markNotificationsRead', { id, lastReadAt: new Date().toISOString() });
      setItems((prev) => prev.map((x) => ({ ...x, unread: false })));
      s.toast('success', 'All notifications marked read');
    } catch (err) { s.toast('error', 'Mark all read failed', errMsg(err)); }
  };

  const unreadCount = items.filter((x) => x.unread).length;
  const mentionCount = items.filter((x) => (x.reason || '').toLowerCase().includes('mention')).length;

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <Bell size={15} color="var(--accent)" /><h3 className="u-m-0">Notifications inbox</h3>
          <span className="badge amber">{unreadCount} unread</span>
          <span className="badge purple">{mentionCount} mentions</span>
          <span className="grow" />
          <button className="mini-btn" onClick={() => void markAllRead()}><Check size={12} /> Mark all read</button>
          <button className="icon-btn sm" title="Refresh notifications" disabled={loading} onClick={() => void load(1, false)}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="row wrap u-gap-6 u-mb-8">
          <div className="segmented">
            {([['all', 'All'], ['unread', 'Unread'], ['mentions', 'Mentions']] as const).map(([key, label]) => (
              <button key={key} className={view === key ? 'active' : ''} onClick={() => setView(key)}>{label}</button>
            ))}
          </div>
          <label className="checkbox"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /><span>Include read (all)</span></label>
          <label className="checkbox"><input type="checkbox" checked={participating} onChange={(e) => setParticipating(e.target.checked)} /><span>Participating only</span></label>
          <input className="input sm u-w-250" value={since} onChange={(e) => setSince(e.target.value)} placeholder="Since ISO date (2026-01-01T00:00:00Z)" onKeyDown={(e) => { if (e.key === 'Enter') void load(1, false); }} />
          <button className="btn sm" onClick={() => void load(1, false)}><Search size={13} /> Apply</button>
        </div>
        <div className="field-hint">Reasons such as <code>mention</code>, <code>review_requested</code>, <code>assign</code> and <code>subscribed</code> come from GitHub notifications. Open an item in GitHub, mark it read/unread, mark it done, or manage thread subscription.</div>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {loading && items.length === 0 && <div className="detail-box"><Loading label="Loading notifications…" /></div>}
      {!loading && shown.length === 0 && !error && <div className="detail-box"><EmptyState icon={<Bell size={22} />} title="Inbox is clear">No GitHub notifications matched these filters.</EmptyState></div>}
      {shown.map((n) => {
        const sub = subs[n.id];
        return (
          <div key={n.id} className="detail-box" style={{ borderLeft: n.unread ? '3px solid var(--accent)' : undefined }}>
            <div className="row wrap u-gap-6">
              <CircleDot size={15} color={n.unread ? 'var(--accent)' : 'var(--text-4)'} />
              <div className="grow">
                <div className="row wrap u-gap-6">
                  <b>{n.title}</b>
                  {n.unread && <span className="badge blue">unread</span>}
                  {n.type && <span className="badge">{n.type}</span>}
                  {n.reason && <span className={`badge ${n.reason === 'mention' ? 'purple' : 'amber'}`}>{n.reason.replace(/_/g, ' ')}</span>}
                </div>
                <div className="row wrap u-gap-6 u-mt-4 field-hint u-fs-11-5">
                  {n.repoFullName && <span>{n.repoFullName} #{n.id}</span>}
                  {n.updatedAt && <span>{relativeTime(n.updatedAt)}</span>}
                </div>
              </div>
              {n.url && <button className="mini-btn" onClick={() => openExternal(n.url)}><ExternalLink size={12} /> Open</button>}
              <button className="mini-btn" disabled={busy !== ''} onClick={() => void setRead(n, n.unread)}>{n.unread ? 'Mark read' : 'Mark unread'}</button>
              <button className="mini-btn" disabled={busy !== ''} onClick={() => void markDone(n)}><Check size={12} /> Done</button>
              <button className="mini-btn" onClick={() => void (sub ? setSubs((prev) => { const next = { ...prev }; delete next[n.id]; return next; }) : loadSubscription(n))}><Lock size={12} /> {sub ? 'Hide subscription' : 'Subscription'}</button>
            </div>
            {sub && (
              <div className="row wrap u-gap-6 u-mt-8">
                <span className="badge">subscribed: {sub.subscribed ? 'yes' : 'no'}</span>
                <span className="badge">{sub.ignored ? 'ignored' : 'watching'}</span>
                {sub.reason && <span className="badge blue">reason: {sub.reason}</span>}
                {sub.createdAt && <span className="field-hint">since {formatDate(sub.createdAt, 'YYYY-MM-DD')}</span>}
                <span className="grow" />
                <button className="mini-btn" onClick={() => void setSubscription(n, !sub.ignored)}>{sub.ignored ? 'Unignore / watch' : 'Ignore / unsubscribe'}</button>
              </div>
            )}
          </div>
        );
      })}
      {hasMore && <div className="row"><button className="btn sm" disabled={loadingMore} onClick={() => void load(page + 1, true)}>{loadingMore ? <Spinner size={12} /> : <Upload size={12} />} Load more notifications</button></div>}
    </div>
  );
}

// ======================= Organizations =======================

function OrganizationsSection({ id }: { id: string }) {
  const s = useApp();
  const [orgs, setOrgs] = useState<RemoteOrganization[]>([]);
  const [org, setOrg] = useState('');
  const [orgDetail, setOrgDetail] = useState<RemoteOrganization | null>(null);
  const [loadingOrgs, setLoadingOrgs] = useState(false);
  const [members, setMembers] = useState<RemoteOrgMember[]>([]);
  const [outside, setOutside] = useState<RemoteOrgMember[]>([]);
  const [teams, setTeams] = useState<RemoteOrgTeam[]>([]);
  const [selectedTeam, setSelectedTeam] = useState<RemoteOrgTeam | null>(null);
  const [teamMembers, setTeamMembers] = useState<RemoteOrgMember[]>([]);
  const [teamRepos, setTeamRepos] = useState<RemoteTeamRepo[]>([]);
  const [roles, setRoles] = useState<RemoteCustomRole[]>([]);
  const [audit, setAudit] = useState<RemoteAuditLogEntry[]>([]);
  const [creds, setCreds] = useState<RemoteCredentialAuthorization[]>([]);
  const [scimUsers, setScimUsers] = useState<RemoteScimUser[]>([]);
  const [scimGroups, setScimGroups] = useState<RemoteScimGroup[]>([]);
  const [enterprise, setEnterprise] = useState('');
  const [tab, setTab] = useState<'members' | 'teams' | 'roles' | 'audit' | 'sso'>('members');
  const [memberRole, setMemberRole] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [auditFilters, setAuditFilters] = useState({ phrase: '', action: '', actor: '', created: '' });
  const [memberSearch, setMemberSearch] = useState('');
  const [teamRole, setTeamRole] = useState('');

  useEffect(() => {
    setLoading(true);
    window.atlas.providers.invoke('listOrganizations', { id, perPage: 100 })
      .then((res) => { setOrgs(res.items); if (!org && res.items.length) setOrg(res.items[0].login); })
      .catch((err) => setError(errMsg(err))).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const orgName = org.trim();

  const loadMembers = useCallback(async (): Promise<void> => {
    if (!orgName) return;
    try { setMembers((await window.atlas.providers.invoke('listOrgMembers', { id, org: orgName, role: memberRole || undefined, filter: memberSearch.trim() || undefined, perPage: 100 })).items); }
    catch (err) { setError(errMsg(err)); setMembers([]); }
  }, [id, orgName, memberRole, memberSearch]);
  const loadOutside = useCallback(async (): Promise<void> => {
    if (!orgName) return;
    try { setOutside((await window.atlas.providers.invoke('listOrgOutsideCollaborators', { id, org: orgName, perPage: 100 })).items); }
    catch { setOutside([]); }
  }, [id, orgName]);
  const loadTeams = useCallback(async (): Promise<void> => {
    if (!orgName) return;
    try { setTeams((await window.atlas.providers.invoke('listOrganizationTeams', { id, org: orgName, perPage: 100 })).items); }
    catch (err) { setError(errMsg(err)); setTeams([]); }
  }, [id, orgName]);
  const loadRoles = useCallback(async (): Promise<void> => {
    if (!orgName) return;
    try { setRoles((await window.atlas.providers.invoke('listCustomRepositoryRoles', { id, org: orgName, perPage: 100 })).items); }
    catch (err) { setError(errMsg(err)); setRoles([]); }
  }, [id, orgName]);
  const loadCreds = useCallback(async (): Promise<void> => {
    if (!orgName) return;
    try { setCreds((await window.atlas.providers.invoke('listOrgCredentialAuthorizations', { id, org: orgName, perPage: 100 })).items); }
    catch { setCreds([]); }
  }, [id, orgName]);

  useEffect(() => {
    if (!orgName) return;
    setError('');
    window.atlas.providers.invoke('getOrganization', { id, org: orgName }).then(setOrgDetail).catch((err) => { setOrgDetail(null); setError(errMsg(err)); });
    void loadMembers(); void loadOutside(); void loadTeams(); void loadRoles(); void loadCreds();
  }, [orgName, loadMembers, loadOutside, loadTeams, loadRoles, loadCreds, id]);

  const openTeam = async (team: RemoteOrgTeam): Promise<void> => {
    setSelectedTeam(team); setTeamMembers([]); setTeamRepos([]);
    try {
      const [full, mem, rep] = await Promise.all([
        window.atlas.providers.invoke('getOrganizationTeam', { id, org: orgName, teamSlug: team.slug }),
        window.atlas.providers.invoke('listTeamMembers', { id, org: orgName, teamSlug: team.slug, role: teamRole || undefined, perPage: 100 }),
        window.atlas.providers.invoke('listTeamRepos', { id, org: orgName, teamSlug: team.slug, perPage: 100 }),
      ]);
      setSelectedTeam(full); setTeamMembers(mem.items); setTeamRepos(rep.items);
    } catch (err) { s.toast('error', 'Could not load team', errMsg(err)); }
  };

  const inviteMember = async (): Promise<void> => {
    const v = await s.openForm({
      title: `Invite member to ${orgName}`, submitLabel: 'Send invitation', size: 'md',
      fields: [
        { name: 'email', label: 'Email address', required: true, placeholder: 'person@example.com' },
        { name: 'role', label: 'Role', type: 'select', value: 'direct_member', options: [{ value: 'direct_member', label: 'Member' }, { value: 'admin', label: 'Organization admin' }, { value: 'billing_manager', label: 'Billing manager' }] },
        { name: 'teamIds', label: 'Team ids (comma separated, optional)', placeholder: '10, 11' },
      ],
      onSubmit: async (values) => {
        const ids = splitList(String(values.teamIds)).map(Number).filter((n) => Number.isFinite(n));
        await window.atlas.providers.invoke('inviteOrgMember', { id, org: orgName, email: String(values.email).trim(), role: String(values.role), teamIds: ids.length ? ids : undefined });
      },
    }).catch((err) => { if (err) s.toast('error', 'Invitation failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Invitation sent', String(v.email)); }
  };
  const removeMember = async (username: string): Promise<void> => {
    await s.confirmDialog({
      title: `Remove ${username} from ${orgName}?`, danger: true, confirmLabel: 'Remove member', message: 'Removes the member from the organization and all teams.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('removeOrgMember', { id, org: orgName, username });
        s.toast('success', 'Member removed', username); await loadMembers();
      },
    }).catch((err) => { if (err) s.toast('error', 'Remove failed', errMsg(err)); });
  };
  const setRole = async (username: string, role: 'admin' | 'member'): Promise<void> => {
    try { await window.atlas.providers.invoke('setOrgMemberRole', { id, org: orgName, username, role }); s.toast('success', 'Member role updated', `${username}: ${role}`); await loadMembers(); }
    catch (err) { s.toast('error', 'Role update failed', errMsg(err)); }
  };

  const createTeam = async (): Promise<void> => {
    const v = await s.openForm({
      title: `Create team in ${orgName}`, submitLabel: 'Create team', size: 'md',
      fields: [
        { name: 'name', label: 'Team name', required: true },
        { name: 'description', label: 'Description', type: 'textarea', rows: 2 },
        { name: 'privacy', label: 'Privacy', type: 'select', value: 'closed', options: [{ value: 'closed', label: 'Visible (closed)' }, { value: 'secret', label: 'Secret' }] },
        { name: 'maintainers', label: 'Maintainers (comma separated)', placeholder: 'alice, bob' },
        { name: 'repoNames', label: 'Repositories (comma separated)', placeholder: 'acme/app' },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('createOrganizationTeam', {
          id, org: orgName, name: String(values.name).trim(), description: String(values.description).trim() || undefined,
          privacy: String(values.privacy), maintainers: splitList(String(values.maintainers)), repoNames: splitList(String(values.repoNames)),
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Create team failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Team created', String(v.name)); await loadTeams(); }
  };
  const editTeam = async (team: RemoteOrgTeam): Promise<void> => {
    const v = await s.openForm({
      title: `Edit team ${team.name}`, submitLabel: 'Save team', size: 'md',
      fields: [
        { name: 'name', label: 'Name', required: true, value: team.name },
        { name: 'description', label: 'Description', type: 'textarea', rows: 2, value: team.description ?? '' },
        { name: 'privacy', label: 'Privacy', type: 'select', value: team.privacy ?? 'closed', options: [{ value: 'closed', label: 'Visible (closed)' }, { value: 'secret', label: 'Secret' }] },
        { name: 'notificationSetting', label: 'Notifications', type: 'select', value: team.notificationSetting ?? 'notifications_enabled', options: [{ value: 'notifications_enabled', label: 'Enabled' }, { value: 'notifications_disabled', label: 'Disabled' }] },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('updateOrganizationTeam', {
          id, org: orgName, teamSlug: team.slug, name: String(values.name).trim(), description: String(values.description),
          privacy: String(values.privacy), notificationSetting: String(values.notificationSetting),
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Update team failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Team updated'); await loadTeams(); await openTeam({ ...team, ...(v as unknown as Partial<RemoteOrgTeam>) }); }
  };
  const deleteTeam = async (team: RemoteOrgTeam): Promise<void> => {
    await s.confirmDialog({
      title: `Delete team ${team.name}?`, danger: true, confirmLabel: 'Delete team', message: 'Deletes the team. Members and repositories remain in the organization.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteOrganizationTeam', { id, org: orgName, teamSlug: team.slug });
        s.toast('success', 'Team deleted', team.name); setSelectedTeam(null); await loadTeams();
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete team failed', errMsg(err)); });
  };
  const addTeamMember = async (team: RemoteOrgTeam): Promise<void> => {
    const v = await s.openForm({
      title: `Add member to ${team.name}`, submitLabel: 'Add member', size: 'sm',
      fields: [
        { name: 'username', label: 'Username', required: true },
        { name: 'role', label: 'Role', type: 'select', value: 'member', options: [{ value: 'member', label: 'Member' }, { value: 'maintainer', label: 'Maintainer' }] },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('addTeamMember', { id, org: orgName, teamSlug: team.slug, username: String(values.username).trim(), role: String(values.role) });
      },
    }).catch((err) => { if (err) s.toast('error', 'Add member failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Team member added', String(v.username)); await openTeam(team); }
  };
  const removeTeamMember = async (team: RemoteOrgTeam, username: string): Promise<void> => {
    try { await window.atlas.providers.invoke('removeTeamMember', { id, org: orgName, teamSlug: team.slug, username }); s.toast('success', 'Removed from team', username); await openTeam(team); }
    catch (err) { s.toast('error', 'Remove failed', errMsg(err)); }
  };
  const addTeamRepo = async (team: RemoteOrgTeam): Promise<void> => {
    const v = await s.openForm({
      title: `Add repository to ${team.name}`, submitLabel: 'Add repository', size: 'sm',
      fields: [
        { name: 'owner', label: 'Repository owner', required: true, value: orgName },
        { name: 'repo', label: 'Repository name', required: true },
        { name: 'permission', label: 'Permission', type: 'select', value: 'pull', options: ['pull', 'triage', 'push', 'maintain', 'admin'].map((x) => ({ value: x, label: x })) },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('addTeamRepo', { id, org: orgName, teamSlug: team.slug, owner: String(values.owner).trim(), repo: String(values.repo).trim(), permission: String(values.permission) });
      },
    }).catch((err) => { if (err) s.toast('error', 'Add repo failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Repository added to team', String(v.repo)); await openTeam(team); }
  };
  const removeTeamRepo = async (team: RemoteOrgTeam, repo: RemoteTeamRepo): Promise<void> => {
    const [owner, name] = repo.fullName.split('/');
    try { await window.atlas.providers.invoke('removeTeamRepo', { id, org: orgName, teamSlug: team.slug, owner: owner || orgName, repo: name || repo.name }); s.toast('success', 'Repository removed from team', repo.fullName); await openTeam(team); }
    catch (err) { s.toast('error', 'Remove repo failed', errMsg(err)); }
  };

  const saveRole = async (existing?: RemoteCustomRole): Promise<void> => {
    const v = await s.openForm({
      title: existing ? `Edit role ${existing.name}` : `Create custom repository role in ${orgName}`, submitLabel: 'Save role', size: 'md',
      fields: [
        { name: 'name', label: 'Role name', required: true, value: existing?.name ?? '' },
        { name: 'description', label: 'Description', type: 'textarea', rows: 2, value: existing?.description ?? '' },
        { name: 'baseRole', label: 'Base role', type: 'select', value: existing?.baseRole ?? 'member', options: [{ value: 'read', label: 'Read' }, { value: 'triage', label: 'Triage' }, { value: 'write', label: 'Write' }, { value: 'maintain', label: 'Maintain' }] },
        { name: 'permissions', label: 'Permissions (comma separated)', value: (existing?.permissions ?? []).join(', '), placeholder: 'create_release, edit_releases' },
      ],
      onSubmit: async (values) => {
        if (existing) {
          await window.atlas.providers.invoke('updateCustomRepositoryRole', { id, org: orgName, roleId: existing.id, name: String(values.name).trim(), description: String(values.description), baseRole: String(values.baseRole), permissions: splitList(String(values.permissions)) });
        } else {
          await window.atlas.providers.invoke('createCustomRepositoryRole', { id, org: orgName, name: String(values.name).trim(), description: String(values.description), baseRole: String(values.baseRole), permissions: splitList(String(values.permissions)) });
        }
      },
    }).catch((err) => { if (err) s.toast('error', 'Save role failed', errMsg(err)); return null; });
    if (v) { s.toast('success', existing ? 'Role updated' : 'Role created', String(v.name)); await loadRoles(); }
  };
  const deleteRole = async (role: RemoteCustomRole): Promise<void> => {
    await s.confirmDialog({
      title: `Delete custom role ${role.name}?`, danger: true, confirmLabel: 'Delete role', message: 'Organization members assigned to this role lose its extra permissions.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteCustomRepositoryRole', { id, org: orgName, roleId: role.id });
        s.toast('success', 'Role deleted', role.name); await loadRoles();
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete role failed', errMsg(err)); });
  };

  const loadAudit = async (enterpriseMode: boolean): Promise<void> => {
    const base = { id, phrase: auditFilters.phrase.trim() || undefined, action: auditFilters.action.trim() || undefined, actor: auditFilters.actor.trim() || undefined, created: auditFilters.created.trim() || undefined, perPage: 100 };
    try {
      const res = enterpriseMode
        ? await window.atlas.providers.invoke('listEnterpriseAuditLog', { ...base, enterprise: enterprise.trim() })
        : await window.atlas.providers.invoke('listOrgAuditLog', { ...base, org: orgName });
      setAudit(res.items);
    } catch (err) { s.toast('error', 'Audit log load failed', errMsg(err)); setAudit([]); }
  };

  const loadScim = async (): Promise<void> => {
    if (!enterprise.trim()) { s.toast('info', 'Enter an enterprise slug first', 'SCIM endpoints are scoped to an enterprise.'); return; }
    try {
      const [users, groups] = await Promise.all([
        window.atlas.providers.invoke('listScimUsers', { id, enterprise: enterprise.trim(), count: 100 }),
        window.atlas.providers.invoke('listScimGroups', { id, enterprise: enterprise.trim(), count: 100 }),
      ]);
      setScimUsers(users.items); setScimGroups(groups.items);
    } catch (err) { s.toast('error', 'SCIM load failed', errMsg(err)); setScimUsers([]); setScimGroups([]); }
  };
  const createScimUser = async (): Promise<void> => {
    if (!enterprise.trim()) return;
    const v = await s.openForm({
      title: `Create SCIM user in ${enterprise}`, submitLabel: 'Create user', size: 'md',
      fields: [
        { name: 'userName', label: 'Username', required: true },
        { name: 'displayName', label: 'Display name' },
        { name: 'email', label: 'Email' },
        { name: 'active', label: 'Active', type: 'checkbox', value: true },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('createScimUser', {
          id, enterprise: enterprise.trim(), userName: String(values.userName).trim(), displayName: String(values.displayName).trim() || undefined,
          active: Boolean(values.active), emails: String(values.email).trim() ? [{ value: String(values.email).trim(), primary: true }] : undefined,
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Create SCIM user failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'SCIM user created', String(v.userName)); await loadScim(); }
  };
  const editScimUser = async (user: RemoteScimUser): Promise<void> => {
    const v = await s.openForm({
      title: `Update SCIM user ${user.userName}`, submitLabel: 'Save user', size: 'sm',
      fields: [
        { name: 'displayName', label: 'Display name', value: user.displayName ?? '' },
        { name: 'active', label: 'Active', type: 'checkbox', value: user.active !== false },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('updateScimUser', { id, enterprise: enterprise.trim(), scimUserId: user.id, displayName: String(values.displayName), active: Boolean(values.active) });
      },
    }).catch((err) => { if (err) s.toast('error', 'Update SCIM user failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'SCIM user updated'); await loadScim(); }
  };
  const deleteScimUser = async (user: RemoteScimUser): Promise<void> => {
    await s.confirmDialog({
      title: `Deactivate SCIM user ${user.userName}?`, danger: true, confirmLabel: 'Delete SCIM user', message: 'Deactivates and removes the user through SCIM provisioning.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteScimUser', { id, enterprise: enterprise.trim(), scimUserId: user.id });
        s.toast('success', 'SCIM user removed'); await loadScim();
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete SCIM user failed', errMsg(err)); });
  };
  const createScimGroup = async (): Promise<void> => {
    const v = await s.openForm({
      title: `Create SCIM group in ${enterprise}`, submitLabel: 'Create group', size: 'sm',
      fields: [{ name: 'displayName', label: 'Group name', required: true }],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('createScimGroup', { id, enterprise: enterprise.trim(), displayName: String(values.displayName).trim() });
      },
    }).catch((err) => { if (err) s.toast('error', 'Create SCIM group failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'SCIM group created', String(v.displayName)); await loadScim(); }
  };
  const deleteScimGroup = async (group: RemoteScimGroup): Promise<void> => {
    await s.confirmDialog({
      title: `Delete SCIM group ${group.displayName}?`, danger: true, confirmLabel: 'Delete group', message: 'Deletes the SCIM group. Users are not deleted.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteScimGroup', { id, enterprise: enterprise.trim(), scimGroupId: group.id });
        s.toast('success', 'SCIM group deleted'); await loadScim();
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete SCIM group failed', errMsg(err)); });
  };
  const removeCred = async (cred: RemoteCredentialAuthorization): Promise<void> => {
    await s.confirmDialog({
      title: 'Remove SSO credential authorization?', danger: true, confirmLabel: 'Remove authorization', message: 'Revokes this SAML SSO credential authorization. The user may need to re-authorize.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('removeOrgCredentialAuthorization', { id, org: orgName, credentialId: cred.id });
        s.toast('success', 'Credential authorization removed'); await loadCreds();
      },
    }).catch((err) => { if (err) s.toast('error', 'Remove failed', errMsg(err)); });
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <Building2 size={15} color="var(--accent)" /><h3 className="u-m-0">Organizations</h3>
          <span className="grow" />
          <select className="select sm" value={orgs.some((o) => o.login === org) ? org : ''} onChange={(e) => { if (e.target.value) setOrg(e.target.value); }}>
            <option value="">Select an organization…</option>
            {orgs.map((o) => <option key={o.id} value={o.login}>{o.login}{o.name ? ` — ${o.name}` : ''}</option>)}
          </select>
          <input className="input sm u-w-250" value={org} onChange={(e) => setOrg(e.target.value)} placeholder="Organization login" onKeyDown={(e) => { if (e.key === 'Enter') void loadMembers(); }} />
          <button className="icon-btn sm" title="Refresh organization list" disabled={loadingOrgs} onClick={() => { setLoadingOrgs(true); window.atlas.providers.invoke('listOrganizations', { id, perPage: 100 }).then((r) => setOrgs(r.items)).catch((err) => setError(errMsg(err))).finally(() => setLoadingOrgs(false)); }}><RefreshCw size={13} className={loadingOrgs ? 'spin' : ''} /></button>
        </div>
        {orgDetail && (
          <div className="row wrap u-gap-6">
            {orgDetail.avatarUrl && <img src={orgDetail.avatarUrl} alt="" width={32} height={32} style={{ borderRadius: 8 }} />}
            <div className="grow">
              <div className="row wrap u-gap-6"><b>{orgDetail.name || orgDetail.login}</b><span className="badge blue">@{orgDetail.login}</span>{orgDetail.isVerified && <span className="badge green">verified</span>}{orgDetail.type && <span className="badge">{orgDetail.type}</span>}</div>
              {orgDetail.description && <div className="field-hint u-mt-4">{orgDetail.description}</div>}
              <div className="row wrap u-gap-6 u-mt-4 field-hint u-fs-11-5">{orgDetail.location && <span>{orgDetail.location}</span>}{orgDetail.blog && <span>{orgDetail.blog}</span>}{orgDetail.publicRepos !== undefined && <span>{orgDetail.publicRepos} public repos</span>}{orgDetail.email && <span>{orgDetail.email}</span>}</div>
            </div>
            {orgDetail.htmlUrl && <button className="mini-btn" onClick={() => openExternal(orgDetail.htmlUrl)}><ExternalLink size={12} /> GitHub</button>}
          </div>
        )}
        {!orgDetail && orgName && loading && <Loading label="Loading organization…" />}
        {!orgName && <div className="field-hint">Choose or enter an organization login to manage members, teams, custom repository roles, audit log, SSO authorizations and SCIM.</div>}
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {orgName && (
        <div className="detail-box">
          <div className="segmented u-wrap-wrap u-mb-8">
            {([['members', 'Members'], ['teams', 'Teams'], ['roles', 'Custom roles'], ['audit', 'Audit log'], ['sso', 'SSO & SCIM']] as const).map(([key, label]) => (
              <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>
            ))}
          </div>

          {tab === 'members' && (
            <div>
              <div className="row wrap u-gap-6 u-mb-8">
                <select className="select sm" value={memberRole} onChange={(e) => setMemberRole(e.target.value)}><option value="">Any role</option><option value="member">Member</option><option value="admin">Admin</option></select>
                <input className="input sm u-w-250" value={memberSearch} onChange={(e) => setMemberSearch(e.target.value)} placeholder="Filter by username" />
                <button className="btn sm" onClick={() => void loadMembers()}><Search size={13} /> Load members</button>
                <span className="grow" />
                <button className="mini-btn accent" onClick={() => void inviteMember()}><Plus size={12} /> Invite member</button>
              </div>
              {members.length === 0 && <div className="field-hint">No members loaded.</div>}
              {members.map((m) => (
                <div key={m.id} className="list-row">
                  <Users size={14} color="var(--accent)" />
                  <div className="lrm"><div className="lrt">{m.login} {m.type && <span className="badge">{m.type}</span>}</div></div>
                  {m.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(m.htmlUrl)}><ExternalLink size={12} /></button>}
                  <button className="mini-btn" onClick={() => void setRole(m.login, m.login === 'admin' ? 'admin' : 'admin')} title="Set organization admin"><ShieldCheck size={12} /> Make admin</button>
                  <button className="mini-btn" onClick={() => void setRole(m.login, 'member')}>Make member</button>
                  <button title="Delete" className="mini-btn danger" onClick={() => void removeMember(m.login)}><Trash2 size={12} /></button>
                </div>
              ))}
              <div className="u-mt-10">
                <div className="row u-mb-4"><b className="u-fs-12">Outside collaborators ({outside.length})</b><span className="grow" /><button title="Refresh" className="mini-btn" onClick={() => void loadOutside()}><RefreshCw size={12} /></button></div>
                {outside.length === 0 && <div className="field-hint">No outside collaborators reported.</div>}
                {outside.map((m) => (
                  <div key={m.id} className="list-row">
                    <Users size={14} /><div className="lrm"><div className="lrt">{m.login} <span className="badge">outside collaborator</span></div></div>
                    {m.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(m.htmlUrl)}><ExternalLink size={12} /></button>}
                    <button title="Delete" className="mini-btn danger" onClick={() => void removeMember(m.login)}><Trash2 size={12} /></button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'teams' && (
            <div>
              <div className="row wrap u-gap-6 u-mb-8">
                <b className="u-fs-12">Teams ({teams.length})</b><span className="grow" />
                <button className="mini-btn accent" onClick={() => void createTeam()}><Plus size={12} /> New team</button>
                <button className="icon-btn sm" title="Refresh teams" onClick={() => void loadTeams()}><RefreshCw size={13} /></button>
              </div>
              {teams.length === 0 && <div className="field-hint">No teams loaded for this organization.</div>}
              {teams.map((t) => (
                <div key={t.id} className="list-row">
                  <Users size={14} color="var(--accent)" />
                  <div className="lrm"><div className="lrt">{t.name} <span className="badge">{t.slug}</span> {t.privacy && <span className="badge">{t.privacy}</span>} {t.permission && <span className="badge blue">{t.permission}</span>}</div>{t.description && <div className="lrs">{t.description}</div>}</div>
                  {t.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(t.htmlUrl)}><ExternalLink size={12} /></button>}
                  <button className="mini-btn accent" onClick={() => void openTeam(t)}><Search size={12} /> Manage</button>
                  <button title="Edit" className="mini-btn" onClick={() => void editTeam(t)}><Pencil size={12} /></button>
                  <button title="Delete" className="mini-btn danger" onClick={() => void deleteTeam(t)}><Trash2 size={12} /></button>
                </div>
              ))}
              {selectedTeam && (
                <div className="pr-inline-card u-mt-8">
                  <div className="row wrap u-gap-6 u-mb-6">
                    <Users size={15} color="var(--accent)" /><b>{selectedTeam.name}</b><span className="badge">{selectedTeam.slug}</span>
                    <span className="grow" />
                    <button className="mini-btn accent" onClick={() => void addTeamMember(selectedTeam)}><Plus size={12} /> Add member</button>
                    <button className="mini-btn accent" onClick={() => void addTeamRepo(selectedTeam)}><Plus size={12} /> Add repository</button>
                    <button title="Close details" className="icon-btn sm" onClick={() => setSelectedTeam(null)}><X size={13} /></button>
                  </div>
                  <div className="row wrap u-gap-6 u-mb-4">
                    <b className="u-fs-12">Members ({teamMembers.length})</b>
                    <select className="select sm" value={teamRole} onChange={(e) => { setTeamRole(e.target.value); void openTeam(selectedTeam); }}><option value="">Any role</option><option value="member">Members</option><option value="maintainer">Maintainers</option></select>
                  </div>
                  {teamMembers.length === 0 && <div className="field-hint u-mb-6">No team members loaded.</div>}
                  {teamMembers.map((m) => (
                    <div key={m.id} className="list-row"><Users size={13} /><div className="lrm"><div className="lrt">{m.login}</div></div><button className="mini-btn" onClick={() => void removeTeamMember(selectedTeam, m.login)}>Remove</button></div>
                  ))}
                  <div className="row u-mt-8 u-mb-4"><b className="u-fs-12">Repositories ({teamRepos.length})</b></div>
                  {teamRepos.length === 0 && <div className="field-hint">No repositories assigned to this team.</div>}
                  {teamRepos.map((r) => (
                    <div key={r.id} className="list-row"><Layers size={13} /><div className="lrm"><div className="lrt">{r.fullName} <span className="badge">{Object.entries(r.permissions ?? {}).filter(([, v]) => v).map(([k]) => k).join(', ') || 'pull'}</span></div>{r.description && <div className="lrs">{r.description}</div>}</div><button title="Delete" className="mini-btn danger" onClick={() => void removeTeamRepo(selectedTeam, r)}><Trash2 size={12} /></button></div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'roles' && (
            <div>
              <div className="row wrap u-gap-6 u-mb-8">
                <b className="u-fs-12">Custom repository roles ({roles.length})</b><span className="grow" />
                <button className="mini-btn accent" onClick={() => void saveRole()}><Plus size={12} /> New role</button>
                <button className="icon-btn sm" title="Refresh roles" onClick={() => void loadRoles()}><RefreshCw size={13} /></button>
              </div>
              {roles.length === 0 && <div className="field-hint">No custom repository roles returned. Roles require GitHub Enterprise Cloud / organization permissions.</div>}
              {roles.map((r) => (
                <div key={r.id} className="list-row">
                  <ShieldCheck size={14} color="var(--accent)" />
                  <div className="lrm">
                    <div className="lrt">{r.name} {r.baseRole && <span className="badge blue">base: {r.baseRole}</span>}</div>
                    {r.description && <div className="lrs">{r.description}</div>}
                    <div className="row wrap u-gap-4 u-mt-4">{(r.permissions ?? []).map((p) => <span key={p} className="badge">{p}</span>)}</div>
                  </div>
                  <button title="Edit" className="mini-btn" onClick={() => void saveRole(r)}><Pencil size={12} /></button>
                  <button title="Delete" className="mini-btn danger" onClick={() => void deleteRole(r)}><Trash2 size={12} /></button>
                </div>
              ))}
            </div>
          )}

          {tab === 'audit' && (
            <div>
              <div className="field-grid u-mb-8">
                <Field label="Phrase"><input className="input sm" value={auditFilters.phrase} onChange={(e) => setAuditFilters((p) => ({ ...p, phrase: e.target.value }))} placeholder="Search phrase" /></Field>
                <Field label="Action"><input className="input sm" value={auditFilters.action} onChange={(e) => setAuditFilters((p) => ({ ...p, action: e.target.value }))} placeholder="repo.create" /></Field>
                <Field label="Actor"><input className="input sm" value={auditFilters.actor} onChange={(e) => setAuditFilters((p) => ({ ...p, actor: e.target.value }))} placeholder="username" /></Field>
                <Field label="Created (GitHub audit qualifier)"><input className="input sm" value={auditFilters.created} onChange={(e) => setAuditFilters((p) => ({ ...p, created: e.target.value }))} placeholder="created:>2026-01-01" /></Field>
                <Field label="Enterprise slug (for enterprise audit log)"><input className="input sm" value={enterprise} onChange={(e) => setEnterprise(e.target.value)} placeholder="acme-enterprise" /></Field>
                <div className="row u-gap-6 u-mt-18"><button className="btn sm" onClick={() => void loadAudit(false)}><Search size={13} /> Organization audit log</button><button className="btn sm" disabled={!enterprise.trim()} onClick={() => void loadAudit(true)}><Search size={13} /> Enterprise audit log</button></div>
              </div>
              {audit.length === 0 && <div className="field-hint">Load the organization audit log or an enterprise audit log with filters.</div>}
              {audit.map((a, i) => (
                <div key={`${a.timestamp}:${i}`} className="list-row">
                  <ShieldCheck size={14} color="var(--accent)" />
                  <div className="lrm">
                    <div className="lrt"><b>{a.action || 'event'}</b> {a.actor && <span className="badge">actor: {a.actor}</span>} {a.actorIp && <span className="badge">{a.actorIp}</span>} {a.org && <span className="badge blue">{a.org}</span>} {a.repo && <span className="badge">{a.repo}</span>}</div>
                    <div className="lrs">{a.timestamp ? `${formatDate(a.timestamp, 'YYYY-MM-DD HH:mm')} · ${relativeTime(a.timestamp)}` : ''}{a.business ? ` · ${a.business}` : ''}{a.user && a.user !== a.actor ? ` · user ${a.user}` : ''}</div>
                    <details className="u-mt-4"><summary className="field-hint u-cursor-pointer">Raw audit entry</summary><pre className="remote-file-content u-mt-4 u-mb-0 u-fs-11">{JSON.stringify(a.raw, null, 2)}</pre></details>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'sso' && (
            <div className="stack">
              <div>
                <div className="row u-mb-6"><b className="u-fs-12"><Lock size={12} /> SAML SSO credential authorizations ({creds.length})</b><span className="grow" /><button title="Refresh" className="mini-btn" onClick={() => void loadCreds()}><RefreshCw size={12} /></button></div>
                {creds.length === 0 && <div className="field-hint">No SAML SSO credential authorizations returned.</div>}
                {creds.map((c) => (
                  <div key={c.id} className="list-row">
                    <Lock size={14} color="var(--accent)" />
                    <div className="lrm">
                      <div className="lrt">{c.userLogin || c.user || 'user'} <span className="badge">{c.credentialType || 'credential'}</span>{c.tokenLastEight && <span className="badge mono">…{c.tokenLastEight}</span>}</div>
                      <div className="lrs">{c.credentialAuthorizedAt ? `Authorized ${relativeTime(c.credentialAuthorizedAt)}` : ''}{(c.scopes ?? []).length ? ` · scopes: ${(c.scopes ?? []).join(', ')}` : ''}</div>
                    </div>
                    <button className="mini-btn danger" onClick={() => void removeCred(c)}><Trash2 size={12} /> Remove</button>
                  </div>
                ))}
              </div>
              <div style={{ borderTop: '1px solid var(--border-soft)', paddingTop: 10 }}>
                <div className="row wrap u-gap-6 u-mb-8">
                  <b className="u-fs-12"><Cloud size={12} /> SCIM provisioning</b>
                  <input className="input sm u-w-250" value={enterprise} onChange={(e) => setEnterprise(e.target.value)} placeholder="Enterprise slug" />
                  <button className="btn sm" disabled={!enterprise.trim()} onClick={() => void loadScim()}><RefreshCw size={13} /> Load SCIM users & groups</button>
                  <span className="grow" />
                  <button className="mini-btn accent" disabled={!enterprise.trim()} onClick={() => void createScimUser()}><Plus size={12} /> New SCIM user</button>
                  <button className="mini-btn accent" disabled={!enterprise.trim()} onClick={() => void createScimGroup()}><Plus size={12} /> New SCIM group</button>
                </div>
                <div className="field-hint u-mb-6">SCIM uses the GitHub Enterprise SCIM API with <code>application/scim+json</code>. Provide the enterprise slug (not the organization login).</div>
                <div className="u-mb-8">
                  <b className="u-fs-12">SCIM users ({scimUsers.length})</b>
                  {scimUsers.map((u) => (
                    <div key={u.id} className="list-row">
                      <Users size={13} /><div className="lrm"><div className="lrt">{u.userName} {u.displayName && <span className="dim">— {u.displayName}</span>} <span className={`badge ${u.active === false ? 'red' : 'green'}`}>{u.active === false ? 'inactive' : 'active'}</span></div><div className="lrs">id: {u.id}{u.externalId ? ` · external: ${u.externalId}` : ''}</div></div>
                      <button title="Edit" className="mini-btn" onClick={() => void editScimUser(u)}><Pencil size={12} /></button>
                      <button title="Delete" className="mini-btn danger" onClick={() => void deleteScimUser(u)}><Trash2 size={12} /></button>
                    </div>
                  ))}
                </div>
                <div>
                  <b className="u-fs-12">SCIM groups ({scimGroups.length})</b>
                  {scimGroups.map((g) => (
                    <div key={g.id} className="list-row">
                      <Users size={13} /><div className="lrm"><div className="lrt">{g.displayName}</div><div className="lrs">id: {g.id} · {(g.members ?? []).length} members</div></div>
                      <button title="Delete" className="mini-btn danger" onClick={() => void deleteScimGroup(g)}><Trash2 size={12} /></button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ======================= Gists =======================

function GistsSection({ id }: { id: string }) {
  const s = useApp();
  const [username, setUsername] = useState('');
  const [gists, setGists] = useState<RemoteGist[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<RemoteGist | null>(null);
  const [comments, setComments] = useState<RemoteGistComment[]>([]);
  const [commentBody, setCommentBody] = useState('');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('listGists', { id, username: username.trim() || undefined, perPage: 50 });
      setGists(res.items);
    } catch (err) { setError(errMsg(err)); setGists([]); } finally { setLoading(false); }
  }, [id, username]);
  useEffect(() => { void load(); }, [load]);

  const openGist = async (g: RemoteGist): Promise<void> => {
    try {
      setSelected(await window.atlas.providers.invoke('getGist', { id, gistId: g.id }));
      setComments((await window.atlas.providers.invoke('listGistComments', { id, gistId: g.id })).items);
      setCommentBody('');
    } catch (err) { s.toast('error', 'Could not load gist', errMsg(err)); }
  };
  const createGist = async (): Promise<void> => {
    const v = await s.openForm({
      title: 'Create GitHub Gist', submitLabel: 'Create gist', size: 'lg',
      description: 'Enter a JSON object mapping file names to contents, for example {"hello.txt": {"content": "Hello"}}.',
      fields: [
        { name: 'description', label: 'Description' },
        { name: 'public', label: 'Public gist', type: 'checkbox', value: true },
        { name: 'files', label: 'Files JSON', type: 'textarea', rows: 8, required: true, value: '{\n  "hello.txt": { "content": "Hello from AtlasGit" }\n}' },
      ],
      validate: (values) => {
        try {
          const obj = JSON.parse(String(values.files));
          if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return 'Files must be a JSON object.';
          for (const [name, file] of Object.entries(obj)) {
            if (!name.trim() || typeof (file as { content?: unknown }).content !== 'string') return `File "${name}" must include a string content.`;
          }
        } catch { return 'Files must be valid JSON.'; }
        return null;
      },
      onSubmit: async (values) => {
        const res = await window.atlas.providers.invoke('createGist', { id, description: String(values.description).trim() || undefined, public: Boolean(values.public), files: JSON.parse(String(values.files)) });
        s.toast('success', 'Gist created', res.id);
      },
    }).catch((err) => { if (err) s.toast('error', 'Create gist failed', errMsg(err)); return null; });
    if (v) await load();
  };
  const editGist = async (g: RemoteGist): Promise<void> => {
    const files: Record<string, { content: string }> = {};
    for (const f of g.files) files[f.filename] = { content: f.content ?? '' };
    const v = await s.openForm({
      title: `Edit gist ${g.id}`, submitLabel: 'Save gist', size: 'lg',
      fields: [
        { name: 'description', label: 'Description', value: g.description ?? '' },
        { name: 'files', label: 'Files JSON', type: 'textarea', rows: 8, required: true, value: JSON.stringify(files, null, 2) },
      ],
      validate: (values) => { try { const o = JSON.parse(String(values.files)); return o && typeof o === 'object' && !Array.isArray(o) ? null : 'Files must be a JSON object.'; } catch { return 'Files must be valid JSON.'; } },
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('updateGist', { id, gistId: g.id, description: String(values.description), files: JSON.parse(String(values.files)) });
      },
    }).catch((err) => { if (err) s.toast('error', 'Update gist failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Gist updated'); await load(); await openGist({ ...g, description: String(v.description) }); }
  };
  const deleteGist = async (g: RemoteGist): Promise<void> => {
    await s.confirmDialog({
      title: `Delete gist ${g.id}?`, danger: true, confirmLabel: 'Delete gist', message: 'Permanently deletes the gist and all comments.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteGist', { id, gistId: g.id });
        s.toast('success', 'Gist deleted', g.id); setSelected(null); await load();
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };
  const toggleStar = async (g: RemoteGist, starred: boolean): Promise<void> => {
    try { await window.atlas.providers.invoke('starGist', { id, gistId: g.id, starred }); s.toast('success', starred ? 'Gist starred' : 'Gist unstarred'); await load(); }
    catch (err) { s.toast('error', 'Star update failed', errMsg(err)); }
  };
  const addComment = async (g: RemoteGist): Promise<void> => {
    if (!commentBody.trim()) return;
    try {
      await window.atlas.providers.invoke('createGistComment', { id, gistId: g.id, body: commentBody });
      setCommentBody('');
      setComments((await window.atlas.providers.invoke('listGistComments', { id, gistId: g.id })).items);
    } catch (err) { s.toast('error', 'Comment failed', errMsg(err)); }
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <FileCode2 size={15} color="var(--accent)" /><h3 className="u-m-0">Gists & snippets</h3>
          <span className="grow" />
          <input className="input sm u-w-250" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username (empty = your gists)" onKeyDown={(e) => { if (e.key === 'Enter') void load(); }} />
          <button className="btn sm" onClick={() => void load()}><Search size={13} /> Load</button>
          <button className="mini-btn accent" onClick={() => void createGist()}><Plus size={12} /> New gist</button>
          <button className="icon-btn sm" title="Refresh gists" disabled={loading} onClick={() => void load()}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="field-hint">Create and edit multi-file gists, comment on them, star them for sharing snippets without publishing a repository.</div>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {loading && gists.length === 0 && <div className="detail-box"><Loading label="Loading gists…" /></div>}
      {!loading && gists.length === 0 && !error && <div className="detail-box"><EmptyState icon={<FileCode2 size={22} />} title="No gists found" actions={<button className="btn sm" onClick={() => void createGist()}><Plus size={13} /> Create gist</button>}>Create a gist to share code snippets.</EmptyState></div>}
      {selected && (
        <div className="detail-box">
          <div className="row wrap u-gap-6 u-mb-8">
            <FileCode2 size={16} color="var(--accent)" />
            <div className="grow"><div className="row wrap u-gap-6"><b>{selected.description || selected.id}</b><span className="badge">{selected.public ? 'public' : 'secret'}</span>{selected.owner && <span className="badge blue">{selected.owner}</span>}</div><div className="field-hint u-mt-4">{selected.files.length} files · {selected.comments ?? 0} comments{selected.updatedAt ? ` · updated ${relativeTime(selected.updatedAt)}` : ''}</div></div>
            {selected.htmlUrl && <button className="mini-btn" onClick={() => openExternal(selected.htmlUrl)}><ExternalLink size={12} /> GitHub</button>}
            <button className="mini-btn" onClick={() => void editGist(selected)}><Pencil size={12} /> Edit</button>
            <button className="mini-btn" onClick={() => void toggleStar(selected, !selected.starred)}><Tag size={12} /> {selected.starred ? 'Unstar' : 'Star'}</button>
            <button className="mini-btn danger" onClick={() => void deleteGist(selected)}><Trash2 size={12} /> Delete</button>
            <button title="Close details" className="icon-btn sm" onClick={() => setSelected(null)}><X size={13} /></button>
          </div>
          {selected.files.map((f) => (
            <div key={f.filename} className="u-mb-8">
              <div className="row wrap u-gap-6 u-mb-4"><FileCode2 size={13} /><b className="mono">{f.filename}</b>{f.language && <span className="badge">{f.language}</span>}<span className="badge">{f.size ?? 0} B</span></div>
              <pre className="remote-file-content mono u-m-0">{f.content ?? '(content truncated or unavailable)'}</pre>
            </div>
          ))}
          <div style={{ borderTop: '1px solid var(--border-soft)', paddingTop: 10 }}>
            <b className="u-fs-12">Comments ({comments.length})</b>
            {comments.map((c) => (
              <div key={c.id} className="list-row"><div className="lrm"><div className="lrt">{c.author || 'unknown'} <span className="dim u-fs-11">{relativeTime(c.createdAt)}</span></div><div className="lrs u-ws-pre-wrap">{c.body}</div></div></div>
            ))}
            <div className="row wrap u-gap-6 u-mt-6">
              <textarea className="textarea u-flex-1" rows={2} value={commentBody} onChange={(e) => setCommentBody(e.target.value)} placeholder="Write a comment…" />
              <button className="btn primary sm" disabled={!commentBody.trim()} onClick={() => void addComment(selected)}>Comment</button>
            </div>
          </div>
        </div>
      )}
      {gists.map((g) => (
        <div key={g.id} className="detail-box">
          <div className="row wrap u-gap-6">
            <FileCode2 size={15} color="var(--accent)" />
            <div className="grow">
              <div className="row wrap u-gap-6"><b>{g.description || g.id}</b><span className="badge">{g.public ? 'public' : 'secret'}</span>{g.owner && <span className="badge blue">{g.owner}</span>}{g.starred && <span className="badge green">starred</span>}</div>
              <div className="row wrap u-gap-6 u-mt-4 field-hint u-fs-11-5">{g.files.map((f) => f.filename).join(', ')} · {g.comments ?? 0} comments{g.updatedAt ? ` · ${relativeTime(g.updatedAt)}` : ''}</div>
            </div>
            {g.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(g.htmlUrl)}><ExternalLink size={12} /></button>}
            <button className="mini-btn accent" onClick={() => void openGist(g)}><Search size={12} /> View</button>
            <button className="mini-btn" onClick={() => void toggleStar(g, !g.starred)}><Tag size={12} /> {g.starred ? 'Unstar' : 'Star'}</button>
          </div>
        </div>
      ))}
    </div>
  );
}

// ======================= Sponsors =======================

function SponsorsSection({ id }: { id: string }) {
  const [username, setUsername] = useState('');
  const [summary, setSummary] = useState<RemoteSponsorSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try { setSummary(await window.atlas.providers.invoke('listSponsors', { id, username: username.trim() || undefined })); }
    catch (err) { setError(errMsg(err)); setSummary(null); } finally { setLoading(false); }
  }, [id, username]);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <Layers size={15} color="var(--accent)" /><h3 className="u-m-0">GitHub Sponsors</h3>
          <span className="grow" />
          <input className="input sm u-w-250" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username (empty = viewer)" onKeyDown={(e) => { if (e.key === 'Enter') void load(); }} />
          <button className="btn sm" onClick={() => void load()}><Search size={13} /> Load sponsorships</button>
          <button className="icon-btn sm" title="Refresh sponsors" disabled={loading} onClick={() => void load()}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        {error && <div className="notice warn"><AlertMessage text={error} /></div>}
        {loading && !summary && <Loading label="Loading GitHub Sponsors…" />}
        {summary && (
          <div className="row wrap u-gap-6">
            <span className="badge blue">{summary.totalCount} sponsors</span>
            <span className="badge green">estimated monthly: {fmtCents(summary.monthlyTotalCents)}</span>
          </div>
        )}
      </div>
      {summary && (
        <>
          <div className="detail-box">
            <h3><Users size={13} /> Sponsoring this account ({summary.sponsorships.length})</h3>
            {summary.sponsorships.length === 0 && <div className="field-hint">No sponsorships found for this account.</div>}
            {summary.sponsorships.map((sp, i) => (
              <div key={`${sp.id || i}`} className="list-row">
                <Users size={14} color="var(--accent)" />
                <div className="lrm">
                  <div className="lrt">{sp.sponsorLogin || sp.sponsorName || 'Sponsor'} {sp.sponsorType && <span className="badge">{sp.sponsorType}</span>} {sp.tierName && <span className="badge purple">{sp.tierName}</span>} {sp.isOneTimePayment ? <span className="badge">one-time</span> : <span className="badge green">{fmtCents(sp.monthlyPriceInCents)}/mo</span>}</div>
                  <div className="lrs">{sp.sponsorName || sp.sponsorLogin}{sp.createdAt ? ` · since ${formatDate(sp.createdAt, 'YYYY-MM-DD')}` : ''}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="detail-box">
            <h3><BookOpen size={13} /> Sponsorships as a sponsor ({summary.asSponsor.length})</h3>
            {summary.asSponsor.length === 0 && <div className="field-hint">This account is not sponsoring anyone through the API result.</div>}
            {summary.asSponsor.map((sp, i) => (
              <div key={`${sp.id || i}`} className="list-row">
                <Users size={14} /><div className="lrm"><div className="lrt">{sp.sponsorLogin || sp.sponsorName || 'Sponsored account'} {sp.tierName && <span className="badge purple">{sp.tierName}</span>} {sp.isOneTimePayment ? <span className="badge">one-time</span> : <span className="badge green">{fmtCents(sp.monthlyPriceInCents)}/mo</span>}</div><div className="lrs">{sp.createdAt ? `since ${formatDate(sp.createdAt, 'YYYY-MM-DD')}` : ''}</div></div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
function AlertMessage({ text }: { text: string }) { return <span>{text}</span>; }

// ======================= Copilot =======================

function CopilotSection({ id }: { id: string }) {
  const s = useApp();
  const [org, setOrg] = useState('');
  const [billing, setBilling] = useState<RemoteCopilotBilling | null>(null);
  const [seats, setSeats] = useState<RemoteCopilotSeat[]>([]);
  const [totalSeats, setTotalSeats] = useState<number | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);

  const load = useCallback(async (pageArg = 1, append = false): Promise<void> => {
    if (!org.trim()) return;
    setLoading(true); setError('');
    try {
      const [bill, seatRes] = await Promise.all([
        window.atlas.providers.invoke('getCopilotBilling', { id, org: org.trim() }),
        window.atlas.providers.invoke('listCopilotSeats', { id, org: org.trim(), page: pageArg, perPage: 50 }),
      ]);
      setBilling(bill);
      setSeats((prev) => append ? [...prev, ...seatRes.items.filter((x) => !prev.some((p) => p.assigneeLogin === x.assigneeLogin))] : seatRes.items);
      setTotalSeats(seatRes.total); setPage(seatRes.page || pageArg); setHasMore(Boolean(seatRes.hasMore));
    } catch (err) { setError(errMsg(err)); setBilling(null); setSeats([]); } finally { setLoading(false); }
  }, [id, org]);

  const addSeats = async (): Promise<void> => {
    const v = await s.openForm({
      title: `Assign Copilot seats in ${org}`, submitLabel: 'Assign seats', size: 'sm',
      fields: [{ name: 'usernames', label: 'Usernames (comma separated)', required: true, placeholder: 'alice, bob' }],
      onSubmit: async (values) => {
        const res = await window.atlas.providers.invoke('addCopilotSeats', { id, org: org.trim(), usernames: splitList(String(values.usernames)) });
        s.toast('success', 'Copilot seats assigned', `${res.seatsCreated} seat${res.seatsCreated === 1 ? '' : 's'} created`);
      },
    }).catch((err) => { if (err) s.toast('error', 'Assign seats failed', errMsg(err)); return null; });
    if (v) await load(1, false);
  };
  const removeSeats = async (usernames: string[]): Promise<void> => {
    if (!usernames.length) return;
    await s.confirmDialog({
      title: `Remove Copilot seat${usernames.length > 1 ? 's' : ''} for ${usernames.join(', ')}?`, danger: true, confirmLabel: 'Remove seats', message: 'Cancels Copilot seats for the selected users.',
      onConfirm: async () => {
        const res = await window.atlas.providers.invoke('removeCopilotSeats', { id, org: org.trim(), usernames });
        s.toast('success', 'Copilot seats removed', `${res.seatsCancelled} cancelled`); await load(1, false);
      },
    }).catch((err) => { if (err) s.toast('error', 'Remove seats failed', errMsg(err)); });
  };

  const breakdown = billing?.seatBreakdown;
  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <Layers size={15} color="var(--accent)" /><h3 className="u-m-0">GitHub Copilot billing & seats</h3>
          <span className="grow" />
          <input className="input sm u-w-250" value={org} onChange={(e) => setOrg(e.target.value)} placeholder="Organization login" onKeyDown={(e) => { if (e.key === 'Enter') void load(1, false); }} />
          <button className="btn sm" disabled={!org.trim() || loading} onClick={() => void load(1, false)}><Search size={13} /> Load Copilot</button>
          <button className="mini-btn accent" disabled={!org.trim()} onClick={() => void addSeats()}><Plus size={12} /> Assign seats</button>
        </div>
        {error && <div className="notice warn"><AlertMessage text={error} /></div>}
        {loading && !billing && <Loading label="Loading Copilot billing…" />}
        {billing && (
          <div className="row wrap u-gap-6">
            {billing.planType && <span className="badge blue">plan: {billing.planType}</span>}
            {billing.seatManagementSetting && <span className="badge">seat management: {billing.seatManagementSetting}</span>}
            {billing.publicCodeSuggestions && <span className="badge">public suggestions: {billing.publicCodeSuggestions}</span>}
            {billing.ideChat && <span className="badge">IDE chat: {billing.ideChat}</span>}
            {billing.dotcomChat && <span className="badge">dotcom chat: {billing.dotcomChat}</span>}
            {billing.dotcomCodeCompletions && <span className="badge">code completions: {billing.dotcomCodeCompletions}</span>}
          </div>
        )}
      </div>
      {billing && breakdown && (
        <div className="remote-stat-grid">
          <div className="stat-card"><div className="sc-value">{breakdown.total ?? 0}</div><div className="sc-label">Total seats</div></div>
          <div className="stat-card"><div className="sc-value">{breakdown.activeThisMonth ?? 0}</div><div className="sc-label">Active this month</div></div>
          <div className="stat-card"><div className="sc-value">{breakdown.inactiveThisMonth ?? 0}</div><div className="sc-label">Inactive this month</div></div>
          <div className="stat-card"><div className="sc-value">{breakdown.addedThisMonth ?? 0}</div><div className="sc-label">Added this month</div></div>
          <div className="stat-card"><div className="sc-value">{breakdown.pendingCancellation ?? 0}</div><div className="sc-label">Pending cancellation</div></div>
          <div className="stat-card"><div className="sc-value">{breakdown.pendingInvitation ?? 0}</div><div className="sc-label">Pending invitation</div></div>
        </div>
      )}
      {billing && (
        <div className="detail-box">
          <div className="row wrap u-gap-6 u-mb-6"><b className="u-fs-12">Seats ({totalSeats ?? seats.length})</b><span className="grow" /><button className="icon-btn sm" title="Refresh seats" onClick={() => void load(1, false)}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button></div>
          {seats.length === 0 && <div className="field-hint">No Copilot seats assigned.</div>}
          {seats.map((seat, i) => (
            <div key={`${seat.assigneeLogin || i}`} className="list-row">
              <Users size={14} color="var(--accent)" />
              <div className="lrm">
                <div className="lrt">{seat.assigneeLogin || 'unknown'} {seat.planType && <span className="badge blue">{seat.planType}</span>} {seat.pendingCancellationDate && <span className="badge amber">cancels {seat.pendingCancellationDate}</span>}</div>
                <div className="lrs">{seat.lastActivityAt ? `Last active ${relativeTime(seat.lastActivityAt)}${seat.lastActivityEditor ? ` in ${seat.lastActivityEditor}` : ''}` : 'No recorded activity'}{seat.createdAt ? ` · assigned ${relativeTime(seat.createdAt)}` : ''}</div>
              </div>
              {seat.assigneeLogin && <button className="mini-btn danger" onClick={() => void removeSeats([seat.assigneeLogin!])}><Trash2 size={12} /> Remove</button>}
            </div>
          ))}
          {hasMore && <div className="row u-mt-6"><button className="btn sm" disabled={loading} onClick={() => void load(page + 1, true)}>Load more seats</button></div>}
        </div>
      )}
    </div>
  );
}

// ======================= Marketplace & Apps =======================

function MarketplaceAppsSection({ id }: { id: string }) {
  const s = useApp();
  const [plans, setPlans] = useState<RemoteMarketplacePlan[]>([]);
  const [selectedPlan, setSelectedPlan] = useState<RemoteMarketplacePlan | null>(null);
  const [accounts, setAccounts] = useState<RemoteMarketplaceAccount[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [error, setError] = useState('');
  const [org, setOrg] = useState('');
  const [orgInstalls, setOrgInstalls] = useState<RemoteGithubAppInstallation[]>([]);
  const [userInstalls, setUserInstalls] = useState<RemoteGithubAppInstallation[]>([]);
  const [selectedInstall, setSelectedInstall] = useState<RemoteGithubAppInstallation | null>(null);
  const [installRepos, setInstallRepos] = useState<RemoteRepositoryInfo[]>([]);

  const loadPlans = useCallback(async (): Promise<void> => {
    setLoadingPlans(true); setError('');
    try { setPlans((await window.atlas.providers.invoke('listMarketplacePlans', { id, perPage: 50 })).items); }
    catch (err) { setError(errMsg(err)); setPlans([]); } finally { setLoadingPlans(false); }
  }, [id]);
  const loadUserInstalls = useCallback(async (): Promise<void> => {
    try { setUserInstalls(await window.atlas.providers.invoke('listUserGithubAppInstallations', { id })); } catch { setUserInstalls([]); }
  }, [id]);
  const loadOrgInstalls = useCallback(async (): Promise<void> => {
    if (!org.trim()) return;
    try { setOrgInstalls(await window.atlas.providers.invoke('listOrgGithubAppInstallations', { id, org: org.trim() })); }
    catch (err) { s.toast('error', 'Could not load organization installations', errMsg(err)); setOrgInstalls([]); }
  }, [id, org, s]);
  useEffect(() => { void loadPlans(); void loadUserInstalls(); }, [loadPlans, loadUserInstalls]);

  const openPlan = async (plan: RemoteMarketplacePlan): Promise<void> => {
    setSelectedPlan(plan); setAccounts([]);
    try { setAccounts((await window.atlas.providers.invoke('listMarketplacePlanAccounts', { id, planId: plan.id, perPage: 50 })).items); }
    catch (err) { s.toast('error', 'Could not load plan accounts', errMsg(err)); }
  };
  const openInstall = async (inst: RemoteGithubAppInstallation): Promise<void> => {
    setSelectedInstall(inst); setInstallRepos([]);
    try { setInstallRepos((await window.atlas.providers.invoke('listInstallationRepos', { id, installationId: inst.id, perPage: 100 })).items); }
    catch (err) { s.toast('error', 'Could not load installation repositories', errMsg(err)); }
  };
  const updateInstallRepo = async (inst: RemoteGithubAppInstallation, add: boolean): Promise<void> => {
    const v = await s.openForm({
      title: add ? `Add repository to ${inst.appSlug || `installation ${inst.id}`}` : `Remove repository from ${inst.appSlug || `installation ${inst.id}`}`,
      submitLabel: add ? 'Add repository' : 'Remove repository', size: 'sm', danger: !add,
      fields: [{ name: 'repositoryId', label: 'Repository id', required: true, placeholder: '123456' }],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('updateInstallationRepo', { id, installationId: inst.id, repositoryId: String(values.repositoryId).trim(), add });
      },
    }).catch((err) => { if (err) s.toast('error', 'Installation update failed', errMsg(err)); return null; });
    if (v) { s.toast('success', add ? 'Repository added to installation' : 'Repository removed from installation'); await openInstall(inst); }
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <Tag size={15} color="var(--accent)" /><h3 className="u-m-0">Marketplace plans ({plans.length})</h3>
          <span className="grow" />
          <button className="icon-btn sm" title="Refresh marketplace plans" disabled={loadingPlans} onClick={() => void loadPlans()}><RefreshCw size={13} className={loadingPlans ? 'spin' : ''} /></button>
        </div>
        {error && <div className="notice warn"><AlertMessage text={error} /></div>}
        {loadingPlans && plans.length === 0 && <Loading label="Loading Marketplace plans…" />}
        {!loadingPlans && plans.length === 0 && !error && <div className="field-hint">No Marketplace listing plans returned for this token.</div>}
        {plans.map((p) => (
          <div key={p.id} className="list-row">
            <Tag size={14} color="var(--accent)" />
            <div className="lrm">
              <div className="lrt">{p.name || `Plan ${p.id}`} {p.priceModel && <span className="badge blue">{p.priceModel}</span>} {p.state && <span className="badge">{p.state}</span>} {p.monthlyPriceInCents !== undefined && <span className="badge green">{fmtCents(p.monthlyPriceInCents)}{p.unitName ? `/${p.unitName}` : ''}</span>}</div>
              <div className="lrs">{p.shortDescription || p.description || ''}{p.accountsCount !== undefined ? ` · ${p.accountsCount} accounts` : ''}</div>
              {(p.bullets ?? []).length > 0 && <div className="row wrap u-gap-4 u-mt-4">{(p.bullets ?? []).slice(0, 6).map((b) => <span key={b} className="badge">{b}</span>)}</div>}
            </div>
            <button className="mini-btn accent" onClick={() => void openPlan(p)}><Search size={12} /> Accounts</button>
          </div>
        ))}
        {selectedPlan && (
          <div className="pr-inline-card u-mt-8">
            <div className="row u-mb-6"><b className="u-fs-12">Accounts for {selectedPlan.name || selectedPlan.id} ({accounts.length})</b><span className="grow" /><button title="Close details" className="icon-btn sm" onClick={() => setSelectedPlan(null)}><X size={13} /></button></div>
            {accounts.length === 0 && <div className="field-hint">No accounts subscribed to this plan.</div>}
            {accounts.map((a) => (
              <div key={a.id} className="list-row">
                <Users size={13} /><div className="lrm"><div className="lrt">{a.login || a.name || `Account ${a.id}`} {a.type && <span className="badge">{a.type}</span>} {a.onFreeTrial && <span className="badge amber">free trial</span>}</div><div className="lrs">{a.email || a.organizationBillingEmail || ''}{a.nextBillingDate ? ` · next billing ${a.nextBillingDate}` : ''}</div></div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <Layers size={15} color="var(--accent)" /><h3 className="u-m-0">GitHub Apps & installations</h3>
          <span className="grow" />
          <input className="input sm u-w-250" value={org} onChange={(e) => setOrg(e.target.value)} placeholder="Organization login" onKeyDown={(e) => { if (e.key === 'Enter') void loadOrgInstalls(); }} />
          <button className="btn sm" onClick={() => void loadOrgInstalls()}><Search size={13} /> Load org installations</button>
          <button className="icon-btn sm" title="Refresh user installations" onClick={() => void loadUserInstalls()}><RefreshCw size={13} /></button>
        </div>
        <div className="field-hint u-mb-6">Installations are returned for your authenticated user and optionally an organization. Select an installation to view or change its accessible repositories.</div>
        <div className="u-mb-8">
          <b className="u-fs-12">Your installations ({userInstalls.length})</b>
          {userInstalls.map((inst) => (
            <div key={`u:${inst.id}`} className="list-row">
              <Layers size={13} color="var(--accent)" /><div className="lrm"><div className="lrt">{inst.appName || inst.appSlug || `Installation ${inst.id}`} <span className="badge">id {inst.id}</span>{inst.targetType && <span className="badge blue">{inst.targetType}</span>}</div><div className="lrs">{inst.accountLogin ? `account: ${inst.accountLogin}` : ''}{inst.repositorySelection ? ` · repositories: ${inst.repositorySelection}` : ''}</div></div>
              <button className="mini-btn accent" onClick={() => void openInstall(inst)}><Search size={12} /> Repositories</button>
            </div>
          ))}
        </div>
        {orgInstalls.length > 0 && (
          <div className="u-mb-8">
            <b className="u-fs-12">Installations for {org} ({orgInstalls.length})</b>
            {orgInstalls.map((inst) => (
              <div key={`o:${inst.id}`} className="list-row">
                <Layers size={13} color="var(--accent)" /><div className="lrm"><div className="lrt">{inst.appName || inst.appSlug || `Installation ${inst.id}`} <span className="badge">id {inst.id}</span>{inst.targetType && <span className="badge blue">{inst.targetType}</span>}</div><div className="lrs">{inst.accountLogin ? `account: ${inst.accountLogin}` : ''}{inst.repositorySelection ? ` · repositories: ${inst.repositorySelection}` : ''}</div></div>
                <button className="mini-btn accent" onClick={() => void openInstall(inst)}><Search size={12} /> Repositories</button>
              </div>
            ))}
          </div>
        )}
        {selectedInstall && (
          <div className="pr-inline-card">
            <div className="row wrap u-gap-6 u-mb-6">
              <Layers size={14} color="var(--accent)" /><b>Installation {selectedInstall.id} — {selectedInstall.appSlug || selectedInstall.appName || 'App'}</b>
              <span className="grow" />
              <button className="mini-btn accent" onClick={() => void updateInstallRepo(selectedInstall, true)}><Plus size={12} /> Add repository</button>
              <button className="mini-btn danger" onClick={() => void updateInstallRepo(selectedInstall, false)}><Trash2 size={12} /> Remove repository</button>
              <button title="Close details" className="icon-btn sm" onClick={() => setSelectedInstall(null)}><X size={13} /></button>
            </div>
            {installRepos.length === 0 && <div className="field-hint">No repositories returned for this installation.</div>}
            {installRepos.map((r) => (
              <div key={r.id} className="list-row">
                <Layers size={13} /><div className="lrm"><div className="lrt">{r.fullName} {r.private ? <span className="badge amber">private</span> : <span className="badge green">public</span>}</div>{r.description && <div className="lrs">{r.description}</div>}</div>
                {r.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(r.htmlUrl)}><ExternalLink size={12} /></button>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
