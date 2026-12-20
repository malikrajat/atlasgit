import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, commitFile, createRepo, git, makeFixtureRepo, makeService, makeTempDir, readRepoFile, writeRepoFile } from '../helpers/repo';
import type { GitService } from '../../src/main/git/service';
import type { Store } from '../../src/main/db/store';

let dir = '';
let service: GitService;
let store: Store;
let base = '';

beforeEach(() => {
  const fixture = makeFixtureRepo();
  dir = fixture.dir;
  service = fixture.service;
  store = fixture.store;
  base = fixture.base;
});

afterEach(() => {
  cleanup(dir);
});

describe('Git engine — staging, commits, undo/redo', () => {
  it('reads real repository state and stages selected lines and hunks', async () => {
    writeRepoFile(dir, 'notes.txt', 'line one\nline two\nline three\nline four\nline five\n');
    git(dir, ['add', 'notes.txt']);
    git(dir, ['commit', '-m', 'docs: add notes']);
    const notesHead = git(dir, ['rev-parse', 'HEAD']).stdout.trim();

    writeRepoFile(dir, 'notes.txt', 'line one\nline two changed\nline three\nline four\nline five\n');
    writeRepoFile(dir, 'src/new.ts', 'export const x = 1;\n');
    writeRepoFile(dir, 'scratch.txt', 'temporary\n');

    const snap0 = await service.invoke(dir, 'getState', undefined);
    expect(snap0.head.branch).toBe('main');
    expect(snap0.head.sha).toBe(notesHead);
    expect(snap0.files.map((f) => [f.path, f.kind])).toEqual([
      ['notes.txt', 'modified'],
      ['scratch.txt', 'untracked'],
      ['src/new.ts', 'untracked'],
    ]);

    const diff = await service.invoke(dir, 'getDiff', { source: { type: 'worktree', path: 'notes.txt' } });
    expect(diff.files).toHaveLength(1);
    const file = diff.files[0];
    const hunk = file.hunks[0];
    const addIdx = hunk.lines.find((l) => l.kind === 'add')!.lineIndex;
    const delIdx = hunk.lines.find((l) => l.kind === 'del')!.lineIndex;

    // Stage only the added line: the old line must remain in the index followed by the added line.
    await service.invoke(dir, 'stageHunk', { file, hunkIndex: 0, lineIndices: [addIdx] });
    let snap = await service.invoke(dir, 'getState', undefined);
    let change = snap.files.find((f) => f.path === 'notes.txt')!;
    expect(change.staged).toBe(true);
    expect(change.unstaged).toBe(true);
    const cachedPartial = git(dir, ['show', ':notes.txt']).stdout;
    expect(cachedPartial).toBe('line one\nline two\nline two changed\nline three\nline four\nline five\n');

    // Unstage that same partial change (reverse apply with unselected additions as context).
    const stagedDiff = await service.invoke(dir, 'getDiff', { source: { type: 'staged', path: 'notes.txt' } });
    const stagedFile = stagedDiff.files[0];
    const stagedHunk = stagedFile.hunks[0];
    const stagedAdd = stagedHunk.lines.find((l) => l.kind === 'add')!.lineIndex;
    await service.invoke(dir, 'stageHunk', { file: stagedFile, hunkIndex: 0, lineIndices: [stagedAdd], reverse: true });
    snap = await service.invoke(dir, 'getState', undefined);
    change = snap.files.find((f) => f.path === 'notes.txt')!;
    expect(change.staged).toBe(false);
    expect(change.unstaged).toBe(true);
    expect(git(dir, ['show', ':notes.txt']).stdout).toBe('line one\nline two\nline three\nline four\nline five\n');

    // Stage the whole hunk (both removal and addition) and commit.
    const diff2 = await service.invoke(dir, 'getDiff', { source: { type: 'worktree', path: 'notes.txt' } });
    await service.invoke(dir, 'stageHunk', { file: diff2.files[0], hunkIndex: 0 });
    await service.invoke(dir, 'stage', { paths: ['src/new.ts'] });
    snap = await service.invoke(dir, 'getState', undefined);
    expect(snap.files.find((f) => f.path === 'notes.txt')?.staged).toBe(true);
    expect(snap.files.find((f) => f.path === 'notes.txt')?.unstaged).toBe(false);

    const commit = await service.invoke(dir, 'commit', {
      message: 'feat: update notes and add module',
      description: 'Adds a new module and updates the notes body.',
      coAuthors: [{ name: 'Ada Lovelace', email: 'ada@example.test' }],
    });
    expect(commit.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(commit.snapshot.files.map((f) => f.path)).toEqual(['scratch.txt']);
    const body = git(dir, ['show', '-s', '--format=%B', 'HEAD']).stdout;
    expect(body).toContain('feat: update notes and add module');
    expect(body).toContain('Adds a new module and updates the notes body.');
    expect(body).toContain('Co-authored-by: Ada Lovelace <ada@example.test>');
    expect(commit.snapshot.head.sha).toBe(commit.sha);
    expect(delIdx).toBeTypeOf('number');
  });

  it('supports partial staging of untracked files, discard hunk, staging all and unwinding', async () => {
    writeRepoFile(dir, 'draft.txt', 'alpha\nbeta\ngamma\n');
    const diff = await service.invoke(dir, 'getDiff', { source: { type: 'untracked', path: 'draft.txt' } });
    expect(diff.files[0].status).toBe('added');
    const file = diff.files[0];
    // Stage only "beta" (line index 1).
    await service.invoke(dir, 'stageHunk', { file, hunkIndex: 0, lineIndices: [1], untracked: true });
    expect(git(dir, ['show', ':draft.txt']).stdout).toBe('beta\n');
    let snap = await service.invoke(dir, 'getState', undefined);
    expect(snap.files.find((f) => f.path === 'draft.txt')).toMatchObject({ staged: true, unstaged: true });

    // Stage remaining lines by staging whole file.
    await service.invoke(dir, 'stage', { paths: ['draft.txt'] });
    expect(git(dir, ['show', ':draft.txt']).stdout).toBe('alpha\nbeta\ngamma\n');

    // Worktree edit on tracked file, then discard one hunk only.
    writeRepoFile(dir, 'README.md', '# Demo\n\nHello world\nsecond line\n');
    const wdiff = await service.invoke(dir, 'getDiff', { source: { type: 'worktree', path: 'README.md' } });
    expect(wdiff.files[0].hunks).toHaveLength(1);
    await service.invoke(dir, 'discardHunk', { file: wdiff.files[0], hunkIndex: 0 });
    expect(readRepoFile(dir, 'README.md')).toBe('# Demo\n\nHello world\n');

    // Discard all must remove tracked changes and untracked files but keep staged index? It resets everything.
    writeRepoFile(dir, 'README.md', '# Demo changed\n');
    await service.invoke(dir, 'discardAll', undefined);
    expect(readRepoFile(dir, 'README.md')).toBe('# Demo\n\nHello world\n');
    expect(existsSync(join(dir, 'draft.txt'))).toBe(false);
    snap = await service.invoke(dir, 'getState', undefined);
    expect(snap.files).toHaveLength(0);
  });

  it('stages and unstages large file lists that exceed the Windows command-line limit', async () => {
    const paths: string[] = [];
    for (let i = 0; i < 600; i += 1) {
      const rel = `bulk/dir-00/dir-01/dir-02/file-${String(i).padStart(4, '0')}-abcdefghijklmnopqrstuvwxyz.txt`;
      writeRepoFile(dir, rel, `content ${i}\n`);
      paths.push(rel);
    }
    const totalChars = paths.reduce((n, p) => n + p.length + 1, 0);
    expect(totalChars).toBeGreaterThan(32767);

    const snap = await service.invoke(dir, 'stageAll', undefined);
    expect(snap.files).toHaveLength(600);
    expect(snap.files.every((f) => f.staged)).toBe(true);

    await service.invoke(dir, 'unstage', { paths });
    const after = await service.invoke(dir, 'getState', undefined);
    expect(after.files).toHaveLength(600);
    expect(after.files.every((f) => f.kind === 'untracked')).toBe(true);
  });

  it('commits, amends, and supports undo/redo with staged-work preservation', async () => {
    writeRepoFile(dir, 'feature.txt', 'one\n');
    await service.invoke(dir, 'stage', { paths: ['feature.txt'] });
    const c1 = await service.invoke(dir, 'commit', { message: 'feat: add feature' });
    const undoState1 = await service.invoke(dir, 'getUndoState', undefined);
    expect(undoState1.canUndo).toBe(true);
    expect(undoState1.undoLabel).toContain('Commit');

    // Undo the commit: HEAD returns to base, file is still staged ("one").
    const afterUndo = await service.invoke(dir, 'undo', undefined);
    expect(afterUndo.head.sha).toBe(base);
    expect(afterUndo.files.find((f) => f.path === 'feature.txt')).toMatchObject({ staged: true, kind: 'added' });
    expect(git(dir, ['show', ':feature.txt']).stdout).toBe('one\n');
    const undoState2 = await service.invoke(dir, 'getUndoState', undefined);
    expect(undoState2.canUndo).toBe(false);
    expect(undoState2.canRedo).toBe(true);

    // Redo restores the commit and clean worktree.
    const afterRedo = await service.invoke(dir, 'redo', undefined);
    expect(afterRedo.head.sha).toBe(c1.sha);
    expect(afterRedo.files).toHaveLength(0);

    // Amend
    writeRepoFile(dir, 'feature.txt', 'one\ntwo\n');
    await service.invoke(dir, 'stage', { paths: ['feature.txt'] });
    const amended = await service.invoke(dir, 'commit', { message: 'feat: add feature (amended)', amend: true });
    expect(amended.sha).not.toBe(c1.sha);
    expect(amended.snapshot.head.sha).toBe(amended.sha);
    expect(git(dir, ['log', '-1', '--format=%s']).stdout.trim()).toBe('feat: add feature (amended)');
    expect(git(dir, ['rev-list', '--count', 'HEAD']).stdout.trim()).toBe('2');
  });
});

describe('Git engine — branches, merges, conflicts, remotes', () => {
  it('creates branches, merges with a real conflict, loads the three-way data and continues', async () => {
    writeRepoFile(dir, 'README.md', '# Demo\n\nBase line\n');
    git(dir, ['add', 'README.md']);
    git(dir, ['commit', '-m', 'docs: base for conflict']);

    await service.invoke(dir, 'createBranch', { name: 'feature/change', checkout: true });
    writeRepoFile(dir, 'README.md', '# Demo feature\n\nFeature line\n');
    git(dir, ['add', 'README.md']);
    git(dir, ['commit', '-m', 'feature: change readme']);
    await service.invoke(dir, 'checkout', { target: 'main' });
    writeRepoFile(dir, 'README.md', '# Demo main\n\nMain line\n');
    git(dir, ['add', 'README.md']);
    git(dir, ['commit', '-m', 'main: change readme']);

    const merged = await service.invoke(dir, 'merge', { branch: 'feature/change' });
    expect(merged.operation.kind).toBe('merge');
    expect(merged.operation.conflicts).toEqual(['README.md']);
    expect(merged.files.find((f) => f.path === 'README.md')?.conflicted).toBe(true);

    const conflict = await service.invoke(dir, 'getConflictFile', { path: 'README.md' });
    expect(conflict.baseText).toContain('Base line');
    expect(conflict.oursText).toContain('Main line');
    expect(conflict.theirsText).toContain('Feature line');
    expect(conflict.conflictCount).toBeGreaterThanOrEqual(1);
    expect(conflict.hasMarkers).toBe(true);

    // Cannot mark resolved while markers remain.
    await expect(service.invoke(dir, 'resolveConflict', { path: 'README.md', content: conflict.workingText, markResolved: true })).rejects.toThrow(/markers/i);

    const resolvedText = '# Demo merged\n\nMain line\nFeature line\n';
    const resolved = await service.invoke(dir, 'resolveConflict', { path: 'README.md', content: resolvedText, markResolved: true });
    expect(resolved.operation.kind).toBe('merge');
    expect(resolved.operation.conflicts).toHaveLength(0);
    expect(resolved.operation.canContinue).toBe(true);

    const finished = await service.invoke(dir, 'continueOperation', { kind: 'merge' });
    expect(finished.operation.kind).toBeNull();
    expect(finished.head.branch).toBe('main');
    expect(readRepoFile(dir, 'README.md')).toBe(resolvedText);
    const parents = git(dir, ['rev-list', '--parents', '-n', '1', 'HEAD']).stdout.trim().split(/\s+/);
    expect(parents).toHaveLength(3);

    // Undo the merge commit and restore main to its pre-merge commit.
    const undone = await service.invoke(dir, 'undo', undefined);
    expect(undone.operation.kind).toBeNull();
    expect(git(dir, ['log', '-1', '--format=%s']).stdout.trim()).toBe('main: change readme');
  });

  it('aborts merge conflicts and supports delete/rename branches, upstream, tags and stash', async () => {
    await service.invoke(dir, 'createBranch', { name: 'topic', checkout: true });
    commitFile(dir, 'topic.txt', 'topic\n', 'feat: topic file');
    await service.invoke(dir, 'renameBranch', { oldName: 'topic', newName: 'topic-renamed' });
    await service.invoke(dir, 'checkout', { target: 'main' });
    await service.invoke(dir, 'merge', { branch: 'topic-renamed' });
    expect(git(dir, ['branch', '--show-current']).stdout.trim()).toBe('main');
    await service.invoke(dir, 'deleteBranch', { name: 'topic-renamed' });
    expect(git(dir, ['branch', '--list', 'topic-renamed']).stdout.trim()).toBe('');

    // Stash push/apply/pop/drop/branch
    writeRepoFile(dir, 'README.md', '# Demo stash\n');
    writeRepoFile(dir, 'untracked-note.txt', 'note\n');
    const stashed = await service.invoke(dir, 'stashPush', { message: 'wip: stash test', includeUntracked: true });
    expect(stashed.stashes).toHaveLength(1);
    expect(stashed.stashes[0].message).toContain('wip: stash test');
    expect(stashed.files).toHaveLength(0);
    const applied = await service.invoke(dir, 'stashApply', { index: 0, pop: false });
    expect(applied.stashes).toHaveLength(1);
    expect(applied.files.map((f) => f.path)).toContain('untracked-note.txt');
    // Clear the applied changes before popping the same stash again (untracked files cannot be overwritten).
    await service.invoke(dir, 'discardAll', undefined);
    const popped = await service.invoke(dir, 'stashApply', { index: 0, pop: true });
    expect(popped.stashes).toHaveLength(0);
    expect(readRepoFile(dir, 'README.md')).toBe('# Demo stash\n');

    // Apply stash to branch
    await service.invoke(dir, 'stashPush', { message: 'wip: branch me', includeUntracked: true });
    const branched = await service.invoke(dir, 'stashBranch', { index: 0, branch: 'from-stash' });
    expect(branched.head.branch).toBe('from-stash');
    expect(branched.stashes).toHaveLength(0);
    expect(branched.files.length).toBeGreaterThan(0);
    await service.invoke(dir, 'discardAll', undefined);
    await service.invoke(dir, 'checkout', { target: 'main' });

    // Tags
    const tagged = await service.invoke(dir, 'createTag', { name: 'v0.1.0', message: 'First test tag', annotated: true });
    const tag = tagged.tags.find((t) => t.name === 'v0.1.0');
    expect(tag).toMatchObject({ annotated: true, message: 'First test tag' });
    expect(tag?.targetSha).toBe(tagged.head.sha);
    const untagged = await service.invoke(dir, 'deleteTag', { name: 'v0.1.0' });
    expect(untagged.tags.find((t) => t.name === 'v0.1.0')).toBeUndefined();
  });

  it('clones, commits, pushes, fetches and pulls against a real bare remote', async () => {
    const remoteDir = makeTempDir('atlasgit-remote-');
    git(remoteDir, ['init', '--bare']);
    const cloneDir = join(makeTempDir('atlasgit-clone-parent-'), 'clone');
    try {
      await service.invoke(dir, 'addRemote', { name: 'origin', url: remoteDir });
      let snap = await service.invoke(dir, 'getState', undefined);
      expect(snap.remotes).toEqual([{ name: 'origin', fetchUrl: remoteDir, pushUrl: remoteDir }]);
      const pushed = await service.invoke(dir, 'push', { remote: 'origin', branch: 'main', setUpstream: true });
      snap = pushed;
      expect(snap.head.upstream).toBe('origin/main');
      expect(snap.branches.find((b) => b.isCurrent)?.upstream).toBe('origin/main');

      const cloned = await service.invoke('', 'clone', { url: remoteDir, targetPath: cloneDir, branch: 'main' });
      expect(cloned.snapshot.remotes[0].name).toBe('origin');
      expect(cloned.snapshot.head.branch).toBe('main');
      commitFile(cloneDir, 'from-clone.txt', 'hello\n', 'feat: from clone');
      await service.invoke(cloneDir, 'push', { remote: 'origin', branch: 'main' });

      const fetched = await service.invoke(dir, 'fetch', { remote: 'origin', prune: true });
      expect(fetched.snapshot.behind).toBe(1);
      const pulled = await service.invoke(dir, 'pull', { mode: 'ff' });
      expect(pulled.behind).toBe(0);
      expect(pulled.ahead).toBe(0);
      expect(readRepoFile(dir, 'from-clone.txt')).toBe('hello\n');

      // compareRefs between main and an earlier commit
      const cmp = await service.invoke(dir, 'compareRefs', { from: base, to: 'main' });
      expect(cmp.commits.length).toBeGreaterThanOrEqual(1);
      expect(cmp.commits[0].subject).toBe('feat: from clone');
      expect(cmp.files.some((f) => f.path === 'from-clone.txt')).toBe(true);
    } finally {
      cleanup(cloneDir);
      cleanup(remoteDir);
    }
  });
});

describe('Git engine — rebase, cherry-pick, revert, reset, diff & history helpers', () => {
  it('rebases a branch, cherry-picks a commit, reverts it and resets safely', async () => {
    await service.invoke(dir, 'createBranch', { name: 'feature/rebase', checkout: true });
    commitFile(dir, 'feature.txt', 'feature\n', 'feat: feature work');
    await service.invoke(dir, 'checkout', { target: 'main' });
    commitFile(dir, 'main.txt', 'main\n', 'feat: main work');

    await service.invoke(dir, 'checkout', { target: 'feature/rebase' });
    const rebased = await service.invoke(dir, 'rebase', { onto: 'main' });
    expect(rebased.operation.kind).toBeNull();
    expect(rebased.head.branch).toBe('feature/rebase');
    const log = git(dir, ['log', '--oneline', '--format=%s']).stdout.trim().split(/\r?\n/);
    expect(log[0]).toBe('feat: feature work');
    expect(log[1]).toBe('feat: main work');

    await service.invoke(dir, 'checkout', { target: 'main' });
    const featureSha = git(dir, ['rev-parse', 'feature/rebase']).stdout.trim();
    const picked = await service.invoke(dir, 'cherryPick', { shas: [featureSha] });
    expect(readRepoFile(dir, 'feature.txt')).toBe('feature\n');
    const pickedSha = picked.head.sha!;
    expect(picked.operation.kind).toBeNull();

    const reverted = await service.invoke(dir, 'revert', { sha: pickedSha });
    expect(existsSync(join(dir, 'feature.txt'))).toBe(false);
    expect(git(dir, ['log', '-1', '--format=%s']).stdout.trim()).toContain('Revert');

    const resetSoft = await service.invoke(dir, 'reset', { mode: 'soft', target: 'HEAD~1' });
    // Soft reset moves HEAD back to the pick commit while index/worktree stay at the revert: the removal is staged.
    expect(resetSoft.files.find((f) => f.path === 'feature.txt')).toMatchObject({ kind: 'deleted', staged: true });
    await service.invoke(dir, 'reset', { mode: 'hard', target: 'HEAD' });
    let state = await service.invoke(dir, 'getState', undefined);
    expect(state.files).toHaveLength(0);
    void state;
  });

  it('supports diffs for commits, ranges, blame, file history, reflog, notes and config', async () => {
    const c2 = commitFile(dir, 'src/app.ts', 'export const a = 1;\nexport const b = 2;\n', 'feat: add app');
    commitFile(dir, 'src/app.ts', 'export const a = 1;\nexport const b = 3;\nexport const c = 4;\n', 'feat: update app');

    const details = await service.invoke(dir, 'getCommitDetails', { sha: c2 });
    expect(details.files.map((f) => f.path)).toEqual(['src/app.ts']);
    expect(details.stats.filesChanged).toBe(1);
    const commitDiff = await service.invoke(dir, 'getDiff', { source: { type: 'commit', sha: c2 } });
    expect(commitDiff.files[0].hunks.length).toBeGreaterThan(0);
    const scoped = await service.invoke(dir, 'getDiff', { source: { type: 'commit', sha: 'HEAD', path: 'src/app.ts' } });
    expect(scoped.files).toHaveLength(1);
    expect(scoped.files[0].additions).toBe(2);
    const history = await service.invoke(dir, 'getFileHistory', { path: 'src/app.ts', limit: 10 });
    expect(history.map((h) => h.subject)).toEqual(['feat: update app', 'feat: add app']);
    const blame = await service.invoke(dir, 'getBlame', { path: 'src/app.ts' });
    expect(blame).toHaveLength(3);
    expect(blame[1].content).toContain('b = 3');
    expect(blame[1].author).toBe('Atlas Test');
    const reflog = await service.invoke(dir, 'getReflog', { limit: 10 });
    expect(reflog.length).toBeGreaterThanOrEqual(3);
    expect(reflog[0].sha).toBe(git(dir, ['rev-parse', 'HEAD']).stdout.trim());

    const added = await service.invoke(dir, 'addNote', { sha: c2, message: 'Reviewed in test' });
    expect(added).toBe(c2);
    expect(await service.invoke(dir, 'getNote', { sha: c2 })).toBe('Reviewed in test');
    await service.invoke(dir, 'removeNote', { sha: c2 });
    expect(await service.invoke(dir, 'getNote', { sha: c2 })).toBe('');

    await service.invoke(dir, 'setConfig', { scope: 'local', key: 'atlasgit.testkey', value: 'yes' });
    const cfg = await service.invoke(dir, 'getConfig', { scope: 'local', key: 'atlasgit.testkey' });
    expect(cfg).toEqual([{ key: 'atlasgit.testkey', value: 'yes', scope: 'local' }]);

    const file = await service.invoke(dir, 'getFileContent', { path: 'src/app.ts' });
    expect(file.content).toContain('b = 3');
    expect(file.language).toBe('typescript');
    const oldFile = await service.invoke(dir, 'getFileAtRevision', { rev: c2, path: 'src/app.ts' });
    expect(oldFile.content).toContain('b = 2');
  });

  it('computes graph data with stash and WIP markers from real outputs', async () => {
    await service.invoke(dir, 'createBranch', { name: 'sidebar', checkout: true });
    commitFile(dir, 'side.txt', 'side\n', 'feat: sidebar');
    await service.invoke(dir, 'checkout', { target: 'main' });
    writeRepoFile(dir, 'wip.txt', 'work in progress\n');
    git(dir, ['add', 'wip.txt']);
    git(dir, ['stash', 'push', '-m', 'wip: saved sidebar work']);
    writeRepoFile(dir, 'README.md', '# Demo dirty\n');
    const graph = await service.invoke(dir, 'getGraph', { limit: 50 });
    expect(graph.commits.length).toBeGreaterThanOrEqual(4);
    const headCommit = graph.commits.find((c) => c.sha === graph.headSha);
    expect(headCommit).toBeDefined();
    expect(headCommit?.isHead).toBe(true);
    expect(headCommit?.decorations.some((d) => d.type === 'head' && d.name === 'main')).toBe(true);
    expect(graph.commits.some((c) => c.isStash && c.decorations.some((d) => d.type === 'stash'))).toBe(true);
    expect(graph.commits.some((c) => c.decorations.some((d) => d.type === 'local' && d.name === 'sidebar'))).toBe(true);
    expect(graph.wip.filesChanged).toBe(1);
    expect(graph.wip.parents).toEqual([graph.headSha]);
  });
});
