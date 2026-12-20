import type {
  ChangedFileStat, CommitDetails, FileKind, GraphCommit, GraphData, GraphOptions, RefDecoration,
} from '../../shared/types';
import type { GitRunner } from './runner';
import { getRepoSnapshot, parseRefs, parseRemoteList, validateRepo, type ValidatedRepo } from './repository';

const LOG_FIELDS = ['%H', '%P', '%an', '%ae', '%aI', '%cn', '%ce', '%cI', '%s', '%b', '%G?'].join('%x1f');
const REF_FORMAT = '%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(HEAD)%00%(contents:subject)%00%(taggerdate:iso-strict)%00%(creatordate:iso-strict)%00';

export function parseCommitLog(stdout: string): GraphCommit[] {
  const commits: GraphCommit[] = [];
  for (const rec of stdout.split('\0')) {
    const trimmed = rec.replace(/^\n+/, '');
    if (!trimmed) continue;
    const f = trimmed.split('\x1f');
    if (f.length < 10) continue;
    const sha = f[0].trim();
    if (!/^[0-9a-f]{7,64}$/i.test(sha)) continue;
    const parents = f[1].trim() ? f[1].trim().split(/\s+/) : [];
    commits.push({
      sha,
      parents,
      authorName: f[2] ?? '',
      authorEmail: f[3] ?? '',
      authorDate: f[4] ?? '',
      committerName: f[5] ?? '',
      committerEmail: f[6] ?? '',
      committerDate: f[7] ?? '',
      subject: f[8] ?? '',
      body: (f[9] ?? '').replace(/\s+$/, ''),
      decorations: [],
      signature: (f[10] ?? '').trim() || undefined,
    });
  }
  return commits;
}

export async function buildDecorations(runner: GitRunner, v: ValidatedRepo): Promise<{ bySha: Record<string, RefDecoration[]>; stashShas: Set<string>; headSha?: string }> {
  const [refsOut, stashOut, headShaRaw] = await Promise.all([
    runner.text(v.path, ['for-each-ref', `--format=${REF_FORMAT}`, 'refs/heads', 'refs/remotes', 'refs/tags']).catch(() => ''),
    runner.text(v.path, ['stash', 'list', '--format=%gd%x00%H']).catch(() => ''),
    runner.text(v.path, ['rev-parse', '--verify', 'HEAD']).catch(() => ''),
  ]);
  const remotesOut = await runner.text(v.path, ['remote', '-v']).catch(() => '');
  const remotes = parseRemoteList(remotesOut);
  const { branches, tags } = parseRefs(refsOut, remotes);
  const bySha: Record<string, RefDecoration[]> = {};
  const add = (sha: string, deco: RefDecoration): void => {
    const list = bySha[sha] ?? [];
    if (!list.some((d) => d.type === deco.type && d.fullName === deco.fullName)) list.push(deco);
    bySha[sha] = list;
  };
  for (const b of branches) {
    if (b.isRemote) {
      add(b.sha, { type: 'remote', name: b.name, fullName: b.ref, colorSeed: b.remote ? `${b.remote}/${b.remoteBranch ?? b.name}` : b.name });
    } else if (b.isCurrent) {
      add(b.sha, { type: 'head', name: b.name, fullName: b.ref, colorSeed: b.name, isCurrent: true });
    } else {
      add(b.sha, { type: 'local', name: b.name, fullName: b.ref, colorSeed: b.name });
    }
  }
  for (const t of tags) add(t.targetSha, { type: 'tag', name: t.name, fullName: t.ref, colorSeed: `tag:${t.name}` });
  const stashShas = new Set<string>();
  for (const line of stashOut.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [selector, sha] = line.split('\0');
    if (!sha) continue;
    stashShas.add(sha);
    add(sha, { type: 'stash', name: selector, fullName: 'refs/stash', colorSeed: 'stash' });
  }
  const headSha = headShaRaw.trim() || undefined;
  // Detached HEAD decoration is important for graph clarity.
  if (headSha && !Object.values(bySha).flat().some((d) => d.type === 'head' && d.fullName === 'HEAD')) {
    const currentBranch = branches.find((b) => b.isCurrent);
    if (!currentBranch) add(headSha, { type: 'head', name: 'HEAD (detached)', fullName: 'HEAD', colorSeed: 'detached', isCurrent: true });
  }
  return { bySha, stashShas, headSha };
}

