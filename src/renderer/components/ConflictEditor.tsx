import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Binary,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  GitMerge,
  Info,
  Lightbulb,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  SquareTerminal,
  Wand2,
  X,
} from 'lucide-react';
import { useApp } from '../store';
import type { ConflictChoice, ConflictFileData, ConflictSegment, RepoSnapshot, TabView } from '../../shared/types';
import { changedLineFlags, countConflictMarkers, resolveSegment, serializeSegments } from '../../shared/conflict';
import { confirmAiSend, continueOperationAction, ensureAiReady } from '../actions';
import { t } from '../i18n';
import { CodeEditor } from './CodeEditor';
import { Spinner } from './ui';

type ConflictTabView = Extract<TabView, { kind: 'conflict' }>;

const CHOICE_LABELS: Record<string, string> = {
  ours: 'Keep current',
  theirs: 'Take incoming',
  both: 'Keep both',
  base: 'Use base',
};

function lineList(text: string): string[] {
  const norm = text.replace(/\r\n/g, '\n');
  const lines = norm.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function CodePanel({ title, badge, badgeClass, text, compare, missing }: { title: string; badge: string; badgeClass: string; text: string; compare?: string[]; missing?: string }) {
  const lines = useMemo(() => lineList(text), [text]);
  const flags = useMemo(() => (compare ? changedLineFlags(lines, compare) : lines.map(() => false)), [lines, compare]);
  return (
    <div className="conflict-pane">
      <div className="conflict-pane-head">
        <span className={`conflict-pane-badge ${badgeClass}`}>{badge}</span>
        <span className="conflict-pane-title" title={title}>{title}</span>
        {missing && <span className="badge amber" title={missing}>{missing}</span>}
      </div>
      <div className="conflict-code">
        {lines.length === 0 && <div className="left-empty">{missing ?? '(empty — file missing on this side)'}</div>}
        {lines.map((l, i) => (
          <div key={i} className={`conflict-line ${flags[i] ? `${badgeClass}-hl` : ''}`}>
            <span className="cl-no">{i + 1}</span>
            <span className="cl-text">{l || ' '}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ConflictEditor({ repoPath, snap, view }: { repoPath: string; snap: RepoSnapshot; tabId: string; view: ConflictTabView }) {
  const s = useApp();
  const revision = s.revisions[repoPath] ?? 0;
  const [file, setFile] = useState<ConflictFileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [segments, setSegments] = useState<ConflictSegment[]>([]);
  const [manual, setManual] = useState(false);
  const [output, setOutput] = useState('');
  const [eol, setEol] = useState('\n');
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState('');
  const [aiSuggestion, setAiSuggestion] = useState<string | null>(null);
  const [aiInfo, setAiInfo] = useState('');
  const [showGuide, setShowGuide] = useState(true);
  const toast = s.toast;
  const op = snap.operation;

  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      const data = await window.atlas.git.invoke(repoPath, 'getConflictFile', { path: view.path });
      setFile(data);
      setSegments(data.segments);
      setManual(false);
      const e = data.workingText.includes('\r\n') ? '\r\n' : '\n';
      setEol(e);
      setOutput(serializeSegments(data.segments, e));
      setActive(0);
      setAiSuggestion(null); setAiInfo('');
    } catch (err) {
      const e = err as { message?: string; stderr?: string };
      setError(`${e.message ?? String(err)}${e.stderr ? `\n${e.stderr}` : ''}`);
    } finally { setLoading(false); }
  }, [repoPath, view.path]);

  useEffect(() => {
    void load();
  }, [load, revision]);

  const conflictEntries = useMemo(() => segments.map((seg, index) => ({ seg, index })).filter((x) => x.seg.type === 'conflict'), [segments]);
  const total = conflictEntries.length;
  const unresolvedBlocks = conflictEntries.filter((x) => !x.seg.resolution).length;
  const suggestedEntries = conflictEntries.filter((x) => !x.seg.resolution && x.seg.suggestion?.choice);
  const markerCount = countConflictMarkers(output);
  const outputHasMarkers = markerCount > 0;
  const activeOrdinal = total > 0 ? Math.min(active, total - 1) : 0;
  const fileList = op.conflicts ?? [];
  const fileIndex = fileList.indexOf(view.path);

  const openSibling = (dir: -1 | 1): void => {
    if (fileList.length < 2) return;
    const idx = fileIndex >= 0 ? fileIndex : 0;
    const next = fileList[(idx + dir + fileList.length) % fileList.length];
    if (next && next !== view.path) s.openConflict(repoPath, next);
  };

  const setManualOutput = (value: string): void => {
    setOutput(value);
    setManual(true);
  };

  const accept = (choice: ConflictChoice, ordinalOverride?: number, quiet = false): boolean => {
    if (manual) {
      if (!quiet) toast('info', 'Manual edits active', 'Use “Reset to conflict blocks” to restore the quick buttons, or keep editing Output directly.');
      return false;
    }
    if (!total) return false;
    const ord = Math.max(0, Math.min(total - 1, ordinalOverride ?? activeOrdinal));
    const entry = conflictEntries[ord];
    if (!entry) return false;
    const next = segments.map((seg, i) => (i === entry.index ? resolveSegment(seg, choice) : seg));
    setSegments(next);
    setOutput(serializeSegments(next, eol));
    // Move to the next unresolved block so the user can keep going without hunting for it.
    const remaining = next.map((seg, i) => ({ seg, i })).filter((x) => x.seg.type === 'conflict' && !x.seg.resolution);
    const conflictIdx = (segIndex: number): number => next.slice(0, segIndex).filter((x) => x.type === 'conflict').length;
    if (remaining.length) {
      const after = remaining.find((x) => conflictIdx(x.i) > ord) ?? remaining[0];
      setActive(conflictIdx(after.i));
    }
    return true;
  };

  const applySuggestion = (ordinal: number): void => {
    const entry = conflictEntries[ordinal];
    const choice = entry?.seg.suggestion?.choice;
    if (!choice) return;
    accept(choice, ordinal);
  };

  const applyAllSuggestions = (): void => {
    if (manual) { toast('info', 'Manual edits active', 'Reset to conflict blocks before applying suggestions.'); return; }
    if (!suggestedEntries.length) { toast('info', 'No suggestions to apply', 'None of the remaining blocks have an obvious suggestion — compare the sides and choose one.'); return; }
    let applied = 0;
    let next = segments;
    for (const entry of conflictEntries) {
      if (entry.seg.resolution) continue;
      const choice = entry.seg.suggestion?.choice;
      if (!choice) continue;
      next = next.map((seg, i) => (i === entry.index ? resolveSegment(seg, choice) : seg));
      applied += 1;
    }
    setSegments(next);
    setOutput(serializeSegments(next, eol));
    const remaining = next.filter((seg) => seg.type === 'conflict' && !seg.resolution).length;
    toast('success', `Applied ${applied} suggestion${applied === 1 ? '' : 's'}`, remaining
      ? `${remaining} block(s) still need your decision. Review Output, then save.`
      : 'All blocks are now resolved in Output. Review the result and click Save & Mark Resolved.');
  };

  const acceptAllRemaining = (choice: Exclude<ConflictChoice, 'custom'>): void => {
    if (manual) { toast('info', 'Manual edits active', 'Reset to conflict blocks before using the batch buttons.'); return; }
    const pending = conflictEntries.filter((x) => !x.seg.resolution);
    if (!pending.length) return;
    const next = segments.map((seg) => (seg.type === 'conflict' && !seg.resolution ? resolveSegment(seg, choice) : seg));
    setSegments(next);
    setOutput(serializeSegments(next, eol));
    toast('info', `All remaining blocks: ${CHOICE_LABELS[choice] ?? choice}`, 'Review the Output below, then click Save & Mark Resolved. Nothing is written until you save.');
  };

  const resetBlocks = (): void => {
    if (!file) return;
    setSegments(file.segments);
    setManual(false);
    setOutput(serializeSegments(file.segments, eol));
    setActive(0);
    setAiSuggestion(null);
  };

  const saveFile = async (markResolved: boolean): Promise<void> => {
    if (!file) return;
    if (markResolved && outputHasMarkers) {
      toast('warning', 'Conflict markers remain', `${markerCount} conflict marker block(s) are still in Output. Resolve every block (or remove the markers by hand) before marking the file resolved.`);
      return;
    }
    if (markResolved && unresolvedBlocks > 0 && !manual) {
      toast('warning', 'Unresolved conflicts', `Accept each conflict block (or apply suggestions) before marking the file resolved. ${unresolvedBlocks} block(s) still need a decision.`);
      return;
    }
    setBusy(markResolved ? 'resolve' : 'save');
    try {
      const res = await s.git(repoPath, 'resolveConflict', { path: view.path, content: output, markResolved }, { silent: true });
      const after = res as unknown as RepoSnapshot;
      toast('success', markResolved ? 'File marked as resolved' : 'File saved', markResolved ? `${view.path} was saved and staged with git add.` : view.path);
      if (markResolved) {
        const remainingConflicts = after.operation?.conflicts ?? [];
        if (after.operation?.kind && remainingConflicts.length === 0) {
          toast('info', 'All conflicts are resolved', `Click “Continue ${after.operation.kind}” to finish the operation.`);
        } else if (remainingConflicts.length > 0) {
          const next = remainingConflicts.find((p) => p !== view.path) ?? remainingConflicts[0];
          toast('info', `${remainingConflicts.length} conflicted file(s) left`, next && next !== view.path ? `Opening ${next} — the next conflicted file.` : 'Review the next conflict in the Merge Tool.');
          if (next && next !== view.path) {
            s.openConflict(repoPath, next);
            return;
          }
        }
      }
      await load();
    } catch (err) {
      const e = err as { message?: string; stderr?: string };
      toast('error', markResolved ? 'Could not mark resolved' : 'Save failed', `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.split('\n').slice(0, 4).join('\n')}` : ''}`);
    } finally { setBusy(''); }
  };

  const runAi = async (): Promise<void> => {
    if (!file) return;
    if (!(await ensureAiReady())) return;
    if (!(await confirmAiSend(`Send the current, base and incoming versions of ${view.path} to your AI provider to suggest a merged file?`, 'conflict-resolution'))) return;
    setBusy('ai');
    setAiInfo('');
    try {
      const res = await window.atlas.ai.invoke('generate', { feature: 'conflict-resolution', repoPath, payload: { path: view.path } });
      setAiSuggestion(res.text.replace(/^```[a-zA-Z]*\r?\n/, '').replace(/```\s*$/, ''));
      setAiInfo(t('AI merge suggestion ready') + ` · ${res.model}`);
      useApp.getState().notify('success', t('AI merge suggestion ready'), `${view.path} · ${res.model}`, { toast: false });
    } catch (err) {
      const hint = suggestedEntries.length ? ' You can still use the plain-language suggestions in each conflict block below.' : ' Compare Current and Incoming below and pick a side, or edit Output directly.';
      toast('error', 'AI conflict resolution failed', `${(err as { message?: string }).message ?? String(err)}${hint}`);
      useApp.getState().notify('error', t('Operation failed'), `${t('The following error occurred:')} ${(err as { message?: string }).message ?? String(err)}`, { toast: false });
    } finally { setBusy(''); }
  };

  const applySuggestionText = (): void => {
    if (aiSuggestion === null) return;
    setOutput(aiSuggestion.endsWith('\n') ? aiSuggestion : `${aiSuggestion}\n`);
    setManual(true);
    setAiSuggestion(null);
    toast('success', 'Suggestion placed in Output', 'Review the merged result, edit if needed, then Save & Mark Resolved.');
  };

  const continueOp = async (): Promise<void> => {
    if (!op.kind || op.kind === 'bisect') return;
    setBusy('continue');
    try {
      const done = await continueOperationAction(repoPath, op.kind);
      if (done) s.backToGraph(repoPath);
    } finally { setBusy(''); }
  };

  const resolveBinary = async (choice: 'ours' | 'theirs' | 'base'): Promise<void> => {
    setBusy(choice);
    try {
      const res = await s.git(repoPath, 'resolveBinaryConflict', { path: view.path, choice }, { silent: true });
      const label = choice === 'ours' ? 'current' : choice === 'theirs' ? 'incoming' : 'base';
      toast('success', `Kept the ${label} version`, `${view.path} is staged as resolved.`);
      const after = res as unknown as RepoSnapshot;
      if (after.operation?.kind && (after.operation.conflicts?.length ?? 0) === 0) {
        toast('info', 'All conflicts are resolved', `Click “Continue ${after.operation.kind}” to finish.`);
      }
      await load();
    } catch (err) {
      const e = err as { message?: string; stderr?: string };
      toast('error', 'Could not resolve binary conflict', `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.split('\n')[0]}` : ''}`);
    } finally { setBusy(''); }
  };

  // Keyboard helpers: Alt+Left/Right moves between conflict blocks, Alt+1..4 accepts a side on the active block.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.altKey || e.ctrlKey || e.metaKey || manual || !total) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.closest('.cm-editor') || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        setActive((activeOrdinal + (e.key === 'ArrowRight' ? 1 : total - 1)) % total);
        return;
      }
      const map: Record<string, ConflictChoice> = { '1': 'ours', '2': 'theirs', '3': 'both', '4': 'base' };
      const choice = map[e.key];
      if (choice) { e.preventDefault(); accept(choice); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const headerBack = (): void => { void s.refreshRepo(repoPath); s.backToGraph(repoPath); };
  const opTitle = op.kind === 'rebase' ? 'Rebase' : op.kind === 'merge' ? 'Merge' : op.kind === 'cherry-pick' ? 'Cherry-pick' : op.kind === 'revert' ? 'Revert' : 'operation';

  const navCluster = fileList.length > 1 ? (
    <span className="conflict-file-nav" title="Switch between conflicted files">
      <button className="icon-btn xs" title="Previous conflicted file" onClick={() => openSibling(-1)}><ChevronLeft size={14} /></button>
      <span className="dim u-fs-11-5">{Math.max(0, fileIndex) + 1} / {fileList.length} files</span>
      <button className="icon-btn xs" title="Next conflicted file" onClick={() => openSibling(1)}><ChevronRight size={14} /></button>
    </span>
  ) : null;

  if (loading && !file) {
    return <div className="conflict-view"><div className="conflict-top"><div className="ct-title"><GitMerge size={16} color="var(--warning)" /> {view.path}</div></div><div className="empty-state"><Spinner size={22} /><p>Reading conflict stages from the Git index…</p></div></div>;
  }
  if (error && !file) {
    return (
      <div className="conflict-view">
        <div className="conflict-top">
          <button className="mini-btn" onClick={headerBack}><ArrowLeft size={13} /> Back</button>
          <div className="ct-title"><AlertTriangle size={16} color="var(--danger)" /> {view.path}</div>
          <button className="mini-btn" onClick={() => void load()}><RefreshCw size={12} /> Retry</button>
        </div>
        <div className="notice error u-m-14"><AlertTriangle size={15} /><span className="u-ws-pre-wrap">{error}</span></div>
      </div>
    );
  }
  if (!file) return null;

  const oursLines = lineList(file.oursText);
  const theirsLines = lineList(file.theirsText);
  const canContinueNow = Boolean(op.kind && op.kind !== 'bisect' && fileList.length === 0);

  if (file.binary) {
    return (
      <div className="conflict-view">
        <div className="conflict-top">
          <button className="mini-btn" onClick={headerBack}><ArrowLeft size={13} /> Back</button>
          <div className="ct-title"><Binary size={16} color="var(--warning)" /> {view.path} <span className="badge amber">Binary conflict</span></div>
          {navCluster}
          {canContinueNow && <button className="btn primary sm" disabled={busy !== ''} onClick={() => void continueOp()}><Play size={13} /> Continue {op.kind}</button>}
          <button className="icon-btn sm" title="Close conflict editor" onClick={headerBack}><X size={16} /></button>
        </div>
        <div className="empty-state">
          <div className="es-icon"><Binary size={22} /></div>
          <h3>This binary file changed on both sides</h3>
          <p>{file.summary ?? 'Binary files cannot be merged line by line. Choose which version to keep; the file is then saved and staged as resolved.'}</p>
          <div className="stack sm u-w-min-560-92pct u-text-left">
            <div className="notice info"><Info size={14} /><span><b>Current:</b> {file.oursLabel}</span></div>
            <div className="notice info"><Info size={14} /><span><b>Incoming:</b> {file.theirsLabel}</span></div>
            {file.existsBase && <div className="notice"><Info size={14} /><span><b>Base:</b> {file.baseLabel}</span></div>}
          </div>
          <div className="row wrap u-mt-8 u-jc-center">
            <button className="btn primary" disabled={busy !== ''} onClick={() => void resolveBinary('ours')}><Check size={14} /> {busy === 'ours' ? 'Saving…' : 'Keep Current Version'}</button>
            <button className="btn" disabled={busy !== ''} onClick={() => void resolveBinary('theirs')}><Check size={14} /> {busy === 'theirs' ? 'Saving…' : 'Keep Incoming Version'}</button>
            {file.existsBase && <button className="btn" disabled={busy !== ''} onClick={() => void resolveBinary('base')}><RotateCcw size={14} /> {busy === 'base' ? 'Saving…' : 'Use Base Version'}</button>}
          </div>
          <p className="dim u-fs-11-5">Nothing is saved until you choose a version. You can also open an external merge tool from Preferences ▸ Tools & Agents.</p>
        </div>
      </div>
    );
  }

  const resolvedClass = outputHasMarkers || unresolvedBlocks ? 'amber' : 'green';
  const statusText = outputHasMarkers || unresolvedBlocks
    ? `${unresolvedBlocks || markerCount} conflict${(unresolvedBlocks || markerCount) === 1 ? '' : 's'} left`
    : (manual && !outputHasMarkers ? 'Ready to save' : 'All blocks resolved');

  return (
    <div className="conflict-view">
      <div className="conflict-top">
        <button className="mini-btn" onClick={headerBack}><ArrowLeft size={13} /> Back</button>
        <div className="ct-title">
          <AlertTriangle size={16} color={outputHasMarkers || unresolvedBlocks ? 'var(--warning)' : 'var(--success)'} /> {view.path}
          <span className={`badge ${resolvedClass}`}>{statusText}</span>
          {op.kind && <span className="badge blue">{op.kind}</span>}
        </div>
        {navCluster}
        <button className={`mini-btn ${showGuide ? 'accent' : ''}`} title="Show or hide the plain-language resolution guide" onClick={() => setShowGuide((v) => !v)}><Lightbulb size={12} /> Guide</button>
        <button className="mini-btn accent" disabled={busy !== ''} title="Ask your configured AI provider for a merged version. You review it before anything is applied." onClick={() => void runAi()}>{busy === 'ai' ? <Spinner size={12} /> : <Wand2 size={12} />} {t('Suggest resolution with AI')}</button>
        <button className="mini-btn" title="Open this file in the configured external merge tool" onClick={async () => { try { await window.atlas.git.invoke(repoPath, 'openInExternal', { tool: 'merge', path: repoPath, file: view.path }); } catch (err) { toast('error', 'External merge tool unavailable', (err as { message?: string }).message ?? String(err)); } }}><SquareTerminal size={12} /> External merge tool</button>
        {canContinueNow && <button className="btn primary sm" disabled={busy !== ''} onClick={() => void continueOp()}><Play size={13} /> Continue {op.kind}</button>}
        <button className="mini-btn" disabled={busy !== ''} onClick={() => void saveFile(false)}><Save size={12} /> {t('Save')}</button>
        <button className="btn primary sm" disabled={busy !== '' || outputHasMarkers} onClick={() => void saveFile(true)} title={outputHasMarkers ? 'Resolve all conflict markers first' : 'Save the merged file and stage it with git add'}><Check size={13} /> {busy === 'resolve' ? 'Saving…' : t('Save & Mark Resolved')}</button>
        <button className="icon-btn sm" title="Close conflict editor" onClick={headerBack}><X size={16} /></button>
      </div>

      {showGuide && (
        <div className="conflict-guide">
          <div className="cg-step"><b>1</b><span>Compare the three panels: <b>A Current</b> (your side / target), <b>B Base</b> (where both started), <b>C Incoming</b> (changes being applied).</span></div>
          <div className="cg-step"><b>2</b><span>For each conflict block click <b>Keep current</b>, <b>Take incoming</b>, <b>Keep both</b> or <b>Use base</b> — or edit the <b>Output</b> directly. When unsure, follow the suggestion.</span></div>
          <div className="cg-step"><b>3</b><span>Click <b>Save &amp; Mark Resolved</b> to write the file and stage it. When no conflicts remain, click <b>Continue {opTitle.toLowerCase()}</b>.</span></div>
          <div className="cg-keys">Shortcuts: <kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd> block · <kbd>Alt</kbd>+<kbd>1</kbd> current · <kbd>Alt</kbd>+<kbd>2</kbd> incoming · <kbd>Alt</kbd>+<kbd>3</kbd> both · <kbd>Alt</kbd>+<kbd>4</kbd> base</div>
        </div>
      )}

      {file.summary && !outputHasMarkers && unresolvedBlocks === 0 && (
        <div className="notice u-m-0-12-8 u-bc-color-mix-in-srgb-success-40pct-border">
          <Check size={15} color="var(--success)" /><span>{file.summary}</span>
        </div>
      )}
      {error && <div className="notice error u-m-0-12-8"><AlertTriangle size={14} /><span className="u-ws-pre-wrap">{error}</span></div>}

      <div className="conflict-panes">
        <CodePanel title={file.oursLabel} badge="A" badgeClass="ours" text={file.oursText} compare={theirsLines} missing={file.existsOurs === false ? 'Deleted on current side' : undefined} />
        <CodePanel title={file.baseLabel} badge="B" badgeClass="base" text={file.baseText || '(no common ancestor content — add/add conflict)'} compare={oursLines} missing={file.existsBase === false ? 'No base version' : undefined} />
        <CodePanel title={file.theirsLabel} badge="C" badgeClass="theirs" text={file.theirsText} compare={oursLines} missing={file.existsTheirs === false ? 'Deleted on incoming side' : undefined} />
      </div>

      {aiSuggestion !== null && (
        <div className="ai-preview-panel">
          <div className="row"><Sparkles size={14} color="var(--accent)" /><b className="u-fs-12-5">AI merge suggestion</b><span className="dim u-fs-11-5">{aiInfo}</span></div>
          <pre>{aiSuggestion}</pre>
          <div className="row">
            <button className="btn primary sm" onClick={applySuggestionText}><Check size={13} /> {t('Apply to Output')}</button>
            <button className="btn sm" onClick={() => { setAiSuggestion(null); setAiInfo(''); }}>Discard suggestion</button>
            <span className="dim u-fs-11-5">Applying only fills the Output editor. Nothing is saved or staged until you click Save & Mark Resolved.</span>
          </div>
        </div>
      )}

      <div className="conflict-output-pane">
        <div className="conflict-output-head">
          <span className="coh-title">{t('Output')}</span>
          {total > 0 && <span className={`badge ${manual ? 'amber' : unresolvedBlocks ? 'blue' : 'green'}`}>conflict {total ? activeOrdinal + 1 : 0} of {total}{manual ? ' · manual output' : unresolvedBlocks === 0 ? ' · all blocks resolved' : ` · ${unresolvedBlocks} unresolved`}</span>}
          {!manual && total > 1 && (
            <>
              <button className="icon-btn sm" title="Previous conflict block (Alt+Left)" onClick={() => setActive((activeOrdinal - 1 + total) % total)}><ChevronLeft size={15} /></button>
              <button className="icon-btn sm" title="Next conflict block (Alt+Right)" onClick={() => setActive((activeOrdinal + 1) % total)}><ChevronRight size={15} /></button>
            </>
          )}
          <span className="coh-spacer" />
          {manual && <span className="badge amber">Manual edits — quick buttons disabled</span>}
          <button className="mini-btn" title="Reset output and all conflict choices to the original conflicted file" onClick={resetBlocks}><RotateCcw size={12} /> Reset to conflict blocks</button>
          <button className="mini-btn" title="Reload conflicts from disk" onClick={() => void load()}><RefreshCw size={12} /></button>
        </div>
        {!manual && unresolvedBlocks > 0 && total > 0 && (
          <div className="conflict-batch">
            <button className="mini-btn accent" disabled={busy !== '' || suggestedEntries.length === 0} title={suggestedEntries.length ? 'Apply the deterministic suggestions to every block that has one' : 'No blocks currently have a suggestion'} onClick={applyAllSuggestions}><Lightbulb size={12} /> {t('Apply all suggestions')} ({suggestedEntries.length})</button>
            <span className="dim u-fs-11">All remaining:</span>
            <button className="mini-btn" title="Keep the current side for every unresolved block" onClick={() => acceptAllRemaining('ours')}>Keep current</button>
            <button className="mini-btn" title="Take the incoming side for every unresolved block" onClick={() => acceptAllRemaining('theirs')}>Take incoming</button>
            <button className="mini-btn" title="Keep both sides (current then incoming) for every unresolved block" onClick={() => acceptAllRemaining('both')}>Keep both</button>
            <span className="dim u-fs-11">Batch choices only change Output until you save.</span>
          </div>
        )}
        <div className="conflict-output-wrap">
          <div className="conflict-segment-list">
            {total === 0 && <div className="left-empty">{outputHasMarkers ? `${markerCount} conflict marker block(s) were detected in the output. Use Reset to reload the block list.` : 'No conflict blocks remain in this file. Review Output, then click Save & Mark Resolved.'}</div>}
            {conflictEntries.map((entry, ordinal) => {
              const seg = entry.seg;
              const isActive = ordinal === activeOrdinal && !manual;
              const resolved = Boolean(seg.resolution);
              const sug = seg.suggestion;
              return (
                <div
                  key={entry.index}
                  className={`conflict-seg-card ${isActive ? 'active' : ''} ${resolved && !manual ? 'resolved' : ''}`}
                  role={manual ? undefined : 'button'}
                  tabIndex={manual ? -1 : 0}
                  aria-current={isActive ? 'true' : undefined}
                  onClick={() => { if (!manual) setActive(ordinal); }}
                  onKeyDown={(e) => {
                    if (manual || e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActive(ordinal); }
                  }}
                >
                  <div className="conflict-seg-head">
                    <span className="csg-label"><CircleDot size={11} /> Conflict {ordinal + 1}</span>
                    <button className={`csg-btn ${seg.resolution === 'ours' ? 'on' : ''}`} disabled={manual} onClick={(e) => { e.stopPropagation(); accept('ours', ordinal); }} title="Keep the current version for this block (Alt+1)">Keep current</button>
                    <button className={`csg-btn ${seg.resolution === 'theirs' ? 'on' : ''}`} disabled={manual} onClick={(e) => { e.stopPropagation(); accept('theirs', ordinal); }} title="Take the incoming version for this block (Alt+2)">Take incoming</button>
                    <button className={`csg-btn ${seg.resolution === 'both' ? 'on' : ''}`} disabled={manual} onClick={(e) => { e.stopPropagation(); accept('both', ordinal); }} title="Keep both versions (current then incoming) (Alt+3)">Keep both</button>
                    <button className={`csg-btn ${seg.resolution === 'base' ? 'on' : ''}`} disabled={manual} onClick={(e) => { e.stopPropagation(); accept('base', ordinal); }} title="Use the common ancestor version (Alt+4)">Use base</button>
                  </div>
                  {!manual && !resolved && sug && (
                    <div className={`conflict-suggestion ${sug.confidence}`}>
                      <Lightbulb size={12} />
                      <div className="csg-main">
                        <b>Suggested: {sug.label}{sug.confidence !== 'high' ? ` (${sug.confidence} confidence)` : ''}</b>
                        <span>{sug.reason}</span>
                      </div>
                      {sug.choice && <button className="mini-btn accent" title="Apply this suggestion to the block (nothing is saved yet)" onClick={(e) => { e.stopPropagation(); applySuggestion(ordinal); }}>Apply suggestion</button>}
                    </div>
                  )}
                  <div className="conflict-seg-preview">
                    {manual ? (
                      <span className="dim">Quick choices are disabled while Output has manual edits. Use “Reset to conflict blocks” to bring back the buttons and suggestions.</span>
                    ) : resolved ? (
                      (seg.resolved ?? []).map((l, i) => <div key={i}>{l || ' '}</div>)
                    ) : (
                      <>
                        <div className="marker">{'<<<<<<<'} CURRENT (A)</div>
                        {(seg.ours ?? []).map((l, i) => <div key={`o${i}`}>{l || ' '}</div>)}
                        {(seg.base ?? []).length > 0 && <div className="marker">{'|||||||'} BASE (B)</div>}
                        {(seg.base ?? []).map((l, i) => <div key={`b${i}`} className="dim">{l || ' '}</div>)}
                        <div className="marker">{'======='}</div>
                        {(seg.theirs ?? []).map((l, i) => <div key={`t${i}`}>{l || ' '}</div>)}
                        <div className="marker">{'>>>>>>>'} INCOMING (C)</div>
                      </>
                    )}
                  </div>
                  {!manual && !resolved && isActive && (
                    <div className="row wrap u-p-6-7 u-gap-5 u-bt-1-solid-border-soft u-bg-bg-panel">
                      <span className="dim u-fs-11 u-mr-2">Active block:</span>
                      <button className="mini-btn accent" onClick={(e) => { e.stopPropagation(); accept('ours'); }}>Keep current (A)</button>
                      <button className="mini-btn" onClick={(e) => { e.stopPropagation(); accept('theirs'); }}>Take incoming (C)</button>
                      <button className="mini-btn" onClick={(e) => { e.stopPropagation(); accept('both'); }}>Keep both (A + C)</button>
                      <button className="mini-btn" onClick={(e) => { e.stopPropagation(); accept('base'); }}>Use base (B)</button>
                      {sug?.choice && <button className="mini-btn" onClick={(e) => { e.stopPropagation(); applySuggestion(ordinal); }}><Lightbulb size={11} /> {sug.label}</button>}
                    </div>
                  )}
                </div>
              );
            })}
            <div className="notice u-fs-11-5">
              <Info size={14} />
              <span>
                <b>Current (A)</b> is your side, <b>Base (B)</b> is the common ancestor, <b>Incoming (C)</b> is what is being applied.
                Choose an option per block or edit Output directly. Suggestions are advisory — “Save &amp; Mark Resolved” writes the file and runs <code>git add</code>.
                {fileList.length > 0 && ` ${fileList.length} conflicted file(s) left in this ${opTitle.toLowerCase()}.`}
                {fileList.length === 0 && op.kind && op.kind !== 'bisect' && ` All conflicts are resolved — click Continue ${op.kind} when ready.`}
              </span>
            </div>
          </div>
          <div className="conflict-output-editor">
            <CodeEditor value={output} language="text" onChange={setManualOutput} onSave={() => { if (!outputHasMarkers) void saveFile(true); }} autoFocus={false} />
          </div>
        </div>
      </div>
    </div>
  );
}
