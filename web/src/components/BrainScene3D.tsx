"use client";

/**
 * Phase 3 theme (polished): SOLAR SYSTEM / GALAXY.
 *
 * Inspired by the reference photos, all procedural (no image assets):
 *  - Spiral galaxy arms (blue-white + pink nebula knots) swirl slowly
 *    behind the system; warm elliptical core glow at the centre.
 *  - The core sun lights the planets (day/night shading) and sports a
 *    soft radial glow + faint diffraction rays — no bloom pass needed.
 *  - Planets have canvas-generated surfaces: Earth-like notes
 *    (continents, clouds, atmosphere rim), banded gas-giant documents
 *    (some with Saturn rings), cratered rocky inbox worlds. Planets
 *    both REVOLVE around the sun and spin on their own axis.
 *  - Comets streak along elliptical paths with additive fading tails;
 *    bright stars carry diffraction spikes (deep-field photo).
 *
 * Phase 2 rules kept: ALL links faint base layer, only 1–2 hop edges
 * light up (redrawn live between revolving planets); revolution pauses
 * while a planet is hovered/selected so it stays clickable; NO floating
 * labels (HUD chip + drawer). Mobile uses the static 2D renderer.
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
  galaxySpiral,
  kindColor,
  orbitalPosition,
} from "@/lib/graph";
import {
  accretionTexture,
  cometGlowTexture,
  glowTexture,
  nebulaTexture,
  planetTexture,
  raysTexture,
  softDiscTexture,
  sunTexture,
} from "@/lib/planetTextures";

interface Props {
  nodes: BrainNode[];
  edges: BrainEdgeRaw[];
  activeId: string | null;
  onHover: (id: string | null) => void;
  onSelect: (id: string | null) => void;
}

/* ---------- helpers ---------- */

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

