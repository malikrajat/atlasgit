// Unified-diff parser and partial-patch builder. Pure, unit-testable.
import type { DiffHunk, DiffLine, FileDiff } from './types';

function stripCr(s: string): string {
  return s.endsWith('\r') ? s.slice(0, -1) : s;
}

/** Decode a C-style quoted Git path (e.g. "b/caf\303\251.txt"). */
export function unquoteGitPath(input: string): string {
  const s = stripCr(input.trim());
  if (!(s.startsWith('"') && s.endsWith('"'))) return s;
  const body = s.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch !== '\\') {
      const encoded = new TextEncoder().encode(ch);
      bytes.push(...encoded);
      continue;
    }
    i += 1;
    const next = body[i];
    if (next === undefined) break;
    if (/[0-7]/.test(next)) {
      const oct = body.slice(i, i + 3);
      bytes.push(parseInt(oct, 8));
      i += 2;
    } else {
      const map: Record<string, number> = { n: 10, t: 9, r: 13, b: 8, f: 12, v: 11, a: 7, '\\': 92, '"': 34 };
      bytes.push(map[next] ?? next.charCodeAt(0));
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function stripPrefix(path: string, prefix: 'a/' | 'b/'): string {
  const p = unquoteGitPath(path);
  return p.startsWith(prefix) ? p.slice(2) : p;
}

function pathFromHeader(raw: string, prefix: 'a/' | 'b/'): string | null {
  const rest = raw.slice(4).trim();
  if (!rest || rest === '/dev/null') return null;
  // Header may be quoted; otherwise the whole remainder (spaces allowed) is the path.
  return stripPrefix(rest, prefix);
}

function parseHunkHeader(line: string): { oldStart: number; oldLines: number; newStart: number; newLines: number; section: string } | null {
  const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(stripCr(line));
  if (!m) return null;
  return {
    oldStart: Number(m[1]),
    oldLines: m[2] === undefined ? 1 : Number(m[2]),
    newStart: Number(m[3]),
    newLines: m[4] === undefined ? 1 : Number(m[4]),
    section: (m[5] ?? '').trim(),
  };
}

/** Parse `git diff` unified output (multiple files) into structured diffs. */
export function parseUnifiedDiff(diffText: string): FileDiff[] {
  const files: FileDiff[] = [];
  if (!diffText) return files;
  const lines = diffText.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  const state: { current: FileDiff | null } = { current: null };
  let hunk: DiffHunk | null = null;
  let inHunks = false;
  let oldLine = 0;
  let newLine = 0;
  let diffGitOld = '';
  let diffGitNew = '';
  let renameFrom = '';
  let renameTo = '';
  let copyFrom = '';
  let copyTo = '';

  const finish = (): void => {
    if (!state.current) return;
    if (!state.current.oldPath && !state.current.newPath) {
      state.current.oldPath = diffGitOld;
      state.current.newPath = diffGitNew;
    }
    if (state.current.oldPath === state.current.newPath) state.current.path = state.current.newPath;
    else state.current.path = state.current.newPath || state.current.oldPath;
    if (state.current.isBinary) state.current.status = 'binary';
    else if (state.current.status === 'modified' && state.current.oldPath === '' && state.current.newPath) state.current.status = 'added';
    else if (state.current.status === 'modified' && state.current.newPath === '' && state.current.oldPath) state.current.status = 'deleted';
    state.current.oldPath = state.current.oldPath || state.current.path;
    state.current.newPath = state.current.newPath || state.current.path;
    if (state.current.status === 'renamed' && !state.current.path) state.current.path = state.current.newPath || renameTo || state.current.oldPath;
    files.push(state.current);
    state.current = null;
    hunk = null;
    inHunks = false;
    diffGitOld = '';
    diffGitNew = '';
    renameFrom = '';
    renameTo = '';
    copyFrom = '';
    copyTo = '';
  };

  const startNew = (firstLine: string): void => {
    finish();
    state.current = {
      oldPath: '',
      newPath: '',
      path: '',
      status: 'modified',
      isBinary: false,
      rawHeaders: [firstLine],
      hunks: [],
      additions: 0,
      deletions: 0,
    };
    const m = /^diff --git (.+)$/.exec(stripCr(firstLine));
    if (m) {
      // Best-effort fallback split; ---/+++/rename headers override this later.
      const body = m[1];
      const quoted = /^("(?:[^"\\]|\\.)*"|\S+) ("(?:[^"\\]|\\.)*"|\S+)$/.exec(body);
      if (quoted) {
        diffGitOld = stripPrefix(quoted[1], 'a/');
        diffGitNew = stripPrefix(quoted[2], 'b/');
      } else {
        const mid = body.indexOf(' b/');
        if (mid > 0) {
          diffGitOld = stripPrefix(body.slice(0, mid), 'a/');
          diffGitNew = stripPrefix(body.slice(mid + 1), 'b/');
        }
      }
    }
  };

  for (const rawLine of lines) {
    if (rawLine.startsWith('diff --git ')) {
      startNew(rawLine);
      continue;
    }
    if (!state.current) continue;
    const line = stripCr(rawLine);

    if (!inHunks) {
      if (line.startsWith('@@')) {
        const parsed = parseHunkHeader(line);
        if (!parsed) continue;
        inHunks = true;
        oldLine = parsed.oldStart;
        newLine = parsed.newStart;
        hunk = {
          index: state.current.hunks.length,
          header: line,
          oldStart: parsed.oldStart,
          oldLines: parsed.oldLines,
          newStart: parsed.newStart,
          newLines: parsed.newLines,
          section: parsed.section,
          lines: [],
        };
        state.current.hunks.push(hunk);
        continue;
      }
      state.current.rawHeaders.push(rawLine);
      if (line.startsWith('new file mode ')) {
        state.current.status = 'added';
        state.current.newMode = line.slice('new file mode '.length).trim();
      } else if (line.startsWith('deleted file mode ')) {
        state.current.status = 'deleted';
        state.current.oldMode = line.slice('deleted file mode '.length).trim();
      } else if (line.startsWith('old mode ')) {
        state.current.oldMode = line.slice('old mode '.length).trim();
        if (state.current.status === 'modified') state.current.status = 'mode';
      } else if (line.startsWith('new mode ')) {
        state.current.newMode = line.slice('new mode '.length).trim();
        if (state.current.status === 'modified') state.current.status = 'mode';
      } else if (line.startsWith('similarity index ')) {
        state.current.similarity = parseInt(line.slice('similarity index '.length), 10);
      } else if (line.startsWith('rename from ')) {
        renameFrom = unquoteGitPath(line.slice('rename from '.length));
        state.current.status = 'renamed';
      } else if (line.startsWith('rename to ')) {
        renameTo = unquoteGitPath(line.slice('rename to '.length));
        state.current.status = 'renamed';
      } else if (line.startsWith('copy from ')) {
        copyFrom = unquoteGitPath(line.slice('copy from '.length));
        state.current.status = 'copied';
      } else if (line.startsWith('copy to ')) {
        copyTo = unquoteGitPath(line.slice('copy to '.length));
        state.current.status = 'copied';
      } else if (line.startsWith('--- ')) {
        const p = pathFromHeader(line, 'a/');
        if (p === null) state.current.oldPath = '';
        else state.current.oldPath = p;
      } else if (line.startsWith('+++ ')) {
        const p = pathFromHeader(line, 'b/');
        if (p === null) state.current.newPath = '';
        else state.current.newPath = p;
      } else if (line.startsWith('Binary files ') && line.endsWith(' differ')) {
        state.current.isBinary = true;
        const m = /^Binary files (.+) and (.+) differ$/.exec(line);
        if (m) {
          if (m[1] !== '/dev/null') state.current.oldPath = state.current.oldPath || stripPrefix(m[1], 'a/');
          if (m[2] !== '/dev/null') state.current.newPath = state.current.newPath || stripPrefix(m[2], 'b/');
        }
      } else if (line === 'GIT binary patch') {
        state.current.isBinary = true;
      }
      if (renameFrom || renameTo) {
        state.current.oldPath = renameFrom || state.current.oldPath;
        state.current.newPath = renameTo || state.current.newPath;
      }
      if (copyFrom || copyTo) {
        state.current.oldPath = copyFrom || state.current.oldPath;
        state.current.newPath = copyTo || state.current.newPath;
      }
      continue;
    }

    // Inside a hunk.
    if (line.startsWith('@@')) {
      const parsed = parseHunkHeader(line);
      if (!parsed) continue;
      oldLine = parsed.oldStart;
      newLine = parsed.newStart;
      hunk = {
        index: state.current.hunks.length,
        header: line,
        oldStart: parsed.oldStart,
        oldLines: parsed.oldLines,
        newStart: parsed.newStart,
        newLines: parsed.newLines,
        section: parsed.section,
        lines: [],
      };
      state.current.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (line.startsWith('diff --git ')) {
      startNew(rawLine);
      continue;
    }
    if (line.startsWith('\\')) {
      hunk.lines.push({ kind: 'noeol', content: line, oldLine: null, newLine: null, hunkIndex: hunk.index, lineIndex: hunk.lines.length });
      continue;
    }
    if (line === '') {
      // A blank line terminates a hunk (unified diff context lines always carry a leading space).
      inHunks = false;
      hunk = null;
      continue;
    }
    const marker = line[0];
    const content = rawLine.slice(1); // preserve trailing CR for patch fidelity
    if (marker === ' ') {
      hunk.lines.push({ kind: 'context', content, oldLine, newLine, hunkIndex: hunk.index, lineIndex: hunk.lines.length });
      oldLine += 1;
      newLine += 1;
    } else if (marker === '-') {
      hunk.lines.push({ kind: 'del', content, oldLine, newLine: null, hunkIndex: hunk.index, lineIndex: hunk.lines.length });
      state.current.deletions += 1;
      oldLine += 1;
    } else if (marker === '+') {
      hunk.lines.push({ kind: 'add', content, oldLine: null, newLine, hunkIndex: hunk.index, lineIndex: hunk.lines.length });
      state.current.additions += 1;
      newLine += 1;
    } else {
      // Unexpected trailer (e.g. "-- " signature). Stop treating this as hunk data.
      inHunks = false;
    }
  }
  finish();
  return files.filter((f) => f.path || f.oldPath || f.newPath);
}

export interface PatchHunkSelection {
  hunkIndex: number;
  /** Indices into hunk.lines of changed lines to include; undefined means the whole hunk. */
  lineIndices?: number[];
}

/**
 * Build a patch containing selected hunks/lines from a parsed file diff.
 * When lineIndices is undefined for a hunk, all its changes are kept.
 * `reverse` describes how the patch will be applied: false = forward to the old side (staging),
 * true = reverse-applied to the new side (unstaging/discarding). Unselected lines that remain on
 * the target side are converted into context lines so partial patches always apply cleanly.
 */
export function buildPatchForHunks(file: FileDiff, selections: PatchHunkSelection[], options: { reverse?: boolean } = {}): string {
  const reverse = Boolean(options.reverse);
  const out: string[] = [...file.rawHeaders];
  if (file.isBinary) {
    // Binary patches cannot be safely sliced; callers should stage the whole file instead.
    return file.hunks.length === 0 && selections.length > 0 ? out.join('\n') + '\n' : '';
  }
  for (const sel of selections) {
    const hunk = file.hunks[sel.hunkIndex];
    if (!hunk) continue;
    const selected = sel.lineIndices === undefined ? null : new Set(sel.lineIndices);
    let oldCount = 0;
    let newCount = 0;
    let keptChanges = 0;
    const kept: string[] = [];
    let previousKept = false;
    for (const dl of hunk.lines) {
      if (dl.kind === 'context') {
        kept.push(' ' + dl.content);
        oldCount += 1;
        newCount += 1;
        previousKept = true;
      } else if (dl.kind === 'noeol') {
        if (previousKept) kept.push('\\ No newline at end of file');
      } else {
        const include = selected === null || selected.has(dl.lineIndex);
        if (!include) {
          if (selected !== null) {
            if (reverse && dl.kind === 'add') {
              // This addition already exists on the target (new) side; it must remain as context.
              kept.push(' ' + dl.content);
              oldCount += 1;
              newCount += 1;
              previousKept = true;
            } else if (!reverse && dl.kind === 'del') {
              // This deletion is not being applied yet, so the line remains on the old side as context.
              kept.push(' ' + dl.content);
              oldCount += 1;
              newCount += 1;
              previousKept = true;
            } else {
              previousKept = false;
            }
          } else {
            previousKept = false;
          }
          continue;
        }
        kept.push((dl.kind === 'add' ? '+' : '-') + dl.content);
        if (dl.kind === 'add') newCount += 1;
        else oldCount += 1;
        keptChanges += 1;
        previousKept = true;
      }
    }
    if (selected !== null && keptChanges === 0) continue;
    const section = hunk.section ? ` ${hunk.section}` : '';
    out.push(`@@ -${hunk.oldStart},${oldCount} +${hunk.newStart},${newCount} @@${section}`);
    out.push(...kept);
  }
  return out.join('\n') + '\n';
}

export function buildPartialPatch(file: FileDiff, hunkIndex: number, lineIndices?: number[], reverse = false): string {
  return buildPatchForHunks(file, [{ hunkIndex, lineIndices }], { reverse });
}

/** Build a synthetic FileDiff for an untracked file from its text content. */
export function buildAddedFileDiff(path: string, content: string): FileDiff {
  const normalized = content.replace(/\r\n/g, '\n');
  const hasTrailingNewline = normalized.endsWith('\n');
  const body = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  const contentLines = body === '' && !hasTrailingNewline ? [] : body.split('\n');
  const lines: DiffLine[] = contentLines.map((c, i) => ({
    kind: 'add',
    content: c,
    oldLine: null,
    newLine: i + 1,
    hunkIndex: 0,
    lineIndex: i,
  }));
  if (!hasTrailingNewline && lines.length > 0) {
    lines.push({ kind: 'noeol', content: '\\ No newline at end of file', oldLine: null, newLine: null, hunkIndex: 0, lineIndex: lines.length });
  }
  const rawHeaders = [
    `diff --git a/${path} b/${path}`,
    'new file mode 100644',
    'index 0000000..0000000',
    '--- /dev/null',
    `+++ b/${path}`,
  ];
  const hunks: DiffHunk[] =
    lines.length > 0
      ? [{
          index: 0,
          header: `@@ -0,0 +1,${lines.length} @@`,
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: lines.filter((l) => l.kind === 'add').length,
          section: '',
          lines,
        }]
      : [];
  return {
    oldPath: '',
    newPath: path,
    path,
    status: 'added',
    isBinary: false,
    rawHeaders,
    hunks,
    additions: lines.filter((l) => l.kind === 'add').length,
    deletions: 0,
  };
}

/** Strip a trailing CR for display. */
export function displayLine(content: string): string {
  return content.endsWith('\r') ? content.slice(0, -1) : content;
}
