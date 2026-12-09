"use client";

/**
 * Phase 3 theme: SOLAR SYSTEM / GALAXY (Three.js via R3F + Drei).
 *
 * - The core sun (centre) is your Second Brain itself — click it to
 *   clear the selection. Planets (documents) REVOLVE around it at
 *   Kepler-like speeds (inner faster). Links are drawn live between
 *   the planets' current positions every frame.
 * - Revolution pauses while a planet is hovered/selected, so moving
 *   planets stay clickable and their 1–2 hop links stay readable.
 * - Phase 2 rules kept: ALL links exist in one faint base layer; only
 *   1–2 hop edges light up. NO bloom/post-processing (layered emissive
 *   spheres fake the sun glow) — battery-friendly. NO floating labels:
 *   the name lives in the HUD chip, explanations in the drawer.
 *   (Mobile never loads this file — see BrainCanvas2D.)
 */

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Canvas, useFrame, type ThreeEvent } from "@react-three/fiber";
import { OrbitControls, Stars } from "@react-three/drei";
import type { BrainEdgeRaw, BrainNode, Vec3 } from "@/lib/types";
import {
  KIND_ORBIT_RADII,
  bfsHops,
  buildAdjacency,
  edgeLevel,
  kindColor,
  orbitalPosition,
} from "@/lib/graph";

interface Props {
  nodes: BrainNode[];
  edges: BrainEdgeRaw[];
  activeId: string | null;
  onHover: (id: string | null) => void;
  onSelect: (id: string | null) => void;
}

/* ---------- geometry helpers ---------- */

interface DynLines {
  geo: THREE.BufferGeometry;
  attr: THREE.BufferAttribute;
}

