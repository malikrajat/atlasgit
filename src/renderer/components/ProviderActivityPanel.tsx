import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Clock, Play, RefreshCw, Trash2, Zap } from 'lucide-react';
import { useApp } from '../store';
import { relativeTime } from '../utils/format';
import { invokeProviderActionRaw } from '../tauriApi';
import {
  clearProviderAudit, clearProviderQueue, flushProviderQueue, listProviderAudit, listProviderQueue,
  queuedTargetSummary, removeQueueItem, type ProviderAuditEntry, type ProviderQueueItem,
} from '../utils/providerQueue';

interface RateLimitStatus {
  label?: string;
  available?: boolean;
  status?: number;
  remaining?: number;
  limit?: number;
  reset?: number;
  resetAt?: string;
  retryAfterSeconds?: number;
  throttled?: boolean;
  updatedAt?: string;
  lastError?: string;
}

export function ProviderActivityPanel() {
  const s = useApp();
  const [limits, setLimits] = useState<Record<string, RateLimitStatus>>({});
  const [loading, setLoading] = useState(false);
  const [audit, setAudit] = useState<ProviderAuditEntry[]>(() => listProviderAudit());
  const [queue, setQueue] = useState<ProviderQueueItem[]>(() => listProviderQueue());
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [batchAction, setBatchAction] = useState('commentIssue');
  const [batchArgs, setBatchArgs] = useState('{\n  "issueKey": "#1",\n  "body": "Batch update from AtlasGit"\n}');
  const [batchSelected, setBatchSelected] = useState<string[]>([]);
  const [batchResult, setBatchResult] = useState<{ succeeded: number; failed: number; results: { id: string; action: string; ok: boolean; error?: string }[] } | null>(null);
  const providerLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of s.providers) map[p.id] = p.label;
    return map;
  }, [s.providers]);

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    const next: Record<string, RateLimitStatus> = {};
    await Promise.all(s.providers.map(async (p) => {
      try {
        next[p.id] = await window.atlas.providers.invoke('getRateLimitStatus', { id: p.id });
      } catch {
        next[p.id] = { available: false };
      }
    }));
    setLimits(next);
    setAudit(listProviderAudit());
    setQueue(listProviderQueue());
    setLoading(false);
  }, [s.providers]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const onAudit = (): void => {
      setAudit(listProviderAudit());
      setQueue(listProviderQueue());
    };
    window.addEventListener('atlas:provider-audit', onAudit);
    window.addEventListener('atlas:provider-queue', onAudit);
    return () => {
      window.removeEventListener('atlas:provider-audit', onAudit);
      window.removeEventListener('atlas:provider-queue', onAudit);
    };
  }, []);

  const flushQueue = async (): Promise<void> => {
    if (!queue.length) return;
    setBusy('flush'); setMessage('');
    try {
      const res = await flushProviderQueue(
        (action, args) => invokeProviderActionRaw(action, args),
        providerLabels,
        { force: true },
      );
      setMessage(`Replayed ${res.processed} write(s); ${res.failed} failed; ${res.remaining} remaining in queue.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy('');
      setAudit(listProviderAudit());
      setQueue(listProviderQueue());
    }
  };

  const providerName = (id: string, label?: string): string => label || providerLabels[id] || id || 'Provider';

  const runBatch = async (): Promise<void> => {
    if (!batchSelected.length) { setMessage('Select at least one integration account for the batch.'); return; }
    let parsedArgs: Record<string, unknown>;
    try {
      const parsed = JSON.parse(batchArgs || '{}') as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Arguments must be a JSON object.');
      parsedArgs = parsed as Record<string, unknown>;
    } catch (err) {
      setMessage(`Invalid batch arguments JSON: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    setBusy('batch'); setMessage(''); setBatchResult(null);
    try {
      const res = await window.atlas.providers.invoke('batchProviderActions', {
        calls: batchSelected.map((id) => ({ id, action: batchAction, args: parsedArgs })),
      });
      setBatchResult(res);
      setMessage(`Batch finished: ${res.succeeded} succeeded, ${res.failed} failed.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally { setBusy(''); }
  };

  return (
    <div className="u-mt-18 u-pt-14 u-bt-1-solid-border-soft">
      <div className="row u-mb-8">
        <h3 className="u-m-0"><Zap size={15} /> Provider rate limits, retries, offline queue & activity</h3>
        <span className="grow" />
        <button className="mini-btn" disabled={loading} onClick={() => void refresh()}>
          {loading ? <RefreshCw size={12} className="spin" /> : <RefreshCw size={12} />} Refresh status
        </button>
      </div>
      <p className="field-hint u-mb-10">
        Provider requests automatically retry transient failures and HTTP 429/5xx responses with exponential backoff (honoring Retry-After).
        Rate-limit headers from the latest responses are shown below. Provider writes that fail because the network is unavailable are queued locally and replayed when connectivity returns.
      </p>
      {message && <div className="notice info u-mb-8"><Check size={14} /><span>{message}</span></div>}
      <div className="integration-grid u-mb-12">
        {s.providers.map((p) => {
          const st = limits[p.id];
          const hasData = Boolean(st && st.available);
          const throttled = Boolean(st?.throttled);
          return (
            <div key={p.id} className="integration-card">
              <div className="row u-gap-8">
                <b className="grow u-fs-12-5">{p.label}</b>
                {throttled ? <span className="badge amber"><AlertTriangle size={11} /> throttled</span> : hasData ? <span className="badge green"><Check size={11} /> tracked</span> : <span className="badge">idle</span>}
              </div>
              {hasData ? (
                <div className="field-hint u-mt-6">
                  {st?.remaining !== undefined && st?.limit !== undefined
                    ? <>Remaining <b>{st.remaining}</b> / {st.limit}{st.resetAt ? ` · resets ${relativeTime(st.resetAt)}` : ''}</>
                    : <>Last response HTTP {st?.status ?? 'ok'}{st?.resetAt ? ` · reset ${relativeTime(st.resetAt)}` : ''}</>}
                  {st?.retryAfterSeconds ? ` · Retry-After ${st.retryAfterSeconds}s` : ''}
                  {st?.updatedAt ? <><br />Updated {relativeTime(st.updatedAt)}</> : null}
                  {st?.lastError ? <><br />Last error: {st.lastError}</> : null}
                </div>
              ) : (
                <div className="field-hint u-mt-6">No rate-limit headers captured yet. Test or use this integration to populate status.</div>
              )}
            </div>
          );
        })}
      </div>

      <div className="detail-box u-mb-10">
        <div className="row u-mb-6">
          <b className="u-fs-12-5"><Clock size={13} /> Offline write queue ({queue.length})</b>
          <span className="grow" />
          <button className="mini-btn accent" disabled={!queue.length || busy === 'flush'} onClick={() => void flushQueue()}>
            {busy === 'flush' ? <RefreshCw size={11} className="spin" /> : <Play size={11} />} Retry queued writes
          </button>
          <button className="mini-btn" disabled={!queue.length} onClick={() => { clearProviderQueue(); setQueue([]); }}><Trash2 size={11} /> Clear</button>
        </div>
        {queue.length === 0 && <div className="field-hint">No queued provider writes. Writes are queued automatically only when the network is unreachable.</div>}
        {queue.map((item) => (
          <div key={item.id} className="list-row">
            <span className="badge amber">queued</span>
            <div className="lrm">
              <div className="lrt"><b>{item.action}</b> <span className="dim">{providerName(item.providerId, item.providerLabel)}{queuedTargetSummary(item) ? ` · ${queuedTargetSummary(item)}` : ''}</span></div>
              <div className="lrs">Queued {relativeTime(item.time)} · attempts {item.attempts}{item.lastError ? ` · ${item.lastError}` : ''}</div>
            </div>
            <button className="mini-btn danger" title="Remove queued write" onClick={() => { removeQueueItem(item.id); setQueue(listProviderQueue()); }}><Trash2 size={11} /></button>
          </div>
        ))}
      </div>

      <div className="detail-box u-mt-10">
        <div className="row u-mb-6">
          <b className="u-fs-12-5"><Zap size={13} /> Cross-account batch write</b>
          <span className="grow" />
          <button className="mini-btn accent" disabled={busy === 'batch' || !batchSelected.length} onClick={() => void runBatch()}>
            {busy === 'batch' ? <RefreshCw size={11} className="spin" /> : <Play size={11} />} Run batch
          </button>
        </div>
        <p className="field-hint u-mb-6">Fan out one provider action to multiple configured accounts in a single run. Each call is independent and reports its own success or error.</p>
        <div className="row wrap u-gap-6 u-mb-6">
          <select className="select sm u-w-220" value={batchAction} onChange={(e) => setBatchAction(e.target.value)}>
            <option value="commentIssue">Comment on issue</option>
            <option value="commentPullRequest">Comment on pull request</option>
            <option value="setIssueSubscription">Watch / subscribe issue</option>
            <option value="addPullRequestLabels">Add pull request labels</option>
            <option value="requestPullRequestReviewers">Request PR reviewers</option>
            <option value="setPullRequestState">Close / reopen pull request</option>
            <option value="updateIssueStatus">Update issue status</option>
          </select>
          <div className="row wrap u-gap-4 u-flex-1">
            {s.providers.map((p) => (
              <label key={p.id} className="checkbox u-fs-11-5" title={p.baseUrl}>
                <input type="checkbox" checked={batchSelected.includes(p.id)} onChange={(e) => setBatchSelected((prev) => e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id))} />
                {p.label}
              </label>
            ))}
          </div>
        </div>
        <textarea className="textarea u-mb-6" rows={4} value={batchArgs} onChange={(e) => setBatchArgs(e.target.value)} placeholder='Action args JSON (without id), e.g. {"issueKey":"#42","body":"..."}' />
        {batchResult && (
          <div className="stack sm">
            {batchResult.results.map((r) => (
              <div key={`${r.id}:${r.action}:${r.ok}`} className="row u-gap-4">
                <span className={`badge ${r.ok ? 'green' : 'red'}`}>{r.ok ? 'ok' : 'failed'}</span>
                <span className="u-fs-11-5">{providerName(r.id)} · {r.action}{r.error ? ` — ${r.error}` : ''}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="detail-box">
        <div className="row u-mb-6">
          <b className="u-fs-12-5"><Clock size={13} /> Provider action history ({audit.length})</b>
          <span className="grow" />
          <button className="mini-btn" disabled={!audit.length} onClick={() => { clearProviderAudit(); setAudit([]); }}><Trash2 size={11} /> Clear history</button>
        </div>
        {audit.length === 0 && <div className="field-hint">No provider actions recorded yet. PR creates/comments/reviews/merges, issue changes and repository mutations appear here.</div>}
        {audit.slice(0, 60).map((entry) => (
          <div key={entry.id} className="list-row">
            <span className={`badge ${entry.ok ? 'green' : entry.queued ? 'amber' : 'red'}`}>{entry.ok ? 'ok' : entry.queued ? 'queued' : 'failed'}</span>
            <div className="lrm">
              <div className="lrt"><b>{entry.action}</b> <span className="dim">{providerName(entry.providerId, entry.providerLabel)}{entry.target ? ` · ${entry.target}` : ''}</span></div>
              <div className="lrs">{relativeTime(entry.time)}{entry.message ? ` · ${entry.message}` : ''}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
