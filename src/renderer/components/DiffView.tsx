import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { diffWords } from 'diff';
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, Binary, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Edit3, Eye,
  FileCode2, FileDiff as FileDiffIcon, FileText, GitCompareArrows, History, Info, Minus, Plus, RefreshCw, RotateCcw, Rows3, Search, SplitSquareHorizontal,
  StretchHorizontal, Trash2, Undo2, X, Columns2, WrapText, Sparkles,
} from 'lucide-react';
import { useApp, shortSha } from '../store';
import { explainFileAction } from '../actions';
import type { DiffHunk, DiffLine, DiffResult, FileDiff, RepoSnapshot, TabView } from '../../shared/types';
import { buildSideBySide } from '../../shared/graph';
import { displayLine } from '../../shared/diff';
import { statusColor } from '../utils/format';
import { highlightCode } from '../prism';
import { languageFor } from '../utils/format';
import { Spinner } from './ui';
import { t } from '../i18n';

type DiffTabView = Extract<TabView, { kind: 'diff' }>;

interface WordFrag { type: 'same' | 'add' | 'del'; text: string }

function computeWordFragments(hunks: DiffHunk[]): Record<number, WordFrag[]> {
  const out: Record<number, WordFrag[]> = {};
  for (const h of hunks) {
    let i = 0;
    while (i < h.lines.length) {
      const l = h.lines[i];
      if (l.kind === 'context') { i += 1; continue; }
      if (l.kind === 'noeol') { i += 1; continue; }
      const dels: DiffLine[] = [];
      const adds: DiffLine[] = [];
      while (i < h.lines.length && h.lines[i].kind === 'del') { dels.push(h.lines[i]); i += 1; }
      while (i < h.lines.length && h.lines[i].kind === 'add') { adds.push(h.lines[i]); i += 1; }
      if (!dels.length && !adds.length) { i += 1; continue; }
      const count = Math.max(dels.length, adds.length);
      for (let k = 0; k < count; k += 1) {
        const d = dels[k]; const a = adds[k];
        if (d && a) {
          const parts = diffWords(displayLine(d.content), displayLine(a.content));
          const dFrag: WordFrag[] = []; const aFrag: WordFrag[] = [];
          for (const p of parts) {
            if (p.added) aFrag.push({ type: 'add', text: p.value });
            else if (p.removed) dFrag.push({ type: 'del', text: p.value });
            else { dFrag.push({ type: 'same', text: p.value }); aFrag.push({ type: 'same', text: p.value }); }
          }
          out[d.lineIndex] = dFrag; out[a.lineIndex] = aFrag;
        } else if (d) out[d.lineIndex] = [{ type: 'del', text: displayLine(d.content) }];
        else if (a) out[a.lineIndex] = [{ type: 'add', text: displayLine(a.content) }];
      }
    }
  }
  return out;
}

function fragHtml(frags: WordFrag[], lang: string): string {
  return frags.map((f) => {
    const html = highlightCode(f.text, lang);
    if (f.type === 'add') return `<span class="diff-word-add">${html}</span>`;
    if (f.type === 'del') return `<span class="diff-word-del">${html}</span>`;
    return html;
  }).join('');
}

function fileStatusText(f: FileDiff): string {
  if (f.status === 'added') return 'Added';
  if (f.status === 'deleted') return 'Deleted';
  if (f.status === 'renamed') return `Renamed from ${f.oldPath}`;
  if (f.status === 'copied') return `Copied from ${f.oldPath}`;
  if (f.status === 'binary') return 'Binary';
  if (f.status === 'mode') return `Mode ${f.oldMode ?? ''} → ${f.newMode ?? ''}`;
  return 'Modified';
}

