// Leaf-off deciduous trees for the full-screen 3D view, after the stills' trees (tools/blender/trees_bpy.py): a trunk
// and branches to the sixth order, each branch a 4-step bending tube tapering by 45 %, children at 25-50 degrees,
// 0.62-0.78 as long. Built once per variant and level of detail, 12 m tall with a 5 m crown radius (as trees_bpy),
// then drawn instanced, scaled to each tree's height and crown.
//   LOD 0 (near): trunk and big limbs as 6/5-sided tubes, middle orders 3-sided, the finest twigs as flat ribbons.
//   LOD 1 (far): fewer sides and steps, the finest twigs one straight ribbon each.
//   LOD 2 (distant, the place's trees out to the far ground): trunk and limbs only, one straight piece each, the
//   outer limbs as wider ribbons that stand in for the twigs' haze; casts no shadow.
// Plan metres (x east, y north, z up), as the rest of the scene's group.
import * as THREE from 'three';

export const TREE_H0 = 12;
export const TREE_R0 = 5;
export const N_VARIANTS = 4;

/** A small seeded generator (mulberry32), so each variant is the same on every load. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = (s = 1) => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()) * s;
  return { next, normal, uniform: (lo: number, hi: number) => lo + (hi - lo) * next(), int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo)) };
}

type V = THREE.Vector3;
interface Branch {
  pts: V[];
  radii: number[];
  depth: number;
}

/** The branch skeleton of one variant, before scaling (trees_bpy._variant). */
export function skeleton(seed: number): Branch[] {
  const R = rng(seed * 7919 + 13);
  const out: Branch[] = [];
  const up = new THREE.Vector3(0, 0, 1);
  const perp = (d: V) => {
    const a = Math.abs(d.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    return new THREE.Vector3().crossVectors(d, a).normalize();
  };
  const branch = (p0: V, d: V, length: number, r: number, depth: number) => {
    const pts = [p0.clone()], radii = [r];
    const p = p0.clone(), dd = d.clone();
    for (let i = 0; i < 4; i++) {
      dd.add(new THREE.Vector3(R.normal(0.12), R.normal(0.12), R.normal(0.12) + 0.05)).normalize();
      p.addScaledVector(dd, length / 4);
      pts.push(p.clone());
      radii.push(r * (1 - (0.45 * (i + 1)) / 4));
    }
    out.push({ pts, radii, depth: depth + 1 });
    if (depth >= 6 || r < 0.006) return;
    const n = depth > 0 ? R.int(2, 4) : R.int(3, 5);
    for (let k = 0; k < n; k++) {
      const t = k === 0 ? 1 : 0.45 + 0.5 * R.next();
      const at = pts[Math.min(4, Math.round(t * 4))];
      const ang = (R.uniform(25, 50) * Math.PI) / 180;
      const side = perp(dd).applyAxisAngle(dd, R.uniform(0, 2 * Math.PI));
      const nd = dd.clone().multiplyScalar(Math.cos(ang)).addScaledVector(side, Math.sin(ang));
      nd.addScaledVector(up, depth < 2 ? 0.25 : 0.05).normalize();
      branch(at, nd, length * R.uniform(0.62, 0.78), r * (depth < 3 ? 0.62 : 0.55), depth + 1);
    }
  };
  const trunkH = TREE_H0 * R.uniform(0.26, 0.34);
  const lean = new THREE.Vector3(R.normal(0.05), R.normal(0.05), 1).normalize();
  const top = lean.clone().multiplyScalar(trunkH);
  out.push({ pts: [new THREE.Vector3(0, 0, -0.4), new THREE.Vector3(0, 0, 0), lean.clone().multiplyScalar(trunkH * 0.5), top], radii: [0.3, 0.26, 0.22, 0.19], depth: 0 });
  branch(top, lean, TREE_H0 * 0.3, 0.17, 0);
  return out;
}

/** Sides of a branch's tube by its order and the level of detail; 0 = a flat ribbon, -1 = left out. */
export type Lod = 0 | 1 | 2;

export function sidesOf(depth: number, lod: Lod): number {
  if (lod === 2) return depth <= 1 ? 3 : depth <= 4 ? 0 : -1;
  if (lod === 0) return depth <= 1 ? 6 : depth <= 2 ? 5 : depth <= 4 ? 3 : 0;
  return depth <= 1 ? 4 : depth <= 3 ? 3 : 0;
}

/** Thinnest drawn radius (m, after scaling): finer twigs are drawn this wide so they do not vanish to nothing. */
const MIN_R = 0.012;

/** One variant at one level of detail, as a merged geometry with normals and a bark shade per vertex. */
export function treeGeometry(seed: number, lod: Lod): THREE.BufferGeometry {
  const sk = skeleton(seed);
  // normalise to TREE_H0 tall and TREE_R0 crown radius (98th percentile of the horizontal reach)
  let zmax = 0;
  const reach: number[] = [];
  for (const b of sk) for (const p of b.pts) {
    zmax = Math.max(zmax, p.z);
    reach.push(Math.hypot(p.x, p.y));
  }
  reach.sort((a, b) => a - b);
  const rmax = reach[Math.floor(reach.length * 0.98)] + 0.3;
  const sx = TREE_R0 / rmax, sz = TREE_H0 / (zmax + 0.3);
  const sr = Math.sqrt(sx * sz); // radii scale with the mean of the two

  const pos: number[] = [], nrm: number[] = [], col: number[] = [], twig: number[] = [], idx: number[] = [];
  const up = new THREE.Vector3(0, 0, 1);
  const tmp = new THREE.Vector3();
  for (const b of sk) {
    const sides = sidesOf(b.depth, lod);
    if (sides < 0) continue;
    let pts = b.pts.map((p) => new THREE.Vector3(p.x * sx, p.y * sx, p.z * sz));
    let radii = b.radii.map((r) => Math.max(MIN_R, r * sr) * (lod === 2 && b.depth >= 3 ? 2.6 : 1));
    if (lod === 2 && pts.length === 5) {
      pts = [pts[0], pts[4]];
      radii = [radii[0], radii[4]];
    } else if (lod === 1 && pts.length === 5) {
      // far: three rings a branch, the finest twigs a single straight ribbon
      const keep = b.depth >= 5 ? [0, 4] : [0, 2, 4];
      pts = keep.map((i) => pts[i]);
      radii = keep.map((i) => radii[i]);
    }
    // bark: dark grey-brown at the trunk, a little lighter and greyer toward the twigs
    const shade = Math.min(1, b.depth / 6);
    const c = [0.062 + 0.03 * shade, 0.05 + 0.026 * shade, 0.042 + 0.024 * shade];
    const base = pos.length / 3;
    if (sides === 0) {
      // a flat ribbon, its width level (it reads from above and from the side alike)
      for (let i = 0; i < pts.length; i++) {
        const d = tmp.subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]).normalize();
        const w = new THREE.Vector3().crossVectors(d, up);
        if (w.lengthSq() < 1e-6) w.set(1, 0, 0);
        w.normalize();
        const n = new THREE.Vector3().crossVectors(w, d).normalize();
        for (const s of [-1, 1]) {
          const p = pts[i].clone().addScaledVector(w, radii[i] * s * 1.6);
          pos.push(p.x, p.y, p.z);
          nrm.push(n.x, n.y, n.z);
          col.push(...c);
          twig.push(1);
        }
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const a = base + i * 2;
        idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
      }
      continue;
    }
    // a tube: one ring per point, the ring turned with the branch
    // the ring's frame carried along the branch (parallel transport), so the tube does not twist
    let u = new THREE.Vector3();
    for (let i = 0; i < pts.length; i++) {
      const d = new THREE.Vector3().subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]).normalize();
      if (i === 0) u.crossVectors(d, Math.abs(d.z) < 0.9 ? up : new THREE.Vector3(1, 0, 0));
      else u.addScaledVector(d, -u.dot(d));
      if (u.lengthSq() < 1e-8) u.crossVectors(d, new THREE.Vector3(1, 0, 0));
      u = u.normalize();
      const v = new THREE.Vector3().crossVectors(d, u).normalize();
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const n = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
        const p = pts[i].clone().addScaledVector(n, radii[i]);
        pos.push(p.x, p.y, p.z);
        nrm.push(n.x, n.y, n.z);
        // a darker underside and foot (soil splash, moss)
        const k2 = 0.85 + 0.15 * Math.max(0, n.z) - (b.depth === 0 ? 0.12 * (1 - Math.min(1, pts[i].z / 1.5)) : 0);
        col.push(c[0] * k2, c[1] * k2, c[2] * k2);
        twig.push(0);
      }
    }
    for (let i = 0; i < pts.length - 1; i++)
      for (let k = 0; k < sides; k++) {
        const a = base + i * sides + k, b2 = base + i * sides + ((k + 1) % sides);
        idx.push(a, b2, b2 + sides, a, b2 + sides, a + sides);
      }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('twig', new THREE.Float32BufferAttribute(twig, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/**
 * The trees' shadow caster: the trunk and branches but not the ribbon twigs (attribute 'twig' = 1, folded to a
 * point), whose shadows at the shadow map's 3-5 cm texel only speckle the walls like dirt.
 */
export function treeDepthMaterial(): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float twig;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nif ( twig > 0.5 ) transformed = vec3( 0.0 );');
  };
  m.customProgramCacheKey = () => 'bh-tree-depth';
  return m;
}

