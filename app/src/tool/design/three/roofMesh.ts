// The roof from footprint.roof: gable, hip, shed or flat, with an overhang, as a slab of real thickness (top, soffit,
// fascia, rake edges), plus the wall infill under it (gable triangles, the high wall of a shed, a knee wall band for a
// 1.5 storey loft) in a second geometry that takes the outside wall finish.
//
// Frame: the roof is worked out along/across its ridge (a = along, b = across) and mapped to plan (x, y) at the end,
// so gable and shed work the same for ridgeAxis x and y. The underside of every slope passes through the top OUTER
// edge of the eave walls (y = 0 and y = d for a ridge along x), at Y = eave; outside the walls it keeps falling
// to the overhang. A hip roof runs its ridge along the long side (equal pitch on all four slopes).
// Output: three X = plan x, Z = plan y, Y up (absolute: eave is a world height). Pure: no WebGL.
import type * as THREE from 'three';
import type { RoofForm } from '../model';
import { TriSink, type V3 } from './tris';

export interface RoofInput {
  /** Footprint outer width (plan x) and depth (plan y). */
  w: number;
  d: number;
  form: RoofForm;
  pitchDeg: number;
  ridgeAxis: 'x' | 'y';
  overhang: number;
  /** World Y of the top of the eave walls. */
  eave: number;
  /** Exterior wall thickness (the infill is this thick). */
  wallT: number;
  /** Roof slab thickness, measured square to the slope. Default 0.18 m. */
  thick?: number;
  /** 1.5 storeys: a knee wall band round the footprint from this Y up to the eave. */
  kneeFrom?: number;
}

export type RoofGroup = 'roof' | 'under';
/** Draw groups of the roof geometry: 0 = roof surface (roof finish), 1 = soffit, fascia and rake edges (trim). */
export const ROOF_GROUPS: readonly RoofGroup[] = ['roof', 'under'];

export interface RoofMesh {
  roof: THREE.BufferGeometry | null;
  /** Wall infill under the roof (outside wall finish). */
  infill: THREE.BufferGeometry | null;
  /** Highest point of the roof, world Y. */
  top: number;
  /** Ridge line in plan (gable, hip with a ridge); null for shed/flat or a pyramid. */
  ridge: [{ x: number; y: number }, { x: number; y: number }] | null;
}

const UP: V3 = [0, 1, 0];
const DOWN: V3 = [0, -1, 0];