export function DiffView({ repoPath, snap, tabId, view }: { repoPath: string; snap: RepoSnapshot; tabId: string; view: DiffTabView }) {
  const s = useApp();
  const revision = s.revisions[repoPath] ?? 0;
  const [result, setResult] = useState<DiffResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activePath, setActivePath] = useState<string | null>(view.file ?? null);
  const [mode, setMode] = useState<'unified' | 'split'>('unified');
  const [wrapLines, setWrapLines] = useState(false);
  const [selectedLines, setSelectedLines] = useState<Record<number, Set<number>>>({});
  const [busy, setBusy] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [query, setQuery] = useState('');
  const [matchIdx, setMatchIdx] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Record<string, HTMLTableRowElement | HTMLDivElement | null>>({});
  const hunkRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const toast = s.toast;
  const sourceKey = JSON.stringify(view.source);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError('');
    window.atlas.git.invoke(repoPath, 'getDiff', { source: view.source })
      .then((res) => { if (!cancelled) { setResult(res); setActivePath((prev) => prev && res.files.some((f) => f.path === prev || f.newPath === prev) ? prev : view.file ?? res.files[0]?.path ?? null); } })
      .catch((err) => { if (!cancelled) setError((err as { message?: string }).message ?? String(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [repoPath, sourceKey, view.file, revision]);

  useEffect(() => { setSelectedLines({}); setQuery(''); setMatchIdx(0); }, [activePath, sourceKey, revision]);

  const file = useMemo(() => {
    if (!result) return null;
    if (result.files.length === 1) return result.files[0];
    return result.files.find((f) => f.path === activePath || f.newPath === activePath || f.oldPath === activePath) ?? result.files[0] ?? null;
  }, [result, activePath]);

  const lang = file ? languageFor(file.path) : 'plain';
  const isStagingSource = view.source.type === 'worktree' || view.source.type === 'staged' || view.source.type === 'untracked';
  const isReverse = view.source.type === 'staged';
  const canDiscard = view.source.type === 'worktree';
  const canSelectLines = isStagingSource && Boolean(file) && result?.files.length === 1;
  const frags = useMemo(() => (file ? computeWordFragments(file.hunks) : {}), [file]);
  const sideRows = useMemo(() => (file ? file.hunks.map((h) => buildSideBySide(h.lines.filter((l) => l.kind !== 'noeol'))) : []), [file]);

  const flatHunks = file?.hunks ?? [];
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !file) return [] as { hunk: number; line: number }[];
    const out: { hunk: number; line: number }[] = [];
    for (const h of file.hunks) for (const l of h.lines) if (l.kind !== 'noeol' && displayLine(l.content).toLowerCase().includes(q)) out.push({ hunk: h.index, line: l.lineIndex });
    return out;
  }, [query, file]);

  useEffect(() => {
    if (!matches.length) return;
    const m = matches[Math.min(matchIdx, matches.length - 1)];
    rowRefs.current[`${m.hunk}:${m.line}`]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [matchIdx, matches]);

  const toggleLine = (hunkIndex: number, lineIndex: number): void => {
    setSelectedLines((cur) => {
      const next: Record<number, Set<number>> = {};
      for (const [k, v] of Object.entries(cur)) next[Number(k)] = new Set(v);
      const set = next[hunkIndex] ?? new Set<number>();
      if (set.has(lineIndex)) set.delete(lineIndex); else set.add(lineIndex);
      next[hunkIndex] = set;
      return next;
    });
  };

  const totalSelected = Object.values(selectedLines).reduce((n, set) => n + set.size, 0);

  const stageHunk = async (hunkIndex: number, lineIndices?: number[], reverseOverride?: boolean): Promise<void> => {
    if (!file) return;
    setBusy(`hunk-${hunkIndex}`);
    try {
      await s.git(repoPath, 'stageHunk', { file, hunkIndex, lineIndices, reverse: reverseOverride ?? isReverse, untracked: view.source.type === 'untracked' });
      toast('success', isReverse ? 'Hunk unstaged' : 'Hunk staged');
      setSelectedLines((cur) => { const n = { ...cur }; delete n[hunkIndex]; return n; });
    } catch { /* toast shown */ } finally { setBusy(''); }
  };

  const stageSelected = async (): Promise<void> => {
    if (!file || totalSelected === 0) return;
    setBusy('selected');
    try {
      for (const [hk, set] of Object.entries(selectedLines)) {
        if (!set.size) continue;
        await s.git(repoPath, 'stageHunk', { file, hunkIndex: Number(hk), lineIndices: [...set], reverse: isReverse, untracked: view.source.type === 'untracked' });
      }
      toast('success', isReverse ? `${totalSelected} selected line(s) unstaged` : `${totalSelected} selected line(s) staged`);
      setSelectedLines({});
    } catch { /* toast shown */ } finally { setBusy(''); }
  };

  const discardHunk = async (hunkIndex: number): Promise<void> => {
    if (!file) return;
    const h = file.hunks.find((x) => x.index === hunkIndex);
    const ok = await s.confirmDialog({
      title: 'Discard this hunk?', danger: true, confirmLabel: 'Discard hunk',
      message: `Permanently discard the changes in hunk ${hunkIndex + 1} of ${file.path}? The rest of the file is kept.`,
      details: ['This cannot be undone by Git. Use Stash if you might need these lines later.'],
      onConfirm: async () => { await s.git(repoPath, 'discardHunk', { file, hunkIndex }); void h; toast('success', 'Hunk discarded'); },
    });
    void ok;
  };

  const stageWholeFile = async (): Promise<void> => {
    if (!file) return;
    try {
      if (view.source.type === 'staged') { await s.git(repoPath, 'unstage', { paths: [file.path] }); toast('success', 'File unstaged'); }
      else { await s.git(repoPath, 'stage', { paths: [file.path] }); toast('success', 'File staged'); }
    } catch { /* shown */ }
  };

  const discardFile = async (): Promise<void> => {
    if (!file) return;
    const untracked = view.source.type === 'untracked';
    const ok = await s.confirmDialog({
      title: untracked ? `Delete untracked file ${file.path}?` : `Discard all changes in ${file.path}?`, danger: true, confirmLabel: untracked ? 'Delete file' : 'Discard file',
      message: untracked ? 'The untracked file is permanently removed from disk.' : 'All staged and unstaged changes in this file are permanently discarded.',
      onConfirm: async () => { await s.git(repoPath, 'discardFiles', { paths: [file.path], includeUntracked: untracked }); toast('success', 'Changes discarded'); },
    });
    void ok;
  };

  const openExternal = async (tool: 'editor' | 'diff'): Promise<void> => {
    if (!file) return;
    try { await window.atlas.git.invoke(repoPath, 'openInExternal', { tool, path: repoPath, file: file.path, rev: view.source.type === 'commit' ? view.source.sha : undefined }); }
    catch (err) { toast('error', 'External tool unavailable', (err as { message?: string }).message ?? String(err)); }
  };

  const nextHunk = (dir: 1 | -1): void => {
    const keys = flatHunks.map((h) => `hunk-${h.index}`);
    if (!keys.length) return;
    const tops = keys.map((k) => hunkRefs.current[k]?.getBoundingClientRect().top ?? 0);
    const current = bodyRef.current ? bodyRef.current.getBoundingClientRect().top + 80 : 0;
    if (dir > 0) {
      const idx = tops.findIndex((t) => t > current + 6);
      document.getElementById(`${tabId}-${keys[idx >= 0 ? idx : keys.length - 1]}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      let idx = -1;
      for (let i = tops.length - 1; i >= 0; i -= 1) if (tops[i] < current - 6) { idx = i; break; }
      document.getElementById(`${tabId}-${keys[idx >= 0 ? idx : 0]}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const renderLine = (h: DiffHunk, l: DiffLine): ReactNode => {
    if (l.kind === 'noeol') return null;
    const key = `${h.index}:${l.lineIndex}`;
    const isHit = matches.some((m) => m.hunk === h.index && m.line === l.lineIndex);
    const isActive = matches.length > 0 && matches[matchIdx % matches.length]?.hunk === h.index && matches[matchIdx % matches.length]?.line === l.lineIndex;
    const selectable = canSelectLines && (l.kind === 'add' || l.kind === 'del');
    const selected = Boolean(selectedLines[h.index]?.has(l.lineIndex));
    const content = displayLine(l.content);
    const html = l.kind === 'add' || l.kind === 'del' ? fragHtml(frags[l.lineIndex] ?? [{ type: l.kind, text: content }], lang) : highlightCode(content, lang);
    return (
      <tr
        key={l.lineIndex}
        ref={(el) => { rowRefs.current[key] = el; }}
        className={`diff-row ${l.kind} ${isHit ? 'search-hit' : ''} ${isActive ? 'search-current' : ''}`}
        style={isHit ? { background: 'rgba(246,196,83,0.13)' } : isActive ? { background: 'rgba(246,196,83,0.28)' } : undefined}
      >
        {canSelectLines && (
          <td className="diff-line-sel">
            {selectable ? (
              <button className={selected ? 'on' : ''} title={selected ? 'Deselect line' : 'Select line for partial staging'} onClick={() => toggleLine(h.index, l.lineIndex)}>{selected && <Check size={11} />}</button>
            ) : null}
          </td>
        )}
        <td className="diff-line-no">{l.kind === 'add' ? '' : l.oldLine ?? ''}</td>
        <td className="diff-line-no">{l.kind === 'del' ? '' : l.newLine ?? ''}</td>
        <td className="diff-line-mark">{l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}</td>
        <td className="diff-line-content"><span className="code-inner" dangerouslySetInnerHTML={{ __html: html || ' ' }} /></td>
      </tr>
    );
  };

  const renderHunk = (h: DiffHunk): ReactNode => (
    <div key={h.index}>
      <div className="diff-hunk-head" ref={(el) => { hunkRefs.current[`hunk-${h.index}`] = el; }} id={`${tabId}-hunk-${h.index}`}>
        <span className="dhh-text">{h.header}</span>
        {canSelectLines && (
          <span className="dhh-actions">
            <button className="mini-btn accent" disabled={busy !== ''} onClick={() => void stageHunk(h.index)}>
              {isReverse ? <ArrowDown size={11} /> : <Plus size={11} />} {isReverse ? 'Unstage Hunk' : 'Stage Hunk'}
            </button>
            {canDiscard && <button className="mini-btn danger" disabled={busy !== ''} onClick={() => void discardHunk(h.index)}><Undo2 size={11} /> Discard Hunk</button>}
          </span>
        )}
      </div>
      {mode === 'unified' ? (
        <table className="diff-table">
          <tbody>
            {h.lines.map((l) => (l.kind === 'noeol' ? <tr key={l.lineIndex} className="diff-row"><td colSpan={canSelectLines ? 5 : 4} className="diff-noeol">\ No newline at end of file</td></tr> : renderLine(h, l)))}
          </tbody>
        </table>
      ) : (
        <div className="side-by-side">
          {(() => {
            const lines = h.lines.filter((l) => l.kind !== 'noeol');
            const rows = buildSideBySide(lines);
            return (
              <>
                <div className="sbs-col">
                  {rows.map((r, i) => (
                    <div key={i} className={`sbs-row ${r.left?.kind === 'del' ? 'del-l' : r.left?.kind === 'empty' ? 'empty' : ''}`}>
                      <span className="sbs-no">{r.left?.line ?? ''}</span>
                      <span className="sbs-mark">{r.left?.kind === 'del' ? '-' : ''}</span>
                      <span className="sbs-content" dangerouslySetInnerHTML={{ __html: highlightCode(r.left?.content ?? '', lang) || ' ' }} />
                    </div>
                  ))}
                </div>
                <div className="sbs-col">
                  {rows.map((r, i) => (
                    <div key={i} className={`sbs-row ${r.right?.kind === 'add' ? 'add-r' : r.right?.kind === 'empty' ? 'empty' : ''}`}>
                      <span className="sbs-no">{r.right?.line ?? ''}</span>
                      <span className="sbs-mark">{r.right?.kind === 'add' ? '+' : ''}</span>
                      <span className="sbs-content" dangerouslySetInnerHTML={{ __html: highlightCode(r.right?.content ?? '', lang) || ' ' }} />
                    </div>
                  ))}
                </div>
              </>
            );
          })()}
        </div>
      )}
    </div>
  );

  const fileIndex = result && file ? result.files.findIndex((f) => f.path === file.path) : -1;
  const headerPath = file?.path ?? view.label ?? view.file ?? 'Diff';
  const sourceBadge = view.source.type === 'staged' ? 'Staged' : view.source.type === 'worktree' ? 'Unstaged' : view.source.type === 'untracked' ? 'Untracked' : view.source.type === 'commit' ? `Commit ${shortSha(view.source.sha)}` : view.source.type === 'stash' ? 'Stash' : view.source.type === 'range' ? `${view.source.from} → ${view.source.to}` : 'Compare';

  return (
    <div className="diff-view">
      <div className="diff-top">
        <div className="dt-file">
          <FileCode2 size={16} color="var(--accent)" />
          <span className="dt-path" title={headerPath}>{headerPath}</span>
          {file && <span className={`badge dt-status ${file.status === 'added' ? 'green' : file.status === 'deleted' ? 'red' : file.status === 'binary' ? 'purple' : 'blue'}`}>{fileStatusText(file)}</span>}
          <span className="badge" title="Text encoding">{file && !file.isBinary ? 'UTF-8' : 'BINARY'}</span>
          {file && result && result.files.length > 1 && <span className="dim u-fs-11-5">{fileIndex + 1} / {result.files.length}</span>}
        </div>
        {isStagingSource && file && (
          <button className="btn primary sm" onClick={() => void stageWholeFile()} title={view.source.type === 'staged' ? 'Remove this file from the index' : 'Stage the entire file'}>
            {view.source.type === 'staged' ? <ArrowDown size={13} /> : <Plus size={13} />} {view.source.type === 'staged' ? t('Unstage File') : t('Stage File')}
          </button>
        )}
        <button className="icon-btn sm" title="Close diff and return to graph" onClick={() => s.backToGraph(repoPath)}><X size={17} /></button>
      </div>
      <div className="diff-toolbar">
        <button className="mini-btn" onClick={() => s.backToGraph(repoPath)}><ArrowLeft size={12} /> {t('Graph')}</button>
        {isStagingSource && file && result?.files.length === 1 && (
          <button className="mini-btn accent" disabled={busy !== '' || (view.source.type === 'staged')} onClick={() => s.openFileEditor(repoPath, file.path)}><Edit3 size={12} /> {t('Edit This File')}</button>
        )}
        <div className="segmented">
          <button className={mode === 'unified' ? 'active' : ''} onClick={() => setMode('unified')}><Rows3 size={12} /> {t('Unified')}</button>
          <button className={mode === 'split' ? 'active' : ''} onClick={() => setMode('split')}><Columns2 size={12} /> {t('Side-by-side')}</button>
        </div>
        {file && result && result.files.length > 1 && (
          <>
            <button className="icon-btn sm" title="Previous file" onClick={() => { const i = (fileIndex - 1 + result.files.length) % result.files.length; setActivePath(result.files[i].path); }}><ChevronLeft size={15} /></button>
            <button className="icon-btn sm" title="Next file" onClick={() => { const i = (fileIndex + 1) % result.files.length; setActivePath(result.files[i].path); }}><ChevronRight size={15} /></button>
          </>
        )}
        {file && file.hunks.length > 0 && (
          <>
            <button className="icon-btn sm" title="Previous hunk" onClick={() => nextHunk(-1)}><ArrowUp size={14} /></button>
            <button className="icon-btn sm" title="Next hunk" onClick={() => nextHunk(1)}><ArrowDown size={14} /></button>
          </>
        )}
        {file && (
          <>
            <button className="mini-btn" title={t('Summarize this file with AI')} onClick={() => void explainFileAction(file.path, view.source.type === 'commit' ? view.source.sha : undefined)}><Sparkles size={12} /> {t('AI summary')}</button>
            <button className="mini-btn" title="Show line-by-line blame for this file" onClick={() => s.openBlame(repoPath, file.path, view.source.type === 'commit' ? view.source.sha : undefined)}><Search size={12} /> {t('Blame')}</button>
            <button className="mini-btn" title="Show commit history for this file" onClick={() => s.openHistory(repoPath, file.path)}><History size={12} /> {t('History')}</button>
          </>
        )}
        <span className="dtb-spacer" />
        {canSelectLines && totalSelected > 0 && (
          <button className="btn primary sm" disabled={busy !== ''} onClick={() => void stageSelected()}>
            {busy === 'selected' ? <Spinner size={12} /> : isReverse ? <ArrowDown size={13} /> : <Plus size={13} />}
            {isReverse ? t('Unstage') : t('Stage')} {totalSelected} selected line{totalSelected === 1 ? '' : 's'}
          </button>
        )}
        {canDiscard && file && (
          <button className="mini-btn danger" disabled={busy !== ''} onClick={() => void discardFile()}><Trash2 size={12} /> {t('Discard file')}</button>
        )}
        {file && <button className="mini-btn" title={t('Open in external diff tool')} onClick={() => void openExternal('diff')}><GitCompareArrows size={12} /> {t('External diff')}</button>}
        {file && <button className="mini-btn" title={t('Open in external editor')} onClick={() => void openExternal('editor')}><Edit3 size={12} /> {t('External editor')}</button>}
        {file && <button className="mini-btn" title="Copy file path" onClick={async () => { await window.atlas.app.clipboardWrite(file.path); toast('success', 'Copied file path', file.path); }}><Copy size={12} /></button>}
        <button className={`mini-btn ${wrapLines ? 'accent' : ''}`} title="Wrap long lines to the panel width" onClick={() => setWrapLines((v) => !v)}><WrapText size={12} /> {t('Wrap')}</button>
        <button className={`mini-btn ${showSearch ? 'accent' : ''}`} title="Search in this diff" onClick={() => { setShowSearch((v) => !v); setTimeout(() => searchRef.current?.focus(), 30); }}><Search size={12} /> {t('Find')}</button>
        {showSearch && (
          <div className="diff-search-bar">
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => { setQuery(e.target.value); setMatchIdx(0); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setMatchIdx((i) => (matches.length ? (i + (e.shiftKey ? -1 : 1) + matches.length) % matches.length : 0)); } if (e.key === 'Escape') { setShowSearch(false); setQuery(''); } }}
              placeholder="Find in diff"
            />
            <span className="dim u-fs-11">{query ? (matches.length ? `${(matchIdx % matches.length) + 1}/${matches.length}` : '0') : ''}</span>
            <button className="icon-btn xs" onClick={() => setMatchIdx((i) => (matches.length ? (i - 1 + matches.length) % matches.length : 0))}><ChevronLeft size={13} /></button>
            <button className="icon-btn xs" onClick={() => setMatchIdx((i) => (matches.length ? (i + 1) % matches.length : 0))}><ChevronRight size={13} /></button>
            <button className="icon-btn xs" onClick={() => { setShowSearch(false); setQuery(''); }}><X size={13} /></button>
          </div>
        )}
      </div>
      <div className={`diff-body ${wrapLines ? 'wrap-lines' : ''}`} ref={bodyRef}>
        {loading && <div className="spin-overlay"><Spinner size={22} /></div>}
        {error && <div className="notice error u-m-14"><AlertTriangle size={15} /><span className="u-ws-pre-wrap">{error}</span></div>}
        {!loading && !error && result && result.files.length === 0 && (
          <div className="diff-empty"><FileDiffIcon size={28} /><p className="u-mt-8">No differences to display for this selection.</p></div>
        )}
        {result && result.files.length > 1 && (
          <div className="tab-strip u-p-4-10-0 u-m-0 u-bg-bg-panel">
            {result.files.map((f) => (
              <button key={f.path} className={file?.path === f.path ? 'active' : ''} onClick={() => setActivePath(f.path)}>
                <span className="u-font-mono u-fw-700" style={{ color: statusColor(f.status === 'added' ? 'added' : f.status === 'deleted' ? 'deleted' : f.status === 'renamed' ? 'renamed' : 'modified') }}>{f.status === 'added' ? 'A' : f.status === 'deleted' ? 'D' : f.status === 'renamed' ? 'R' : 'M'}</span>
                <span className="ellipsis u-max-w-200">{f.path}</span>
                <span className="dim u-fs-10">+{f.additions} -{f.deletions}</span>
              </button>
            ))}
          </div>
        )}
        {file && (
          <div className="diff-file-section">
            {file.isBinary ? (
              <div className="diff-binary">
                <Binary size={30} />
                <b>Binary file — no text diff available</b>
                <span>{file.path} · {file.additions || file.deletions ? `${file.additions} additions / ${file.deletions} deletions` : 'content changed'}</span>
                {isStagingSource && <button className="btn primary sm" onClick={() => void stageWholeFile()}>{view.source.type === 'staged' ? 'Unstage binary file' : 'Stage binary file'}</button>}
                {view.source.type === 'worktree' && <button className="btn danger-outline sm" onClick={() => void discardFile()}>Discard binary changes</button>}
              </div>
            ) : file.hunks.length === 0 ? (
              <div className="diff-empty">
                {file.status === 'mode' ? <><FileText size={26} /><p>File mode changed: {file.oldMode} → {file.newMode}. No content changes.</p></> : <p>No hunks were parsed for this file.</p>}
              </div>
            ) : (
              file.hunks.map((h) => renderHunk(h))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
