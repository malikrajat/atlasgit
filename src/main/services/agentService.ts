import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import * as pty from '@lydell/node-pty';
import type { IPty } from '@lydell/node-pty';
import type { AgentAction, AgentCallMap, AgentDetection, AgentEvent, AgentKind, AgentSession, AppPreferences } from '../../shared/types';
import { AGENT_LABELS } from '../../shared/defaults';
import type { Store } from '../db/store';
import type { GitService } from '../git/service';
import { validateBranchName } from '../git/branching';

function lookupExecutable(name: string): string | null {
  const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const res = spawnSync(cmd, [name], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    if (res.status !== 0) return null;
    const first = (res.stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    return first || null;
  } catch {
    return null;
  }
}

function probeVersion(exe: string): string | undefined {
  try {
    const isScript = process.platform === 'win32' && /\.(cmd|bat)$/i.test(exe);
    const res = spawnSync(isScript ? process.env.ComSpec || 'cmd.exe' : exe, isScript ? ['/d', '/s', '/c', `"${exe}" --version`] : ['--version'], {
      encoding: 'utf8', timeout: 6000, windowsHide: true, shell: false,
    });
    const out = `${res.stdout || ''}\n${res.stderr || ''}`.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    return out ? out.slice(0, 120) : undefined;
  } catch {
    return undefined;
  }
}

function quoteForShell(arg: string): string {
  if (/^[A-Za-z0-9_./:=+\\-]+$/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function parseArgs(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur);
        cur = '';
      }
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

interface Runtime {
  info: AgentSession;
  proc?: IPty;
  buffer: string;
  cols: number;
  rows: number;
  manualStop?: boolean;
}

export class AgentService {
  private runtimes = new Map<string, Runtime>();
  private cachedDetections?: { at: number; list: AgentDetection[] };

  constructor(
    private readonly store: Store,
    private readonly git: GitService,
    private readonly worktreesRoot: string,
    private readonly emit: (event: AgentEvent) => void,
    private readonly log?: (level: 'info' | 'warn' | 'error', message: string, detail?: string) => void,
  ) {
    mkdirSync(worktreesRoot, { recursive: true });
    this.loadPersisted();
  }

  private prefs(): AppPreferences {
    return this.store.getPreferences(this.store.getActiveProfileId());
  }

  private loadPersisted(): void {
    try {
      const raw = this.store.getKv('agentSessions');
      if (!raw) return;
      const list = JSON.parse(raw) as AgentSession[];
      for (const s of list) {
        if (this.runtimes.has(s.id)) continue;
        const alive = existsSync(s.worktreePath);
        this.runtimes.set(s.id, { info: { ...s, status: 'stopped' }, buffer: '', cols: 120, rows: 30 });
        if (!alive) this.runtimes.get(s.id)!.info.error = 'Worktree no longer exists on disk.';
      }
    } catch {
      /* ignore corrupt persistence */
    }
  }

  private persist(): void {
    try {
      this.store.setKv('agentSessions', JSON.stringify([...this.runtimes.values()].map((r) => r.info)));
    } catch {
      /* ignore */
    }
  }

  private notify(session: AgentSession): void {
    this.persist();
    this.emit({ sessionId: session.id, type: 'status', session });
  }

  detect(force = false): AgentDetection[] {
    if (!force && this.cachedDetections && Date.now() - this.cachedDetections.at < 15000) return this.cachedDetections.list;
    const list: AgentDetection[] = [];
    for (const kind of ['claude', 'codex', 'copilot', 'gemini', 'opencode'] as AgentKind[]) {
      const meta = AGENT_LABELS[kind];
      const exe = lookupExecutable(meta.executable);
      list.push({ kind, label: meta.label, executable: exe ?? meta.executable, installed: Boolean(exe), version: exe ? probeVersion(exe) : undefined, installHint: meta.installHint });
    }
    const customCmd = this.prefs().customCodingAgentCommand.trim();
    const first = customCmd ? parseArgs(customCmd)[0] : '';
    const customExe = first ? (existsSync(first) ? first : lookupExecutable(first)) : null;
    list.push({ kind: 'custom', label: AGENT_LABELS.custom.label, executable: customCommandPreview(customCmd), installed: Boolean(customExe), version: customExe ? probeVersion(customExe) : undefined, installHint: AGENT_LABELS.custom.installHint });
    this.cachedDetections = { at: Date.now(), list };
    return list;
  }

  private resolveCommand(kind: AgentKind, customCommand?: string): { exe: string; args: string[]; label: string } {
    const prefs = this.prefs();
    if (kind === 'custom') {
      const raw = (customCommand ?? prefs.customCodingAgentCommand).trim();
      const parts = parseArgs(raw);
      if (!parts.length) throw new Error('No custom coding agent command configured. Set it in Preferences ▸ Tools & Agents.');
      const exe = existsSync(parts[0]) ? parts[0] : lookupExecutable(parts[0]);
      if (!exe) throw new Error(`Custom coding agent command not found: ${parts[0]}`);
      return { exe, args: parts.slice(1), label: parts[0] };
    }
    const meta = AGENT_LABELS[kind];
    if (!meta) throw new Error(`Unknown agent: ${kind}`);
    const exe = lookupExecutable(meta.executable);
    if (!exe) throw new Error(`${meta.label} is not installed or not on PATH. ${meta.installHint}`);
    return { exe, args: parseArgs(prefs.codingAgentArgs), label: meta.label };
  }

  private spawnPty(rt: Runtime): void {
    const info = rt.info;
    const prefs = this.prefs();
    // Re-resolve executable at spawn time so PATH changes are respected.
    const kind = info.agentKind;
    let resolved: { exe: string; args: string[] };
    try {
      if (kind === 'custom') {
        const parts = parseArgs(info.command);
        if (!parts.length) throw new Error('No custom coding agent command configured.');
        const exe = existsSync(parts[0]) ? parts[0] : lookupExecutable(parts[0]);
        if (!exe) throw new Error(`Custom coding agent command not found: ${parts[0]}`);
        resolved = { exe, args: parts.slice(1) };
      } else {
        resolved = this.resolveCommand(kind);
      }
    } catch (err) {
      rt.info.status = 'error';
      rt.info.error = err instanceof Error ? err.message : String(err);
      rt.info.exitCode = null;
      this.notify(rt.info);
      return;
    }
    const agentParts = [resolved.exe, ...resolved.args];
    const agentLine = agentParts.map(quoteForShell).join(' ');
    const setup = info.setupCommands.filter((c) => c.trim());
    info.status = 'starting';
    info.error = undefined;
    info.exitCode = undefined;
    this.notify(info);

    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (typeof v === 'string') env[k] = v;
    delete env.ELECTRON_RUN_AS_NODE;
    env.ATLASGIT_SESSION_ID = info.id;
    env.ATLASGIT_REPO_PATH = info.repoPath;
    env.ATLASGIT_BRANCH = info.branch;
    env.TERM = 'xterm-256color';
    env.COLORTERM = 'truecolor';

    try {
      if (process.platform === 'win32') {
        const line = [...setup, agentLine].join(' && ');
        rt.proc = pty.spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', line], {
          name: 'xterm-256color', cols: rt.cols, rows: rt.rows, cwd: info.worktreePath, env,
        });
      } else {
        const line = [...setup, agentLine].join(' && ');
        rt.proc = pty.spawn(prefs.terminalShell || process.env.SHELL || '/bin/sh', ['-lc', line], {
          name: 'xterm-256color', cols: rt.cols, rows: rt.rows, cwd: info.worktreePath, env,
        });
      }
      info.status = 'running';
      info.createdAt = Date.now();
      info.lastOutputAt = Date.now();
      this.notify(info);
      const proc = rt.proc;
      proc.onData((data: string) => {
        rt.buffer += data;
        if (rt.buffer.length > 300000) rt.buffer = rt.buffer.slice(-200000);
        rt.info.lastOutputAt = Date.now();
        this.emit({ sessionId: rt.info.id, type: 'data', data });
      });
      proc.onExit(({ exitCode }) => {
        rt.proc = undefined;
        rt.info.exitCode = exitCode;
        rt.info.status = rt.manualStop ? 'stopped' : exitCode === 0 ? 'exited' : 'error';
        if (!rt.manualStop && exitCode !== 0) rt.info.error = `Agent process exited with code ${exitCode}`;
        rt.manualStop = false;
        this.notify(rt.info);
        void this.refreshStatus(rt.info.id).catch(() => undefined);
      });
    } catch (err) {
      rt.proc = undefined;
      info.status = 'error';
      info.error = `Could not start terminal: ${err instanceof Error ? err.message : String(err)}`;
      this.notify(info);
    }
  }

  async createSession(args: { repoPath: string; branch: string; baseBranch: string; agentKind: AgentKind; customCommand?: string; setupCommands?: string[] }): Promise<AgentSession> {
    const repoSnap = await this.git.snapshot(args.repoPath);
    await validateBranchName(this.git.runner, args.branch);
    const base = args.baseBranch || repoSnap.head.branch || 'main';
    const detected = this.detect().find((d) => d.kind === args.agentKind);
    if (args.agentKind !== 'custom' && detected && !detected.installed) {
      throw new Error(`${detected.label} is not installed or not on PATH. ${detected.installHint}`);
    }
    let resolved: { exe: string; args: string[]; label: string };
    resolved = this.resolveCommand(args.agentKind, args.customCommand);
    const agentLabel = args.agentKind === 'custom' ? resolved.label : AGENT_LABELS[args.agentKind].label;
    // Ensure the target branch does not already exist locally.
    if (repoSnap.branches.some((b) => !b.isRemote && b.name === args.branch)) throw new Error(`Branch already exists: ${args.branch}`);
    const repoSlug = baseName(repoSnap.path).replace(/[^A-Za-z0-9._-]+/g, '-');
    const branchSlug = args.branch.replace(/[^A-Za-z0-9._-]+/g, '-');
    let worktreePath = join(this.worktreesRoot, `${repoSlug}-${branchSlug}`);
    if (existsSync(worktreePath)) worktreePath = `${worktreePath}-${Date.now().toString(36)}`;
    await this.git.invoke(repoSnap.path, 'addWorktree', { path: worktreePath, newBranch: args.branch, startPoint: base });
    const prefs = this.prefs();
    const setup = args.setupCommands ?? prefs.setupCommands;
    const info: AgentSession = {
      id: randomUUID(), repoPath: repoSnap.path, worktreePath, branch: args.branch, baseBranch: base,
      agentKind: args.agentKind, agentLabel, command: [resolved.exe, ...resolved.args].map(quoteForShell).join(' '),
      status: 'starting', createdAt: Date.now(), setupCommands: setup, changedFiles: 0, ahead: 0, behind: 0,
    };
    // For custom agents the persisted `command` is the user's full configured line.
    if (args.agentKind === 'custom') info.command = (args.customCommand || prefs.customCodingAgentCommand).trim();
    const rt: Runtime = { info, buffer: '', cols: 120, rows: 30 };
    this.runtimes.set(info.id, rt);
    this.persist();
    this.log?.('info', `Agent session ${info.id.slice(0, 8)}: created worktree ${worktreePath}`);
    this.spawnPty(rt);
    return { ...info };
  }

  listSessions(): AgentSession[] {
    return [...this.runtimes.values()].map((r) => ({ ...r.info })).sort((a, b) => b.createdAt - a.createdAt);
  }

  private runtime(sessionId: string): Runtime {
    const rt = this.runtimes.get(sessionId);
    if (!rt) throw new Error('Agent session not found.');
    return rt;
  }

  write(sessionId: string, data: string): void {
    this.runtime(sessionId).proc?.write(data);
  }

  resize(sessionId: string, cols: number, rows: number): void {
    const rt = this.runtime(sessionId);
    rt.cols = Math.max(20, Math.min(400, Math.floor(cols)));
    rt.rows = Math.max(5, Math.min(200, Math.floor(rows)));
    try {
      rt.proc?.resize(rt.cols, rt.rows);
    } catch {
      /* ignore resize on exited process */
    }
  }

  getBuffer(sessionId: string): string {
    return this.runtime(sessionId).buffer;
  }

  stop(sessionId: string): AgentSession {
    const rt = this.runtime(sessionId);
    if (rt.proc) {
      rt.manualStop = true;
      try {
        rt.proc.kill();
      } catch {
        /* ignore */
      }
      rt.proc = undefined;
    }
    rt.info.status = 'stopped';
    rt.info.exitCode = rt.info.exitCode ?? null;
    this.notify(rt.info);
    return { ...rt.info };
  }

  restart(sessionId: string): AgentSession {
    const rt = this.runtime(sessionId);
    if (rt.proc) {
      rt.manualStop = true;
      try {
        rt.proc.kill();
      } catch {
        /* ignore */
      }
      rt.proc = undefined;
    }
    rt.manualStop = false;
    rt.buffer = '';
    this.spawnPty(rt);
    return { ...rt.info };
  }

  async remove(sessionId: string, force = false, deleteWorktree = true): Promise<void> {
    const rt = this.runtime(sessionId);
    if (rt.proc) this.stop(sessionId);
    if (deleteWorktree) {
      await this.git.invoke(rt.info.repoPath, 'removeWorktree', { path: rt.info.worktreePath, force });
    }
    this.runtimes.delete(sessionId);
    this.persist();
    this.emit({ sessionId, type: 'removed' });
  }

  async refreshStatus(sessionId: string): Promise<AgentSession> {
    const rt = this.runtime(sessionId);
    if (!existsSync(rt.info.worktreePath)) return { ...rt.info };
    try {
      const snap = await this.git.snapshot(rt.info.worktreePath);
      rt.info.changedFiles = snap.files.length;
      rt.info.hasChanges = snap.files.length > 0;
      rt.info.ahead = snap.ahead;
      rt.info.behind = snap.behind;
    } catch {
      /* worktree might be removed */
    }
    this.notify(rt.info);
    return { ...rt.info };
  }

  async invoke<A extends AgentAction>(action: A, rawArgs: AgentCallMap[A]['args']): Promise<AgentCallMap[A]['result']> {
    const args = rawArgs as Record<string, unknown>;
    switch (action) {
      case 'detect':
        return this.detect(true) as AgentCallMap[A]['result'];
      case 'listSessions':
        return this.listSessions() as AgentCallMap[A]['result'];
      case 'createSession':
        return (await this.createSession(args as unknown as Parameters<AgentService['createSession']>[0])) as AgentCallMap[A]['result'];
      case 'write':
        this.write(String(args.sessionId), String(args.data));
        return undefined as AgentCallMap[A]['result'];
      case 'resize':
        this.resize(String(args.sessionId), Number(args.cols), Number(args.rows));
        return undefined as AgentCallMap[A]['result'];
      case 'getBuffer':
        return this.getBuffer(String(args.sessionId)) as AgentCallMap[A]['result'];
      case 'stop':
        return this.stop(String(args.sessionId)) as AgentCallMap[A]['result'];
      case 'restart':
        return this.restart(String(args.sessionId)) as AgentCallMap[A]['result'];
      case 'remove':
        await this.remove(String(args.sessionId), Boolean(args.force), args.deleteWorktree !== false);
        return undefined as AgentCallMap[A]['result'];
      case 'refreshStatus':
        return (await this.refreshStatus(String(args.sessionId))) as AgentCallMap[A]['result'];
      default: {
        const never: never = action;
        throw new Error(`Unknown agent action: ${String(never)}`);
      }
    }
  }

  dispose(): void {
    for (const rt of this.runtimes.values()) {
      if (rt.proc) {
        rt.manualStop = true;
        try {
          rt.proc.kill();
        } catch {
          /* ignore */
        }
      }
    }
  }
}

function baseName(p: string): string {
  return basename(p);
}

function customCommandPreview(cmd: string): string {
  return cmd ? parseArgs(cmd)[0] ?? '' : '';
}
