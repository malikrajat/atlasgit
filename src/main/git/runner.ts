import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { statSync } from 'node:fs';

export class GitError extends Error {
  command: string;
  args: string[];
  exitCode: number | null;
  stdout: string;
  stderr: string;
  cancelled: boolean;
  code?: string;

  constructor(message: string, init: { command: string; args: string[]; exitCode?: number | null; stdout?: string; stderr?: string; cancelled?: boolean; code?: string }) {
    super(message);
    this.name = 'GitError';
    this.command = init.command;
    this.args = init.args;
    this.exitCode = init.exitCode ?? null;
    this.stdout = init.stdout ?? '';
    this.stderr = init.stderr ?? '';
    this.cancelled = init.cancelled ?? false;
    this.code = init.code;
  }
}

export interface RunOptions {
  input?: string | Buffer;
  env?: Record<string, string | undefined>;
  signal?: AbortSignal;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  timeoutMs?: number;
  maxBuffer?: number;
  allowExitCodes?: number[];
  label?: string;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

const DEFAULT_MAX_BUFFER = 64 * 1024 * 1024;

function killTree(child: ChildProcessWithoutNullStreams): void {
  if (child.exitCode !== null || child.killed) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.unref();
    } else {
      child.kill('SIGTERM');
      setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          /* already gone */
        }
      }, 1500).unref();
    }
  } catch {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
  }
}

export class GitRunner {
  constructor(private readonly getGitPath: () => string) {}

  get executable(): string {
    return this.getGitPath() || 'git';
  }

  /** Run a Git command without a shell. Never throws for non-zero exit unless `throwOnError` is used. */
  async run(cwd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
    const gitPath = this.executable;
    return new Promise<RunResult>((resolve, reject) => {
      let child: ChildProcessWithoutNullStreams;
      try {
        child = spawn(gitPath, ['--no-pager', ...args], {
          cwd,
          shell: false,
          windowsHide: true,
          env: {
            ...process.env,
            GIT_TERMINAL_PROMPT: '0',
            GIT_PAGER: 'cat',
            PAGER: 'cat',
            LC_ALL: 'C',
            LANG: 'C',
            ...opts.env,
          },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (err) {
        reject(new GitError(err instanceof Error ? err.message : String(err), { command: gitPath, args, code: 'GIT_SPAWN_FAILED' }));
        return;
      }

      let stdout = '';
      let stderr = '';
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let settled = false;
      let timedOut = false;
      let aborted = false;
      let overflow = false;
      const max = opts.maxBuffer ?? DEFAULT_MAX_BUFFER;

      const cleanup = (): void => {
        if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
        if (timer) clearTimeout(timer);
      };

      const finishReject = (err: GitError): void => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const onAbort = (): void => {
        aborted = true;
        killTree(child);
      };

      let timer: NodeJS.Timeout | undefined;
      if (opts.timeoutMs && opts.timeoutMs > 0) {
        timer = setTimeout(() => {
          timedOut = true;
          killTree(child);
        }, opts.timeoutMs);
      }
      if (opts.signal) {
        if (opts.signal.aborted) onAbort();
        else opts.signal.addEventListener('abort', onAbort, { once: true });
      }

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdoutBytes += Buffer.byteLength(chunk);
        if (stdoutBytes > max) {
          overflow = true;
          killTree(child);
          return;
        }
        stdout += chunk;
        opts.onStdout?.(chunk);
      });
      child.stderr.on('data', (chunk: string) => {
        stderrBytes += Buffer.byteLength(chunk);
        if (stderrBytes > max) {
          overflow = true;
          killTree(child);
          return;
        }
        stderr += chunk;
        opts.onStderr?.(chunk);
      });

      child.on('error', (err: NodeJS.ErrnoException) => {
        const notFound = err.code === 'ENOENT';
        finishReject(new GitError(
          notFound ? `Git executable not found: ${gitPath}` : `Failed to start Git: ${err.message}`,
          { command: gitPath, args, code: notFound ? 'GIT_NOT_FOUND' : err.code, stderr: err.message },
        ));
      });

      child.on('close', (code) => {
        if (settled) return;
        cleanup();
        const exitCode = code ?? -1;
        if (aborted) {
          settled = true;
          reject(new GitError('Git operation cancelled', { command: gitPath, args, exitCode, stdout, stderr, cancelled: true, code: 'CANCELLED' }));
          return;
        }
        if (timedOut) {
          settled = true;
          reject(new GitError(`Git operation timed out after ${opts.timeoutMs} ms`, { command: gitPath, args, exitCode, stdout, stderr, code: 'TIMEOUT' }));
          return;
        }
        if (overflow) {
          settled = true;
          reject(new GitError('Git output exceeded the maximum buffer size', { command: gitPath, args, exitCode, stdout, stderr, code: 'OUTPUT_LIMIT' }));
          return;
        }
        const allowed = opts.allowExitCodes ?? [0];
        if (!allowed.includes(exitCode)) {
          settled = true;
          const detail = (stderr || stdout).trim();
          reject(new GitError(detail || `Git exited with code ${exitCode}`, { command: gitPath, args, exitCode, stdout, stderr }));
          return;
        }
        settled = true;
        resolve({ stdout, stderr, exitCode });
      });

      if (opts.input !== undefined) {
        child.stdin.end(opts.input);
      } else {
        child.stdin.end();
      }
    });
  }

  /** Run Git and always throw GitError on disallowed exit codes (same as run; explicit for readability). */
  async exec(cwd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
    return this.run(cwd, args, opts);
  }

  /** Run Git and return stdout; trims trailing newlines only when `trim` is true (default). */
  async text(cwd: string, args: string[], opts: RunOptions & { trim?: boolean } = {}): Promise<string> {
    const res = await this.run(cwd, args, opts);
    return opts.trim === false ? res.stdout : res.stdout.replace(/\r?\n$/, '');
  }
}

export function gitEnvFor(extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return { ...extra };
}

export function checkGitExecutable(path: string): { ok: boolean; version?: string; error?: string } {
  try {
    if (path.includes('/') || path.includes('\\')) {
      const st = statSync(path);
      if (!st.isFile()) return { ok: false, error: 'Not a file' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
