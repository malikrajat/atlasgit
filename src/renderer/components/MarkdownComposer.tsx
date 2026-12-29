import { useEffect, useMemo, useRef, useState } from 'react';
import { AtSign, Eye, Link2, Paperclip, Pencil, Upload } from 'lucide-react';
import { MarkdownView } from './MarkdownView';
import { Spinner } from './ui';

function errText(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { message?: string };
    return e.message ?? String(err);
  }
  return String(err);
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result ?? '');
      const comma = raw.indexOf(',');
      resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read attachment file'));
    reader.readAsDataURL(file);
  });
}

export function MarkdownComposer({
  value, onChange, placeholder = 'Write Markdown…', rows = 3, minHeight,
  disabled = false, providerId, repoFullName, issueKey, mentions = [],
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  rows?: number;
  minHeight?: number;
  disabled?: boolean;
  providerId?: string;
  repoFullName?: string;
  issueKey?: string;
  mentions?: string[];
}) {
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [caret, setCaret] = useState(0);
  const [remoteMentions, setRemoteMentions] = useState<string[]>([]);
  const [mentionBusy, setMentionBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [urlOpen, setUrlOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canUpload = Boolean(providerId);

  const mentionMatch = useMemo(() => {
    const before = value.slice(0, caret);
    const m = /(?:^|[\s(])@([A-Za-z0-9_.-]*)$/.exec(before);
    if (!m) return null;
    return { start: caret - m[1].length - 1, query: m[1] };
  }, [value, caret]);
  const mentionQuery = mentionMatch?.query ?? '';

  useEffect(() => {
    if (!mentionMatch || !mentionQuery || !providerId || !repoFullName) {
      setRemoteMentions([]);
      setMentionBusy(false);
      return;
    }
    let cancelled = false;
    setMentionBusy(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await window.atlas.providers.invoke('searchPullRequestOptions', {
          id: providerId, repoFullName, kind: 'users', query: mentionQuery, page: 1, perPage: 20,
        });
        if (cancelled) return;
        const logins = (res.items ?? [])
          .map((raw) => String((raw as { login?: unknown }).login ?? '').trim())
          .filter(Boolean);
        setRemoteMentions(logins);
      } catch {
        if (!cancelled) setRemoteMentions([]);
      } finally {
        if (!cancelled) setMentionBusy(false);
      }
    }, 220);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [mentionMatch, mentionQuery, providerId, repoFullName]);

  const mentionMatches = useMemo(() => {
    if (!mentionMatch) return [] as string[];
    const needle = mentionQuery.toLowerCase();
    const seen = new Set<string>();
    const out: string[] = [];
    for (const name of [...mentions, ...remoteMentions]) {
      const clean = name.replace(/^@/, '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      if (needle && !key.startsWith(needle) && !key.includes(needle)) continue;
      seen.add(key);
      out.push(clean);
      if (out.length >= 12) break;
    }
    return out;
  }, [mentionMatch, mentionQuery, mentions, remoteMentions]);

  const focusAt = (pos: number): void => {
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      try { el.setSelectionRange(pos, pos); } catch { /* ignore */ }
      setCaret(pos);
    });
  };

  const insertSnippet = (snippet: string, replaceStart?: number): void => {
    const el = textareaRef.current;
    const start = replaceStart ?? el?.selectionStart ?? caret ?? value.length;
    const end = replaceStart !== undefined ? caret : (el?.selectionEnd ?? caret ?? value.length);
    const before = value.slice(0, start);
    const after = value.slice(end);
    const needsLeadingSpace = snippet.length > 0 && before.length > 0 && !/\s$/.test(before) && !/^[.,;:!?)]/.test(snippet);
    const insert = `${needsLeadingSpace ? ' ' : ''}${snippet}`;
    const next = before + insert + after;
    onChange(next);
    focusAt(start + insert.length);
  };

  const chooseMention = (login: string): void => {
    if (!mentionMatch) {
      insertSnippet(`@${login} `);
      return;
    }
    insertSnippet(`@${login} `, mentionMatch.start);
  };

  const startMention = (): void => {
    const el = textareaRef.current;
    const pos = el?.selectionStart ?? value.length;
    const before = value.slice(0, pos);
    const prefix = before.length > 0 && !/\s$/.test(before) ? ' @' : '@';
    const next = before + prefix + value.slice(pos);
    onChange(next);
    setCaret(pos + prefix.length);
    focusAt(pos + prefix.length);
  };

  const uploadFile = async (file: File): Promise<void> => {
    if (!providerId) return;
    setUploading(true); setUploadError('');
    try {
      const dataBase64 = await fileToBase64(file);
      const res = await window.atlas.providers.invoke('uploadCommentAttachment', {
        id: providerId, repoFullName: repoFullName ?? '', issueKey, dataBase64, name: file.name, contentType: file.type || 'application/octet-stream',
      });
      insertSnippet(`${res.markdown} `);
    } catch (err) {
      setUploadError(`${errText(err)} You can still paste a hosted file URL with the link button.`);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const insertUrl = async (): Promise<void> => {
    if (!providerId || !urlInput.trim()) return;
    setUploadError('');
    try {
      const trimmed = urlInput.trim();
      const guessName = decodeURIComponent(trimmed.split(/[?#]/)[0].split('/').filter(Boolean).pop() || 'attachment');
      const res = await window.atlas.providers.invoke('uploadCommentAttachment', {
        id: providerId, repoFullName: repoFullName ?? '', issueKey, url: trimmed, name: guessName,
      });
      insertSnippet(`${res.markdown} `);
      setUrlInput('');
      setUrlOpen(false);
    } catch (err) {
      setUploadError(errText(err));
    }
  };

  return (
    <div className={`md-composer ${disabled ? 'disabled' : ''}`}>
      <div className="md-composer-toolbar">
        <button type="button" className={`mini-btn ${mode === 'write' ? 'active' : ''}`} onClick={() => setMode('write')}>
          <Pencil size={11} /> Write
        </button>
        <button type="button" className={`mini-btn ${mode === 'preview' ? 'active' : ''}`} onClick={() => setMode('preview')}>
          <Eye size={11} /> Preview
        </button>
        <span className="md-composer-sep" />
        <button type="button" className="mini-btn" title="Mention a user" disabled={disabled || mode === 'preview'} onClick={startMention}>
          <AtSign size={11} /> Mention
        </button>
        <button
          type="button" className="mini-btn" title="Attach an image or file from this computer"
          disabled={disabled || mode === 'preview' || !canUpload || uploading}
          onClick={() => fileInputRef.current?.click()}
        >
          {uploading ? <Spinner size={11} /> : <Paperclip size={11} />} {uploading ? 'Uploading…' : 'Attach file'}
        </button>
        <button
          type="button" className={`mini-btn ${urlOpen ? 'active' : ''}`} title="Insert an image or file URL as Markdown"
          disabled={disabled || mode === 'preview' || !canUpload}
          onClick={() => setUrlOpen((v) => !v)}
        >
          <Link2 size={11} /> Attach URL
        </button>
        <input ref={fileInputRef} type="file" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadFile(f); }} />
      </div>
      {urlOpen && (
        <div className="md-composer-url row u-gap-4 u-mb-4">
          <input
            className="input sm u-flex-1" value={urlInput} disabled={disabled}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void insertUrl(); } }}
            placeholder="https://example.com/screenshot.png"
          />
          <button type="button" className="btn sm" disabled={disabled || !urlInput.trim()} onClick={() => void insertUrl()}>
            <Upload size={11} /> Insert
          </button>
        </div>
      )}
      {uploadError && <div className="field-error u-mb-4">{uploadError}</div>}
      {mode === 'preview' ? (
        <div className="md-composer-preview">
          <MarkdownView text={value} emptyText="Nothing to preview yet." />
        </div>
      ) : (
        <textarea
          ref={textareaRef}
          className="textarea"
          rows={rows}
          style={minHeight ? { minHeight } : undefined}
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => { onChange(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length); }}
          onClick={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onKeyUp={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
        />
      )}
      {mode === 'write' && mentionMatch && (mentionMatches.length > 0 || mentionBusy) && (
        <div className="md-mention-menu">
          {mentionMatches.length === 0 && <span className="field-hint u-p-4">{mentionBusy ? 'Searching provider users…' : 'No matching users.'}</span>}
          {mentionMatches.map((login) => (
            <button
              key={login} type="button" className="md-mention-option"
              onMouseDown={(e) => { e.preventDefault(); chooseMention(login); }}
            >
              @{login}
            </button>
          ))}
          {mentionBusy && mentionMatches.length > 0 && <span className="field-hint u-p-4">Searching provider users…</span>}
        </div>
      )}
      {mode === 'write' && !canUpload && (
        <div className="field-hint u-mt-2">Attachments require a connected provider integration.</div>
      )}
    </div>
  );
}
