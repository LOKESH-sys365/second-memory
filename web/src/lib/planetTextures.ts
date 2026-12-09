import * as THREE from "three";

/**
 * Procedural planet/star textures (canvas-generated at runtime).
 * Inspired by the Earth / Jupiter / Saturn reference photos, but drawn
 * in code: crisp at any zoom, instant load, no external assets.
 * Client-only (uses document) — imported by the dynamic 3D scene.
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
  ocean.addColorStop(0, "#2b7cd3");
  ocean.addColorStop(0.5, "#1456a8");
  ocean.addColorStop(1, "#0d3d85");
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, W, H);

  const land = ["#3f9e4d", "#2e7d46", "#8a7a4f", "#57a773"];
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
  // Polar caps
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = "#eef6ff";
  ctx.fillRect(0, 0, W, 7 + rand() * 3);
  ctx.fillRect(0, H - 9 - rand() * 3, W, 12);
  ctx.globalAlpha = 1;
  // Cloud streaks
  for (let i = 0; i < 42; i++) {
    blob(ctx, rand() * W, rand() * H, 8 + rand() * 24, 1.4 + rand() * 2.6, "#ffffff", 0.12 + rand() * 0.22);
  }
  return c;
}

const GAS_PALETTES: string[][] = [
  ["#e8d3ae", "#c89b72", "#f2e7d0", "#b07a56", "#e6cfa8", "#d9b98c"], // Jupiter cream/rust
  ["#cfc4f2", "#a78bfa", "#e6e0ff", "#8f7fe0", "#d5ccff", "#b3a1ec"], // violet giant
  ["#a8d8d0", "#6fb3c9", "#d3ecec", "#5e93b8", "#bfe0e2", "#8fc3cf"], // teal giant
  ["#eac9b0", "#d29a76", "#f5e3d3", "#bd8560", "#eccdb2", "#cf9c78"], // peach titan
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
  // Wavy turbulence between bands
  for (let i = 0; i < 26; i++) {
    const yy = rand() * H;
    ctx.strokeStyle = rand() > 0.5 ? "rgba(255,255,255,0.20)" : "rgba(90,50,20,0.16)";
    ctx.lineWidth = 1 + rand() * 2.4;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 8) {
      const py = yy + Math.sin(x * 0.08 + i) * 2.2;
      if (x === 0) ctx.moveTo(x, py);
      else ctx.lineTo(x, py);
    }
    ctx.stroke();
  }
  // Great spot (some giants)
  if (rand() < 0.45) {
    blob(ctx, rand() * W, H * (0.35 + rand() * 0.3), 13, 7, "#d96f4e", 0.85);
    blob(ctx, rand() * W, H * 0.6, 9, 5, "#ffffff", 0.12);
  }
  for (let i = 0; i < 30; i++) {
    blob(ctx, rand() * W, rand() * H, 4 + rand() * 12, 1.6 + rand() * 3, "#ffffff", 0.05 + rand() * 0.1);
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
  for (let i = 0; i < 46; i++) {
    blob(ctx, rand() * W, rand() * H, 5 + rand() * 18, 3 + rand() * 9, rand() > 0.5 ? dark : light, 0.14 + rand() * 0.2);
  }
  // Craters
  for (let i = 0; i < 22; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const r = 1.5 + rand() * 4;
    blob(ctx, x, y, r, r, "rgba(0,0,0,0.35)", 0.8);
    blob(ctx, x - r * 0.3, y - r * 0.3, r * 0.55, r * 0.55, "rgba(255,255,255,0.28)", 0.8);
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
      canvas = rockyTexture(rand, "#c09a68", "#7c5a38", "#e0bc8a");
      break;
    default:
      canvas = rockyTexture(rand, "#9a9aa2", "#5d5d66", "#c4c4cc");
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

/** Soft round disc (point sprites / glows) — no hard square points. */
export function softDiscTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.4, "rgba(255,255,255,0.6)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** Sun glow with faint, faded rays (reference photo 2 sunburst).
 *  Rays use linear gradients so they fade out — never hard lines
 *  reaching the sprite edge. */
