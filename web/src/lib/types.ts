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

export interface BrainNode extends BrainNodeRaw {
  position: Vec3;
  radius: number;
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
