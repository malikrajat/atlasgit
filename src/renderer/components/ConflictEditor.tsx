import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Binary,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  FileText,
  GitMerge,
  GripVertical,
  Info,
  Layers,
  Lightbulb,
  ListChecks,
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
import { changedLineFlags, countConflictMarkers, linesForChoice, resolveSegment, serializeSegments } from '../../shared/conflict';
import { confirmAiSend, continueOperationAction, ensureAiReady } from '../actions';
import { t } from '../i18n';
import { CodeEditor } from './CodeEditor';
import { Spinner } from './ui';

type ConflictTabView = Extract<TabView, { kind: 'conflict' }>;
type BlockChoice = ConflictChoice | 'both-reverse';

const DRAG_MIME = 'application/x-atlas-conflict-choice';
const BLOCK_CHOICES: BlockChoice[] = ['ours', 'theirs', 'both', 'both-reverse', 'base'];

function asBlockChoice(value: string): BlockChoice | null {
  return (BLOCK_CHOICES as string[]).includes(value) ? value as BlockChoice : null;
}

function blockChoiceLabel(choice: BlockChoice): string {
  if (choice === 'both-reverse') return 'Keep both (incoming first)';
  return CHOICE_LABELS[choice] ?? choice;
}

const CHOICE_LABELS: Record<string, string> = {
  ours: 'Keep current',
  theirs: 'Take incoming',
  both: 'Keep both',
  base: 'Use base',
  custom: 'Custom edit',
};

function choiceLabelFor(seg: ConflictSegment): string {
  if (!seg.resolution) return 'Needs decision';
  if (seg.resolution === 'both' && sameLines(seg.resolved, [...(seg.theirs ?? []), ...(seg.ours ?? [])]) && !sameLines(seg.resolved, [...(seg.ours ?? []), ...(seg.theirs ?? [])])) {
    return 'Keep both (incoming first)';
  }
  return CHOICE_LABELS[seg.resolution] ?? seg.resolution;
}

function sameLines(a: string[] | undefined, b: string[] | undefined): boolean {
  const x = a ?? [];
  const y = b ?? [];
  return x.length === y.length && x.every((line, i) => line === y[i]);
}

function isChoiceActive(seg: ConflictSegment | undefined, choice: BlockChoice): boolean {
  if (!seg?.resolution) return false;
  if (choice === 'both-reverse') {
    return seg.resolution === 'both' && sameLines(seg.resolved, [...(seg.theirs ?? []), ...(seg.ours ?? [])]);
  }
  if (choice === 'both') {
    const reverse = sameLines(seg.resolved, [...(seg.theirs ?? []), ...(seg.ours ?? [])]);
    const forward = sameLines(seg.resolved, [...(seg.ours ?? []), ...(seg.theirs ?? [])]);
    return seg.resolution === 'both' && (forward || !reverse);
  }
  return seg.resolution === choice;
}