function seededRand(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- comet with fading tail ---------- */

function Comet({
  A,
  B,
  speed,
  phase,
  incl,
  glowTex,
}: {
  A: number;
  B: number;
  speed: number;
  phase: number;
  incl: number;
  glowTex: THREE.Texture;
}) {
  const TAIL = 40;
  const headRef = useRef<THREE.Sprite>(null);
  const tRef = useRef(0);

  const tail = useMemo(() => {
    // Rendered as lineSegments (pairs between consecutive tail points).
    const geo = new THREE.BufferGeometry();
    const pos = new THREE.BufferAttribute(new Float32Array((TAIL - 1) * 6), 3);
    pos.setUsage(THREE.DynamicDrawUsage);
    const colArr = new Float32Array((TAIL - 1) * 6);
    const fade = (k: number) => Math.pow(1 - k / TAIL, 1.6);
    for (let k = 0; k < TAIL - 1; k++) {
      for (const [off, idx] of [[0, k], [3, k + 1]] as const) {
        const f = fade(idx);
        // Pale cyan-white ion tail (teal comet reference photo).
        colArr[k * 6 + off] = 0.72 * f;
        colArr[k * 6 + off + 1] = 0.97 * f;
        colArr[k * 6 + off + 2] = 0.95 * f;
      }
    }
    geo.setAttribute("position", pos);
    geo.setAttribute("color", new THREE.BufferAttribute(colArr, 3));
    return { geo, pos };
  }, [TAIL]);

  useEffect(() => () => tail.geo.dispose(), [tail]);

  const at = (a: number): Vec3 => [Math.cos(a) * A, Math.sin(a) * incl * A, Math.sin(a) * B];

  useFrame((_, delta) => {
    tRef.current += Math.min(delta, 0.05);
    const a = phase + speed * tRef.current;
    const dir = Math.sign(speed) || 1;
    const arr = tail.pos.array as Float32Array;
    for (let k = 0; k < TAIL - 1; k++) {
      const p0 = at(a - dir * k * 0.022);
      const p1 = at(a - dir * (k + 1) * 0.022);
      arr[k * 6] = p0[0];
      arr[k * 6 + 1] = p0[1];
      arr[k * 6 + 2] = p0[2];
      arr[k * 6 + 3] = p1[0];
      arr[k * 6 + 4] = p1[1];
      arr[k * 6 + 5] = p1[2];
    }
    tail.pos.needsUpdate = true;
    if (headRef.current) {
      const h = at(a);
      headRef.current.position.set(h[0], h[1], h[2]);
    }
  });

  return (
    <group>
      <lineSegments geometry={tail.geo} frustumCulled={false}>
        <lineBasicMaterial
          vertexColors
          transparent
          opacity={0.85}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </lineSegments>
      <sprite ref={headRef} scale={[0.85, 0.85, 1]}>
        <spriteMaterial map={glowTex} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
    </group>
  );
}

/* ---------- scene ---------- */

function SolarScene({ nodes, edges, activeId, onHover, onSelect }: Props) {
  const simTime = useRef(0);
  const planetRefs = useRef(new Map<string, THREE.Mesh>());
  const sunRef = useRef<THREE.Mesh>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const spiralRef = useRef<THREE.Group>(null);
  const discRef = useRef<THREE.Group>(null);
  const raysMatRef = useRef<THREE.SpriteMaterial>(null);
  const sunMatRef = useRef<THREE.MeshStandardMaterial>(null);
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
  const saturnGeo = useMemo(() => new THREE.RingGeometry(1.42, 2.05, 56), []);

  const texById = useMemo(
    () => new Map(nodes.map((n) => [n.id, planetTexture(n)])),
    [nodes],
  );
  const glowTex = useMemo(() => glowTexture(), []);
  const raysTex = useMemo(() => raysTexture(), []);
  const softTex = useMemo(() => softDiscTexture(), []);
  const sunTex = useMemo(() => sunTexture(), []);
  const discTex = useMemo(() => accretionTexture(), []);
  const cometTex = useMemo(() => cometGlowTexture(), []);
  const nebulaTexs = useMemo(
    () => [
      nebulaTexture(101, ["#2dd4bf", "#0ea5b7", "#67e8f9"]),
      nebulaTexture(202, ["#a855f7", "#ec4899", "#6366f1"]),
      nebulaTexture(303, ["#38bdf8", "#818cf8", "#c084fc"]),
    ],
    [],
  );

  // Distant nebula clouds (photo 2) — huge soft sprites on a far shell.
  const nebulae = useMemo(() => {
    const rand = seededRand(555777);
    return Array.from({ length: 7 }, (_, i) => {
      const u = rand() * 2 - 1;
      const t = rand() * Math.PI * 2;
      const r = 34 + rand() * 18;
      const s = Math.sqrt(1 - u * u);
      return {
        pos: [r * s * Math.cos(t), r * u * 0.55, r * s * Math.sin(t)] as Vec3,
        scale: 20 + rand() * 20,
        tex: i % nebulaTexs.length,
        opacity: 0.12 + rand() * 0.08,
      };
    });
  }, [nebulaTexs.length]);

  const spinSpeeds = useMemo(
    () => nodes.map((_, i) => 0.12 + ((i * 37) % 10) / 10 * 0.28),
    [nodes],
  );

  // Spiral galaxy arms: star stream + brighter pink knots.
  const spiralGeos = useMemo(() => {
    const all = galaxySpiral(2600);
    const build = (list: typeof all) => {
      const pos = new Float32Array(list.length * 3);
      const col = new Float32Array(list.length * 3);
      list.forEach((pt, i) => {
        pos.set(pt.p, i * 3);
        col.set(pt.c, i * 3);
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
      return geo;
    };
    return {
      arms: build(all.filter((p) => !p.knot)),
      knots: build(all.filter((p) => p.knot)),
    };
  }, []);

  // Bright deep-field stars with diffraction spikes.
  const spikeStars = useMemo(() => {
    const rand = seededRand(777001);
    return Array.from({ length: 26 }, () => {
      const u = rand() * 2 - 1;
      const t = rand() * Math.PI * 2;
      const r = 24 + rand() * 20;
      const s = Math.sqrt(1 - u * u);
      return {
        pos: [r * s * Math.cos(t), r * u * 0.7, r * s * Math.sin(t)] as Vec3,
        scale: 1.1 + rand() * 1.5,
        rot: rand() * Math.PI,
      };
    });
  }, []);

  useEffect(() => () => baseLines.geo.dispose(), [baseLines]);
  useEffect(() => () => hop1Lines.geo.dispose(), [hop1Lines]);
  useEffect(() => () => hop2Lines.geo.dispose(), [hop2Lines]);
  useEffect(() => () => ringGeo.dispose(), [ringGeo]);
  useEffect(() => () => nodeGeo.dispose(), [nodeGeo]);
  useEffect(() => () => saturnGeo.dispose(), [saturnGeo]);
  useEffect(() => () => glowTex.dispose(), [glowTex]);
  useEffect(() => () => sunTex.dispose(), [sunTex]);
  useEffect(() => () => discTex.dispose(), [discTex]);
  useEffect(() => () => cometTex.dispose(), [cometTex]);
  useEffect(
    () => () => {
      nebulaTexs.forEach((t) => t.dispose());
    },
    [nebulaTexs],
  );
  useEffect(() => () => raysTex.dispose(), [raysTex]);
  useEffect(() => () => softTex.dispose(), [softTex]);
  useEffect(
    () => () => {
      spiralGeos.arms.dispose();
      spiralGeos.knots.dispose();
    },
    [spiralGeos],
  );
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

    if (sunRef.current) sunRef.current.rotation.y += dt * 0.15;
    // Gentle solar pulse + slowly swirling accretion disc.
    if (sunMatRef.current) {
      sunMatRef.current.emissiveIntensity =
        1.55 + Math.sin(state.clock.elapsedTime * 1.4) * 0.12;
    }
    if (discRef.current) discRef.current.rotation.y += dt * 0.02;
    if (spiralRef.current) spiralRef.current.rotation.y += dt * 0.008;
    if (raysMatRef.current) raysMatRef.current.rotation += dt * 0.02;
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
      <Stars radius={70} depth={45} count={2200} factor={4} saturation={0} fade speed={0.7} />

      {/* Nebula clouds far behind the system (dark teal/purple photo) */}
      {nebulae.map((n, i) => (
        <sprite key={i} position={n.pos} scale={[n.scale, n.scale * 0.7, 1]}>
          <spriteMaterial
            map={nebulaTexs[n.tex]}
            transparent
            opacity={n.opacity}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </sprite>
      ))}

      {/* Bright stars with diffraction spikes (deep-field look) */}
      {spikeStars.map((s, i) => (
        <sprite key={i} position={s.pos} scale={[s.scale, s.scale, 1]}>
          <spriteMaterial
            map={raysTex}
            rotation={s.rot}
            transparent
            opacity={0.75}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </sprite>
      ))}

      {/* Spiral galaxy arms (reference photo 1) */}
      <group ref={spiralRef}>
        <points geometry={spiralGeos.arms} frustumCulled={false}>
          <pointsMaterial
            size={0.05}
            map={softTex}
            vertexColors
            transparent
            opacity={0.7}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            sizeAttenuation
          />
        </points>
        <points geometry={spiralGeos.knots} frustumCulled={false}>
          <pointsMaterial
            size={0.16}
            map={softTex}
            vertexColors
            transparent
            opacity={0.8}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            sizeAttenuation
          />
        </points>
      </group>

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
          ref={sunMatRef}
          map={sunTex}
          emissiveMap={sunTex}
          color="#ffffff"
          emissive="#ff9d00"
          emissiveIntensity={1.55}
          roughness={0.9}
          metalness={0}
          toneMapped={false}
        />
      </mesh>
      {/* Elliptical galactic-core glow + round halo + slow rays */}
      <sprite scale={[7.2, 3.6, 1]}>
        <spriteMaterial map={glowTex} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={0.5} />
      </sprite>
      <sprite scale={[4.8, 4.8, 1]}>
        <spriteMaterial map={glowTex} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={0.85} />
      </sprite>
      <sprite scale={[7, 7, 1]}>
        <spriteMaterial
          ref={raysMatRef}
          map={raysTex}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          opacity={0.55}
        />
      </sprite>

      {/* ---------- orbit rings ---------- */}
      <lineSegments geometry={ringGeo} frustumCulled={false}>
        <lineBasicMaterial vertexColors transparent opacity={0.1} depthWrite={false} />
      </lineSegments>

      {/* Swirling accretion disc (fiery photo 1) */}
      <group ref={discRef}>
        <mesh rotation-x={-Math.PI / 2} position={[0, -0.03, 0]}>
          <circleGeometry args={[5.9, 64]} />
          <meshBasicMaterial
            map={discTex}
            transparent
            opacity={0.38}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.DoubleSide}
          />
        </mesh>
      </group>

      {/* ---------- comets (teal heads, photo 3) ---------- */}
      <Comet A={5.6} B={4.4} speed={0.22} phase={0.8} incl={0.22} glowTex={cometTex} />
      <Comet A={6.4} B={3.9} speed={-0.16} phase={3.4} incl={-0.15} glowTex={cometTex} />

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
        const isMissing = node.status === "missing";
        const isArchived = node.status === "archived";
        const tex = texById.get(node.id);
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
              map={tex}
              emissiveMap={tex}
              color={dimmed ? "#334155" : isMissing ? "#5b6b82" : isArchived ? "#9aa7ba" : "#ffffff"}
              emissive={dimmed || isMissing ? "#0b1220" : "#ffffff"}
              emissiveIntensity={
                dimmed || isMissing ? 0.08 : isArchived ? 0.16 : isActive ? 0.5 : dist === 1 ? 0.42 : dist === 2 ? 0.3 : 0.22
              }
              roughness={0.75}
              metalness={0.05}
              transparent={dimmed || isMissing || isArchived}
              opacity={dimmed ? 0.45 : isMissing ? 0.55 : isArchived ? 0.8 : 1}
            />
            {/* Saturn-style ring on some planets (reference photo 2) */}
            {node.hasRing && !dimmed && !isMissing && (
              <mesh geometry={saturnGeo} rotation={[-Math.PI / 2 + 0.45, 0, 0.3]}>
                <meshBasicMaterial
                  color={node.kind === "documents" ? "#d8c9a3" : "#b8c4d4"}
                  transparent
                  opacity={0.32}
                  side={THREE.DoubleSide}
                  depthWrite={false}
                />
              </mesh>
            )}
            {/* Atmosphere rim on Earth-like notes */}
            {node.kind === "notes" && !dimmed && (
              <mesh geometry={nodeGeo} scale={1.22}>
                <meshBasicMaterial
                  color="#38bdf8"
                  side={THREE.BackSide}
                  transparent
                  opacity={0.16}
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                />
              </mesh>
            )}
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
      <pointLight position={[0, 0, 0]} intensity={78} decay={1.8} color="#ffd9a0" />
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
