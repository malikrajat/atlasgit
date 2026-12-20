import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Check, Copy, Edit3, FileCode2, FileText, History, Lock, Save, Search, UserRound, X,
} from 'lucide-react';
import { useApp, shortSha } from '../store';
import type { BlameLine, FileHistoryEntry, TabView } from '../../shared/types';
import { formatDate, languageFor, relativeTime } from '../utils/format';
import { highlightCode } from '../prism';
import { CodeEditor } from './CodeEditor';
import { Spinner } from './ui';

type BlameViewT = Extract<TabView, { kind: 'blame' }>;
type HistoryViewT = Extract<TabView, { kind: 'history' }>;
type EditorViewT = Extract<TabView, { kind: 'file-editor' }>;

export function BlameView({ repoPath, tabId, view }: { repoPath: string; tabId: string; view: BlameViewT }) {
  const s = useApp();
  const revision = s.revisions[repoPath] ?? 0;
  const [lines, setLines] = useState<BlameLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const lang = languageFor(view.path);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError('');
    window.atlas.git.invoke(repoPath, 'getBlame', { path: view.path, rev: view.rev })
      .then((res) => { if (!cancelled) setLines(res); })
      .catch((err) => { if (!cancelled) setError((err as { message?: string }).message ?? String(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [repoPath, view.path, view.rev, revision]);

  return (
    <div className="subview">
      <div className="subview-top">
        <button className="mini-btn" onClick={() => s.setView(tabId, view.back)}><ArrowLeft size={13} /> Back</button>
        <div className="sv-title"><Search size={15} color="var(--accent)" /><span className="ellipsis">Blame · {view.path}</span>{view.rev && <span className="badge blue">{shortSha(view.rev)}</span>}</div>
        <button className="mini-btn" onClick={() => s.openHistory(repoPath, view.path)}><History size={12} /> File history</button>
        <button className="mini-btn" onClick={() => s.openFileEditor(repoPath, view.path, view.rev)}><Edit3 size={12} /> View file</button>
        <button className="icon-btn sm" title="Close blame" onClick={() => s.setView(tabId, view.back)}><X size={16} /></button>
      </div>
      <div className="subview-body">
        {loading && <div className="spin-overlay"><Spinner size={22} /></div>}
        {error && <div className="notice error u-m-14"><AlertTriangle size={15} /><span className="u-ws-pre-wrap">{error}</span></div>}
        {!loading && !error && (
          <table className="blame-table">
            <tbody>
              {lines.map((l, i) => (
                <tr key={`${l.line}-${i}`} title={`${l.sha}\n${l.author} <${l.authorMail}>\n${l.summary}`}>
                  <td className="blame-meta">
                    <button className="link-btn mono u-fs-11" onClick={() => { s.selectCommit(repoPath, l.sha); }}>{shortSha(l.sha)}</button>
                    <span className="u-ml-6">{l.author}</span>
                    <span className="u-ml-6 u-fs-10-5 u-color-text-4">{relativeTime(l.authorTime)}</span>
                  </td>
                  <td className="blame-no">{l.line}</td>
                  <td className="blame-content" dangerouslySetInnerHTML={{ __html: highlightCode(l.content, lang) || ' ' }} />
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!loading && !error && lines.length === 0 && <div className="diff-empty">No blame information for this file at the selected revision (it may not exist there).</div>}
      </div>
    </div>
  );
}

export function HistoryView({ repoPath, tabId, view }: { repoPath: string; tabId: string; view: HistoryViewT }) {
  const s = useApp();
  const revision = s.revisions[repoPath] ?? 0;
  const [entries, setEntries] = useState<FileHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError('');
    window.atlas.git.invoke(repoPath, 'getFileHistory', { path: view.path, limit: 200 })
      .then((res) => { if (!cancelled) setEntries(res); })
      .catch((err) => { if (!cancelled) setError((err as { message?: string }).message ?? String(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [repoPath, view.path, revision]);

  const shown = entries.filter((e) => !filter.trim() || `${e.subject} ${e.authorName} ${e.sha}`.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <div className="subview">
      <div className="subview-top">
        <button className="mini-btn" onClick={() => s.setView(tabId, view.back)}><ArrowLeft size={13} /> Back</button>
        <div className="sv-title"><History size={15} color="var(--accent)" /><span className="ellipsis">History · {view.path}</span><span className="badge">{entries.length} commits</span></div>
        <div className="commit-search u-h-28">
          <Search size={12} color="var(--text-4)" />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter history" className="u-w-150" />
        </div>
        <button className="mini-btn" onClick={() => s.openBlame(repoPath, view.path)}><Search size={12} /> Blame</button>
        <button className="mini-btn" onClick={() => s.openFileEditor(repoPath, view.path)}><Edit3 size={12} /> Edit file</button>
        <button className="icon-btn sm" title="Close history" onClick={() => s.setView(tabId, view.back)}><X size={16} /></button>
      </div>
      <div className="subview-body">
        {loading && <div className="spin-overlay"><Spinner size={22} /></div>}
        {error && <div className="notice error u-m-14"><AlertTriangle size={15} /><span className="u-ws-pre-wrap">{error}</span></div>}
        {!loading && !error && (
          <div className="history-list">
            {shown.map((e) => (
              <button key={e.sha} className="history-row" onClick={() => s.openDiff(repoPath, { type: 'commit', sha: e.sha, path: view.path }, { file: view.path, label: `History of ${view.path}` })} title={`${e.sha}\n${e.authorName} <${e.authorEmail}>`}>
                <span className="hr-sha">{shortSha(e.sha)}</span>
                <span className="hr-main">
                  <span className="hr-subject">{e.subject}</span>
                  <span className="hr-meta">{e.authorName} · {formatDate(e.date, s.prefs.dateTimeFormat)}</span>
                </span>
                <FileCode2 size={14} color="var(--text-4)" />
              </button>
            ))}
            {shown.length === 0 && <div className="diff-empty">{entries.length === 0 ? 'No history found — the file may have been renamed or does not exist in the loaded history.' : 'No commits match the history filter.'}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

export function FileEditorView({ repoPath, tabId, view }: { repoPath: string; tabId: string; view: EditorViewT }) {
  const s = useApp();
  const [content, setContent] = useState('');
  const [original, setOriginal] = useState('');
  const [language, setLanguage] = useState(languageFor(view.path));
  const [isBinary, setIsBinary] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const readOnly = Boolean(view.rev);
  const dirty = content !== original;
  const contentRef = useRef(content);
  contentRef.current = content;

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError('');
    window.atlas.git.invoke(repoPath, 'getFileContent', { path: view.path, rev: view.rev })
      .then((res) => { if (!cancelled) { setContent(res.content); setOriginal(res.content); setLanguage(res.language); setIsBinary(res.isBinary); } })
      .catch((err) => { if (!cancelled) setError((err as { message?: string }).message ?? String(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [repoPath, view.path, view.rev]);

  const save = async (closeAfter = false): Promise<void> => {
    if (readOnly || saving || !dirty) { if (closeAfter) s.setView(tabId, view.back); return; }
    setSaving(true);
    try {
      await s.git(repoPath, 'saveFileContent', { path: view.path, content: contentRef.current }, { silent: true });
      setOriginal(contentRef.current);
      s.toast('success', 'File saved', view.path);
      if (closeAfter) s.setView(tabId, view.back);
    } catch (err) {
      const e = err as { message?: string; stderr?: string };
      s.toast('error', 'Could not save file', `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.split('\n').slice(0, 4).join('\n')}` : ''}`);
    } finally { setSaving(false); }
  };

  return (
    <div className="subview">
      <div className="subview-top">
        <button className="mini-btn" onClick={() => { if (dirty && !readOnly) { void s.confirmDialog({ title: 'Discard unsaved edits?', danger: true, confirmLabel: 'Discard edits', message: 'Your edits in the in-app editor have not been saved. Closing now loses them.', onConfirm: () => { s.setView(tabId, view.back); } }); } else s.setView(tabId, view.back); }}><ArrowLeft size={13} /> Back</button>
        <div className="sv-title">
          <Edit3 size={15} color="var(--accent)" />
          <span className="ellipsis">{view.path}</span>
          {readOnly ? <span className="badge amber"><Lock size={11} /> Read-only · {shortSha(view.rev)}</span> : <span className="badge blue">Working file</span>}
          {dirty && <span className="badge amber">Unsaved changes</span>}
        </div>
        {readOnly && <button className="mini-btn" onClick={() => s.setView(tabId, { ...view, rev: undefined })}><Edit3 size={12} /> Open working copy</button>}
        {!readOnly && <button className="btn primary sm" disabled={!dirty || saving} onClick={() => void save(false)}><Save size={13} /> {saving ? 'Saving…' : 'Save'}</button>}
        {!readOnly && <button className="mini-btn" disabled={saving} onClick={() => void save(true)}><Check size={12} /> Save & Close</button>}
        <button className="icon-btn sm" title="Close editor" onClick={() => s.setView(tabId, view.back)}><X size={16} /></button>
      </div>
      <div className="editor-shell">
        {loading && <div className="spin-overlay"><Spinner size={22} /></div>}
        {error && <div className="notice error u-m-14"><AlertTriangle size={15} /><span className="u-ws-pre-wrap">{error}</span></div>}
        {isBinary && <div className="diff-empty">This is a binary file and cannot be edited in the text editor.</div>}
        {!loading && !error && !isBinary && (
          <div className="code-editor-host">
            <CodeEditor
              value={content}
              language={language}
              readOnly={readOnly}
              autoFocus={!readOnly}
              tabSize={s.prefs.editorTabSize}
              insertSpaces={s.prefs.editorInsertSpaces !== false}
              onChange={setContent}
              onSave={() => { if (!readOnly) void save(false); }}
            />
          </div>
        )}
      </div>
      <div className="u-d-flex u-ai-center u-gap-12 u-p-4-12 u-bt-1-solid-border-soft u-bg-bg-panel u-fs-11-5 u-color-text-4">
        <span>{language}</span>
        <span>{content.split('\n').length} lines</span>
        <span>{content.length} characters</span>
        <span className="grow" />
        {readOnly ? <span><Lock size={11} /> Historical versions are read-only. Open the working copy to edit.</span> : <span>Ctrl+S to save · edits are written directly to the working tree</span>}
      </div>
    </div>
  );
}

