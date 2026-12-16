// The cottage as a three.js model, built from the same tested rectangle, height and stories as the MapLibre pieces
// in cottage.ts (cottageFeatures) and the same eave (eaveFt). The walls stand exactly on the tested rectangle; a true
// gable roof runs along the long side with its ridge at the tested height; a 1 ft overhang with a light fascia and
// soffit; standing seams on a charcoal metal roof; windows and a door set into the walls (dark glass behind light
// frames, sills); a concrete plinth and a stoop. On a slope the plinth reaches down to the lowest ground corner.
//
// Units: metres. Axes: x east, y north, z up, origin at the centre of the rectangle, z = 0 at the ground under the
// highest corner (grade). The floor sits a plinth above grade. Pure: no WebGL, so it runs in the unit tests.
//
// Kit: parts made in Blender (app/public/render/cottage_kit.glb) can stand in later. `kit.materials` replaces any
// material by name; `kit.window` / `kit.door` replace the procedural frame and glass of each opening. A kit part is
// modelled 1 m wide (x) and 1 m tall (y, glTF up), its front facing +z, its origin at the bottom centre of the opening
// on the wall's outer face; it is scaled to each opening and turned to face out of its wall.
import * as THREE from 'three';
import type { Pt } from '../../lib/fitBox';
import { eaveFt, type CottageInput } from '../cottage';

export const FT = 0.3048;
/** Floor above grade (the plinth that shows on flat ground). */
export const PLINTH_FT = 0.6;
/** Roof overhang past the walls, metres. */
export const OVERHANG_M = 1 * FT;
const OVERHANG = OVERHANG_M;
/** Vertical thickness of the roof slab (shows as the fascia). */
export const ROOF_T = 0.17;
/** The ridge cap stands this much above the roof surface at the ridge; its top is the tested height. */
export const CAP_H = 0.045;
/** Plinth footing below the lowest corner. */
const FOOTING = 0.25;
/**
 * Walk-out rule (cottageMesh, the full-screen view and the Blender stills alike): grade is the highest ground under
 * the rectangle and the floor sits PLINTH_FT above it. On each wall the siding runs down to WALK_OUT_M above the
 * ground at that wall's corners (straight between them, never above the floor), so a downhill side reads as a
 * walk-out basement with a band of concrete at the ground; the uphill side keeps the floor-high plinth. The
 * concrete (a touch inset from the walls) runs from FOOTING below the lowest corner up to the floor all round.
 */
export const WALK_OUT_M = 0.3;

export type PartName = 'wall' | 'trim' | 'roof' | 'seam' | 'glass' | 'door' | 'concrete' | 'accent';

export interface CottageKit {
  materials?: Partial<Record<PartName, THREE.Material>>;
  window?: THREE.Object3D;
  door?: THREE.Object3D;
}

export interface CottageMeshInput extends CottageInput {
  /** Ground under the highest corner minus ground under the lowest, feet (0 on flat ground). */
  dropFt?: number;
  /**
   * How far the ground under each corner of `ring` (in the ring's order) lies below grade, feet (each >= 0). With it
   * the cottage is a walk-out on a slope: see WALK_OUT_M. Without it the walls stop at the floor and a concrete
   * plinth shows down to the lowest corner.
   */
  cornerDropFt?: [number, number, number, number];
  kit?: CottageKit;
}

export interface CottageMesh {
  group: THREE.Group;
  /** Lon, lat of the model's origin (the centre of the rectangle). */
  origin: Pt;
  /** The rectangle's corners in model metres (x east, y north), in the ring's order. */
  corners: [number, number][];
  eaveM: number;
  ridgeM: number;
  floorM: number;
  plinthBottomM: number;
  /**
   * The cottage's own axes in model metres: a point (a, b, z) is base + a A + b B, z up. A (unit) runs along the long
   * side (the ridge), B (unit) across it; b = 0 is the door side. L and W are the long and short sides.
   */
  frame: { base: [number, number]; A: [number, number]; B: [number, number]; L: number; W: number };
}

/** Metres per degree at a latitude (small areas), as in cottage.ts. */
const mPerDeg = (lat: number) => [111320 * Math.cos((lat * Math.PI) / 180), 110540] as const;

