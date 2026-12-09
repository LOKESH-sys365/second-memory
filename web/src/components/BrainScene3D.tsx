"use client";

/**
 * Desktop 3D view — deliberately restrained.
 *
 * A quiet solar-system data view: the core sun (your Second Brain),
 * planets (documents) revolving on faint orbit rings, and hairline
 * links that brighten only within 1–2 hops of the selected planet.
 * No bloom, glow discs, nebulae, comets or floating labels —
 * explanations live in the HUD chip and side drawer.
 * (Mobile never loads WebGL — see BrainCanvas2D.)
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
import { glowTexture, planetTexture, sunTexture } from "@/lib/planetTextures";

interface Props {
  nodes: BrainNode[];
  edges: BrainEdgeRaw[];
  activeId: string | null;
  onHover: (id: string | null) => void;
  onSelect: (id: string | null) => void;
}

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

function SolarScene({ nodes, edges, activeId, onHover, onSelect }: Props) {
  const simTime = useRef(0);
  const planetRefs = useRef(new Map<string, THREE.Mesh>());
  const sunRef = useRef<THREE.Mesh>(null);
  const sunMatRef = useRef<THREE.MeshStandardMaterial>(null);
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
  const nodeGeo = useMemo(() => new THREE.SphereGeometry(1, 28, 28), []);

  const texById = useMemo(() => new Map(nodes.map((n) => [n.id, planetTexture(n)])), [nodes]);
  const glowTex = useMemo(() => glowTexture(), []);
  const sunTex = useMemo(() => sunTexture(), []);

  const spinSpeeds = useMemo(
    () => nodes.map((_, i) => 0.1 + ((i * 37) % 10) / 10 * 0.22),
    [nodes],
  );

  useEffect(() => () => baseLines.geo.dispose(), [baseLines]);
  useEffect(() => () => hop1Lines.geo.dispose(), [hop1Lines]);
  useEffect(() => () => hop2Lines.geo.dispose(), [hop2Lines]);
  useEffect(() => () => ringGeo.dispose(), [ringGeo]);
  useEffect(() => () => nodeGeo.dispose(), [nodeGeo]);
  useEffect(() => () => glowTex.dispose(), [glowTex]);
  useEffect(() => () => sunTex.dispose(), [sunTex]);
  useEffect(
    () => () => {
      texById.forEach((t) => t.dispose());
    },
    [texById],
  );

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

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    // Revolution pauses while a planet is focused, so it stays clickable.
    if (!activeId) simTime.current += dt;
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
      if (mesh) {
        mesh.position.set(p[0], p[1], p[2]);
        mesh.rotation.y += dt * spinSpeeds[i];
      }
    });

    writeEdges(baseLines, edges, pos);
    writeEdges(hop2Lines, hop2Edges, pos);
    writeEdges(hop1Lines, hop1Edges, pos);

    if (sunRef.current) sunRef.current.rotation.y += dt * 0.12;
    if (sunMatRef.current) {
      sunMatRef.current.emissiveIntensity =
        0.82 + Math.sin(state.clock.elapsedTime * 1.1) * 0.04;
    }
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
      <Stars radius={70} depth={45} count={1400} factor={3} saturation={0} fade speed={0.5} />

      {/* Core sun */}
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
          ref={sunMatRef}
          map={sunTex}
          emissiveMap={sunTex}
          color="#ffffff"
          emissive="#ff9d00"
          emissiveIntensity={0.85}
          roughness={0.9}
          metalness={0}
        />
      </mesh>
      <sprite scale={[3.6, 3.6, 1]}>
        <spriteMaterial
          map={glowTex}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          opacity={0.32}
        />
      </sprite>

      {/* Orbit rings */}
      <lineSegments geometry={ringGeo} frustumCulled={false}>
        <lineBasicMaterial vertexColors transparent opacity={0.12} depthWrite={false} />
      </lineSegments>

      {/* Links (live between revolving planets) */}
      <lineSegments geometry={baseLines.geo} frustumCulled={false}>
        <lineBasicMaterial color="#475569" transparent opacity={0.14} depthWrite={false} />
      </lineSegments>
      <lineSegments geometry={hop2Lines.geo} frustumCulled={false}>
        <lineBasicMaterial color="#4f7fa8" transparent opacity={0.55} depthWrite={false} />
      </lineSegments>
      <lineSegments geometry={hop1Lines.geo} frustumCulled={false}>
        <lineBasicMaterial color="#d9a441" transparent opacity={0.9} depthWrite={false} />
      </lineSegments>

      {/* Planets */}
      {nodes.map((node) => {
        const dist = hops.get(node.id);
        const isActive = node.id === activeId;
        const dimmed = hasFocus && dist === undefined;
        const isMissing = node.status === "missing";
        const isArchived = node.status === "archived";
        const tex = texById.get(node.id);
        const baseScale = node.radius * (isActive ? 1.5 : dist === 1 ? 1.22 : 1);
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
              map={tex}
              emissiveMap={tex}
              color={dimmed ? "#3a4350" : isMissing ? "#5b6b82" : isArchived ? "#9aa7ba" : "#ffffff"}
              emissive={dimmed || isMissing ? "#0b1220" : "#ffffff"}
              emissiveIntensity={
                dimmed || isMissing ? 0.06 : isArchived ? 0.1 : isActive ? 0.35 : dist === 1 ? 0.3 : dist === 2 ? 0.2 : 0.1
              }
              roughness={0.8}
              metalness={0.05}
              transparent={dimmed || isMissing || isArchived}
              opacity={dimmed ? 0.45 : isMissing ? 0.55 : isArchived ? 0.8 : 1}
            />
          </mesh>
        );
      })}

      {/* Selection ring around the active planet */}
      {activeNode && (
        <mesh ref={ringRef} position={activeNode.position} scale={activeNode.radius * 2.6}>
          <sphereGeometry args={[1, 20, 14]} />
          <meshBasicMaterial color="#d9a441" wireframe transparent opacity={0.3} depthWrite={false} />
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
      <ambientLight intensity={0.38} />
      <pointLight position={[0, 0, 0]} intensity={55} decay={1.8} color="#ffd9a0" />
      <directionalLight position={[4, 8, 6]} intensity={0.4} />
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
