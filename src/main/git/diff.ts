import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type {
  BlameLine, CommitFileVersion, DiffResult, DiffSource, EditorFileResult, FileDiff, FileHistoryEntry, ReflogEntry,
} from '../../shared/types';
import { buildAddedFileDiff, parseUnifiedDiff } from '../../shared/diff';
import type { GitRunner } from './runner';
import { validateRepo, type ValidatedRepo } from './repository';
import { getCommitDetails, parseCommitLog } from './graph';

export function isSafeRepoPath(repoRoot: string, relPath: string, allowGitDir = false): boolean {
  if (!relPath || isAbsolute(relPath) || /^[A-Za-z]:/.test(relPath)) return false;
  const parts = relPath.replace(/\\/g, '/').split('/');
  if (parts.some((p) => p === '..')) return false;
  if (!allowGitDir && parts[0] === '.git') return false;
  const abs = resolve(repoRoot, relPath);
  const rel = relative(repoRoot, abs);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

export function resolveRepoPath(repoRoot: string, relPath: string, allowGitDir = false): string {
  if (!isSafeRepoPath(repoRoot, relPath, allowGitDir)) throw new Error(`Unsafe or invalid repository path: ${relPath}`);
  return resolve(repoRoot, relPath);
}

function detectBinaryBuffer(buf: Buffer): boolean {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i += 1) if (buf[i] === 0) return true;
  return false;
}

export function decodeTextFile(buf: Buffer): { content: string; isBinary: boolean } {
  if (detectBinaryBuffer(buf)) return { content: '', isBinary: true };
  let content = buf.toString('utf8');
  if (content.charCodeAt(0) === 0xfeff) content = content.slice(1);
  return { content, isBinary: false };
}

function languageFromPath(path: string): string {
  const ext = path.toLowerCase().split('.').pop() ?? '';
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    json: 'json', md: 'markdown', markdown: 'markdown', css: 'css', scss: 'css', html: 'html', htm: 'html',
    py: 'python', java: 'java', kt: 'java', rs: 'rust', go: 'go', cs: 'csharp', cpp: 'cpp', c: 'cpp', h: 'cpp',
    yml: 'yaml', yaml: 'yaml', xml: 'xml', sh: 'bash', ps1: 'powershell', sql: 'sql', toml: 'ini', ini: 'ini',
  };
  return map[ext] ?? 'text';
}

export function readWorkingFile(v: ValidatedRepo, relPath: string): EditorFileResult {
  const abs = resolveRepoPath(v.path, relPath);
  if (!existsSync(abs)) throw new Error(`File not found: ${relPath}`);
  if (statSync(abs).isDirectory()) throw new Error(`Path is a directory: ${relPath}`);
  const buf = readFileSync(abs);
  const decoded = decodeTextFile(buf);
  return { path: relPath, content: decoded.content, language: languageFromPath(relPath), isBinary: decoded.isBinary };
}

const DIFF_FLAGS = ['--no-color', '--no-ext-diff', '--find-renames', '--src-prefix=a/', '--dst-prefix=b/', '-U3'];

async function commitParents(runner: GitRunner, repoPath: string, sha: string): Promise<string[]> {
  try {
    const out = await runner.text(repoPath, ['rev-list', '--parents', '-n', '1', sha], { env: { GIT_OPTIONAL_LOCKS: '0' } });
    const parts = out.trim().split(/\s+/);
    return parts.slice(1);
  } catch {
    return [];
  }
}

async function stashHasUntracked(runner: GitRunner, repoPath: string, sha: string): Promise<boolean> {
  try {
    const out = await runner.text(repoPath, ['rev-parse', '--verify', `${sha}^3`], { env: { GIT_OPTIONAL_LOCKS: '0' } });
    return Boolean(out.trim());
  } catch {
    return false;
  }
}

