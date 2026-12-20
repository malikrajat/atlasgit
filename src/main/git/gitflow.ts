import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GitflowBranchType, GitflowConfig, GitflowPendingAction, GitflowStatus } from '../../shared/types';
import { DEFAULT_GITFLOW } from '../../shared/defaults';
import type { GitRunner } from './runner';
import { getRepoSnapshot, validateRepo, type ValidatedRepo } from './repository';
import { validateBranchName } from './branching';

const CONF: Record<keyof Pick<GitflowConfig, 'main' | 'develop' | 'featurePrefix' | 'releasePrefix' | 'hotfixPrefix' | 'versionTagPrefix' | 'tagMessage' | 'rebaseFeatureOnDevelop' | 'keepSubmodulesUpToDate'>, string> = {
  main: 'gitflow.branch.master',
  develop: 'gitflow.branch.develop',
  featurePrefix: 'gitflow.prefix.feature',
  releasePrefix: 'gitflow.prefix.release',
  hotfixPrefix: 'gitflow.prefix.hotfix',
  versionTagPrefix: 'gitflow.prefix.versiontag',
  tagMessage: 'gitflow.tag.message',
  rebaseFeatureOnDevelop: 'atlasgit.gitflow.rebaseFeatureOnDevelop',
  keepSubmodulesUpToDate: 'atlasgit.gitflow.keepSubmodulesUpToDate',
};

function pendingPath(gitDir: string): string {
  return join(gitDir, 'atlasgit-gitflow.json');
}

function readPending(gitDir: string): GitflowPendingAction | undefined {
  try {
    const p = pendingPath(gitDir);
    if (!existsSync(p)) return undefined;
    return JSON.parse(readFileSync(p, 'utf8')) as GitflowPendingAction;
  } catch {
    return undefined;
  }
}

function savePending(gitDir: string, pending: GitflowPendingAction): void {
  writeFileSync(pendingPath(gitDir), JSON.stringify(pending, null, 2), 'utf8');
}

function clearPending(gitDir: string): void {
  try {
    rmSync(pendingPath(gitDir), { force: true });
  } catch {
    /* ignore */
  }
}

