import { describe, expect, it } from 'vitest';
import { buildSideBySide, hashColor, layoutGraph, markHead } from '../../src/shared/graph';
import { buildAddedFileDiff, buildPartialPatch, parseUnifiedDiff, unquoteGitPath } from '../../src/shared/diff';
import { parseConflictMarkers, resolveSegment, serializeSegments, unresolvedCount } from '../../src/shared/conflict';
import { parsePorcelainV2, parseTrack } from '../../src/main/git/repository';
import { parseBlamePorcelain } from '../../src/main/git/diff';

describe('graph layout', () => {
  it('lays out linear history on one lane', () => {
    const commits = [
      { sha: 'c3', parents: ['c2'] },
      { sha: 'c2', parents: ['c1'] },
      { sha: 'c1', parents: [] },
    ];
    const layout = layoutGraph(commits);
    expect(layout.rows.map((r) => r.lane)).toEqual([0, 0, 0]);
    expect(layout.laneCount).toBe(1);
    expect(layout.rows.map((r) => r.colorIndex)).toEqual([hashColor('c3'), hashColor('c3'), hashColor('c3')]);
    expect(layout.edges).toHaveLength(2);
    expect(layout.edges.every((e) => e.fromLane === 0 && e.toLane === 0)).toBe(true);
  });

  it('places merge parents on separate lanes and converges again', () => {
    const commits = [
      { sha: 'M', parents: ['A', 'B'] },
      { sha: 'A', parents: ['C'] },
      { sha: 'B', parents: ['C'] },
      { sha: 'C', parents: [] },
    ];
    const layout = layoutGraph(commits);
    expect(layout.rows.map((r) => r.lane)).toEqual([0, 0, 1, 0]);
    expect(layout.laneCount).toBe(2);
    const mergeEdge = layout.edges.find((e) => e.fromRow === 0 && e.toRow === 2);
    expect(mergeEdge).toMatchObject({ fromLane: 0, toLane: 1, kind: 'merge' });
    const convergeEdge = layout.edges.find((e) => e.fromRow === 2 && e.toRow === 3);
    expect(convergeEdge).toMatchObject({ fromLane: 1, toLane: 0, kind: 'merge' });
    expect(layout.rows[0].isMerge).toBe(true);
    expect(layout.rows[0].colorIndex).toBe(layout.rows[1].colorIndex);
  });

  it('merges duplicate expectations of the same commit into the existing lane', () => {
    // Two independent tips A and B both parent D, then D continues to E.
    const commits = [
      { sha: 'A', parents: ['D'] },
      { sha: 'B', parents: ['D'] },
      { sha: 'D', parents: ['E'] },
      { sha: 'E', parents: [] },
    ];
    const layout = layoutGraph(commits);
    expect(layout.rows.map((r) => r.lane)).toEqual([0, 1, 0, 0]);
    expect(layout.laneCount).toBe(2);
    // B's edge bends from lane 1 into the lane already reserved for D.
    const bEdge = layout.edges.find((e) => e.fromRow === 1 && e.toRow === 2);
    expect(bEdge).toMatchObject({ fromLane: 1, toLane: 0, kind: 'merge' });
    expect(layout.rows[2].extraLanes).toEqual([]);
    expect(layout.rows[3].lane).toBe(0);
  });

  it('respects refs for initial colors and stash/head markers', () => {
    const commits = [
      { sha: 's1', parents: ['h'], decorations: [{ type: 'local' as const, name: 'main', fullName: 'refs/heads/main', colorSeed: 'main' }] },
      { sha: 'h', parents: [], decorations: [{ type: 'stash' as const, name: 'stash@{0}', fullName: 'refs/stash', colorSeed: 'stash' }], isStash: true },
    ];
    const layout = markHead(layoutGraph(commits), 'h');
    expect(layout.rows[0].colorIndex).toBe(hashColor('main'));
    expect(layout.bySha.h.isStash).toBe(true);
    expect(layout.bySha.h.isHead).toBe(true);
    expect(layout.wipEdgeToRow).toBe(1);
    expect(layout.headLane).toBe(0);
  });

  it('pairs deletions and additions for side-by-side rows', () => {
    const rows = buildSideBySide([
      { kind: 'context', content: 'same', oldLine: 1, newLine: 1 },
      { kind: 'del', content: 'old1', oldLine: 2, newLine: null },
      { kind: 'del', content: 'old2', oldLine: 3, newLine: null },
      { kind: 'add', content: 'new1', oldLine: null, newLine: 2 },
      { kind: 'context', content: 'end', oldLine: 4, newLine: 3 },
    ]);
    expect(rows).toHaveLength(4);
    expect(rows[1].left?.content).toBe('old1');
    expect(rows[1].right?.content).toBe('new1');
    expect(rows[2].left?.content).toBe('old2');
    expect(rows[2].right?.kind).toBe('empty');
    expect(rows[3].right?.line).toBe(3);
  });
});

