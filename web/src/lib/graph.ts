import type { BrainEdgeRaw, BrainNode, BrainNodeRaw, Vec3 } from "./types";

/* ------------------------------------------------------------------ */
/* Deterministic layout: nodes start in kind clusters inside a brain- */
/* shaped ellipsoid, then a short spring relaxation pulls linked     */
/* nodes together. Same input -> same brain, every load.             */
/* ------------------------------------------------------------------ */

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CLUSTER_CENTERS: Record<string, Vec3> = {
  notes: [-2.0, 0.35, 0.1],
  documents: [2.1, -0.3, 0.3],
  inbox: [0.1, 1.8, -0.9],
  other: [0, -1.4, -0.6],
};

export function layoutGraph(nodes: BrainNodeRaw[], edges: BrainEdgeRaw[]): BrainNode[] {
  if (nodes.length === 0) return [];

  const byCluster = new Map<string, BrainNodeRaw[]>();
  for (const n of nodes) {
    const arr = byCluster.get(n.kind) ?? [];
    arr.push(n);
    byCluster.set(n.kind, arr);
  }

  const positions = new Map<string, Vec3>();
  const anchors = new Map<string, Vec3>();

  for (const [kind, group] of byCluster) {
    const center = CLUSTER_CENTERS[kind] ?? CLUSTER_CENTERS.other;
    const rand = mulberry32(hashString(kind));
    group.forEach((node, i) => {
      // Golden-angle distribution -> even coverage of the cluster shell.
      const theta = Math.acos(1 - (2 * (i + 0.5)) / Math.max(group.length, 1));
      const phi = i * 2.399963 + rand() * 0.4;
      const r = 1.15 + rand() * 0.55;
      const p: Vec3 = [
        center[0] + r * Math.sin(theta) * Math.cos(phi) * 1.05,
        center[1] + r * Math.cos(theta) * 0.8,
        center[2] + r * Math.sin(theta) * Math.sin(phi) * 0.9,
      ];
      positions.set(node.id, [...p] as Vec3);
      anchors.set(node.id, [...p] as Vec3);
    });
  }

  // Short spring relaxation: linked nodes drift together, everyone is
  // gently held near their cluster anchor. Precomputed once (not per frame).
  if (nodes.length > 1 && edges.length > 0) {
    const iterations = nodes.length <= 150 ? 70 : 30;
    const doRepulsion = nodes.length <= 300;
    for (let iter = 0; iter < iterations; iter++) {
      const force = new Map<string, Vec3>(nodes.map((n) => [n.id, [0, 0, 0]]));
      const add = (id: string, f: Vec3) => {
        const cur = force.get(id)!;
        cur[0] += f[0];
        cur[1] += f[1];
        cur[2] += f[2];
      };

      for (const e of edges) {
        const a = positions.get(e.source)!;
        const b = positions.get(e.target)!;
        const dx = b[0] - a[0],
          dy = b[1] - a[1],
          dz = b[2] - a[2];
        const dist = Math.hypot(dx, dy, dz) || 0.0001;
        const desired = 2.3 - Math.min(e.weight, 1) * 1.4; // 0.9 .. 2.3
        const s = ((dist - desired) / dist) * 0.06;
        add(e.source, [dx * s, dy * s, dz * s]);
        add(e.target, [-dx * s, -dy * s, -dz * s]);
      }

      if (doRepulsion) {
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const a = positions.get(nodes[i].id)!;
            const b = positions.get(nodes[j].id)!;
            const dx = b[0] - a[0],
              dy = b[1] - a[1],
              dz = b[2] - a[2];
            const d2 = dx * dx + dy * dy + dz * dz + 0.05;
            if (d2 > 4) continue;
            const s = 0.012 / d2;
            add(nodes[i].id, [-dx * s, -dy * s, -dz * s]);
            add(nodes[j].id, [dx * s, dy * s, dz * s]);
          }
        }
      }

      for (const node of nodes) {
        const p = positions.get(node.id)!;
        const anchor = anchors.get(node.id)!;
        const f = force.get(node.id)!;
        for (let k = 0; k < 3; k++) {
          let step = f[k] + (anchor[k] - p[k]) * 0.03;
          step = Math.max(-0.06, Math.min(0.06, step));
          p[k] += step;
        }
      }
    }
  }

  // Recentre on the centroid and scale to a consistent brain size.
  // (A notes-only vault would otherwise sit in the left cluster centre,
  // far from the centred cortex shell.)
  const pts = [...positions.values()];
  if (pts.length > 0) {
    const c: Vec3 = [0, 0, 0];
    for (const p of pts) {
      c[0] += p[0];
      c[1] += p[1];
      c[2] += p[2];
    }
    c[0] /= pts.length;
    c[1] /= pts.length;
    c[2] /= pts.length;
    let maxLen = 0;
    for (const p of pts) {
      p[0] -= c[0];
      p[1] -= c[1];
      p[2] -= c[2];
      maxLen = Math.max(maxLen, Math.hypot(p[0], p[1], p[2]));
    }
    if (maxLen > 0.01) {
      const scale = Math.max(0.7, Math.min(2.0, 3.5 / maxLen));
      for (const p of pts) {
        p[0] *= scale;
        p[1] *= scale;
        p[2] *= scale;
      }
    }
  }

  return nodes.map((n) => ({
    ...n,
    position: positions.get(n.id) ?? [0, 0, 0],
    radius: 0.085 + Math.min(0.075, Math.log10(n.sizeBytes + 1) * 0.018),
  }));
}

