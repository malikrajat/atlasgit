// Pure commit-graph lane layout. Shared by renderer and unit tests.
import type { RefDecoration } from './types';

export const GRAPH_PALETTE = [
  '#3b9dff',
  '#2dd4bf',
  '#a78bfa',
  '#f59e0b',
  '#f472b6',
  '#38bdf8',
  '#fb7185',
  '#84cc16',
  '#c084fc',
  '#f97316',
];

export interface GraphLayoutInput {
  sha: string;
  parents: string[];
  decorations?: RefDecoration[];
  isStash?: boolean;
}

export interface GraphNodeLayout {
  sha: string;
  row: number;
  lane: number;
  colorIndex: number;
  extraLanes: number[];
  isStash: boolean;
  isMerge: boolean;
  isHead: boolean;
}

export interface GraphEdgeLayout {
  fromRow: number;
  toRow: number;
  fromLane: number;
  toLane: number;
  colorIndex: number;
  kind: 'parent' | 'merge';
}

export interface GraphLayout {
  rows: GraphNodeLayout[];
  bySha: Record<string, GraphNodeLayout>;
  edges: GraphEdgeLayout[];
  laneCount: number;
  headLane: number;
  headColor: number;
  wipEdgeToRow: number | null;
}

interface LaneSlot {
  sha: string;
  colorIndex: number;
}

export function hashColor(seed: string, paletteLength = GRAPH_PALETTE.length): number {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return h % paletteLength;
}

function colorSeedFor(commit: GraphLayoutInput): string {
  const decos = commit.decorations ?? [];
  const head = decos.find((d) => d.type === 'head');
  if (head) return head.colorSeed || head.name;
  const local = decos.find((d) => d.type === 'local');
  if (local) return local.colorSeed || local.name;
  const remote = decos.find((d) => d.type === 'remote');
  if (remote) return remote.colorSeed || remote.fullName;
  const tag = decos.find((d) => d.type === 'tag');
  if (tag) return `tag:${tag.name}`;
  if (commit.isStash) return 'stash';
  return commit.sha;
}

/** Compute a deterministic, readable multi-lane layout for a newest-first topological commit list. */
export function layoutGraph(commits: GraphLayoutInput[]): GraphLayout {
  const rowBySha = new Map<string, number>();
  commits.forEach((c, i) => {
    if (!rowBySha.has(c.sha)) rowBySha.set(c.sha, i);
  });

  const active: (LaneSlot | null)[] = [];
  const rows: GraphNodeLayout[] = [];
  const edges: GraphEdgeLayout[] = [];
  let laneCount = 0;

  const allocate = (): number => {
    const free = active.findIndex((slot) => slot === null);
    if (free >= 0) return free;
    active.push(null);
    return active.length - 1;
  };

  for (let row = 0; row < commits.length; row += 1) {
    const commit = commits[row];
    const matches: number[] = [];
    for (let lane = 0; lane < active.length; lane += 1) {
      if (active[lane]?.sha === commit.sha) matches.push(lane);
    }

    let primary: number;
    let colorIndex: number;
    if (matches.length > 0) {
      primary = matches[0];
      colorIndex = active[primary]!.colorIndex;
    } else {
      primary = allocate();
      colorIndex = hashColor(colorSeedFor(commit));
      active[primary] = { sha: commit.sha, colorIndex };
    }
    const extraLanes = matches.slice(1);
    const extraColors = extraLanes.map((lane) => active[lane]?.colorIndex ?? colorIndex);

    // The extra expectations join the primary lane at this row (rendered as horizontal segments).
    for (const lane of extraLanes) active[lane] = null;
    active[primary] = null;

    const node: GraphNodeLayout = {
      sha: commit.sha,
      row,
      lane: primary,
      colorIndex,
      extraLanes,
      isStash: Boolean(commit.isStash),
      isMerge: commit.parents.length > 1,
      isHead: false,
    };
    rows.push(node);
    laneCount = Math.max(laneCount, primary + 1, ...extraLanes.map((l) => l + 1));

    const parents = commit.parents.filter((p) => rowBySha.has(p));
    for (let pi = 0; pi < parents.length; pi += 1) {
      const parent = parents[pi];
      const parentRow = rowBySha.get(parent)!;
      if (parentRow <= row) continue;

      // Reuse an existing lane already waiting for this parent.
      let target = active.findIndex((slot, idx) => idx !== primary && slot?.sha === parent);
      if (target < 0) {
        if (pi === 0 && active[primary] === null) {
          target = primary;
        } else {
          target = allocate();
        }
        active[target] = { sha: parent, colorIndex: pi === 0 ? colorIndex : colorIndex };
      } else if (pi === 0) {
        // Converging primary parent into an existing lane keeps the graph compact.
      }

      const isMergeEdge = target !== primary;
      edges.push({
        fromRow: row,
        toRow: parentRow,
        fromLane: primary,
        toLane: target,
        colorIndex: isMergeEdge && pi > 0 ? colorIndex : (active[target]?.colorIndex ?? colorIndex),
        kind: isMergeEdge ? 'merge' : 'parent',
      });
      laneCount = Math.max(laneCount, target + 1);
    }
  }

  // Trim trailing inactive lanes to keep SVG width tight.
  let maxLane = 0;
  for (const r of rows) maxLane = Math.max(maxLane, r.lane);
  for (const r of rows) {
    const n = r.extraLanes;
    for (const l of n) maxLane = Math.max(maxLane, l);
  }
  for (const e of edges) maxLane = Math.max(maxLane, e.fromLane, e.toLane);
  laneCount = maxLane + 1;

  const bySha: Record<string, GraphNodeLayout> = {};
  for (const r of rows) bySha[r.sha] = r;

  const head = bySha[commits[0]?.sha ?? ''];
  // head is resolved by caller via markHead below; default WIP attaches to first lane.
  return {
    rows,
    bySha,
    edges,
    laneCount,
    headLane: head?.lane ?? 0,
    headColor: head?.colorIndex ?? 0,
    wipEdgeToRow: rows.length > 0 ? 0 : null,
  };
}

