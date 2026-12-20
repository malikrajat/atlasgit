import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, commitFile, createRepo, git, makeFixtureRepo, makeService, makeTempDir, readRepoFile, writeRepoFile } from '../helpers/repo';
import { DEFAULT_GITFLOW } from '../../src/shared/defaults';
import type { GitService } from '../../src/main/git/service';
import type { Store } from '../../src/main/db/store';

let dir = '';
let service: GitService;
let store: Store;
let base = '';
let fixtureCleanupDirs: string[] = [];

beforeEach(() => {
  const fixture = makeFixtureRepo();
  dir = fixture.dir;
  service = fixture.service;
  store = fixture.store;
  base = fixture.base;
  fixtureCleanupDirs = [];
});

afterEach(() => {
  cleanup(dir);
  for (const d of fixtureCleanupDirs) cleanup(d);
});

describe('Git engine — interactive rebase and conflicted rebase', () => {
  it('reorders, rewords, squashes and drops commits with a real interactive rebase', async () => {
    commitFile(dir, 'a.txt', 'A\n', 'feat: A');
    commitFile(dir, 'b.txt', 'B\n', 'feat: B');
    commitFile(dir, 'c.txt', 'C\n', 'feat: C');
    commitFile(dir, 'd.txt', 'D\n', 'feat: D');

    const plan = await service.invoke(dir, 'getInteractiveRebasePlan', { upstream: base });
    expect(plan.steps.map((s) => s.subject)).toEqual(['feat: A', 'feat: B', 'feat: C', 'feat: D']);
    const [a, b, c, d] = plan.steps;

    const result = await service.invoke(dir, 'runInteractiveRebase', {
      upstream: base,
      steps: [
        { sha: c.sha, action: 'pick' },
        { sha: a.sha, action: 'reword', message: 'feat: A reworded' },
        { sha: b.sha, action: 'squash' },
        { sha: d.sha, action: 'drop' },
      ],
    });
    expect(result.operation.kind).toBeNull();
    expect(readRepoFile(dir, 'a.txt')).toBe('A\n');
    expect(readRepoFile(dir, 'b.txt')).toBe('B\n');
    expect(readRepoFile(dir, 'c.txt')).toBe('C\n');
    expect(existsSync(join(dir, 'd.txt'))).toBe(false);
    const subjects = git(dir, ['log', '--reverse', '--format=%s', `${base}..HEAD`]).stdout.trim().split(/\r?\n/);
    expect(subjects).toHaveLength(2);
    expect(subjects[0]).toBe('feat: C');
    expect(subjects[1]).toContain('feat: A reworded');
    const body = git(dir, ['log', '--reverse', '--format=%B', `${base}..HEAD`]).stdout;
    expect(body).toContain('feat: A reworded');
    expect(body).toContain('feat: B');
    expect(body).not.toContain('feat: D');
  });

  it('stops on a conflicted rebase, resolves it and continues; undo restores the original branch', async () => {
    await service.invoke(dir, 'createBranch', { name: 'feature/rb', checkout: true });
    writeRepoFile(dir, 'README.md', '# Feature heading\n\nFeature body\n');
    git(dir, ['add', 'README.md']);
    git(dir, ['commit', '-m', 'feature: rewrite readme']);
    await service.invoke(dir, 'checkout', { target: 'main' });
    writeRepoFile(dir, 'README.md', '# Main heading\n\nMain body\n');
    git(dir, ['add', 'README.md']);
    git(dir, ['commit', '-m', 'main: rewrite readme']);

    await service.invoke(dir, 'checkout', { target: 'feature/rb' });
    const before = git(dir, ['rev-parse', 'HEAD']).stdout.trim();
    const stopped = await service.invoke(dir, 'rebase', { onto: 'main' });
    expect(stopped.operation.kind).toBe('rebase');
    expect(stopped.operation.conflicts).toEqual(['README.md']);
    expect(stopped.operation.canSkip).toBe(true);
    expect(stopped.operation.canAbort).toBe(true);

    const conflict = await service.invoke(dir, 'getConflictFile', { path: 'README.md' });
    expect(conflict.oursText).toContain('Main heading');
    expect(conflict.theirsText).toContain('Feature heading');
    await service.invoke(dir, 'resolveConflict', { path: 'README.md', content: '# Combined heading\n\nMain body\nFeature body\n', markResolved: true });
    const done = await service.invoke(dir, 'continueOperation', { kind: 'rebase' });
    expect(done.operation.kind).toBeNull();
    expect(done.head.branch).toBe('feature/rb');
    expect(readRepoFile(dir, 'README.md')).toBe('# Combined heading\n\nMain body\nFeature body\n');
    const subjects = git(dir, ['log', '--oneline', '--format=%s']).stdout.trim().split(/\r?\n/);
    expect(subjects[0]).toBe('feature: rewrite readme');
    expect(subjects[1]).toBe('main: rewrite readme');
    expect(done.head.sha).not.toBe(before);

    const undone = await service.invoke(dir, 'undo', undefined);
    expect(undone.operation.kind).toBeNull();
    expect(undone.head.branch).toBe('feature/rb');
    expect(git(dir, ['rev-parse', 'HEAD']).stdout.trim()).toBe(before);
    expect(git(dir, ['log', '-1', '--format=%s']).stdout.trim()).toBe('feature: rewrite readme');
  });
});