/* ------------------------------------------------------------------ */
/* Highlight logic: BFS up to 2 hops from the active node.           */
/* Level 1 = directly linked to active. Level 2 = in the 2-hop       */
/* neighbourhood. Everything else stays faint.                        */
/* ------------------------------------------------------------------ */

export type Adjacency = Map<string, string[]>;

export function buildAdjacency(edges: BrainEdgeRaw[]): Adjacency {
  const adj: Adjacency = new Map();
  const push = (a: string, b: string) => {
    const arr = adj.get(a) ?? [];
    arr.push(b);
    adj.set(a, arr);
  };
  for (const e of edges) {
    push(e.source, e.target);
    push(e.target, e.source);
  }
  return adj;
}

/** Map of nodeId -> hop distance (0 = active) within maxHops. */
export function bfsHops(adj: Adjacency, start: string | null, maxHops = 2): Map<string, number> {
  const dist = new Map<string, number>();
  if (!start) return dist;
  dist.set(start, 0);
  let frontier = [start];
  for (let hop = 1; hop <= maxHops; hop++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const nb of adj.get(id) ?? []) {
        if (!dist.has(nb)) {
          dist.set(nb, hop);
          next.push(nb);
        }
      }
    }
    frontier = next;
    if (frontier.length === 0) break;
  }
  return dist;
}

/** 0 = faint base edge, 1 = direct link to active node, 2 = neighbourhood. */
export function edgeLevel(edge: BrainEdgeRaw, hops: Map<string, number>): 0 | 1 | 2 {
  if (hops.size === 0) return 0;
  const a = hops.get(edge.source);
  const b = hops.get(edge.target);
  if (a === undefined || b === undefined) return 0;
  if ((a === 0 && b === 1) || (b === 0 && a === 1)) return 1;
  if (a <= 2 && b <= 2) return 2;
  return 0;
}

export function kindColor(kind: string): string {
  switch (kind) {
    case "notes":
      return "#22d3ee";
    case "documents":
      return "#a78bfa";
    case "inbox":
      return "#fbbf24";
    default:
      return "#94a3b8";
  }
}

/** Seeded points on a brain-shaped ellipsoid (the faint cortex shell). */
export function shellPoints(count: number, seed = 1234567): Vec3[] {
  const rand = mulberry32(seed);
  const pts: Vec3[] = [];
  for (let i = 0; i < count; i++) {
    const u = rand() * 2 - 1;
    const t = rand() * Math.PI * 2;
    const r = 4.35 * (0.94 + rand() * 0.1);
    const s = Math.sqrt(1 - u * u);
    pts.push([r * s * Math.cos(t) * 1.08, r * u * 0.78, r * s * Math.sin(t) * 0.9]);
  }
  return pts;
}
