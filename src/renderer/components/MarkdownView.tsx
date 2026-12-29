import { Fragment, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { highlightCode } from '../prism';
import { allowedExternalUrl, safeImageSource } from '../utils/safeUrl';

function openExternal(url: string): void {
  const safe = allowedExternalUrl(url);
  if (safe) void window.atlas.app.openExternalUrl(safe).catch(() => undefined);
}

function renderInline(text: string, keyPrefix = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*\n]+)\*|_([^_\n]+)_|(https?:\/\/[^\s<>()]+)|(@[A-Za-z0-9][A-Za-z0-9-]*))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = `${keyPrefix}-${idx++}`;
    if (m[1]) {
      const alt = m[2] ?? '';
      const src = m[3] ?? '';
      const safeSrc = safeImageSource(src);
      if (safeSrc) out.push(<img key={key} className="md-img" src={safeSrc} alt={alt} title={alt} loading="lazy" />);
      else out.push(<span key={key} className="md-image-blocked" title={src}>{alt || src}</span>);
    } else if (m[4]) {
      const label = m[4];
      const href = m[5] ?? '';
      const safeHref = allowedExternalUrl(href);
      if (safeHref) {
        out.push(
          <a key={key} className="md-link" href={safeHref} title={href} onClick={(e) => { e.preventDefault(); openExternal(safeHref); }}>
            {renderInline(label, key)}
          </a>,
        );
      } else {
        out.push(<span key={key} className="md-link md-link-disabled" title={href}>{renderInline(label, key)}</span>);
      }
    } else if (m[6]) {
      out.push(<code key={key} className="md-inline-code">{m[6]}</code>);
    } else if (m[7] || m[8]) {
      out.push(<strong key={key}>{renderInline(m[7] ?? m[8], key)}</strong>);
    } else if (m[9]) {
      out.push(<del key={key}>{renderInline(m[9], key)}</del>);
    } else if (m[10] || m[11]) {
      out.push(<em key={key}>{renderInline(m[10] ?? m[11], key)}</em>);
    } else if (m[12]) {
      const rawUrl = m[12];
      const trimmed = rawUrl.replace(/[.,;:]+$/, '');
      const safeUrl = allowedExternalUrl(trimmed);
      if (safeUrl) {
        out.push(<a key={key} className="md-link" href={safeUrl} onClick={(e) => { e.preventDefault(); openExternal(safeUrl); }}>{safeUrl}</a>);
        if (safeUrl.length < rawUrl.length) out.push(rawUrl.slice(safeUrl.length));
      } else {
        out.push(rawUrl);
      }
    } else if (m[13]) {
      const before = m.index > 0 ? text[m.index - 1] : '';
      if (/[A-Za-z0-9._%+-]/.test(before)) {
        out.push(m[13]);
      } else {
        out.push(<span key={key} className="md-mention" title={`Mention ${m[13]}`}>{m[13]}</span>);
      }
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((x) => x.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function isTableRow(line: string): boolean {
  return line.includes('|') && line.trim().length > 0;
}

function isBlockStart(line: string, next?: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^```/.test(trimmed)) return true;
  if (/^#{1,6}\s/.test(trimmed)) return true;
  if (/^>\s?/.test(trimmed)) return true;
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return true;
  if (/^(\s*)([-*+]|\d+\.)\s+/.test(line)) return true;
  if (isTableRow(line) && next !== undefined && isTableSeparator(next)) return true;
  return false;
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="md-code-block">
      <div className="md-code-head">
        <span className="mono">{lang || 'text'}</span>
        <button
          type="button" className="mini-btn" title="Copy code"
          onClick={async () => {
            await window.atlas.app.clipboardWrite(code);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          }}
        >
          {copied ? <Check size={11} /> : <Copy size={11} />} {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="md-code-pre"><code className={`language-${lang || 'text'}`} dangerouslySetInnerHTML={{ __html: highlightCode(code, lang || 'plain') }} /></pre>
    </div>
  );
}

function renderBlocks(lines: string[], rawLines: string[], onToggleTask?: (next: string) => void, taskEnabled = true, keyPrefix = 'b'): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;
  const nextKey = (): string => `${keyPrefix}-${key++}`;
  const toggleAt = (rawIndex: number, checked: boolean): void => {
    if (!onToggleTask || !taskEnabled) return;
    const copy = [...rawLines];
    const line = copy[rawIndex] ?? '';
    copy[rawIndex] = line.replace(/^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\])/, (_all, a: string, _b: string, c: string) => `${a}${checked ? 'x' : ' '}${c}`);
    onToggleTask(copy.join('\n'));
  };
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { i += 1; continue; }

    // fenced code block
    const fence = /^```(\S*)/.exec(trimmed);
    if (fence) {
      const lang = fence[1] || '';
      i += 1;
      const codeLines: string[] = [];
      while (i < lines.length && !/^```/.test(lines[i].trim())) { codeLines.push(lines[i]); i += 1; }
      if (i < lines.length) i += 1;
      out.push(<CodeBlock key={nextKey()} code={codeLines.join('\n')} lang={lang} />);
      continue;
    }

    // heading
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      const level = Math.min(6, heading[1].length);
      const Tag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
      out.push(<Tag key={nextKey()} className={`md-heading md-h${level}`}>{renderInline(heading[2], nextKey())}</Tag>);
      i += 1;
      continue;
    }

    // horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push(<hr key={nextKey()} className="md-hr" />);
      i += 1;
      continue;
    }

    // blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      out.push(<blockquote key={nextKey()} className="md-quote">{renderBlocks(quoteLines, quoteLines, undefined, false, nextKey())}</blockquote>);
      continue;
    }

    // GFM table
    if (isTableRow(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const sep = splitTableRow(lines[i + 1]);
      const aligns = sep.map((c) => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left');
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i]) && !isBlockStart(lines[i], lines[i + 1])) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      out.push(
        <div key={nextKey()} className="md-table-wrap">
          <table className="md-table">
            <thead><tr>{headers.map((h, hi) => <th key={hi} style={{ textAlign: aligns[hi] ?? 'left' as 'left' }}>{renderInline(h, nextKey())}</th>)}</tr></thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>{headers.map((_h, ci) => <td key={ci} style={{ textAlign: aligns[ci] ?? 'left' as 'left' }}>{renderInline(r[ci] ?? '', nextKey())}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // task / bullet list
    if (/^(\s*)([-*+]|\d+\.)\s+/.test(line)) {
      const items: ReactNode[] = [];
      let listOrdered = false;
      while (i < lines.length) {
        const l = lines[i];
        const lm = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(l);
        if (!lm) {
          if (l.trim() && /^\s{2,}/.test(l) && items.length > 0) {
            // continuation of previous list item
            const prev = items[items.length - 1];
            items[items.length - 1] = <Fragment key={`cont-${i}`}>{prev}</Fragment>;
            i += 1;
            continue;
          }
          break;
        }
        const indent = lm[1].replace(/\t/g, '  ').length;
        const marker = lm[2];
        if (/^\d+\.$/.test(marker)) listOrdered = true;
        const content = lm[3];
        const task = /^\[([ xX])\]\s*(.*)$/.exec(content);
        const rawIndex = i;
        const liKey = nextKey();
        if (task) {
          const checked = task[1].toLowerCase() === 'x';
          const label = task[2];
          items.push(
            <div key={liKey} className="md-list-item md-task-item" style={{ marginLeft: Math.min(indent, 12) * 2 }}>
              <label className="checkbox md-task">
                <input type="checkbox" checked={checked} disabled={!onToggleTask || !taskEnabled} onChange={(e) => toggleAt(rawIndex, e.target.checked)} />
                <span>{renderInline(label, liKey)}</span>
              </label>
            </div>,
          );
        } else {
          const bullet = listOrdered && /^\d+\.$/.test(marker) ? marker : '•';
          items.push(
            <div key={liKey} className="md-list-item" style={{ marginLeft: Math.min(indent, 12) * 2 }}>
              <span className="md-list-marker">{bullet}</span>
              <span className="md-list-text">{renderInline(content, liKey)}</span>
            </div>,
          );
        }
        i += 1;
      }
      out.push(<div key={nextKey()} className={`md-list ${listOrdered ? 'md-list-ordered' : ''}`}>{items}</div>);
      continue;
    }

    // paragraph
    const paraLines: string[] = [];
    while (i < lines.length && lines[i].trim() && !(paraLines.length > 0 && isBlockStart(lines[i], lines[i + 1]))) {
      paraLines.push(lines[i]);
      i += 1;
    }
    if (paraLines.length === 0) { paraLines.push(lines[i]); i += 1; }
    out.push(<p key={nextKey()} className="md-p">{renderInline(paraLines.join('\n'), nextKey())}</p>);
  }
  return out;
}

export function MarkdownView({ text, className = '', onToggleTask, emptyText = 'No content provided.' }: { text: string | undefined | null; className?: string; onToggleTask?: (next: string) => void; emptyText?: string }) {
  if (!text) return <div className={`markdown-view md-empty ${className}`}><span className="dim">{emptyText}</span></div>;
  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  return <div className={`markdown-view ${className}`}>{renderBlocks(lines, lines, onToggleTask, Boolean(onToggleTask))}</div>;
}

export function markdownImageHint(name: string, url: string): string {
  return `[${name}](${url})`;
}