export async function getGraph(runner: GitRunner, repoPath: string, options: GraphOptions = {}, preValidated?: ValidatedRepo): Promise<GraphData> {
  const v = preValidated ?? (await validateRepo(runner, repoPath));
  const limit = Math.max(1, Math.min(options.limit ?? 1500, 50000));
  const skip = Math.max(0, options.skip ?? 0);
  const snapshotPromise = getRepoSnapshot(runner, v.path, v);
  const decoPromise = buildDecorations(runner, v);
  const env = { GIT_OPTIONAL_LOCKS: '0' };

  let logOut = '';
  try {
    const args = ['log', '-z', '--topo-order', `--max-count=${limit + 1}`, `--skip=${skip}`, `--format=${LOG_FIELDS}`];
    if (options.firstParent) args.push('--first-parent');
    if (options.headOnly) {
      args.push('HEAD');
    } else if (options.allRefs === false) {
      args.push('HEAD');
    } else if (options.includeStash === false) {
      args.push('--branches', '--remotes', '--tags', 'HEAD');
    } else {
      args.push('--all', 'HEAD');
    }
    logOut = (await runner.run(v.path, args, { env })).stdout;
  } catch {
    logOut = '';
  }

  const [snapshot, deco] = await Promise.all([snapshotPromise, decoPromise]);
  let commits = parseCommitLog(logOut);
  let hasMore = false;
  if (commits.length > limit) {
    commits = commits.slice(0, limit);
    hasMore = true;
  }
  for (const c of commits) {
    const decos = deco.bySha[c.sha] ?? [];
    // Put head first, then local, remote, tag, stash.
    const order: Record<string, number> = { head: 0, local: 1, remote: 2, tag: 3, stash: 4 };
    c.decorations = [...decos].sort((a, b) => order[a.type] - order[b.type] || a.name.localeCompare(b.name));
    c.isStash = deco.stashShas.has(c.sha);
    c.isHead = c.sha === deco.headSha;
  }

  // WIP additions/deletions from real diffs (best-effort; never blocks graph).
  let additions = 0;
  let deletions = 0;
  try {
    const [wt, cached] = await Promise.all([
      runner.run(v.path, ['diff', '--numstat'], { env }).then((r) => r.stdout).catch(() => ''),
      runner.run(v.path, ['diff', '--cached', '--numstat'], { env }).then((r) => r.stdout).catch(() => ''),
    ]);
    for (const block of [wt, cached]) {
      for (const line of block.split(/\r?\n/)) {
        const m = /^(\d+|-)\t(\d+|-)\t/.exec(line);
        if (!m) continue;
        if (m[1] !== '-') additions += Number(m[1]);
        if (m[2] !== '-') deletions += Number(m[2]);
      }
    }
  } catch {
    /* best effort */
  }

  return {
    commits,
    totalLoaded: skip + commits.length,
    hasMore,
    headSha: deco.headSha,
    wip: {
      parents: snapshot.head.sha ? [snapshot.head.sha] : [],
      filesChanged: snapshot.files.length,
      additions,
      deletions,
      operationKind: snapshot.operation.kind,
    },
  };
}

export function parseNumstatZ(stdout: string): { path: string; origPath?: string; additions: number; deletions: number; binary: boolean }[] {
  const tokens = stdout.split('\0');
  const out: { path: string; origPath?: string; additions: number; deletions: number; binary: boolean }[] = [];
  let i = 0;
  while (i < tokens.length) {
    const rec = tokens[i];
    i += 1;
    if (!rec) continue;
    const parts = rec.split('\t');
    if (parts.length < 3) continue;
    const addRaw = parts[0];
    const delRaw = parts[1];
    const third = parts.slice(2).join('\t');
    const additions = addRaw === '-' ? 0 : Number(addRaw) || 0;
    const deletions = delRaw === '-' ? 0 : Number(delRaw) || 0;
    const binary = addRaw === '-' || delRaw === '-';
    if (third === '') {
      const oldPath = tokens[i] ?? '';
      const newPath = tokens[i + 1] ?? oldPath;
      i += 2;
      out.push({ path: newPath, origPath: oldPath, additions, deletions, binary });
    } else {
      out.push({ path: third, additions, deletions, binary });
    }
  }
  return out;
}