function lineList(text: string): string[] {
  const norm = text.replace(/\r\n/g, '\n');
  const lines = norm.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function CodeLines({ lines, compare, tone, empty, startLine = 1 }: { lines: string[]; compare?: string[]; tone: 'ours' | 'theirs' | 'base'; empty?: string; startLine?: number }) {
  const flags = useMemo(() => (compare ? changedLineFlags(lines, compare) : lines.map(() => false)), [lines, compare]);
  if (lines.length === 0) return <div className="cfs-empty">{empty ?? 'No lines on this side.'}</div>;
  return (
    <div className="cfs-code">
      {lines.map((line, i) => (
        <div key={i} className={`cfs-line ${flags[i] ? `is-changed ${tone}-hl` : ''}`}>
          <span className="cfs-ln">{startLine + i}</span>
          <span className="cfs-text">{line || ' '}</span>
        </div>
      ))}
    </div>
  );
}

function SidePanel(props: {
  badge: string;
  title: string;
  subtitle: string;
  tone: 'ours' | 'theirs' | 'base';
  lines: string[];
  compare?: string[];
  onUse?: () => void;
  useLabel?: string;
  disabled?: boolean;
  chosen?: boolean;
  missing?: string;
  startLine?: number;
  dragChoice?: 'ours' | 'theirs' | 'base';
  onDragStartChoice?: (e: React.DragEvent<HTMLElement>, choice: BlockChoice) => void;
  onDragEndChoice?: () => void;
}) {
  const { badge, title, subtitle, tone, lines, compare, onUse, useLabel, disabled, chosen, missing, startLine, dragChoice, onDragStartChoice, onDragEndChoice } = props;
  const lineRange = lines.length > 0
    ? `lines ${startLine ?? 1}${lines.length > 1 ? `–${(startLine ?? 1) + lines.length - 1}` : ''}`
    : 'no lines';
  const canDrag = Boolean(dragChoice && onDragStartChoice && !disabled);
  return (
    <section className={`cfs-side cfs-side-${tone} ${chosen ? 'is-chosen' : ''}`}>
      <header
        className="cfs-side-head"
        draggable={canDrag}
        onDragStart={(e) => { if (canDrag && dragChoice && onDragStartChoice) onDragStartChoice(e, dragChoice); }}
        onDragEnd={() => onDragEndChoice?.()}
        title={canDrag ? `Drag ${title} onto a conflict block or the result preview to choose it` : undefined}
      >
        {canDrag && (
          <span className="cfs-drag-handle" aria-hidden="true" title="Drag onto a conflict block or the result preview to use this version">
            <GripVertical size={14} />
          </span>
        )}
        <span className={`cfs-side-badge ${tone}`}>{badge}</span>
        <span className="cfs-side-title">
          <b>{title}</b>
          <small title={`${subtitle} · ${lineRange}`}>{subtitle} · {lineRange}</small>
        </span>
        {chosen && <span className="badge green cfs-chosen-badge"><Check size={10} /> In result</span>}
        {onUse && (
          <button type="button" className="mini-btn cfs-use-btn" disabled={disabled} title={`${useLabel ?? 'Use this version'} for this conflict block`} onClick={onUse}>
            {useLabel ?? 'Use this'}
          </button>
        )}
      </header>
      <div className="cfs-side-body">
        <CodeLines lines={lines} compare={compare} tone={tone} empty={missing} startLine={startLine} />
      </div>
    </section>
  );
}

function ChoiceTile(props: {
  choice: BlockChoice;
  label: string;
  hint: string;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  keys?: string;
  onDragStart?: (e: React.DragEvent<HTMLButtonElement>) => void;
  onDragEnd?: () => void;
}) {
  const { choice, label, hint, active, disabled, onClick, keys, onDragStart, onDragEnd } = props;
  return (
    <button
      type="button"
      className={`cfs-choice ${choice} ${active ? 'active' : ''}`}
      disabled={disabled}
      draggable={Boolean(onDragStart && !disabled)}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      aria-pressed={active}
      title={`${label} — ${hint}. Click to apply, or drag onto a conflict block/result preview.`}
      onClick={onClick}
    >
      <span className="cfs-choice-mark">{active ? <Check size={14} /> : <span>{keys}</span>}</span>
      <span className="cfs-choice-main">
        <b>{label}</b>
        <small>{hint}</small>
      </span>
    </button>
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
  const [showBase, setShowBase] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [dragChoice, setDragChoice] = useState<BlockChoice | null>(null);
  const [dropBlock, setDropBlock] = useState<number | null>(null);
  const [previewDragOver, setPreviewDragOver] = useState(false);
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
  const activeEntry = conflictEntries[activeOrdinal];
  const activeSeg = activeEntry?.seg;
  const fileList = (op.conflicts && op.conflicts.length > 0)
    ? op.conflicts
    : snap.files.filter((f) => f.conflicted).map((f) => f.path);
  const fileIndex = fileList.indexOf(view.path);

  /** Starting line number of each conflict block in the Current, Base and Incoming file versions. */
  const conflictStarts = useMemo(() => {
    const starts: { ours: number; base: number; theirs: number }[] = [];
    let oursLine = 1;
    let baseLine = 1;
    let theirsLine = 1;
    for (const seg of segments) {
      if (seg.type === 'common') {
        oursLine += seg.lines.length;
        baseLine += seg.lines.length;
        theirsLine += seg.lines.length;
      } else {
        starts.push({ ours: oursLine, base: baseLine, theirs: theirsLine });
        oursLine += (seg.ours ?? []).length;
        baseLine += (seg.base ?? []).length;
        theirsLine += (seg.theirs ?? []).length;
      }
    }
    return starts;
  }, [segments]);

  const activeStarts = conflictStarts[activeOrdinal] ?? { ours: 1, base: 1, theirs: 1 };
  const activeOursCount = activeSeg?.ours?.length ?? 0;
  const activeRange = activeOursCount > 0 ? `line ${activeStarts.ours}${activeOursCount > 1 ? `–${activeStarts.ours + activeOursCount - 1}` : ''}` : `line ${activeStarts.ours}`;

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

  const accept = (choice: BlockChoice, ordinalOverride?: number, quiet = false): boolean => {
    if (manual) {
      if (!quiet) toast('info', 'Manual edits active', 'Reset to conflict blocks to use the one-click choices again, or keep editing the merged file directly.');
      return false;
    }
    if (!total) return false;
    const ord = Math.max(0, Math.min(total - 1, ordinalOverride ?? activeOrdinal));
    const entry = conflictEntries[ord];
    if (!entry) return false;
    const wasResolved = Boolean(entry.seg.resolution);
    const next = segments.map((seg, i) => (i === entry.index ? resolveSegment(seg, choice) : seg));
    setSegments(next);
    setOutput(serializeSegments(next, eol));
    if (!wasResolved) {
      // Move straight to the next block that still needs a decision.
      const remaining = next.map((seg, i) => ({ seg, i })).filter((x) => x.seg.type === 'conflict' && !x.seg.resolution);
      const conflictIdx = (segIndex: number): number => next.slice(0, segIndex).filter((x) => x.type === 'conflict').length;
      if (remaining.length) {
        const after = remaining.find((x) => conflictIdx(x.i) > ord) ?? remaining[0];
        setActive(conflictIdx(after.i));
      }
    }
    return true;
  };

  const isChoiceDrag = (e: React.DragEvent): boolean => {
    if (dragChoice) return true;
    const types = Array.from(e.dataTransfer.types ?? []);
    return types.includes(DRAG_MIME);
  };

  const startChoiceDrag = (e: React.DragEvent<HTMLElement>, choice: BlockChoice): void => {
    if (manual) {
      e.preventDefault();
      toast('info', 'Manual edits active', 'Reset to conflict blocks before using drag-and-drop choices.');
      return;
    }
    e.dataTransfer.setData(DRAG_MIME, choice);
    e.dataTransfer.setData('text/plain', choice);
    e.dataTransfer.effectAllowed = 'copy';
    setDragChoice(choice);
  };

  const endChoiceDrag = (): void => {
    setDragChoice(null);
    setDropBlock(null);
    setPreviewDragOver(false);
  };

  const readDroppedChoice = (e: React.DragEvent): BlockChoice | null => {
    const raw = e.dataTransfer.getData(DRAG_MIME) || e.dataTransfer.getData('text/plain');
    return asBlockChoice(raw);
  };

  const applyDroppedChoice = (e: React.DragEvent, ordinalOverride?: number): void => {
    const choice = readDroppedChoice(e);
    if (!choice) return;
    e.preventDefault();
    e.stopPropagation();
    const ord = ordinalOverride ?? activeOrdinal;
    endChoiceDrag();
    if (accept(choice, ord)) {
      toast('success', `Applied: ${blockChoiceLabel(choice)}`, `Conflict ${ord + 1} is now marked "${blockChoiceLabel(choice)}". Review the result preview, then save.`);
    }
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
      ? `${remaining} block(s) still need your decision. Check the result preview, then save.`
      : 'All blocks are resolved. Review the merged file preview and click Save & Mark Resolved.');
  };

  const acceptAllRemaining = (choice: Exclude<BlockChoice, 'both-reverse'>): void => {
    if (manual) { toast('info', 'Manual edits active', 'Reset to conflict blocks before using the batch buttons.'); return; }
    const pending = conflictEntries.filter((x) => !x.seg.resolution);
    if (!pending.length) return;
    const next = segments.map((seg) => (seg.type === 'conflict' && !seg.resolution ? resolveSegment(seg, choice) : seg));
    setSegments(next);
    setOutput(serializeSegments(next, eol));
    toast('info', `All remaining blocks: ${CHOICE_LABELS[choice] ?? choice}`, 'Review the result preview, then click Save & Mark Resolved. Nothing is written until you save.');
  };

  const resetBlocks = (): void => {
    if (!file) return;
    setSegments(file.segments);
    setManual(false);
    setOutput(serializeSegments(file.segments, eol));
    setActive(0);
    setAiSuggestion(null);
    setShowEditor(false);
  };

  const saveFile = async (markResolved: boolean): Promise<void> => {
    if (!file) return;
    if (markResolved && outputHasMarkers) {
      toast('warning', 'Conflict markers remain', `${markerCount} conflict block(s) are still in the merged output. Resolve every block (or remove the markers by hand in the editor) before marking the file resolved.`);
      return;
    }
    if (markResolved && unresolvedBlocks > 0 && !manual) {
      toast('warning', 'Unresolved conflicts', `Choose an option for each conflict block (or apply suggestions) before marking the file resolved. ${unresolvedBlocks} block(s) still need a decision.`);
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
          toast('info', `${remainingConflicts.length} conflicted file(s) left`, next && next !== view.path ? `Opening ${next} — the next conflicted file.` : 'Review the next conflict.');
          if (next && next !== view.path) {
            s.openConflict(repoPath, next);
            return;
          }
        }
      }
      await load();
    } catch (err) {
      const e = err as { message?: string; stderr?: string };
      toast('error', markResolved ? 'Could not mark resolved' : 'Save failed', `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.split('\n').slice(0, 8).join('\n')}` : ''}`);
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
      const hint = suggestedEntries.length ? ' You can still use the plain-language suggestions in each conflict block.' : ' Compare Current and Incoming and pick a side, or edit the merged file directly.';
      toast('error', 'AI conflict resolution failed', `${(err as { message?: string }).message ?? String(err)}${hint}`);
    } finally { setBusy(''); }
  };

  const applySuggestionText = (): void => {
    if (aiSuggestion === null) return;
    setOutput(aiSuggestion.endsWith('\n') ? aiSuggestion : `${aiSuggestion}\n`);
    setManual(true);
    setShowEditor(true);
    setAiSuggestion(null);
    toast('success', 'Suggestion placed in the editor', 'Review the merged result, edit if needed, then Save & Mark Resolved.');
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
      toast('error', 'Could not resolve binary conflict', `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.split('\n').slice(0, 8).join('\n')}` : ''}`);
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
      const map: Record<string, BlockChoice> = { '1': 'ours', '2': 'theirs', '3': 'both', '4': 'base' };
      const choice = map[e.key];
      if (choice) { e.preventDefault(); accept(choice); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const headerBack = (): void => { void s.refreshRepo(repoPath); s.backToGraph(repoPath); };
  const opTitle = op.kind === 'rebase' ? 'Rebase' : op.kind === 'merge' ? 'Merge' : op.kind === 'cherry-pick' ? 'Cherry-pick' : op.kind === 'revert' ? 'Revert' : 'operation';

  const headerFileNav = (
    <span className="conflict-file-nav" title="Switch between conflicted files">
      <button className="icon-btn xs" title="Previous conflicted file" disabled={fileList.length < 2} onClick={() => openSibling(-1)}><ChevronLeft size={14} /></button>
      {fileList.length > 1 ? (
        <select
          className="select sm conflict-file-select"
          aria-label="Choose conflicted file"
          title="Choose a conflicted file to resolve"
          value={view.path}
          onChange={(e) => { if (e.target.value && e.target.value !== view.path) s.openConflict(repoPath, e.target.value); }}
        >
          {fileList.map((p, i) => <option key={p} value={p}>{i + 1}. {p}</option>)}
        </select>
      ) : (
        <span className="dim u-fs-11-5">{Math.max(0, fileIndex) + 1} / {Math.max(1, fileList.length)} file</span>
      )}
      <button className="icon-btn xs" title="Next conflicted file" disabled={fileList.length < 2} onClick={() => openSibling(1)}><ChevronRight size={14} /></button>
    </span>
  );

  if (loading && !file) {
    return <div className="conflict-view"><div className="conflict-top"><div className="ct-title"><GitMerge size={16} color="var(--warning)" /> {view.path}</div></div><div className="empty-state"><Spinner size={22} /><p>Reading conflict stages from the Git index…</p></div></div>;
  }
  if (error && !file) {
    return (
      <div className="conflict-view">
        <div className="conflict-top">
          <button className="mini-btn" title="Back to the repository graph" onClick={headerBack}><ArrowLeft size={13} /> Back</button>
          <div className="ct-title"><AlertTriangle size={16} color="var(--danger)" /> {view.path}</div>
          <button className="mini-btn" title="Reload this file's conflict stages" onClick={() => void load()}><RefreshCw size={12} /> Retry</button>
        </div>
        <div className="notice error u-m-14"><AlertTriangle size={15} /><span className="u-ws-pre-wrap">{error}</span></div>
      </div>
    );
  }
  if (!file) return null;

  const canContinueNow = Boolean(op.kind && op.kind !== 'bisect' && fileList.length === 0);

  if (file.binary) {
    return (
      <div className="conflict-view conflict-v2">
        <div className="conflict-top">
          <button className="mini-btn" title="Back to the repository graph" onClick={headerBack}><ArrowLeft size={13} /> Back</button>
          <div className="ct-title"><Binary size={16} color="var(--warning)" /> {view.path} <span className="badge amber">Binary conflict</span></div>
          {headerFileNav}
          {canContinueNow && <button className="btn primary sm" disabled={busy !== ''} title={`Finish the ${op.kind} after every conflict is resolved`} onClick={() => void continueOp()}><Play size={13} /> Continue {op.kind}</button>}
          <button className="icon-btn sm" title="Close conflict editor" onClick={headerBack}><X size={16} /></button>
        </div>
        <div className="cfs-binary">
          <div className="cfs-binary-head">
            <span className="cfs-side-badge amber"><Binary size={16} /></span>
            <div>
              <h3>This binary file changed on both sides</h3>
              <p>{file.summary ?? 'Binary files cannot be merged line by line. Pick the version you want to keep — AtlasGit saves and stages it as resolved automatically.'}</p>
            </div>
          </div>
          <div className="cfs-binary-grid">
            <div className="cfs-bin-card ours">
              <span className="cfs-side-badge ours">A</span>
              <b>Keep Current</b>
              <small title={file.oursLabel}>{file.oursLabel}</small>
              <button className="btn primary" disabled={busy !== ''} onClick={() => void resolveBinary('ours')}><Check size={14} /> {busy === 'ours' ? 'Saving…' : 'Keep current version'}</button>
            </div>
            <div className="cfs-bin-card theirs">
              <span className="cfs-side-badge theirs">C</span>
              <b>Take Incoming</b>
              <small title={file.theirsLabel}>{file.theirsLabel}</small>
              <button className="btn" disabled={busy !== ''} onClick={() => void resolveBinary('theirs')}><Check size={14} /> {busy === 'theirs' ? 'Saving…' : 'Keep incoming version'}</button>
            </div>
            {file.existsBase && (
              <div className="cfs-bin-card base">
                <span className="cfs-side-badge base">B</span>
                <b>Use Base</b>
                <small title={file.baseLabel}>{file.baseLabel}</small>
                <button className="btn" disabled={busy !== ''} onClick={() => void resolveBinary('base')}><RotateCcw size={14} /> {busy === 'base' ? 'Saving…' : 'Use base version'}</button>
              </div>
            )}
          </div>
          <p className="dim u-fs-11-5 u-mt-8">Nothing is saved until you choose a version. You can also open an external merge tool from Preferences ▸ Tools &amp; Agents.</p>
        </div>
      </div>
    );
  }

  const resolvedClass = outputHasMarkers || unresolvedBlocks ? 'amber' : 'green';
  const statusText = outputHasMarkers || unresolvedBlocks
    ? `${unresolvedBlocks || markerCount} conflict${(unresolvedBlocks || markerCount) === 1 ? '' : 's'} left`
    : (manual && !outputHasMarkers ? 'Ready to save' : 'All blocks resolved');

  const activeResolved = Boolean(activeSeg?.resolution);
  const activeResolvedLines = activeSeg?.resolution
    ? (activeSeg.resolved ?? linesForChoice(activeSeg, activeSeg.resolution))
    : null;
  const activeSuggestion = activeSeg?.suggestion && !activeResolved ? activeSeg.suggestion : undefined;
  const outputLines = lineList(output);
  const compareToBase = Boolean(activeSeg?.base && activeSeg.base.length > 0);
  const activeCompareOurs = compareToBase ? (activeSeg?.base ?? []) : (activeSeg?.theirs ?? []);
  const activeCompareTheirs = compareToBase ? (activeSeg?.base ?? []) : (activeSeg?.ours ?? []);
  const evaluateByAi = activeSuggestion?.confidence === 'high';

  return (
    <div className="conflict-view conflict-v2">
      <div className="conflict-top">
        <button className="mini-btn" title="Back to the repository graph" onClick={headerBack}><ArrowLeft size={13} /> Back</button>
        <div className="ct-title">
          <AlertTriangle size={16} color={outputHasMarkers || unresolvedBlocks ? 'var(--warning)' : 'var(--success)'} />
          <span className="cfs-file-path" title={view.path}>{view.path}</span>
          <span className={`badge ${resolvedClass}`}>{statusText}</span>
          {op.kind && <span className="badge blue">{op.kind}</span>}
        </div>
        {headerFileNav}
        <button className={`mini-btn ${showGuide ? 'accent' : ''}`} title="Show or hide the plain-language resolution guide" onClick={() => setShowGuide((v) => !v)}><Lightbulb size={12} /> Guide</button>
        <button className={`mini-btn ${showEditor || manual ? 'accent' : ''}`} title="Open the full-file editor for manual changes, or to preview the whole merged file" onClick={() => setShowEditor((v) => !v)}><FileText size={12} /> {manual ? 'Editing manually' : 'Manual editor'}</button>
        <button className="mini-btn accent" disabled={busy !== ''} title="Ask your configured AI provider for a merged version. You review it before anything is applied." onClick={() => void runAi()}>{busy === 'ai' ? <Spinner size={12} /> : <Wand2 size={12} />} {t('Suggest with AI')}</button>
        <button className="mini-btn" title="Open this file in the configured external merge tool" onClick={async () => { try { await window.atlas.git.invoke(repoPath, 'openInExternal', { tool: 'merge', path: repoPath, file: view.path }); } catch (err) { toast('error', 'External merge tool unavailable', (err as { message?: string }).message ?? String(err)); } }}><SquareTerminal size={12} /> External tool</button>
        {canContinueNow && <button className="btn primary sm" disabled={busy !== ''} title={`Finish the ${op.kind} after every conflict is resolved`} onClick={() => void continueOp()}><Play size={13} /> Continue {op.kind}</button>}
        <button className="mini-btn" disabled={busy !== ''} title="Save the merged file without marking it resolved yet" onClick={() => void saveFile(false)}><Save size={12} /> {t('Save')}</button>
        <button
          className="btn primary sm"
          disabled={busy !== '' || outputHasMarkers || (!manual && unresolvedBlocks > 0)}
          onClick={() => void saveFile(true)}
          title={outputHasMarkers || (!manual && unresolvedBlocks > 0) ? 'Resolve every conflict block first' : 'Save the merged file and stage it with git add'}
        >
          <Check size={13} /> {busy === 'resolve' ? 'Saving…' : t('Save & Mark Resolved')}
        </button>
        <button className="icon-btn sm" title="Close conflict editor" onClick={headerBack}><X size={16} /></button>
      </div>

      {showGuide && (
        <div className="conflict-guide">
          <div className="cg-step"><b>1</b><span><b>Pick a conflict</b> in the left list (or use <kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd>). Each one is a small place where both branches changed the same lines.</span></div>
          <div className="cg-step"><b>2</b><span><b>Compare Current</b> (your branch, blue) with <b>Incoming</b> (changes being merged in, amber). Click <b>Show base</b> if you want to see where both started.</span></div>
          <div className="cg-step"><b>3</b><span><b>Choose what the result should contain</b> — click an option, or drag a side header / option tile onto a conflict block or the result preview. Check the result preview, then click <b>Save &amp; Mark Resolved</b>.</span></div>
          {showEditor && <div className="cg-keys">Shortcuts: <kbd>Alt</kbd>+<kbd>1</kbd> current · <kbd>Alt</kbd>+<kbd>2</kbd> incoming · <kbd>Alt</kbd>+<kbd>3</kbd> both · <kbd>Alt</kbd>+<kbd>4</kbd> base</div>}
        </div>
      )}

      {file.summary && !outputHasMarkers && unresolvedBlocks === 0 && (
        <div className="notice u-m-0-12-8 u-bc-color-mix-in-srgb-success-40pct-border">
          <Check size={15} color="var(--success)" /><span>{file.summary}</span>
        </div>
      )}
      {error && <div className="notice error u-m-0-12-8"><AlertTriangle size={14} /><span className="u-ws-pre-wrap">{error}</span></div>}

      <div className="cfs-body">
        <aside className="cfs-sidebar">
          <div className="cfs-sidebar-head">
            <span className="section-kicker"><ListChecks size={13} /> Conflicts in this file</span>
            <div className="cfs-progress">
              <div className="cfs-progress-bar"><span style={{ width: `${total ? Math.round(((total - unresolvedBlocks) / total) * 100) : 100}%` }} /></div>
              <small>{total ? `${total - unresolvedBlocks} of ${total} resolved` : 'No blocks'}</small>
            </div>
          </div>
          <div className="cfs-block-list">
            {total === 0 && <div className="cfs-sidebar-empty">No conflict blocks remain in this file.</div>}
            {conflictEntries.map((entry, ord) => {
              const seg = entry.seg;
              const resolved = Boolean(seg.resolution);
              const isActive = ord === activeOrdinal;
              const hasSuggestion = Boolean(seg.suggestion?.choice);
              return (
                <button
                  key={entry.index}
                  type="button"
                  className={`cfs-block ${isActive ? 'active' : ''} ${resolved ? 'resolved' : ''} ${dropBlock === ord ? 'drop-target' : ''}`}
                  aria-current={isActive ? 'true' : undefined}
                  title={`Conflict ${ord + 1} (${resolved ? choiceLabelFor(seg) : 'needs a decision'}) — click to review, or drop a dragged choice here`}
                  onClick={() => setActive(ord)}
                  onDragOver={(e) => { if (isChoiceDrag(e) && !manual) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropBlock(ord); } }}
                  onDragLeave={() => setDropBlock((cur) => (cur === ord ? null : cur))}
                  onDrop={(e) => applyDroppedChoice(e, ord)}
                >
                  <span className={`cfs-block-num ${resolved ? 'done' : ''}`}>{resolved ? <Check size={13} /> : ord + 1}</span>
                  <span className="cfs-block-main">
                    <b>Conflict {ord + 1}</b>
                    <small>{resolved ? choiceLabelFor(seg) : hasSuggestion ? 'Recommendation available' : 'Needs your decision'}</small>
                  </span>
                  {!resolved && <CircleDot size={13} className="cfs-block-dot" />}
                </button>
              );
            })}
          </div>

          {total > 0 && unresolvedBlocks > 0 && !manual && (
            <div className="cfs-batch">
              <span className="cfs-batch-title"><Layers size={12} /> Resolve all remaining</span>
              {suggestedEntries.length > 0 && (
                <button className="mini-btn accent" title="Apply the safe deterministic recommendation to every remaining block that has one" onClick={applyAllSuggestions}>
                  <Lightbulb size={12} /> Apply suggestions ({suggestedEntries.length})
                </button>
              )}
              <div className="cfs-batch-grid">
                <button className="mini-btn" title="Keep the current side for every unresolved block" onClick={() => acceptAllRemaining('ours')}>Keep current</button>
                <button className="mini-btn" title="Take the incoming side for every unresolved block" onClick={() => acceptAllRemaining('theirs')}>Take incoming</button>
                <button className="mini-btn" title="Keep both sides (current then incoming) for every unresolved block" onClick={() => acceptAllRemaining('both')}>Keep both</button>
                <button className="mini-btn" title="Use the common ancestor version for every unresolved block" onClick={() => acceptAllRemaining('base')}>Use base</button>
              </div>
              <small className="cfs-batch-note">Batch choices only update the preview until you save.</small>
            </div>
          )}
          {manual && (
            <div className="cfs-sidebar-note amber">
              <AlertTriangle size={13} />
              <span>Manual edits are active. One-click choices and batch buttons are paused.</span>
            </div>
          )}
          <div className="cfs-keyboard-note">
            <span><kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd> blocks</span>
            <span><kbd>Alt</kbd>+<kbd>1</kbd> current · <kbd>2</kbd> incoming · <kbd>3</kbd> both · <kbd>4</kbd> base</span>
          </div>
        </aside>

        <main className="cfs-main">
          {aiSuggestion !== null && (
            <section className="ai-preview-panel cfs-ai-panel">
              <div className="row"><Sparkles size={14} color="var(--accent)" /><b className="u-fs-12-5">AI merge suggestion</b><span className="dim u-fs-11-5">{aiInfo}</span></div>
              <pre>{aiSuggestion}</pre>
              <div className="row wrap u-gap-6">
                <button className="btn primary sm" title="Place the AI suggestion in the manual editor for review (nothing is saved yet)" onClick={applySuggestionText}><Check size={13} /> {t('Apply to editor')}</button>
                <button className="btn sm" onClick={() => { setAiSuggestion(null); setAiInfo(''); }}>Discard suggestion</button>
                <span className="dim u-fs-11-5">Applying only fills the merged-file editor. Nothing is saved or staged until you click Save &amp; Mark Resolved.</span>
              </div>
            </section>
          )}

          {total === 0 ? (
            <section className="cfs-no-blocks">
              <span className="cfs-no-blocks-ico"><Check size={22} /></span>
              <h3>{outputHasMarkers ? 'Conflict markers need attention' : 'No conflict blocks remain'}</h3>
              <p>{outputHasMarkers
                ? `${markerCount} conflict marker block(s) were found in the file. Open the manual editor to clean them up, or reset to reload the blocks.`
                : 'Every block is resolved. Review the merged file below, then click Save & Mark Resolved to write and stage it.'}</p>
              <div className="row wrap u-gap-6">
                <button className="btn primary sm" disabled={busy !== '' || outputHasMarkers} onClick={() => void saveFile(true)} title={outputHasMarkers ? 'Remove the conflict markers first' : 'Save the merged file and stage it with git add'}><Check size={13} /> Save &amp; Mark Resolved</button>
                <button className="mini-btn" onClick={() => setShowEditor(true)} title="Open the merged file in the manual editor"><FileText size={12} /> Open manual editor</button>
                <button className="mini-btn" onClick={() => void load()} title="Reload this file from disk"><RefreshCw size={12} /> Reload</button>
              </div>
              <div className="cfs-full-preview">
                <div className="cfs-full-preview-head">Merged file preview</div>
                <CodeLines lines={outputLines} tone="base" />
              </div>
            </section>
          ) : activeEntry && activeSeg && (
            <>
              <div className="cfs-stage-head">
                <div>
                  <span className="cfs-kicker">Conflict {activeOrdinal + 1} of {total} · starts at {activeRange}</span>
                  <h3>{activeResolved ? `${choiceLabelFor(activeSeg)} — change it if you like` : 'What should the merged file contain here?'}</h3>
                </div>
                <label className="cfs-base-toggle" title="Show or hide the common ancestor (base) version of this block">
                  <input type="checkbox" checked={showBase} onChange={(e) => setShowBase(e.target.checked)} />
                  <span>Show base (original)</span>
                </label>
              </div>

              {activeSuggestion && (
                <div className={`conflict-suggestion cfs-recommendation ${activeSuggestion.confidence} ${evaluateByAi ? 'strong' : ''}`}>
                  <Lightbulb size={15} />
                  <div className="csg-main">
                    <b>Recommended: {activeSuggestion.label}{activeSuggestion.confidence !== 'high' ? ` (${activeSuggestion.confidence} confidence)` : ''}</b>
                    <span>{activeSuggestion.reason}</span>
                  </div>
                  {activeSuggestion.choice && (
                    <button className="mini-btn accent" disabled={manual} title="Use this recommendation for the current conflict block" onClick={() => applySuggestion(activeOrdinal)}>
                      Use recommendation
                    </button>
                  )}
                </div>
              )}

              <div className={`cfs-compare ${showBase ? 'three' : 'two'}`}>
                <SidePanel
                  badge="A"
                  tone="ours"
                  title="Current"
                  subtitle={file.oursLabel || 'Your branch'}
                  lines={activeSeg.ours ?? []}
                  compare={activeCompareOurs}
                  startLine={activeStarts.ours}
                  chosen={isChoiceActive(activeSeg, 'ours')}
                  onUse={() => accept('ours')}
                  useLabel="Keep current"
                  disabled={manual}
                  dragChoice="ours"
                  onDragStartChoice={startChoiceDrag}
                  onDragEndChoice={endChoiceDrag}
                  missing={file.existsOurs === false ? 'Deleted on the current side — this block removes the file or lines.' : undefined}
                />
                {showBase && (
                  <SidePanel
                    badge="B"
                    tone="base"
                    title="Base (original)"
                    subtitle={file.baseLabel || 'Common ancestor'}
                    lines={activeSeg.base ?? []}
                    compare={activeSeg.ours ?? []}
                    startLine={activeStarts.base}
                    chosen={isChoiceActive(activeSeg, 'base')}
                    onUse={() => accept('base')}
                    useLabel="Use base"
                    disabled={manual}
                    dragChoice="base"
                    onDragStartChoice={startChoiceDrag}
                    onDragEndChoice={endChoiceDrag}
                    missing={file.existsBase === false || !(activeSeg.base && activeSeg.base.length > 0) ? 'No common ancestor content for this block (add/add conflict).' : undefined}
                  />
                )}
                <SidePanel
                  badge="C"
                  tone="theirs"
                  title="Incoming"
                  subtitle={file.theirsLabel || 'Changes being merged in'}
                  lines={activeSeg.theirs ?? []}
                  compare={activeCompareTheirs}
                  startLine={activeStarts.theirs}
                  chosen={isChoiceActive(activeSeg, 'theirs')}
                  onUse={() => accept('theirs')}
                  useLabel="Take incoming"
                  disabled={manual}
                  dragChoice="theirs"
                  onDragStartChoice={startChoiceDrag}
                  onDragEndChoice={endChoiceDrag}
                  missing={file.existsTheirs === false ? 'Deleted on the incoming side — this block removes the file or lines.' : undefined}
                />
              </div>

              <section className="cfs-actions">
                <div className="cfs-action-head">
                  <b>Choose the result for this block</b>
                  <span>Blue = your branch · Amber = incoming changes · Gray = common ancestor. Click an option or use a pane's button.</span>
                </div>
                <div className="cfs-choice-grid">
                  <ChoiceTile choice="ours" keys="A" label="Keep Current" hint="Use your branch's version of these lines" active={isChoiceActive(activeSeg, 'ours')} disabled={manual} onClick={() => accept('ours')} onDragStart={(e) => startChoiceDrag(e, 'ours')} onDragEnd={endChoiceDrag} />
                  <ChoiceTile choice="theirs" keys="C" label="Take Incoming" hint="Use the incoming version of these lines" active={isChoiceActive(activeSeg, 'theirs')} disabled={manual} onClick={() => accept('theirs')} onDragStart={(e) => startChoiceDrag(e, 'theirs')} onDragEnd={endChoiceDrag} />
                  <ChoiceTile choice="both" keys="A+C" label="Keep Both" hint="Current lines first, then incoming lines" active={isChoiceActive(activeSeg, 'both')} disabled={manual} onClick={() => accept('both')} onDragStart={(e) => startChoiceDrag(e, 'both')} onDragEnd={endChoiceDrag} />
                  <ChoiceTile choice="both-reverse" keys="C+A" label="Keep Both (incoming first)" hint="Incoming lines first, then current lines" active={isChoiceActive(activeSeg, 'both-reverse')} disabled={manual} onClick={() => accept('both-reverse')} onDragStart={(e) => startChoiceDrag(e, 'both-reverse')} onDragEnd={endChoiceDrag} />
                  <ChoiceTile choice="base" keys="B" label="Use Base" hint="Restore the original version before either branch changed it" active={isChoiceActive(activeSeg, 'base')} disabled={manual} onClick={() => accept('base')} onDragStart={(e) => startChoiceDrag(e, 'base')} onDragEnd={endChoiceDrag} />
                </div>
              </section>

              <section
                className={`cfs-preview ${previewDragOver ? 'drop-ready' : ''} ${dragChoice ? 'accepts-drop' : ''}`}
                onDragOver={(e) => {
                  if (!isChoiceDrag(e) || manual) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                  if (!previewDragOver) setPreviewDragOver(true);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPreviewDragOver(false);
                }}
                onDrop={(e) => applyDroppedChoice(e)}
              >
                <div className="cfs-preview-head">
                  <span className="coh-title"><FileText size={14} /> Result preview</span>
                  {activeResolved
                    ? <span className="badge green"><Check size={10} /> {choiceLabelFor(activeSeg)}</span>
                    : <span className="badge amber">Not decided yet — pick an option above</span>}
                  {activeSuggestion?.choice && !activeResolved && <span className="badge blue"><Lightbulb size={10} /> Recommended: {activeSuggestion.label}</span>}
                  {dragChoice && <span className="badge blue"><GripVertical size={10} /> Drop to apply {blockChoiceLabel(dragChoice)}</span>}
                </div>
                <div className="cfs-preview-body">
                  {activeResolvedLines ? (
                    <div className="cfs-code">
                      {activeResolvedLines.length === 0 && <div className="cfs-empty">This choice removes these lines from the merged file.</div>}
                      {activeResolvedLines.map((line, i) => (
                        <div key={i} className="cfs-line preview-line"><span className="cfs-ln">{i + 1}</span><span className="cfs-text">{line || ' '}</span></div>
                      ))}
                    </div>
                  ) : (
                    <div className="cfs-preview-empty">
                      <Info size={15} />
                      <span>Pick <b>Keep Current</b>, <b>Take Incoming</b>, <b>Keep Both</b> or <b>Use Base</b> to see exactly what will replace this conflict block in the merged file.</span>
                    </div>
                  )}
                </div>
                {previewDragOver && (
                  <div className="cfs-drop-overlay">
                    <GripVertical size={18} />
                    <span>Drop to apply <b>{dragChoice ? blockChoiceLabel(dragChoice) : 'this choice'}</b> to conflict {activeOrdinal + 1}</span>
                  </div>
                )}
              </section>

              <div className="cfs-nav">
                <div className="row u-gap-5">
                  <button className="mini-btn" title="Previous conflict block (Alt+Left)" onClick={() => setActive((activeOrdinal - 1 + total) % total)}><ChevronLeft size={13} /> Previous block</button>
                  <button className="mini-btn" title="Next conflict block (Alt+Right)" onClick={() => setActive((activeOrdinal + 1) % total)}>Next block <ChevronRight size={13} /></button>
                </div>
                <span className="grow" />
                {unresolvedBlocks > 0 && (
                  <button
                    className="mini-btn accent"
                    title="Jump to the next conflict block that still needs a decision"
                    onClick={() => {
                      const next = conflictEntries.findIndex((x, i) => !x.seg.resolution && i > activeOrdinal);
                      const idx = next >= 0 ? next : conflictEntries.findIndex((x) => !x.seg.resolution);
                      if (idx >= 0) setActive(idx);
                    }}
                  >
                    Next undecided <ArrowRight size={13} />
                  </button>
                )}
                {unresolvedBlocks === 0 && <span className="badge green"><Check size={10} /> All blocks resolved — save to finish</span>}
              </div>
            </>
          )}

          {(showEditor || manual) && (
            <section className="cfs-editor-panel">
              <div className="cfs-editor-head">
                <b><FileText size={14} /> Edit the whole merged file{manual ? ' (manual edits active)' : ''}</b>
                {manual && <span className="badge amber">One-click choices are paused</span>}
                <span className="grow" />
                <button className="mini-btn" title="Reset all choices and manual edits back to the original conflict blocks" onClick={resetBlocks}><RotateCcw size={12} /> Reset to conflict blocks</button>
                <button className="mini-btn" title="Reload this file from disk" onClick={() => void load()}><RefreshCw size={12} /> Reload</button>
                <button className="mini-btn" disabled={manual} title={manual ? 'Reset first to close the manual editor' : 'Hide the full-file editor'} onClick={() => setShowEditor(false)}>Hide editor</button>
              </div>
              <div className="cfs-editor-body">
                <CodeEditor value={output} language="text" onChange={setManualOutput} onSave={() => { if (!outputHasMarkers) void saveFile(true); }} autoFocus={false} />
              </div>
              <div className="field-hint">Editing here changes the merged file directly. One-click options are paused while manual edits are active. Nothing is written until you click Save or Save &amp; Mark Resolved.</div>
            </section>
          )}

          {fileList.length > 0 && (
            <div className="cfs-footnote">
              <Info size={13} />
              <span>
                This {opTitle.toLowerCase()} still has <b>{fileList.length}</b> conflicted file{fileList.length === 1 ? '' : 's'}.
                Resolve this file and click <b>Save &amp; Mark Resolved</b>; AtlasGit opens the next conflicted file automatically.
              </span>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
