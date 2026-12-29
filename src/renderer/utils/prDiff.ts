export interface PrDiffLine {
  kind: 'add' | 'del' | 'ctx' | 'meta';
  content: string;
  oldLine?: number;
  newLine?: number;
}

export interface PrDiffHunk {
  header: string;
  oldStart: number;
  newStart: number;
  lines: PrDiffLine[];
}

export function parsePrPatch(patch: string | undefined | null): PrDiffHunk[] {
  if (!patch) return [];
  const hunks: PrDiffHunk[] = [];
  let current: PrDiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;
  for (const rawLine of patch.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (header) {
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      current = { header: line, oldStart: oldLine, newStart: newLine, lines: [] };
      hunks.push(current);
      continue;
    }
    if (!current) {
      if (!line.startsWith('---') && !line.startsWith('+++') && !line.startsWith('diff ') && !line.startsWith('index ')) {
        current = { header: '', oldStart: 1, newStart: 1, lines: [] };
        hunks.push(current);
      } else {
        continue;
      }
    }
    if (line.startsWith('\\')) {
      current.lines.push({ kind: 'meta', content: line });
    } else if (line.startsWith('+')) {
      current.lines.push({ kind: 'add', content: line.slice(1), newLine });
      newLine += 1;
    } else if (line.startsWith('-')) {
      current.lines.push({ kind: 'del', content: line.slice(1), oldLine });
      oldLine += 1;
    } else if (line.startsWith(' ')) {
      current.lines.push({ kind: 'ctx', content: line.slice(1), oldLine, newLine });
      oldLine += 1;
      newLine += 1;
    } else if (line.length > 0) {
      // Patch without a leading marker: treat as context.
      current.lines.push({ kind: 'ctx', content: line, oldLine, newLine });
      oldLine += 1;
      newLine += 1;
    }
  }
  return hunks;
}
