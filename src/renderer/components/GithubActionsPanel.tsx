import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronRight,
  CircleDot,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Layers,
  Lock,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  ShieldCheck,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp, type DialogField } from '../store';
import type {
  RemoteArtifact, RemoteCache, RemoteCheckAnnotation, RemoteDeployment, RemoteDeploymentStatus, RemotePackage,
  RemotePackageVersion, RemotePendingDeployment, RemoteRepositoryInfo, RemoteRunner, RemoteRunnerToken, RemoteSecret,
  RemoteTestReport, RemoteVariable, RemoteWorkflow, RemoteWorkflowFile, RemoteWorkflowJob, RemoteWorkflowRun,
} from '../../shared/types';
import { EmptyState, Field, Spinner, StatusPill } from './ui';
import { formatDate, relativeTime } from '../utils/format';

function errMsg(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { message?: string; stderr?: string };
    return `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.trim().split('\n').slice(0, 5).join('\n')}` : ''}`;
  }
  return String(err);
}

function fmtBytes(n: number | undefined): string {
  const v = n ?? 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / 1024 / 1024).toFixed(2)} MB`;
}

function openExternal(url: string | undefined): void {
  if (!url) return;
  void window.atlas.app.openExternalUrl(url).catch(() => undefined);
}

function Loading({ label }: { label: string }) {
  return <div className="row u-p-12"><Spinner size={15} /> {label}</div>;
}

function fieldForWorkflowInput(input: { name: string; description?: string; required?: boolean; default?: string; type?: string; options?: string[] }): DialogField {
  const hint = input.description || '';
  const value = input.default ?? '';
  if (input.type === 'choice' && input.options && input.options.length > 0) {
    return {
      name: `in_${input.name}`, label: input.name, type: 'select', value: input.options.includes(value) ? value : input.options[0],
      options: input.options.map((o) => ({ value: o, label: o })), hint, required: input.required,
    };
  }
  if (input.type === 'boolean') {
    return { name: `in_${input.name}`, label: `${input.name}${input.description ? ` — ${input.description}` : ''}`, type: 'checkbox', value: value.toLowerCase() === 'true' };
  }
  if (input.type === 'number') {
    return { name: `in_${input.name}`, label: input.name, type: 'number', value: Number(value) || 0, hint, required: input.required };
  }
  return { name: `in_${input.name}`, label: input.name, value, placeholder: input.required ? 'Required' : 'Optional', hint, required: input.required };
}

