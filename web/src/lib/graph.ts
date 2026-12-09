import type { BrainEdgeRaw, BrainNode, BrainNodeRaw, OrbitInfo, Vec3 } from "./types";

/* ------------------------------------------------------------------ */
/* Phase 3 theme: SOLAR SYSTEM / GALAXY.                                */
/*                                                                     */
/* The core sun sits at the centre. Each document is a planet with a  */
/* deterministic orbit: kind decides the orbital ring (notes inner,   */
/* documents middle, inbox outer), starting angle spreads planets     */
/* around the ring (golden angle), and angular speed follows a        */
/* Kepler-like law — inner planets revolve faster. Same input ->      */
/* same solar system, every load. Living positions are computed per   */
/* frame in the 3D scene via orbitalPosition(); `position` (t=0) is   */
/* what the static 2D mobile renderer draws.                         */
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

/** Base orbital ring radius per vault kind. */
export const KIND_ORBIT_RADII: Record<string, number> = {
  notes: 2.15,
  documents: 3.35,
  downloads: 3.35,
  inbox: 4.35,
  other: 2.75,
};

const KIND_ORDER: Record<string, number> = {
  notes: 0,
  documents: 1,
  downloads: 1,
  inbox: 2,
  other: 3,
};

const KIND_ANGLE_OFFSET: Record<string, number> = {
  notes: 0,
  documents: 2.1,
  downloads: 2.8,
  inbox: 4.2,
  other: 5.3,
};

/** Planet position at simulation time t (seconds). Disc lies in XZ plane. */
export function orbitalPosition(orbit: OrbitInfo, t: number): Vec3 {
  const a = orbit.angle + orbit.speed * t;
  const r = orbit.radius;
  return [
    Math.cos(a) * r,
    Math.sin(a) * Math.sin(orbit.inclination) * r,
    Math.sin(a) * r,
  ];
}

export function layoutGraph(nodes: BrainNodeRaw[], _edges: BrainEdgeRaw[]): BrainNode[] {
  if (nodes.length === 0) return [];

  // Deterministic planet order: by kind ring, then title.
  const sorted = [...nodes].sort((a, b) => {
    const ka = KIND_ORDER[a.kind] ?? 3;
    const kb = KIND_ORDER[b.kind] ?? 3;
    if (ka !== kb) return ka - kb;
    return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });

  const perKindCount = new Map<string, number>();
  const orbits = new Map<string, OrbitInfo>();

  sorted.forEach((node, globalIdx) => {
    const kindIdx = perKindCount.get(node.kind) ?? 0;
    perKindCount.set(node.kind, kindIdx + 1);

    const rand = mulberry32(hashString(node.id));
    const base = KIND_ORBIT_RADII[node.kind] ?? KIND_ORBIT_RADII.other;
    // Three closely-spaced sub-rings per kind + a little jitter.
    const radius = base + (kindIdx % 3) * 0.3 + (rand() - 0.5) * 0.18;
    const angle =
      globalIdx * 2.399963 + // golden angle spread
      (KIND_ANGLE_OFFSET[node.kind] ?? 0) +
      (rand() - 0.5) * 0.35;
    // Kepler-like: ω ∝ r^-1.5, normalised so the notes ring period ≈ 13s.
    const speed = Math.min(0.55, 0.5 * Math.pow(2.15 / radius, 1.5));
    const inclination = (rand() - 0.5) * 0.16;

    orbits.set(node.id, { radius, angle, speed, inclination });
  });

  return nodes.map((n) => {
    const orbit = orbits.get(n.id)!;
    return {
      ...n,
      orbit,
      position: orbitalPosition(orbit, 0),
      radius: (0.085 + Math.min(0.075, Math.log10(n.sizeBytes + 1) * 0.018)) * 1.35,
      hasRing: hashString(n.id) % (n.kind === "documents" ? 4 : 7) === 0,
    };
  });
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
    case "downloads":
      return "#34d399";
    case "inbox":
      return "#fbbf24";
    default:
      return "#94a3b8";
  }
}

/** Seeded distant star points on a large sphere (2D renderer backdrop). */
export function starPoints(count: number, seed = 1234567): Vec3[] {
  const rand = mulberry32(seed);
  const pts: Vec3[] = [];
  for (let i = 0; i < count; i++) {
    const u = rand() * 2 - 1;
    const t = rand() * Math.PI * 2;
    const r = 8 + rand() * 6;
    const s = Math.sqrt(1 - u * u);
    pts.push([r * s * Math.cos(t), r * u * 0.7, r * s * Math.sin(t)]);
  }
  return pts;
}

export interface SpiralPoint {
  p: Vec3;
  /** RGB 0..1 */
  c: [number, number, number];
  /** Pink nebula knot (drawn slightly bigger). */
  knot: boolean;
}

/**
 * Logarithmic spiral galaxy arms (inspired by the reference photos):
 * warm core near the centre, blue-white arms winding outward, a few
 * pink star-forming knots. Pure math, deterministic — shared by the
 * 3D point clouds and the 2D canvas backdrop.
 */
export function galaxySpiral(count: number, seed = 424242): SpiralPoint[] {
  const rand = mulberry32(seed);
  const ARMS = 3;
  const pts: SpiralPoint[] = [];
  for (let i = 0; i < count; i++) {
    const arm = i % ARMS;
    const t = Math.pow(rand(), 1.05);
    const radius = 0.65 + t * 4.4;
    const twist = Math.log(radius / 0.65) * 1.15;
    const armAngle = (arm * Math.PI * 2) / ARMS;
    const spread = (0.14 + radius * 0.045) * ((rand() + rand() + rand() - 1.5) / 1.5) * 2;
    const a = armAngle + twist + spread * 0.6;
    const r = radius + spread;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const y = (rand() - 0.5) * (0.1 + radius * 0.045);

    const knot = rand() < 0.07;
    let c: [number, number, number];
    if (knot) {
      c = [1.0, 0.48, 0.58]; // pink nebula knot
    } else if (radius < 1.3) {
      const f = radius / 1.3; // warm core -> blue arm
      c = [1.0 - 0.35 * f, 0.91 - 0.18 * f, 0.77 - 0.05 * f];
    } else {
      const f = Math.min((radius - 1.3) / 2.2, 1);
      c = [0.65 - 0.2 * f, 0.78 - 0.08 * f, 1.0];
    }
    const bright = 0.55 + rand() * 0.45;
    pts.push({ p: [x, y, z], c: [c[0] * bright, c[1] * bright, c[2] * bright], knot });
  }
  return pts;
}