export function parseNameStatusZ(stdout: string): { status: string; kind: FileKind; path: string; origPath?: string }[] {
  const tokens = stdout.split('\0');
  const out: { status: string; kind: FileKind; path: string; origPath?: string }[] = [];
  let i = 0;
  const kindOf = (s: string): FileKind => {
    const c = s[0];
    if (c === 'A') return 'added';
    if (c === 'D') return 'deleted';
    if (c === 'R') return 'renamed';
    if (c === 'C') return 'copied';
    if (c === 'T') return 'typechange';
    if (c === 'U') return 'conflicted';
    return 'modified';
  };
  while (i < tokens.length) {
    const code = tokens[i];
    i += 1;
    if (!code) continue;
    const kind = kindOf(code);
    if (kind === 'renamed' || kind === 'copied') {
      const origPath = tokens[i] ?? '';
      const path = tokens[i + 1] ?? origPath;
      i += 2;
      out.push({ status: code, kind, path, origPath });
    } else {
      const path = tokens[i] ?? '';
      i += 1;
      out.push({ status: code, kind, path });
    }
  }
  return out;
}

export async function getCommitDetails(runner: GitRunner, repoPath: string, sha: string): Promise<CommitDetails> {
  const v = await validateRepo(runner, repoPath);
  const env = { GIT_OPTIONAL_LOCKS: '0' };
  const metaOut = await runner.text(v.path, ['show', '-s', `--format=${LOG_FIELDS}`, sha], { env });
  const commits = parseCommitLog(metaOut + '\0');
  const c = commits[0];
  if (!c) throw new Error(`Commit not found: ${sha}`);
  const isRoot = c.parents.length === 0;
  const isMerge = c.parents.length > 1;

  let numstatOut = '';
  let nameStatusOut = '';
  if (isRoot) {
    numstatOut = (await runner.run(v.path, ['show', '--numstat', '--format=', '-M', '-z', sha], { env })).stdout;
    nameStatusOut = (await runner.run(v.path, ['show', '--name-status', '--format=', '-M', '-z', sha], { env })).stdout;
  } else {
    const base = `${sha}^1`;
    numstatOut = (await runner.run(v.path, ['diff', '--numstat', '-M', '-z', base, sha], { env })).stdout;
    nameStatusOut = (await runner.run(v.path, ['diff', '--name-status', '-M', '-z', base, sha], { env })).stdout;
  }
  const stats = parseNumstatZ(numstatOut);
  const statuses = parseNameStatusZ(nameStatusOut);
  const files: ChangedFileStat[] = stats.map((s) => {
    const st = statuses.find((x) => x.path === s.path);
    const kind = st?.kind ?? (s.origPath ? 'renamed' : s.additions > 0 && s.deletions === 0 && isRoot ? 'added' : 'modified');
    return {
      path: s.path,
      origPath: s.origPath ?? st?.origPath,
      kind,
      indexStatus: st?.status?.[0] ?? (kind === 'added' ? 'A' : kind === 'deleted' ? 'D' : 'M'),
      worktreeStatus: '.',
      staged: false,
      unstaged: false,
      conflicted: false,
      additions: s.additions,
      deletions: s.deletions,
      binary: s.binary || undefined,
    };
  });
  let notes = '';
  try {
    notes = (await runner.text(v.path, ['notes', 'show', sha], { env })).trim();
  } catch {
    notes = '';
  }
  return {
    sha: c.sha,
    parents: c.parents,
    authorName: c.authorName,
    authorEmail: c.authorEmail,
    authorDate: c.authorDate,
    committerName: c.committerName,
    committerEmail: c.committerEmail,
    committerDate: c.committerDate,
    subject: c.subject,
    body: c.body,
    signature: c.signature,
    files,
    stats: {
      filesChanged: files.length,
      additions: files.reduce((n, f) => n + f.additions, 0),
      deletions: files.reduce((n, f) => n + f.deletions, 0),
    },
    notes: notes || undefined,
  };
}
