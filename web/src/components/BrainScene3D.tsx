"use client";

/**
 * Desktop 3D brain (Three.js via React Three Fiber + Drei).
 *
 * Anti-noise rules baked in:
 *  - ALL edges exist in one faint base layer (opacity 0.15). Only edges
 *    within 1–2 hops of the active node get a bright highlight layer.
 *  - NO bloom / post-processing anywhere — emissive materials give the
 *    glow, so this stays light on battery. (Mobile doesn't even load
 *    WebGL: BrainApp swaps in the 2D canvas renderer there.)
 *  - NO floating text labels. The active node's name lives in the HUD;
 *    everything else is in the side drawer.
 */

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Canvas, useFrame, type ThreeEvent } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { BrainEdgeRaw, BrainNode, Vec3 } from "@/lib/types";
import { bfsHops, buildAdjacency, edgeLevel, kindColor, shellPoints } from "@/lib/graph";

interface Props {
  nodes: BrainNode[];
  edges: BrainEdgeRaw[];
  activeId: string | null;
  onHover: (id: string | null) => void;
  onSelect: (id: string | null) => void;
}

function lineGeometry(pairs: [Vec3, Vec3][]): THREE.BufferGeometry {
  const arr = new Float32Array(pairs.length * 6);
  pairs.forEach((p, i) => {
    arr.set(p[0], i * 6);
    arr.set(p[1], i * 6 + 3);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
  return geo;
}

function pointsGeometry(pts: Vec3[]): THREE.BufferGeometry {
  const arr = new Float32Array(pts.length * 3);
  pts.forEach((p, i) => arr.set(p, i * 3));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
  return geo;
}

function BrainScene({ nodes, edges, activeId, onHover, onSelect }: Props) {
  const groupRef = useRef<THREE.Group>(null);

  // Gentle idle rotation only when nothing is focused.
  useFrame((_, delta) => {
    if (groupRef.current && !activeId) {
      groupRef.current.rotation.y += delta * 0.045;
    }
  });

  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const hops = useMemo(
    () => bfsHops(buildAdjacency(edges), activeId, 2),
    [edges, activeId],
  );
  const hasFocus = hops.size > 0;

  const pairsOf = (level: 0 | 1 | 2) =>
    edges
      .filter((e) => edgeLevel(e, hops) === level)
      .map((e) => {
        const a = byId.get(e.source);
        const b = byId.get(e.target);
        return a && b ? ([a.position, b.position] as [Vec3, Vec3]) : null;
      })
      .filter((p): p is [Vec3, Vec3] => p !== null);

  const baseGeo = useMemo(
    () => lineGeometry(edges.map((e) => [byId.get(e.source)?.position ?? [0, 0, 0], byId.get(e.target)?.position ?? [0, 0, 0]] as [Vec3, Vec3])),
    // byId changes with nodes; edges compared by contents via parent memo.
    [edges, byId], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const hop1Geo = useMemo(() => lineGeometry(pairsOf(1)), [edges, hops, byId]); // eslint-disable-line
  const hop2Geo = useMemo(() => lineGeometry(pairsOf(2)), [edges, hops, byId]); // eslint-disable-line
  const shellGeo = useMemo(() => pointsGeometry(shellPoints(650)), []);
  const nodeGeo = useMemo(() => new THREE.SphereGeometry(1, 20, 20), []);

  useEffect(() => () => baseGeo.dispose(), [baseGeo]);
  useEffect(() => () => hop1Geo.dispose(), [hop1Geo]);
  useEffect(() => () => hop2Geo.dispose(), [hop2Geo]);
  useEffect(() => () => shellGeo.dispose(), [shellGeo]);
  useEffect(() => () => nodeGeo.dispose(), [nodeGeo]);

  const activeNode = activeId ? byId.get(activeId) : undefined;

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
    <group ref={groupRef}>
      {/* Faint cortex shell */}
      <points geometry={shellGeo}>
        <pointsMaterial
          color="#64748b"
          size={0.045}
          sizeAttenuation
          transparent
          opacity={0.32}
          depthWrite={false}
        />
      </points>

      {/* ALL links, faint — the quiet background web */}
      <lineSegments geometry={baseGeo}>
        <lineBasicMaterial color="#475569" transparent opacity={0.15} depthWrite={false} />
      </lineSegments>
      {/* 2-hop neighbourhood */}
      <lineSegments geometry={hop2Geo}>
        <lineBasicMaterial color="#0891b2" transparent opacity={0.6} depthWrite={false} />
      </lineSegments>
      {/* 1-hop direct links */}
      <lineSegments geometry={hop1Geo}>
        <lineBasicMaterial color="#f59e0b" transparent opacity={0.95} depthWrite={false} />
      </lineSegments>

      {nodes.map((node) => {
        const dist = hops.get(node.id);
        const isActive = node.id === activeId;
        const dimmed = hasFocus && dist === undefined;
        const color = kindColor(node.kind);
        const scale = isActive
          ? node.radius * 1.65
          : dist === 1
            ? node.radius * 1.3
            : node.radius;
        return (
          <mesh
            key={node.id}
            geometry={nodeGeo}
            position={node.position}
            scale={scale}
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
              emissiveIntensity={dimmed ? 0.25 : isActive ? 1.5 : dist === 1 ? 1.15 : dist === 2 ? 0.6 : 0.38}
              roughness={0.35}
              metalness={0.1}
              transparent={dimmed}
              opacity={dimmed ? 0.45 : 1}
            />
          </mesh>
        );
      })}

      {/* Selection ring around the active node (no text label) */}
      {activeNode && (
        <mesh position={activeNode.position} scale={activeNode.radius * 2.6}>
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
      camera={{ position: [0, 1.3, 10.6], fov: 48 }}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      style={{ background: "transparent" }}
    >
      <ambientLight intensity={0.85} />
      <directionalLight position={[5, 8, 6]} intensity={2.1} />
      <pointLight position={[-6, -2, -4]} intensity={26} color="#22d3ee" />
      <BrainScene {...props} />
      <OrbitControls
        makeDefault
        enablePan={false}
        enableDamping
        dampingFactor={0.08}
        rotateSpeed={0.6}
        minDistance={5}
        maxDistance={18}
      />
    </Canvas>
  );
}
