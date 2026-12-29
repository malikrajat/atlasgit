import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Globe,
  Key,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Square,
  Tag,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../store';
import type {
  RemoteAppPassword, RemoteBranchRestriction, RemoteDefaultReviewer, RemoteDeployKey, RemoteDeploymentEnvironment, RemoteDownload,
  RemotePipeline, RemotePipelineCache, RemotePipelineDeployment, RemotePipelineSchedule, RemotePipelineSshKey, RemotePipelineStep, RemotePipelineVariable,
  RemotePullRequestSettings, RemoteRepositoryInfo, RemoteUserKey, RemoteWebhook, RemoteWorkspaceGroup, RemoteWorkspaceMember, RemoteWorkspacePermission,
} from '../../shared/types';
import { EmptyState, Field, Spinner } from './ui';
import { relativeTime } from '../utils/format';

function errMsg(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { message?: string; stderr?: string };
    return `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr}` : ''}`;
  }
  return String(err);
}

function splitList(v: string): string[] {
  return v.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
}

function statusClass(status: string | undefined): string {
  const s = (status || '').toLowerCase();
  if (s === 'successful' || s === 'passed' || s === 'success' || s === 'completed') return 'green';
  if (s === 'failed' || s === 'error' || s === 'stopped') return 'red';
  if (s === 'running' || s === 'in_progress' || s === 'pending' || s === 'paused') return 'amber';
  return '';
}

// ======================= Branch restrictions (Protection) =======================

const RESTRICTION_KINDS: [string, string][] = [
  ['require_tasks_to_be_completed', 'Require tasks to be completed'],
  ['require_passing_builds_to_merge', 'Require passing builds to merge'],
  ['require_approvals_to_merge', 'Require approvals to merge'],
  ['require_default_reviewer_approvals_to_merge', 'Require default reviewer approvals'],
  ['require_reviewer_approvals_to_merge', 'Require reviewer approvals'],
  ['require_no_changes_requested', 'Require no changes requested'],
  ['reset_pullrequest_approvals_on_change', 'Reset approvals on change'],
  ['require_all_dependencies_merged', 'Require all dependencies merged'],
  ['delete', 'Restrict branch deletion'],
  ['push', 'Restrict pushing'],
  ['merge', 'Restrict merging'],
  ['force', 'Restrict force pushing'],
];

const DC_RESTRICTION_KINDS: [string, string][] = [
  ['read-only', 'Read-only (no pushes)'],
  ['no-deletes', 'Restrict branch deletion'],
  ['no-rewrites', 'Restrict force pushes / rewrites'],
  ['pull-request-only', 'Changes through pull requests only'],
  ['fast-forward-only', 'Fast-forward merges only'],
];

export function BitbucketProtectionPanel({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const provider = s.providers.find((p) => p.id === id);
  const isDc = provider?.kind === 'bitbucket-datacenter';
  const kindOptions = isDc ? DC_RESTRICTION_KINDS : RESTRICTION_KINDS;
  const [items, setItems] = useState<RemoteBranchRestriction[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pattern, setPattern] = useState(repo.defaultBranch ? repo.defaultBranch : 'main');
  const [kind, setKind] = useState('require_passing_builds_to_merge');
  const [value, setValue] = useState('');
  const [users, setUsers] = useState('');
  const [groups, setGroups] = useState('');
  const [busy, setBusy] = useState('');
  const effectiveKind = kindOptions.some(([v]) => v === kind) ? kind : kindOptions[0][0];

  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('listBranchRestrictions', { id, repoFullName: repo.fullName });
      setItems(res.items);
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  }, [id, repo.fullName]);

  useEffect(() => { void load(); }, [load]);

  const save = async (): Promise<void> => {
    if (!pattern.trim()) { setError('A branch pattern is required.'); return; }
    setBusy('save'); setError('');
    try {
      const numValue = value.trim() && /^\d+$/.test(value.trim()) ? Number(value.trim()) : undefined;
      await window.atlas.providers.invoke('saveBranchRestriction', {
        id, repoFullName: repo.fullName, pattern: pattern.trim(), kind: effectiveKind,
        value: numValue !== undefined ? numValue : (value.trim() || undefined),
        users: splitList(users), groups: splitList(groups),
      });
      s.toast('success', 'Branch restriction saved', `${kind} · ${pattern.trim()}`);
      await load();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const remove = async (r: RemoteBranchRestriction): Promise<void> => {
    setBusy(`del-${r.id}`); setError('');
    try {
      await window.atlas.providers.invoke('deleteBranchRestriction', { id, repoFullName: repo.fullName, restrictionId: r.id });
      await load();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <h3><ShieldCheck size={13} /> Bitbucket branch restrictions ({items.length})</h3>
        <div className="field-hint u-mb-8">Branch restrictions protect patterns of branches. Values apply to approval/build count restrictions.</div>
        {error && <div className="notice warn u-mb-8"><AlertTriangle size={14} /><span>{error}</span></div>}
        <div className="field-grid">
          <Field label="Branch pattern"><input className="input sm" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="main or release/*" /></Field>
          <Field label="Restriction kind">
            <select className="select sm" value={effectiveKind} onChange={(e) => setKind(e.target.value)}>
              {kindOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          <Field label="Value (optional)"><input className="input sm" value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. 2" /></Field>
          <Field label="Users (UUID/nickname, comma separated)"><input className="input sm" value={users} onChange={(e) => setUsers(e.target.value)} placeholder="{uuid} or alice" /></Field>
          <Field label="Groups (slug, comma separated)" className="span2"><input className="input sm" value={groups} onChange={(e) => setGroups(e.target.value)} placeholder="developers" /></Field>
        </div>
        <div className="row u-mt-8">
          <span className="grow" />
          <button className="btn primary sm" disabled={busy !== ''} onClick={() => void save()}>{busy === 'save' ? <Spinner size={12} /> : <Plus size={12} />} Add restriction</button>
        </div>
      </div>
      <div className="detail-box">
        {loading && <div className="row"><Spinner size={13} /> Loading branch restrictions…</div>}
        {!loading && items.length === 0 && <div className="field-hint">No branch restrictions configured on this repository.</div>}
        {items.length > 0 && (
          <table className="data-table">
            <thead><tr><th>Pattern</th><th>Kind</th><th>Value</th><th>Users / groups</th><th /></tr></thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.pattern}</td>
                  <td>{RESTRICTION_KINDS.find(([v]) => v === r.kind)?.[1] ?? DC_RESTRICTION_KINDS.find(([v]) => v === r.kind)?.[1] ?? r.kind}</td>
                  <td>{r.value === null || r.value === undefined ? '—' : String(r.value)}</td>
                  <td className="u-fs-11">
                    {(r.users ?? []).map((u) => u.login || u.uuid).filter(Boolean).join(', ')}
                    {(r.users ?? []).length > 0 && (r.groups ?? []).length > 0 ? ' · ' : ''}
                    {(r.groups ?? []).map((g) => g.slug).filter(Boolean).join(', ') || '—'}
                  </td>
                  <td><button className="icon-btn xs" disabled={busy !== ''} title="Delete restriction" onClick={() => void remove(r)}><Trash2 size={12} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ======================= Repository access / workspace admin =======================

type AccessSection = 'members' | 'groups' | 'permissions' | 'reviewers' | 'keys' | 'webhooks' | 'prsettings' | 'apppasswords' | 'sshkeys' | 'gpgkeys';

export function BitbucketAccessPanel({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const provider = s.providers.find((p) => p.id === id);
  const isDc = provider?.kind === 'bitbucket-datacenter';
  const projectKey = repo.owner || repo.projectKey || '';
  const [section, setSection] = useState<AccessSection>('members');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [members, setMembers] = useState<RemoteWorkspaceMember[]>([]);
  const [groups, setGroups] = useState<RemoteWorkspaceGroup[]>([]);
  const [permissions, setPermissions] = useState<RemoteWorkspacePermission[]>([]);
  const [reviewers, setReviewers] = useState<RemoteDefaultReviewer[]>([]);
  const [keys, setKeys] = useState<RemoteDeployKey[]>([]);
  const [webhooks, setWebhooks] = useState<RemoteWebhook[]>([]);
  const [appPasswords, setAppPasswords] = useState<RemoteAppPassword[]>([]);
  const [sshKeys, setSshKeys] = useState<RemoteUserKey[]>([]);
  const [gpgKeys, setGpgKeys] = useState<RemoteUserKey[]>([]);
  const [appPasswordName, setAppPasswordName] = useState('');
  const [appPasswordScopes, setAppPasswordScopes] = useState('repository:read pullrequest:read');
  const [userKeyLabel, setUserKeyLabel] = useState('');
  const [userKeyText, setUserKeyText] = useState('');
  const [reviewerName, setReviewerName] = useState('');
  const [keyTitle, setKeyTitle] = useState('');
  const [keyText, setKeyText] = useState('');
  const [hookName, setHookName] = useState('AtlasGit webhook');
  const [hookUrl, setHookUrl] = useState('');
  const [hookSecret, setHookSecret] = useState('');
  const [hookEvents, setHookEvents] = useState('push, pull_request');
  const [, setPrSettings] = useState<RemotePullRequestSettings | null>(null);
  const [settingsApprovals, setSettingsApprovals] = useState('0');
  const [settingsAllApprovers, setSettingsAllApprovers] = useState(false);
  const [settingsAllTasks, setSettingsAllTasks] = useState(false);
  const [settingsBuilds, setSettingsBuilds] = useState('0');
  const [settingsStrategies, setSettingsStrategies] = useState<{ id: string; label?: string; enabled?: boolean; default?: boolean }[]>([]);
  const [settingsDefaultStrategy, setSettingsDefaultStrategy] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      if (section === 'members') {
        setMembers((await window.atlas.providers.invoke('listWorkspaceMembers', { id, workspace: projectKey })).items);
      } else if (section === 'groups') {
        setGroups((await window.atlas.providers.invoke('listWorkspaceGroups', { id, workspace: projectKey })).items);
      } else if (section === 'permissions') {
        setPermissions((await window.atlas.providers.invoke('listWorkspacePermissions', { id, workspace: projectKey, repoFullName: repo.fullName })).items);
      } else if (section === 'reviewers') {
        setReviewers((await window.atlas.providers.invoke('listDefaultReviewers', { id, repoFullName: repo.fullName })).items);
      } else if (section === 'keys') {
        setKeys((await window.atlas.providers.invoke('listDeployKeys', { id, repoFullName: repo.fullName, perPage: 100 })).items);
      } else if (section === 'webhooks') {
        setWebhooks((await window.atlas.providers.invoke('listWebhooks', { id, repoFullName: repo.fullName, perPage: 100 })).items);
      } else if (section === 'prsettings') {
        const res = await window.atlas.providers.invoke('getPullRequestSettings', { id, repoFullName: repo.fullName });
        setPrSettings(res);
        setSettingsApprovals(String(res.requiredApprovers ?? 0));
        setSettingsAllApprovers(Boolean(res.requiredAllApprovers));
        setSettingsAllTasks(Boolean(res.requiredAllTasksComplete));
        setSettingsBuilds(String(res.requiredSuccessfulBuilds ?? 0));
        setSettingsStrategies(res.mergeStrategies ?? []);
        setSettingsDefaultStrategy(res.defaultMergeStrategy ?? '');
      } else if (section === 'apppasswords') {
        setAppPasswords((await window.atlas.providers.invoke('listAppPasswords', { id })).items);
      } else if (section === 'sshkeys') {
        setSshKeys((await window.atlas.providers.invoke('listUserSshKeys', { id })).items);
      } else if (section === 'gpgkeys') {
        setGpgKeys((await window.atlas.providers.invoke('listUserGpgKeys', { id })).items);
      }
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  }, [id, repo.fullName, projectKey, section]);

  useEffect(() => { void load(); }, [load]);

  const savePrSettings = async (): Promise<void> => {
    setBusy('prsettings'); setError('');
    try {
      const res = await window.atlas.providers.invoke('savePullRequestSettings', {
        id, repoFullName: repo.fullName,
        requiredApprovals: Number(settingsApprovals) || 0,
        requiredAllApprovers: settingsAllApprovers,
        requiredAllTasksComplete: settingsAllTasks,
        requiredSuccessfulBuilds: Number(settingsBuilds) || 0,
        mergeStrategies: settingsStrategies,
        defaultMergeStrategy: settingsDefaultStrategy || undefined,
      });
      setPrSettings(res);
      s.toast('success', 'Pull request settings saved');
      await load();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const addReviewer = async (): Promise<void> => {
    if (!reviewerName.trim()) return;
    setBusy('reviewer'); setError('');
    try {
      await window.atlas.providers.invoke('addDefaultReviewer', { id, repoFullName: repo.fullName, username: reviewerName.trim() });
      setReviewerName('');
      await load();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const addKey = async (): Promise<void> => {
    if (!keyText.trim()) { setError('Paste an SSH public key.'); return; }
    setBusy('key'); setError('');
    try {
      await window.atlas.providers.invoke('addDeployKey', { id, repoFullName: repo.fullName, title: keyTitle.trim() || 'Deploy key', key: keyText.trim() });
      setKeyTitle(''); setKeyText('');
      await load();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const saveHook = async (): Promise<void> => {
    if (!hookUrl.trim()) { setError('Webhook URL is required.'); return; }
    setBusy('hook'); setError('');
    try {
      await window.atlas.providers.invoke('saveWebhook', {
        id, repoFullName: repo.fullName, name: hookName.trim() || 'AtlasGit webhook', active: true, events: splitList(hookEvents),
        config: { url: hookUrl.trim(), secret: hookSecret.trim() || undefined },
      });
      setHookUrl(''); setHookSecret('');
      await load();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="segmented u-wrap-wrap">
          {(isDc
            ? ([['members', 'Project members'], ['groups', 'Project groups'], ['permissions', 'Permissions'], ['reviewers', 'Default reviewers'], ['keys', 'Access keys'], ['webhooks', 'Webhooks'], ['prsettings', 'PR settings'], ['apppasswords', 'Access tokens']] as [AccessSection, string][])
            : ([['members', 'Members'], ['groups', 'Groups'], ['permissions', 'Permissions'], ['reviewers', 'Default reviewers'], ['keys', 'Deploy keys'], ['webhooks', 'Webhooks'], ['apppasswords', 'App passwords'], ['sshkeys', 'SSH keys'], ['gpgkeys', 'GPG keys']] as [AccessSection, string][])
          ).map(([key, label]) => (
            <button key={key} className={section === key ? 'active' : ''} onClick={() => setSection(key)}>{label}</button>
          ))}
        </div>
        <div className="row u-mt-8">
          <span className="field-hint grow">Workspace: <b>{repo.owner}</b> · Repository access uses workspace membership and repository deploy keys.</span>
          <button className="icon-btn sm" title="Refresh" disabled={loading} onClick={() => void load()}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        {error && <div className="notice warn u-mt-8"><AlertTriangle size={14} /><span>{error}</span></div>}
      </div>

      {loading && <div className="detail-box row"><Spinner size={13} /> Loading {section}…</div>}

      {!loading && section === 'members' && (
        <div className="detail-box">
          <h3><Users size={13} /> Workspace members ({members.length})</h3>
          {members.map((m) => (
            <div key={m.uuid || m.login} className="list-row">
              <span className="badge">{(m.displayName || m.login || '?').slice(0, 1).toUpperCase()}</span>
              <div className="lrm"><div className="lrt">{m.displayName || m.login}</div><div className="lrs">@{m.nickname || m.login}{m.uuid ? ` · ${m.uuid}` : ''}</div></div>
            </div>
          ))}
          {members.length === 0 && <div className="field-hint">No workspace members returned.</div>}
        </div>
      )}

      {!loading && section === 'groups' && (
        <div className="detail-box">
          <h3><Layers size={13} /> Workspace groups ({groups.length})</h3>
          {groups.length === 0 && <div className="field-hint">No workspace groups returned.</div>}
          {groups.map((g) => (
            <div key={g.slug} className="list-row"><span className="badge blue">{g.slug}</span><div className="lrm"><div className="lrt">{g.name || g.slug}</div>{g.members ? <div className="lrs">{g.members} members</div> : null}</div></div>
          ))}
        </div>
      )}

      {!loading && section === 'permissions' && (
        <div className="detail-box">
          <h3><ShieldCheck size={13} /> Workspace repository permissions ({permissions.length})</h3>
          {permissions.length === 0 && <div className="field-hint">No repository permissions returned (requires workspace admin access).</div>}
          {permissions.length > 0 && (
            <table className="data-table">
              <thead><tr><th>User / group</th><th>Repository</th><th>Permission</th></tr></thead>
              <tbody>
                {permissions.map((p, idx) => (
                  <tr key={`${p.repository?.fullName ?? ''}-${p.user?.uuid ?? p.group?.slug ?? idx}`}>
                    <td>{p.user?.displayName || p.user?.login || p.group?.name || p.group?.slug || '—'}</td>
                    <td className="mono">{p.repository?.fullName || '—'}</td>
                    <td><span className="badge blue">{p.permission}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {!loading && section === 'reviewers' && (
        <div className="detail-box">
          <h3><Users size={13} /> Default reviewers ({reviewers.length})</h3>
          <div className="row u-gap-6 u-mb-8">
            <input className="input sm u-flex-1" value={reviewerName} onChange={(e) => setReviewerName(e.target.value)} placeholder="Reviewer username, UUID or nickname" />
            <button className="btn sm" disabled={busy !== '' || !reviewerName.trim()} onClick={() => void addReviewer()}><Plus size={12} /> Add reviewer</button>
          </div>
          {reviewers.length === 0 && <div className="field-hint">No default reviewers configured.</div>}
          {reviewers.map((r) => (
            <div key={r.uuid || r.login} className="list-row">
              <span className="badge blue">{r.reviewerType || 'reviewer'}</span>
              <div className="lrm"><div className="lrt">{r.displayName || r.login}</div><div className="lrs">{r.nickname ? `@${r.nickname} · ` : ''}{r.uuid || ''}</div></div>
              <button className="icon-btn xs" title="Remove default reviewer" onClick={async () => {
                try { await window.atlas.providers.invoke('removeDefaultReviewer', { id, repoFullName: repo.fullName, username: r.nickname || r.login, uuid: r.uuid || undefined }); await load(); }
                catch (err) { s.toast('error', 'Could not remove reviewer', errMsg(err)); }
              }}><X size={12} /></button>
            </div>
          ))}
        </div>
      )}

      {!loading && section === 'keys' && (
        <div className="detail-box">
          <h3><Key size={13} /> Deploy keys ({keys.length})</h3>
          <div className="field-grid u-mb-8">
            <Field label="Key label"><input className="input sm" value={keyTitle} onChange={(e) => setKeyTitle(e.target.value)} placeholder="CI deploy key" /></Field>
            <Field label="SSH public key" className="span2"><textarea className="textarea" rows={2} value={keyText} onChange={(e) => setKeyText(e.target.value)} placeholder="ssh-ed25519 AAAA…" /></Field>
          </div>
          <div className="row u-mb-8"><span className="grow" /><button className="btn sm" disabled={busy !== '' || !keyText.trim()} onClick={() => void addKey()}><Plus size={12} /> Add deploy key</button></div>
          {keys.length === 0 && <div className="field-hint">No deploy keys configured.</div>}
          {keys.map((k) => (
            <div key={String(k.id)} className="list-row">
              <span className="badge">{k.readOnly ? 'read-only' : 'read/write'}</span>
              <div className="lrm"><div className="lrt">{k.title}</div><div className="lrs mono u-fs-11">{(k.key || '').slice(0, 70)}</div></div>
              <button className="icon-btn xs" title="Remove deploy key" onClick={async () => {
                try { await window.atlas.providers.invoke('removeDeployKey', { id, repoFullName: repo.fullName, keyId: k.id }); await load(); }
                catch (err) { s.toast('error', 'Could not remove key', errMsg(err)); }
              }}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}

      {!loading && section === 'webhooks' && (
        <div className="detail-box">
          <h3><Globe size={13} /> Webhooks ({webhooks.length})</h3>
          <div className="field-grid u-mb-8">
            <Field label="Description"><input className="input sm" value={hookName} onChange={(e) => setHookName(e.target.value)} /></Field>
            <Field label="Payload URL"><input className="input sm" value={hookUrl} onChange={(e) => setHookUrl(e.target.value)} placeholder="https://example.com/hook" /></Field>
            <Field label="Secret (optional)"><input className="input sm" value={hookSecret} onChange={(e) => setHookSecret(e.target.value)} placeholder="HMAC secret" /></Field>
            <Field label="Events"><input className="input sm" value={hookEvents} onChange={(e) => setHookEvents(e.target.value)} placeholder="push, pull_request" /></Field>
          </div>
          <div className="row u-mb-8"><span className="grow" /><button className="btn sm" disabled={busy !== '' || !hookUrl.trim()} onClick={() => void saveHook()}><Plus size={12} /> Add webhook</button></div>
          {webhooks.length === 0 && <div className="field-hint">No webhooks configured.</div>}
          {webhooks.map((w) => (
            <div key={w.id} className="list-row">
              <span className={`badge ${w.active ? 'green' : ''}`}>{w.active ? 'active' : 'paused'}</span>
              <div className="lrm"><div className="lrt">{w.name}</div><div className="lrs mono u-fs-11">{w.url}</div><div className="lrs u-fs-11">{(w.events ?? []).join(', ')}</div></div>
              <button className="icon-btn xs" title="Delete webhook" onClick={async () => {
                try { await window.atlas.providers.invoke('deleteWebhook', { id, repoFullName: repo.fullName, hookId: w.id }); await load(); }
                catch (err) { s.toast('error', 'Could not delete webhook', errMsg(err)); }
              }}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}

      {!loading && section === 'prsettings' && (
        <div className="detail-box">
          <h3><ShieldCheck size={13} /> Pull request settings</h3>
          <div className="field-hint u-mb-8">Required approvals, required builds and merge strategy configuration for this repository.</div>
          <div className="field-grid u-mb-8">
            <Field label="Required approvals"><input className="input sm" type="number" min={0} value={settingsApprovals} onChange={(e) => setSettingsApprovals(e.target.value)} /></Field>
            <Field label="Required successful builds"><input className="input sm" type="number" min={0} value={settingsBuilds} onChange={(e) => setSettingsBuilds(e.target.value)} /></Field>
            <label className="checkbox"><input type="checkbox" checked={settingsAllApprovers} onChange={(e) => setSettingsAllApprovers(e.target.checked)} /><span>Require all approvers</span></label>
            <label className="checkbox"><input type="checkbox" checked={settingsAllTasks} onChange={(e) => setSettingsAllTasks(e.target.checked)} /><span>Require all tasks complete</span></label>
            <Field label="Default merge strategy">
              <select className="select sm" value={settingsDefaultStrategy} onChange={(e) => setSettingsDefaultStrategy(e.target.value)}>
                <option value="">Repository default</option>
                {settingsStrategies.map((st) => <option key={st.id} value={st.id}>{st.label || st.id}</option>)}
              </select>
            </Field>
          </div>
          <div className="u-mb-8">
            <div className="field-hint u-mb-4">Enabled merge strategies</div>
            {settingsStrategies.length === 0 && <div className="field-hint">No merge strategies returned by the server.</div>}
            {settingsStrategies.map((st) => (
              <label key={st.id} className="checkbox u-mr-10">
                <input type="checkbox" checked={Boolean(st.enabled)} onChange={(e) => setSettingsStrategies((prev) => prev.map((x) => x.id === st.id ? { ...x, enabled: e.target.checked } : x))} />
                <span>{st.label || st.id}</span>
              </label>
            ))}
          </div>
          <div className="row">
            <span className="grow" />
            <button className="btn primary sm" disabled={busy !== ''} onClick={() => void savePrSettings()}>{busy === 'prsettings' ? <Spinner size={12} /> : null} Save PR settings</button>
          </div>
        </div>
      )}

      {!loading && section === 'apppasswords' && (
        <div className="detail-box">
          <h3><Key size={13} /> {isDc ? 'Personal access tokens' : 'App passwords'} ({appPasswords.length})</h3>
          <div className="field-hint u-mb-8">{isDc ? 'Create or revoke Bitbucket Data Center personal HTTP access tokens.' : 'Create or revoke Bitbucket Cloud app passwords with explicit scopes.'}</div>
          <div className="field-grid u-mb-8">
            <Field label="Name"><input className="input sm" value={appPasswordName} onChange={(e) => setAppPasswordName(e.target.value)} placeholder="AtlasGit laptop" /></Field>
            <Field label="Scopes"><input className="input sm" value={appPasswordScopes} onChange={(e) => setAppPasswordScopes(e.target.value)} placeholder="repository:read pullrequest:write" /></Field>
          </div>
          <div className="row u-mb-8"><span className="grow" /><button className="btn sm" disabled={busy !== '' || !appPasswordName.trim()} onClick={async () => {
            setBusy('apppw'); setError('');
            try {
              const created = await window.atlas.providers.invoke('createAppPassword', { id, name: appPasswordName.trim(), scopes: appPasswordScopes });
              s.toast('success', 'App password created', created.password ? `Copy it now: ${created.password}` : (created.label || appPasswordName.trim()));
              setAppPasswordName('');
              await load();
            } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
          }}><Plus size={12} /> Create app password</button></div>
          {appPasswords.length === 0 && <div className="field-hint">No app passwords returned.</div>}
          {appPasswords.map((p) => (
            <div key={p.uuid || p.id || p.label || 'pw'} className="list-row">
              <span className="badge">{(p.label || p.name || 'app password')}</span>
              <div className="lrm"><div className="lrt">{p.label || p.name || p.uuid}</div><div className="lrs">{p.createdAt ? `created ${relativeTime(p.createdAt)}` : ''}{p.lastUsedAt ? ` · last used ${relativeTime(p.lastUsedAt)}` : ''}</div></div>
              <button className="icon-btn xs" title="Revoke app password" onClick={async () => {
                try { await window.atlas.providers.invoke('deleteAppPassword', { id, passwordId: p.uuid || p.id || '' }); await load(); }
                catch (err) { s.toast('error', 'Could not revoke app password', errMsg(err)); }
              }}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}

      {!loading && section === 'sshkeys' && (
        <div className="detail-box">
          <h3><Key size={13} /> Account SSH keys ({sshKeys.length})</h3>
          <div className="field-grid u-mb-8">
            <Field label="Label"><input className="input sm" value={userKeyLabel} onChange={(e) => setUserKeyLabel(e.target.value)} placeholder="Work laptop" /></Field>
            <Field label="Public key" className="span2"><textarea className="textarea" rows={2} value={userKeyText} onChange={(e) => setUserKeyText(e.target.value)} placeholder="ssh-ed25519 AAAA…" /></Field>
          </div>
          <div className="row u-mb-8"><span className="grow" /><button className="btn sm" disabled={busy !== '' || !userKeyText.trim()} onClick={async () => {
            setBusy('sshkey'); setError('');
            try {
              await window.atlas.providers.invoke('addUserSshKey', { id, label: userKeyLabel.trim() || undefined, key: userKeyText.trim() });
              setUserKeyLabel(''); setUserKeyText('');
              await load();
            } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
          }}><Plus size={12} /> Add SSH key</button></div>
          {sshKeys.length === 0 && <div className="field-hint">No SSH keys returned.</div>}
          {sshKeys.map((k) => (
            <div key={k.uuid || k.id || k.label || 'ssh'} className="list-row">
              <span className="badge blue">{k.label || k.name || 'SSH key'}</span>
              <div className="lrm"><div className="lrs mono u-fs-11">{(k.key || '').slice(0, 90)}</div><div className="lrs u-fs-11">{k.fingerprint || ''}</div></div>
              <button className="icon-btn xs" title="Delete SSH key" onClick={async () => {
                try { await window.atlas.providers.invoke('deleteUserSshKey', { id, keyUuid: k.uuid || k.id || '' }); await load(); }
                catch (err) { setError(errMsg(err)); }
              }}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}

      {!loading && section === 'gpgkeys' && (
        <div className="detail-box">
          <h3><ShieldCheck size={13} /> Account GPG keys ({gpgKeys.length})</h3>
          <div className="field-grid u-mb-8">
            <Field label="Armored GPG public key" className="span2"><textarea className="textarea" rows={3} value={userKeyText} onChange={(e) => setUserKeyText(e.target.value)} placeholder="-----BEGIN PGP PUBLIC KEY BLOCK-----" /></Field>
          </div>
          <div className="row u-mb-8"><span className="grow" /><button className="btn sm" disabled={busy !== '' || !userKeyText.trim()} onClick={async () => {
            setBusy('gpgkey'); setError('');
            try {
              await window.atlas.providers.invoke('addUserGpgKey', { id, key: userKeyText.trim() });
              setUserKeyText('');
              await load();
            } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
          }}><Plus size={12} /> Add GPG key</button></div>
          {gpgKeys.length === 0 && <div className="field-hint">No GPG keys returned.</div>}
          {gpgKeys.map((k) => (
            <div key={k.uuid || k.id || k.keyId || 'gpg'} className="list-row">
              <span className="badge blue">{k.keyId || k.uuid || 'GPG key'}</span>
              <div className="lrm"><div className="lrs mono u-fs-11">{(k.key || '').slice(0, 90)}</div><div className="lrs u-fs-11">{k.fingerprint || ''}</div></div>
              <button className="icon-btn xs" title="Delete GPG key" onClick={async () => {
                try { await window.atlas.providers.invoke('deleteUserGpgKey', { id, keyUuid: k.uuid || k.id || k.keyId || '' }); await load(); }
                catch (err) { setError(errMsg(err)); }
              }}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ======================= Downloads =======================

export function BitbucketDownloadsPanel({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [items, setItems] = useState<RemoteDownload[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    if (append) setLoadingMore(true); else setLoading(true);
    setError('');
    try {
      const res = await window.atlas.providers.invoke('listRepositoryDownloads', { id, repoFullName: repo.fullName, page: pageArg, perPage: 30 });
      setItems((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.name === x.name))] : res.items);
      setPage(pageArg); setHasMore(res.hasMore);
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); setLoadingMore(false); }
  }, [id, repo.fullName]);

  useEffect(() => { void load(1, false); }, [load]);

  const upload = async (): Promise<void> => {
    const filePath = await window.atlas.app.selectFile({ title: 'Choose a file to upload to Bitbucket Downloads' });
    if (!filePath) return;
    setBusy('upload'); setError('');
    try {
      await window.atlas.providers.invoke('uploadRepositoryDownload', { id, repoFullName: repo.fullName, filePath });
      s.toast('success', 'File uploaded', filePath.split(/[\\/]/).pop() ?? '');
      await load(1, false);
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const remove = async (d: RemoteDownload): Promise<void> => {
    setBusy(`del-${d.name}`);
    try {
      await window.atlas.providers.invoke('deleteRepositoryDownload', { id, repoFullName: repo.fullName, filename: d.name });
      setItems((prev) => prev.filter((x) => x.name !== d.name));
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <h3 className="u-m-0"><Upload size={13} /> Bitbucket Downloads ({items.length})</h3>
          <span className="grow" />
          <button className="mini-btn accent" disabled={busy !== ''} onClick={() => void upload()}>{busy === 'upload' ? <Spinner size={12} /> : <Upload size={12} />} Upload file</button>
          <button className="icon-btn sm" disabled={loading} title="Refresh downloads" onClick={() => void load(1, false)}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="field-hint u-mt-6">Bitbucket Cloud repositories expose binary downloads rather than GitHub-style releases. Files uploaded here are served from the repository Downloads area.</div>
        {error && <div className="notice warn u-mt-8"><AlertTriangle size={14} /><span>{error}</span></div>}
      </div>
      <div className="detail-box">
        {loading && <div className="row"><Spinner size={13} /> Loading downloads…</div>}
        {!loading && items.length === 0 && !error && <EmptyState icon={<Upload size={22} />} title="No downloads yet">Upload a build artifact or release archive to share it from Bitbucket Downloads.</EmptyState>}
        {items.length > 0 && (
          <table className="data-table">
            <thead><tr><th>File</th><th>Size</th><th>Downloads</th><th>Uploaded</th><th /></tr></thead>
            <tbody>
              {items.map((d) => (
                <tr key={d.name}>
                  <td className="mono">{d.url ? <a href={d.url} onClick={(e) => { e.preventDefault(); void window.atlas.app.openExternalUrl(d.url!); }}>{d.name}</a> : d.name}</td>
                  <td>{fmtBytes(d.size)}</td>
                  <td>{d.downloads ?? 0}</td>
                  <td>{d.createdAt ? relativeTime(d.createdAt) : '—'}</td>
                  <td><button className="icon-btn xs" disabled={busy !== ''} title="Delete download" onClick={() => void remove(d)}><Trash2 size={12} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {hasMore && <div className="row u-mt-8"><button className="btn sm" disabled={loadingMore} onClick={() => void load(page + 1, true)}>{loadingMore ? <Spinner size={12} /> : null} Load more downloads</button></div>}
      </div>
    </div>
  );
}

function fmtBytes(n: number | undefined): string {
  const v = n ?? 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / 1024 / 1024).toFixed(2)} MB`;
}

