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
import { bfsHops, buildAdjacency, edgeLevel, kindColor, shellPoints } from "@/lib/graph";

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
  const shell = useMemo(() => shellPoints(320, 987654), []);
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

    // Cortex shell (faint dots)
    ctx.fillStyle = "rgba(100,116,139,0.20)";
    for (const p of shell) {
      const s = project(p, rot, w, h);
      ctx.fillRect(s.x, s.y, 1.4, 1.4);
    }

    // Edges: far-to-near by average depth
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

    // Nodes far-to-near
    const farToNear = [...projected].sort((a, b) => a.z - b.z);
    for (const p of farToNear) {
      const dist = hops.get(p.node.id);
      const dimmed = hops.size > 0 && dist === undefined;
      const isActive = p.node.id === activeId;
      const r = isActive ? p.r * 1.6 : dist === 1 ? p.r * 1.3 : p.r;
      ctx.globalAlpha = dimmed ? 0.35 : 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = isActive ? "#ffffff" : kindColor(p.node.kind);
      ctx.fill();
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
  }, [nodes, edges, hops, activeId, shell, byId]);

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
