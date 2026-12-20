const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function pad(n: number, len = 2): string {
  return String(n).padStart(len, '0');
}

export function formatDate(input: string | number | undefined | null, pattern: string): string {
  if (input === undefined || input === null || input === '') return '';
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return typeof input === 'string' ? input : '';
  const hours12 = d.getHours() % 12 || 12;
  return pattern.replace(/YYYY|YY|MMMM|MMM|MM|M|DD|D|HH|H|hh|h|mm|ss|A|a/g, (tok) => {
    switch (tok) {
      case 'YYYY': return String(d.getFullYear());
      case 'YY': return pad(d.getFullYear() % 100);
      case 'MMMM': return MONTHS[d.getMonth()];
      case 'MMM': return MONTHS_SHORT[d.getMonth()];
      case 'MM': return pad(d.getMonth() + 1);
      case 'M': return String(d.getMonth() + 1);
      case 'DD': return pad(d.getDate());
      case 'D': return String(d.getDate());
      case 'HH': return pad(d.getHours());
      case 'H': return String(d.getHours());
      case 'hh': return pad(hours12);
      case 'h': return String(hours12);
      case 'mm': return pad(d.getMinutes());
      case 'ss': return pad(d.getSeconds());
      case 'A': return d.getHours() >= 12 ? 'PM' : 'AM';
      case 'a': return d.getHours() >= 12 ? 'pm' : 'am';
      default: return tok;
    }
  });
}

export function relativeTime(input: string | number | undefined | null): string {
  if (!input) return '';
  const ts = typeof input === 'number' ? input : new Date(input).getTime();
  if (!Number.isFinite(ts)) return '';
  const diff = Date.now() - ts;
  const abs = Math.abs(diff);
  const future = diff < 0;
  const suffix = (s: string): string => (future ? `in ${s}` : `${s} ago`);
  if (abs < 45000) return 'just now';
  const mins = Math.round(abs / 60000);
  if (mins < 60) return suffix(`${mins}m`);
  const hours = Math.round(mins / 60);
  if (hours < 24) return suffix(`${hours}h`);
  const days = Math.round(hours / 24);
  if (days < 30) return suffix(`${days}d`);
  const months = Math.round(days / 30);
  if (months < 12) return suffix(`${months}mo`);
  return suffix(`${Math.round(months / 12)}y`);
}

export function initialsOf(name: string, max = 2): string {
  const words = (name || '?').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, max).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase().slice(0, max);
}

export function fileDir(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i > 0 ? path.slice(0, i) : '';
}

export function fileBase(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i >= 0 ? path.slice(i + 1) : path;
}

export function extOf(path: string): string {
  const b = fileBase(path).toLowerCase();
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(i + 1) : '';
}

export function languageFor(path: string): string {
  const ext = extOf(path);
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx', mjs: 'javascript', cjs: 'javascript', json: 'json',
    md: 'markdown', markdown: 'markdown', css: 'css', scss: 'css', html: 'markup', htm: 'markup', xml: 'markup', svg: 'markup',
    py: 'python', java: 'java', kt: 'kotlin', rs: 'rust', go: 'go', cs: 'csharp', cpp: 'cpp', cc: 'cpp', c: 'c', h: 'c', hpp: 'cpp',
    yml: 'yaml', yaml: 'yaml', sh: 'bash', bash: 'bash', ps1: 'powershell', sql: 'sql', toml: 'toml', ini: 'ini', php: 'php', rb: 'ruby', swift: 'swift',
  };
  return map[ext] ?? 'plain';
}

export function kindLabel(kind: string): string {
  const map: Record<string, string> = {
    modified: 'Modified', added: 'Added', deleted: 'Deleted', renamed: 'Renamed', copied: 'Copied', untracked: 'Untracked',
    conflicted: 'Conflicted', typechange: 'Type changed', unmerged: 'Unmerged',
  };
  return map[kind] ?? kind;
}

export function statusLetter(code: string): string {
  if (!code || code === '.') return '';
  const map: Record<string, string> = { M: 'M', A: 'A', D: 'D', R: 'R', C: 'C', U: 'U', T: 'T', '?': '?' };
  return map[code] ?? code;
}

export function statusColor(kind: string): string {
  switch (kind) {
    case 'added': case 'untracked': return 'var(--success)';
    case 'deleted': return 'var(--danger)';
    case 'conflicted': case 'unmerged': return 'var(--warning)';
    case 'renamed': case 'copied': return 'var(--info)';
    default: return 'var(--accent)';
  }
}

export function parseCoAuthors(text: string): { name: string; email: string }[] {
  return text.split(/\r?\n|;/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const m = /^(.*?)\s*<([^>]+)>$/.exec(line);
    if (m) return { name: m[1].trim(), email: m[2].trim() };
    const parts = line.split(',').map((p) => p.trim());
    return { name: parts[0] ?? '', email: parts[1] ?? '' };
  }).filter((c) => c.name && c.email.includes('@'));
}

export function colorForSeed(seed: string, palette: string[]): string {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return palette[h % palette.length];
}

export function avatarStyle(seed: string): { background: string } {
  const colors = ['#3b82f6', '#8b5cf6', '#14b8a6', '#f59e0b', '#ec4899', '#06b6d4', '#84cc16', '#f97316'];
  return { background: colorForSeed(seed || '?', colors) };
}

export function truncateMiddle(text: string, max = 48): string {
  if (text.length <= max) return text;
  const half = Math.floor((max - 1) / 2);
  return `${text.slice(0, half)}…${text.slice(-half)}`;
}

export function parseShortcut(keys: string): { ctrl: boolean; meta: boolean; shift: boolean; alt: boolean; key: string } {
  const parts = keys.split('+').map((p) => p.trim());
  const key = parts.pop() ?? '';
  const lower = parts.map((p) => p.toLowerCase());
  return { ctrl: lower.includes('ctrl') || lower.includes('control'), meta: lower.includes('cmd') || lower.includes('meta'), shift: lower.includes('shift'), alt: lower.includes('alt') || lower.includes('option'), key: key.toLowerCase() };
}

export function shortcutMatches(event: KeyboardEvent | import('react').KeyboardEvent, binding: string): boolean {
  const b = parseShortcut(binding);
  const key = event.key.toLowerCase();
  const want = b.key === 'comma' ? ',' : b.key;
  const modifiersOk = (event.ctrlKey || event.metaKey) === (b.ctrl || b.meta) && event.shiftKey === b.shift && event.altKey === b.alt;
  if (!modifiersOk) return false;
  if (want === '=' || want === '+') return key === '=' || key === '+';
  if (want === '-' || want === '_') return key === '-' || key === '_';
  if (want === 'enter') return key === 'enter';
  if (want === 'escape') return key === 'escape';
  if (want === '`') return key === '`' || key === '~' || event.code === 'Backquote';
  return key === want;
}
