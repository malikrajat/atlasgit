// Conflict-marker parsing and resolution helpers shared by conflict editor and tests.
import type { ConflictChoice, ConflictSegment } from './types';

export interface ParsedConflicts {
  segments: ConflictSegment[];
  conflictCount: number;
  hasMarkers: boolean;
}

/** Parse a working-tree file containing 2-way or diff3 conflict markers. */
export function parseConflictMarkers(text: string): ParsedConflicts {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  // A trailing newline yields one empty sentinel that we must not duplicate.
  const hadTrailing = text.endsWith('\n');
  if (hadTrailing) lines.pop();

  const segments: ConflictSegment[] = [];
  let common: string[] = [];
  let i = 0;
  let conflictCount = 0;

  const flushCommon = (): void => {
    if (common.length > 0) {
      segments.push({ type: 'common', lines: common });
      common = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];
    if (/^<{7}(\s|$)/.test(line)) {
      flushCommon();
      const ours: string[] = [];
      const base: string[] = [];
      const theirs: string[] = [];
      let mode: 'ours' | 'base' | 'theirs' = 'ours';
      i += 1;
      let closed = false;
      while (i < lines.length) {
        const l = lines[i];
        if (mode === 'ours' && /^\|{7}(\s|$)/.test(l)) {
          mode = 'base';
          i += 1;
          continue;
        }
        if (mode !== 'theirs' && /^={7}$/.test(l)) {
          mode = 'theirs';
          i += 1;
          continue;
        }
        if (/^>{7}(\s|$)/.test(l)) {
          closed = true;
          i += 1;
          break;
        }
        if (mode === 'ours') ours.push(l);
        else if (mode === 'base') base.push(l);
        else theirs.push(l);
        i += 1;
      }
      if (!closed) {
        // Unterminated marker: treat literally to avoid destroying user content.
        common.push(line, ...ours, ...base, ...theirs);
        continue;
      }
      conflictCount += 1;
      segments.push({ type: 'conflict', lines: ours, ours, theirs, base });
      continue;
    }
    common.push(line);
    i += 1;
  }
  flushCommon();
  return { segments, conflictCount, hasMarkers: conflictCount > 0 || text.includes('\n<<<<<<<') || text.startsWith('<<<<<<<') };
}

export function linesForChoice(seg: ConflictSegment, choice: ConflictChoice | 'both-reverse'): string[] {
  switch (choice) {
    case 'both-reverse':
      return [...(seg.theirs ?? []), ...(seg.ours ?? [])];
    case 'ours':
      return [...(seg.ours ?? [])];
    case 'theirs':
      return [...(seg.theirs ?? [])];
    case 'both':
      return [...(seg.ours ?? []), ...(seg.theirs ?? [])];
    case 'base':
      return [...(seg.base ?? [])];
    default:
      return [...(seg.resolved ?? seg.ours ?? [])];
  }
}

export function resolveSegment(seg: ConflictSegment, choice: ConflictChoice | 'both-reverse'): ConflictSegment {
  if (seg.type !== 'conflict') return seg;
  const resolved = linesForChoice(seg, choice);
  return { ...seg, resolved, resolution: choice === 'both-reverse' ? 'both' : choice };
}

/** Render segments; unresolved conflicts retain markers so markers cannot silently leak into a commit. */
export function serializeSegments(segments: ConflictSegment[], eol = '\n'): string {
  const out: string[] = [];
  for (const seg of segments) {
    if (seg.type === 'common') {
      out.push(...seg.lines);
    } else if (seg.resolution === 'custom') {
      out.push(...(seg.resolved ?? []));
    } else if (seg.resolution) {
      out.push(...(seg.resolved ?? linesForChoice(seg, seg.resolution)));
    } else {
      out.push('<<<<<<< OURS', ...(seg.ours ?? []), '||||||| BASE', ...(seg.base ?? []), '=======', ...(seg.theirs ?? []), '>>>>>>> THEIRS');
    }
  }
  return out.length > 0 ? out.join(eol) + eol : '';
}

export function segmentsToPlainText(segments: ConflictSegment[]): string {
  const out: string[] = [];
  for (const seg of segments) {
    if (seg.type === 'common') out.push(...seg.lines);
    else out.push(...(seg.resolved ?? seg.ours ?? []));
  }
  return out.length > 0 ? out.join('\n') + '\n' : '';
}

export function unresolvedCount(segments: ConflictSegment[]): number {
  return segments.filter((s) => s.type === 'conflict' && !s.resolution).length;
}

export function countConflictMarkers(text: string): number {
  return (text.match(/^<{7}(?:\s|$)/gm) ?? []).length;
}

/** Best-effort line diff helper for highlighting changed lines inside a conflict block. */
export function changedLineFlags(lines: string[], other: string[]): boolean[] {
  const otherCounts = new Map<string, number>();
  for (const l of other) otherCounts.set(l, (otherCounts.get(l) ?? 0) + 1);
  return lines.map((l) => {
    const n = otherCounts.get(l) ?? 0;
    if (n > 0) {
      otherCounts.set(l, n - 1);
      return false;
    }
    return true;
  });
}