describe('Git engine — Gitflow workflows', () => {
  it('initializes Gitflow and completes feature, release and hotfix flows with tags', async () => {
    const initialized = await service.invoke(dir, 'initGitflow', { config: DEFAULT_GITFLOW });
    expect(initialized.branches.some((b) => b.name === 'develop')).toBe(true);
    let gf = await service.invoke(dir, 'getGitflow', undefined);
    expect(gf.initialized).toBe(true);

    // Feature
    const started = await service.invoke(dir, 'startGitflow', { type: 'feature', name: 'login' });
    expect(started.head.branch).toBe('feature/login');
    commitFile(dir, 'login.txt', 'login feature\n', 'feat: login');
    const finished = await service.invoke(dir, 'finishGitflow', { type: 'feature', name: 'login' });
    expect(finished.head.branch).toBe('develop');
    expect(finished.branches.some((b) => b.name === 'feature/login')).toBe(false);
    expect(readRepoFile(dir, 'login.txt')).toBe('login feature\n');
    gf = await service.invoke(dir, 'getGitflow', undefined);
    expect(gf.pending).toBeUndefined();

    // Release
    await service.invoke(dir, 'startGitflow', { type: 'release', name: '1.2.0' });
    commitFile(dir, 'release.txt', 'release 1.2.0\n', 'chore: release 1.2.0');
    const released = await service.invoke(dir, 'finishGitflow', { type: 'release', name: '1.2.0' });
    expect(released.tags.some((t) => t.name === 'v1.2.0' && t.annotated)).toBe(true);
    expect(released.branches.some((b) => b.name === 'release/1.2.0')).toBe(false);
    expect(released.head.branch).toBe('develop');
    expect(released.head.branch).toBe('develop');
    // main contains the release commit and tag
    expect(git(dir, ['merge-base', '--is-ancestor', released.tags.find((t) => t.name === 'v1.2.0')!.targetSha, 'main'], { allowFail: true }).status).toBe(0);
    expect(git(dir, ['merge-base', '--is-ancestor', released.tags.find((t) => t.name === 'v1.2.0')!.targetSha, 'develop'], { allowFail: true }).status).toBe(0);
    expect(git(dir, ['log', '--format=%s', 'main']).stdout).toContain("Merge branch 'feature/login' into develop");

    // Hotfix
    await service.invoke(dir, 'startGitflow', { type: 'hotfix', name: '1.2.1' });
    expect(git(dir, ['branch', '--show-current']).stdout.trim()).toBe('hotfix/1.2.1');
    commitFile(dir, 'hotfix.txt', 'urgent fix\n', 'fix: urgent hotfix');
    const hotfixed = await service.invoke(dir, 'finishGitflow', { type: 'hotfix', name: '1.2.1' });
    expect(hotfixed.tags.some((t) => t.name === 'v1.2.1')).toBe(true);
    expect(hotfixed.branches.some((b) => b.name === 'hotfix/1.2.1')).toBe(false);
    expect(git(dir, ['merge-base', '--is-ancestor', 'v1.2.1', 'main'], { allowFail: true }).status).toBe(0);
    expect(git(dir, ['merge-base', '--is-ancestor', 'v1.2.1', 'develop'], { allowFail: true }).status).toBe(0);
  });

  it('pauses a conflicted Gitflow finish, resumes after resolution and can abort', async () => {
    await service.invoke(dir, 'initGitflow', { config: { ...DEFAULT_GITFLOW, rebaseFeatureOnDevelop: false } });
    await service.invoke(dir, 'startGitflow', { type: 'feature', name: 'conflict' });
    writeRepoFile(dir, 'README.md', '# Feature readme\n');
    git(dir, ['add', 'README.md']);
    git(dir, ['commit', '-m', 'feature: edit readme']);
    await service.invoke(dir, 'checkout', { target: 'develop' });
    writeRepoFile(dir, 'README.md', '# Develop readme\n');
    git(dir, ['add', 'README.md']);
    git(dir, ['commit', '-m', 'develop: edit readme']);

    const paused = await service.invoke(dir, 'finishGitflow', { type: 'feature', name: 'conflict' });
    expect(paused.operation.kind).toBe('merge');
    expect(paused.operation.conflicts).toEqual(['README.md']);
    let gf = await service.invoke(dir, 'getGitflow', undefined);
    expect(gf.pending?.branch).toBe('feature/conflict');

    await service.invoke(dir, 'resolveConflict', { path: 'README.md', content: '# Feature readme\n# Develop readme\n', markResolved: true });
    const resumed = await service.invoke(dir, 'finishGitflow', { type: 'feature', name: 'conflict' });
    expect(resumed.operation.kind).toBeNull();
    expect(resumed.head.branch).toBe('develop');
    expect(readRepoFile(dir, 'README.md')).toBe('# Feature readme\n# Develop readme\n');
    expect(resumed.branches.some((b) => b.name === 'feature/conflict')).toBe(false);
    gf = await service.invoke(dir, 'getGitflow', undefined);
    expect(gf.pending).toBeUndefined();
  });
});

