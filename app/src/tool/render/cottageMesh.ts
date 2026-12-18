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
import { glazedDoor, type ExteriorSide, type ExteriorSpec } from '../design/exterior';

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
  /**
   * The studio's design of this cottage (design/exterior.ts): its wall height, roof form and pitch, its doors and
   * windows where the design has them, and its outside colours on the plain materials. With it the ring is read as
   * the design's box: ring[0] -> ring[1] is the design's FRONT wall (y = d), ring[0] -> ring[3] runs to the back (either
   * winding; render/designCottage.ts orientRing turns the lot's box that way). `heightFt` and `stories` are then
   * ignored: the design says how tall it is. Without it: today's cottage (the tested height, the default openings).
   */
  exterior?: ExteriorSpec | null;
}

/** A door of the model, for the kit's stoop and lamp: frame coordinates (see CottageMesh.frame). */
export interface DoorSpot {
  /** Centre of the opening at the wall's outer face, on the floor. */
  a: number;
  b: number;
  /** Along the wall, left to right seen from outside, and out of the wall (unit, frame axes). */
  along: [number, number];
  out: [number, number];
  width: number;
  /** The design's front door (or the default door). */
  main: boolean;
}

/** An eave edge for the kit's fascia and gutter: start (frame a, b and height), direction and outward (unit), length. */
export interface EaveEdge {
  from: [number, number, number];
  dir: [number, number];
  out: [number, number];
  len: number;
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
  /** Doors on the ground floor (frame coordinates), the main one first. */
  doors: DoorSpot[];
  /** Eave edges that take a fascia and a gutter (both long sides of a gable; all four of a hip or flat roof). */
  eaves: EaveEdge[];
  /** The roof form built ('gable' without a design). */
  roofForm: 'gable' | 'hip' | 'shed' | 'flat';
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
  /** The design's catalog type (door.slider, window.picture, ...); none for the default openings. */
  type?: string;
  /** The design's front door. */
  main?: boolean;
}

/**
 * The design's sides on the model's walls. The model always runs its ridge along a (A) with the door wall at b = 0;
 * a design whose ridge runs front to back (ridgeAxis 'y') sits turned: its front is the model's left wall. Each wall's
 * s (from its left end seen from outside) is the design's t on that side, so only the side changes.
 */
export const DESIGN_TO_MODEL: Record<'x' | 'y', Record<ExteriorSide, WallId>> = {
  x: { front: 'front', back: 'back', left: 'left', right: 'right' },
  y: { front: 'left', back: 'right', right: 'front', left: 'back' },
};

/** The axis the model's ridge (its a axis) runs along for a design: hip along the long side, flat along the front. */
export function ridgeAlong(spec: Pick<ExteriorSpec, 'w' | 'd' | 'roof'>): 'x' | 'y' {
  if (spec.roof.form === 'hip') return spec.w >= spec.d ? 'x' : 'y';
  if (spec.roof.form === 'flat') return 'x';
  return spec.roof.ridgeAxis;
}