/** Bark: rough, a colour per vertex (linear), drawn from both sides (the ribbons). */
export function barkMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide });
  m.envMapIntensity = 0.8;
  return m;
}

export interface TreeInstance {
  x: number;
  y: number;
  z: number;
  height: number;
  crownR: number;
  variant: number;
  rot: number;
}

/** Instance matrix of a tree: base on the ground, turned, scaled to its crown and height. */
export function treeMatrix(t: TreeInstance, out = new THREE.Matrix4()): THREE.Matrix4 {
  const s = t.crownR / TREE_R0;
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), t.rot);
  return out.compose(new THREE.Vector3(t.x, t.y, t.z), q, new THREE.Vector3(s, s, t.height / TREE_H0));
}

const frac = (x: number) => x - Math.floor(x);

// The variants are built once per page and shared by every scene (a few hundred kB; never disposed).
const shared = new Map<string, THREE.BufferGeometry>();
function sharedGeometry(v: number, lod: Lod): THREE.BufferGeometry {
  const k = `${v}/${lod}`;
  let g = shared.get(k);
  if (!g) shared.set(k, (g = treeGeometry(101 + v, lod)));
  return g;
}

/** Distance (m, camera to trunk) inside which a tree is drawn at LOD 0. */
export const LOD_NEAR = 80;
/** Distance (m) beyond which a tree is drawn at LOD 2 (no shadow). */
export const LOD_FAR = 220;
const LODS: Lod[] = [0, 1, 2];

