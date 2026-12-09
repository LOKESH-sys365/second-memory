export type Vec3 = [number, number, number];

export interface BrainNodeRaw {
  id: string;
  title: string;
  kind: string; // vault subfolder: notes | documents | inbox | other
  path: string;
  sha256: string;
  sizeBytes: number;
  chunkCount: number;
  excerpt: string;
  terms: string[];
  /** present | missing | archived (source-file state, Phase 4). */
  status: string;
}

export type EdgeKind = "link" | "shared";

export interface BrainEdgeRaw {
  source: string;
  target: string;
  weight: number;
  kind: EdgeKind;
}

export interface GraphPayload {
  nodes: BrainNodeRaw[];
  edges: BrainEdgeRaw[];
  stats: { docs: number; chunks: number; edges: number };
}

/** Orbital parameters for the Phase 3 solar-system theme. */
export interface OrbitInfo {
  /** Orbit radius around the core sun (scene units). */
  radius: number;
  /** Starting angle (radians) at t=0 — deterministic per document. */
  angle: number;
  /** Angular speed rad/s — inner orbits revolve faster (Kepler-like). */
  speed: number;
  /** Small orbital inclination (radians) for a galaxy-disc feel. */
  inclination: number;
}

export interface BrainNode extends BrainNodeRaw {
  /** Position at t=0 (used by the static 2D mobile renderer). */
  position: Vec3;
  /** Planet radius in scene units. */
  radius: number;
  orbit: OrbitInfo;
  /** Saturn-style ring (deterministic per document). */
  hasRing: boolean;
}

export interface SourceHit {
  path: string;
  title: string;
  sha256: string;
  chunkIndex: number;
  text: string;
  startLine: number;
  endLine: number;
  page: number | null;
  status?: string;
}

export interface MissingDoc {
  path: string;
  title: string;
  sha256: string;
  sizeBytes: number;
  chunkCount: number;
  status: string;
}

export interface AskPayload {
  question: string;
  answer: string;
  llmUsed: boolean;
  llmModel: string | null;
  note: string | null;
  sources: SourceHit[];
}

export interface StatusPayload {
  root: string;
  vault: string;
  files: number;
  docs: number;
  chunks: number;
  db: string;
  ollama: { available: boolean; model: string };
}