/** Build the cottage. */
export function cottageMesh(input: CottageMeshInput): CottageMesh {
  const spec = input.exterior ?? null;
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
  let A: [number, number], B: [number, number], L: number, W: number, base: [number, number];
  if (!spec) {
    // a runs along the long side (the ridge), b across it, as in cottageFeatures.
    const long = lu >= lv;
    A = long ? U : V;
    B = long ? V : U;
    L = long ? lu : lv;
    W = long ? lv : lu;
    base = O;
    // Keep (a, b, up) right-handed: if not, run b from the opposite side.
    if (A[0] * B[1] - A[1] * B[0] < 0) {
      base = [O[0] + B[0], O[1] + B[1]];
      B = [-B[0], -B[1]];
    }
  } else {
    // The design's front wall left to right (F) and front to back (D). Clockwise ring: the front runs from p1 to o.
    let F = U, D = V, f0 = O;
    if (U[0] * V[1] - U[1] * V[0] < 0) {
      f0 = P1;
      F = [-U[0], -U[1]];
      D = V;
    }
    if (ridgeAlong(spec) === 'x') {
      // Ridge along the front: the model's door wall is the design's front.
      A = F; B = D; L = lu; W = lv; base = f0;
    } else {
      // Ridge front to back: a from the front to the back, b from the design's right side to its left.
      A = D; B = [-F[0], -F[1]]; L = lv; W = lu; base = [f0[0] + F[0], f0[1] + F[1]];
    }
  }
  A = [A[0] / L, A[1] / L];
  B = [B[0] / W, B[1] / W];
  const toWorld = (a: number, b: number, z: number) => new THREE.Vector3(base[0] + a * A[0] + b * B[0], base[1] + a * A[1] + b * B[1], z);

  const form = spec?.roof.form ?? 'gable';
  const floor = PLINTH_FT * FT;
  const OH = spec ? Math.max(0, Math.min(1.2, spec.roof.overhang)) : OVERHANG;
  // Rise per metre across the ridge (k) and the eave. Without a design: the tested ridge and eaveFt.
  let eave: number, k: number, ridge: number;
  if (spec) {
    eave = floor + spec.eave;
    k = form === 'flat' ? 0 : Math.tan((Math.min(60, Math.max(0, spec.roof.pitchDeg)) * Math.PI) / 180);
    ridge = form === 'gable' ? eave + (k * W) / 2 + ROOF_T + CAP_H
      : form === 'hip' ? eave + (k * Math.min(L, W)) / 2 + ROOF_T
      : form === 'shed' ? eave + k * (W + OH) + ROOF_T
      : eave + ROOF_T;
  } else {
    ridge = input.heightFt * FT;
    eave = eaveFt(input.heightFt, input.stories) * FT;
    k = (ridge - CAP_H - ROOF_T - eave) / (W / 2);
  }
  const drop = Math.max(0, input.dropFt ?? 0) * FT;
  const bottom = -drop - FOOTING;
  const own = cottageMaterials(input.roofColor);
  if (spec) {
    own.wall.color.set(spec.colors.siding);
    own.roof.color.set(spec.colors.roof);
    own.seam.color.set(spec.colors.roof).offsetHSL(0, 0, 0.06);
    own.trim.color.set(spec.colors.trim);
  }
  const mats = { ...own, ...(input.kit?.materials ?? {}) } as Record<PartName, THREE.Material>;
  const bld = new Builder(toWorld);

  // Roof geometry: the slab's underside rises from the eave at the wall line; its top at the middle is the ridge
  // less the cap.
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

  // Walls: (s, t) on the face -> (a, b, z); `out` the face's outward direction. s runs from the wall's left end as
  // seen from outside.
  const wallMap: Record<WallId, { len: number; at: (s: number, t: number, d: number) => [number, number, number]; out: [number, number, number] }> = {
    front: { len: L, at: (s, t, d) => [s, -d, t], out: [0, -1, 0] },
    back: { len: L, at: (s, t, d) => [L - s, W + d, t], out: [0, 1, 0] },
    left: { len: W, at: (s, t, d) => [-d, W - s, t], out: [-1, 0, 0] },
    right: { len: W, at: (s, t, d) => [L + d, s, t], out: [1, 0, 0] },
  };
  /** The b of a point s along a wall (the roof's rise is across b). */
  const bOf = (id: WallId, s: number) => (id === 'front' ? 0 : id === 'back' ? W : id === 'left' ? W - s : s);
  /** Top of a wall at s: the eave on the eave walls, the roof's underside on gable ends and a shed's sides. */
  const topAt = (id: WallId, s: number): number => {
    if (form === 'hip' || form === 'flat') return eave;
    const b = bOf(id, s);
    if (form === 'shed') return under(b);
    return id === 'left' || id === 'right' ? under(Math.min(b, W - b)) : eave;
  };

  // Openings.
  const ft = (x: number) => x * FT;
  let openings: Opening[];
  if (spec && spec.openings.length) {
    const map = DESIGN_TO_MODEL[ridgeAlong(spec)];
    const mainIdx = Math.max(0, spec.openings.findIndex((q) => q.wall === 'front' && q.kind !== 'window' && q.sill < 0.3));
    openings = [];
    spec.openings.forEach((q, i) => {
      const wall = map[q.wall];
      const len = wallMap[wall].len;
      const dLen = q.wall === 'front' || q.wall === 'back' ? spec.w : spec.d;
      // The lot's box may be a little off the design's size: keep each opening where it sits in proportion.
      const c = dLen > 0 ? (q.t * len) / dLen : q.t;
      const margin = 0.12;
      const width = Math.min(q.width, len - 2 * margin);
      if (width < 0.2) return;
      const s0 = Math.min(len - margin - width, Math.max(margin, c - width / 2));
      const isDoor = q.kind !== 'window';
      const t0 = floor + q.sill + (isDoor && q.sill < 0.05 ? 0.01 : 0);
      const t1 = floor + q.sill + q.height;
      openings.push({ wall, s0, s1: s0 + width, t0, t1, kind: isDoor ? 'door' : 'window', type: q.type, main: isDoor && i === mainIdx });
    });
    // A window or door must stay under the wall's top along its width.
    openings = openings.filter((q) => q.t1 > q.t0 + 0.2 && q.t1 < Math.min(topAt(q.wall, q.s0), topAt(q.wall, q.s1)) - 0.06);
  } else {
    const doorTop = Math.min(floor + ft(6.8), eave - ft(0.6));
    const winTop = Math.min(floor + ft(6.6), eave - ft(0.8));
    const winBot = floor + ft(3);
    const ww = ft(3) / 2;
    const open: Opening[] = [{ wall: 'front', s0: L / 2 - ft(1.5), s1: L / 2 + ft(1.5), t0: floor + 0.01, t1: doorTop, kind: 'door', main: true }];
    const stories = spec ? (spec.stories === 2 ? 2 : 1) : input.stories;
    const floors = stories === 2 ? [0, Math.min(ft(9.5), eave - floor - ft(7))] : [0];
    for (const f of floors) {
      const spots = f === 0 ? [0.2, 0.8] : [0.2, 0.5, 0.8];
      for (const c of spots) open.push({ wall: 'front', s0: c * L - ww, s1: c * L + ww, t0: winBot + f, t1: winTop + f, kind: 'window' });
      for (const c of [0.25, 0.75]) open.push({ wall: 'back', s0: c * L - ww, s1: c * L + ww, t0: winBot + f, t1: winTop + f, kind: 'window' });
    }
    if (W >= ft(14)) for (const wall of ['left', 'right'] as const) open.push({ wall, s0: W / 2 - ft(1.25), s1: W / 2 + ft(1.25), t0: winBot, t1: winTop, kind: 'window' });
    // Drop any window that would not fit under the eave.
    const fits = spec
      ? (q: Opening) => q.t1 > q.t0 + 0.3 && q.t1 < Math.min(topAt(q.wall, q.s0), topAt(q.wall, q.s1)) - 0.1
      : (q: Opening) => q.t1 > q.t0 + 0.3 && q.t1 < (q.wall === 'left' || q.wall === 'right' ? gableTop : eave) - 0.1;
    openings = open.filter(fits);
  }

  for (const id of ['front', 'back', 'left', 'right'] as WallId[]) {
    const w = wallMap[id];
    // The siding's bottom edge: from one corner's siding bottom to the other's.
    const c0 = w.at(0, 0, 0), c1 = w.at(w.len, 0, 0);
    const z0 = sidingAt(c0[0], c0[1]), z1 = sidingAt(c1[0], c1[1]);
    let contour: THREE.Vector2[];
    if (form === 'gable') {
      contour = id === 'left' || id === 'right'
        ? [new THREE.Vector2(0, z0), new THREE.Vector2(W, z1), new THREE.Vector2(W, eave), new THREE.Vector2(W / 2, gableTop), new THREE.Vector2(0, eave)]
        : [new THREE.Vector2(0, z0), new THREE.Vector2(L, z1), new THREE.Vector2(L, eave), new THREE.Vector2(0, eave)];
    } else {
      contour = [new THREE.Vector2(0, z0), new THREE.Vector2(w.len, z1), new THREE.Vector2(w.len, topAt(id, w.len)), new THREE.Vector2(0, topAt(id, 0))];
    }
    const holes = openings.filter((q) => q.wall === id).map((q) => [new THREE.Vector2(q.s0, q.t0), new THREE.Vector2(q.s1, q.t0), new THREE.Vector2(q.s1, q.t1), new THREE.Vector2(q.s0, q.t1)]);
    const idx = THREE.ShapeUtils.triangulateShape(contour, holes);
    const pts = [contour, ...holes].flat().map((p) => w.at(p.x, p.y, 0));
    bld.tris('wall', pts, idx, w.out);
  }

  // Corner boards, a touch proud of the walls.
  const cb = 0.11, cp = 0.035;
  for (const [a, b, sa, sb] of [[0, 0, 1, 1], [L, 0, -1, 1], [L, W, -1, -1], [0, W, 1, -1]] as const) {
    const cornerTop = form === 'shed' ? under(b) : eave;
    bld.box('trim', Math.min(a - sa * cp, a + sa * cb), Math.max(a - sa * cp, a + sa * cb), Math.min(b - sb * cp, b + sb * cb), Math.max(b - sb * cp, b + sb * cb), sidingAt(a, b), cornerTop);
  }

  // Openings: frame (jambs, head, sill or threshold), then glass or a door leaf set back in the wall.
  const fw = 0.075, fo = 0.045, fi = -0.13, inset = -0.085;
  const doors: DoorSpot[] = [];
  for (const q of openings) {
    const w = wallMap[q.wall];
    const boxOn = (name: PartName, s0: number, s1: number, t0: number, t1: number, d0: number, d1: number) =>
      bld.hexa(name, [
        w.at(s0, t0, d0), w.at(s1, t0, d0), w.at(s1, t0, d1), w.at(s0, t0, d1),
        w.at(s0, t1, d0), w.at(s1, t1, d0), w.at(s1, t1, d1), w.at(s0, t1, d1),
      ]);
    const mid = (q.s0 + q.s1) / 2;
    const onGround = q.kind === 'door' && q.t0 < floor + 0.3;
    if (onGround) {
      const c = w.at(mid, 0, 0), c1 = w.at(mid + 1, 0, 0);
      doors.push({ a: c[0], b: c[1], along: [c1[0] - c[0], c1[1] - c[1]], out: [w.out[0], w.out[1]], width: q.s1 - q.s0, main: !!q.main });
    }
    const glazed = q.kind === 'door' && !!q.type && (glazedDoor(q.type) || !q.type.startsWith('door.'));
    const picture = q.type === 'window.picture' || q.type === 'window.grid';
    const kitPart = q.kind === 'door' ? (glazed ? undefined : input.kit?.door) : picture ? undefined : input.kit?.window;
    if (kitPart) {
      const part = kitPart.clone();
      const p0 = toWorld(...w.at(mid, q.t0, 0));
      const right = toWorld(...w.at(1, 0, 0)).sub(toWorld(...w.at(0, 0, 0))).normalize();
      const outward = toWorld(...w.out).sub(toWorld(0, 0, 0)).normalize();
      // Kit axes: x along the wall, y up, z out of the wall.
      part.matrixAutoUpdate = false;
      part.matrix.makeBasis(right.multiplyScalar(q.s1 - q.s0), new THREE.Vector3(0, 0, q.t1 - q.t0), outward).setPosition(p0);
      bld.kitParts.push(part);
      // A design's other ground-floor doors get a concrete step (the kit's stoop goes at the main door).
      if (spec && onGround && !q.main) boxOn('concrete', mid - (q.s1 - q.s0) / 2 - 0.25, mid + (q.s1 - q.s0) / 2 + 0.25, bottom, floor - 0.03, 0.04, 0.04 + ft(3));
      continue;
    }
    boxOn('trim', q.s0 - fw, q.s0, q.t0 - (q.kind === 'door' ? 0 : fw), q.t1 + fw, fi, fo);
    boxOn('trim', q.s1, q.s1 + fw, q.t0 - (q.kind === 'door' ? 0 : fw), q.t1 + fw, fi, fo);
    boxOn('trim', q.s0, q.s1, q.t1, q.t1 + fw, fi, fo);
    const pane = (s0: number, s1: number, t0: number, t1: number, d = inset) => bld.face('glass', [w.at(s0, t0, d), w.at(s1, t0, d), w.at(s1, t1, d), w.at(s0, t1, d)], w.out);
    const bar = (s: number, t0: number, t1: number, hw = 0.018) => boxOn('trim', s - hw, s + hw, t0, t1, inset, inset + 0.03);
    const rail = (t: number, s0: number, s1: number, hh = 0.025) => boxOn('trim', s0, s1, t - hh, t + hh, inset, inset + 0.04);
    if (q.kind === 'window') {
      boxOn('trim', q.s0, q.s1, q.t0 - fw, q.t0, fi, fo);
      boxOn('trim', q.s0 - fw - 0.04, q.s1 + fw + 0.04, q.t0 - fw - 0.045, q.t0 - fw, fi, fo + 0.05);
      pane(q.s0, q.s1, q.t0, q.t1);
      const sm = (q.s0 + q.s1) / 2, tm = (q.t0 + q.t1) / 2, ww = q.s1 - q.s0, wh = q.t1 - q.t0;
      const type = q.type ?? '';
      if (type === 'window.picture') {
        // One sheet of glass.
      } else if (type === 'window.grid') {
        // Divided lites about 0.3 m square.
        const nx = Math.max(2, Math.round(ww / 0.32)), ny = Math.max(2, Math.round(wh / 0.32));
        for (let i = 1; i < nx; i++) bar(q.s0 + (ww * i) / nx, q.t0, q.t1, 0.014);
        for (let j = 1; j < ny; j++) rail(q.t0 + (wh * j) / ny, q.s0, q.s1, 0.014);
      } else if (type === 'window.casement' || type === 'window.slider') {
        // Side by side sashes: a mullion every 0.9 m or so.
        const n = Math.max(1, Math.round(ww / 0.9));
        for (let i = 1; i < n; i++) bar(q.s0 + (ww * i) / n, q.t0, q.t1, 0.03);
        if (n === 1 && type === 'window.slider') bar(sm, q.t0, q.t1, 0.03);
      } else if (type === 'window.awning') {
        rail(q.t0 + wh * 0.62, q.s0, q.s1);
      } else {
        // Double hung (and today's default): muntin and meeting rail.
        bar(sm, q.t0, q.t1);
        rail(tm, q.s0, q.s1);
      }
    } else if (glazed) {
      // A glass door (slider, french pair, bifold): framed panes, a stile between leaves, a low rail.
      pane(q.s0, q.s1, q.t0, q.t1);
      const ww = q.s1 - q.s0;
      const n = q.type?.startsWith('door.bifold') ? Math.max(2, Math.round(ww / 0.8)) : ww > 1.1 ? 2 : 1;
      for (let i = 1; i < n; i++) bar(q.s0 + (ww * i) / n, q.t0, q.t1, 0.04);
      rail(q.t0 + 0.06, q.s0, q.s1, 0.06);
      boxOn('trim', q.s0, q.s1, q.t0 - 0.02, q.t0 + 0.005, fi, fo);
    } else {
      const g = [w.at(q.s0, q.t0, inset), w.at(q.s1, q.t0, inset), w.at(q.s1, q.t1, inset), w.at(q.s0, q.t1, inset)];
      bld.face('door', g, w.out);
      // A narrow glass lite in the door.
      const s0 = q.s0 + (q.s1 - q.s0) * 0.3, s1 = q.s1 - (q.s1 - q.s0) * 0.3;
      bld.face('glass', [w.at(s0, q.t1 - 0.75, inset + 0.012), w.at(s1, q.t1 - 0.75, inset + 0.012), w.at(s1, q.t1 - 0.12, inset + 0.012), w.at(s0, q.t1 - 0.12, inset + 0.012)], w.out);
    }
    if (q.kind === 'door' && onGround) {
      // Stoop: one step down from the floor, down to the footing.
      const sw = Math.max(ft(2.5), (q.s1 - q.s0) / 2 + 0.25);
      boxOn('concrete', mid - sw, mid + sw, bottom, floor - 0.03, 0.04, 0.04 + ft(3.5));
    }
  }
  doors.sort((x, y) => Number(y.main) - Number(x.main));

  const a0 = -OH, a1 = L + OH;
  const eaves: EaveEdge[] = [];
  const accentAlong = (e: EaveEdge) => {
    // Drip edge in the fit colour along an eave: a thin line that says fits or not without shouting.
    const [fa, fb, z] = e.from;
    const p = (s: number, o2: number): [number, number] => [fa + e.dir[0] * s + e.out[0] * o2, fb + e.dir[1] * s + e.out[1] * o2];
    const ring = [p(0, -0.004), p(e.len, -0.004), p(e.len, 0.022), p(0, 0.022)];
    bld.hexa('accent', [...ring.map(([a, b]) => [a, b, z - 0.055] as [number, number, number]), ...ring.map(([a, b]) => [a, b, z + 0.006] as [number, number, number])]);
  };
  if (form === 'gable') {
    // Roof: two slabs from the overhang edge to the ridge, light trim on the edges and the soffit.
    const seams = !spec || spec.colors.roofTex === 'seam';
    for (const side of [0, 1] as const) {
      const bAt = (d: number) => (side === 0 ? d : W - d);
      const c: [number, number, number][] = [
        [a0, bAt(-OH), under(-OH)], [a1, bAt(-OH), under(-OH)], [a1, bAt(W / 2), under(W / 2)], [a0, bAt(W / 2), under(W / 2)],
        [a0, bAt(-OH), top(-OH)], [a1, bAt(-OH), top(-OH)], [a1, bAt(W / 2), top(W / 2)], [a0, bAt(W / 2), top(W / 2)],
      ];
      bld.hexa((f) => (f === 'top' ? 'roof' : 'trim'), c);
      // Standing seams down the slope, stopping short of the ridge cap and the eave.
      const n = Math.max(2, Math.round((a1 - a0) / 0.46));
      for (let i = 1; seams && i < n; i++) {
        const a = a0 + ((a1 - a0) * i) / n;
        const d0 = -OH + 0.03, d1 = W / 2 - 0.12;
        bld.hexa('seam', [
          [a - 0.012, bAt(d0), top(d0) - 0.01], [a + 0.012, bAt(d0), top(d0) - 0.01], [a + 0.012, bAt(d1), top(d1) - 0.01], [a - 0.012, bAt(d1), top(d1) - 0.01],
          [a - 0.012, bAt(d0), top(d0) + 0.022], [a + 0.012, bAt(d0), top(d0) + 0.022], [a + 0.012, bAt(d1), top(d1) + 0.022], [a - 0.012, bAt(d1), top(d1) + 0.022],
        ]);
      }
      // Drip edge along the eave in the fit colour: a thin line that says fits or not without shouting.
      const dd = -OH;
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
    const zE = top(-OH);
    eaves.push({ from: [a0, -OH, zE], dir: [1, 0], out: [0, -1], len: a1 - a0 }, { from: [a1, W + OH, zE], dir: [-1, 0], out: [0, 1], len: a1 - a0 });
  } else if (form === 'shed') {
    // One slab rising from the door side (b = 0) to the back.
    const b0 = -OH, b1 = W + OH;
    bld.hexa((f) => (f === 'top' ? 'roof' : 'trim'), [
      [a0, b0, under(b0)], [a1, b0, under(b0)], [a1, b1, under(b1)], [a0, b1, under(b1)],
      [a0, b0, top(b0)], [a1, b0, top(b0)], [a1, b1, top(b1)], [a0, b1, top(b1)],
    ]);
    if (spec?.colors.roofTex === 'seam') {
      const n = Math.max(2, Math.round((a1 - a0) / 0.46));
      for (let i = 1; i < n; i++) {
        const a = a0 + ((a1 - a0) * i) / n;
        const d0 = b0 + 0.03, d1 = b1 - 0.03;
        bld.hexa('seam', [
          [a - 0.012, d0, top(d0) - 0.01], [a + 0.012, d0, top(d0) - 0.01], [a + 0.012, d1, top(d1) - 0.01], [a - 0.012, d1, top(d1) - 0.01],
          [a - 0.012, d0, top(d0) + 0.022], [a + 0.012, d0, top(d0) + 0.022], [a + 0.012, d1, top(d1) + 0.022], [a - 0.012, d1, top(d1) + 0.022],
        ]);
      }
    }
    eaves.push({ from: [a0, b0, top(b0)], dir: [1, 0], out: [0, -1], len: a1 - a0 }, { from: [a1, b1, top(b1)], dir: [-1, 0], out: [0, 1], len: a1 - a0 });
  } else if (form === 'hip') {
    // Four slopes of equal pitch; the ridge runs along a, inset half the short side from each end.
    const h = Math.min(L, W) / 2;
    const zo = top(-OH), zr = top(h);
    const c0: [number, number] = [a0, -OH], c1: [number, number] = [a1, -OH], c2: [number, number] = [a1, W + OH], c3: [number, number] = [a0, W + OH];
    const r0: [number, number] = L >= W ? [h, W / 2] : [L / 2, h];
    const r1: [number, number] = L >= W ? [L - h, W / 2] : [L / 2, W - h];
    const faces: { pts: [number, number, number][]; out: [number, number, number] }[] = L >= W
      ? [
        { pts: [[...c0, zo], [...c1, zo], [...r1, zr], [...r0, zr]], out: [0, -1, 1] },
        { pts: [[...c1, zo], [...c2, zo], [...r1, zr]], out: [1, 0, 1] },
        { pts: [[...c2, zo], [...c3, zo], [...r0, zr], [...r1, zr]], out: [0, 1, 1] },
        { pts: [[...c3, zo], [...c0, zo], [...r0, zr]], out: [-1, 0, 1] },
      ]
      : [
        { pts: [[...c0, zo], [...c1, zo], [...r0, zr]], out: [0, -1, 1] },
        { pts: [[...c1, zo], [...c2, zo], [...r1, zr], [...r0, zr]], out: [1, 0, 1] },
        { pts: [[...c2, zo], [...c3, zo], [...r1, zr]], out: [0, 1, 1] },
        { pts: [[...c3, zo], [...c0, zo], [...r0, zr], [...r1, zr]], out: [-1, 0, 1] },
      ];
    for (const f of faces) {
      bld.face('roof', f.pts, f.out);
      bld.face('trim', f.pts.map(([a, b, z]) => [a, b, z - ROOF_T] as [number, number, number]), [0, 0, -1]);
    }
    const ring = [c0, c1, c2, c3];
    for (let i = 0; i < 4; i++) {
      const p = ring[i], q = ring[(i + 1) % 4];
      const out: [number, number, number] = [[0, 1, 0, -1][i], [-1, 0, 1, 0][i], 0];
      bld.face('trim', [[...p, zo - ROOF_T], [...q, zo - ROOF_T], [...q, zo], [...p, zo]], out);
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      eaves.push({ from: [...p, zo], dir: [(q[0] - p[0]) / len, (q[1] - p[1]) / len], out: [out[0], out[1]], len });
    }
  } else {
    // Flat: a slab at the eave with a light fascia all round.
    const zt = eave + ROOF_T;
    bld.hexa((f) => (f === 'top' ? 'roof' : 'trim'), [
      [a0, -OH, eave], [a1, -OH, eave], [a1, W + OH, eave], [a0, W + OH, eave],
      [a0, -OH, zt], [a1, -OH, zt], [a1, W + OH, zt], [a0, W + OH, zt],
    ]);
    const ring: [number, number][] = [[a0, -OH], [a1, -OH], [a1, W + OH], [a0, W + OH]];
    for (let i = 0; i < 4; i++) {
      const p = ring[i], q = ring[(i + 1) % 4];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      eaves.push({ from: [...p, zt], dir: [(q[0] - p[0]) / len, (q[1] - p[1]) / len], out: [[0, 1, 0, -1][i], [-1, 0, 1, 0][i]], len });
    }
  }
  if (form !== 'gable') for (const e of eaves) accentAlong(e);

  const group = new THREE.Group();
  group.name = 'cottage';
  for (const m of bld.meshes(mats)) group.add(m);
  for (const p of bld.kitParts) group.add(p);
  const corners = r.slice(0, 4).map(loc);
  group.userData = { eaveM: eave, ridgeM: ridge, floorM: floor, plinthBottomM: bottom, roofForm: form, designed: !!spec };
  return { group, origin, corners, eaveM: eave, ridgeM: ridge, floorM: floor, plinthBottomM: bottom, frame: { base, A, B, L, W }, doors, eaves, roofForm: form };
}

/** Free the geometry of a model built by cottageMesh (the materials are shared and kept). */
export function disposeCottage(group: THREE.Object3D) {
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
  });
}