// ======================= Pipelines =======================

type PipelineSection = 'runs' | 'variables' | 'schedules' | 'caches' | 'ssh' | 'deployments';

export function BitbucketPipelinesPanel({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [section, setSection] = useState<PipelineSection>('runs');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');

  // Runs
  const [pipelines, setPipelines] = useState<RemotePipeline[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [branch, setBranch] = useState(repo.defaultBranch ?? 'main');
  const [refType, setRefType] = useState('branch');
  const [pattern, setPattern] = useState('');
  const [variablesText, setVariablesText] = useState('');
  const [openUuid, setOpenUuid] = useState('');
  const [steps, setSteps] = useState<Record<string, RemotePipelineStep[]>>({});
  const [logs, setLogs] = useState<Record<string, string>>({});
  const [reports, setReports] = useState<Record<string, string>>({});
  const [artifacts, setArtifacts] = useState<Record<string, string>>({});

  // Variables / schedules / caches / ssh / deployments
  const [variables, setVariables] = useState<RemotePipelineVariable[]>([]);
  const [varKey, setVarKey] = useState('');
  const [varValue, setVarValue] = useState('');
  const [varSecured, setVarSecured] = useState(false);
  const [schedules, setSchedules] = useState<RemotePipelineSchedule[]>([]);
  const [cron, setCron] = useState('0 0 * * *');
  const [caches, setCaches] = useState<RemotePipelineCache[]>([]);
  const [sshKey, setSshKey] = useState<RemotePipelineSshKey | null>(null);
  const [environments, setEnvironments] = useState<RemoteDeploymentEnvironment[]>([]);
  const [deployments, setDeployments] = useState<RemotePipelineDeployment[]>([]);

  const loadPipelines = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    setLoading(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('listPipelines', { id, repoFullName: repo.fullName, page: pageArg, perPage: 20 });
      setPipelines((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.uuid === x.uuid))] : res.items);
      setPage(pageArg); setHasMore(res.hasMore);
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  }, [id, repo.fullName]);

  const loadSection = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      if (section === 'runs') {
        await loadPipelines(1, false);
      } else if (section === 'variables') {
        setVariables((await window.atlas.providers.invoke('listPipelineVariables', { id, repoFullName: repo.fullName })).items);
      } else if (section === 'schedules') {
        setSchedules((await window.atlas.providers.invoke('listPipelineSchedules', { id, repoFullName: repo.fullName })).items);
      } else if (section === 'caches') {
        setCaches((await window.atlas.providers.invoke('listPipelineCaches', { id, repoFullName: repo.fullName })).items);
      } else if (section === 'ssh') {
        setSshKey(await window.atlas.providers.invoke('getPipelineSshKey', { id, repoFullName: repo.fullName }));
      } else if (section === 'deployments') {
        const [envs, deps] = await Promise.all([
          window.atlas.providers.invoke('listDeploymentEnvironments', { id, repoFullName: repo.fullName }),
          window.atlas.providers.invoke('listDeploymentHistory', { id, repoFullName: repo.fullName, perPage: 50 }),
        ]);
        setEnvironments(envs.items);
        setDeployments(deps.items);
      }
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  }, [id, repo.fullName, section, loadPipelines]);

  useEffect(() => { void loadSection(); }, [loadSection]);

  const trigger = async (): Promise<void> => {
    if (!branch.trim()) { setError('Choose or enter a branch/ref to run the pipeline.'); return; }
    setBusy('trigger'); setError('');
    try {
      const variables = splitList(variablesText).map((line) => {
        const idx = line.indexOf('=');
        return idx > 0 ? { key: line.slice(0, idx).trim(), value: line.slice(idx + 1).trim() } : { key: line, value: '' };
      }).filter((v) => v.key);
      const res = await window.atlas.providers.invoke('triggerPipeline', {
        id, repoFullName: repo.fullName, branch: branch.trim(), refType, refName: branch.trim(),
        selectorPattern: pattern.trim() || undefined, variables: variables.length ? variables : undefined,
      });
      s.toast('success', 'Pipeline started', `#${res.buildNumber ?? ''} ${branch.trim()}`);
      await loadPipelines(1, false);
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const stop = async (p: RemotePipeline): Promise<void> => {
    setBusy(`stop-${p.uuid}`); setError('');
    try {
      await window.atlas.providers.invoke('stopPipeline', { id, repoFullName: repo.fullName, pipelineUuid: p.uuid });
      s.toast('success', 'Pipeline stop requested', `#${p.buildNumber ?? ''}`);
      await loadPipelines(page, false);
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const togglePipeline = async (p: RemotePipeline): Promise<void> => {
    if (openUuid === p.uuid) { setOpenUuid(''); return; }
    setOpenUuid(p.uuid);
    if (steps[p.uuid]) return;
    try {
      const res = await window.atlas.providers.invoke('listPipelineSteps', { id, repoFullName: repo.fullName, pipelineUuid: p.uuid });
      setSteps((prev) => ({ ...prev, [p.uuid]: res.items }));
    } catch (err) { setError(errMsg(err)); }
  };

  const loadLog = async (p: RemotePipeline, step: RemotePipelineStep): Promise<void> => {
    const key = `${p.uuid}:${step.uuid}`;
    setBusy(`log-${key}`); setError('');
    try {
      const res = await window.atlas.providers.invoke('getPipelineStepLog', { id, repoFullName: repo.fullName, pipelineUuid: p.uuid, stepUuid: step.uuid });
      setLogs((prev) => ({ ...prev, [key]: res.log || '(empty log)' }));
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const loadReport = async (p: RemotePipeline, step: RemotePipelineStep): Promise<void> => {
    const key = `${p.uuid}:${step.uuid}`;
    setBusy(`report-${key}`); setError('');
    try {
      const res = await window.atlas.providers.invoke('getPipelineTestReport', { id, repoFullName: repo.fullName, pipelineUuid: p.uuid, stepUuid: step.uuid });
      const cases = res.testCases ?? [];
      setReports((prev) => ({ ...prev, [key]: JSON.stringify({ report: res.report, testCases: cases }, null, 2) }));
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const loadArtifacts = async (p: RemotePipeline, step: RemotePipelineStep): Promise<void> => {
    const key = `${p.uuid}:${step.uuid}`;
    setBusy(`artifacts-${key}`); setError('');
    try {
      const res = await window.atlas.providers.invoke('listPipelineArtifacts', { id, repoFullName: repo.fullName, pipelineUuid: p.uuid, stepUuid: step.uuid });
      setArtifacts((prev) => ({ ...prev, [key]: res.items.length ? res.items.map((a) => `${a.name}${a.size ? ` (${fmtBytes(a.size)})` : ''}${a.url ? ` — ${a.url}` : ''}`).join('\n') : 'No artifacts reported for this step.' }));
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const rerun = async (p: RemotePipeline): Promise<void> => {
    setBusy(`rerun-${p.uuid}`); setError('');
    try {
      const res = await window.atlas.providers.invoke('rerunPipeline', { id, repoFullName: repo.fullName, pipelineUuid: p.uuid });
      s.toast('success', 'Pipeline rerun started', `#${res.buildNumber ?? ''}`);
      await loadPipelines(1, false);
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const saveVariable = async (): Promise<void> => {
    if (!varKey.trim()) { setError('Variable name is required.'); return; }
    setBusy('var'); setError('');
    try {
      await window.atlas.providers.invoke('savePipelineVariable', { id, repoFullName: repo.fullName, key: varKey.trim(), value: varValue, secured: varSecured });
      setVarKey(''); setVarValue(''); setVarSecured(false);
      await loadSection();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const createSchedule = async (): Promise<void> => {
    if (!cron.trim() || !branch.trim()) { setError('Cron pattern and branch are required for a schedule.'); return; }
    setBusy('sched'); setError('');
    try {
      await window.atlas.providers.invoke('createPipelineSchedule', { id, repoFullName: repo.fullName, cronPattern: cron.trim(), branch: branch.trim(), refType, selectorPattern: pattern.trim() || undefined });
      await loadSection();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="segmented u-wrap-wrap">
          {([
            ['runs', 'Pipeline runs'], ['variables', 'Variables'], ['schedules', 'Schedules'], ['caches', 'Caches'], ['ssh', 'SSH key'], ['deployments', 'Deployments'],
          ] as [PipelineSection, string][]).map(([key, label]) => (
            <button key={key} className={section === key ? 'active' : ''} onClick={() => setSection(key)}>{label}</button>
          ))}
        </div>
        <div className="row u-mt-8">
          <span className="field-hint grow">Bitbucket Pipelines for <b>{repo.fullName}</b>. Runs, steps, logs and test reports use the Bitbucket Cloud Pipelines API.</span>
          <button className="icon-btn sm" disabled={loading} title="Refresh" onClick={() => void loadSection()}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        {error && <div className="notice warn u-mt-8"><AlertTriangle size={14} /><span>{error}</span></div>}
      </div>

      {loading && <div className="detail-box row"><Spinner size={13} /> Loading {section}…</div>}

      {section === 'runs' && (
        <>
          <div className="detail-box">
            <h3><Play size={13} /> Run a pipeline</h3>
            <div className="field-grid">
              <Field label="Ref type">
                <select className="select sm" value={refType} onChange={(e) => setRefType(e.target.value)}>
                  <option value="branch">Branch</option>
                  <option value="tag">Tag</option>
                  <option value="named_branch">Named branch / bookmark</option>
                </select>
              </Field>
              <Field label="Branch / tag"><input className="input sm" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" /></Field>
              <Field label="Custom pipeline pattern (optional)"><input className="input sm" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="Deploy to production" /></Field>
              <Field label="Variables (KEY=value per line)" className="span2"><textarea className="textarea" rows={2} value={variablesText} onChange={(e) => setVariablesText(e.target.value)} placeholder="ENVIRONMENT=staging" /></Field>
            </div>
            <div className="row u-mt-8">
              <span className="field-hint grow">Triggers a pipeline run for the selected ref. Custom patterns must exist in bitbucket-pipelines.yml.</span>
              <button className="btn primary sm" disabled={busy !== ''} onClick={() => void trigger()}>{busy === 'trigger' ? <Spinner size={12} /> : <Play size={12} />} Run pipeline</button>
            </div>
          </div>
          <div className="detail-box">
            <h3><Rocket size={13} /> Pipeline runs ({pipelines.length})</h3>
            {!loading && pipelines.length === 0 && <EmptyState icon={<Play size={22} />} title="No pipeline runs">Run a pipeline or push a commit to start a Bitbucket Pipelines build.</EmptyState>}
            {pipelines.map((p) => {
              const running = ['running', 'pending', 'in_progress'].includes((p.status || '').toLowerCase());
              const open = openUuid === p.uuid;
              const pSteps = steps[p.uuid] ?? [];
              return (
                <div key={p.uuid} className="detail-box u-mb-6">
                  <div className="row wrap u-gap-6">
                    <span className={`badge ${statusClass(p.status)}`}>{p.status}</span>
                    <b>#{p.buildNumber ?? '—'}</b>
                    <span className="mono u-fs-11">{p.refName || p.commit?.slice(0, 8) || p.uuid.slice(0, 8)}</span>
                    {p.trigger && <span className="badge">{p.trigger}</span>}
                    {p.creator && <span className="dim u-fs-11">{p.creator}</span>}
                    {p.createdAt && <span className="dim u-fs-11">{relativeTime(p.createdAt)}</span>}
                    <span className="grow" />
                    {running && <button className="mini-btn danger" disabled={busy !== ''} onClick={() => void stop(p)}>{busy === `stop-${p.uuid}` ? <Spinner size={12} /> : <Square size={12} />} Stop</button>}
                    <button className="mini-btn" disabled={busy !== ''} onClick={() => void rerun(p)}>{busy === `rerun-${p.uuid}` ? <Spinner size={12} /> : <Play size={12} />} Rerun</button>
                    <button className="mini-btn" onClick={() => void togglePipeline(p)}>{open ? 'Hide steps' : 'Steps'}</button>
                    {p.url && <button className="mini-btn" onClick={() => void window.atlas.app.openExternalUrl(p.url!)}>Open</button>}
                  </div>
                  {open && (
                    <div className="u-mt-8">
                      {pSteps.length === 0 && <div className="field-hint">No steps reported for this run.</div>}
                      {pSteps.map((st) => {
                        const key = `${p.uuid}:${st.uuid}`;
                        return (
                          <div key={st.uuid} className="detail-box u-mb-4">
                            <div className="row wrap u-gap-6">
                              <span className={`badge ${statusClass(st.status)}`}>{st.status}</span>
                              <b>{st.name || st.uuid.slice(0, 8)}</b>
                              {st.durationSeconds !== undefined && st.durationSeconds !== null && <span className="dim u-fs-11">{st.durationSeconds}s</span>}
                              <span className="grow" />
                              <button className="mini-btn" disabled={busy !== ''} onClick={() => void loadLog(p, st)}>Log</button>
                              <button className="mini-btn" disabled={busy !== ''} onClick={() => void loadReport(p, st)}>Test report</button>
                              <button className="mini-btn" disabled={busy !== ''} onClick={() => void loadArtifacts(p, st)}>Artifacts</button>
                            </div>
                            {logs[key] && <pre className="u-fs-11 mono u-mt-6 u-p-8" style={{ maxHeight: 240, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{logs[key]}</pre>}
                            {reports[key] && <pre className="u-fs-11 mono u-mt-6 u-p-8" style={{ maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{reports[key]}</pre>}
                            {artifacts[key] && <pre className="u-fs-11 mono u-mt-6 u-p-8" style={{ maxHeight: 160, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{artifacts[key]}</pre>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {hasMore && <div className="row u-mt-8"><button className="btn sm" disabled={loading} onClick={() => void loadPipelines(page + 1, true)}>Load more runs</button></div>}
          </div>
        </>
      )}

      {section === 'variables' && (
        <div className="detail-box">
          <h3><Tag size={13} /> Repository variables ({variables.length})</h3>
          <div className="field-grid u-mb-8">
            <Field label="Name"><input className="input sm" value={varKey} onChange={(e) => setVarKey(e.target.value.replace(/[^A-Za-z0-9_]/g, '_').toUpperCase())} placeholder="DEPLOY_ENV" /></Field>
            <Field label="Value"><input className="input sm" value={varValue} onChange={(e) => setVarValue(e.target.value)} placeholder="staging" /></Field>
            <label className="checkbox u-mt-18"><input type="checkbox" checked={varSecured} onChange={(e) => setVarSecured(e.target.checked)} /><span>Secured (hidden after saving)</span></label>
          </div>
          <div className="row u-mb-8"><span className="grow" /><button className="btn sm" disabled={busy !== '' || !varKey.trim()} onClick={() => void saveVariable()}><Plus size={12} /> Save variable</button></div>
          {!loading && variables.length === 0 && <div className="field-hint">No repository variables configured.</div>}
          {variables.map((v) => (
            <div key={v.uuid} className="list-row">
              <span className="mono u-fs-12"><b>{v.key}</b></span>
              <span className={`badge ${v.secured ? 'amber' : ''}`}>{v.secured ? 'secured' : 'visible'}</span>
              <div className="lrm"><div className="lrs mono u-fs-11">{v.value ?? '(secured)'}</div></div>
              <button className="icon-btn xs" title="Delete variable" onClick={async () => {
                try { await window.atlas.providers.invoke('deletePipelineVariable', { id, repoFullName: repo.fullName, variableUuid: v.uuid }); await loadSection(); }
                catch (err) { setError(errMsg(err)); }
              }}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}

      {section === 'schedules' && (
        <div className="detail-box">
          <h3><Clock size={13} /> Pipeline schedules ({schedules.length})</h3>
          <div className="field-grid u-mb-8">
            <Field label="Cron pattern"><input className="input sm" value={cron} onChange={(e) => setCron(e.target.value)} placeholder="0 0 * * *" /></Field>
            <Field label="Branch / ref"><input className="input sm" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" /></Field>
            <Field label="Custom pattern (optional)"><input className="input sm" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="nightly" /></Field>
          </div>
          <div className="row u-mb-8"><span className="grow" /><button className="btn sm" disabled={busy !== ''} onClick={() => void createSchedule()}><Plus size={12} /> Create schedule</button></div>
          {!loading && schedules.length === 0 && <div className="field-hint">No schedules configured.</div>}
          {schedules.map((sc) => (
            <div key={sc.uuid} className="list-row">
              <span className={`badge ${sc.enabled ? 'green' : ''}`}>{sc.enabled ? 'enabled' : 'disabled'}</span>
              <div className="lrm"><div className="lrt mono">{sc.cronPattern || '—'}</div><div className="lrs u-fs-11">{(sc.target as Record<string, unknown> | undefined)?.ref_name as string || ''}</div></div>
              <button className="icon-btn xs" title="Delete schedule" onClick={async () => {
                try { await window.atlas.providers.invoke('deletePipelineSchedule', { id, repoFullName: repo.fullName, scheduleUuid: sc.uuid }); await loadSection(); }
                catch (err) { setError(errMsg(err)); }
              }}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}

      {section === 'caches' && (
        <div className="detail-box">
          <h3><Layers size={13} /> Pipeline caches ({caches.length})</h3>
          {!loading && caches.length === 0 && <div className="field-hint">No pipeline caches configured.</div>}
          {caches.map((c) => (
            <div key={c.uuid} className="list-row">
              <span className="badge blue">{c.name || c.uuid.slice(0, 8)}</span>
              <div className="lrm"><div className="lrt">{c.path || c.keyHash || c.uuid}</div><div className="lrs u-fs-11">{fmtBytes(c.size)}{c.createdAt ? ` · ${relativeTime(c.createdAt)}` : ''}</div></div>
              <button className="icon-btn xs" title="Delete cache" onClick={async () => {
                try { await window.atlas.providers.invoke('deletePipelineCache', { id, repoFullName: repo.fullName, cacheUuid: c.uuid }); await loadSection(); }
                catch (err) { setError(errMsg(err)); }
              }}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}

      {section === 'ssh' && (
        <div className="detail-box">
          <h3><Key size={13} /> Pipelines SSH key pair</h3>
          {sshKey ? (
            <>
              <div className="field-hint u-mb-6">Public key{fingerprintText(sshKey)}</div>
              <pre className="mono u-fs-11 u-p-8" style={{ whiteSpace: 'pre-wrap' }}>{sshKey.publicKey || '(no public key returned)'}</pre>
              <div className="row u-mt-8">
                <span className="grow" />
                <button className="btn sm" disabled={busy !== ''} onClick={async () => {
                  setBusy('ssh'); setError('');
                  try { setSshKey(await window.atlas.providers.invoke('updatePipelineSshKey', { id, repoFullName: repo.fullName })); s.toast('success', 'SSH key pair updated'); }
                  catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
                }}><RefreshCw size={12} /> Rotate key pair</button>
              </div>
            </>
          ) : <div className="field-hint">No SSH key pair returned.</div>}
        </div>
      )}

      {section === 'deployments' && (
        <>
          <div className="detail-box">
            <h3><Globe size={13} /> Deployment environments ({environments.length})</h3>
            {environments.length === 0 && <div className="field-hint">No deployment environments configured.</div>}
            {environments.map((env) => (
              <div key={env.uuid} className="list-row">
                <span className="badge blue">{env.environmentType?.name || 'environment'}</span>
                <div className="lrm"><div className="lrt">{env.name || env.uuid}</div><div className="lrs u-fs-11">{env.lock?.name || 'unlocked'}{env.rank !== undefined ? ` · rank ${env.rank}` : ''}</div></div>
              </div>
            ))}
          </div>
          <div className="detail-box">
            <h3><Rocket size={13} /> Deployment history ({deployments.length})</h3>
            {deployments.length === 0 && <div className="field-hint">No deployments recorded.</div>}
            {deployments.map((d) => (
              <div key={d.uuid} className="list-row">
                <span className={`badge ${statusClass(d.state)}`}>{d.stateLabel || d.state || 'deployment'}</span>
                <div className="lrm"><div className="lrt">{d.environment?.name || d.environment?.uuid || '—'}</div><div className="lrs u-fs-11">{d.phase || ''}{d.createdAt ? ` · ${relativeTime(d.createdAt)}` : ''}</div></div>
                {d.url && <button className="mini-btn" onClick={() => void window.atlas.app.openExternalUrl(d.url!)}>Open</button>}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function fingerprintText(key: RemotePipelineSshKey): string {
  const parts = [key.fingerprint, key.comment].filter(Boolean);
  return parts.length ? ` · ${parts.join(' · ')}` : '';
}