const SAMPLE_DIFF = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,4 +1,4 @@
 const a = 1;
-const b = 2;
+const b = 3;
 const c = 3;
 export { a, b, c };
@@ -10,2 +10,3 @@ function tail() {
 return 1;
+return 2;
 }

diff --git a/new.txt b/new.txt
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/new.txt
@@ -0,0 +1,2 @@
+hello
+world
diff --git a/old.bin b/new.bin
similarity index 80%
rename from old.bin
rename to new.bin
index 4444444..5555555 100644
Binary files a/old.bin and b/new.bin differ
`;

describe('unified diff parsing and patch building', () => {
  it('unquotes Git quoted paths', () => {
    expect(unquoteGitPath('"b/caf\\303\\251 file.txt"')).toBe('b/café file.txt');
    expect(unquoteGitPath('b/plain path.txt')).toBe('b/plain path.txt');
  });

  it('parses multiple files, hunks, line numbers, binaries and renames', () => {
    const files = parseUnifiedDiff(SAMPLE_DIFF);
    expect(files).toHaveLength(3);
    const app = files[0];
    expect(app.path).toBe('src/app.ts');
    expect(app.hunks).toHaveLength(2);
    expect(app.additions).toBe(2);
    expect(app.deletions).toBe(1);
    const h0 = app.hunks[0];
    expect(h0.lines.map((l) => [l.kind, l.content, l.oldLine, l.newLine])).toEqual([
      ['context', 'const a = 1;', 1, 1],
      ['del', 'const b = 2;', 2, null],
      ['add', 'const b = 3;', null, 2],
      ['context', 'const c = 3;', 3, 3],
      ['context', 'export { a, b, c };', 4, 4],
    ]);
    expect(files[1].status).toBe('added');
    expect(files[1].newPath).toBe('new.txt');
    expect(files[1].hunks[0].lines.map((l) => l.content)).toEqual(['hello', 'world']);
    expect(files[2].status).toBe('binary');
    expect(files[2].isBinary).toBe(true);
    expect(files[2].oldPath).toBe('old.bin');
    expect(files[2].newPath).toBe('new.bin');
    expect(files[2].similarity).toBe(80);
  });

  it('builds a patch for only the selected lines of a hunk', () => {
    const app = parseUnifiedDiff(SAMPLE_DIFF)[0];
    // Select only the deletion of b=2, not the addition of b=3.
    const delIdx = app.hunks[0].lines.findIndex((l) => l.kind === 'del');
    const patch = buildPartialPatch(app, 0, [delIdx]);
    expect(patch).toContain('@@ -1,4 +1,3 @@');
    expect(patch).toContain('-const b = 2;');
    expect(patch).not.toContain('+const b = 3;');
    expect(patch).not.toContain('@@ -10,2');
    expect(patch).toContain('--- a/src/app.ts');
    expect(patch).toContain('+++ b/src/app.ts');
  });

  it('builds a full hunk patch when no line selection is given', () => {
    const app = parseUnifiedDiff(SAMPLE_DIFF)[0];
    const patch = buildPartialPatch(app, 1);
    expect(patch).toContain('@@ -10,2 +10,3 @@ function tail() {');
    expect(patch).toContain('+return 2;');
    expect(patch).not.toContain('const b = 3');
  });

  it('creates a synthetic added-file diff', () => {
    const fd = buildAddedFileDiff('docs/note.txt', 'one\ntwo\n');
    expect(fd.status).toBe('added');
    expect(fd.additions).toBe(2);
    const patch = buildPartialPatch(fd, 0, [1]);
    expect(patch).toContain('new file mode 100644');
    expect(patch).toContain('+two');
    expect(patch).not.toContain('+one');
  });
});

describe('conflict marker parsing', () => {
  const conflicted = `# Title
