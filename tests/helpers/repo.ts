import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Store } from '../../src/main/db/store';
import { GitService } from '../../src/main/git/service';

export const GIT = process.env.ATLASGIT_TEST_GIT || 'git';

export function makeTempDir(prefix = 'atlasgit-test-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function cleanup(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    /* Windows may briefly lock a file */
  }
}

export function git(cwd: string, args: string[], opts: { input?: string; allowFail?: boolean; env?: Record<string, string> } = {}): { stdout: string; stderr: string; status: number | null } {
  const res = spawnSync(GIT, ['--no-pager', ...args], {
    cwd,
    input: opts.input,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONS_LOCKS: '0', GIT_EDITOR: 'true', ...opts.env },
    windowsHide: true,
  });
  if (res.status !== 0 && !opts.allowFail) {
    throw new Error(`git ${args.join(' ')} failed (${res.status}): ${res.stderr || res.stdout}`);
  }
  return { stdout: res.stdout ?? '', stderr: res.stderr ?? '', status: res.status };
}

export function writeRepoFile(dir: string, rel: string, content: string): void {
  const abs = join(dir, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

export function readRepoFile(dir: string, rel: string): string {
  return readFileSync(join(dir, rel), 'utf8').replace(/\r\n/g, '\n');
}

export function createRepo(prefix = 'atlasgit-repo-'): string {
  const dir = makeTempDir(prefix);
  git(dir, ['init', '-b', 'main']);
  git(dir, ['config', 'user.name', 'Atlas Test']);
  git(dir, ['config', 'user.email', 'atlas-test@example.test']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  return dir;
}

export function commitFile(dir: string, rel: string, content: string, message: string): string {
  writeRepoFile(dir, rel, content);
  git(dir, ['add', '--', rel]);
  git(dir, ['commit', '-m', message]);
  return git(dir, ['rev-parse', 'HEAD']).stdout.trim();
}

export function makeService(extra: { gitPath?: string } = {}): { service: GitService; store: Store; logs: string[] } {
  const store = new Store(':memory:');
  const logs: string[] = [];
  const service = new GitService({
    store,
    getGitPath: () => extra.gitPath ?? GIT,
    onLog: (level, message, detail) => logs.push(`${level}: ${message}${detail ? ` :: ${detail.split('\n')[0]}` : ''}`),
  });
  return { service, store, logs };
}

export function makeFixtureRepo(): { dir: string; service: GitService; store: Store; logs: string[]; base: string } {
  const dir = createRepo();
  const base = commitFile(dir, 'README.md', '# Demo\n\nHello world\n', 'chore: initial commit');
  const { service, store, logs } = makeService();
  return { dir, service, store, logs, base };
}

export function normPath(p: string): string {
  return resolve(p).replace(/\\/g, '/');
}
