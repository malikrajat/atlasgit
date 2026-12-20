import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InteractiveRebasePlan } from '../../shared/types';
import type { GitRunner } from './runner';
import { validateRepo } from './repository';
import { resolveCommit } from './branching';

export interface InteractiveRebasePlanInfo {
  head: string;
  upstream: string;
  onto?: string;
  steps: { sha: string; subject: string; author: string; date: string }[];
}

interface RebasePlanFile {
  todo: string;
  messages: { kind: 'reword' | 'squash'; message: string | null }[];
}

const HELPER_SOURCE = String.raw`
const fs = require('fs');
const [, , mode, planPath, filePath] = process.argv;
let plan;
try { plan = JSON.parse(fs.readFileSync(planPath, 'utf8')); } catch (e) { process.exit(0); }
if (mode === 'seq') {
  fs.writeFileSync(filePath, plan.todo, 'utf8');
  process.exit(0);
}
if (mode === 'msg') {
  if (Array.isArray(plan.messages) && plan.messages.length > 0) {
    const next = plan.messages.shift();
    fs.writeFileSync(planPath, JSON.stringify(plan), 'utf8');
    if (next && typeof next.message === 'string') {
      fs.writeFileSync(filePath, next.message.endsWith('\n') ? next.message : next.message + '\n', 'utf8');
    }
  }
  process.exit(0);
}
process.exit(0);
`;

function helperPath(): string {
  const p = join(tmpdir(), 'atlasgit-rebase-helper.cjs');
  if (!existsSync(p)) writeFileSync(p, HELPER_SOURCE, 'utf8');
  return p;
}

export function planStatePath(gitDir: string): string {
  return join(gitDir, 'atlasgit-rebase-plan.json');
}

export function editorCommandFor(planPath: string, mode: 'seq' | 'msg'): string {
  const exe = process.execPath.replace(/\\/g, '/');
  const helper = helperPath().replace(/\\/g, '/');
  const plan = planPath.replace(/\\/g, '/');
  return `"${exe}" "${helper}" ${mode} "${plan}"`;
}

export async function getInteractiveRebasePlan(runner: GitRunner, repoPath: string, upstream: string, onto?: string): Promise<InteractiveRebasePlanInfo> {
  const v = await validateRepo(runner, repoPath);
  const up = await resolveCommit(runner, v, upstream);
  const head = (await runner.text(v.path, ['rev-parse', '--verify', 'HEAD'], { env: { GIT_OPTIONAL_LOCKS: '0' } })).trim();
  const out = (await runner.run(v.path, ['log', '--reverse', '--format=%H%x1f%s%x1f%an%x1f%aI', `${up}..HEAD`], { env: { GIT_OPTIONAL_LOCKS: '0' } })).stdout;
  const steps: InteractiveRebasePlanInfo['steps'] = [];
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [sha, subject, author, date] = line.split('\x1f');
    steps.push({ sha, subject, author, date });
  }
  if (steps.length === 0) throw new Error('No commits are available after the selected base commit.');
  return { head, upstream: up, onto: onto ? await resolveCommit(runner, v, onto) : undefined, steps };
}

export async function runInteractiveRebase(runner: GitRunner, repoPath: string, plan: InteractiveRebasePlan): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const upstream = await resolveCommit(runner, v, plan.upstream);
  const onto = plan.onto ? await resolveCommit(runner, v, plan.onto) : undefined;
  if (!plan.steps.length) throw new Error('Interactive rebase plan has no commits.');
  const allowed = new Set(['pick', 'reword', 'edit', 'squash', 'fixup', 'drop']);
  const seen = new Set<string>();
  for (const step of plan.steps) {
    if (!allowed.has(step.action)) throw new Error(`Unsupported rebase action: ${step.action}`);
    if (seen.has(step.sha)) throw new Error('A commit appears twice in the rebase plan.');
    seen.add(step.sha);
  }
  // Fetch original messages for squash combinations.
  const fullMessages: Record<string, string> = {};
  for (const step of plan.steps) {
    const sha = await resolveCommit(runner, v, step.sha);
    const body = (await runner.run(v.path, ['show', '-s', '--format=%B', sha], { env: { GIT_OPTIONAL_LOCKS: '0' } })).stdout.trim();
    fullMessages[step.sha] = body || step.message || '';
  }

  const todoLines: string[] = [];
  const messages: RebasePlanFile['messages'] = [];
  let groupBase: { sha: string; message: string } | null = null;
  let groupSquashBodies: string[] = [];
  let groupHasSquash = false;

  const flushGroup = (): void => {
    if (!groupBase) return;
    if (groupHasSquash) {
      const combined = [groupBase.message, ...groupSquashBodies].filter(Boolean).join('\n\n');
      messages.push({ kind: 'squash', message: combined });
    }
    groupBase = null;
    groupSquashBodies = [];
    groupHasSquash = false;
  };

  for (const step of plan.steps) {
    const sha = step.sha;
    todoLines.push(`${step.action} ${sha}`);
    if (step.action === 'pick' || step.action === 'reword' || step.action === 'edit') {
      flushGroup();
      const msg = step.action === 'reword' && step.message?.trim() ? step.message.trim() : fullMessages[sha];
      // A reword opens the editor; push a queue entry so a custom message (if given) is applied.
      if (step.action === 'reword') messages.push({ kind: 'reword', message: step.message?.trim() ? msg : null });
      groupBase = { sha, message: step.action === 'reword' && step.message?.trim() ? step.message.trim() : fullMessages[sha] };
    } else if (step.action === 'squash') {
      groupHasSquash = true;
      groupSquashBodies.push(fullMessages[sha]);
    } else if (step.action === 'fixup') {
      // fixup discards this commit's message and does not open an editor.
    } else if (step.action === 'drop') {
      flushGroup();
    }
  }
  flushGroup();

  const planPath = planStatePath(v.gitDir);
  const planFile: RebasePlanFile = { todo: todoLines.join('\n') + '\n', messages };
  writeFileSync(planPath, JSON.stringify(planFile), 'utf8');
  const args = ['rebase', '-i'];
  if (onto) args.push('--onto', onto, upstream);
  else args.push(upstream);
  try {
    await runner.run(v.path, args, {
      timeoutMs: 600000,
      env: {
        GIT_SEQUENCE_EDITOR: editorCommandFor(planPath, 'seq'),
        GIT_EDITOR: editorCommandFor(planPath, 'msg'),
        GIT_REBASE_EDITOR: editorCommandFor(planPath, 'msg'),
      },
    });
  } catch (err) {
    // If Git stopped because of conflict or an `edit` step, keep the plan file for continuation/abort.
    const stillRebasing = existsSync(join(v.gitDir, 'rebase-merge')) || existsSync(join(v.gitDir, 'rebase-apply'));
    if (!stillRebasing) {
      try {
        rmSync(planPath, { force: true });
      } catch {
        /* ignore */
      }
    }
    throw err;
  }
  try {
    rmSync(planPath, { force: true });
  } catch {
    /* ignore */
  }
}

export function cleanupRebasePlan(gitDir: string): void {
  try {
    rmSync(planStatePath(gitDir), { force: true });
  } catch {
    /* ignore */
  }
}

export function readRebasePlanFile(gitDir: string): RebasePlanFile | null {
  try {
    const p = planStatePath(gitDir);
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, 'utf8')) as RebasePlanFile;
  } catch {
    return null;
  }
}