/** Materials with the look of the live view. Pass the same set to every build so shaders compile once. */
export function cottageMaterials(accent: string): Record<PartName, THREE.MeshStandardMaterial> {
  const m = (color: string, roughness: number, metalness = 0, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  return {
    wall: m('#ebe5d9', 0.9),
    trim: m('#f8f6f1', 0.7),
    roof: m('#34383d', 0.52, 0.25),
    seam: m('#454a50', 0.45, 0.3),
    glass: m('#1e2a33', 0.12, 0.35),
    door: m('#3f4d5a', 0.55),
    concrete: m('#a9a59d', 0.95),
    accent: m(accent, 0.5, 0.05),
  };
}

/** Collects triangles per material, in world (model) metres, with flat normals facing the given outward side. */
class Builder {
  private parts = new Map<PartName, { pos: number[]; nrm: number[] }>();
  /** Kit parts placed in openings. */
  kitParts: THREE.Object3D[] = [];
  constructor(private toWorld: (a: number, b: number, z: number) => THREE.Vector3) {}

  private tri(name: PartName, p: THREE.Vector3[], out: THREE.Vector3) {
    const n = new THREE.Vector3().subVectors(p[1], p[0]).cross(new THREE.Vector3().subVectors(p[2], p[0]));
    if (n.lengthSq() < 1e-14) return;
    if (n.dot(out) < 0) {
      p = [p[0], p[2], p[1]];
      n.negate();
    }
    n.normalize();
    let part = this.parts.get(name);
    if (!part) this.parts.set(name, (part = { pos: [], nrm: [] }));
    for (const v of p) {
      part.pos.push(v.x, v.y, v.z);
      part.nrm.push(n.x, n.y, n.z);
    }
  }

  /** A flat polygon (convex, or triangulated by the caller) in local (a, b, z), facing `out` (local direction). */
  face(name: PartName, pts: [number, number, number][], out: [number, number, number]) {
    const w = pts.map((p) => this.toWorld(...p));
    const o = this.toWorld(...out).sub(this.toWorld(0, 0, 0));
    for (let i = 1; i + 1 < w.length; i++) this.tri(name, [w[0], w[i], w[i + 1]], o);
  }

  /** Triangles given by index into `pts`, all facing `out`. */
  tris(name: PartName, pts: [number, number, number][], idx: number[][], out: [number, number, number]) {
    const w = pts.map((p) => this.toWorld(...p));
    const o = this.toWorld(...out).sub(this.toWorld(0, 0, 0));
    for (const [i, j, k] of idx) this.tri(name, [w[i], w[j], w[k]], o);
  }

  /** A hexahedron from 8 corners (bottom 4 then top 4, same order), each face facing away from its centre. */
  hexa(name: PartName | ((face: 'bottom' | 'top' | number) => PartName), c: [number, number, number][]) {
    const pick = typeof name === 'function' ? name : () => name;
    const ctr = c.reduce((s, p) => [s[0] + p[0] / 8, s[1] + p[1] / 8, s[2] + p[2] / 8], [0, 0, 0]);
    const faceOf = (ids: number[], f: 'bottom' | 'top' | number) => {
      const pts = ids.map((i) => c[i]);
      const m = pts.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4, s[2] + p[2] / 4], [0, 0, 0]);
      this.face(pick(f), pts, [m[0] - ctr[0], m[1] - ctr[1], m[2] - ctr[2]]);
    };
    faceOf([0, 1, 2, 3], 'bottom');
    faceOf([4, 5, 6, 7], 'top');
    for (let i = 0; i < 4; i++) faceOf([i, (i + 1) % 4, 4 + ((i + 1) % 4), 4 + i], i);
  }

  /** An axis-aligned box in local (a, b, z). */
  box(name: PartName, a0: number, a1: number, b0: number, b1: number, z0: number, z1: number) {
    this.hexa(name, [
      [a0, b0, z0], [a1, b0, z0], [a1, b1, z0], [a0, b1, z0],
      [a0, b0, z1], [a1, b0, z1], [a1, b1, z1], [a0, b1, z1],
    ]);
  }

  meshes(mats: Record<PartName, THREE.Material>): THREE.Mesh[] {
    return [...this.parts].map(([name, p]) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(p.nrm, 3));
      g.computeBoundingBox();
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mats[name]);
      mesh.name = name;
      return mesh;
    });
  }
}

