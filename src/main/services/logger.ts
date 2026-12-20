import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LogEntry } from '../../shared/types';

const MAX_LOG_BYTES = 3 * 1024 * 1024;

export class AppLogger {
  readonly logFile: string;
  private entries: LogEntry[] = [];
  private listeners = new Set<(entry: LogEntry) => void>();

  constructor(readonly logsDir: string, private readonly verbose = false) {
    mkdirSync(logsDir, { recursive: true });
    this.logFile = join(logsDir, 'atlasgit.log');
    this.loadTail();
  }

  private loadTail(): void {
    try {
      if (!existsSync(this.logFile)) return;
      const content = readFileSync(this.logFile, 'utf8');
      const lines = content.split(/\r?\n/).filter(Boolean).slice(-300);
      for (const line of lines) {
        try {
          const parsed = JSON.parse(line) as LogEntry;
          if (parsed && parsed.message) this.entries.push(parsed);
        } catch {
          /* skip unparsable old line */
        }
      }
      if (this.entries.length > 500) this.entries = this.entries.slice(-500);
    } catch {
      /* ignore */
    }
  }

  private rotateIfNeeded(): void {
    try {
      if (existsSync(this.logFile) && statSync(this.logFile).size > MAX_LOG_BYTES) {
        const backup = join(this.logsDir, 'atlasgit.log.1');
        try {
          if (existsSync(backup)) rmSync(backup, { force: true });
        } catch {
          /* ignore */
        }
        renameSync(this.logFile, backup);
      }
    } catch {
      /* ignore */
    }
  }

  onEntry(listener: (entry: LogEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  log(level: LogEntry['level'], scope: string, message: string, detail?: string): void {
    const entry: LogEntry = { ts: Date.now(), level, scope, message, detail };
    this.entries.push(entry);
    if (this.entries.length > 500) this.entries = this.entries.slice(-500);
    if (level === 'error' || this.verbose || level === 'warn') {
      this.rotateIfNeeded();
      try {
        appendFileSync(this.logFile, JSON.stringify(entry) + '\n', 'utf8');
      } catch {
        /* logging must never crash the app */
      }
    }
    for (const l of this.listeners) {
      try {
        l(entry);
      } catch {
        /* ignore */
      }
    }
  }

  info(scope: string, message: string, detail?: string): void {
    this.log('info', scope, message, detail);
  }

  warn(scope: string, message: string, detail?: string): void {
    this.log('warn', scope, message, detail);
  }

  error(scope: string, message: string, detail?: string): void {
    this.log('error', scope, message, detail);
  }

  getEntries(limit = 300): LogEntry[] {
    return this.entries.slice(-limit);
  }

  clear(): void {
    this.entries = [];
    try {
      writeFileSync(this.logFile, '', 'utf8');
    } catch {
      /* ignore */
    }
  }

  exportDiagnostics(destPath: string, extra: Record<string, unknown>): void {
    const payload = {
      generatedAt: new Date().toISOString(),
      logs: this.getEntries(500),
      ...extra,
    };
    writeFileSync(destPath, JSON.stringify(payload, null, 2), 'utf8');
  }
}
