// Leaves for the plants: single leaf cards (a blade folded along its midrib, drooping toward the tip) placed one by
// one, and clumps of them round a small solid core. Everything lands in ONE slot (Part 'plant'), so a whole plant is
// one merged mesh per detail level and blueprint draws it as one solid ink silhouette (plants have no inner lines).
// Leaves are double-sided cards (the 'plant' material is double-sided in every style); a few triangles each:
// 4 x segments (segments from leafSegs: fewer at LOD 0, more at LOD 2); one segment is a flat diamond, 2 triangles.
import * as THREE from 'three';
import type { Part } from '../contracts';
import type { Kit, V3 } from './kit';

/** Leaf outlines: half-width (0..1) along the leaf from base (t = 0) to tip (t = 1). */
export const LEAF = {
  /** Olive, willow: narrow, widest a little below the middle. */
  lance: (t: number) => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.85)), 0.9),
  /** Fiddle-leaf fig: broad, widest past the middle, a slight waist, a blunt tip. */
  fiddle: (t: number) => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.55) * (1 - 0.13 * Math.exp(-(((t - 0.42) / 0.12) ** 2))),
  /** Pothos: heart-shaped, wide near the base, pointed tip. */
  heart: (t: number) => Math.pow(Math.sin(Math.PI * Math.max(0.06, Math.pow(1 - t, 0.72))), 0.8) * (t < 0.08 ? 0.55 + t * 5 : 1),
  /** Sansevieria blade: broad through most of its height, tapering to a sharp tip. */
  blade: (t: number) => Math.pow(Math.sin(Math.PI * (0.18 + 0.82 * t)), 0.55),
  /** Small oval leaf (boxwood, conifer scales). */
  oval: (t: number) => Math.sin(Math.PI * t),
} as const;

export type LeafShape = (t: number) => number;

export interface LeafOpts {
  /** Length and full width, metres. */
  len: number;
  wid: number;
  shape?: LeafShape;
  /** Segments along the leaf (4 triangles each). */
  segs?: number;
  /** Midrib bends away from the leaf's face toward the tip, share of the length (negative bends toward the face). */
  droop?: number;
  /** Edges raised above the midrib, share of the half-width (a V fold). */
  cup?: number;
  /** Turn about the midrib, radians. */
  roll?: number;
}

const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

