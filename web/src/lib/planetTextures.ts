import * as THREE from "three";

/**
 * Procedural textures, generated at runtime (no image assets):
 * planet surfaces by document kind, a subtle solar surface, and a
 * soft radial glow for the core sun. Client-only (uses document).
 */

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

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const W = 256;
const H = 128;

/** Draw fn at x and x±W so blobs wrap seamlessly around the sphere. */
function wrapped(ctx: CanvasRenderingContext2D, fn: (x: number) => void) {
  for (const off of [-W, 0, W]) {
    ctx.save();
    ctx.translate(off, 0);
    fn(0);
    ctx.restore();
  }
}

function blob(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  color: string,
  alpha: number,
) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  wrapped(ctx, () => {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.globalAlpha = 1;
}

function earthTexture(rand: () => number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;
  const ocean = ctx.createLinearGradient(0, 0, 0, H);
  ocean.addColorStop(0, "#2b6ea8");
  ocean.addColorStop(0.5, "#14508c");
  ocean.addColorStop(1, "#0d3870");
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, W, H);

  const land = ["#3f7d4a", "#2e6640", "#7a6c4c", "#4d8a5f"];
  for (let i = 0; i < 7; i++) {
    const cx = rand() * W;
    const cy = H * 0.18 + rand() * H * 0.64;
    const col = land[Math.floor(rand() * land.length)];
    for (let j = 0; j < 9; j++) {
      blob(
        ctx,
        cx + (rand() - 0.5) * 42,
        cy + (rand() - 0.5) * 24,
        5 + rand() * 13,
        3.5 + rand() * 8,
        col,
        0.75 + rand() * 0.25,
      );
    }
  }
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = "#eef6ff";
  ctx.fillRect(0, 0, W, 7 + rand() * 3);
  ctx.fillRect(0, H - 9 - rand() * 3, W, 12);
  ctx.globalAlpha = 1;
  for (let i = 0; i < 36; i++) {
    blob(ctx, rand() * W, rand() * H, 8 + rand() * 24, 1.4 + rand() * 2.6, "#ffffff", 0.1 + rand() * 0.18);
  }
  return c;
}

const GAS_PALETTES: string[][] = [
  ["#d9c6a4", "#b28a64", "#e2d5bd", "#9c7050", "#d6bd98", "#c6a87e"],
  ["#bfb4dd", "#8f7fc0", "#d6cff0", "#7f6fb4", "#c4b9e4", "#a08ec9"],
  ["#9fc0bb", "#6393a8", "#c3d9d7", "#527a9c", "#aecfcb", "#7fabB3"],
  ["#dec0a8", "#bd8a68", "#e8d3c0", "#a97a58", "#dec2a4", "#bb8c6c"],
];

function gasTexture(rand: () => number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;
  const palette = GAS_PALETTES[Math.floor(rand() * GAS_PALETTES.length)];
  let y = 0;
  let bi = 0;
  while (y < H) {
    const h = 6 + rand() * 15;
    ctx.fillStyle = palette[bi % palette.length];
    ctx.fillRect(0, y, W, h + 1);
    y += h;
    bi++;
  }
  for (let i = 0; i < 22; i++) {
    const yy = rand() * H;
    ctx.strokeStyle = rand() > 0.5 ? "rgba(255,255,255,0.16)" : "rgba(70,45,25,0.14)";
    ctx.lineWidth = 1 + rand() * 2.2;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 8) {
      const py = yy + Math.sin(x * 0.08 + i) * 2.2;
      if (x === 0) ctx.moveTo(x, py);
      else ctx.lineTo(x, py);
    }
    ctx.stroke();
  }
  if (rand() < 0.4) {
    blob(ctx, rand() * W, H * (0.35 + rand() * 0.3), 12, 6.5, "#c46a52", 0.8);
  }
  return c;
}

function rockyTexture(rand: () => number, base: string, dark: string, light: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, base);
  g.addColorStop(1, dark);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 42; i++) {
    blob(ctx, rand() * W, rand() * H, 5 + rand() * 18, 3 + rand() * 9, rand() > 0.5 ? dark : light, 0.12 + rand() * 0.18);
  }
  for (let i = 0; i < 20; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const r = 1.5 + rand() * 4;
    blob(ctx, x, y, r, r, "rgba(0,0,0,0.32)", 0.8);
    blob(ctx, x - r * 0.3, y - r * 0.3, r * 0.55, r * 0.55, "rgba(255,255,255,0.22)", 0.8);
  }
  return c;
}

export interface PlanetSeed {
  id: string;
  kind: string;
}

export function planetTexture(seedInfo: PlanetSeed): THREE.CanvasTexture {
  const rand = mulberry32(hashString(seedInfo.id));
  let canvas: HTMLCanvasElement;
  switch (seedInfo.kind) {
    case "notes":
      canvas = earthTexture(rand);
      break;
    case "documents":
    case "downloads":
      canvas = gasTexture(rand);
      break;
    case "inbox":
      canvas = rockyTexture(rand, "#a8895f", "#6f5133", "#cbb083");
      break;
    default:
      canvas = rockyTexture(rand, "#8d8d94", "#57575f", "#b6b6be");
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

/** Subtle solar surface: warm base with fine granulation. */
export function sunTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  const rand = mulberry32(271828);
  const base = ctx.createLinearGradient(0, 0, 0, 256);
  base.addColorStop(0, "#e8760a");
  base.addColorStop(0.5, "#f59a1d");
  base.addColorStop(1, "#e8760a");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 2200; i++) {
    const x = rand() * 512;
    const y = rand() * 256;
    const r = 1 + rand() * 3.5;
    ctx.fillStyle = rand() > 0.5 ? "rgba(255,210,62,0.2)" : "rgba(201,84,0,0.2)";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 30; i++) {
    const x = rand() * 512;
    const y = 30 + rand() * 196;
    const r = 6 + rand() * 14;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(255,246,200,0.55)");
    g.addColorStop(1, "rgba(255,180,60,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

/** Soft radial glow for the core sun sprite. */
export function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, "rgba(255,238,196,0.9)");
  g.addColorStop(0.25, "rgba(255,200,90,0.35)");
  g.addColorStop(1, "rgba(245,140,30,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}
