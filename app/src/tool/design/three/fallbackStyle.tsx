// The scene's own plain look, used until (or whenever) the style lane (D4) is not there: one cached material per
// slot and mode, soft lights, and in blueprint mode crease lines in ink drawn from each mesh's edges.
// D4's makeBuildCtx / <DesignStyle> replace all of this when they load (lanes.ts).
import { useMemo } from 'react';
import * as THREE from 'three';
import { BLUEPRINT, type BuildCtx, type Part, type StyleMode } from '../contracts';
import type { ShellSurface } from './shellMat';

const PHOTO_PART: Record<Part, string> = {
  body: '#ebe7df', accent: '#33407f', wood: '#b48a5e', fabric: '#cdc5b8', leather: '#8b5434', metal: '#4a4c50',
  chrome: '#dcdde0', glass: '#cfe0e6', ceramic: '#f5f3ef', stone: '#d8d3ca', plant: '#4f7a3c', pot: '#b8693f',
  light: '#fff4e0', paper: '#f4eee2', mattress: '#f2f0ea', water: '#9cc6d8',
};
const PHOTO_SURFACE: Record<ShellSurface, string> = {
  wallIn: '#efebe4', wallOut: '#e4e0d6', wallCap: '#d9d4ca', floor: '#b98c5e', slab: '#bdb8ae', roof: '#4a4b4d',
  roofUnder: '#f2f0ea', stair: '#b98c5e', ground: '#d9d6cf',
};

const cache = new Map<string, THREE.Material>();

function blueprintMat(key: string): THREE.Material {
  const ink = key === 'accent' || key === 'plant';
  if (key === 'glass' || key === 'water') {
    return new THREE.MeshBasicMaterial({ color: '#dfe5f7', transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide });
  }
  return new THREE.MeshLambertMaterial({ color: ink ? BLUEPRINT.ink : '#ffffff', side: key === 'plant' || key === 'paper' ? THREE.DoubleSide : THREE.FrontSide });
}

function photoMat(key: string, color: string): THREE.Material {
  if (key === 'glass' || key === 'water') return new THREE.MeshStandardMaterial({ color, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.3, depthWrite: false });
  const metal = key === 'metal' || key === 'chrome';
  const m = new THREE.MeshStandardMaterial({ color, roughness: metal ? 0.3 : 0.8, metalness: metal ? 0.9 : 0 });
  if (key === 'light' || key === 'paper') {
    m.emissive = new THREE.Color('#ffd9a6');
    m.emissiveIntensity = 0.6;
  }
  return m;
}

function get(mode: StyleMode, key: string, photoColor: string) {
  const k = `${mode}:${key}`;
  let m = cache.get(k);
  if (!m) {
    m = mode === 'blueprint' ? blueprintMat(key) : photoMat(key, photoColor);
    m.userData.inkPart = key;
    cache.set(k, m);
  }
  return m;
}

/** A BuildCtx with plain materials (shared across calls, never disposed). */
export function fallbackCtx(mode: StyleMode): BuildCtx & { surface(s: ShellSurface): THREE.Material } {
  return {
    lod: 1,
    mat: (part) => get(mode, part, PHOTO_PART[part] ?? '#dddddd'),
    surface: (s) => get(mode, `surface.${s}`, PHOTO_SURFACE[s] ?? '#dddddd'),
  };
}

const edgeMat = new THREE.LineBasicMaterial({ color: BLUEPRINT.ink });
const edgePaper = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85 });

/**
 * Fallback blueprint lines: an ink LineSegments child on every mesh under `root` (creases above `deg`), paper lines
 * on ink-filled meshes. Returns the geometries made so they can be disposed. Skipped for glass and the ground.
 */
export function addFallbackEdges(root: THREE.Object3D, deg = 30): THREE.BufferGeometry[] {
  const made: THREE.BufferGeometry[] = [];
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !m.userData.noEdges) meshes.push(m);
  });
  for (const m of meshes) {
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    const key = mat?.userData?.inkPart as string | undefined;
    if (key === 'glass' || key === 'water' || key === 'surface.ground') continue;
    const g = new THREE.EdgesGeometry(m.geometry, deg);
    made.push(g);
    const l = new THREE.LineSegments(g, key === 'accent' || key === 'plant' ? edgePaper : edgeMat);
    l.userData = { tag: { kind: 'helper' }, fallbackEdge: true };
    l.raycast = () => {};
    m.add(l);
  }
  return made;
}

/** Lights and background when the style lane has no layer of its own. */
export function FallbackLook({ mode }: { mode: StyleMode }) {
  const bg = useMemo(() => new THREE.Color(mode === 'blueprint' ? BLUEPRINT.paper : '#e9e7e2'), [mode]);
  return (
    <>
      <primitive attach="background" object={bg} />
      {mode === 'blueprint' ? (
        <>
          <hemisphereLight args={['#ffffff', '#dfe3f2', 2.4]} />
          <directionalLight position={[-6, 12, 9]} intensity={0.9} />
        </>
      ) : (
        <>
          <hemisphereLight args={['#e4ecf4', '#8a8274', 0.9]} />
          <directionalLight position={[-8, 14, 10]} intensity={2.2} />
          <ambientLight intensity={0.25} />
        </>
      )}
    </>
  );
}