function WorkflowsSection({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [workflows, setWorkflows] = useState<RemoteWorkflow[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [fileView, setFileView] = useState<RemoteWorkflowFile | null>(null);
  const [fileLoading, setFileLoading] = useState(false);

  const load = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    if (append) setLoadingMore(true); else setLoading(true);
    setError('');
    try {
      const res = await window.atlas.providers.invoke('listWorkflows', { id, repoFullName: repo.fullName, page: pageArg, perPage: 30 });
      setWorkflows((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.id === x.id))] : res.items);
      setPage(res.page || pageArg);
      setHasMore(Boolean(res.hasMore));
      setTotal(res.total);
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); setLoadingMore(false); }
  }, [id, repo.fullName]);

  useEffect(() => { void load(1, false); }, [load]);

  const viewFile = async (workflow: RemoteWorkflow): Promise<void> => {
    setFileLoading(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('getWorkflowFile', { id, repoFullName: repo.fullName, workflowId: workflow.id });
      setFileView(res);
    } catch (err) { setError(errMsg(err)); } finally { setFileLoading(false); }
  };

  const dispatch = async (workflow: RemoteWorkflow): Promise<void> => {
    let file: RemoteWorkflowFile | null = null;
    try {
      file = await window.atlas.providers.invoke('getWorkflowFile', { id, repoFullName: repo.fullName, workflowId: workflow.id });
    } catch (err) {
      s.toast('error', 'Could not read workflow inputs', errMsg(err));
      return;
    }
    const parsed = file.dispatchInputs ?? [];
    const dynamicFields = parsed.map(fieldForWorkflowInput);
    const fields: DialogField[] = [
      { name: 'ref', label: 'Branch or tag ref', required: true, value: repo.defaultBranch ?? 'main', placeholder: repo.defaultBranch ?? 'main' },
      ...dynamicFields,
      { name: 'extraInputs', label: 'Additional inputs (JSON object, optional)', type: 'textarea', rows: 2, value: '{}', placeholder: '{"environment":"staging"}' },
    ];
    const v = await s.openForm({
      title: `Dispatch workflow: ${workflow.name}`, submitLabel: 'Run workflow', size: 'lg',
      description: parsed.length
        ? `Inputs discovered from ${file.path}. Fill the workflow inputs and choose a ref.`
        : `No workflow_dispatch inputs were detected in ${file.path}. Provide any inputs as JSON if required.`,
      fields,
      validate: (values) => {
        if (!String(values.ref).trim()) return 'A branch or tag ref is required.';
        try {
          const extra = JSON.parse(String(values.extraInputs || '{}'));
          if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return 'Additional inputs must be a JSON object.';
        } catch { return 'Additional inputs must be valid JSON.'; }
        return null;
      },
      onSubmit: async (values) => {
        const inputs: Record<string, string> = {};
        for (const input of parsed) {
          const key = `in_${input.name}`;
          const raw = values[key];
          if (input.type === 'boolean') inputs[input.name] = raw ? 'true' : 'false';
          else {
            const text = String(raw ?? '');
            if (text !== '' || input.required || input.default !== undefined) inputs[input.name] = text;
          }
        }
        const extraRaw = String(values.extraInputs || '{}').trim();
        if (extraRaw && extraRaw !== '{}') {
          const extra = JSON.parse(extraRaw) as Record<string, unknown>;
          for (const [k, val] of Object.entries(extra)) inputs[k] = typeof val === 'string' ? val : JSON.stringify(val);
        }
        await window.atlas.providers.invoke('dispatchWorkflow', {
          id, repoFullName: repo.fullName, workflowId: workflow.id, ref: String(values.ref).trim(), inputs,
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Dispatch failed', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', 'Workflow dispatched', `${workflow.name} on ${String(v.ref)}`);
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <h3 className="u-m-0"><Play size={13} /> Workflows {total !== undefined ? `(${total})` : ''}</h3>
          <span className="grow" />
          <button className="icon-btn sm" title="Refresh workflows" disabled={loading} onClick={() => void load(1, false)}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="field-hint u-mt-6">Workflows live in <code>.github/workflows</code>. View the YAML, inspect detected <code>workflow_dispatch</code> inputs and trigger runs by branch or tag.</div>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {loading && workflows.length === 0 && <div className="detail-box"><Loading label="Loading workflows…" /></div>}
      {!loading && workflows.length === 0 && !error && <div className="detail-box"><EmptyState icon={<Play size={22} />} title="No workflows found">Add a workflow YAML under <code>.github/workflows/</code> to see it here.</EmptyState></div>}
      {workflows.map((w) => (
        <div key={w.id} className="detail-box">
          <div className="row wrap u-gap-6">
            <Play size={15} color="var(--accent)" />
            <div className="grow">
              <div className="row wrap u-gap-6">
                <b>{w.name || `Workflow ${w.id}`}</b>
                <span className={`badge ${w.state === 'active' ? 'green' : w.state === 'disabled_manually' || w.state === 'disabled_inactivity' ? 'amber' : ''}`}>{w.state || 'unknown'}</span>
                <span className="mono u-fs-11 dim">{w.path}</span>
              </div>
              {w.updatedAt && <div className="field-hint u-mt-4">Updated {relativeTime(w.updatedAt)}</div>}
            </div>
            <button className="mini-btn" onClick={() => void viewFile(w)}><FileCode2 size={12} /> {fileLoading ? 'Loading…' : 'View file'}</button>
            <button className="mini-btn accent" onClick={() => void dispatch(w)}><Play size={12} /> Dispatch</button>
            {w.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(w.htmlUrl)}><ExternalLink size={12} /></button>}
          </div>
        </div>
      ))}
      {hasMore && <div className="row"><button className="btn sm" disabled={loadingMore} onClick={() => void load(page + 1, true)}>{loadingMore ? <Spinner size={12} /> : <Download size={12} />} Load more workflows</button></div>}
      {fileView && (
        <div className="remote-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setFileView(null); }}>
          <div className="remote-modal-card">
            <div className="row wrap u-gap-6 u-mb-8">
              <FileCode2 size={16} color="var(--accent)" />
              <b className="mono">{fileView.path}</b>
              {fileView.sha && <span className="badge">{fileView.sha.slice(0, 8)}</span>}
              <span className="grow" />
              {fileView.htmlUrl && <button className="mini-btn" onClick={() => openExternal(fileView.htmlUrl)}><ExternalLink size={12} /> Open on GitHub</button>}
              <button title="Close details" className="icon-btn sm" onClick={() => setFileView(null)}><X size={14} /></button>
            </div>
            {fileView.dispatchInputs && fileView.dispatchInputs.length > 0 && (
              <div className="notice info u-mb-8">
                <Play size={14} />
                <span>Detected <b>{fileView.dispatchInputs.length}</b> <code>workflow_dispatch</code> input{fileView.dispatchInputs.length === 1 ? '' : 's'}: {fileView.dispatchInputs.map((i) => `${i.name} (${i.type}${i.required ? ', required' : ''})`).join(', ')}</span>
              </div>
            )}
            <pre className="remote-file-content mono u-m-0" style={{ maxHeight: '60vh' }}>{fileView.content}</pre>
          </div>
        </div>
      )}
    </div>
  );
}

function RunsSection({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [workflows, setWorkflows] = useState<RemoteWorkflow[]>([]);
  const [workflowId, setWorkflowId] = useState('');
  const [branch, setBranch] = useState('');
  const [event, setEvent] = useState('');
  const [status, setStatus] = useState('');
  const [actor, setActor] = useState('');
  const [runs, setRuns] = useState<RemoteWorkflowRun[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0);

  const [selectedRun, setSelectedRun] = useState<RemoteWorkflowRun | null>(null);
  const [jobs, setJobs] = useState<RemoteWorkflowJob[]>([]);
  const [pending, setPending] = useState<RemotePendingDeployment[]>([]);
  const [runArtifacts, setRunArtifacts] = useState<RemoteArtifact[]>([]);
  const [reports, setReports] = useState<RemoteTestReport[] | null>(null);
  const [reportAnnotations, setReportAnnotations] = useState<Record<string, RemoteCheckAnnotation[]>>({});
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [logsJobId, setLogsJobId] = useState('');
  const [logsContent, setLogsContent] = useState('');
  const [logsLive, setLogsLive] = useState(false);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState('');
  const [logsFetchedAt, setLogsFetchedAt] = useState('');

  useEffect(() => {
    let cancelled = false;
    window.atlas.providers.invoke('listWorkflows', { id, repoFullName: repo.fullName, perPage: 100 })
      .then((res) => { if (!cancelled) setWorkflows(res.items); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [id, repo.fullName]);

  const loadRuns = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    const mySeq = ++seq.current;
    if (append) setLoadingMore(true); else { setLoading(true); setRuns([]); setSelectedRun(null); }
    setError('');
    try {
      const res = await window.atlas.providers.invoke('listWorkflowRuns', {
        id, repoFullName: repo.fullName, workflowId: workflowId || undefined,
        branch: branch.trim() || undefined, event: event.trim() || undefined,
        status: status || undefined, actor: actor.trim() || undefined, page: pageArg, perPage: 25,
      });
      if (mySeq !== seq.current) return;
      setRuns((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.id === x.id))] : res.items);
      setPage(res.page || pageArg);
      setHasMore(Boolean(res.hasMore));
      setTotal(res.total);
    } catch (err) { if (mySeq === seq.current) setError(errMsg(err)); } finally {
      if (mySeq === seq.current) { setLoading(false); setLoadingMore(false); }
    }
  }, [id, repo.fullName, workflowId, branch, event, status, actor]);

  useEffect(() => { void loadRuns(1, false); }, [loadRuns]);

  const loadRunDetail = useCallback(async (run: RemoteWorkflowRun, silent = false): Promise<void> => {
    if (!silent) setDetailLoading(true);
    setDetailError('');
    try {
      const results = await Promise.allSettled([
        window.atlas.providers.invoke('getWorkflowRun', { id, repoFullName: repo.fullName, runId: run.id }),
        window.atlas.providers.invoke('listWorkflowRunJobs', { id, repoFullName: repo.fullName, runId: run.id, perPage: 100 }),
        window.atlas.providers.invoke('listPendingDeployments', { id, repoFullName: repo.fullName, runId: run.id }),
        window.atlas.providers.invoke('listWorkflowArtifacts', { id, repoFullName: repo.fullName, runId: run.id, perPage: 100 }),
      ]);
      if (results[0].status === 'fulfilled') setSelectedRun(results[0].value);
      else setSelectedRun(run);
      if (results[1].status === 'fulfilled') setJobs(results[1].value.items);
      if (results[2].status === 'fulfilled') setPending(results[2].value);
      if (results[3].status === 'fulfilled') setRunArtifacts(results[3].value.items);
      const errs = results.filter((r) => r.status === 'rejected').map((r) => errMsg((r as PromiseRejectedResult).reason));
      if (results[0].status === 'rejected' && errs.length) setDetailError(errs[0]);
    } finally { setDetailLoading(false); }
  }, [id, repo.fullName]);

  const pickRun = (run: RemoteWorkflowRun): void => {
    setSelectedRun(run); setJobs([]); setPending([]); setRunArtifacts([]); setReports(null); setReportAnnotations({});
    setLogsJobId(''); setLogsContent(''); setLogsLive(false); setLogsError('');
    void loadRunDetail(run);
  };

  const loadJobLogs = useCallback(async (jobId: string, live: boolean): Promise<void> => {
    setLogsJobId(jobId); setLogsLive(live); setLogsLoading(true); setLogsError('');
    try {
      const res = await window.atlas.providers.invoke('getWorkflowJobLogs', { id, repoFullName: repo.fullName, jobId });
      setLogsContent(res.content || '');
      setLogsFetchedAt(res.fetchedAt || new Date().toISOString());
      if (live) {
        const job = jobs.find((j) => j.id === jobId);
        if (job && job.status === 'completed') setLogsLive(false);
      }
    } catch (err) { setLogsError(errMsg(err)); } finally { setLogsLoading(false); }
  }, [id, repo.fullName, jobs]);

  useEffect(() => {
    if (!logsJobId || !logsLive) return;
    const timer = window.setInterval(() => { void loadJobLogs(logsJobId, true); }, 3000);
    return () => window.clearInterval(timer);
  }, [logsJobId, logsLive, loadJobLogs]);

  const runAction = async (label: string, action: () => Promise<unknown>, okMessage: string): Promise<void> => {
    setBusyAction(label);
    try {
      await action();
      s.toast('success', okMessage);
      if (selectedRun) await loadRunDetail(selectedRun, true);
    } catch (err) { s.toast('error', `${label} failed`, errMsg(err)); } finally { setBusyAction(''); }
  };

  const approvePending = async (p: RemotePendingDeployment, state: 'approved' | 'rejected'): Promise<void> => {
    if (!selectedRun) return;
    const v = await s.openForm({
      title: `${state === 'approved' ? 'Approve' : 'Reject'} deployment to ${p.environmentName || `environment ${p.environmentId}`}`,
      submitLabel: state === 'approved' ? 'Approve deployment' : 'Reject deployment', size: 'sm', danger: state === 'rejected',
      description: 'Reviews the pending environment deployment for this workflow run.',
      fields: [{ name: 'comment', label: 'Comment (optional)', type: 'textarea', rows: 2 }],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('reviewPendingDeployments', {
          id, repoFullName: repo.fullName, runId: selectedRun.id,
          environmentIds: [p.environmentId], state, comment: String(values.comment).trim() || undefined,
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Review failed', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', state === 'approved' ? 'Deployment approved' : 'Deployment rejected', p.environmentName || '');
    await loadRunDetail(selectedRun, true);
  };

  const loadReports = async (): Promise<void> => {
    if (!selectedRun) return;
    try {
      const res = await window.atlas.providers.invoke('listTestReports', { id, repoFullName: repo.fullName, runId: selectedRun.id, perPage: 50 });
      setReports(res.items);
    } catch (err) { s.toast('error', 'Could not load test reports', errMsg(err)); }
  };

  const loadAnnotations = async (checkId: string): Promise<void> => {
    try {
      const anns = await window.atlas.providers.invoke('listCheckRunAnnotations', { id, repoFullName: repo.fullName, checkRunId: checkId });
      setReportAnnotations((prev) => ({ ...prev, [checkId]: anns }));
    } catch (err) { s.toast('error', 'Could not load annotations', errMsg(err)); }
  };

  const deleteRunArtifact = async (a: RemoteArtifact): Promise<void> => {
    if (!selectedRun) return;
    await s.confirmDialog({
      title: `Delete artifact ${a.name}?`, danger: true, confirmLabel: 'Delete artifact', message: 'Deletes this workflow run artifact from GitHub.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteWorkflowArtifact', { id, repoFullName: repo.fullName, artifactId: a.id });
        s.toast('success', 'Artifact deleted', a.name);
        await loadRunDetail(selectedRun, true);
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };

  const liveLogJob = jobs.find((j) => j.id === logsJobId);

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <h3 className="u-m-0"><Play size={13} /> Workflow runs {total !== undefined ? `(${total})` : ''}</h3>
          <span className="grow" />
          <button className="icon-btn sm" title="Refresh runs" disabled={loading} onClick={() => void loadRuns(1, false)}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="field-grid u-mt-8">
          <Field label="Workflow">
            <select className="select sm" value={workflowId} onChange={(e) => setWorkflowId(e.target.value)}>
              <option value="">All workflows</option>
              {workflows.map((w) => <option key={w.id} value={w.id}>{w.name || w.path}</option>)}
            </select>
          </Field>
          <Field label="Branch"><input className="input sm" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" onKeyDown={(e) => { if (e.key === 'Enter') void loadRuns(1, false); }} /></Field>
          <Field label="Event"><input className="input sm" value={event} onChange={(e) => setEvent(e.target.value)} placeholder="push, pull_request, workflow_dispatch" /></Field>
          <Field label="Status">
            <select className="select sm" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Any status</option>
              {['queued', 'in_progress', 'completed', 'success', 'failure', 'cancelled', 'skipped', 'timed_out', 'action_required', 'waiting', 'requested', 'pending'].map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
            </select>
          </Field>
          <Field label="Actor"><input className="input sm" value={actor} onChange={(e) => setActor(e.target.value)} placeholder="github username" /></Field>
          <div className="row u-gap-6 u-mt-18"><button className="btn primary sm" disabled={loading} onClick={() => void loadRuns(1, false)}><FilterIcon /> Apply filters</button><button className="btn sm" onClick={() => { setWorkflowId(''); setBranch(''); setEvent(''); setStatus(''); setActor(''); }}>Clear</button></div>
        </div>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}

      {selectedRun && (
        <div className="detail-box">
          <div className="row wrap u-gap-6 u-mb-8">
            <Play size={16} color="var(--accent)" />
            <div className="grow">
              <div className="row wrap u-gap-6">
                <b>{selectedRun.displayTitle || selectedRun.name || `Run ${selectedRun.id}`}</b>
                {selectedRun.runNumber !== undefined && <span className="badge">#{selectedRun.runNumber}</span>}
                <span className={`badge ${selectedRun.conclusion === 'success' || selectedRun.status === 'completed' && selectedRun.conclusion === 'success' ? 'green' : selectedRun.conclusion === 'failure' || selectedRun.conclusion === 'cancelled' || selectedRun.conclusion === 'timed_out' ? 'red' : selectedRun.conclusion === 'action_required' ? 'amber' : 'blue'}`}>{selectedRun.conclusion || selectedRun.status || 'unknown'}</span>
                {selectedRun.event && <span className="badge blue">{selectedRun.event}</span>}
              </div>
              <div className="row wrap u-gap-6 u-mt-4 field-hint">
                {selectedRun.workflowName && <span>{selectedRun.workflowName}</span>}
                {selectedRun.headBranch && <span><Tag size={10} /> {selectedRun.headBranch}</span>}
                {selectedRun.headSha && <span className="mono">{selectedRun.headSha.slice(0, 8)}</span>}
                {selectedRun.actor && <span>by {selectedRun.actor}</span>}
                {selectedRun.createdAt && <span>{relativeTime(selectedRun.createdAt)}</span>}
              </div>
            </div>
            {selectedRun.htmlUrl && <button className="mini-btn" onClick={() => openExternal(selectedRun.htmlUrl)}><ExternalLink size={12} /> GitHub</button>}
            <button className="icon-btn sm" title="Refresh run" onClick={() => void loadRunDetail(selectedRun, true)}><RefreshCw size={13} className={detailLoading ? 'spin' : ''} /></button>
          </div>
          {detailError && <div className="notice warn u-mb-8"><AlertTriangle size={14} /><span>{detailError}</span></div>}
          <div className="row wrap u-gap-6 u-mb-8">
            <button className="mini-btn" disabled={busyAction !== ''} onClick={() => void runAction('Re-run run', () => window.atlas.providers.invoke('rerunWorkflowRun', { id, repoFullName: repo.fullName, runId: selectedRun.id }), 'Workflow re-run requested')}><RefreshCw size={12} /> Re-run all jobs</button>
            <button className="mini-btn" disabled={busyAction !== ''} onClick={() => void runAction('Re-run failed jobs', () => window.atlas.providers.invoke('rerunFailedWorkflowJobs', { id, repoFullName: repo.fullName, runId: selectedRun.id }), 'Failed jobs re-run requested')}><RefreshCw size={12} /> Re-run failed</button>
            <button className="mini-btn danger" disabled={busyAction !== '' || selectedRun.status === 'completed'} onClick={() => void runAction('Cancel run', async () => {
              const ok = await s.confirmDialog({ title: 'Cancel workflow run?', danger: true, confirmLabel: 'Cancel run', message: 'Requests GitHub to cancel this workflow run.', onConfirm: async () => {} });
              if (!ok) throw new Error('Cancelled');
              await window.atlas.providers.invoke('cancelWorkflowRun', { id, repoFullName: repo.fullName, runId: selectedRun.id });
            }, 'Cancellation requested')}><X size={12} /> Cancel run</button>
            <span className="grow" />
            {selectedRun.logsUrl && <button className="mini-btn" onClick={() => openExternal(selectedRun.logsUrl)}><Download size={12} /> Logs URL</button>}
            <button className="mini-btn" onClick={() => void loadReports()}><ShieldCheck size={12} /> Test reports</button>
          </div>

          {pending.length > 0 && (
            <div className="pr-inline-card u-mb-8">
              <div className="row wrap u-gap-6 u-mb-4"><Lock size={13} color="var(--warning)" /><b>Pending deployment approvals ({pending.length})</b></div>
              {pending.map((p) => (
                <div key={p.environmentId} className="list-row">
                  <div className="lrm">
                    <div className="lrt">{p.environmentName || `Environment ${p.environmentId}`} {p.waitTimer !== undefined && <span className="badge amber">wait {p.waitTimer}m</span>} {p.currentUserCanApprove === false && <span className="badge">cannot approve</span>}</div>
                    {p.reviewers && p.reviewers.length > 0 && <div className="lrs">Reviewers: {p.reviewers.map((r) => r.reviewer?.login || r.reviewer?.name || r.type || 'reviewer').join(', ')}</div>}
                  </div>
                  <button className="mini-btn success" onClick={() => void approvePending(p, 'approved')}><Check size={12} /> Approve</button>
                  <button className="mini-btn danger" onClick={() => void approvePending(p, 'rejected')}><X size={12} /> Reject</button>
                </div>
              ))}
            </div>
          )}

          <div className="u-mb-8">
            <b className="u-fs-12">Jobs ({jobs.length})</b>
            {detailLoading && jobs.length === 0 && <Loading label="Loading jobs…" />}
            {!detailLoading && jobs.length === 0 && <div className="field-hint">No jobs reported for this run yet.</div>}
            {jobs.map((job) => (
              <div key={job.id} className="pr-inline-card u-mb-6">
                <div className="row wrap u-gap-6">
                  <StatusPill status={job.status || 'unknown'} />
                  <b>{job.name}</b>
                  {job.conclusion && <span className={`badge ${job.conclusion === 'success' ? 'green' : job.conclusion === 'failure' || job.conclusion === 'cancelled' || job.conclusion === 'timed_out' ? 'red' : 'amber'}`}>{job.conclusion}</span>}
                  {job.runnerName && <span className="dim u-fs-11">runner: {job.runnerName}</span>}
                  {(job.labels ?? []).slice(0, 4).map((l) => <span key={l} className="badge">{l}</span>)}
                  {job.startedAt && <span className="field-hint">{relativeTime(job.startedAt)}</span>}
                  <span className="grow" />
                  <button className="mini-btn" disabled={busyAction !== ''} onClick={() => void runAction('Re-run job', () => window.atlas.providers.invoke('rerunWorkflowJob', { id, repoFullName: repo.fullName, jobId: job.id }), 'Job re-run requested')}><RefreshCw size={12} /> Re-run job</button>
                  <button className="mini-btn accent" onClick={() => void loadJobLogs(job.id, job.status !== 'completed')}><FileCode2 size={12} /> {logsJobId === job.id ? 'Reload logs' : 'Show logs'}</button>
                  {job.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(job.htmlUrl)}><ExternalLink size={12} /></button>}
                </div>
                {(job.steps ?? []).length > 0 && (
                  <div className="u-mt-6">
                    {job.steps.map((step) => (
                      <div key={`${job.id}:${step.number}`} className="row u-gap-6 u-fs-11-5 u-mb-2" style={{ paddingLeft: 4 }}>
                        <span style={{ width: 16 }} className="dim">{step.number}.</span>
                        <StepIcon status={step.status} conclusion={step.conclusion} />
                        <span className="grow">{step.name}</span>
                        {step.conclusion && <span className={`badge ${step.conclusion === 'success' ? 'green' : step.conclusion === 'failure' || step.conclusion === 'cancelled' ? 'red' : step.conclusion === 'skipped' ? '' : 'amber'}`}>{step.conclusion}</span>}
                        {step.startedAt && <span className="dim">{relativeTime(step.startedAt)}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          {logsJobId && (
            <div className="pr-inline-card u-mb-8">
              <div className="row wrap u-gap-6 u-mb-4">
                <FileCode2 size={13} color="var(--accent)" />
                <b>Job logs: {liveLogJob?.name || `job ${logsJobId}`}</b>
                {liveLogJob && <StatusPill status={liveLogJob.status || 'unknown'} />}
                {logsLive && <span className="badge green"><span className="live-dot" /> live polling every 3s</span>}
                <span className="grow" />
                {logsFetchedAt && <span className="field-hint">Updated {relativeTime(logsFetchedAt)}</span>}
                <button className="mini-btn" onClick={() => setLogsLive((v) => !v)}>{logsLive ? 'Stop live' : 'Go live'}</button>
                <button className="mini-btn" disabled={logsLoading} onClick={() => void loadJobLogs(logsJobId, logsLive)}><RefreshCw size={12} className={logsLoading ? 'spin' : ''} /> Refresh</button>
                <button title="Close details" className="icon-btn sm" onClick={() => { setLogsJobId(''); setLogsLive(false); setLogsContent(''); setLogsError(''); }}><X size={13} /></button>
              </div>
              {logsError && <div className="notice warn u-mb-4"><AlertTriangle size={13} /><span>{logsError}</span></div>}
              {logsLoading && logsContent === '' && <Loading label="Fetching job logs…" />}
              <pre className="remote-file-content mono u-m-0" style={{ maxHeight: 360 }}>{logsContent || (logsLoading ? '' : '(no log output yet)')}</pre>
            </div>
          )}

          {runArtifacts.length > 0 && (
            <div className="u-mb-8">
              <b className="u-fs-12">Artifacts from this run ({runArtifacts.length})</b>
              {runArtifacts.map((a) => (
                <div key={a.id} className="list-row">
                  <Layers size={13} color="var(--accent)" />
                  <div className="lrm"><div className="lrt">{a.name} <span className="badge">{fmtBytes(a.sizeInBytes)}</span> {a.expired && <span className="badge red">expired</span>}</div><div className="lrs">{a.createdAt ? `Created ${relativeTime(a.createdAt)}` : ''}{a.expiresAt ? ` · expires ${formatDate(a.expiresAt, 'YYYY-MM-DD')}` : ''}</div></div>
                  {a.archiveDownloadUrl && <button className="mini-btn" onClick={() => openExternal(a.archiveDownloadUrl)}><Download size={12} /> Download</button>}
                  <button title="Delete" className="mini-btn danger" onClick={() => void deleteRunArtifact(a)}><Trash2 size={12} /></button>
                </div>
              ))}
            </div>
          )}

          {reports !== null && (
            <div className="pr-inline-card">
              <div className="row u-mb-6"><ShieldCheck size={13} color="var(--accent)" /><b>Test / check reports ({reports.length})</b><span className="grow" /><button title="Close details" className="icon-btn sm" onClick={() => setReports(null)}><X size={13} /></button></div>
              {reports.length === 0 && <div className="field-hint">No check runs reported for this run's commit.</div>}
              {reports.map((r) => {
                const anns = reportAnnotations[r.id];
                return (
                  <div key={r.id} className="u-mb-8" style={{ borderTop: '1px solid var(--border-soft)', paddingTop: 8 }}>
                    <div className="row wrap u-gap-6">
                      <StatusPill status={r.status || 'unknown'} />
                      <b>{r.name || r.title || `Check ${r.id}`}</b>
                      {r.conclusion && <span className={`badge ${r.conclusion === 'success' ? 'green' : r.conclusion === 'failure' || r.conclusion === 'timed_out' ? 'red' : 'amber'}`}>{r.conclusion}</span>}
                      {r.total !== undefined && <span className="badge blue">{r.total} tests</span>}
                      {r.passed !== undefined && <span className="badge green">{r.passed} passed</span>}
                      {r.failed !== undefined && <span className="badge red">{r.failed} failed</span>}
                      {r.skipped !== undefined && <span className="badge">{r.skipped} skipped</span>}
                      <span className="grow" />
                      {r.annotationsCount > 0 && <button className="mini-btn" onClick={() => void loadAnnotations(r.id)}><FileCode2 size={12} /> {r.annotationsCount} annotations</button>}
                      {r.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(r.htmlUrl)}><ExternalLink size={12} /></button>}
                    </div>
                    {r.title && <div className="u-fs-12 u-mt-4"><b>{r.title}</b></div>}
                    {r.summary && <pre className="remote-file-content u-mt-4 u-mb-0">{r.summary}</pre>}
                    {r.text && <pre className="remote-file-content u-mt-4 u-mb-0" style={{ maxHeight: 220 }}>{r.text}</pre>}
                    {anns && anns.length > 0 && (
                      <div className="u-mt-6">
                        {anns.map((a, i) => (
                          <div key={i} className="list-row">
                            <span className={`badge ${a.annotationLevel === 'failure' ? 'red' : a.annotationLevel === 'warning' ? 'amber' : ''}`}>{a.annotationLevel || 'note'}</span>
                            <div className="lrm"><div className="lrt u-fs-11-5 mono">{a.path}{a.startLine ? `:${a.startLine}` : ''}</div><div className="lrs">{a.message}{a.title ? ` — ${a.title}` : ''}</div></div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {loading && runs.length === 0 && <div className="detail-box"><Loading label="Loading workflow runs…" /></div>}
      {!loading && runs.length === 0 && !error && <div className="detail-box field-hint">No workflow runs matched these filters.</div>}
      {runs.map((run) => (
        <button key={run.id} className="detail-box u-text-left u-cursor-pointer" style={{ background: selectedRun?.id === run.id ? 'var(--bg-selected)' : undefined, borderColor: selectedRun?.id === run.id ? 'var(--accent)' : undefined }} onClick={() => pickRun(run)}>
          <div className="row wrap u-gap-6">
            <StatusPill status={run.status || 'unknown'} />
            <span className={`badge ${run.conclusion === 'success' ? 'green' : run.conclusion === 'failure' || run.conclusion === 'cancelled' || run.conclusion === 'timed_out' ? 'red' : run.conclusion === 'action_required' ? 'amber' : run.conclusion ? 'blue' : ''}`}>{run.conclusion || run.status || 'pending'}</span>
            <b className="grow">{run.displayTitle || run.name || `Run ${run.id}`}</b>
            {run.runNumber !== undefined && <span className="badge">#{run.runNumber}</span>}
            {run.event && <span className="badge blue">{run.event}</span>}
          </div>
          <div className="row wrap u-gap-6 u-mt-4 field-hint u-fs-11-5">
            {run.workflowName || run.name ? <span>{run.workflowName || run.name}</span> : null}
            {run.headBranch && <span><Tag size={10} /> {run.headBranch}</span>}
            {run.headSha && <span className="mono">{run.headSha.slice(0, 7)}</span>}
            {run.actor && <span>by {run.actor}</span>}
            {run.createdAt && <span>{relativeTime(run.createdAt)}</span>}
            <span className="grow" />
            <ChevronRight size={13} />
          </div>
        </button>
      ))}
      {hasMore && <div className="row"><button className="btn sm" disabled={loadingMore} onClick={() => void loadRuns(page + 1, true)}>{loadingMore ? <Spinner size={12} /> : <Download size={12} />} Load more runs</button></div>}
    </div>
  );
}

function FilterIcon() { return <Search size={12} />; }
function StepIcon({ status, conclusion }: { status: string; conclusion?: string | null }) {
  if (conclusion === 'success') return <Check size={12} color="var(--success)" />;
  if (conclusion === 'failure' || conclusion === 'cancelled' || conclusion === 'timed_out') return <X size={12} color="var(--danger)" />;
  if (conclusion === 'skipped') return <span className="dim">–</span>;
  return status === 'in_progress' ? <Spinner size={11} /> : <CircleDot size={11} color="var(--text-4)" />;
}

function ArtifactsSection({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [runId, setRunId] = useState('');
  const [artifacts, setArtifacts] = useState<RemoteArtifact[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    if (append) setLoadingMore(true); else setLoading(true);
    setError('');
    try {
      const res = await window.atlas.providers.invoke('listWorkflowArtifacts', {
        id, repoFullName: repo.fullName, runId: runId.trim() || undefined, page: pageArg, perPage: 30,
      });
      setArtifacts((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.id === x.id))] : res.items);
      setPage(res.page || pageArg); setHasMore(Boolean(res.hasMore)); setTotal(res.total);
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); setLoadingMore(false); }
  }, [id, repo.fullName, runId]);

  useEffect(() => { void load(1, false); }, [load]);

  const del = async (a: RemoteArtifact): Promise<void> => {
    await s.confirmDialog({
      title: `Delete artifact ${a.name}?`, danger: true, confirmLabel: 'Delete artifact', message: 'Deletes the artifact permanently from GitHub.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteWorkflowArtifact', { id, repoFullName: repo.fullName, artifactId: a.id });
        s.toast('success', 'Artifact deleted', a.name);
        await load(1, false);
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <h3 className="u-m-0"><Layers size={13} /> Artifacts {total !== undefined ? `(${total})` : ''}</h3>
          <span className="grow" />
          <button className="icon-btn sm" title="Refresh artifacts" disabled={loading} onClick={() => void load(1, false)}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="row wrap u-gap-6 u-mt-8">
          <Field label="Workflow run id (optional)"><input className="input sm u-w-250" value={runId} onChange={(e) => setRunId(e.target.value)} placeholder="All repository artifacts" onKeyDown={(e) => { if (e.key === 'Enter') void load(1, false); }} /></Field>
          <button className="btn sm u-mt-18" onClick={() => void load(1, false)}><Search size={13} /> Load</button>
        </div>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {loading && artifacts.length === 0 && <div className="detail-box"><Loading label="Loading artifacts…" /></div>}
      {!loading && artifacts.length === 0 && !error && <div className="detail-box field-hint">No artifacts found. Artifacts are uploaded with <code>actions/upload-artifact</code>.</div>}
      {artifacts.length > 0 && (
        <div className="detail-box">
          {artifacts.map((a) => (
            <div key={a.id} className="list-row">
              <Layers size={14} color="var(--accent)" />
              <div className="lrm">
                <div className="lrt">{a.name} <span className="badge blue">{fmtBytes(a.sizeInBytes)}</span> {a.expired ? <span className="badge red">expired</span> : <span className="badge green">available</span>} {a.workflowRunId && <span className="badge">run {a.workflowRunId}</span>}</div>
                <div className="lrs">{a.createdAt ? `Created ${relativeTime(a.createdAt)}` : ''}{a.expiresAt ? ` · expires ${formatDate(a.expiresAt, 'YYYY-MM-DD')}` : ''}{a.updatedAt ? ` · updated ${relativeTime(a.updatedAt)}` : ''}</div>
              </div>
              {a.archiveDownloadUrl && <button className="mini-btn accent" onClick={() => openExternal(a.archiveDownloadUrl)}><Download size={12} /> Download</button>}
              <button className="mini-btn danger" title="Delete artifact" onClick={() => void del(a)}><Trash2 size={12} /></button>
            </div>
          ))}
          {hasMore && <div className="row u-mt-6"><button className="btn sm" disabled={loadingMore} onClick={() => void load(page + 1, true)}>{loadingMore ? <Spinner size={12} /> : <Download size={12} />} Load more artifacts</button></div>}
        </div>
      )}
    </div>
  );
}

function CachesSection({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [keyFilter, setKeyFilter] = useState('');
  const [refFilter, setRefFilter] = useState('');
  const [caches, setCaches] = useState<RemoteCache[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    if (append) setLoadingMore(true); else setLoading(true);
    setError('');
    try {
      const res = await window.atlas.providers.invoke('listActionsCaches', {
        id, repoFullName: repo.fullName, key: keyFilter.trim() || undefined, ref: refFilter.trim() || undefined, page: pageArg, perPage: 30,
      });
      setCaches((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.id === x.id))] : res.items);
      setPage(res.page || pageArg); setHasMore(Boolean(res.hasMore)); setTotal(res.total);
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); setLoadingMore(false); }
  }, [id, repo.fullName, keyFilter, refFilter]);

  useEffect(() => { void load(1, false); }, [load]);

  const delOne = async (cache: RemoteCache): Promise<void> => {
    await s.confirmDialog({
      title: 'Delete cache entry?', danger: true, confirmLabel: 'Delete cache', message: 'Deletes this Actions cache entry on GitHub.', details: [cache.key || '', cache.ref || ''].filter(Boolean),
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteActionsCache', { id, repoFullName: repo.fullName, cacheId: cache.id });
        s.toast('success', 'Cache deleted', cache.key || cache.id);
        await load(1, false);
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };

  const delByKey = async (): Promise<void> => {
    if (!keyFilter.trim()) { s.toast('info', 'Enter a cache key filter first', 'Use the key field to select which cache entries to delete.'); return; }
    await s.confirmDialog({
      title: `Delete caches by key ${keyFilter.trim()}?`, danger: true, confirmLabel: 'Delete matching caches', message: 'Deletes all cache entries matching this key (and ref filter if set).',
      onConfirm: async () => {
        const res = await window.atlas.providers.invoke('deleteActionsCachesByKey', { id, repoFullName: repo.fullName, key: keyFilter.trim(), ref: refFilter.trim() || undefined });
        s.toast('success', 'Caches deleted', `${res.deleted} cache entr${res.deleted === 1 ? 'y' : 'ies'} deleted`);
        await load(1, false);
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <h3 className="u-m-0"><Layers size={13} /> Actions caches {total !== undefined ? `(${total})` : ''}</h3>
          <span className="grow" />
          <button className="icon-btn sm" title="Refresh caches" disabled={loading} onClick={() => void load(1, false)}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="row wrap u-gap-6 u-mt-8">
          <Field label="Key filter"><input className="input sm u-w-300" value={keyFilter} onChange={(e) => setKeyFilter(e.target.value)} placeholder="npm-cache-" onKeyDown={(e) => { if (e.key === 'Enter') void load(1, false); }} /></Field>
          <Field label="Ref filter"><input className="input sm u-w-250" value={refFilter} onChange={(e) => setRefFilter(e.target.value)} placeholder="refs/heads/main" /></Field>
          <button className="btn sm u-mt-18" onClick={() => void load(1, false)}><Search size={13} /> Filter</button>
          <button className="btn sm danger u-mt-18" onClick={() => void delByKey()}><Trash2 size={13} /> Delete by key</button>
        </div>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {loading && caches.length === 0 && <div className="detail-box"><Loading label="Loading caches…" /></div>}
      {!loading && caches.length === 0 && !error && <div className="detail-box field-hint">No caches found. Caches are stored with <code>actions/cache</code>.</div>}
      {caches.length > 0 && (
        <div className="detail-box">
          {caches.map((c) => (
            <div key={c.id} className="list-row">
              <Layers size={14} color="var(--accent)" />
              <div className="lrm">
                <div className="lrt mono u-fs-12">{c.key || `cache ${c.id}`} <span className="badge blue">{fmtBytes(c.sizeInBytes)}</span> {c.version && <span className="badge">v{c.version}</span>}</div>
                <div className="lrs">{c.ref || 'unknown ref'} · created {relativeTime(c.createdAt)} · last accessed {relativeTime(c.lastAccessedAt)}</div>
              </div>
              <button className="mini-btn danger" title="Delete cache" onClick={() => void delOne(c)}><Trash2 size={12} /></button>
            </div>
          ))}
          {hasMore && <div className="row u-mt-6"><button className="btn sm" disabled={loadingMore} onClick={() => void load(page + 1, true)}>{loadingMore ? <Spinner size={12} /> : <Download size={12} />} Load more caches</button></div>}
        </div>
      )}
    </div>
  );
}

function ReportsSection({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [refName, setRefName] = useState(repo.defaultBranch ?? '');
  const [reports, setReports] = useState<RemoteTestReport[]>([]);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [annotations, setAnnotations] = useState<Record<string, RemoteCheckAnnotation[]>>({});

  const load = async (): Promise<void> => {
    if (!refName.trim()) { setError('Enter a branch, tag or commit SHA.'); return; }
    setLoading(true); setError('');
    try {
      const res = await window.atlas.providers.invoke('listTestReports', { id, repoFullName: repo.fullName, ref: refName.trim(), perPage: 50 });
      setReports(res.items); setTotal(res.total);
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  };

  const loadAnns = async (checkId: string): Promise<void> => {
    try {
      const anns = await window.atlas.providers.invoke('listCheckRunAnnotations', { id, repoFullName: repo.fullName, checkRunId: checkId });
      setAnnotations((prev) => ({ ...prev, [checkId]: anns }));
    } catch (err) { s.toast('error', 'Could not load annotations', errMsg(err)); }
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <h3 className="u-m-0"><ShieldCheck size={13} /> Test reports & check runs {total !== undefined ? `(${total})` : ''}</h3>
          <span className="grow" />
          <button className="icon-btn sm" title="Refresh reports" disabled={loading} onClick={() => void load()}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="row wrap u-gap-6 u-mt-8">
          <Field label="Git ref (branch, tag or SHA)"><input className="input sm u-w-300" value={refName} onChange={(e) => setRefName(e.target.value)} placeholder={repo.defaultBranch ?? 'main'} onKeyDown={(e) => { if (e.key === 'Enter') void load(); }} /></Field>
          <button className="btn primary sm u-mt-18" disabled={loading} onClick={() => void load()}>{loading ? <Spinner size={12} /> : <Search size={13} />} Load reports</button>
        </div>
        <div className="field-hint u-mt-6">Reports are read from GitHub check runs and their output summaries (JUnit / test summary publishers like dorny/test-reporter, actions/test-reporter, etc.).</div>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {loading && reports.length === 0 && <div className="detail-box"><Loading label="Loading check runs…" /></div>}
      {!loading && reports.length === 0 && !error && <div className="detail-box field-hint">No check runs loaded. Choose a ref and load reports.</div>}
      {reports.map((r) => {
        const anns = annotations[r.id];
        return (
          <div key={r.id} className="detail-box">
            <div className="row wrap u-gap-6">
              <StatusPill status={r.status || 'unknown'} />
              <b>{r.name || `Check ${r.id}`}</b>
              {r.conclusion && <span className={`badge ${r.conclusion === 'success' ? 'green' : r.conclusion === 'failure' || r.conclusion === 'timed_out' ? 'red' : 'amber'}`}>{r.conclusion}</span>}
              {r.total !== undefined && <span className="badge blue">{r.total} tests</span>}
              {r.passed !== undefined && <span className="badge green">{r.passed} passed</span>}
              {r.failed !== undefined && <span className="badge red">{r.failed} failed</span>}
              {r.skipped !== undefined && <span className="badge">{r.skipped} skipped</span>}
              <span className="grow" />
              {r.annotationsCount > 0 && <button className="mini-btn" onClick={() => void loadAnns(r.id)}><FileCode2 size={12} /> {r.annotationsCount} annotations</button>}
              {r.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(r.htmlUrl)}><ExternalLink size={12} /></button>}
            </div>
            {r.title && <div className="u-fs-12 u-mt-4"><b>{r.title}</b></div>}
            {r.summary && <pre className="remote-file-content u-mt-6 u-mb-0">{r.summary}</pre>}
            {r.text && <pre className="remote-file-content u-mt-6 u-mb-0" style={{ maxHeight: 260 }}>{r.text}</pre>}
            {anns && anns.length > 0 && (
              <div className="u-mt-6">
                {anns.map((a, i) => (
                  <div key={i} className="list-row">
                    <span className={`badge ${a.annotationLevel === 'failure' ? 'red' : a.annotationLevel === 'warning' ? 'amber' : ''}`}>{a.annotationLevel || 'note'}</span>
                    <div className="lrm"><div className="lrt u-fs-11-5 mono">{a.path}{a.startLine ? `:${a.startLine}` : ''}</div><div className="lrs">{a.message}{a.title ? ` — ${a.title}` : ''}</div></div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function DeploymentsSection({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [environments, setEnvironments] = useState<{ name: string; protectionRules?: unknown[] }[]>([]);
  const [environmentFilter, setEnvironmentFilter] = useState('');
  const [refFilter, setRefFilter] = useState('');
  const [deployments, setDeployments] = useState<RemoteDeployment[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<RemoteDeployment | null>(null);
  const [statuses, setStatuses] = useState<RemoteDeploymentStatus[]>([]);
  const [statusLoading, setStatusLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    window.atlas.providers.invoke('listEnvironments', { id, repoFullName: repo.fullName, perPage: 100 })
      .then((res) => { if (!cancelled) setEnvironments(res.items as unknown as { name: string; protectionRules?: unknown[] }[]); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [id, repo.fullName]);

  const load = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    if (append) setLoadingMore(true); else setLoading(true);
    setError('');
    try {
      const res = await window.atlas.providers.invoke('listDeployments', {
        id, repoFullName: repo.fullName, environment: environmentFilter.trim() || undefined, ref: refFilter.trim() || undefined, page: pageArg, perPage: 25,
      });
      setDeployments((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.id === x.id))] : res.items);
      setPage(res.page || pageArg); setHasMore(Boolean(res.hasMore));
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); setLoadingMore(false); }
  }, [id, repo.fullName, environmentFilter, refFilter]);

  useEffect(() => { void load(1, false); }, [load]);

  const loadStatuses = useCallback(async (dep: RemoteDeployment): Promise<void> => {
    setStatusLoading(true);
    try {
      const res = await window.atlas.providers.invoke('listDeploymentStatuses', { id, repoFullName: repo.fullName, deploymentId: dep.id, perPage: 100 });
      setStatuses(res.items);
    } catch (err) { s.toast('error', 'Could not load deployment statuses', errMsg(err)); setStatuses([]); } finally { setStatusLoading(false); }
  }, [id, repo.fullName, s]);

  const pick = (dep: RemoteDeployment): void => {
    setSelected(dep); setStatuses([]); void loadStatuses(dep);
  };

  const createDeployment = async (): Promise<void> => {
    const v = await s.openForm({
      title: 'Create deployment', submitLabel: 'Create deployment', size: 'md',
      description: 'Creates a GitHub deployment record. You can then add deployment statuses as the rollout progresses.',
      fields: [
        { name: 'ref', label: 'Git ref', required: true, value: repo.defaultBranch ?? 'main', placeholder: 'main or commit SHA' },
        { name: 'environment', label: 'Environment', value: environments[0]?.name ?? 'production', placeholder: 'production' },
        { name: 'task', label: 'Task', value: 'deploy', placeholder: 'deploy' },
        { name: 'description', label: 'Description', type: 'textarea', rows: 2 },
        { name: 'autoMerge', label: 'Auto merge', type: 'checkbox', value: false },
      ],
      onSubmit: async (values) => {
        const dep = await window.atlas.providers.invoke('createDeployment', {
          id, repoFullName: repo.fullName, ref: String(values.ref).trim(),
          environment: String(values.environment).trim() || undefined, task: String(values.task).trim() || 'deploy',
          description: String(values.description).trim() || undefined, autoMerge: Boolean(values.autoMerge),
        });
        setSelected(dep);
      },
    }).catch((err) => { if (err) s.toast('error', 'Create deployment failed', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', 'Deployment created', `${String(v.environment || '')} @ ${String(v.ref)}`);
    await load(1, false);
    if (selected) await loadStatuses(selected);
  };

  const addStatus = async (dep: RemoteDeployment): Promise<void> => {
    const v = await s.openForm({
      title: `Add deployment status for ${dep.environment || `deployment ${dep.id}`}`, submitLabel: 'Add status', size: 'md',
      description: 'Adds a deployment status transition. GitHub supports error, failure, inactive, in_progress, queued, pending and success.',
      fields: [
        { name: 'state', label: 'State', type: 'select', value: 'in_progress', options: ['error', 'failure', 'inactive', 'in_progress', 'queued', 'pending', 'success'].map((x) => ({ value: x, label: x })) },
        { name: 'description', label: 'Description', placeholder: 'Deployment started' },
        { name: 'environmentUrl', label: 'Environment URL', placeholder: 'https://app.example.com' },
        { name: 'logUrl', label: 'Log URL', placeholder: 'https://ci.example.com/logs/123' },
        { name: 'targetUrl', label: 'Target URL', placeholder: 'https://ci.example.com/build/123' },
      ],
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('createDeploymentStatus', {
          id, repoFullName: repo.fullName, deploymentId: dep.id, state: String(values.state),
          description: String(values.description).trim() || undefined,
          environmentUrl: String(values.environmentUrl).trim() || undefined,
          logUrl: String(values.logUrl).trim() || undefined,
          targetUrl: String(values.targetUrl).trim() || undefined,
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Could not add status', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', 'Deployment status added', String(v.state));
    await loadStatuses(dep);
    await load(1, false);
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <h3 className="u-m-0"><Rocket size={13} /> Deployments & environments</h3>
          <span className="grow" />
          <button className="mini-btn accent" onClick={() => void createDeployment()}><Plus size={12} /> New deployment</button>
          <button className="icon-btn sm" title="Refresh deployments" disabled={loading} onClick={() => void load(1, false)}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        {environments.length > 0 && (
          <div className="row wrap u-gap-4 u-mb-8">
            <span className="u-fs-11 dim">Environments:</span>
            {environments.map((env) => (
              <button key={env.name} className="mini-btn" title={`Filter deployments to ${env.name}`} onClick={() => setEnvironmentFilter(env.name)}>
                {env.name} <span className="badge">{(env.protectionRules ?? []).length} rules</span>
              </button>
            ))}
          </div>
        )}
        <div className="row wrap u-gap-6">
          <Field label="Environment"><input className="input sm u-w-250" list="deployment-env-list" value={environmentFilter} onChange={(e) => setEnvironmentFilter(e.target.value)} placeholder="production" /></Field>
          <datalist id="deployment-env-list">{environments.map((e) => <option key={e.name} value={e.name} />)}</datalist>
          <Field label="Ref"><input className="input sm u-w-250" value={refFilter} onChange={(e) => setRefFilter(e.target.value)} placeholder="main" /></Field>
          <button className="btn sm u-mt-18" onClick={() => void load(1, false)}><Search size={13} /> Filter</button>
        </div>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {selected && (
        <div className="detail-box">
          <div className="row wrap u-gap-6 u-mb-6">
            <Rocket size={15} color="var(--accent)" />
            <b>Deployment #{selected.id} — {selected.environment || 'default environment'}</b>
            <span className="badge blue">{selected.ref}</span>
            {selected.sha && <span className="mono badge">{selected.sha.slice(0, 8)}</span>}
            {selected.task && <span className="badge">{selected.task}</span>}
            <span className="grow" />
            <button className="mini-btn accent" onClick={() => void addStatus(selected)}><Plus size={12} /> Add status</button>
            <button className="icon-btn sm" title="Refresh statuses" onClick={() => void loadStatuses(selected)}><RefreshCw size={13} className={statusLoading ? 'spin' : ''} /></button>
            <button className="icon-btn sm" title="Close deployment detail" onClick={() => { setSelected(null); setStatuses([]); }}><X size={13} /></button>
          </div>
          <div className="row wrap u-gap-6 u-mb-6 field-hint">
            {selected.creator && <span>Created by {selected.creator}</span>}
            {selected.createdAt && <span>{relativeTime(selected.createdAt)}</span>}
            {selected.description && <span>{selected.description}</span>}
            {selected.environmentUrl && <button className="mini-btn" onClick={() => openExternal(selected.environmentUrl)}><ExternalLink size={12} /> Environment</button>}
            {selected.statusesUrl && <button className="mini-btn" onClick={() => openExternal(selected.statusesUrl)}><ExternalLink size={12} /> GitHub</button>}
          </div>
          {statusLoading && <Loading label="Loading deployment statuses…" />}
          {!statusLoading && statuses.length === 0 && <div className="field-hint">No deployment statuses recorded yet. Add a status to track progress.</div>}
          {statuses.map((st) => (
            <div key={st.id} className="list-row">
              <span className={`badge ${st.state === 'success' ? 'green' : st.state === 'failure' || st.state === 'error' ? 'red' : st.state === 'in_progress' || st.state === 'queued' || st.state === 'pending' ? 'amber' : ''}`}>{st.state || 'unknown'}</span>
              <div className="lrm">
                <div className="lrt u-fs-12">{st.description || `Status ${st.id}`} <span className="dim u-fs-11">by {st.creator || 'unknown'} · {relativeTime(st.createdAt || st.updatedAt)}</span></div>
                <div className="row wrap u-gap-4 u-mt-4">
                  {st.environment && <span className="badge">{st.environment}</span>}
                  {st.environmentUrl && <button className="mini-btn" onClick={() => openExternal(st.environmentUrl)}><ExternalLink size={11} /> Environment</button>}
                  {st.logUrl && <button className="mini-btn" onClick={() => openExternal(st.logUrl)}><FileCode2 size={11} /> Logs</button>}
                  {st.targetUrl && <button className="mini-btn" onClick={() => openExternal(st.targetUrl)}><ExternalLink size={11} /> Target</button>}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {loading && deployments.length === 0 && <div className="detail-box"><Loading label="Loading deployment history…" /></div>}
      {!loading && deployments.length === 0 && !error && <div className="detail-box field-hint">No deployments found for this repository.</div>}
      {deployments.length > 0 && (
        <div className="detail-box">
          <div className="u-fs-12 dim u-mb-4">Deployment history</div>
          {deployments.map((dep) => (
            <button key={dep.id} className="list-row u-w-100pct u-text-left u-cursor-pointer" style={{ background: selected?.id === dep.id ? 'var(--bg-selected)' : 'transparent', borderLeft: 0, borderRight: 0, borderBottom: 0 }} onClick={() => pick(dep)}>
              <Rocket size={14} color="var(--accent)" />
              <span className="lrm">
                <span className="lrt">{dep.environment || 'default environment'} <span className="badge blue">{dep.ref}</span> {dep.task && <span className="badge">{dep.task}</span>}</span>
                <span className="lrs">#{dep.id}{dep.sha ? ` · ${dep.sha.slice(0, 8)}` : ''}{dep.creator ? ` · by ${dep.creator}` : ''} · {relativeTime(dep.createdAt)}{dep.description ? ` · ${dep.description}` : ''}</span>
              </span>
              <ChevronRight size={13} />
            </button>
          ))}
          {hasMore && <div className="row u-mt-6"><button className="btn sm" disabled={loadingMore} onClick={() => void load(page + 1, true)}>{loadingMore ? <Spinner size={12} /> : <Download size={12} />} Load more deployments</button></div>}
        </div>
      )}
    </div>
  );
}

function SecretsVariablesSection({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [mode, setMode] = useState<'secrets' | 'variables'>('secrets');
  const [environmentName, setEnvironmentName] = useState('');
  const [environments, setEnvironments] = useState<{ name: string }[]>([]);
  const [secrets, setSecrets] = useState<RemoteSecret[]>([]);
  const [variables, setVariables] = useState<RemoteVariable[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    window.atlas.providers.invoke('listEnvironments', { id, repoFullName: repo.fullName, perPage: 100 })
      .then((res) => { if (!cancelled) setEnvironments(res.items as unknown as { name: string }[]); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [id, repo.fullName]);

  const scopeLabel = environmentName.trim() ? `environment: ${environmentName.trim()}` : 'repository';

  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      if (mode === 'secrets') {
        const res = await window.atlas.providers.invoke('listActionsSecrets', { id, repoFullName: repo.fullName, environmentName: environmentName.trim() || undefined, perPage: 100 });
        setSecrets(res.items);
      } else {
        const res = await window.atlas.providers.invoke('listActionsVariables', { id, repoFullName: repo.fullName, environmentName: environmentName.trim() || undefined, perPage: 100 });
        setVariables(res.items);
      }
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  }, [id, repo.fullName, mode, environmentName]);

  useEffect(() => { void load(); }, [load]);

  const addSecret = async (): Promise<void> => {
    const v = await s.openForm({
      title: `Add or update ${scopeLabel} secret`, submitLabel: 'Save secret', size: 'md',
      description: 'Secret values are encrypted with the repository public key using libsodium sealed boxes before being sent to GitHub. Values cannot be read back after saving.',
      fields: [
        { name: 'name', label: 'Secret name', required: true, placeholder: 'DEPLOY_TOKEN' },
        { name: 'value', label: 'Secret value', type: 'textarea', rows: 3, required: true },
      ],
      validate: (values) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(values.name).trim()) ? null : 'Secret names must start with a letter or underscore and contain only letters, numbers and underscores.',
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('saveActionSecret', {
          id, repoFullName: repo.fullName, name: String(values.name).trim(), value: String(values.value),
          environmentName: environmentName.trim() || undefined,
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Save secret failed', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', 'Secret saved', `${String(v.name)} (${scopeLabel})`);
    await load();
  };

  const addVariable = async (existing?: RemoteVariable): Promise<void> => {
    const v = await s.openForm({
      title: existing ? `Edit ${scopeLabel} variable ${existing.name}` : `Add ${scopeLabel} variable`, submitLabel: 'Save variable', size: 'md',
      description: 'Variables are plain-text configuration values available to workflows as vars.*.',
      fields: [
        { name: 'name', label: 'Variable name', required: true, value: existing?.name ?? '', placeholder: 'NODE_ENV' },
        { name: 'value', label: 'Value', type: 'textarea', rows: 2, value: existing?.value ?? '' },
      ],
      validate: (values) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(values.name).trim()) ? null : 'Variable names must start with a letter or underscore and contain only letters, numbers and underscores.',
      onSubmit: async (values) => {
        await window.atlas.providers.invoke('saveActionVariable', {
          id, repoFullName: repo.fullName, name: String(values.name).trim(), value: String(values.value),
          environmentName: environmentName.trim() || undefined,
        });
      },
    }).catch((err) => { if (err) s.toast('error', 'Save variable failed', errMsg(err)); return null; });
    if (!v) return;
    s.toast('success', existing ? 'Variable updated' : 'Variable saved', `${String(v.name)} (${scopeLabel})`);
    await load();
  };

  const removeSecret = async (name: string): Promise<void> => {
    await s.confirmDialog({
      title: `Delete secret ${name}?`, danger: true, confirmLabel: 'Delete secret', message: `Removes ${name} from ${scopeLabel} secrets. Workflows using it will fail until it is restored.`,
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteActionSecret', { id, repoFullName: repo.fullName, name, environmentName: environmentName.trim() || undefined });
        s.toast('success', 'Secret deleted', name);
        await load();
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };

  const removeVariable = async (name: string): Promise<void> => {
    await s.confirmDialog({
      title: `Delete variable ${name}?`, danger: true, confirmLabel: 'Delete variable', message: `Removes ${name} from ${scopeLabel} variables.`,
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteActionsVariable', { id, repoFullName: repo.fullName, name, environmentName: environmentName.trim() || undefined });
        s.toast('success', 'Variable deleted', name);
        await load();
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6 u-mb-8">
          <div className="segmented">
            <button className={mode === 'secrets' ? 'active' : ''} onClick={() => setMode('secrets')}><Lock size={12} /> Secrets</button>
            <button className={mode === 'variables' ? 'active' : ''} onClick={() => setMode('variables')}><BookOpen size={12} /> Variables</button>
          </div>
          <span className="grow" />
          {mode === 'secrets'
            ? <button className="mini-btn accent" onClick={() => void addSecret()}><Plus size={12} /> Add secret</button>
            : <button className="mini-btn accent" onClick={() => void addVariable()}><Plus size={12} /> Add variable</button>}
          <button className="icon-btn sm" title="Refresh" disabled={loading} onClick={() => void load()}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="row wrap u-gap-6">
          <Field label="Scope">
            <div className="row u-gap-4">
              <input className="input sm u-w-250" list="actions-env-scope" value={environmentName} onChange={(e) => setEnvironmentName(e.target.value)} placeholder="Empty = repository scope" />
              <datalist id="actions-env-scope">{environments.map((e) => <option key={e.name} value={e.name} />)}</datalist>
              {environmentName.trim() && <button className="mini-btn" onClick={() => setEnvironmentName('')}><X size={12} /> Repository</button>}
            </div>
          </Field>
          <span className="field-hint u-mt-18">Current scope: <b>{scopeLabel}</b>. {mode === 'secrets' ? 'Secret values are never downloaded or displayed.' : 'Variables are visible and editable.'}</span>
        </div>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {loading && secrets.length === 0 && variables.length === 0 && <div className="detail-box"><Loading label={`Loading ${mode}…`} /></div>}
      {mode === 'secrets' && !loading && secrets.length === 0 && !error && <div className="detail-box field-hint">No {scopeLabel} secrets configured.</div>}
      {mode === 'secrets' && secrets.length > 0 && (
        <div className="detail-box">
          {secrets.map((sec) => (
            <div key={sec.name} className="list-row">
              <Lock size={14} color="var(--accent)" />
              <div className="lrm">
                <div className="lrt mono u-fs-12">{sec.name} <span className="badge">encrypted</span></div>
                <div className="lrs">{sec.updatedAt ? `Updated ${relativeTime(sec.updatedAt)}` : ''}{sec.createdAt ? ` · created ${formatDate(sec.createdAt, 'YYYY-MM-DD')}` : ''}</div>
              </div>
              <button className="mini-btn" onClick={() => { void s.openForm({ title: `Update secret ${sec.name}`, submitLabel: 'Update secret', size: 'md', fields: [{ name: 'value', label: 'New secret value', type: 'textarea', rows: 3, required: true }], onSubmit: async (values) => { await window.atlas.providers.invoke('saveActionSecret', { id, repoFullName: repo.fullName, name: sec.name, value: String(values.value), environmentName: environmentName.trim() || undefined }); } }).then((v) => { if (v) { s.toast('success', 'Secret updated', sec.name); void load(); } }).catch((err) => s.toast('error', 'Update failed', errMsg(err))); }}><Pencil size={12} /> Update</button>
              <button title="Delete" className="mini-btn danger" onClick={() => void removeSecret(sec.name)}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}
      {mode === 'variables' && !loading && variables.length === 0 && !error && <div className="detail-box field-hint">No {scopeLabel} variables configured.</div>}
      {mode === 'variables' && variables.length > 0 && (
        <div className="detail-box">
          {variables.map((vr) => (
            <div key={vr.name} className="list-row">
              <BookOpen size={14} color="var(--accent)" />
              <div className="lrm">
                <div className="lrt mono u-fs-12">{vr.name}</div>
                <pre className="remote-file-content u-mt-4 u-mb-0" style={{ maxHeight: 120 }}>{vr.value ?? ''}</pre>
                <div className="lrs u-mt-4">{vr.updatedAt ? `Updated ${relativeTime(vr.updatedAt)}` : ''}{vr.createdAt ? ` · created ${formatDate(vr.createdAt, 'YYYY-MM-DD')}` : ''}</div>
              </div>
              <button className="mini-btn" onClick={() => void addVariable(vr)}><Pencil size={12} /> Edit</button>
              <button title="Delete" className="mini-btn danger" onClick={() => void removeVariable(vr.name)}><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RunnersSection({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [runners, setRunners] = useState<RemoteRunner[]>([]);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<RemoteRunner | null>(null);
  const [tokens, setTokens] = useState<RemoteRunnerToken[]>([]);

  const load = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    if (append) setLoadingMore(true); else setLoading(true);
    setError('');
    try {
      const res = await window.atlas.providers.invoke('listSelfHostedRunners', { id, repoFullName: repo.fullName, page: pageArg, perPage: 50 });
      setRunners((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.id === x.id))] : res.items);
      setPage(res.page || pageArg); setHasMore(Boolean(res.hasMore)); setTotal(res.total);
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); setLoadingMore(false); }
  }, [id, repo.fullName]);

  useEffect(() => { void load(1, false); }, [load]);

  const generateToken = async (remove: boolean): Promise<void> => {
    try {
      const token = remove
        ? await window.atlas.providers.invoke('createRunnerRemoveToken', { id, repoFullName: repo.fullName })
        : await window.atlas.providers.invoke('createRunnerRegistrationToken', { id, repoFullName: repo.fullName });
      setTokens((prev) => [token, ...prev]);
      s.toast('success', remove ? 'Runner remove token generated' : 'Runner registration token generated', token.expiresAt ? `Expires ${relativeTime(token.expiresAt)}` : '');
    } catch (err) { s.toast('error', 'Could not generate runner token', errMsg(err)); }
  };

  const del = async (runner: RemoteRunner): Promise<void> => {
    await s.confirmDialog({
      title: `Remove runner ${runner.name}?`, danger: true, confirmLabel: 'Remove runner', message: 'Removes this self-hosted runner from the repository. The runner process on the machine must also be stopped or reconfigured.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deleteSelfHostedRunner', { id, repoFullName: repo.fullName, runnerId: runner.id });
        s.toast('success', 'Runner removed', runner.name);
        setSelected(null);
        await load(1, false);
      },
    }).catch((err) => { if (err) s.toast('error', 'Remove failed', errMsg(err)); });
  };

  const inspect = async (runner: RemoteRunner): Promise<void> => {
    try {
      const full = await window.atlas.providers.invoke('getSelfHostedRunner', { id, repoFullName: repo.fullName, runnerId: runner.id });
      setSelected(full);
    } catch (err) { s.toast('error', 'Could not load runner', errMsg(err)); }
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <h3 className="u-m-0"><Layers size={13} /> Self-hosted runners {total !== undefined ? `(${total})` : ''}</h3>
          <span className="grow" />
          <button className="mini-btn accent" onClick={() => void generateToken(false)}><Plus size={12} /> Registration token</button>
          <button className="mini-btn" onClick={() => void generateToken(true)}><X size={12} /> Remove token</button>
          <button className="icon-btn sm" title="Refresh runners" disabled={loading} onClick={() => void load(1, false)}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="field-hint u-mt-6">Self-hosted runners are registered externally with <code>./config.sh</code>. Use a registration token for a new runner or a remove token to deregister one.</div>
        {tokens.length > 0 && (
          <div className="u-mt-8">
            {tokens.map((tok, i) => (
              <div key={i} className="notice info u-mb-4">
                <Lock size={14} />
                <div className="grow">
                  <div className="row wrap u-gap-6"><b>Runner token</b>{tok.expiresAt && <span className="field-hint">expires {relativeTime(tok.expiresAt)}</span>}<span className="grow" /><button className="mini-btn" onClick={async () => { await window.atlas.app.clipboardWrite(tok.token); s.toast('success', 'Token copied'); }}><Copy size={12} /> Copy</button><button title="Remove runner token" className="icon-btn xs" onClick={() => setTokens((prev) => prev.filter((_, idx) => idx !== i))}><X size={12} /></button></div>
                  <pre className="remote-file-content mono u-mt-4 u-mb-0 u-ws-anywhere">{tok.token}</pre>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {selected && (
        <div className="detail-box">
          <div className="row wrap u-gap-6 u-mb-6">
            <Layers size={15} color="var(--accent)" />
            <b>{selected.name}</b>
            <span className={`badge ${selected.status === 'online' ? 'green' : 'red'}`}>{selected.status || 'unknown'}</span>
            {selected.busy ? <span className="badge amber">busy</span> : <span className="badge">idle</span>}
            {selected.ephemeral && <span className="badge purple">ephemeral</span>}
            <span className="grow" />
            <button title="Close details" className="icon-btn sm" onClick={() => setSelected(null)}><X size={13} /></button>
          </div>
          <div className="row wrap u-gap-6">
            <span className="badge">id {selected.id}</span>
            {selected.os && <span className="badge">{selected.os}</span>}
            {selected.architecture && <span className="badge">{selected.architecture}</span>}
            {selected.version && <span className="badge">v{selected.version}</span>}
            {selected.runnerGroupName && <span className="badge blue">group: {selected.runnerGroupName}</span>}
            {(selected.labels ?? []).map((l, i) => <span key={`${l.id || l.name}:${i}`} className="badge purple">{l.name}</span>)}
          </div>
        </div>
      )}
      {loading && runners.length === 0 && <div className="detail-box"><Loading label="Loading runners…" /></div>}
      {!loading && runners.length === 0 && !error && <div className="detail-box field-hint">No self-hosted runners registered for this repository.</div>}
      {runners.length > 0 && (
        <div className="detail-box">
          {runners.map((r) => (
            <div key={r.id} className="list-row">
              <Layers size={14} color="var(--accent)" />
              <div className="lrm">
                <div className="lrt">{r.name} <span className={`badge ${r.status === 'online' ? 'green' : 'red'}`}>{r.status || 'unknown'}</span> {r.busy ? <span className="badge amber">busy</span> : <span className="badge">idle</span>} {r.ephemeral && <span className="badge purple">ephemeral</span>}</div>
                <div className="lrs">{r.os || ''}{r.architecture ? `/${r.architecture}` : ''}{r.version ? ` · v${r.version}` : ''}{r.runnerGroupName ? ` · group ${r.runnerGroupName}` : ''} · {(r.labels ?? []).map((l) => l.name).filter(Boolean).join(', ')}</div>
              </div>
              <button className="mini-btn" onClick={() => void inspect(r)}><Search size={12} /> Details</button>
              <button className="mini-btn danger" onClick={() => void del(r)}><Trash2 size={12} /> Remove</button>
            </div>
          ))}
          {hasMore && <div className="row u-mt-6"><button className="btn sm" disabled={loadingMore} onClick={() => void load(page + 1, true)}>{loadingMore ? <Spinner size={12} /> : <Download size={12} />} Load more runners</button></div>}
        </div>
      )}
    </div>
  );
}

export function GithubActionsPanel({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const [section, setSection] = useState('workflows');
  const sections: [string, string][] = [
    ['workflows', 'Workflows'], ['runs', 'Runs & jobs'], ['artifacts', 'Artifacts'], ['caches', 'Caches'], ['reports', 'Test reports'],
    ['deployments', 'Deployments'], ['secrets', 'Secrets & variables'], ['runners', 'Runners'],
  ];
  return (
    <div className="stack">
      <div className="detail-box">
        <div className="segmented u-wrap-wrap">
          {sections.map(([key, label]) => (
            <button key={key} className={section === key ? 'active' : ''} onClick={() => setSection(key)}>{label}</button>
          ))}
        </div>
      </div>
      {section === 'workflows' && <WorkflowsSection key={`wf:${id}:${repo.fullName}`} id={id} repo={repo} />}
      {section === 'runs' && <RunsSection key={`runs:${id}:${repo.fullName}`} id={id} repo={repo} />}
      {section === 'artifacts' && <ArtifactsSection key={`art:${id}:${repo.fullName}`} id={id} repo={repo} />}
      {section === 'caches' && <CachesSection key={`cache:${id}:${repo.fullName}`} id={id} repo={repo} />}
      {section === 'reports' && <ReportsSection key={`rep:${id}:${repo.fullName}`} id={id} repo={repo} />}
      {section === 'deployments' && <DeploymentsSection key={`dep:${id}:${repo.fullName}`} id={id} repo={repo} />}
      {section === 'secrets' && <SecretsVariablesSection key={`sec:${id}:${repo.fullName}`} id={id} repo={repo} />}
      {section === 'runners' && <RunnersSection key={`run:${id}:${repo.fullName}`} id={id} repo={repo} />}
    </div>
  );
}

// ======================= Packages =======================

export function GithubPackagesPanel({ id, repo }: { id: string; repo: RemoteRepositoryInfo }) {
  const s = useApp();
  const [packageType, setPackageType] = useState('container');
  const [ownerType, setOwnerType] = useState<'' | 'org' | 'user'>('');
  const [packages, setPackages] = useState<RemotePackage[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<RemotePackage | null>(null);
  const [versions, setVersions] = useState<RemotePackageVersion[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsError, setVersionsError] = useState('');
  const [versionsHasMore, setVersionsHasMore] = useState(false);
  const [versionsPage, setVersionsPage] = useState(1);

  const load = useCallback(async (pageArg: number, append: boolean): Promise<void> => {
    if (append) setLoadingMore(true); else setLoading(true);
    setError('');
    try {
      const res = await window.atlas.providers.invoke('listPackages', {
        id, repoFullName: repo.fullName, packageType, ownerType: ownerType || undefined, page: pageArg, perPage: 30,
      });
      setPackages((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.id === x.id))] : res.items);
      setPage(res.page || pageArg); setHasMore(Boolean(res.hasMore));
      if (!append) { setSelected(null); setVersions([]); }
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); setLoadingMore(false); }
  }, [id, repo.fullName, packageType, ownerType]);

  useEffect(() => { void load(1, false); }, [load]);

  const loadVersions = useCallback(async (pkg: RemotePackage, pageArg: number, append: boolean): Promise<void> => {
    setVersionsLoading(true); setVersionsError('');
    try {
      const res = await window.atlas.providers.invoke('listPackageVersions', {
        id, repoFullName: repo.fullName, packageName: pkg.name, packageType: pkg.packageType, ownerType: pkg.ownerType, page: pageArg, perPage: 30,
      });
      setVersions((prev) => append ? [...prev, ...res.items.filter((x) => !prev.some((p) => p.id === x.id))] : res.items);
      setVersionsPage(res.page || pageArg); setVersionsHasMore(Boolean(res.hasMore));
    } catch (err) { setVersionsError(errMsg(err)); setVersions([]); } finally { setVersionsLoading(false); }
  }, [id, repo.fullName]);

  const pick = (pkg: RemotePackage): void => {
    setSelected(pkg); setVersions([]); setVersionsError('');
    void loadVersions(pkg, 1, false);
  };

  const publish = async (): Promise<void> => {
    const v = await s.openForm({
      title: 'Publish package', submitLabel: 'Publish', size: 'lg',
      description: 'Publishes a container image to GitHub Container Registry (ghcr.io) or an npm package to GitHub Packages. For container images, the optional file is used as an OCI layer (a tar archive). For npm, provide the .tgz tarball.',
      fields: [
        { name: 'packageType', label: 'Package type', type: 'select', value: 'container', options: [{ value: 'container', label: 'Container (GHCR OCI image)' }, { value: 'npm', label: 'npm package' }] },
        { name: 'name', label: 'Package / image name', required: true, placeholder: 'my-app or @owner/my-package' },
        { name: 'version', label: 'Version / image tag', required: true, placeholder: 'latest or 1.2.3' },
        { name: 'registryUrl', label: 'Registry URL (optional)', placeholder: 'https://ghcr.io or https://npm.pkg.github.com' },
        { name: 'filePath', label: 'Local file path (optional)', placeholder: 'C:\\path\\to\\layer.tar or package.tgz' },
        { name: 'dataBase64', label: 'Or base64 file content (optional)', type: 'textarea', rows: 3 },
      ],
      validate: (values) => {
        if (String(values.packageType) === 'npm' && !String(values.filePath).trim() && !String(values.dataBase64).trim()) return 'npm publishing requires a tarball file path or base64 content.';
        if (!String(values.name).trim() || !String(values.version).trim()) return 'Name and version are required.';
        return null;
      },
      onSubmit: async (values) => {
        const res = await window.atlas.providers.invoke('publishPackage', {
          id, repoFullName: repo.fullName, packageType: String(values.packageType),
          name: String(values.name).trim(), version: String(values.version).trim(),
          registryUrl: String(values.registryUrl).trim() || undefined,
          filePath: String(values.filePath).trim() || undefined,
          dataBase64: String(values.dataBase64).trim() || undefined,
        });
        s.toast('success', 'Package published', `${res.name}${res.version ? `:${res.version}` : ''}${res.digest ? ` · ${res.digest.slice(0, 19)}…` : ''}`);
      },
    }).catch((err) => { if (err) s.toast('error', 'Publish failed', errMsg(err)); return null; });
    if (!v) return;
    await load(1, false);
  };

  const deleteVersion = async (pkg: RemotePackage, ver: RemotePackageVersion): Promise<void> => {
    await s.confirmDialog({
      title: `Delete ${pkg.name} version ${ver.version || ver.id}?`, danger: true, confirmLabel: 'Delete version',
      message: 'Deletes this package version from GitHub Packages. This can break consumers pinned to it.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deletePackageVersion', {
          id, repoFullName: repo.fullName, packageName: pkg.name, packageType: pkg.packageType, ownerType: pkg.ownerType, versionId: ver.id,
        });
        s.toast('success', 'Package version deleted', ver.version || ver.id);
        await loadVersions(pkg, 1, false);
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };

  const restoreVersion = async (pkg: RemotePackage, ver: RemotePackageVersion): Promise<void> => {
    try {
      await window.atlas.providers.invoke('restorePackageVersion', {
        id, repoFullName: repo.fullName, packageName: pkg.name, packageType: pkg.packageType, ownerType: pkg.ownerType, versionId: ver.id,
      });
      s.toast('success', 'Package version restored', ver.version || ver.id);
      await loadVersions(pkg, 1, false);
    } catch (err) { s.toast('error', 'Restore failed', errMsg(err)); }
  };

  const deletePackage = async (pkg: RemotePackage): Promise<void> => {
    await s.confirmDialog({
      title: `Delete package ${pkg.name}?`, danger: true, confirmLabel: 'Delete package', message: 'Deletes the entire package and all versions from GitHub Packages. This cannot be undone.',
      onConfirm: async () => {
        await window.atlas.providers.invoke('deletePackage', {
          id, repoFullName: repo.fullName, packageName: pkg.name, packageType: pkg.packageType, ownerType: pkg.ownerType,
        });
        s.toast('success', 'Package deleted', pkg.name);
        setSelected(null); setVersions([]);
        await load(1, false);
      },
    }).catch((err) => { if (err) s.toast('error', 'Delete failed', errMsg(err)); });
  };

  return (
    <div className="stack">
      <div className="detail-box">
        <div className="row wrap u-gap-6">
          <h3 className="u-m-0"><Layers size={13} /> GitHub Packages & container registry</h3>
          <span className="grow" />
          <button className="mini-btn accent" onClick={() => void publish()}><Upload size={12} /> Publish package</button>
          <button className="icon-btn sm" title="Refresh packages" disabled={loading} onClick={() => void load(1, false)}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
        <div className="row wrap u-gap-6 u-mt-8">
          <Field label="Package type">
            <select className="select sm" value={packageType} onChange={(e) => setPackageType(e.target.value)}>
              {['container', 'npm', 'maven', 'nuget', 'rubygems', 'docker'].map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Owner scope">
            <select className="select sm" value={ownerType} onChange={(e) => setOwnerType(e.target.value as '' | 'org' | 'user')}>
              <option value="">Auto (organization then user)</option>
              <option value="org">Organization</option>
              <option value="user">User</option>
            </select>
          </Field>
          <span className="field-hint u-mt-18">Owner: <b>{repo.owner}</b>. Listing uses GitHub Packages REST; publishing supports GHCR OCI container images and npm packages.</span>
        </div>
      </div>
      {error && <div className="notice warn"><AlertTriangle size={14} /><span>{error}</span></div>}
      {selected && (
        <div className="detail-box">
          <div className="row wrap u-gap-6 u-mb-8">
            <Layers size={16} color="var(--accent)" />
            <div className="grow">
              <div className="row wrap u-gap-6">
                <b>{selected.name}</b>
                <span className="badge blue">{selected.packageType}</span>
                {selected.visibility && <span className="badge">{selected.visibility}</span>}
                <span className="badge">{selected.ownerType === 'user' ? 'user' : 'org'} · {selected.owner}</span>
              </div>
              <div className="field-hint u-mt-4">{selected.updatedAt ? `Updated ${relativeTime(selected.updatedAt)}` : 'Package details'}</div>
            </div>
            {selected.htmlUrl && <button className="mini-btn" onClick={() => openExternal(selected.htmlUrl)}><ExternalLink size={12} /> GitHub</button>}
            <button className="mini-btn danger" onClick={() => void deletePackage(selected)}><Trash2 size={12} /> Delete package</button>
            <button className="icon-btn sm" title="Close package detail" onClick={() => { setSelected(null); setVersions([]); }}><X size={13} /></button>
          </div>
          {versionsError && <div className="notice warn u-mb-6"><AlertTriangle size={14} /><span>{versionsError}</span></div>}
          {versionsLoading && versions.length === 0 && <Loading label="Loading package versions…" />}
          {!versionsLoading && versions.length === 0 && !versionsError && <div className="field-hint">No versions reported for this package.</div>}
          {versions.map((ver) => (
            <div key={ver.id} className="list-row">
              <Tag size={13} color="var(--accent)" />
              <div className="lrm">
                <div className="lrt">Version {ver.version || ver.id} {(ver.tags ?? []).map((tg) => <span key={tg} className="badge purple">{tg}</span>)} <span className="badge">id {ver.id}</span></div>
                <div className="lrs">{ver.createdAt ? `Created ${relativeTime(ver.createdAt)}` : ''}{ver.updatedAt ? ` · updated ${relativeTime(ver.updatedAt)}` : ''}{ver.metadata ? ` · ${Object.keys(ver.metadata).slice(0, 4).join(', ')}` : ''}</div>
              </div>
              {ver.htmlUrl && <button title="Open in browser" className="mini-btn" onClick={() => openExternal(ver.htmlUrl)}><ExternalLink size={12} /></button>}
              <button className="mini-btn" title="Restore deleted version" onClick={() => void restoreVersion(selected, ver)}><RefreshCw size={12} /> Restore</button>
              <button className="mini-btn danger" onClick={() => void deleteVersion(selected, ver)}><Trash2 size={12} /> Delete</button>
            </div>
          ))}
          {versionsHasMore && <div className="row u-mt-6"><button className="btn sm" disabled={versionsLoading} onClick={() => void loadVersions(selected, versionsPage + 1, true)}>{versionsLoading ? <Spinner size={12} /> : <Download size={12} />} Load more versions</button></div>}
        </div>
      )}
      {loading && packages.length === 0 && <div className="detail-box"><Loading label="Loading packages…" /></div>}
      {!loading && packages.length === 0 && !error && <div className="detail-box"><EmptyState icon={<Layers size={22} />} title={`No ${packageType} packages found`} actions={<button className="btn sm" onClick={() => void publish()}><Upload size={13} /> Publish a package</button>}>Packages published by this owner with package type <code>{packageType}</code> will appear here.</EmptyState></div>}
      {packages.length > 0 && (
        <div className="detail-box">
          {packages.map((pkg) => (
              <div
                className="list-row u-w-100pct u-text-left u-cursor-pointer"
                role="button"
                tabIndex={0}
                style={{ background: selected?.id === pkg.id ? 'var(--bg-selected)' : 'transparent', borderLeft: 0, borderRight: 0, borderBottom: 0 }}
                onClick={() => pick(pkg)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(pkg); }
                }}
              >
                <Layers size={14} color="var(--accent)" />
                <span className="lrm">
                  <span className="lrt">{pkg.name} <span className="badge blue">{pkg.packageType}</span> {pkg.visibility && <span className={`badge ${pkg.visibility === 'public' ? 'green' : ''}`}>{pkg.visibility}</span>} {pkg.versionCount !== undefined && <span className="badge">{pkg.versionCount} versions</span>}</span>
                  <span className="lrs">{pkg.ownerType === 'user' ? 'user' : 'org'} {pkg.owner} · {pkg.updatedAt ? `updated ${relativeTime(pkg.updatedAt)}` : 'package'}</span>
                </span>
                {pkg.htmlUrl && <button type="button" className="mini-btn" title="Open package on provider" aria-label={`Open ${pkg.name} on provider`} onClick={(e) => { e.stopPropagation(); openExternal(pkg.htmlUrl); }}><ExternalLink size={12} /></button>}
                <ChevronRight size={13} />
              </div>
          ))}
          {hasMore && <div className="row u-mt-6"><button className="btn sm" disabled={loadingMore} onClick={() => void load(page + 1, true)}>{loadingMore ? <Spinner size={12} /> : <Download size={12} />} Load more packages</button></div>}
        </div>
      )}
    </div>
  );
}
