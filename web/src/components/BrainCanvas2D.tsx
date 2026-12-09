"use client";

/**
 * Mobile / small-screen fallback: plain 2D canvas.
 *
 * - No WebGL context, no bloom, no post-processing -> minimal battery.
 * - Renders ONLY on state changes / drag (no continuous animation loop):
 *   the brain is a static picture until you touch it.
 * - Same data and same 1–2 hop highlight rules as the 3D view.
 * - Drag rotates the projected brain; tap selects the nearest node.
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import type { BrainEdgeRaw, BrainNode, Vec3 } from "@/lib/types";
import {
  KIND_ORBIT_RADII,
  bfsHops,
  buildAdjacency,
  edgeLevel,
  galaxySpiral,
  kindColor,
  starPoints,
} from "@/lib/graph";

const PLANET_GRADIENTS: Record<string, [string, string, string]> = {
  notes: ["#a5f3fc", "#0284c7", "#082f49"],
  documents: ["#ddd6fe", "#8b5cf6", "#2e1065"],
  downloads: ["#a7f3d0", "#059669", "#064e3b"],
  inbox: ["#fde68a", "#d97706", "#451a03"],
  other: ["#e2e8f0", "#64748b", "#1e293b"],
};

interface Props {
  nodes: BrainNode[];
  edges: BrainEdgeRaw[];
  activeId: string | null;
  onHover: (id: string | null) => void;
  onSelect: (id: string | null) => void;
}

interface Projected {
  node: BrainNode;
  x: number;
  y: number;
  z: number;
  r: number;
}

function project(p: Vec3, rot: { x: number; y: number }, w: number, h: number) {
  const cy = Math.cos(rot.y),
    sy = Math.sin(rot.y),
    cx = Math.cos(rot.x),
    sx = Math.sin(rot.x);
  const x1 = p[0] * cy + p[2] * sy;
  const z1 = -p[0] * sy + p[2] * cy;
  const y1 = p[1] * cx - z1 * sx;
  const z2 = p[1] * sx + z1 * cx;
  const persp = 10 / (10 - z2 * 0.6);
  const scale = Math.min(w, h) / 9.6;
  return { x: w / 2 + x1 * scale * persp, y: h / 2 + y1 * scale * persp, z: z2, persp, scale };
}

export default function BrainCanvas2D({ nodes, edges, activeId, onSelect }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rotRef = useRef({ x: -0.32, y: 0.55 });
  const sizeRef = useRef({ w: 0, h: 0 });
  const projectedRef = useRef<Projected[]>([]);
  const dragRef = useRef<{ down: boolean; moved: number; lastX: number; lastY: number }>({
    down: false,
    moved: 0,
    lastX: 0,
    lastY: 0,
  });

  const hops = useMemo(() => bfsHops(buildAdjacency(edges), activeId, 2), [edges, activeId]);
  const shell = useMemo(() => starPoints(260, 987654), []);
  const spiral = useMemo(() => galaxySpiral(700), []);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { w, h } = sizeRef.current;
    if (w === 0 || h === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const rot = rotRef.current;

    // Distant stars (static backdrop dots)
    ctx.fillStyle = "rgba(148,163,184,0.35)";
    for (const p of shell) {
      const s = project(p, rot, w, h);
      if (s.x < -4 || s.x > w + 4 || s.y < -4 || s.y > h + 4) continue;
      ctx.fillRect(s.x, s.y, 1.3, 1.3);
    }

    // Spiral galaxy arms backdrop (static snapshot)
    for (const pt of spiral) {
      const s = project(pt.p, rot, w, h);
      if (s.x < -4 || s.x > w + 4 || s.y < -4 || s.y > h + 4) continue;
      const [r, g, b] = pt.c;
      ctx.fillStyle = `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${pt.knot ? 0.75 : 0.5})`;
      if (pt.knot) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(s.x, s.y, 1.5, 1.5);
      }
    }

    // Solar theme (static snapshot at t=0): orbit rings + asteroid belt.
    const kinds = [...new Set(nodes.map((n) => n.kind))];
    for (const kind of kinds) {
      const r = KIND_ORBIT_RADII[kind] ?? KIND_ORBIT_RADII.other;
      ctx.beginPath();
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const s = project([Math.cos(a) * r, 0, Math.sin(a) * r], rot, w, h);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      }
      ctx.globalAlpha = 0.16;
      ctx.strokeStyle = kindColor(kind);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = "rgba(148,163,184,0.4)";
    for (let i = 0; i < 160; i++) {
      const a = i * 2.399963;
      const r = 2.8 + ((i * 37) % 10) / 10 * 0.3;
      const s = project([Math.cos(a) * r, ((i * 13) % 7 - 3) * 0.02, Math.sin(a) * r], rot, w, h);
      ctx.fillRect(s.x, s.y, 1.3, 1.3);
    }

    // Edges: far-to-near by average depth
    // Accretion disc: concentric warm ring strokes (static snapshot)
    for (let k = 0; k < 16; k++) {
      const r = 1.15 + k * 0.27;
      ctx.beginPath();
      for (let i = 0; i <= 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        const s = project([Math.cos(a) * r, 0, Math.sin(a) * r], rot, w, h);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      }
      ctx.globalAlpha = 0.05 + (Math.sin(k * 2.7) * 0.5 + 0.5) * 0.09;
      ctx.strokeStyle = k % 3 === 0 ? "#ffd98a" : "#ff8a2a";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const projected = nodes.map((node) => {
      const s = project(node.position, rot, w, h);
      return {
        node,
        x: s.x,
        y: s.y,
        z: s.z,
        r: Math.max(3, node.radius * s.scale * s.persp * 1.5 + 2),
      };
    });
    projectedRef.current = projected;
    const projById = new Map(projected.map((p) => [p.node.id, p]));

    const sortedEdges = [...edges].sort((a, b) => {
      const za = ((projById.get(a.source)?.z ?? 0) + (projById.get(a.target)?.z ?? 0)) / 2;
      const zb = ((projById.get(b.source)?.z ?? 0) + (projById.get(b.target)?.z ?? 0)) / 2;
      return za - zb;
    });

    for (const pass of [0, 2, 1] as const) {
      for (const e of sortedEdges) {
        if (edgeLevel(e, hops) !== pass) continue;
        const a = projById.get(e.source);
        const b = projById.get(e.target);
        if (!a || !b) continue;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        if (pass === 1) {
          ctx.strokeStyle = "rgba(245,158,11,0.95)";
          ctx.lineWidth = 2.2;
        } else if (pass === 2) {
          ctx.strokeStyle = "rgba(8,145,178,0.55)";
          ctx.lineWidth = 1.4;
        } else {
          ctx.strokeStyle = "rgba(100,116,139,0.16)";
          ctx.lineWidth = 1;
        }
        ctx.stroke();
      }
    }

    // Comets: static streaks along elliptical paths (snapshot)
    for (const comet of [
      { A: 5.6, B: 4.4, a: 0.9, dir: 1 },
      { A: 6.4, B: 3.9, a: 3.6, dir: -1 },
    ]) {
      const head3: Vec3 = [Math.cos(comet.a) * comet.A, 0, Math.sin(comet.a) * comet.B];
      const tail3: Vec3 = [
        Math.cos(comet.a - comet.dir * 0.38) * comet.A,
        0,
        Math.sin(comet.a - comet.dir * 0.38) * comet.B,
      ];
      const hp = project(head3, rot, w, h);
      const tp = project(tail3, rot, w, h);
      const grad = ctx.createLinearGradient(tp.x, tp.y, hp.x, hp.y);
      grad.addColorStop(0, "rgba(45,212,191,0)");
      grad.addColorStop(1, "rgba(153,246,228,0.9)");
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(tp.x, tp.y);
      ctx.lineTo(hp.x, hp.y);
      ctx.stroke();
      ctx.fillStyle = "#ccfbf1";
      ctx.beginPath();
      ctx.arc(hp.x, hp.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Core sun (centre): cheap radial-gradient glow, no shadowBlur loops.
    {
      const c = project([0, 0, 0], rot, w, h);
      const glowR = Math.min(w, h) * 0.13;
      const grad = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, glowR);
      grad.addColorStop(0, "rgba(255,214,120,0.5)");
      grad.addColorStop(0.35, "rgba(245,158,11,0.18)");
      grad.addColorStop(1, "rgba(245,158,11,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(c.x, c.y, glowR, 0, Math.PI * 2);
      ctx.fill();
      const coreR = Math.max(7, Math.min(w, h) * 0.035);
      ctx.beginPath();
      ctx.arc(c.x, c.y, coreR, 0, Math.PI * 2);
      ctx.fillStyle = "#ffb020";
      ctx.fill();
      // Granulation speckle clipped to the solar disc
      ctx.save();
      ctx.beginPath();
      ctx.arc(c.x, c.y, coreR, 0, Math.PI * 2);
      ctx.clip();
      const fract = (n: number) => n - Math.floor(n);
      for (let i = 0; i < 70; i++) {
        const gx = c.x + (fract(Math.sin(i * 12.9898) * 43758.5453) - 0.5) * 2 * coreR;
        const gy = c.y + (fract(Math.sin(i * 78.233) * 12543.21) - 0.5) * 2 * coreR;
        const gr = coreR * (0.06 + fract(Math.sin(i * 39.7) * 999.3) * 0.1);
        ctx.fillStyle = i % 3 === 0 ? "rgba(255,230,140,0.55)" : "rgba(201,84,0,0.4)";
        ctx.beginPath();
        ctx.arc(gx, gy, gr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#fff3c4";
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.arc(c.x - coreR * 0.25, c.y - coreR * 0.25, coreR * 0.55, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.restore();
      ctx.beginPath();
      ctx.arc(c.x, c.y, coreR, 0, Math.PI * 2);
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Planets far-to-near
    const farToNear = [...projected].sort((a, b) => a.z - b.z);
    for (const p of farToNear) {
      const dist = hops.get(p.node.id);
      const dimmed = hops.size > 0 && dist === undefined;
      const isActive = p.node.id === activeId;
      const isMissing = p.node.status === "missing";
      const r = isActive ? p.r * 1.6 : dist === 1 ? p.r * 1.3 : p.r;
      ctx.globalAlpha = dimmed ? 0.35 : isMissing ? 0.55 : 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      if (isActive) {
        ctx.fillStyle = "#ffffff";
      } else if (isMissing) {
        ctx.fillStyle = "#5b6b82";
      } else {
        // Sun-lit sphere: highlight shifted toward the core sun (screen centre)
        const palette = PLANET_GRADIENTS[p.node.kind] ?? PLANET_GRADIENTS.other;
        const dx = w / 2 - p.x;
        const dy = h / 2 - p.y;
        const len = Math.hypot(dx, dy) || 1;
        const hx = p.x + (dx / len) * r * 0.45;
        const hy = p.y + (dy / len) * r * 0.45;
        const grad = ctx.createRadialGradient(hx, hy, r * 0.08, p.x, p.y, r * 1.08);
        grad.addColorStop(0, palette[0]);
        grad.addColorStop(0.45, palette[1]);
        grad.addColorStop(1, palette[2]);
        ctx.fillStyle = grad;
      }
      ctx.fill();
      if (p.node.hasRing && !dimmed && !isMissing) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(-0.42);
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 2.05, r * 0.72, 0, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(216,201,163,0.65)";
        ctx.lineWidth = Math.max(1.4, r * 0.26);
        ctx.stroke();
        ctx.restore();
      }
      if (isActive) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
        ctx.strokeStyle = "#f59e0b";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    void byId;
  }, [nodes, edges, hops, activeId, shell, spiral, byId]);

  // Resize handling (static render: redraw only when size changes)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !canvas.parentElement) return;
    const apply = () => {
      const rect = canvas.parentElement!.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      sizeRef.current = { w: rect.width, h: rect.height };
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      draw();
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(canvas.parentElement);
    return () => ro.disconnect();
  }, [draw]);

  useEffect(() => {
    draw();
  }, [draw]);

  const handleDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    canvasRef.current?.setPointerCapture(e.pointerId);
    dragRef.current = { down: true, moved: 0, lastX: e.clientX, lastY: e.clientY };
  };

  const handleMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag.down) return;
    const dx = e.clientX - drag.lastX;
    const dy = e.clientY - drag.lastY;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    rotRef.current.y += dx * 0.006;
    rotRef.current.x = Math.max(-1.2, Math.min(1.2, rotRef.current.x + dy * 0.006));
    draw();
  };

  const handleUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    const wasTap = drag.down && drag.moved < 8;
    drag.down = false;
    if (!wasTap) return;
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let best: Projected | null = null;
    let bestDist = Infinity;
    for (const p of projectedRef.current) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    if (best && bestDist <= Math.max(26, best.r + 10)) {
      onSelect(best.node.id);
    } else {
      onSelect(null);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      style={{ touchAction: "none", display: "block" }}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={() => {
        dragRef.current.down = false;
      }}
      aria-label="Second brain 2D view. Drag to rotate, tap a node to select it."
    />
  );
}