<<<<<<< HEAD
current line
same
||||||| base
base line
same
=======
incoming line
same
>>>>>>> feature
footer
`;

  it('parses diff3 conflicts and resolves each choice', () => {
    const parsed = parseConflictMarkers(conflicted);
    expect(parsed.conflictCount).toBe(1);
    expect(unresolvedCount(parsed.segments)).toBe(1);
    const seg = parsed.segments.find((s) => s.type === 'conflict')!;
    expect(seg.ours).toEqual(['current line', 'same']);
    expect(seg.base).toEqual(['base line', 'same']);
    expect(seg.theirs).toEqual(['incoming line', 'same']);
    const both = resolveSegment(seg, 'both');
    expect(both.resolved).toEqual(['current line', 'same', 'incoming line', 'same']);
    const text = serializeSegments([resolveSegment(seg, 'theirs')]);
    expect(text).toBe('incoming line\nsame\n');
  });

  it('keeps unresolved conflicts as markers when serializing', () => {
    const parsed = parseConflictMarkers(conflicted);
    const text = serializeSegments(parsed.segments);
    expect(text).toContain('<<<<<<< OURS');
    expect(text).toContain('>>>>>>> THEIRS');
  });
});

describe('Git porcelain / status parsers', () => {
  it('parses branch, ahead/behind, tracked, renamed, conflicted and untracked entries', () => {
    const out = [
      '# branch.oid 1234567890abcdef1234567890abcdef12345678',
      '# branch.head feature/demo',
      '# branch.upstream origin/feature/demo',
      '# branch.ab +2 -1',
      '1 .M N... 100644 100644 100644 aaa bbb src/app.ts',
      '1 A. N... 000000 100644 100644 000 ccc new file.txt',
      '2 R. N... 100644 100644 100644 ddd eee R100 new name.ts',
      'old name.ts',
      'u UU N... 100644 100644 100644 100644 fff ggg hhh conflict.txt',
      '? untracked/',
      '',
    ].join('\0');
    const parsed = parsePorcelainV2(out);
    expect(parsed.head).toMatchObject({ type: 'branch', branch: 'feature/demo', upstream: 'origin/feature/demo', ahead: 2, behind: 1 });
    expect(parsed.files).toHaveLength(5);
    expect(parsed.files.find((f) => f.path === 'src/app.ts')).toMatchObject({ kind: 'modified', staged: false, unstaged: true });
    expect(parsed.files.find((f) => f.path === 'new file.txt')).toMatchObject({ kind: 'added', staged: true, unstaged: false });
    expect(parsed.files.find((f) => f.path === 'new name.ts')).toMatchObject({ kind: 'renamed', origPath: 'old name.ts', staged: true });
    expect(parsed.files.find((f) => f.path === 'conflict.txt')).toMatchObject({ kind: 'conflicted', conflicted: true });
    expect(parsed.files.find((f) => f.path === 'untracked/')).toMatchObject({ kind: 'untracked', unstaged: true });
  });

  it('parses detached and unborn heads', () => {
    const detached = parsePorcelainV2('# branch.oid abcdef1234567890\0# branch.head (detached)\0');
    expect(detached.head).toMatchObject({ type: 'detached', sha: 'abcdef1234567890' });
    const unborn = parsePorcelainV2('# branch.oid (initial)\0# branch.head main\0');
    expect(unborn.head).toMatchObject({ type: 'unborn', branch: 'main' });
  });

  it('parses upstream track strings', () => {
    expect(parseTrack('ahead 3, behind 1')).toEqual({ ahead: 3, behind: 1, gone: false });
    expect(parseTrack('gone')).toEqual({ ahead: 0, behind: 0, gone: true });
  });

  it('parses blame porcelain lines', () => {
    const sha = 'a'.repeat(40);
    const blame = `${sha} 1 1 1\nauthor Ada Lovelace\nauthor-mail <ada@example.test>\nauthor-time 1700000000\nsummary initial\nfilename file.txt\n\tfirst line\n${sha} 2 2\n\tsecond line\n`;
    const lines = parseBlamePorcelain(blame);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ line: 1, author: 'Ada Lovelace', authorMail: 'ada@example.test', content: 'first line' });
    expect(lines[1]).toMatchObject({ line: 2, content: 'second line' });
  });
});