type WallId = 'front' | 'back' | 'left' | 'right';
interface Opening {
  wall: WallId;
  /** Along the wall (a for long walls, b for end walls), metres. */
  s0: number;
  s1: number;
  /** Height, metres above grade. */
  t0: number;
  t1: number;
  kind: 'window' | 'door';
}

/** Build the cottage. */
export function cottageMesh(input: CottageMeshInput): CottageMesh {
  const r = input.ring;
  const [o, p1, , p3] = r;
  // Model origin: the centre of the rectangle.
  const origin: Pt = [(o[0] + r[2][0]) / 2, (o[1] + r[2][1]) / 2];
  const [mx, my] = mPerDeg(origin[1]);
  const loc = (q: Pt): [number, number] => [(q[0] - origin[0]) * mx, (q[1] - origin[1]) * my];
  const O = loc(o), P1 = loc(p1), P3 = loc(p3);
  const U: [number, number] = [P1[0] - O[0], P1[1] - O[1]];
  const V: [number, number] = [P3[0] - O[0], P3[1] - O[1]];
  const lu = Math.hypot(...U), lv = Math.hypot(...V);
  // a runs along the long side (the ridge), b across it, as in cottageFeatures.
  const long = lu >= lv;
  let A = long ? U : V, B = long ? V : U;
  const L = long ? lu : lv, W = long ? lv : lu;
  let base: [number, number] = O;
  // Keep (a, b, up) right-handed: if not, run b from the opposite side.
  if (A[0] * B[1] - A[1] * B[0] < 0) {
    base = [O[0] + B[0], O[1] + B[1]];
    B = [-B[0], -B[1]];
  }
  A = [A[0] / L, A[1] / L];
  B = [B[0] / W, B[1] / W];
  const toWorld = (a: number, b: number, z: number) => new THREE.Vector3(base[0] + a * A[0] + b * B[0], base[1] + a * A[1] + b * B[1], z);

  const ridge = input.heightFt * FT;
  const eave = eaveFt(input.heightFt, input.stories) * FT;
  const floor = PLINTH_FT * FT;
  const drop = Math.max(0, input.dropFt ?? 0) * FT;
  const bottom = -drop - FOOTING;
  const mats = { ...cottageMaterials(input.roofColor), ...(input.kit?.materials ?? {}) } as Record<PartName, THREE.Material>;
  const bld = new Builder(toWorld);

  // Roof geometry: the slab's underside rises from the eave at the wall line; its top at the middle is the ridge
  // less the cap.
  const topMid = ridge - CAP_H;
  const k = (topMid - ROOF_T - eave) / (W / 2); // rise per metre across
  const under = (d: number) => eave + k * d; // d: distance in from the wall line (negative out on the overhang)
  const top = (d: number) => under(d) + ROOF_T;
  const gableTop = under(W / 2);

  // Ground under the frame's corners (z, grade = 0), from the ring's corners nearest to each.
  const ringLocal = r.slice(0, 4).map(loc);
  const groundAt = (a: number, b: number): number => {
    const cd = input.cornerDropFt;
    if (!cd) return floor - WALK_OUT_M; // no corner ground: walls stop at the floor
    const w = toWorld(a, b, 0);
    let best = 0, bd = Infinity;
    ringLocal.forEach((q, i) => {
      const d = Math.hypot(q[0] - w.x, q[1] - w.y);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return -Math.max(0, cd[best]) * FT;
  };
  /** Bottom of the siding at a frame corner: WALK_OUT_M above the ground there, never above the floor. */
  const sidingAt = (a: number, b: number) => Math.max(bottom, Math.min(floor, groundAt(a, b) + WALK_OUT_M));

  // Plinth: just inside the walls, from below the lowest corner up to the floor; shows where the siding stops.
  bld.box('concrete', 0.02, L - 0.02, 0.02, W - 0.02, bottom, floor);

  // Openings.
  const ft = (x: number) => x * FT;
  const doorTop = Math.min(floor + ft(6.8), eave - ft(0.6));
  const winTop = Math.min(floor + ft(6.6), eave - ft(0.8));
  const winBot = floor + ft(3);
  const ww = ft(3) / 2;
  const open: Opening[] = [{ wall: 'front', s0: L / 2 - ft(1.5), s1: L / 2 + ft(1.5), t0: floor + 0.01, t1: doorTop, kind: 'door' }];
  const floors = input.stories === 2 ? [0, Math.min(ft(9.5), eave - floor - ft(7))] : [0];
  for (const f of floors) {
    const spots = f === 0 ? [0.2, 0.8] : [0.2, 0.5, 0.8];
    for (const c of spots) open.push({ wall: 'front', s0: c * L - ww, s1: c * L + ww, t0: winBot + f, t1: winTop + f, kind: 'window' });
    for (const c of [0.25, 0.75]) open.push({ wall: 'back', s0: c * L - ww, s1: c * L + ww, t0: winBot + f, t1: winTop + f, kind: 'window' });
  }
  if (W >= ft(14)) for (const wall of ['left', 'right'] as const) open.push({ wall, s0: W / 2 - ft(1.25), s1: W / 2 + ft(1.25), t0: winBot, t1: winTop, kind: 'window' });
  // Drop any window that would not fit under the eave.
  const fits = (q: Opening) => q.t1 > q.t0 + 0.3 && q.t1 < (q.wall === 'left' || q.wall === 'right' ? gableTop : eave) - 0.1;
  const openings = open.filter(fits);

  // Walls: each face with its openings cut out. (s, t) on the face -> (a, b, z); `out` the face's outward direction.
  const wallMap: Record<WallId, { len: number; at: (s: number, t: number, d: number) => [number, number, number]; out: [number, number, number] }> = {
    front: { len: L, at: (s, t, d) => [s, -d, t], out: [0, -1, 0] },
    back: { len: L, at: (s, t, d) => [L - s, W + d, t], out: [0, 1, 0] },
    left: { len: W, at: (s, t, d) => [-d, W - s, t], out: [-1, 0, 0] },
    right: { len: W, at: (s, t, d) => [L + d, s, t], out: [1, 0, 0] },
  };
  for (const id of ['front', 'back', 'left', 'right'] as WallId[]) {
    const w = wallMap[id];
    // The siding's bottom edge: from one corner's siding bottom to the other's.
    const c0 = w.at(0, 0, 0), c1 = w.at(w.len, 0, 0);
    const z0 = sidingAt(c0[0], c0[1]), z1 = sidingAt(c1[0], c1[1]);
    const contour = id === 'left' || id === 'right'
      ? [new THREE.Vector2(0, z0), new THREE.Vector2(W, z1), new THREE.Vector2(W, eave), new THREE.Vector2(W / 2, gableTop), new THREE.Vector2(0, eave)]
      : [new THREE.Vector2(0, z0), new THREE.Vector2(L, z1), new THREE.Vector2(L, eave), new THREE.Vector2(0, eave)];
    const holes = openings.filter((q) => q.wall === id).map((q) => [new THREE.Vector2(q.s0, q.t0), new THREE.Vector2(q.s1, q.t0), new THREE.Vector2(q.s1, q.t1), new THREE.Vector2(q.s0, q.t1)]);
    const idx = THREE.ShapeUtils.triangulateShape(contour, holes);
    const pts = [contour, ...holes].flat().map((p) => w.at(p.x, p.y, 0));
    bld.tris('wall', pts, idx, w.out);
  }

  // Corner boards, a touch proud of the walls.
  const cb = 0.11, cp = 0.035;
  for (const [a, b, sa, sb] of [[0, 0, 1, 1], [L, 0, -1, 1], [L, W, -1, -1], [0, W, 1, -1]] as const) {
    bld.box('trim', Math.min(a - sa * cp, a + sa * cb), Math.max(a - sa * cp, a + sa * cb), Math.min(b - sb * cp, b + sb * cb), Math.max(b - sb * cp, b + sb * cb), sidingAt(a, b), eave);
  }

  // Openings: frame (jambs, head, sill or threshold), then glass or a door leaf set back in the wall.
  const fw = 0.075, fo = 0.045, fi = -0.13, inset = -0.085;
  for (const q of openings) {
    const w = wallMap[q.wall];
    const boxOn = (name: PartName, s0: number, s1: number, t0: number, t1: number, d0: number, d1: number) =>
      bld.hexa(name, [
        w.at(s0, t0, d0), w.at(s1, t0, d0), w.at(s1, t0, d1), w.at(s0, t0, d1),
        w.at(s0, t1, d0), w.at(s1, t1, d0), w.at(s1, t1, d1), w.at(s0, t1, d1),
      ]);
    const kitPart = q.kind === 'door' ? input.kit?.door : input.kit?.window;
    if (kitPart) {
      const part = kitPart.clone();
      const p0 = toWorld(...w.at((q.s0 + q.s1) / 2, q.t0, 0));
      const right = toWorld(...w.at(1, 0, 0)).sub(toWorld(...w.at(0, 0, 0))).normalize();
      const outward = toWorld(...w.out).sub(toWorld(0, 0, 0)).normalize();
      // Kit axes: x along the wall, y up, z out of the wall.
      part.matrixAutoUpdate = false;
      part.matrix.makeBasis(right.multiplyScalar(q.s1 - q.s0), new THREE.Vector3(0, 0, q.t1 - q.t0), outward).setPosition(p0);
      bld.kitParts.push(part);
      continue;
    }
    boxOn('trim', q.s0 - fw, q.s0, q.t0 - (q.kind === 'door' ? 0 : fw), q.t1 + fw, fi, fo);
    boxOn('trim', q.s1, q.s1 + fw, q.t0 - (q.kind === 'door' ? 0 : fw), q.t1 + fw, fi, fo);
    boxOn('trim', q.s0, q.s1, q.t1, q.t1 + fw, fi, fo);
    if (q.kind === 'window') {
      boxOn('trim', q.s0, q.s1, q.t0 - fw, q.t0, fi, fo);
      boxOn('trim', q.s0 - fw - 0.04, q.s1 + fw + 0.04, q.t0 - fw - 0.045, q.t0 - fw, fi, fo + 0.05);
      const g = [w.at(q.s0, q.t0, inset), w.at(q.s1, q.t0, inset), w.at(q.s1, q.t1, inset), w.at(q.s0, q.t1, inset)];
      bld.face('glass', g, w.out);
      // Muntin and meeting rail.
      const sm = (q.s0 + q.s1) / 2, tm = (q.t0 + q.t1) / 2;
      boxOn('trim', sm - 0.018, sm + 0.018, q.t0, q.t1, inset, inset + 0.03);
      boxOn('trim', q.s0, q.s1, tm - 0.025, tm + 0.025, inset, inset + 0.04);
    } else {
      const g = [w.at(q.s0, q.t0, inset), w.at(q.s1, q.t0, inset), w.at(q.s1, q.t1, inset), w.at(q.s0, q.t1, inset)];
      bld.face('door', g, w.out);
      // A narrow glass lite in the door.
      const s0 = q.s0 + (q.s1 - q.s0) * 0.3, s1 = q.s1 - (q.s1 - q.s0) * 0.3;
      bld.face('glass', [w.at(s0, q.t1 - 0.75, inset + 0.012), w.at(s1, q.t1 - 0.75, inset + 0.012), w.at(s1, q.t1 - 0.12, inset + 0.012), w.at(s0, q.t1 - 0.12, inset + 0.012)], w.out);
      // Stoop: one step down from the floor, down to the footing.
      const sw = ft(2.5);
      const mid = (q.s0 + q.s1) / 2;
      boxOn('concrete', mid - sw, mid + sw, bottom, floor - 0.03, 0.04, 0.04 + ft(3.5));
    }
  }

  // Roof: two slabs from the overhang edge to the ridge, light trim on the edges and the soffit.
  const a0 = -OVERHANG, a1 = L + OVERHANG;
  for (const side of [0, 1] as const) {
    const bAt = (d: number) => (side === 0 ? d : W - d);
    const c: [number, number, number][] = [
      [a0, bAt(-OVERHANG), under(-OVERHANG)], [a1, bAt(-OVERHANG), under(-OVERHANG)], [a1, bAt(W / 2), under(W / 2)], [a0, bAt(W / 2), under(W / 2)],
      [a0, bAt(-OVERHANG), top(-OVERHANG)], [a1, bAt(-OVERHANG), top(-OVERHANG)], [a1, bAt(W / 2), top(W / 2)], [a0, bAt(W / 2), top(W / 2)],
    ];
    bld.hexa((f) => (f === 'top' ? 'roof' : 'trim'), c);
    // Standing seams down the slope, stopping short of the ridge cap and the eave.
    const n = Math.max(2, Math.round((a1 - a0) / 0.46));
    for (let i = 1; i < n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      const d0 = -OVERHANG + 0.03, d1 = W / 2 - 0.12;
      bld.hexa('seam', [
        [a - 0.012, bAt(d0), top(d0) - 0.01], [a + 0.012, bAt(d0), top(d0) - 0.01], [a + 0.012, bAt(d1), top(d1) - 0.01], [a - 0.012, bAt(d1), top(d1) - 0.01],
        [a - 0.012, bAt(d0), top(d0) + 0.022], [a + 0.012, bAt(d0), top(d0) + 0.022], [a + 0.012, bAt(d1), top(d1) + 0.022], [a - 0.012, bAt(d1), top(d1) + 0.022],
      ]);
    }
    // Drip edge along the eave in the fit colour: a thin line that says fits or not without shouting.
    const dd = -OVERHANG;
    bld.hexa('accent', [
      [a0, bAt(dd - 0.022), top(dd) - 0.055], [a1, bAt(dd - 0.022), top(dd) - 0.055], [a1, bAt(dd + 0.004), top(dd) - 0.055], [a0, bAt(dd + 0.004), top(dd) - 0.055],
      [a0, bAt(dd - 0.022), top(dd) + 0.006], [a1, bAt(dd - 0.022), top(dd) + 0.006], [a1, bAt(dd + 0.004), top(dd) + 0.006], [a0, bAt(dd + 0.004), top(dd) + 0.006],
    ]);
  }
  // Ridge cap: a low tent over the ridge whose top is the tested height.
  const cw = 0.11;
  const capEdge = top(W / 2 - cw);
  const sec: [number, number][] = [[W / 2 - cw, capEdge - 0.01], [W / 2 - cw, capEdge + 0.02], [W / 2, ridge], [W / 2 + cw, capEdge + 0.02], [W / 2 + cw, capEdge - 0.01]];
  // (The underside sits on the roof and is left out.)
  for (let i = 0; i + 1 < sec.length; i++) {
    const [b0, z0] = sec[i], [b1, z1] = sec[i + 1];
    const mid: [number, number] = [(b0 + b1) / 2 - W / 2, (z0 + z1) / 2 - (capEdge + ridge) / 2];
    bld.face('roof', [[a0, b0, z0], [a1, b0, z0], [a1, b1, z1], [a0, b1, z1]], [0, mid[0], mid[1]]);
  }
  for (const a of [a0, a1]) bld.face('roof', sec.map(([b, z]) => [a, b, z] as [number, number, number]), [a === a0 ? -1 : 1, 0, 0]);

  const group = new THREE.Group();
  group.name = 'cottage';
  for (const m of bld.meshes(mats)) group.add(m);
  for (const p of bld.kitParts) group.add(p);
  const corners = r.slice(0, 4).map(loc);
  group.userData = { eaveM: eave, ridgeM: ridge, floorM: floor, plinthBottomM: bottom };
  return { group, origin, corners, eaveM: eave, ridgeM: ridge, floorM: floor, plinthBottomM: bottom, frame: { base, A, B, L, W } };
}

/** Free the geometry of a model built by cottageMesh (the materials are shared and kept). */
export function disposeCottage(group: THREE.Object3D) {
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
  });
}