describe('Git engine — worktrees, hooks, patches, bisect, LFS, submodules', () => {
  it('manages worktrees and locks/prunes them', async () => {
    const wtParent = makeTempDir('atlasgit-wt-');
    fixtureCleanupDirs.push(wtParent);
    const wtPath = join(wtParent, 'worktree-one');
    commitFile(dir, 'second.txt', 'two\n', 'feat: second');
    await service.invoke(dir, 'addWorktree', { path: wtPath, newBranch: 'wt/one', startPoint: 'main' });
    let snap = await service.invoke(dir, 'getState', undefined);
    expect(snap.worktrees).toHaveLength(2);
    expect(snap.worktrees.find((w) => w.branch === 'wt/one')?.path.toLowerCase()).toContain('worktree-one');
    expect(existsSync(join(wtPath, 'second.txt'))).toBe(true);
    await service.invoke(dir, 'lockWorktree', { path: wtPath, lock: true, reason: 'testing' });
    snap = await service.invoke(dir, 'getState', undefined);
    expect(snap.worktrees.find((w) => w.path.toLowerCase().includes('worktree-one'))?.locked).toBeTruthy();
    await service.invoke(dir, 'lockWorktree', { path: wtPath, lock: false });
    await service.invoke(dir, 'removeWorktree', { path: wtPath, force: true });
    snap = await service.invoke(dir, 'getState', undefined);
    expect(snap.worktrees).toHaveLength(1);
  });

  it('runs Git hooks, surfaces failures and lets the user manage hook scripts', async () => {
    const hooks = await service.invoke(dir, 'getHooks', undefined);
    expect(hooks.some((h) => h.name === 'pre-commit' && !h.enabled)).toBe(true);
    await service.invoke(dir, 'createHook', { name: 'pre-commit', content: '#!/bin/sh\necho "blocked by test hook" >&2\nexit 1\n', overwrite: true });
    writeRepoFile(dir, 'blocked.txt', 'x\n');
    await service.invoke(dir, 'stage', { paths: ['blocked.txt'] });
    let errorMessage = '';
    try {
      await service.invoke(dir, 'commit', { message: 'test: should be blocked' });
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    }
    expect(errorMessage).toContain('blocked by test hook');
    let snap = await service.invoke(dir, 'getState', undefined);
    expect(snap.files.find((f) => f.path === 'blocked.txt')?.staged).toBe(true);
    unlinkSync(join(dir, '.git', 'hooks', 'pre-commit'));
    const committed = await service.invoke(dir, 'commit', { message: 'test: hook removed', noVerify: true });
    expect(committed.sha).toBeTruthy();
    snap = await service.invoke(dir, 'getState', undefined);
    expect(snap.files).toHaveLength(0);
  });

  it('creates and applies patches and supports bisect', async () => {
    commitFile(dir, 'steps.txt', '1\n', 'feat: step 1');
    const badSha = commitFile(dir, 'steps.txt', '1\n2\n', 'feat: step 2');
    commitFile(dir, 'steps.txt', '1\n2\n3\n', 'feat: step 3');

    // Patch from the "step 2" commit and apply on a branch starting at base.
    const patchDir = makeTempDir('atlasgit-patch-');
    fixtureCleanupDirs.push(patchDir);
    const patchFile = join(patchDir, 'step2.patch');
    await service.invoke(dir, 'createPatch', { target: badSha, outputPath: patchFile });
    const text = readFileSync(patchFile, 'utf8');
    expect(text).toContain('From ');
    expect(text).toContain('feat: step 2');
    await service.invoke(dir, 'createBranch', { name: 'apply-here', startPoint: `${badSha}^`, checkout: true });
    const applied = await service.invoke(dir, 'applyPatch', { filePath: patchFile });
    expect(applied.files.some((f) => f.path === 'steps.txt')).toBe(true);
    await service.invoke(dir, 'discardAll', undefined);
    await service.invoke(dir, 'checkout', { target: 'main' });

    // Bisect: start at HEAD (bad), mark base as good, then reset.
    const start = await service.invoke(dir, 'bisect', { action: 'start', rev: 'HEAD' });
    expect(start.snapshot.operation.kind).toBe('bisect');
    const mid = await service.invoke(dir, 'bisect', { action: 'good', rev: base });
    expect(mid.state.active).toBe(true);
    expect(mid.state.log.length).toBeGreaterThan(0);
    const reset = await service.invoke(dir, 'bisect', { action: 'reset' });
    expect(reset.state.active).toBe(false);
    expect(reset.snapshot.operation.kind).toBeNull();
    expect(git(dir, ['branch', '--show-current']).stdout.trim()).toBe('main');
  });

  it('initializes LFS, tracks patterns and lists LFS files', async () => {
    const installed = await service.invoke(dir, 'lfsAction', { action: 'install' });
    expect(installed.output.toLowerCase()).toContain('git lfs initialized');
    const tracked = await service.invoke(dir, 'lfsAction', { action: 'track', patterns: ['*.psd'] });
    expect(tracked.output).toContain('*.psd');
    const attrs = readFileSync(join(dir, '.gitattributes'), 'utf8');
    expect(attrs).toContain('*.psd filter=lfs');
    const snap = await service.invoke(dir, 'getState', undefined);
    expect(snap.lfs.available).toBe(true);
    expect(snap.files.some((f) => f.path === '.gitattributes')).toBe(true);
    const listed = await service.invoke(dir, 'lfsAction', { action: 'list' });
    expect(Array.isArray(listed.files)).toBe(true);
  });

  it('adds, updates and inspects a submodule', async () => {
    const sub = createRepo('atlasgit-sub-');
    fixtureCleanupDirs.push(sub);
    commitFile(sub, 'sub.txt', 'submodule content\n', 'chore: sub initial');
    git(dir, ['config', 'protocol.file.allow', 'always']);
    const added = await service.invoke(dir, 'submoduleAction', { action: 'add', url: sub, path: 'libs/sub' });
    expect(added.output.length).toBeGreaterThan(0);
    const snap = await service.invoke(dir, 'getState', undefined);
    expect(snap.submodules.some((s) => s.path === 'libs/sub' && s.url === sub)).toBe(true);
    expect(snap.files.some((f) => f.path === '.gitmodules')).toBe(true);
    const synced = await service.invoke(dir, 'submoduleAction', { action: 'sync', recursive: true });
    expect(synced.output).toBeTypeOf('string');
  });
});