/** A leaf card along +x (face +y) from the origin: midrib, two edge rows. Indexed, smooth normals across the fold. */
function leafGeo(o: LeafOpts): THREE.BufferGeometry {
  const n = Math.max(1, o.segs ?? 2), shape = o.shape ?? LEAF.lance;
  const droop = o.droop ?? 0.12, cup = o.cup ?? 0.22;
  if (n === 1) {
    // a small leaf seen from a distance: one diamond (2 triangles), widest where the outline is
    let tm = 0.5, best = 0;
    for (let i = 1; i < 10; i++) if (shape(i / 10) > best) (best = shape(i / 10)), (tm = i / 10);
    const hw = (o.wid / 2) * best, ym = -droop * o.len * tm * tm + cup * hw;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, tm * o.len, ym, hw, o.len, -droop * o.len, 0, tm * o.len, ym, -hw], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeVertexNormals();
    return g;
  }
  const pos: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const hw = (o.wid / 2) * Math.max(0, shape(t));
    const x = t * o.len, y = -droop * o.len * t * t;
    pos.push(x, y + cup * hw, -hw, x, y, 0, x, y + cup * hw, hw);
  }
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = i * 3, b = (i + 1) * 3;
    // left half (edge -z .. midrib), right half (midrib .. edge +z); wound so the face is +y
    idx.push(a, a + 1, b + 1, a, b + 1, b, a + 1, a + 2, b + 2, a + 1, b + 2, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Segments per leaf at the kit's detail level (`base` at LOD 1; small diamond leaves, base 1, stay one segment). */
export const leafSegs = (k: Kit, base: number) => (base <= 1 ? 1 : Math.max(1, k.lod === 0 ? Math.ceil(base / 2) : k.lod === 2 ? Math.round(base * 1.6) : base));

/**
 * Where leaves may reach: inside the item's footprint ellipse (w x d) and under its height. A leaf that would poke
 * out is shortened (up to a few times) or dropped, so the model's bounds stay the item's size.
 */
export function inside(k: Kit, p: THREE.Vector3, pad = 0): boolean {
  const ax = k.w / 2 - pad, az = k.d / 2 - pad;
  if (ax <= 0 || az <= 0) return false;
  return (p.x / ax) ** 2 + (p.z / az) ** 2 <= 1 && p.y <= k.h - pad && p.y >= pad;
}

/**
 * One leaf at `at` (item space), its midrib heading along `dir`, its face turned toward `face` (projected square
 * to the midrib; world up by default), then rolled. Returns false when it could not be fitted inside the item.
 */
export function leaf(k: Kit, at: V3, dir: V3, o: LeafOpts, face: V3 = [0, 1, 0], part: Part = 'plant', clip = true): boolean {
  X.set(dir[0], dir[1], dir[2]).normalize();
  Y.set(face[0], face[1], face[2]);
  Y.addScaledVector(X, -Y.dot(X));
  if (Y.lengthSq() < 1e-6) {
    Y.copy(UP).addScaledVector(X, -UP.dot(X));
    if (Y.lengthSq() < 1e-6) Y.set(1, 0, 0).addScaledVector(X, -X.x);
  }
  Y.normalize();
  if (o.roll) Y.applyAxisAngle(X, o.roll);
  Z.crossVectors(X, Y).normalize();
  let len = o.len, wid = o.wid;
  if (clip) {
    const p = new THREE.Vector3(at[0], at[1], at[2]);
    if (!inside(k, p, 0.005)) return false;
    let ok = false;
    for (let i = 0; i < 5 && !ok; i++) {
      const tip = p.clone().addScaledVector(X, len).addScaledVector(Y, -(o.droop ?? 0.12) * len);
      const mid = p.clone().addScaledVector(X, len * 0.6);
      const side = Z.clone().multiplyScalar(wid / 2);
      ok = inside(k, tip, 0.006) && inside(k, mid.clone().add(side), 0.006) && inside(k, mid.clone().sub(side), 0.006);
      if (!ok) (len *= 0.78), (wid *= 0.85);
    }
    if (!ok) return false;
  }
  const g = leafGeo({ ...o, len, wid });
  g.applyMatrix4(new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(at[0], at[1], at[2]));
  k.add(part, g);
  return true;
}

/**
 * A leaf direction for a leaf on a surface with outward normal `u`: mostly along the surface (a random tangent,
 * tipped downhill a little), partly out of it, so the leaves overlap like shingles instead of bristling.
 */
export function shingle(u: V3, R: () => number, lift = 0, out = 0.5): V3 {
  const n = new THREE.Vector3(u[0], u[1], u[2]).normalize();
  const a = R() * Math.PI * 2;
  const ref = Math.abs(n.y) < 0.9 ? UP : new THREE.Vector3(1, 0, 0);
  const t1 = new THREE.Vector3().crossVectors(n, ref).normalize();
  const t2 = new THREE.Vector3().crossVectors(n, t1);
  const d = t1.multiplyScalar(Math.cos(a)).addScaledVector(t2, Math.sin(a)).addScaledVector(n, out + (R() - 0.5) * 0.3);
  d.y += lift - 0.15;
  return [d.x, d.y, d.z];
}

export interface ClumpOpts {
  /** Number of leaves. */
  n: number;
  /** Leaf length range and width as a share of length. */
  len: readonly [number, number];
  widK: number;
  shape?: LeafShape;
  segs?: number;
  droop?: number;
  cup?: number;
  /** Solid core radius as a share of the clump radius (0 = none). Keeps the silhouette solid and shades the inside. */
  core?: number;
  /** Clump squashed vertically (ry = r * flat). */
  flat?: number;
  /** Leaves pointing upward more (0..1). */
  lift?: number;
  /** How far leaves stand out of the clump's surface (0 = lying on it, 1 = bristling); default 0.5. */
  out?: number;
}

/** A clump of leaves round (cx, cy, cz), radius r: a low-poly solid core with leaves rooted on and in it, pointing out. */
export function clump(k: Kit, c: V3, r: number, o: ClumpOpts, part: Part = 'plant') {
  const R = k.rand, flat = o.flat ?? 0.8, lift = o.lift ?? 0.25;
  if ((o.core ?? 0.6) > 0) {
    const cr = r * (o.core ?? 0.6);
    k.ball(part, cr, cr * flat, cr, c[0], c[1], c[2], k.lod === 0 ? 8 : 10);
  }
  for (let i = 0; i < o.n; i++) {
    // fairly even directions (a spiral over the sphere), jittered, favouring the top and sides
    const t = (i + 0.5) / o.n;
    const y = 1 - 2 * Math.pow(t, 0.8);
    const a = i * 2.39996 + R() * 0.6;
    const s = Math.sqrt(Math.max(0, 1 - y * y));
    const u: V3 = [Math.cos(a) * s, y * flat, Math.sin(a) * s];
    const depth = 0.45 + R() * 0.5;
    const at: V3 = [c[0] + u[0] * r * depth, c[1] + u[1] * r * depth, c[2] + u[2] * r * depth];
    const len = o.len[0] + (o.len[1] - o.len[0]) * R();
    leaf(k, at, shingle(u, R, lift, o.out ?? 0.5), { len, wid: len * o.widK, shape: o.shape, segs: o.segs, droop: o.droop, cup: o.cup, roll: (R() - 0.5) * 0.9 }, u, part);
  }
}
