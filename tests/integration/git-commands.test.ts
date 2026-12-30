import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cleanup, commitFile, git, makeFixtureRepo, makeTempDir, readRepoFile, writeRepoFile,
} from '../helpers/repo';
import type { GitService } from '../../src/main/git/service';
import type { Store } from '../../src/main/db/store';

let dir = '';
let service: GitService;
let store: Store;
let base = '';
const cleanupDirs: string[] = [];

beforeEach(() => {
  const fixture = makeFixtureRepo();
  dir = fixture.dir;
  service = fixture.service;
  store = fixture.store;
  base = fixture.base;
  cleanupDirs.length = 0;
});

afterEach(() => {
  cleanup(dir);
  for (const target of cleanupDirs) cleanup(target);
});

describe('daily Git commands — status, switch and restore', () => {
  it('reports status, switches branches and restores worktree/index paths from a chosen commit', async () => {
    commitFile(dir, 'notes.txt', 'two\n', 'feat: notes');
    writeRepoFile(dir, 'README.md', '# Local edit\n');

    const dirty = await service.invoke(dir, 'getStatus', undefined);
    expect(dirty.clean).toBe(false);
    expect(dirty.output).toContain('README.md');

    await service.invoke(dir, 'restore', { paths: ['README.md'], source: 'HEAD', mode: 'worktree' });
    expect(readRepoFile(dir, 'README.md')).toBe('# Demo\n\nHello world\n');
    expect((await service.invoke(dir, 'getStatus', undefined)).clean).toBe(true);

    await service.invoke(dir, 'createBranch', { name: 'feature/switch', startPoint: 'main', checkout: true });
    expect((await service.invoke(dir, 'getState', undefined)).head.branch).toBe('feature/switch');
    await service.invoke(dir, 'switch', { target: 'main' });
    expect((await service.invoke(dir, 'getState', undefined)).head.branch).toBe('main');

    writeRepoFile(dir, 'README.md', '# Staged edit\n');
    git(dir, ['add', '--', 'README.md']);
    expect((await service.invoke(dir, 'getState', undefined)).files.find((file) => file.path === 'README.md')?.staged).toBe(true);
    await service.invoke(dir, 'restore', { paths: ['README.md'], source: 'HEAD', mode: 'staged' });
    expect(readRepoFile(dir, 'README.md')).toBe('# Staged edit\n');
    expect((await service.invoke(dir, 'getState', undefined)).files.find((file) => file.path === 'README.md')?.staged).toBe(false);

    await service.invoke(dir, 'restore', { paths: ['README.md'], source: base, mode: 'both' });
    expect(readRepoFile(dir, 'README.md')).toBe('# Demo\n\nHello world\n');
    expect(git(dir, ['status', '--porcelain']).stdout.trim()).toBe('');

    const maintenance = await service.invoke(dir, 'runMaintenance', { action: 'gc' });
    expect(maintenance.output.trim().length).toBeGreaterThan(0);
    expect(maintenance.snapshot.path).toBeTruthy();
  });
});

describe('daily Git inspection commands — show, shortlog, cherry, release notes and config', () => {
  it('inspects history, finds patch-equivalent commits, generates release notes and manages config/aliases', async () => {
    await service.invoke(dir, 'createTag', { name: 'v1.0.0', target: base, message: 'Initial release' });
    const released = commitFile(dir, 'release.txt', 'released\n', 'feat: after release');

    const shown = await service.invoke(dir, 'gitShow', { ref: released });
    expect(shown.sha).toBe(released);
    expect(shown.output).toContain('feat: after release');
    expect(shown.truncated).toBe(false);

    const shortlog = await service.invoke(dir, 'shortlog', { target: 'HEAD' });
    expect(shortlog.entries.some((entry) => entry.author === 'Atlas Test' && entry.email === 'atlas-test@example.test' && entry.count >= 1)).toBe(true);
    expect(shortlog.output).toContain('Atlas Test');

    await service.invoke(dir, 'createBranch', { name: 'feature/cherry', startPoint: 'main', checkout: true });
    commitFile(dir, 'feature.txt', 'feature\n', 'feat: cherry candidate');
    const cherry = await service.invoke(dir, 'cherry', { upstream: 'main', head: 'feature/cherry' });
    expect(cherry.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ sign: '+', subject: 'feat: cherry candidate' }),
    ]));

    const notes = await service.invoke(dir, 'getReleaseNotes', { target: 'HEAD' });
    expect(notes.previousTag).toBe('v1.0.0');
    expect(notes.notes).toContain('feat: cherry candidate');
    expect(notes.notes).toContain('feat: after release');

    await service.invoke(dir, 'setConfig', { scope: 'local', key: 'alias.co', value: 'checkout' });
    await service.invoke(dir, 'setConfig', { scope: 'local', key: 'alias.my-co', value: '!git status' });
    let aliases = await service.invoke(dir, 'getConfig', { scope: 'local', key: 'alias.' });
    expect(aliases.map((entry) => `${entry.key}=${entry.value}`)).toEqual(expect.arrayContaining(['alias.co=checkout', 'alias.my-co=!git status']));
    await service.invoke(dir, 'unsetConfig', { scope: 'local', key: 'alias.co' });
    aliases = await service.invoke(dir, 'getConfig', { scope: 'local', key: 'alias.' });
    expect(aliases.some((entry) => entry.key === 'alias.co')).toBe(false);
  });

  it('pushes one tag to a configured remote without pushing unrelated tags', async () => {
    const remote = makeTempDir('atlasgit-remote-');
    cleanupDirs.push(remote);
    git(remote, ['init', '--bare']);
    git(dir, ['remote', 'add', 'origin', remote]);
    await service.invoke(dir, 'createTag', { name: 'v1.0.1', target: base, message: 'Release 1.0.1' });
    await service.invoke(dir, 'createTag', { name: 'unrelated', target: base, message: 'Other tag' });
    await service.invoke(dir, 'pushTag', { name: 'v1.0.1', remote: 'origin' });
    const refs = git(remote, ['show-ref', '--tags']).stdout;
    expect(refs).toContain('refs/tags/v1.0.1');
    expect(refs).not.toContain('refs/tags/unrelated');
  });
});