export async function getDiff(runner: GitRunner, repoPath: string, source: DiffSource, preValidated?: ValidatedRepo): Promise<DiffResult> {
  const v = preValidated ?? (await validateRepo(runner, repoPath));
  const env = { GIT_OPTIONAL_LOCKS: '0' };
  let patch = '';
  let sourceLabel = '';
  const pathFilter = 'path' in source && source.path ? source.path : undefined;
  if (pathFilter) resolveRepoPath(v.path, pathFilter); // validate
  const pathArgs = pathFilter ? ['--', pathFilter] : [];

  if (source.type === 'worktree') {
    patch = (await runner.run(v.path, ['diff', ...DIFF_FLAGS, ...pathArgs], { env })).stdout;
    sourceLabel = pathFilter ? `Working tree · ${pathFilter}` : 'Working tree changes';
  } else if (source.type === 'staged') {
    patch = (await runner.run(v.path, ['diff', '--cached', ...DIFF_FLAGS, ...pathArgs], { env })).stdout;
    sourceLabel = pathFilter ? `Staged · ${pathFilter}` : 'Staged changes';
  } else if (source.type === 'untracked') {
    const p = source.path;
    const abs = resolveRepoPath(v.path, p);
    if (!existsSync(abs) || statSync(abs).isDirectory()) throw new Error(`File not found: ${p}`);
    const buf = readFileSync(abs);
    const decoded = decodeTextFile(buf);
    sourceLabel = `Untracked · ${p}`;
    if (decoded.isBinary) {
      return {
        files: [{
          oldPath: '', newPath: p, path: p, status: 'binary', isBinary: true,
          rawHeaders: [`diff --git a/${p} b/${p}`, 'new file mode 100644', 'Binary file'],
          hunks: [], additions: 0, deletions: 0,
        }],
        sourceLabel,
        binaryFiles: [p],
      };
    }
    return { files: [buildAddedFileDiff(p, decoded.content)], sourceLabel, binaryFiles: [] };
  } else if (source.type === 'commit') {
    const parents = await commitParents(runner, v.path, source.sha);
    const args = parents.length > 0
      ? ['diff', ...DIFF_FLAGS, parents[0], source.sha, ...pathArgs]
      : ['show', '--format=', ...DIFF_FLAGS, source.sha, ...pathArgs];
    patch = (await runner.run(v.path, args, { env })).stdout;
    sourceLabel = `Commit ${source.sha.slice(0, 7)}${pathFilter ? ` · ${pathFilter}` : ''}`;
  } else if (source.type === 'commit-to-worktree') {
    patch = (await runner.run(v.path, ['diff', ...DIFF_FLAGS, source.sha, ...pathArgs], { env })).stdout;
    sourceLabel = `${source.sha.slice(0, 7)} → working directory${pathFilter ? ` · ${pathFilter}` : ''}`;
  } else if (source.type === 'range') {
    patch = (await runner.run(v.path, ['diff', ...DIFF_FLAGS, `${source.from}...${source.to}`, ...pathArgs], { env })).stdout;
    sourceLabel = `${source.from} → ${source.to}${pathFilter ? ` · ${pathFilter}` : ''}`;
    // For pathless range diffs, when from..to has no merge base diff would be empty; fall back to two-dot.
    if (!patch.trim()) {
      patch = (await runner.run(v.path, ['diff', ...DIFF_FLAGS, source.from, source.to, ...pathArgs], { env })).stdout;
    }
  } else if (source.type === 'stash') {
    const sha = source.sha;
    const trackedArgs = ['diff', ...DIFF_FLAGS, `${sha}^1`, sha];
    let tracked = '';
    try {
      tracked = (await runner.run(v.path, [...trackedArgs, ...pathArgs], { env })).stdout;
    } catch {
      tracked = '';
    }
    const hasUntracked = await stashHasUntracked(runner, v.path, sha);
    if (hasUntracked) {
      const untracked = (await runner.run(v.path, ['show', '--format=', ...DIFF_FLAGS, `${sha}^3`, ...pathArgs], { env }).catch(() => ({ stdout: '' }))).stdout;
      patch = tracked + untracked;
    } else {
      patch = tracked;
    }
    sourceLabel = `Stash ${sha.slice(0, 7)}${pathFilter ? ` · ${pathFilter}` : ''}`;
  }

  const files: FileDiff[] = parseUnifiedDiff(patch);
  return { files, sourceLabel, binaryFiles: files.filter((f) => f.isBinary).map((f) => f.path) };
}

export async function getFileAtRevision(runner: GitRunner, repoPath: string, rev: string, relPath: string): Promise<CommitFileVersion> {
  const v = await validateRepo(runner, repoPath);
  resolveRepoPath(v.path, relPath);
  const spec = `${rev}:${relPath.replace(/\\/g, '/')}`;
  const out = (await runner.run(v.path, ['show', spec], { env: { GIT_OPTIONAL_LOCKS: '0' } })).stdout;
  const isBinary = out.includes('\u0000');
  return { sha: rev, path: relPath, content: isBinary ? '' : out, isBinary };
}