/**
 * All the trees of a scene: one instanced mesh per variant and level of detail. `update(eye)` moves each tree to
 * the level its distance from the camera asks for (cheap: a few hundred matrices); returns whether anything moved.
 */
export class TreeField {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[][] = [];
  private lodOf: Int8Array;
  readonly triangles: [number, number, number];

  private depth = treeDepthMaterial();

  constructor(private trees: TreeInstance[], mat: THREE.Material, layer: number) {
    const per = Array.from({ length: N_VARIANTS }, (_, v) => trees.filter((t) => t.variant % N_VARIANTS === v).length);
    const tris: [number, number, number] = [0, 0, 0];
    for (let v = 0; v < N_VARIANTS; v++) {
      const row: THREE.InstancedMesh[] = [];
      for (const lod of LODS) {
        const g = sharedGeometry(v, lod);
        tris[lod] = Math.max(tris[lod], (g.index?.count ?? 0) / 3);
        const m = new THREE.InstancedMesh(g, mat, Math.max(1, per[v]));
        m.count = 0;
        m.castShadow = lod < 2;
        m.customDepthMaterial = this.depth;
        m.receiveShadow = true;
        m.frustumCulled = false;
        m.layers.set(layer);
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        row.push(m);
        this.group.add(m);
      }
      this.meshes.push(row);
    }
    this.triangles = tris;
    this.lodOf = new Int8Array(trees.length).fill(-1);
  }

  update(eye: readonly number[]): boolean {
    const want = this.trees.map((t) => {
      const d = Math.hypot(t.x - eye[0], t.y - eye[1], t.z + t.height * 0.5 - eye[2]);
      return d < LOD_NEAR ? 0 : d < LOD_FAR ? 1 : 2;
    });
    if (want.every((w, i) => w === this.lodOf[i])) return false;
    const counts = this.meshes.map(() => [0, 0, 0]);
    const m4 = new THREE.Matrix4();
    const c = new THREE.Color();
    this.trees.forEach((t, i) => {
      const v = t.variant % N_VARIANTS, l = want[i];
      const mesh = this.meshes[v][l];
      const k = counts[v][l]++;
      mesh.setMatrixAt(k, treeMatrix(t, m4));
      // a little difference from tree to tree in the bark's tone
      const j = 0.82 + 0.36 * frac(Math.sin(i * 12.9898 + t.rot * 78.233) * 43758.5453);
      mesh.setColorAt(k, c.setRGB(j, j * (0.97 + 0.03 * (i % 3)), j * 0.98));
      this.lodOf[i] = l;
    });
    this.meshes.forEach((row, v) => row.forEach((mesh, l) => {
      mesh.count = counts[v][l];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }));
    return true;
  }

  dispose() {
    for (const row of this.meshes) for (const m of row) m.dispose();
    this.depth.dispose();
  }
}
