import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  CircleDot,
  Download,
  ExternalLink,
  FileCode2,
  GitBranch,
  Layers,
  Lock,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../store';
import type {
  RemoteCodeScanningAlert, RemoteDependabotAlert, RemoteDependabotConfig, RemoteDiscussion, RemoteDiscussionCategory,
  RemoteDiscussionComment, RemoteProject, RemoteProjectItem, RemoteProjectView, RemoteProjectWorkflow,
  RemoteRepositoryInfo, RemoteSecret, RemoteSecretScanningAlert, RemoteSecurityAdvisory, RemoteSecurityPolicy, RemoteWikiPage,
} from '../../shared/types';
import { EmptyState, Field, Spinner } from './ui';
import { relativeTime } from '../utils/format';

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

// ======================= Security =======================

export function GithubSecurityPanel({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const [section, setSection] = useState<'dependabot' | 'code' | 'secret' | 'advisories' | 'policy'>('dependabot');
  const tabs: [typeof section, string][] = [['dependabot', 'Dependabot'], ['code', 'Code scanning'], ['secret', 'Secret scanning'], ['advisories', 'Advisories'], ['policy', 'Policy & reporting']];
  return (
    <div className="stack">
      <div className="detail-box"><div className="segmented u-wrap-wrap">
        {tabs.map(([key, label]) => <button key={key} className={section === key ? 'active' : ''} onClick={() => setSection(key)}>{label}</button>)}
      </div></div>
      {section === 'dependabot' && <DependabotView key={`${id}:${repo.fullName}`} id={id} repo={repo} />}
      {section === 'code' && <CodeScanningView key={`${id}:${repo.fullName}`} id={id} repo={repo} />}
      {section === 'secret' && <SecretScanningView key={`${id}:${repo.fullName}`} id={id} repo={repo} />}
      {section === 'advisories' && <AdvisoriesView key={`${id}:${repo.fullName}`} id={id} repo={repo} />}
      {section === 'policy' && <PolicyView key={`${id}:${repo.fullName}`} id={id} repo={repo} />}
    </div>
  );
}

function DependabotView({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [cfg, setCfg] = useState<RemoteDependabotConfig | null>(null);
  const [cfgLoading, setCfgLoading] = useState(false);
  const [state, setState] = useState('open');
  const [severity, setSeverity] = useState('');
  const [alerts, setAlerts] = useState<RemoteDependabotAlert[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [secrets, setSecrets] = useState<RemoteSecret[]>([]);
  const [pulls, setPulls] = useState<import('../../shared/types').PullRequest[]>([]);

  const loadCfg = useCallback(async (): Promise<void> => {
    setCfgLoading(true);
    try { setCfg(await window.atlas.providers.invoke('getDependabotConfig', { id, repoFullName: repo.fullName })); }
    catch (err) { setError(errMsg(err)); } finally { setCfgLoading(false); }
  }, [id, repo.fullName]);

  const loadAlerts = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    if (!append) setLoading(true);
    setError('');
    try {
      const res = await window.atlas.providers.invoke('listDependabotAlerts', {
        id, repoFullName: repo.fullName, state: state || undefined, severity: severity || undefined, page: pageArg, perPage: 25,
      });
      setAlerts((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.number === x.number))] : res.items);
      setPage(res.page || pageArg); setHasMore(Boolean(res.hasMore));
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  }, [id, repo.fullName, state, severity]);

  const loadSecrets = useCallback(async (): Promise<void> => {
    try { setSecrets((await window.atlas.providers.invoke('listDependabotSecrets', { id, repoFullName: repo.fullName })).items); } catch { setSecrets([]); }
  }, [id, repo.fullName]);

  const loadPulls = useCallback(async (): Promise<void> => {
    try { setPulls(await window.atlas.providers.invoke('listDependabotPulls', { id, repoFullName: repo.fullName, state: 'open' })); } catch { setPulls([]); }
  }, [id, repo.fullName]);

  useEffect(() => { void loadCfg(); void loadSecrets(); void loadPulls(); }, [loadCfg, loadSecrets, loadPulls]);
  useEffect(() => { void loadAlerts(1, false); }, [loadAlerts]);

  const toggleAlerts = async (enabled: boolean): Promise<void> => {
    try {
      await window.atlas.providers.invoke('setDependabotAlerts', { id, repoFullName: repo.fullName, enabled });
      s.toast('success', enabled ? 'Dependabot alerts enabled' : 'Dependabot alerts disabled');
      await loadCfg();
    } catch (err) { s.toast('error', 'Dependabot setting failed', errMsg(err)); }
  };
  const toggleUpdates = async (enabled: boolean): Promise<void> => {
    try {
      await window.atlas.providers.invoke('setDependabotSecurityUpdates', { id, repoFullName: repo.fullName, enabled });
      s.toast('success', enabled ? 'Security updates enabled' : 'Security updates disabled');
      await loadCfg();
    } catch (err) { s.toast('error', 'Dependabot setting failed', errMsg(err)); }
  };

  const dismissAlert = async (a: RemoteDependabotAlert): Promise<void> => {
    const v = await s.openForm({
      title: `Dismiss Dependabot alert #${a.number}`, submitLabel: 'Dismiss alert', size: 'md',
      fields: [
        { name: 'reason', label: 'Reason', type: 'select', value: 'not_used', options: [
          { value: 'fix_started', label: 'Fix started' }, { value: 'inaccurate', label: 'Inaccurate' }, { value: 'no_bandwidth', label: 'No bandwidth' },
          { value: 'not_used', label: 'Not used' }, { value: 'tolerated_risk', label: 'Tolerated risk' },
        ] },
        { name: 'comment', label: 'Comment (optional)', type: 'textarea', rows: 2 },
        { name: 'assignees', label: 'Assignees (comma separated, optional)', value: (a.assignees ?? []).join(', ') },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('updateDependabotAlert', {
          id, repoFullName: repo.fullName, alertNumber: a.number, state: 'dismissed',
          dismissedReason: String(values.reason), dismissedComment: String(values.comment).trim() || undefined,
          assignees: splitList(String(values.assignees)),
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Dismiss failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Alert dismissed', a.dependencyName || `#${a.number}`); await loadAlerts(1, false); }
  };
  const reopenAlert = async (a: RemoteDependabotAlert): Promise<void> => {
    try { await window.atlas.providers.invoke('updateDependabotAlert', { id, repoFullName: repo.fullName, alertNumber: a.number, state: 'open' }); s.toast('success', 'Alert reopened', `#${a.number}`); await loadAlerts(1, false); }
    catch (err) { s.toast('error', 'Reopen failed', errMsg(err)); }
  };

  const addSecret = async (existing?: RemoteSecret): Promise<void> => {
    const v = await s.openForm({
      title: existing ? `Update Dependabot secret ${existing.name}` : 'Add Dependabot secret', submitLabel: 'Save secret', size: 'md',
      description: 'Encrypted with the repository public key using libsodium sealed boxes before upload.',
      fields: [
        { name: 'name', label: 'Secret name', required: true, value: existing?.name ?? '', placeholder: 'DOCKER_TOKEN' },
        { name: 'value', label: 'Secret value', type: 'textarea', rows: 3, required: true },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('saveDependabotSecret', { id, repoFullName: repo.fullName, name: String(values.name).trim(), value: String(values.value) });
      },
    }).catch((err) => { if (err) s.toast('error', 'Save secret failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Dependabot secret saved', String(v.name)); await loadSecrets(); }
  };
  const removeSecret = async (name: string): Promise<void> => {
    await s.confirmDialog({
      title: `Delete Dependabot secret ${name}?`, danger: true, confirmLabel: 'Delete secret', message: 'Removes this Dependabot secret from the repository.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteDependabotSecret', { id, repoFullName: repo.fullName, name });
        s.toast('success', 'Secret deleted', name); await loadSecrets();
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };

  const pullCommand = async (number: number, command: string): Promise<void> => {
    try {
      const res = await window.atlas.providers.invoke('dependabotPrCommand', { id, repoFullName: repo.fullName, number, command });
      s.toast('success', 'Dependabot command sent', res.message);
      await loadPulls();
    } catch (err) { s.toast('error', 'Dependabot command failed', errMsg(err)); }
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <ShieldCheck size={15} color="var(--accent)" /><h3 className="u-m-0">Dependabot settings</h3>
          <span className="grow" />
          <button className="icon-btn sm" title="Refresh Dependabot config" disabled={cfgLoading} onClick={() => void loadCfg()}><RefreshCw size={13} className={cfgLoading ? 'spin' : ''} /></button>
        </div>
        {cfg && (
          <div className="row wrap u-gap-6 u-mt-8">
            <span className={`badge ${cfg.alertsEnabled ? 'green' : ''}`}>Dependabot alerts: {cfg.alertsEnabled ? 'enabled' : 'disabled'}</span>
            <span className={`badge ${cfg.securityUpdatesEnabled ? 'green' : ''}`}>Security updates: {cfg.securityUpdatesEnabled ? 'enabled' : 'disabled'}</span>
            {cfg.securityUpdatesPaused && <span className="badge amber">paused</span>}
            <span className="grow" />
            <button className="mini-btn" onClick={() => void toggleAlerts(!cfg.alertsEnabled)}>{cfg.alertsEnabled ? 'Disable alerts' : 'Enable alerts'}</button>
            <button className="mini-btn" onClick={() => void toggleUpdates(!cfg.securityUpdatesEnabled)}>{cfg.securityUpdatesEnabled ? 'Disable security updates' : 'Enable security updates'}</button>
          </div>
        )}
        {!cfg && cfgLoading && <Loading label="Loading Dependabot settings…" />}
      </div>

      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <h3 className="u-m-0"><AlertTriangle size={13} /> Dependabot alerts</h3>
          <span className="grow" />
          <select className="select sm" value={state} onChange={(e) => setState(e.target.value)}>
            <option value="open">Open</option><option value="dismissed">Dismissed</option><option value="">All states</option>
          </select>
          <select className="select sm" value={severity} onChange={(e) => setSeverity(e.target.value)}>
            <option value="">Any severity</option>{['critical', 'high', 'medium', 'low'].map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <button className="btn sm" onClick={() => void loadAlerts(1, false)}><Search size={13} /> Apply</button>
        </div>
        {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
        {loading && alerts.length === 0 && <Loading label="Loading Dependabot alerts…" />}
        {!loading && alerts.length === 0 && !error && <div className="field-hint">No Dependabot alerts matched.</div>}
        {alerts.map((a) => (
          <div key={a.number} className="pr-inline-card u-mb-6">
            <div className="row wrap u-gap-6">
              <span className={`badge ${a.severity === 'critical' || a.severity === 'high' ? 'red' : a.severity === 'medium' ? 'amber' : ''}`}>{a.severity || 'unknown'}</span>
              <b>#{a.number} {a.dependencyName || 'dependency'}</b>
              <span className="badge blue">{a.dependencyEcosystem || 'ecosystem'}</span>
              <span className={`badge ${a.state === 'open' ? 'amber' : 'green'}`}>{a.state}</span>
              <span className="grow" />
              {a.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(a.htmlUrl)}><ExternalLink size={12} /></button>}
              {a.state === 'open'
                ? <button className="mini-btn" onClick={() => void dismissAlert(a)}>Dismiss</button>
                : <button className="mini-btn" onClick={() => void reopenAlert(a)}>Reopen</button>}
            </div>
            <div className="u-fs-12 u-mt-4"><b>{a.summary || 'Security advisory'}</b></div>
            {a.description && <div className="field-hint u-mt-2">{a.description}</div>}
            <div className="row wrap u-gap-4 u-mt-4">
              {a.vulnerableVersionRange && <span className="badge">vulnerable: {a.vulnerableVersionRange}</span>}
              {a.firstPatchedVersion && <span className="badge green">patched: {a.firstPatchedVersion}</span>}
              {a.manifestPath && <span className="badge">manifest: {a.manifestPath}</span>}
              {a.ghsaId && <span className="badge">GHSA: {a.ghsaId}</span>}
              {a.cveId && <span className="badge">CVE: {a.cveId}</span>}
              {(a.assignees ?? []).map((u) => <span key={u} className="badge purple">{u}</span>)}
              {a.dismissedReason && <span className="badge">dismissed: {a.dismissedReason.replace(/_/g, ' ')}{a.dismissedBy ? ` by ${a.dismissedBy}` : ''}</span>}
              {a.createdAt && <span className="field-hint">{relativeTime(a.createdAt)}</span>}
            </div>
          </div>
        ))}
        {hasMore && <div className="row u-mt-6"><button className="btn sm" disabled={loading} onClick={() => void loadAlerts(page + 1, true)}>{loading ? <Spinner size={12} /> : <Download size={12} />} Load more alerts</button></div>}
      </div>

      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-6">
          <h3 className="u-m-0"><Tag size={13} /> Dependabot secrets ({secrets.length})</h3>
          <span className="grow" />
          <button className="mini-btn accent" onClick={() => void addSecret()}><Plus size={12} /> Add secret</button>
        </div>
        {secrets.length === 0 && <div className="field-hint">No Dependabot secrets configured.</div>}
        {secrets.map((sec) => (
          <div key={sec.name} className="list-row">
            <Lock size={14} color="var(--accent)" />
            <div className="lrm"><div className="lrt mono u-fs-12">{sec.name}</div><div className="lrs">{sec.updatedAt ? `Updated ${relativeTime(sec.updatedAt)}` : ''}</div></div>
            <button className="mini-btn" onClick={() => void addSecret(sec)}><Pencil size={12} /> Update</button>
            <button title="Delete" className="mini-btn danger" onClick={() => void removeSecret(sec.name)}><Trash2 size={12} /></button>
          </div>
        ))}
      </div>

      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-6">
          <h3 className="u-m-0"><GitBranch size={13} /> Dependabot pull requests ({pulls.length})</h3>
          <span className="grow" />
          <button className="icon-btn sm" title="Refresh Dependabot PRs" onClick={() => void loadPulls()}><RefreshCw size={13} /></button>
        </div>
        {pulls.length === 0 && <div className="field-hint">No open Dependabot pull requests. Security updates can open PRs when alerts are enabled.</div>}
        {pulls.map((pr) => (
          <div key={pr.number} className="list-row">
            <GitBranch size={14} color="var(--accent)" />
            <div className="lrm">
              <div className="lrt">#{pr.number} {pr.title} <span className="badge">{pr.state}</span></div>
              <div className="lrs">{pr.sourceBranch} → {pr.targetBranch} · by {pr.author || 'dependabot'} {pr.updatedAt ? `· ${relativeTime(pr.updatedAt)}` : ''}</div>
              <div className="row wrap u-gap-4 u-mt-4">
                <button className="mini-btn" onClick={() => void pullCommand(pr.number, 'rebase')}>Rebase</button>
                <button className="mini-btn" onClick={() => void pullCommand(pr.number, 'recreate')}>Recreate</button>
                <button className="mini-btn success" onClick={() => void pullCommand(pr.number, 'merge')}>Merge</button>
                <button className="mini-btn success" onClick={() => void pullCommand(pr.number, 'squash')}>Squash & merge</button>
                <button className="mini-btn" onClick={() => void pullCommand(pr.number, 'cancel-merge')}>Cancel merge</button>
                {pr.state === 'closed'
                  ? <button className="mini-btn" onClick={() => void pullCommand(pr.number, 'reopen')}>Reopen</button>
                  : <button className="mini-btn danger" onClick={() => void pullCommand(pr.number, 'close')}>Close</button>}
                <button className="mini-btn" onClick={() => void pullCommand(pr.number, 'ignore')}>Ignore dependency</button>
              </div>
            </div>
            {pr.url && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(pr.url)}><ExternalLink size={12} /></button>}
          </div>
        ))}
      </div>
    </div>
  );
}

function CodeScanningView({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [state, setState] = useState('open');
  const [severity, setSeverity] = useState('');
  const [tool, setTool] = useState('');
  const [alerts, setAlerts] = useState<RemoteCodeScanningAlert[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('listCodeScanningAlerts', {
        id, repoFullName: repo.fullName, state: state || undefined, severity: severity || undefined, toolName: tool.trim() || undefined, perPage: 100,
      });
      setAlerts(res.items);
    } catch (err) { setError(errMsg(err)); setAlerts([]); } finally { setLoading(false); }
  }, [id, repo.fullName, state, severity, tool]);
  useEffect(() => { void load(); }, [load]);

  const dismiss = async (a: RemoteCodeScanningAlert): Promise<void> => {
    const v = await s.openForm({
      title: `Dismiss code scanning alert #${a.number}`, submitLabel: 'Dismiss alert', size: 'md',
      fields: [
        { name: 'reason', label: 'Reason', type: 'select', value: 'false positive', options: [
          { value: 'false positive', label: 'False positive' }, { value: "won't fix", label: "Won't fix" }, { value: 'used in tests', label: 'Used in tests' },
        ] },
        { name: 'comment', label: 'Comment (optional)', type: 'textarea', rows: 2 },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('updateCodeScanningAlert', {
          id, repoFullName: repo.fullName, alertNumber: a.number, state: 'dismissed', dismissedReason: String(values.reason), dismissedComment: String(values.comment).trim() || undefined,
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Dismiss failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Alert dismissed', `#${a.number}`); await load(); }
  };
  const reopen = async (a: RemoteCodeScanningAlert): Promise<void> => {
    try { await window.atlas.providers.invoke('updateCodeScanningAlert', { id, repoFullName: repo.fullName, alertNumber: a.number, state: 'open' }); s.toast('success', 'Alert reopened'); await load(); }
    catch (err) { s.toast('error', 'Reopen failed', errMsg(err)); }
  };

  return (
    <div className="detail-box">
      <div className="row wrap u-gap-6 u-mb-8">
        <h3 className="u-m-0"><ShieldCheck size={13} /> Code scanning alerts</h3>
        <span className="grow" />
        <select className="select sm" value={state} onChange={(e) => setState(e.target.value)}><option value="open">Open</option><option value="dismissed">Dismissed</option><option value="">All states</option></select>
        <select className="select sm" value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="">Any severity</option>{['critical', 'high', 'medium', 'low', 'warning', 'note', 'error'].map((x) => <option key={x} value={x}>{x}</option>)}</select>
        <input className="input sm u-w-150" value={tool} onChange={(e) => setTool(e.target.value)} placeholder="Tool name" />
        <button className="btn sm" onClick={() => void load()}><Search size={13} /> Apply</button>
        <button title="Refresh" className="icon-btn sm" onClick={() => void load()}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {loading && alerts.length === 0 && <Loading label="Loading code scanning alerts…" />}
      {!loading && alerts.length === 0 && !error && <div className="field-hint">No code scanning alerts returned. Enable CodeQL or a third-party SARIF upload to populate alerts.</div>}
      {alerts.map((a) => (
        <div key={a.number} className="pr-inline-card u-mb-6">
          <div className="row wrap u-gap-6">
            <span className={`badge ${a.ruleSeverity === 'critical' || a.ruleSeverity === 'high' || a.ruleSeverity === 'error' ? 'red' : a.ruleSeverity === 'warning' || a.ruleSeverity === 'medium' ? 'amber' : ''}`}>{a.ruleSeverity || 'severity'}</span>
            <b>#{a.number} {a.ruleDescription || a.ruleId || 'Alert'}</b>
            {a.toolName && <span className="badge blue">{a.toolName}{a.toolVersion ? ` ${a.toolVersion}` : ''}</span>}
            <span className={`badge ${a.state === 'open' ? 'amber' : 'green'}`}>{a.state}</span>
            <span className="grow" />
            {a.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(a.htmlUrl)}><ExternalLink size={12} /></button>}
            {a.state === 'open' ? <button className="mini-btn" onClick={() => void dismiss(a)}>Dismiss</button> : <button className="mini-btn" onClick={() => void reopen(a)}>Reopen</button>}
          </div>
          {a.message && <div className="u-fs-12 u-mt-4">{a.message}</div>}
          {a.ruleFullDescription && <div className="field-hint u-mt-2">{a.ruleFullDescription}</div>}
          <div className="row wrap u-gap-4 u-mt-4">
            {a.ruleId && <span className="badge">rule: {a.ruleId}</span>}
            {a.path && <span className="badge mono">{a.path}{a.startLine ? `:${a.startLine}` : ''}{a.endLine && a.endLine !== a.startLine ? `-${a.endLine}` : ''}</span>}
            {a.ref && <span className="badge"><GitBranch size={10} /> {a.ref}</span>}
            {a.dismissedReason && <span className="badge">dismissed: {a.dismissedReason}{a.dismissedBy ? ` by ${a.dismissedBy}` : ''}</span>}
            {a.createdAt && <span className="field-hint">{relativeTime(a.createdAt)}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

function SecretScanningView({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [state, setState] = useState('open');
  const [resolution, setResolution] = useState('');
  const [alerts, setAlerts] = useState<RemoteSecretScanningAlert[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reveal, setReveal] = useState<Record<number, boolean>>({});
  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('listSecretScanningAlerts', {
        id, repoFullName: repo.fullName, state: state || undefined, resolution: resolution || undefined, perPage: 100,
      });
      setAlerts(res.items);
    } catch (err) { setError(errMsg(err)); setAlerts([]); } finally { setLoading(false); }
  }, [id, repo.fullName, state, resolution]);
  useEffect(() => { void load(); }, [load]);

  const resolve = async (a: RemoteSecretScanningAlert): Promise<void> => {
    const v = await s.openForm({
      title: `Resolve secret scanning alert #${a.number}`, submitLabel: 'Resolve alert', size: 'md',
      fields: [
        { name: 'resolution', label: 'Resolution', type: 'select', value: 'revoked', options: [
          { value: 'revoked', label: 'Revoked' }, { value: 'false_positive', label: 'False positive' }, { value: 'wont_fix', label: "Won't fix" }, { value: 'used_in_tests', label: 'Used in tests' },
        ] },
        { name: 'comment', label: 'Resolution comment (optional)', type: 'textarea', rows: 2 },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('updateSecretScanningAlert', {
          id, repoFullName: repo.fullName, alertNumber: a.number, state: 'resolved', resolution: String(values.resolution), resolutionComment: String(values.comment).trim() || undefined,
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Resolve failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Secret scanning alert resolved', `#${a.number}`); await load(); }
  };
  const reopen = async (a: RemoteSecretScanningAlert): Promise<void> => {
    try { await window.atlas.providers.invoke('updateSecretScanningAlert', { id, repoFullName: repo.fullName, alertNumber: a.number, state: 'open' }); s.toast('success', 'Alert reopened'); await load(); }
    catch (err) { s.toast('error', 'Reopen failed', errMsg(err)); }
  };

  return (
    <div className="detail-box">
      <div className="row wrap u-gap-6 u-mb-8">
        <h3 className="u-m-0"><Lock size={13} /> Secret scanning alerts</h3>
        <span className="grow" />
        <select className="select sm" value={state} onChange={(e) => setState(e.target.value)}><option value="open">Open</option><option value="resolved">Resolved</option><option value="">All states</option></select>
        <select className="select sm" value={resolution} onChange={(e) => setResolution(e.target.value)}><option value="">Any resolution</option>{['false_positive', 'wont_fix', 'revoked', 'used_in_tests'].map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}</select>
        <button className="btn sm" onClick={() => void load()}><Search size={13} /> Apply</button>
        <button title="Refresh" className="icon-btn sm" onClick={() => void load()}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {loading && alerts.length === 0 && <Loading label="Loading secret scanning alerts…" />}
      {!loading && alerts.length === 0 && !error && <div className="field-hint">No secret scanning alerts returned. Secret scanning requires GitHub Advanced Security on private repositories.</div>}
      {alerts.map((a) => (
        <div key={a.number} className="pr-inline-card u-mb-6">
          <div className="row wrap u-gap-6">
            <span className={`badge ${a.state === 'open' ? 'red' : 'green'}`}>{a.state}</span>
            <b>#{a.number} {a.secretTypeDisplayName || a.secretType || 'Secret'}</b>
            {a.validity && <span className={`badge ${a.validity === 'active' ? 'red' : 'green'}`}>validity: {a.validity}</span>}
            {a.publiclyLeaked && <span className="badge red">publicly leaked</span>}
            <span className="grow" />
            {a.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(a.htmlUrl)}><ExternalLink size={12} /></button>}
            {a.state === 'open' ? <button className="mini-btn" onClick={() => void resolve(a)}>Resolve</button> : <button className="mini-btn" onClick={() => void reopen(a)}>Reopen</button>}
          </div>
          <div className="row wrap u-gap-4 u-mt-4">
            {a.secretType && <span className="badge">{a.secretType}</span>}
            {a.secret && <button className="mini-btn" onClick={() => setReveal((prev) => ({ ...prev, [a.number]: !prev[a.number] }))}>{reveal[a.number] ? `Secret: ${a.secret}` : 'Reveal secret'}</button>}
            {a.path && <span className="badge mono">{a.path}{a.startLine ? `:${a.startLine}` : ''}</span>}
            {a.commitSha && <span className="badge mono">{a.commitSha.slice(0, 8)}</span>}
            {a.resolution && <span className="badge">resolution: {a.resolution.replace(/_/g, ' ')}</span>}
            {a.resolutionComment && <span className="field-hint">{a.resolutionComment}</span>}
            {a.createdAt && <span className="field-hint">{relativeTime(a.createdAt)}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

function AdvisoriesView({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [repoAdvisories, setRepoAdvisories] = useState<RemoteSecurityAdvisory[]>([]);
  const [globalAdvisories, setGlobalAdvisories] = useState<RemoteSecurityAdvisory[]>([]);
  const [ghsaLookup, setGhsaLookup] = useState('');
  const [lookupResult, setLookupResult] = useState<RemoteSecurityAdvisory | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('listRepositorySecurityAdvisories', { id, repoFullName: repo.fullName, perPage: 100 });
      setRepoAdvisories(res.items);
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  }, [id, repo.fullName]);
  useEffect(() => { void load(); }, [load]);

  const loadGlobal = async (): Promise<void> => {
    try {
      const res = await window.atlas.providers.invoke('listGlobalSecurityAdvisories', { id, perPage: 20 });
      setGlobalAdvisories(res.items);
    } catch (err) { s.toast('error', 'Could not load global advisories', errMsg(err)); }
  };

  const lookup = async (): Promise<void> => {
    if (!ghsaLookup.trim()) return;
    try { setLookupResult(await window.atlas.providers.invoke('getGlobalSecurityAdvisory', { id, ghsaId: ghsaLookup.trim() })); }
    catch (err) { setLookupResult(null); s.toast('error', 'Advisory lookup failed', errMsg(err)); }
  };

  const createAdvisory = async (): Promise<void> => {
    const v = await s.openForm({
      title: 'Create repository security advisory', submitLabel: 'Create advisory', size: 'lg',
      description: 'Creates a draft repository security advisory. Publish it or request a CVE from the advisory list afterwards.',
      fields: [
        { name: 'summary', label: 'Summary', required: true, placeholder: 'Prototype pollution in foo' },
        { name: 'description', label: 'Description', type: 'textarea', rows: 4, required: true, wide: true },
        { name: 'severity', label: 'Severity', type: 'select', value: 'medium', options: ['low', 'medium', 'high', 'critical'].map((x) => ({ value: x, label: x })) },
        { name: 'cveId', label: 'CVE id (optional)' },
        { name: 'cweIds', label: 'CWE ids (comma separated)', placeholder: 'CWE-79, CWE-89' },
        { name: 'ecosystem', label: 'Affected package ecosystem', required: true, placeholder: 'npm' },
        { name: 'packageName', label: 'Affected package name', required: true, placeholder: 'foo' },
        { name: 'range', label: 'Vulnerable version range', required: true, placeholder: '< 1.2.3' },
        { name: 'patched', label: 'Patched versions', placeholder: '1.2.3' },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('createRepositorySecurityAdvisory', {
          id, repoFullName: repo.fullName, summary: String(values.summary), description: String(values.description), severity: String(values.severity),
          cveId: String(values.cveId).trim() || undefined, cweIds: splitList(String(values.cweIds)),
          vulnerabilities: [{
            package: { ecosystem: String(values.ecosystem).trim(), name: String(values.packageName).trim() },
            vulnerableVersionRange: String(values.range).trim(), patchedVersions: String(values.patched).trim() || undefined,
          }],
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Create advisory failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Security advisory created', String(v.summary)); await load(); }
  };

  const editAdvisory = async (adv: RemoteSecurityAdvisory): Promise<void> => {
    const v = await s.openForm({
      title: `Update advisory ${adv.ghsaId}`, submitLabel: 'Save advisory', size: 'lg',
      fields: [
        { name: 'summary', label: 'Summary', value: adv.summary ?? '' },
        { name: 'description', label: 'Description', type: 'textarea', rows: 4, wide: true, value: adv.description ?? '' },
        { name: 'severity', label: 'Severity', type: 'select', value: adv.severity ?? 'medium', options: ['low', 'medium', 'high', 'critical'].map((x) => ({ value: x, label: x })) },
        { name: 'state', label: 'State', type: 'select', value: adv.state ?? 'draft', options: [{ value: 'draft', label: 'Draft' }, { value: 'published', label: 'Published' }, { value: 'closed', label: 'Closed' }] },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('updateRepositorySecurityAdvisory', {
          id, repoFullName: repo.fullName, ghsaId: adv.ghsaId, summary: String(values.summary), description: String(values.description),
          severity: String(values.severity), state: String(values.state),
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Update advisory failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Security advisory updated', adv.ghsaId); await load(); }
  };

  const requestCve = async (adv: RemoteSecurityAdvisory): Promise<void> => {
    await s.confirmDialog({
      title: `Request CVE for ${adv.ghsaId}?`, confirmLabel: 'Request CVE', message: 'Requests a CVE identifier from GitHub for this published security advisory.',
      onConfirm: async () => {
        const res = await window.atlas.providers.invoke('requestRepositorySecurityAdvisoryCve', { id, repoFullName: repo.fullName, ghsaId: adv.ghsaId });
        s.toast('success', 'CVE requested', res.cveId || res.message);
        await load();
      },
    }).catch((err) => { if (err) s.toast('error', 'CVE request failed', errMsg(err)); });
  };

  const advisoryCard = (adv: RemoteSecurityAdvisory, repoScoped: boolean) => (
    <div key={`${repoScoped ? 'r' : 'g'}:${adv.ghsaId}`} className="pr-inline-card u-mb-6">
      <div className="row wrap u-gap-6">
        <span className={`badge ${adv.severity === 'critical' || adv.severity === 'high' ? 'red' : adv.severity === 'medium' ? 'amber' : ''}`}>{adv.severity || 'unknown'}</span>
        <b>{adv.summary || adv.ghsaId}</b>
        <span className="badge blue">{adv.ghsaId}</span>
        {adv.cveId && <span className="badge">CVE: {adv.cveId}</span>}
        {adv.state && <span className="badge">{adv.state}</span>}
        <span className="grow" />
        {adv.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(adv.htmlUrl)}><ExternalLink size={12} /></button>}
        {repoScoped && <>
          <button className="mini-btn" onClick={() => void editAdvisory(adv)}><Pencil size={12} /> Edit</button>
          {!adv.cveId && adv.state === 'published' && <button className="mini-btn accent" onClick={() => void requestCve(adv)}>Request CVE</button>}
        </>}
      </div>
      {adv.description && <div className="u-fs-12 u-mt-4 u-ws-pre-wrap">{adv.description}</div>}
      <div className="row wrap u-gap-4 u-mt-4">
        {(adv.cwes ?? []).map((c) => <span key={c} className="badge">{c}</span>)}
        {(adv.vulnerabilities ?? []).slice(0, 6).map((v, i) => <span key={i} className="badge blue">{v.ecosystem}/{v.packageName} {v.vulnerableVersionRange}{v.patchedVersions ? ` → ${v.patchedVersions}` : ''}</span>)}
        {adv.publishedAt && <span className="field-hint">Published {relativeTime(adv.publishedAt)}</span>}
      </div>
    </div>
  );

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <h3 className="u-m-0"><ShieldCheck size={13} /> Repository security advisories ({repoAdvisories.length})</h3>
          <span className="grow" />
          <button className="mini-btn accent" onClick={() => void createAdvisory()}><Plus size={12} /> New advisory</button>
          <button className="icon-btn sm" title="Refresh advisories" disabled={loading} onClick={() => void load()}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
        {loading && repoAdvisories.length === 0 && <Loading label="Loading advisories…" />}
        {!loading && repoAdvisories.length === 0 && !error && <div className="field-hint">No repository security advisories.</div>}
        {repoAdvisories.map((a) => advisoryCard(a, true))}
      </div>
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <h3 className="u-m-0"><Search size={13} /> Global advisory database</h3>
          <span className="grow" />
          <button className="icon-btn sm" title="Load global advisories" onClick={() => void loadGlobal()}><RefreshCw size={13} /></button>
        </div>
        <div className="row wrap u-gap-6 u-mb-8">
          <input className="input sm u-w-250" value={ghsaLookup} onChange={(e) => setGhsaLookup(e.target.value)} placeholder="GHSA-xxxx-xxxx-xxxx" onKeyDown={(e) => { if (e.key === 'Enter') void lookup(); }} />
          <button className="btn sm" onClick={() => void lookup()}><Search size={13} /> Lookup by GHSA id</button>
        </div>
        {lookupResult && advisoryCard(lookupResult, false)}
        {globalAdvisories.length === 0 && !lookupResult && <div className="field-hint">Load global advisories or look up a specific GHSA advisory.</div>}
        {globalAdvisories.map((a) => advisoryCard(a, false))}
      </div>
    </div>
  );
}

function PolicyView({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [policy, setPolicy] = useState<RemoteSecurityPolicy | null>(null);
  const [content, setContent] = useState('');
  const [path, setPath] = useState('.github/SECURITY.md');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [vuln, setVuln] = useState<boolean | null>(null);
  const [vulnLoading, setVulnLoading] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('getSecurityPolicy', { id, repoFullName: repo.fullName });
      setPolicy(res);
      if (res.exists) { setContent(res.content ?? ''); setPath(res.path ?? '.github/SECURITY.md'); }
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  }, [id, repo.fullName]);
  const loadVuln = useCallback(async (): Promise<void> => {
    setVulnLoading(true);
    try { setVuln((await window.atlas.providers.invoke('getVulnerabilityReporting', { id, repoFullName: repo.fullName })).enabled); }
    catch { setVuln(null); } finally { setVulnLoading(false); }
  }, [id, repo.fullName]);
  useEffect(() => { void load(); void loadVuln(); }, [load, loadVuln]);

  const save = async (): Promise<void> => {
    setSaving(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('saveSecurityPolicy', {
        id, repoFullName: repo.fullName, content, path: path.trim() || undefined, message: message.trim() || undefined,
      });
      setPolicy(res); setMessage('');
      s.toast('success', 'Security policy saved', res.path || '');
    } catch (err) { setError(errMsg(err)); } finally { setSaving(false); }
  };
  const toggleVuln = async (enabled: boolean): Promise<void> => {
    try {
      const res = await window.atlas.providers.invoke('setVulnerabilityReporting', { id, repoFullName: repo.fullName, enabled });
      setVuln(res.enabled);
      s.toast('success', enabled ? 'Private vulnerability reporting enabled' : 'Private vulnerability reporting disabled');
    } catch (err) { s.toast('error', 'Vulnerability reporting update failed', errMsg(err)); }
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <h3 className="u-m-0"><ShieldCheck size={13} /> Private vulnerability reporting</h3>
          <span className="grow" />
          {vuln !== null && <span className={`badge ${vuln ? 'green' : 'amber'}`}>{vuln ? 'Enabled' : 'Disabled'}</span>}
          <button className="mini-btn" disabled={vulnLoading} onClick={() => void loadVuln()}><RefreshCw size={12} className={vulnLoading ? 'spin' : ''} /> Refresh</button>
          {vuln === false && <button className="mini-btn accent" onClick={() => void toggleVuln(true)}><Check size={12} /> Enable</button>}
          {vuln === true && <button className="mini-btn danger" onClick={() => void toggleVuln(false)}><X size={12} /> Disable</button>}
        </div>
        <div className="field-hint u-mt-6">Private vulnerability reporting lets trusted researchers submit reports privately through GitHub Security Advisories.</div>
      </div>
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <h3 className="u-m-0"><FileCode2 size={13} /> Security policy (SECURITY.md)</h3>
          {policy?.exists && <span className="badge green">{policy.path}</span>}
          {policy?.exists === false && <span className="badge amber">Not found</span>}
          <span className="grow" />
          {policy?.htmlUrl && <button className="mini-btn" onClick={() => openExternal(policy.htmlUrl)}><ExternalLink size={12} /> GitHub</button>}
          <button className="icon-btn sm" title="Refresh policy" disabled={loading} onClick={() => void load()}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        {error && <div className="notice warn u-mb-8"><AlertTriangle size={14} /><span>{error}</span></div>}
        {loading && !policy && <Loading label="Loading security policy…" />}
        <div className="field-grid u-mb-8">
          <Field label="Policy path"><input className="input sm" value={path} onChange={(e) => setPath(e.target.value)} placeholder=".github/SECURITY.md" /></Field>
          <Field label="Commit message"><input className="input sm" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Update security policy" /></Field>
        </div>
        <textarea className="textarea monitor-mono u-fs-12" rows={14} value={content} onChange={(e) => setContent(e.target.value)} placeholder={'# Security Policy\n\n## Reporting a vulnerability\n...'} />
        <div className="row u-mt-8">
          <span className="field-hint grow">{policy?.exists ? 'Saving updates the existing policy file in the repository.' : 'Saving creates the policy file in the repository default branch.'}</span>
          <button className="btn primary" disabled={saving || !content.trim()} onClick={() => void save()}>{saving ? <Spinner size={13} /> : <Upload size={14} />} Save security policy</button>
        </div>
      </div>
    </div>
  );
}

// ======================= Discussions =======================

function DiscussionCommentCard({ c, onReply, onEdit, onDelete, onAnswer }: {
  c: RemoteDiscussionComment;
  onReply: (parentId: string) => void;
  onEdit: (c: RemoteDiscussionComment) => void;
  onDelete: (c: RemoteDiscussionComment) => void;
  onAnswer: (c: RemoteDiscussionComment, mark: boolean) => void;
}) {
  return (
    <div className="u-mb-6" style={{ borderTop: '1px solid var(--border-soft)', paddingTop: 8 }}>
      <div className="row wrap u-gap-6">
        <b>{c.author || 'unknown'}</b>
        {c.isAnswer && <span className="badge green"><Check size={10} /> answer</span>}
        {c.createdAt && <span className="field-hint">{relativeTime(c.createdAt)}</span>}
        <span className="grow" />
        {c.url && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(c.url)}><ExternalLink size={12} /></button>}
        <button className="mini-btn" onClick={() => onReply(c.id)}>Reply</button>
        <button className="mini-btn" onClick={() => onAnswer(c, !c.isAnswer)}>{c.isAnswer ? 'Unmark answer' : 'Mark as answer'}</button>
        <button title="Edit" className="mini-btn" onClick={() => onEdit(c)}><Pencil size={12} /></button>
        <button title="Delete" className="mini-btn danger" onClick={() => onDelete(c)}><Trash2 size={12} /></button>
      </div>
      <pre className="remote-file-content u-mt-4 u-mb-0">{c.body}</pre>
      {(c.replies ?? []).length > 0 && (
        <div className="u-ml-16 u-mt-6">
          {c.replies!.map((r) => (
            <div key={r.id} className="u-mb-4" style={{ borderLeft: '2px solid var(--border)', paddingLeft: 8 }}>
              <div className="row wrap u-gap-4"><b className="u-fs-12">{r.author || 'unknown'}</b>{r.createdAt && <span className="field-hint">{relativeTime(r.createdAt)}</span>}<span className="grow" /><button className="mini-btn" onClick={() => onReply(r.id)}>Reply</button><button title="Edit" className="mini-btn" onClick={() => onEdit(r)}><Pencil size={11} /></button><button title="Delete" className="mini-btn danger" onClick={() => onDelete(r)}><Trash2 size={11} /></button></div>
              <div className="u-fs-12 u-ws-pre-wrap u-mt-2">{r.body}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function GithubDiscussionsPanel({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [categories, setCategories] = useState<RemoteDiscussionCategory[]>([]);
  const [discussions, setDiscussions] = useState<RemoteDiscussion[]>([]);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<RemoteDiscussion | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [replyBody, setReplyBody] = useState('');
  const [replyToId, setReplyToId] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      const [cats, list] = await Promise.all([
        window.atlas.providers.invoke('listDiscussionCategories', { id, repoFullName: repo.fullName }),
        window.atlas.providers.invoke('listDiscussions', { id, repoFullName: repo.fullName, first: 50 }),
      ]);
      setCategories(cats); setDiscussions(list.items);
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  }, [id, repo.fullName]);
  useEffect(() => { void load(); }, [load]);

  const openDiscussion = async (d: RemoteDiscussion): Promise<void> => {
    setSelected(d); setDetailLoading(true); setReplyBody(''); setReplyToId('');
    try { setSelected(await window.atlas.providers.invoke('getDiscussion', { id, repoFullName: repo.fullName, discussionNumber: d.number })); }
    catch (err) { s.toast('error', 'Could not load discussion', errMsg(err)); } finally { setDetailLoading(false); }
  };
  const refreshSelected = async (number: number): Promise<void> => {
    try { setSelected(await window.atlas.providers.invoke('getDiscussion', { id, repoFullName: repo.fullName, discussionNumber: number })); } catch { /* ignore */ }
    await load();
  };

  const createDiscussion = async (): Promise<void> => {
    if (categories.length === 0) { s.toast('info', 'No discussion categories', 'Enable Discussions and create a category first.'); return; }
    const v = await s.openForm({
      title: 'Start a discussion', submitLabel: 'Create discussion', size: 'lg',
      fields: [
        { name: 'title', label: 'Title', required: true },
        { name: 'categoryId', label: 'Category', type: 'select', value: categories[0].id, options: categories.map((c) => ({ value: c.id, label: `${c.emoji || ''} ${c.name}`.trim() })) },
        { name: 'body', label: 'Body (Markdown)', type: 'textarea', rows: 6, required: true, wide: true },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('createDiscussion', { id, repoFullName: repo.fullName, title: String(values.title).trim(), body: String(values.body), categoryId: String(values.categoryId) });
      },
    }).catch((err) => { if (err) s.toast('error', 'Could not create discussion', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Discussion created', String(v.title)); await load(); }
  };

  const editDiscussion = async (d: RemoteDiscussion): Promise<void> => {
    const v = await s.openForm({
      title: `Edit discussion #${d.number}`, submitLabel: 'Save discussion', size: 'lg',
      fields: [
        { name: 'title', label: 'Title', required: true, value: d.title },
        { name: 'categoryId', label: 'Category', type: 'select', value: d.categoryId || categories[0]?.id || '', options: categories.map((c) => ({ value: c.id, label: `${c.emoji || ''} ${c.name}`.trim() })) },
        { name: 'body', label: 'Body', type: 'textarea', rows: 6, value: d.body ?? '', wide: true },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('updateDiscussion', { id, repoFullName: repo.fullName, discussionId: d.id, title: String(values.title).trim(), body: String(values.body), categoryId: String(values.categoryId) });
      },
    }).catch((err) => { if (err) s.toast('error', 'Could not update discussion', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Discussion updated'); await refreshSelected(d.number); }
  };

  const submitReply = async (): Promise<void> => {
    if (!selected || !replyBody.trim()) return;
    setBusy('reply');
    try {
      await window.atlas.providers.invoke('replyDiscussion', { id, repoFullName: repo.fullName, discussionNumber: selected.number, body: replyBody, replyToId: replyToId || undefined });
      setReplyBody(''); setReplyToId(''); s.toast('success', 'Reply posted'); await refreshSelected(selected.number);
    } catch (err) { s.toast('error', 'Reply failed', errMsg(err)); } finally { setBusy(''); }
  };

  const editComment = async (c: RemoteDiscussionComment): Promise<void> => {
    if (!selected) return;
    const v = await s.openForm({
      title: 'Edit discussion comment', submitLabel: 'Save comment', size: 'md',
      fields: [{ name: 'body', label: 'Comment', type: 'textarea', rows: 5, required: true, value: c.body }],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('updateDiscussionComment', { id, repoFullName: repo.fullName, commentId: c.id, body: String(values.body) });
      },
    }).catch((err) => { if (err) s.toast('error', 'Update failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Comment updated'); await refreshSelected(selected.number); }
  };
  const deleteComment = async (c: RemoteDiscussionComment): Promise<void> => {
    if (!selected) return;
    await s.confirmDialog({
      title: 'Delete discussion comment?', danger: true, confirmLabel: 'Delete comment', message: 'Deletes the comment and its replies from the discussion.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteDiscussionComment', { id, repoFullName: repo.fullName, commentId: c.id });
        s.toast('success', 'Comment deleted'); await refreshSelected(selected.number);
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };
  const answerComment = async (c: RemoteDiscussionComment, mark: boolean): Promise<void> => {
    if (!selected) return;
    try {
      await window.atlas.providers.invoke(mark ? 'markDiscussionCommentAsAnswer' : 'unmarkDiscussionCommentAsAnswer', { id, repoFullName: repo.fullName, commentId: c.id });
      s.toast('success', mark ? 'Marked as answer' : 'Answer unmarked'); await refreshSelected(selected.number);
    } catch (err) { s.toast('error', 'Answer update failed', errMsg(err)); }
  };
  const toggleLock = async (d: RemoteDiscussion): Promise<void> => {
    try {
      const res = await window.atlas.providers.invoke('setDiscussionLocked', { id, repoFullName: repo.fullName, discussionId: d.id, locked: !d.locked });
      s.toast('success', res.locked ? 'Discussion locked' : 'Discussion unlocked'); await refreshSelected(d.number);
    } catch (err) { s.toast('error', 'Lock update failed', errMsg(err)); }
  };
  const deleteDiscussion = async (d: RemoteDiscussion): Promise<void> => {
    await s.confirmDialog({
      title: `Delete discussion #${d.number}?`, danger: true, confirmLabel: 'Delete discussion', message: 'Permanently deletes this discussion and its comments.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteDiscussion', { id, repoFullName: repo.fullName, discussionId: d.id });
        s.toast('success', 'Discussion deleted'); setSelected(null); await load();
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };

  const visible = useMemo(() => categoryFilter ? discussions.filter((d) => d.categoryId === categoryFilter) : discussions, [discussions, categoryFilter]);

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-6">
          <h3 className="u-m-0"><CircleDot size={13} /> Discussions ({discussions.length})</h3>
          <span className="grow" />
          <button className="mini-btn accent" onClick={() => void createDiscussion()}><Plus size={12} /> New discussion</button>
          <button className="icon-btn sm" title="Refresh discussions" disabled={loading} onClick={() => void load()}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="row wrap u-gap-6">
          <button className={`mini-btn ${categoryFilter === '' ? 'accent' : ''}`} onClick={() => setCategoryFilter('')}>All</button>
          {categories.map((c) => <button key={c.id} className={`mini-btn ${categoryFilter === c.id ? 'accent' : ''}`} onClick={() => setCategoryFilter(c.id)}>{c.emoji} {c.name}</button>)}
        </div>
        {categories.length > 0 && <div className="field-hint u-mt-6">{categories.length} categories · {categories.map((c) => `${c.name}${c.isAnswerable ? ' (Q&A)' : ''}`).join(', ')}</div>}
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {selected && (
        <div className="detail-box">
          <div className="row wrap u-gap-6 u-mb-8">
            <CircleDot size={16} color="var(--accent)" />
            <div className="grow">
              <div className="row wrap u-gap-6">
                <b>{selected.title}</b><span className="badge">#{selected.number}</span>
                {selected.categoryName && <span className="badge purple">{selected.categoryEmoji} {selected.categoryName}</span>}
                {selected.isAnswered && <span className="badge green">answered</span>}
                {selected.locked && <span className="badge amber">locked</span>}
                {selected.state && <span className="badge">{selected.state}</span>}
              </div>
              <div className="field-hint u-mt-4">{selected.author ? `by ${selected.author} · ` : ''}{selected.createdAt ? relativeTime(selected.createdAt) : ''}{selected.upvoteCount !== undefined ? ` · ${selected.upvoteCount} upvotes` : ''}{selected.commentsCount !== undefined ? ` · ${selected.commentsCount} comments` : ''}</div>
            </div>
            {selected.url && <button className="mini-btn" onClick={() => openExternal(selected.url)}><ExternalLink size={12} /> GitHub</button>}
            <button className="icon-btn sm" title="Refresh discussion" onClick={() => void refreshSelected(selected.number)}><RefreshCw size={13} /></button>
            <button className="icon-btn sm" title="Close discussion detail" onClick={() => setSelected(null)}><X size={13} /></button>
          </div>
          {detailLoading && <Loading label="Loading discussion…" />}
          {selected.body && <pre className="remote-file-content u-mb-8">{selected.body}</pre>}
          <div className="row wrap u-gap-6 u-mb-8">
            <button className="mini-btn" onClick={() => void editDiscussion(selected)}><Pencil size={12} /> Edit discussion</button>
            <button className="mini-btn" onClick={() => void toggleLock(selected)}>{selected.locked ? 'Unlock conversation' : 'Lock conversation'}</button>
            <button className="mini-btn danger" onClick={() => void deleteDiscussion(selected)}><Trash2 size={12} /> Delete discussion</button>
          </div>
          <h4 className="u-fs-12 u-mb-6">Comments ({(selected.comments ?? []).length})</h4>
          {(selected.comments ?? []).length === 0 && <div className="field-hint u-mb-8">No comments yet. Start the discussion below.</div>}
          {(selected.comments ?? []).map((c) => (
            <DiscussionCommentCard key={c.id} c={c} onReply={(pid) => { setReplyToId(pid); setReplyBody(''); }} onEdit={(x) => void editComment(x)} onDelete={(x) => void deleteComment(x)} onAnswer={(x, m) => void answerComment(x, m)} />
          ))}
          <div className="stack sm u-mt-8">
            {replyToId && <div className="row u-gap-4"><span className="badge amber">Replying to comment</span><button className="mini-btn" onClick={() => setReplyToId('')}><X size={12} /> Cancel reply target</button></div>}
            <textarea className="textarea" rows={4} value={replyBody} onChange={(e) => setReplyBody(e.target.value)} placeholder="Write a reply… (Markdown supported)" />
            <div className="row"><span className="grow" /><button className="btn primary sm" disabled={!replyBody.trim() || busy === 'reply'} onClick={() => void submitReply()}>{busy === 'reply' ? <Spinner size={12} /> : <Play size={12} />} Post reply</button></div>
          </div>
        </div>
      )}
      {loading && discussions.length === 0 && <div className="detail-box"><Loading label="Loading discussions…" /></div>}
      {!loading && visible.length === 0 && !error && <div className="detail-box"><EmptyState icon={<CircleDot size={22} />} title="No discussions found" actions={<button className="btn sm" onClick={() => void createDiscussion()}><Plus size={13} /> Start a discussion</button>}>Enable GitHub Discussions for this repository and create a category to start conversations.</EmptyState></div>}
      {visible.map((d) => (
        <button key={d.id} className="detail-box u-w-100pct u-text-left u-cursor-pointer" style={{ background: selected?.id === d.id ? 'var(--bg-selected)' : undefined }} onClick={() => void openDiscussion(d)}>
          <div className="row wrap u-gap-6">
            <CircleDot size={15} color="var(--accent)" />
            <b className="grow">{d.title}</b>
            <span className="badge">#{d.number}</span>
            {d.categoryName && <span className="badge purple">{d.categoryEmoji} {d.categoryName}</span>}
            {d.isAnswered && <span className="badge green">answered</span>}
            {d.locked && <span className="badge amber">locked</span>}
          </div>
          <div className="row wrap u-gap-6 u-mt-4 field-hint u-fs-11-5">
            {d.author && <span>by {d.author}</span>}{d.createdAt && <span>{relativeTime(d.createdAt)}</span>}<span>{d.commentsCount ?? 0} comments</span><span>{d.upvoteCount ?? 0} upvotes</span>
            <span className="grow" /><ChevronRight size={13} />
          </div>
        </button>
      ))}
    </div>
  );
}

// ======================= Wiki =======================

export function GithubWikiPanel({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [pages, setPages] = useState<RemoteWikiPage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [oldTitle, setOldTitle] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadingPage, setLoadingPage] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try { setPages(await window.atlas.providers.invoke('listWikiPages', { id, repoFullName: repo.fullName })); }
    catch (err) { setError(errMsg(err)); setPages([]); } finally { setLoading(false); }
  }, [id, repo.fullName]);
  useEffect(() => { void load(); }, [load]);

  const open = async (pageTitle: string): Promise<void> => {
    setLoadingPage(true); setError('');
    try {
      const page = await window.atlas.providers.invoke('getWikiPage', { id, repoFullName: repo.fullName, title: pageTitle });
      setTitle(page.title); setOldTitle(page.title); setContent(page.content);
    } catch (err) { setError(errMsg(err)); } finally { setLoadingPage(false); }
  };
  const newPage = (): void => { setTitle(''); setOldTitle(''); setContent(''); setMessage(''); };
  const save = async (): Promise<void> => {
    if (!title.trim()) { setError('Wiki page title is required.'); return; }
    setSaving(true); setError('');
    try {
      const page = await window.atlas.providers.invoke('saveWikiPage', {
        id, repoFullName: repo.fullName, title: title.trim(), content, oldTitle: oldTitle || undefined, message: message.trim() || undefined,
      });
      s.toast('success', 'Wiki page saved', page.title);
      setOldTitle(page.title); setTitle(page.title); setMessage('');
      await load();
    } catch (err) { setError(errMsg(err)); } finally { setSaving(false); }
  };
  const del = async (): Promise<void> => {
    if (!oldTitle) return;
    await s.confirmDialog({
      title: `Delete wiki page ${oldTitle}?`, danger: true, confirmLabel: 'Delete page', message: 'Commits and pushes the deletion to the GitHub wiki repository.',
      onConfirm: async () => {
        const res = await window.atlas.providers.invoke('deleteWikiPage', { id, repoFullName: repo.fullName, title: oldTitle, message: message.trim() || undefined });
        s.toast('success', 'Wiki page deleted', res.message);
        newPage(); await load();
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <h3 className="u-m-0"><FileCode2 size={13} /> GitHub Wiki ({pages.length} pages)</h3>
          <span className="grow" />
          <button className="mini-btn accent" onClick={newPage}><Plus size={12} /> New page</button>
          <button className="icon-btn sm" title="Refresh wiki pages" disabled={loading} onClick={() => void load()}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        {error && <div className="notice warn u-mb-8"><AlertTriangle size={14} /><span>{error}</span></div>}
        {loading && pages.length === 0 && <Loading label="Cloning wiki repository…" />}
        {!loading && pages.length === 0 && !error && <div className="field-hint">No wiki pages found. Create a page below; GitHub creates the wiki repository on first save if Wiki is enabled.</div>}
        {pages.length > 0 && (
          <div className="row wrap u-gap-4">
            {pages.map((p) => (
              <button key={p.path} className={`mini-btn ${oldTitle === p.title ? 'accent' : ''}`} onClick={() => void open(p.title)} title={p.path}>
                <FileCode2 size={12} /> {p.title}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <h3 className="u-m-0">{oldTitle ? `Editing: ${oldTitle}` : 'New wiki page'}</h3>
          <span className="grow" />
          {oldTitle && <button className="mini-btn danger" onClick={() => void del()}><Trash2 size={12} /> Delete page</button>}
        </div>
        {loadingPage && <Loading label="Loading wiki page…" />}
        <div className="field-grid u-mb-8">
          <Field label="Page title (use / for subpages)" hint="Renaming the page moves it in the wiki repository."><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Home or Guide/Setup" /></Field>
          <Field label="Commit message (optional)"><input className="input" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Update wiki page" /></Field>
        </div>
        <textarea className="textarea monitor-mono u-fs-12" rows={16} value={content} onChange={(e) => setContent(e.target.value)} placeholder="Write Markdown wiki content…" />
        <div className="row u-mt-8">
          <span className="field-hint grow">Viewing and editing uses the repository's .wiki.git remote. Saving commits and pushes through git.</span>
          <button className="btn primary" disabled={saving || !title.trim()} onClick={() => void save()}>{saving ? <Spinner size={13} /> : <Check size={14} />} {oldTitle ? 'Save wiki page' : 'Create wiki page'}</button>
        </div>
      </div>
    </div>
  );
}

// ======================= Projects =======================

export function GithubProjectsPanel({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const defaultOwner = repo.fullName.split('/')[0] || repo.owner;
  const defaultRepo = repo.fullName.split('/')[1] || repo.name;
  const [ownerType, setOwnerType] = useState<'repo' | 'org' | 'user'>('repo');
  const [owner, setOwner] = useState(defaultOwner);
  const [repoName, setRepoName] = useState(defaultRepo);
  const [projects, setProjects] = useState<RemoteProject[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<RemoteProject | null>(null);
  const [items, setItems] = useState<RemoteProjectItem[]>([]);
  const [views, setViews] = useState<RemoteProjectView[]>([]);
  const [workflows, setWorkflows] = useState<RemoteProjectWorkflow[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('listProjects', { id, owner: owner.trim(), ownerType, repo: ownerType === 'repo' ? repoName.trim() : undefined, first: 50 });
      setProjects(res.items);
    } catch (err) { setError(errMsg(err)); setProjects([]); } finally { setLoading(false); }
  }, [id, owner, ownerType, repoName]);
  useEffect(() => { void load(); }, [load]);

  const openProject = async (p: RemoteProject): Promise<void> => {
    setSelected(p); setItems([]); setViews([]); setWorkflows([]); setDetailLoading(true); setDetailError('');
    try {
      const [proj, itemRes, viewRes, wfRes] = await Promise.all([
        window.atlas.providers.invoke('getProject', { id, projectId: p.id }),
        window.atlas.providers.invoke('listProjectItems', { id, projectId: p.id, first: 50 }),
        window.atlas.providers.invoke('listProjectViews', { id, projectId: p.id }),
        window.atlas.providers.invoke('listProjectWorkflows', { id, projectId: p.id }),
      ]);
      setSelected(proj); setItems(itemRes.items); setViews(viewRes.items); setWorkflows(wfRes.items);
    } catch (err) { setDetailError(errMsg(err)); } finally { setDetailLoading(false); }
  };

  const refreshDetail = async (p: RemoteProject): Promise<void> => { await openProject(p); await load(); };

  const createProject = async (): Promise<void> => {
    const v = await s.openForm({
      title: 'Create project', submitLabel: 'Create project', size: 'md',
      description: 'Creates a GitHub Projects v2 board. Views and fields can be configured after creation.',
      fields: [
        { name: 'owner', label: 'Owner', required: true, value: owner.trim() },
        { name: 'ownerType', label: 'Owner type', type: 'select', value: ownerType, options: [{ value: 'repo', label: 'Repository' }, { value: 'org', label: 'Organization' }, { value: 'user', label: 'User' }] },
        { name: 'repo', label: 'Repository name (repo owner only)', value: repoName.trim() },
        { name: 'title', label: 'Project title', required: true, placeholder: 'Roadmap' },
        { name: 'shortDescription', label: 'Short description', type: 'textarea', rows: 2 },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('createProject', {
          id, owner: String(values.owner).trim(), ownerType: String(values.ownerType) as 'repo' | 'org' | 'user',
          repo: String(values.repo).trim() || undefined, title: String(values.title).trim(), shortDescription: String(values.shortDescription).trim() || undefined,
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Create project failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Project created', String(v.title)); await load(); }
  };

  const editProject = async (p: RemoteProject): Promise<void> => {
    const v = await s.openForm({
      title: `Edit project ${p.title}`, submitLabel: 'Save project', size: 'md',
      fields: [
        { name: 'title', label: 'Title', required: true, value: p.title },
        { name: 'shortDescription', label: 'Short description', type: 'textarea', rows: 2, value: p.shortDescription ?? '' },
        { name: 'readme', label: 'README', type: 'textarea', rows: 4, value: p.readme ?? '' },
        { name: 'closed', label: 'Close project', type: 'checkbox', value: Boolean(p.closed) },
        { name: 'public', label: 'Public project', type: 'checkbox', value: Boolean(p.public) },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('updateProject', {
          id, projectId: p.id, title: String(values.title).trim(), shortDescription: String(values.shortDescription), readme: String(values.readme),
          closed: Boolean(values.closed), public: Boolean(values.public),
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Update project failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Project updated', String(v.title)); await refreshDetail({ ...p, title: String(v.title), shortDescription: String(v.shortDescription), readme: String(v.readme), closed: Boolean(v.closed), public: Boolean(v.public) }); }
  };

  const deleteProject = async (p: RemoteProject): Promise<void> => {
    await s.confirmDialog({
      title: `Delete project ${p.title}?`, danger: true, confirmLabel: 'Delete project', message: 'Deletes the GitHub Projects v2 project. Issues and pull requests remain in their repositories.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteProject', { id, projectId: p.id });
        s.toast('success', 'Project deleted', p.title); setSelected(null); await load();
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete project failed', errMsg(err)); });
  };

  const addItem = async (p: RemoteProject): Promise<void> => {
    const v = await s.openForm({
      title: `Add item to ${p.title}`, submitLabel: 'Add item', size: 'sm',
      description: 'Paste an issue or pull request node id (for example I_kwDO... or PR_kwDO...). Existing issue/PR nodes can also be added from their detail views.',
      fields: [{ name: 'contentId', label: 'Content node id', required: true, placeholder: 'I_kwDO...' }],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('addProjectItem', { id, projectId: p.id, contentId: String(values.contentId).trim() });
      },
    }).catch((err) => { if (err) s.toast('error', 'Add item failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Item added to project'); await refreshDetail(p); }
  };
  const removeItem = async (p: RemoteProject, item: RemoteProjectItem): Promise<void> => {
    await s.confirmDialog({
      title: `Remove ${item.title || `item ${item.id}`} from ${p.title}?`, danger: true, confirmLabel: 'Remove from project', message: 'Removes the item from the project without deleting the issue or pull request.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('removeProjectItem', { id, projectId: p.id, itemId: item.id });
        s.toast('success', 'Item removed'); await refreshDetail(p);
      },
    }).catch((err) => { if (err) s.toast('error', 'Remove item failed', errMsg(err)); });
  };
  const setField = async (p: RemoteProject, item: RemoteProjectItem): Promise<void> => {
    const fields = p.fields ?? [];
    if (fields.length === 0) { s.toast('info', 'No project fields', 'Create or refresh fields for this project first.'); return; }
    const v = await s.openForm({
      title: `Set field on ${item.title || item.id}`, submitLabel: 'Update field', size: 'md',
      fields: [
        { name: 'fieldId', label: 'Field', type: 'select', value: fields[0].id, options: fields.map((f) => ({ value: f.id, label: `${f.name}${f.dataType ? ` (${f.dataType})` : ''}` })) },
        { name: 'valueType', label: 'Value type', type: 'select', value: 'text', options: [
          { value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }, { value: 'date', label: 'Date' }, { value: 'singleSelectOptionId', label: 'Single select option id' }, { value: 'iterationId', label: 'Iteration id' },
        ] },
        { name: 'value', label: 'Value', required: true, placeholder: 'Value, option id or date' },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('setProjectItemField', {
          id, projectId: p.id, itemId: item.id, fieldId: String(values.fieldId),
          valueType: String(values.valueType) as 'text' | 'number' | 'date' | 'singleSelectOptionId' | 'iterationId',
          value: String(values.valueType) === 'number' ? Number(values.value) : String(values.value),
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Update field failed', errMsg(err)); return null; });
    if (v) { s.toast('success', 'Project field updated'); await refreshDetail(p); }
  };

  const saveView = async (p: RemoteProject, existing?: RemoteProjectView): Promise<void> => {
    const v = await s.openForm({
      title: existing ? `Edit view ${existing.name || existing.id}` : `New view on ${p.title}`, submitLabel: existing ? 'Save view' : 'Create view', size: 'md',
      fields: [
        { name: 'name', label: 'View name', required: true, value: existing?.name ?? '' },
        { name: 'layout', label: 'Layout', type: 'select', value: existing?.layout ?? 'TABLE', options: ['TABLE', 'BOARD', 'ROADMAP'].map((x) => ({ value: x, label: x })) },
        { name: 'filter', label: 'Filter', value: existing?.filter ?? '', placeholder: 'is:open' },
      ],
      onSubmit: async (values) => {
        if (existing) {
          await window.atlas.providers.invoke('updateProjectView', { id, viewId: existing.id, name: String(values.name).trim(), layout: String(values.layout), filter: String(values.filter) });
        } else {
          await window.atlas.providers.invoke('createProjectView', { id, projectId: p.id, name: String(values.name).trim(), layout: String(values.layout), filter: String(values.filter) });
        }
      },
    }).catch((err) => { if (err) s.toast('error', 'Save view failed', errMsg(err)); return null; });
    if (v) { s.toast('success', existing ? 'View updated' : 'View created', String(v.name)); await refreshDetail(p); }
  };
  const deleteView = async (p: RemoteProject, view: RemoteProjectView): Promise<void> => {
    await s.confirmDialog({
      title: `Delete view ${view.name || view.id}?`, danger: true, confirmLabel: 'Delete view', message: 'Deletes the saved project view. Items and fields are unaffected.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteProjectView', { id, viewId: view.id });
        s.toast('success', 'View deleted'); await refreshDetail(p);
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete view failed', errMsg(err)); });
  };
  const deleteWorkflow = async (p: RemoteProject, wf: RemoteProjectWorkflow): Promise<void> => {
    await s.confirmDialog({
      title: `Delete automation workflow ${wf.name}?`, danger: true, confirmLabel: 'Delete workflow', message: 'GitHub GraphQL only exposes deleting Projects v2 workflows. Built-in workflows cannot be enabled or recreated through the API; configure them in the GitHub web UI.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteProjectWorkflow', { id, workflowId: wf.id });
        s.toast('success', 'Project workflow deleted', wf.name); await refreshDetail(p);
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete workflow failed', errMsg(err)); });
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <h3 className="u-m-0"><Layers size={13} /> GitHub Projects</h3>
          <span className="grow" />
          <button className="mini-btn accent" onClick={() => void createProject()}><Plus size={12} /> New project</button>
          <button className="icon-btn sm" title="Refresh projects" disabled={loading} onClick={() => void load()}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="row wrap u-gap-6">
          <Field label="Owner type"><select className="select sm" value={ownerType} onChange={(e) => setOwnerType(e.target.value as 'repo' | 'org' | 'user')}><option value="repo">Repository</option><option value="org">Organization</option><option value="user">User</option></select></Field>
          <Field label="Owner"><input className="input sm u-w-250" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="org or user" /></Field>
          {ownerType === 'repo' && <Field label="Repository"><input className="input sm u-w-250" value={repoName} onChange={(e) => setRepoName(e.target.value)} placeholder="repo" /></Field>}
          <button className="btn sm u-mt-18" onClick={() => void load()}><Search size={13} /> Load projects</button>
        </div>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {selected && (
        <div className="detail-box">
          <div className="row wrap u-gap-6 u-mb-8">
            <Layers size={16} color="var(--accent)" />
            <div className="grow">
              <div className="row wrap u-gap-6"><b>{selected.title}</b><span className="badge">#{selected.number}</span>{selected.closed && <span className="badge amber">closed</span>}{selected.public && <span className="badge green">public</span>}{selected.owner && <span className="badge blue">{selected.ownerType || 'owner'}: {selected.owner}</span>}</div>
              {selected.shortDescription && <div className="field-hint u-mt-4">{selected.shortDescription}</div>}
            </div>
            {selected.url && <button className="mini-btn" onClick={() => openExternal(selected.url)}><ExternalLink size={12} /> GitHub</button>}
            <button className="mini-btn" onClick={() => void editProject(selected)}><Pencil size={12} /> Edit</button>
            <button className="mini-btn danger" onClick={() => void deleteProject(selected)}><Trash2 size={12} /> Delete</button>
            <button className="icon-btn sm" title="Refresh project" onClick={() => void openProject(selected)}><RefreshCw size={13} className={detailLoading ? 'spin' : ''} /></button>
            <button className="icon-btn sm" title="Close project detail" onClick={() => setSelected(null)}><X size={13} /></button>
          </div>
          {detailError && <div className="notice warn u-mb-6"><AlertTriangle size={14} /><span>{detailError}</span></div>}
          {detailLoading && items.length === 0 && <Loading label="Loading project items, views and workflows…" />}

          {views.length > 0 && (
            <div className="pr-inline-card u-mb-8">
              <div className="row u-mb-6"><b className="u-fs-12">Views & boards ({views.length})</b><span className="grow" /><button className="mini-btn accent" onClick={() => void saveView(selected)}><Plus size={12} /> New view</button></div>
              <div className="row wrap u-gap-6">
                {views.map((v) => (
                  <div key={v.id} className="pr-inline-card">
                    <div className="row wrap u-gap-4">
                      <span className="badge blue">{v.layout || 'TABLE'}</span><b>{v.name || `View ${v.id}`}</b>
                      {v.number !== undefined && <span className="badge">#{v.number}</span>}
                      <span className="grow" />
                      <button title="Edit" className="mini-btn" onClick={() => void saveView(selected, v)}><Pencil size={11} /></button>
                      <button title="Delete" className="mini-btn danger" onClick={() => void deleteView(selected, v)}><Trash2 size={11} /></button>
                    </div>
                    {v.filter && <div className="field-hint u-mt-4">filter: <code>{v.filter}</code></div>}
                    {(v.fields ?? []).length > 0 && <div className="row wrap u-gap-4 u-mt-4">{(v.fields ?? []).map((f) => <span key={f} className="badge">{f}</span>)}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="row u-mb-6"><b className="u-fs-12">Items ({items.length})</b><span className="grow" /><button className="mini-btn accent" onClick={() => void addItem(selected)}><Plus size={12} /> Add item</button></div>
          {items.length === 0 && <div className="field-hint u-mb-8">No items on this project. Add an issue or PR by node id, or from an issue/PR detail view.</div>}
          {items.map((item) => (
            <div key={item.id} className="pr-inline-card u-mb-6">
              <div className="row wrap u-gap-6">
                {item.contentType && <span className="badge purple">{item.contentType}</span>}
                <b>{item.title || `Item ${item.id}`}</b>
                {item.number !== undefined && <span className="badge">#{item.number}</span>}
                {item.state && <span className={`badge ${item.state === 'OPEN' ? 'green' : ''}`}>{item.state}</span>}
                {item.repoFullName && <span className="badge">{item.repoFullName}</span>}
                <span className="grow" />
                {item.url && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(item.url)}><ExternalLink size={12} /></button>}
                <button className="mini-btn" onClick={() => void setField(selected, item)}><Pencil size={12} /> Set field</button>
                <button title="Delete" className="mini-btn danger" onClick={() => void removeItem(selected, item)}><Trash2 size={12} /></button>
              </div>
              {item.body && <div className="field-hint u-mt-4">{item.body}</div>}
              {Object.keys(item.fieldValues).length > 0 && (
                <div className="row wrap u-gap-4 u-mt-6">
                  {Object.entries(item.fieldValues).map(([k, val]) => <span key={k} className="badge blue">{k}: {typeof val === 'object' ? JSON.stringify(val) : String(val)}</span>)}
                </div>
              )}
            </div>
          ))}

          <div className="pr-inline-card">
            <div className="row u-mb-6"><b className="u-fs-12">Automation workflows ({workflows.length})</b></div>
            <div className="field-hint u-mb-6">Projects v2 exposes built-in automation workflows through GraphQL for listing and deletion only. GitHub does not provide an API to create or enable workflows; enable them in the project web UI.</div>
            {workflows.length === 0 && <div className="field-hint">No workflows reported for this project.</div>}
            {workflows.map((wf) => (
              <div key={wf.id} className="list-row">
                <Play size={13} color="var(--accent)" />
                <div className="lrm"><div className="lrt">{wf.name} {wf.number !== undefined && <span className="badge">#{wf.number}</span>} <span className={`badge ${wf.enabled ? 'green' : ''}`}>{wf.enabled ? 'enabled' : 'disabled'}</span></div>{wf.updatedAt && <div className="lrs">Updated {relativeTime(wf.updatedAt)}</div>}</div>
                <button className="mini-btn danger" onClick={() => void deleteWorkflow(selected, wf)}><Trash2 size={12} /> Delete</button>
              </div>
            ))}
          </div>
        </div>
      )}
      {loading && projects.length === 0 && <div className="detail-box"><Loading label="Loading projects…" /></div>}
      {!loading && projects.length === 0 && !error && <div className="detail-box"><EmptyState icon={<Layers size={22} />} title="No projects found" actions={<button className="btn sm" onClick={() => void createProject()}><Plus size={13} /> Create project</button>}>Create a Projects v2 board for this repository, organization or user.</EmptyState></div>}
      {projects.map((p) => (
        <button key={p.id} className="detail-box u-w-100pct u-text-left u-cursor-pointer" style={{ background: selected?.id === p.id ? 'var(--bg-selected)' : undefined }} onClick={() => void openProject(p)}>
          <div className="row wrap u-gap-6">
            <Layers size={15} color="var(--accent)" /><b className="grow">{p.title}</b><span className="badge">#{p.number}</span>
            {p.owner && <span className="badge blue">{p.ownerType || 'owner'}: {p.owner}</span>}
            {p.closed && <span className="badge amber">closed</span>}{p.public && <span className="badge green">public</span>}
          </div>
          <div className="row wrap u-gap-6 u-mt-4 field-hint u-fs-11-5">
            {p.shortDescription && <span>{p.shortDescription}</span>}
            {p.itemsCount !== undefined && <span>{p.itemsCount} items</span>}
            {p.viewsCount !== undefined && <span>{p.viewsCount} views</span>}
            {p.updatedAt && <span>updated {relativeTime(p.updatedAt)}</span>}
            <span className="grow" /><ChevronRight size={13} />
          </div>
        </button>
      ))}
    </div>
  );
}