async function localBranchExists(runner: GitRunner, v: ValidatedRepo, name: string): Promise<boolean> {
  try {
    await runner.run(v.path, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`], { env: { GIT_OPTIONAL_LOCKS: '0' } });
    return true;
  } catch {
    return false;
  }
}

async function isAncestor(runner: GitRunner, v: ValidatedRepo, ancestor: string, descendant: string): Promise<boolean> {
  const res = await runner.run(v.path, ['merge-base', '--is-ancestor', ancestor, descendant], { allowExitCodes: [0, 1], env: { GIT_OPTIONAL_LOCKS: '0' } });
  return res.exitCode === 0;
}

export async function getGitflowConfig(runner: GitRunner, v: ValidatedRepo): Promise<{ config: GitflowConfig; hasConfig: boolean }> {
  const config: GitflowConfig = { ...DEFAULT_GITFLOW };
  let hasConfig = false;
  for (const key of Object.keys(CONF) as (keyof typeof CONF)[]) {
    try {
      const val = (await runner.text(v.path, ['config', '--local', '--get', CONF[key]], { env: { GIT_OPTIONAL_LOCKS: '0' } })).trim();
      if (val !== '') {
        if (key === 'rebaseFeatureOnDevelop' || key === 'keepSubmodulesUpToDate') (config[key] as boolean) = val === 'true';
        else (config[key] as string) = val;
        hasConfig = true;
      }
    } catch {
      /* default */
    }
  }
  return { config, hasConfig };
}

export async function getGitflowStatus(runner: GitRunner, repoPath: string): Promise<GitflowStatus> {
  const v = await validateRepo(runner, repoPath);
  const { config, hasConfig } = await getGitflowConfig(runner, v);
  const [mainExists, developExists] = await Promise.all([localBranchExists(runner, v, config.main), localBranchExists(runner, v, config.develop)]);
  const out = await runner.text(v.path, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'], { env: { GIT_OPTIONAL_LOCKS: '0' } });
  const names = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const features = names.filter((n) => config.featurePrefix && n.startsWith(config.featurePrefix) && n !== config.develop && n !== config.main).map((n) => n.slice(config.featurePrefix.length));
  const releases = names.filter((n) => config.releasePrefix && n.startsWith(config.releasePrefix) && n !== config.develop && n !== config.main).map((n) => n.slice(config.releasePrefix.length));
  const hotfixes = names.filter((n) => config.hotfixPrefix && n.startsWith(config.hotfixPrefix) && n !== config.develop && n !== config.main).map((n) => n.slice(config.hotfixPrefix.length));
  return {
    initialized: hasConfig && mainExists && developExists,
    config,
    branches: { features, releases, hotfixes },
    pending: readPending(v.gitDir),
  };
}

export async function validateGitflowConfig(runner: GitRunner, config: GitflowConfig): Promise<void> {
  await validateBranchName(runner, config.main);
  await validateBranchName(runner, config.develop);
  if (config.main === config.develop) throw new Error('Main and develop branches must be different.');
  for (const prefix of [config.featurePrefix, config.releasePrefix, config.hotfixPrefix]) {
    if (!prefix || /\s/.test(prefix) || prefix.startsWith('-') || prefix.startsWith('/') || prefix.includes('..')) throw new Error(`Invalid Gitflow prefix: "${prefix}"`);
    await validateBranchName(runner, `${prefix}probe`);
  }
  if (/[~^:?*[\\\s]/.test(config.versionTagPrefix)) throw new Error('Invalid version tag prefix');
}

export async function saveGitflowConfig(runner: GitRunner, repoPath: string, config: GitflowConfig): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  await validateGitflowConfig(runner, config);
  const pairs: [string, string][] = [
    [CONF.main, config.main], [CONF.develop, config.develop], [CONF.featurePrefix, config.featurePrefix],
    [CONF.releasePrefix, config.releasePrefix], [CONF.hotfixPrefix, config.hotfixPrefix], [CONF.versionTagPrefix, config.versionTagPrefix],
    [CONF.tagMessage, config.tagMessage || 'Release {version}'],
    [CONF.rebaseFeatureOnDevelop, String(Boolean(config.rebaseFeatureOnDevelop))],
    [CONF.keepSubmodulesUpToDate, String(Boolean(config.keepSubmodulesUpToDate))],
  ];
  for (const [k, val] of pairs) await runner.run(v.path, ['config', '--local', k, val]);
}

export async function initGitflow(runner: GitRunner, repoPath: string, config: GitflowConfig): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  await saveGitflowConfig(runner, v.path, config);
  if (!(await localBranchExists(runner, v, config.main))) throw new Error(`Main branch "${config.main}" does not exist.`);
  if (!(await localBranchExists(runner, v, config.develop))) {
    await runner.run(v.path, ['branch', config.develop, config.main]);
  }
}

export async function startGitflow(runner: GitRunner, repoPath: string, type: GitflowBranchType, name: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const { config } = await getGitflowConfig(runner, v);
  const prefix = type === 'feature' ? config.featurePrefix : type === 'release' ? config.releasePrefix : config.hotfixPrefix;
  // Feature and release branches start from develop; hotfixes start from main.
  const base = type === 'hotfix' ? config.main : config.develop;
  const cleanName = name.trim();
  if (!cleanName) throw new Error('Name is required');
  if (/\s/.test(cleanName) || cleanName.startsWith('-')) throw new Error('Name cannot contain spaces or start with "-"');
  const branch = cleanName.startsWith(prefix) ? cleanName : `${prefix}${cleanName}`;
  await validateBranchName(runner, branch);
  if (await localBranchExists(runner, v, branch)) throw new Error(`Branch already exists: ${branch}`);
  if (!(await localBranchExists(runner, v, base))) throw new Error(`Base branch "${base}" does not exist. Initialize Gitflow first.`);
  await runner.run(v.path, ['switch', '-c', branch, base]);
}

export async function finishGitflow(runner: GitRunner, repoPath: string, type: GitflowBranchType, name: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const { config } = await getGitflowConfig(runner, v);
  const prefix = type === 'feature' ? config.featurePrefix : type === 'release' ? config.releasePrefix : config.hotfixPrefix;
  const cleanName = name.trim().replace(new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), '');
  const branch = `${prefix}${cleanName}`;
  let pending = readPending(v.gitDir);
  if (pending && (pending.type !== type || pending.branch !== branch)) throw new Error(`Another Gitflow finish is pending for ${pending.branch}. Continue or abort it first.`);
  if (!pending) {
    if (!(await localBranchExists(runner, v, branch))) throw new Error(`Branch not found: ${branch}`);
    if (!(await localBranchExists(runner, v, config.develop))) throw new Error(`Develop branch "${config.develop}" does not exist.`);
    let steps: string[];
    if (type === 'feature') {
      steps = config.rebaseFeatureOnDevelop ? ['rebase-feature', 'merge-develop', 'cleanup'] : ['merge-develop', 'cleanup'];
    } else {
      steps = ['merge-main', 'tag', 'merge-develop', 'cleanup'];
    }
    pending = {
      type, action: 'finish', branch, version: type === 'feature' ? undefined : cleanName, config,
      step: steps[0], stepIndex: 0, inProgress: false, steps,
    };
    savePending(v.gitDir, pending);
  }
  const steps = pending.steps ?? (type === 'feature' ? ['merge-develop', 'cleanup'] : ['merge-main', 'tag', 'merge-develop', 'cleanup']);
  const envEditor = { GIT_EDITOR: 'true' };

  let guard = 0;
  while ((pending.stepIndex ?? 0) < steps.length && guard < 20) {
    guard += 1;
    const index = pending.stepIndex ?? 0;
    const step = steps[index];
    pending.step = step;
    let snap = await getRepoSnapshot(runner, v.path, v);

    if (snap.operation.kind === 'rebase' && pending.inProgress) {
      if (snap.operation.conflicts.length > 0) throw new Error('Resolve all rebase conflicts and stage them before continuing.');
      await runner.run(v.path, ['rebase', '--continue'], { env: envEditor, timeoutMs: 300000 });
      snap = await getRepoSnapshot(runner, v.path, v);
      if (snap.operation.kind === 'rebase') throw new Error('Rebase stopped again. Resolve remaining conflicts and continue.');
      pending.stepIndex = index + 1;
      pending.inProgress = false;
      savePending(v.gitDir, pending);
      continue;
    }
    if (snap.operation.kind === 'merge' && pending.inProgress) {
      if (snap.operation.conflicts.length > 0) throw new Error('Resolve all merge conflicts and stage them before continuing.');
      await runner.run(v.path, ['commit', '--no-edit'], { env: envEditor });
      snap = await getRepoSnapshot(runner, v.path, v);
      if (snap.operation.kind === 'merge') throw new Error('Merge could not be completed.');
      pending.stepIndex = index + 1;
      pending.inProgress = false;
      savePending(v.gitDir, pending);
      continue;
    }
    if (snap.operation.kind && !pending.inProgress) {
      throw new Error(`A ${snap.operation.kind} operation is already in progress. Finish or abort it first.`);
    }

    if (step === 'rebase-feature') {
      await runner.run(v.path, ['switch', branch]);
      pending.inProgress = true;
      savePending(v.gitDir, pending);
      await runner.run(v.path, ['rebase', config.develop], { env: envEditor, timeoutMs: 300000 });
      pending.stepIndex = index + 1;
      pending.inProgress = false;
      savePending(v.gitDir, pending);
      continue;
    }

    if (step === 'merge-main' || step === 'merge-develop') {
      const target = step === 'merge-main' ? config.main : config.develop;
      // Feature branches merge themselves back into develop; release/hotfix finish merges main (which now
      // contains the release merge/tag) back into develop so the tagged history is reachable from both.
      const source = step === 'merge-develop' && type !== 'feature' ? config.main : branch;
      if (!(await localBranchExists(runner, v, target))) throw new Error(`Target branch "${target}" does not exist.`);
      if (await isAncestor(runner, v, source, target)) {
        pending.stepIndex = index + 1;
        pending.inProgress = false;
        savePending(v.gitDir, pending);
        continue;
      }
      await runner.run(v.path, ['switch', target]);
      pending.inProgress = true;
      savePending(v.gitDir, pending);
      await runner.run(v.path, ['merge', '--no-ff', '-m', `Merge branch '${source}' into ${target}`, source], { timeoutMs: 300000, env: envEditor });
      pending.stepIndex = index + 1;
      pending.inProgress = false;
      savePending(v.gitDir, pending);
      continue;
    }

    if (step === 'tag') {
      const version = pending.version ?? cleanName;
      const tag = `${config.versionTagPrefix}${version}`;
      const message = (config.tagMessage || 'Release {version}').replace(/\{version\}/g, version);
      // Fail if the tag already exists; it is not ours to overwrite.
      try {
        await runner.run(v.path, ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], { env: { GIT_OPTIONAL_LOCKS: '0' } });
        throw new Error(`Tag already exists: ${tag}`);
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Tag already exists')) throw err;
      }
      await runner.run(v.path, ['tag', '-a', tag, '-m', message, config.main], { env: envEditor });
      pending.stepIndex = index + 1;
      savePending(v.gitDir, pending);
      continue;
    }

    if (step === 'cleanup') {
      if (await localBranchExists(runner, v, branch)) {
        await runner.run(v.path, ['branch', '-d', '--', branch]);
      }
      clearPending(v.gitDir);
      return;
    }
    throw new Error(`Unknown Gitflow step: ${step}`);
  }
  throw new Error('Gitflow finish did not reach a terminal state.');
}

export async function abortGitflow(runner: GitRunner, repoPath: string): Promise<void> {
  const v = await validateRepo(runner, repoPath);
  const pending = readPending(v.gitDir);
  if (!pending) throw new Error('No pending Gitflow action to abort.');
  const snap = await getRepoSnapshot(runner, v.path, v);
  if (snap.operation.kind === 'merge') await runner.run(v.path, ['merge', '--abort'], { env: { GIT_EDITOR: 'true' } });
  else if (snap.operation.kind === 'rebase') await runner.run(v.path, ['rebase', '--abort'], { env: { GIT_EDITOR: 'true' } });
  clearPending(v.gitDir);
}

export function hasPendingGitflow(gitDir: string): boolean {
  return Boolean(readPending(gitDir));
}