function makeDynLines(segmentCount: number): DynLines {
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(new Float32Array(segmentCount * 6), 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", attr);
  return { geo, attr };
}

function ringGeometry(radii: { radius: number; color: THREE.Color }[]): THREE.BufferGeometry {
  const SEG = 160;
  const positions: number[] = [];
  const colors: number[] = [];
  for (const { radius, color } of radii) {
    for (let i = 0; i < SEG; i++) {
      const a1 = (i / SEG) * Math.PI * 2;
      const a2 = ((i + 1) / SEG) * Math.PI * 2;
      positions.push(Math.cos(a1) * radius, 0, Math.sin(a1) * radius);
      positions.push(Math.cos(a2) * radius, 0, Math.sin(a2) * radius);
      colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(colors), 3));
  return geo;
}

function beltGeometry(count = 900): THREE.BufferGeometry {
  const arr = new Float32Array(count * 3);
  let seed = 987654321;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let i = 0; i < count; i++) {
    const a = rand() * Math.PI * 2;
    const r = 2.78 + rand() * 0.34; // between notes and documents rings
    arr[i * 3] = Math.cos(a) * r;
    arr[i * 3 + 1] = (rand() - 0.5) * 0.14;
    arr[i * 3 + 2] = Math.sin(a) * r;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
  return geo;
}

/* ---------- scene ---------- */

function SolarScene({ nodes, edges, activeId, onHover, onSelect }: Props) {
  const simTime = useRef(0);
  const planetRefs = useRef(new Map<string, THREE.Mesh>());
  const sunRef = useRef<THREE.Mesh>(null);
  const beltRef = useRef<THREE.Points>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const curPos = useRef<Float32Array>(new Float32Array(nodes.length * 3));

  const indexById = useMemo(() => new Map(nodes.map((n, i) => [n.id, i])), [nodes]);
  const hops = useMemo(() => bfsHops(buildAdjacency(edges), activeId, 2), [edges, activeId]);
  const hasFocus = hops.size > 0;

  const hop1Edges = useMemo(() => edges.filter((e) => edgeLevel(e, hops) === 1), [edges, hops]);
  const hop2Edges = useMemo(() => edges.filter((e) => edgeLevel(e, hops) === 2), [edges, hops]);

  const baseLines = useMemo(() => makeDynLines(edges.length), [edges]);
  const hop1Lines = useMemo(() => makeDynLines(hop1Edges.length), [hop1Edges]);
  const hop2Lines = useMemo(() => makeDynLines(hop2Edges.length), [hop2Edges]);

  const ringGeo = useMemo(() => {
    const kinds = [...new Set(nodes.map((n) => n.kind))];
    return ringGeometry(
      kinds.map((k) => ({
        radius: KIND_ORBIT_RADII[k] ?? KIND_ORBIT_RADII.other,
        color: new THREE.Color(kindColor(k)),
      })),
    );
  }, [nodes]);
  const beltGeo = useMemo(() => beltGeometry(), []);
  const nodeGeo = useMemo(() => new THREE.SphereGeometry(1, 24, 24), []);
  // Soft radial-gradient glow sprite for the sun (no hard disc edges,
  // and no bloom pass needed).
  const glowTex = useMemo(() => {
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
  }, []);

  useEffect(() => () => baseLines.geo.dispose(), [baseLines]);
  useEffect(() => () => hop1Lines.geo.dispose(), [hop1Lines]);
  useEffect(() => () => hop2Lines.geo.dispose(), [hop2Lines]);
  useEffect(() => () => ringGeo.dispose(), [ringGeo]);
  useEffect(() => () => beltGeo.dispose(), [beltGeo]);
  useEffect(() => () => nodeGeo.dispose(), [nodeGeo]);
  useEffect(() => () => glowTex.dispose(), [glowTex]);

  const writeEdges = (dyn: DynLines, list: BrainEdgeRaw[], pos: Float32Array) => {
    const arr = dyn.attr.array as Float32Array;
    list.forEach((e, i) => {
      const a = indexById.get(e.source);
      const b = indexById.get(e.target);
      if (a === undefined || b === undefined) return;
      arr[i * 6] = pos[a * 3];
      arr[i * 6 + 1] = pos[a * 3 + 1];
      arr[i * 6 + 2] = pos[a * 3 + 2];
      arr[i * 6 + 3] = pos[b * 3];
      arr[i * 6 + 4] = pos[b * 3 + 1];
      arr[i * 6 + 5] = pos[b * 3 + 2];
    });
    dyn.attr.needsUpdate = true;
  };

  useFrame((_, delta) => {
    // Revolution pauses while a planet is focused (hovered/selected).
    if (!activeId) simTime.current += Math.min(delta, 0.05);
    const t = simTime.current;

    if (curPos.current.length !== nodes.length * 3) {
      curPos.current = new Float32Array(nodes.length * 3);
    }
    const pos = curPos.current;
    nodes.forEach((node, i) => {
      const p: Vec3 = orbitalPosition(node.orbit, t);
      pos[i * 3] = p[0];
      pos[i * 3 + 1] = p[1];
      pos[i * 3 + 2] = p[2];
      const mesh = planetRefs.current.get(node.id);
      if (mesh) mesh.position.set(p[0], p[1], p[2]);
    });

    writeEdges(baseLines, edges, pos);
    writeEdges(hop2Lines, hop2Edges, pos);
    writeEdges(hop1Lines, hop1Edges, pos);

    if (sunRef.current) sunRef.current.rotation.y += delta * 0.15;
    if (beltRef.current) beltRef.current.rotation.y += delta * 0.012;
    if (ringRef.current && activeId) {
      const i = indexById.get(activeId);
      if (i !== undefined) {
        ringRef.current.position.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
      }
    }
  });

  const activeNode = activeId ? nodes.find((n) => n.id === activeId) : undefined;

  const handleOver = (e: ThreeEvent<PointerEvent>, id: string) => {
    e.stopPropagation();
    document.body.style.cursor = "pointer";
    onHover(id);
  };
  const handleOut = () => {
    document.body.style.cursor = "auto";
    onHover(null);
  };

  return (
    <group>
      <Stars radius={70} depth={45} count={2600} factor={4} saturation={0} fade speed={0.7} />

      {/* ---------- core sun (your Second Brain) ---------- */}
      <mesh
        ref={sunRef}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(null);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "auto";
        }}
      >
        <sphereGeometry args={[0.55, 32, 32]} />
        <meshStandardMaterial
          color="#fff3c4"
          emissive="#ffb020"
          emissiveIntensity={2.1}
          roughness={0.9}
          metalness={0}
          toneMapped={false}
        />
      </mesh>
      <sprite scale={[5.2, 5.2, 1]}>
        <spriteMaterial
          map={glowTex}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          opacity={0.9}
        />
      </sprite>

      {/* ---------- orbit rings + asteroid belt ---------- */}
      <lineSegments geometry={ringGeo} frustumCulled={false}>
        <lineBasicMaterial vertexColors transparent opacity={0.16} depthWrite={false} />
      </lineSegments>
      <points ref={beltRef} geometry={beltGeo} frustumCulled={false}>
        <pointsMaterial
          color="#94a3b8"
          size={0.035}
          sizeAttenuation
          transparent
          opacity={0.5}
          depthWrite={false}
        />
      </points>

      {/* ---------- links (live between revolving planets) ---------- */}
      <lineSegments geometry={baseLines.geo} frustumCulled={false}>
        <lineBasicMaterial color="#475569" transparent opacity={0.15} depthWrite={false} />
      </lineSegments>
      <lineSegments geometry={hop2Lines.geo} frustumCulled={false}>
        <lineBasicMaterial color="#0891b2" transparent opacity={0.6} depthWrite={false} />
      </lineSegments>
      <lineSegments geometry={hop1Lines.geo} frustumCulled={false}>
        <lineBasicMaterial color="#f59e0b" transparent opacity={0.95} depthWrite={false} />
      </lineSegments>

      {/* ---------- planets (documents) ---------- */}
      {nodes.map((node) => {
        const dist = hops.get(node.id);
        const isActive = node.id === activeId;
        const dimmed = hasFocus && dist === undefined;
        const color = kindColor(node.kind);
        const baseScale = node.radius * (isActive ? 1.65 : dist === 1 ? 1.3 : 1);
        return (
          <mesh
            key={node.id}
            geometry={nodeGeo}
            ref={(m: THREE.Mesh | null) => {
              if (m) planetRefs.current.set(node.id, m);
              else planetRefs.current.delete(node.id);
            }}
            position={node.position}
            scale={baseScale}
            onPointerOver={(e) => handleOver(e, node.id)}
            onPointerOut={handleOut}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(node.id);
            }}
          >
            <meshStandardMaterial
              color={dimmed ? "#22314d" : isActive ? "#ffffff" : color}
              emissive={dimmed ? "#0b1220" : isActive ? "#f59e0b" : color}
              emissiveIntensity={
                dimmed ? 0.25 : isActive ? 1.5 : dist === 1 ? 1.15 : dist === 2 ? 0.6 : 0.45
              }
              roughness={0.45}
              metalness={0.05}
              transparent={dimmed}
              opacity={dimmed ? 0.45 : 1}
            />
          </mesh>
        );
      })}

      {/* Selection ring around the active planet (no text label) */}
      {activeNode && (
        <mesh ref={ringRef} position={activeNode.position} scale={activeNode.radius * 2.7}>
          <sphereGeometry args={[1, 20, 14]} />
          <meshBasicMaterial color="#f59e0b" wireframe transparent opacity={0.35} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}

export default function BrainScene3D(props: Props) {
  return (
    <Canvas
      dpr={[1, 1.75]}
      camera={{ position: [0, 5.4, 9.8], fov: 48 }}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      style={{ background: "transparent" }}
    >
      <ambientLight intensity={0.32} />
      {/* The sun lights the planets — day/night shading comes free. */}
      <pointLight position={[0, 0, 0]} intensity={60} decay={1.8} color="#ffd9a0" />
      <directionalLight position={[4, 8, 6]} intensity={0.45} />
      <SolarScene {...props} />
      <OrbitControls
        makeDefault
        enablePan={false}
        enableDamping
        dampingFactor={0.08}
        rotateSpeed={0.6}
        minDistance={4}
        maxDistance={20}
      />
    </Canvas>
  );
}