export async function getFileHistory(runner: GitRunner, repoPath: string, relPath: string, limit = 100): Promise<FileHistoryEntry[]> {
  const v = await validateRepo(runner, repoPath);
  resolveRepoPath(v.path, relPath);
  const out = (await runner.run(v.path, ['log', '--follow', `-n`, String(Math.max(1, limit)), '--format=%H%x1f%an%x1f%ae%x1f%aI%x1f%s%x1e', '--', relPath], { env: { GIT_OPTIONAL_LOCKS: '0' } })).stdout;
  const entries: FileHistoryEntry[] = [];
  for (const rec of out.split('\x1e')) {
    const t = rec.replace(/^\n+/, '').trim();
    if (!t) continue;
    const f = t.split('\x1f');
    if (f.length < 5) continue;
    entries.push({ sha: f[0], authorName: f[1], authorEmail: f[2], date: f[3], subject: f.slice(4).join('\x1f') });
  }
  return entries;
}

export function parseBlamePorcelain(stdout: string): BlameLine[] {
  const out: BlameLine[] = [];
  let cur: Partial<BlameLine> | null = null;
  for (const raw of stdout.split(/\r?\n/)) {
    if (/^[0-9a-f]{40} \d+ \d+( \d+)?$/.test(raw)) {
      const parts = raw.split(' ');
      const sha = parts[0];
      if (cur && cur.line !== undefined && cur.content !== undefined) out.push(cur as BlameLine);
      cur = { sha, line: Number(parts[2]), author: '', authorMail: '', authorTime: '', summary: '', content: '' };
      continue;
    }
    if (!cur) continue;
    if (raw.startsWith('\t')) {
      cur.content = raw.slice(1);
      out.push(cur as BlameLine);
      cur = null;
    } else if (raw.startsWith('author-mail ')) cur.authorMail = raw.slice(12).replace(/[<>]/g, '');
    else if (raw.startsWith('author-time ')) {
      const ts = Number(raw.slice(12)) * 1000;
      cur.authorTime = Number.isFinite(ts) ? new Date(ts).toISOString() : '';
    } else if (raw.startsWith('author ')) cur.author = raw.slice(7);
    else if (raw.startsWith('summary ')) cur.summary = raw.slice(8);
    else if (raw.startsWith('previous ')) {
      const p = raw.slice(9).split(' ');
      cur.previousSha = p[0];
      cur.previousFile = p.slice(1).join(' ');
    }
  }
  if (cur && (cur as BlameLine).line !== undefined && (cur as BlameLine).content !== undefined) out.push(cur as BlameLine);
  return out;
}

export async function getBlame(runner: GitRunner, repoPath: string, relPath: string, rev?: string): Promise<BlameLine[]> {
  const v = await validateRepo(runner, repoPath);
  resolveRepoPath(v.path, relPath);
  const args = ['blame', '--line-porcelain', '-M'];
  if (rev) args.push(rev);
  args.push('--', relPath);
  const out = (await runner.run(v.path, args, { env: { GIT_OPTIONAL_LOCKS: '0' }, timeoutMs: 120000 })).stdout;
  return parseBlamePorcelain(out);
}

export async function getReflog(runner: GitRunner, repoPath: string, limit = 100): Promise<ReflogEntry[]> {
  const v = await validateRepo(runner, repoPath);
  const out = (await runner.run(v.path, ['reflog', `-n`, String(Math.max(1, limit)), '--format=%H%x1f%gd%x1f%gs%x1f%aI'], { env: { GIT_OPTIONAL_LOCKS: '0' } })).stdout;
  const entries: ReflogEntry[] = [];
  let idx = 0;
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [sha, selector, gs, date] = line.split('\x1f');
    const [action, ...rest] = (gs ?? '').split(': ');
    entries.push({ index: idx, sha, selector, action: action ?? '', message: rest.join(': '), date: date ?? '' });
    idx += 1;
  }
  return entries;
}

export async function compareRefs(runner: GitRunner, repoPath: string, from: string, to: string): Promise<{ commits: import('../../shared/types').GraphCommit[]; files: FileDiff[] }> {
  const v = await validateRepo(runner, repoPath);
  const env = { GIT_OPTIONAL_LOCKS: '0' };
  const logOut = (await runner.run(v.path, ['log', '-z', '--topo-order', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%ce%x1f%cI%x1f%s%x1f%b%x1f%G?', `${from}..${to}`], { env })).stdout;
  const commits = parseCommitLog(logOut);
  let diffOut = '';
  try {
    diffOut = (await runner.run(v.path, ['diff', ...DIFF_FLAGS, `${from}...${to}`], { env })).stdout;
  } catch {
    diffOut = '';
  }
  if (!diffOut.trim()) {
    diffOut = (await runner.run(v.path, ['diff', ...DIFF_FLAGS, from, to], { env })).stdout;
  }
  return { commits, files: parseUnifiedDiff(diffOut) };
}

export { getCommitDetails, languageFromPath };