/** Mark the HEAD row and return WIP attachment details. */
export function markHead(layout: GraphLayout, headSha?: string): GraphLayout {
  if (!headSha) {
    return { ...layout, headLane: 0, headColor: 0, wipEdgeToRow: layout.rows.length > 0 ? 0 : null };
  }
  const node = layout.bySha[headSha];
  if (!node) {
    return { ...layout, headLane: 0, headColor: 0, wipEdgeToRow: layout.rows.length > 0 ? 0 : null };
  }
  node.isHead = true;
  return { ...layout, headLane: node.lane, headColor: node.colorIndex, wipEdgeToRow: node.row };
}

/** Pair deletions and additions for side-by-side rendering. */
export interface SideBySideRow {
  left: { line: number | null; content: string; kind: 'context' | 'del' | 'empty' } | null;
  right: { line: number | null; content: string; kind: 'context' | 'add' | 'empty' } | null;
}

export function buildSideBySide(
  lines: { kind: string; content: string; oldLine: number | null; newLine: number | null }[],
): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.kind === 'context') {
      rows.push({
        left: { line: line.oldLine, content: line.content, kind: 'context' },
        right: { line: line.newLine, content: line.content, kind: 'context' },
      });
      i += 1;
      continue;
    }
    if (line.kind === 'noeol') {
      i += 1;
      continue;
    }
    const dels: typeof lines = [];
    const adds: typeof lines = [];
    while (i < lines.length && lines[i].kind === 'del') {
      dels.push(lines[i]);
      i += 1;
    }
    while (i < lines.length && lines[i].kind === 'add') {
      adds.push(lines[i]);
      i += 1;
    }
    // Handle additions before deletions (rare in unified diffs).
    if (dels.length === 0 && adds.length === 0) {
      i += 1;
      continue;
    }
    const count = Math.max(dels.length, adds.length);
    for (let k = 0; k < count; k += 1) {
      const d = dels[k];
      const a = adds[k];
      rows.push({
        left: d
          ? { line: d.oldLine, content: d.content, kind: 'del' }
          : { line: null, content: '', kind: 'empty' },
        right: a
          ? { line: a.newLine, content: a.content, kind: 'add' }
          : { line: null, content: '', kind: 'empty' },
      });
    }
  }
  return rows;
}