export function roofMesh(inp: RoofInput): RoofMesh {
  const { w, d, form, overhang: o, eave, wallT } = inp;
  const thick = inp.thick ?? 0.18;
  const pitch = (Math.min(60, Math.max(0, form === 'flat' ? 0 : inp.pitchDeg)) * Math.PI) / 180;
  const tp = Math.tan(pitch);
  const T = thick / Math.cos(pitch); // vertical thickness of the slab
  // Along the ridge = a. Hip: the long side. Others: ridgeAxis.
  const alongX = form === 'hip' ? w >= d : inp.ridgeAxis === 'x';
  const La = alongX ? w : d;
  const Lb = alongX ? d : w;
  const P = (a: number, b: number, z: number): V3 => (alongX ? [a, z, b] : [b, z, a]);
  const D = (a: number, b: number, z = 0): V3 => (alongX ? [a, z, b] : [b, z, a]);
  const roof = new TriSink<RoofGroup>(ROOF_GROUPS);
  const infill = new TriSink<'wall'>(['wall']);
  const a0 = -o, a1 = La + o, b0 = -o, b1 = Lb + o;
  const uvS = 1 / Math.max(0.2, Math.cos(pitch));
  let top = eave + T;
  let ridge: RoofMesh['ridge'] = null;
  const toPlan = (a: number, b: number) => (alongX ? { x: a, y: b } : { x: b, y: a });

  /** A sloped plane between b = bs and b = be (zu = underside height at b), full length in a, with its rake edges. */
  const slope = (bs: number, be: number, zu: (b: number) => number, downhill: 1 | -1) => {
    const q = (z: (b: number) => number) => [P(a0, bs, z(bs)), P(a1, bs, z(bs)), P(a1, be, z(be)), P(a0, be, z(be))];
    const uv: [number, number][] = [[a0, bs * uvS], [a1, bs * uvS], [a1, be * uvS], [a0, be * uvS]];
    roof.poly('roof', q((b) => zu(b) + T), [UP[0] + D(0, downhill)[0], 1, UP[2] + D(0, downhill)[2]], uv);
    roof.poly('under', q(zu), DOWN, uv);
    for (const [a, s] of [[a0, -1], [a1, 1]] as const) {
      roof.poly('under', [P(a, bs, zu(bs)), P(a, be, zu(be)), P(a, be, zu(be) + T), P(a, bs, zu(bs) + T)], D(s, 0),
        [[bs, zu(bs)], [be, zu(be)], [be, zu(be) + T], [bs, zu(bs) + T]]);
    }
  };
  /** Fascia along an eave edge at b = be (vertical band from zu to zu + T). */
  const fascia = (b: number, z: number, out: 1 | -1) => {
    roof.poly('under', [P(a0, b, z), P(a1, b, z), P(a1, b, z + T), P(a0, b, z + T)], D(0, out), [[a0, z], [a1, z], [a1, z + T], [a0, z + T]]);
  };
  /** Infill wall piece at a = aOut (outer face) / aIn (inner face): polygon in (b, z). */
  const gableEnd = (prof: [number, number][]) => {
    for (const [aOut, aIn, s] of [[0, wallT, -1], [La, La - wallT, 1]] as const) {
      infill.poly('wall', prof.map(([b, z]) => P(aOut, b, z)), D(s, 0), prof.map(([b, z]) => [b, z]));
      infill.poly('wall', prof.map(([b, z]) => P(aIn, b, z)), D(-s, 0), prof.map(([b, z]) => [b, z]));
    }
  };

  if (form === 'gable') {
    const mid = Lb / 2;
    const zu = (b: number) => eave + (mid - Math.abs(b - mid)) * tp;
    slope(b0, mid, zu, -1);
    slope(mid, b1, zu, 1);
    fascia(b0, zu(b0), -1);
    fascia(b1, zu(b1), 1);
    gableEnd([[0, eave], [mid, eave + mid * tp], [Lb, eave]]);
    top = eave + mid * tp + T;
    ridge = [toPlan(a0, mid), toPlan(a1, mid)];
  } else if (form === 'shed') {
    // High side at b = 0 (the back for a ridge along x), falling to the front.
    const zu = (b: number) => eave + (Lb - b) * tp;
    slope(b0, b1, zu, 1);
    fascia(b0, zu(b0), -1);
    fascia(b1, zu(b1), 1);
    gableEnd([[0, eave], [0, eave + Lb * tp], [Lb, eave]]);
    // The high wall rises to the roof: outer face at b = 0, inner face at b = wallT.
    for (const [b, s] of [[0, -1], [wallT, 1]] as const) {
      const zt = zu(b);
      infill.poly('wall', [P(0, b, eave), P(La, b, eave), P(La, b, zt), P(0, b, zt)], D(0, s), [[0, eave], [La, eave], [La, zt], [0, zt]]);
    }
    top = zu(b0) + T;
  } else if (form === 'hip') {
    const half = Lb / 2;
    const zE = eave - o * tp;
    const zR = eave + half * tp;
    const ra = Math.min(half, La / 2), rb = Math.max(La - half, La / 2); // ridge ends along a
    const planes: { pts: [number, number, number][]; out: V3 }[] = [
      { pts: [[a0, b0, zE], [a1, b0, zE], [rb, half, zR], [ra, half, zR]], out: D(0, -1) },
      { pts: [[a1, b1, zE], [a0, b1, zE], [ra, half, zR], [rb, half, zR]], out: D(0, 1) },
      { pts: [[a0, b1, zE], [a0, b0, zE], [ra, half, zR]], out: D(-1, 0) },
      { pts: [[a1, b0, zE], [a1, b1, zE], [rb, half, zR]], out: D(1, 0) },
    ];
    for (const pl of planes) {
      const uv = pl.pts.map(([a, b]) => [a, b * uvS] as [number, number]);
      roof.poly('roof', pl.pts.map(([a, b, z]) => P(a, b, z + T)), [pl.out[0], 1, pl.out[2]], uv);
      roof.poly('under', pl.pts.map(([a, b, z]) => P(a, b, z)), DOWN, uv);
    }
    fascia(b0, zE, -1);
    fascia(b1, zE, 1);
    for (const [a, s] of [[a0, -1], [a1, 1]] as const) {
      roof.poly('under', [P(a, b0, zE), P(a, b1, zE), P(a, b1, zE + T), P(a, b0, zE + T)], D(s, 0), [[b0, zE], [b1, zE], [b1, zE + T], [b0, zE + T]]);
    }
    top = zR + T;
    ridge = rb - ra > 1e-6 ? [toPlan(ra, half), toPlan(rb, half)] : null;
  } else {
    // Flat: a level slab with a little overhang.
    const z0 = eave, z1 = eave + thick;
    const rect = (z: number) => [P(a0, b0, z), P(a1, b0, z), P(a1, b1, z), P(a0, b1, z)];
    const uv: [number, number][] = [[a0, b0], [a1, b0], [a1, b1], [a0, b1]];
    roof.poly('roof', rect(z1), UP, uv);
    roof.poly('under', rect(z0), DOWN, uv);
    fascia(b0, z0, -1);
    fascia(b1, z0, 1);
    for (const [a, s] of [[a0, -1], [a1, 1]] as const) {
      roof.poly('under', [P(a, b0, z0), P(a, b1, z0), P(a, b1, z1), P(a, b0, z1)], D(s, 0), [[b0, z0], [b1, z0], [b1, z1], [b0, z1]]);
    }
    top = z1;
  }

  // 1.5 storeys: a band of wall all round from the top of the ground floor walls up to the eave.
  if (inp.kneeFrom !== undefined && inp.kneeFrom < eave - 1e-3) {
    const z0 = inp.kneeFrom, z1 = eave;
    const ring: [number, number, number, number, V3][] = [
      [0, 0, w, 0, [0, 0, -1]],
      [w, 0, w, d, [1, 0, 0]],
      [w, d, 0, d, [0, 0, 1]],
      [0, d, 0, 0, [-1, 0, 0]],
    ];
    for (const [x0, y0, x1, y1, out] of ring) {
      const L = Math.hypot(x1 - x0, y1 - y0);
      infill.poly('wall', [[x0, z0, y0], [x1, z0, y1], [x1, z1, y1], [x0, z1, y0]], out, [[0, z0], [L, z0], [L, z1], [0, z1]]);
      // Inner face, inset by the wall thickness.
      const ix0 = x0 === 0 ? wallT : w - wallT, iy0 = y0 === 0 ? wallT : d - wallT;
      const ix1 = x1 === 0 ? wallT : w - wallT, iy1 = y1 === 0 ? wallT : d - wallT;
      infill.poly('wall', [[ix0, z0, iy0], [ix1, z0, iy1], [ix1, z1, iy1], [ix0, z1, iy0]], [-out[0], 0, -out[2]], [[0, z0], [L, z0], [L, z1], [0, z1]]);
    }
  }

  return { roof: roof.geometry(), infill: infill.geometry(), top, ridge };
}