export function raysTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d")!;
  const cx = S / 2;
  const cy = S / 2;
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, S / 2);
  g.addColorStop(0, "rgba(255,244,214,0.9)");
  g.addColorStop(0.12, "rgba(255,214,120,0.42)");
  g.addColorStop(0.34, "rgba(255,170,60,0.08)");
  g.addColorStop(1, "rgba(255,150,40,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);

  const ray = (dx: number, dy: number, len: number, alpha: number, width: number) => {
    const ex = cx + dx * len;
    const ey = cy + dy * len;
    const lg = ctx.createLinearGradient(cx, cy, ex, ey);
    lg.addColorStop(0, `rgba(255,232,190,${alpha})`);
    lg.addColorStop(1, "rgba(255,220,170,0)");
    ctx.strokeStyle = lg;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
  };
  // 4 main diffraction rays — short and fading
  ray(1, 0, S * 0.4, 0.5, 2);
  ray(-1, 0, S * 0.4, 0.5, 2);
  ray(0, 1, S * 0.4, 0.5, 2);
  ray(0, -1, S * 0.4, 0.5, 2);
  // 4 faint diagonals
  const d = Math.SQRT1_2;
  ray(d, d, S * 0.34, 0.22, 1.2);
  ray(-d, d, S * 0.34, 0.22, 1.2);
  ray(d, -d, S * 0.34, 0.22, 1.2);
  ray(-d, -d, S * 0.34, 0.22, 1.2);
  return new THREE.CanvasTexture(c);
}

/** Granulated solar surface (photo 1): fiery cells, bright flares. */
export function sunTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  const rand = mulberry32(271828);
  const base = ctx.createLinearGradient(0, 0, 0, 256);
  base.addColorStop(0, "#e8760a");
  base.addColorStop(0.5, "#ff9d1c");
  base.addColorStop(1, "#e8760a");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 256);
  // Granulation cells
  for (let i = 0; i < 2600; i++) {
    const x = rand() * 512;
    const y = rand() * 256;
    const r = 1 + rand() * 4;
    ctx.fillStyle = rand() > 0.5 ? "rgba(255,210,62,0.28)" : "rgba(201,84,0,0.28)";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Bright active regions / flares
  for (let i = 0; i < 46; i++) {
    const x = rand() * 512;
    const y = 30 + rand() * 196;
    const r = 6 + rand() * 16;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(255,246,200,0.75)");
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

/** Swirling accretion disc (photo 1): concentric arc streaks, faded edges. */
export function accretionTexture(): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d")!;
  const rand = mulberry32(314159);
  const cx = S / 2;
  const cy = S / 2;
  const palette = ["#ffb84d", "#ff8a2a", "#ffd98a", "#e06a00", "#fff0c0"];
  for (let i = 0; i < 950; i++) {
    const radius = 48 + Math.pow(rand(), 0.75) * 202;
    const start = rand() * Math.PI * 2;
    const len = 0.25 + rand() * 1.5;
    ctx.strokeStyle = palette[Math.floor(rand() * palette.length)];
    ctx.globalAlpha = 0.05 + rand() * 0.18;
    ctx.lineWidth = 0.8 + rand() * 2.2;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, start, start + len);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // Fade centre hole + outer edge so the disc melts into space.
  const fade = ctx.createRadialGradient(cx, cy, 0, cx, cy, S / 2);
  fade.addColorStop(0, "rgba(0,0,0,0)");
  fade.addColorStop(0.17, "rgba(0,0,0,0)");
  fade.addColorStop(0.28, "rgba(0,0,0,1)");
  fade.addColorStop(0.72, "rgba(0,0,0,0.85)");
  fade.addColorStop(1, "rgba(0,0,0,0)");
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = "source-over";
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Soft nebula cloud (photo 2): clustered colour blobs, feathered edge. */
export function nebulaTexture(seed: number, colors: string[]): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d")!;
  const rand = mulberry32(seed);
  const cx = S / 2 + (rand() - 0.5) * 40;
  const cy = S / 2 + (rand() - 0.5) * 40;
  for (let i = 0; i < 48; i++) {
    const x = cx + (rand() - 0.5) * 150;
    const y = cy + (rand() - 0.5) * 150;
    const r = 18 + rand() * 75;
    const col = colors[Math.floor(rand() * colors.length)];
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, col);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = 0.05 + rand() * 0.11;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const fade = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  fade.addColorStop(0, "rgba(0,0,0,1)");
  fade.addColorStop(0.65, "rgba(0,0,0,0.9)");
  fade.addColorStop(1, "rgba(0,0,0,0)");
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = "source-over";
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Teal comet head glow (photo 3). */
export function cometGlowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.22, "rgba(190,255,244,0.85)");
  g.addColorStop(0.5, "rgba(45,212,191,0.35)");
  g.addColorStop(1, "rgba(45,212,191,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/** Warm elliptical-safe radial glow for the core sun sprite. */
export function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, "rgba(255,240,200,0.95)");
  g.addColorStop(0.18, "rgba(255,200,90,0.55)");
  g.addColorStop(0.45, "rgba(245,140,30,0.16)");
  g.addColorStop(1, "rgba(245,120,20,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}
