// Map (lon, lat) ↔ the studio's plan metres for a cottage standing in a box on a lot. The plan is the cottage's own:
// its footprint is 0..w x 0..d, the front (door side, y = d) is the box side chosen as the front, and plan x runs
// along that front, left to right seen from outside. Pure maths (local metres per degree, as render/ground.ts).
import type { Vec2 } from '../model';

type Pt = [number, number];

/** Metres per degree of longitude and latitude at a latitude (small areas). Same constants as render/ground.ts. */
export const mPerDeg = (lat: number): [number, number] => [111320 * Math.cos((lat * Math.PI) / 180), 110540];

export interface PlanFrame {
  /** Box centre, lon / lat. */
  center: Pt;
  w: number;
  d: number;
  /** Plan +x and plan −y (the back) as unit vectors in local east / north metres. */
  u: Pt;
  v: Pt;
  /** Compass bearing of plan +x, degrees (0 = north, 90 = east). */
  bearingX: number;
  toPlan(lonlat: readonly number[]): Vec2;
  toLonLat(p: Vec2): Pt;
}

const open4 = (ring: readonly (readonly number[])[]): Pt[] => {
  const r = ring.map((p) => [p[0], p[1]] as Pt);
  if (r.length > 4 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
  return r.slice(0, 4);
};

/**
 * The plan frame of a box (closed or open ring of 4 lon/lat corners) for a design of w x d metres. `facing` (east,
 * north, any length) is where the front should look; without it, the front faces the long side's outward normal the
 * way render/designCottage's defaultFacing picks it. The front is a box side as long as w (within 0.6 m) if there is
 * one, else the side nearest w.
 */
export function planFrame(boxRing: readonly (readonly number[])[], w: number, d: number, facing?: readonly [number, number] | null): PlanFrame {
  const r = open4(boxRing);
  if (r.length < 4) throw new Error('planFrame: the box needs 4 corners');
  const c: Pt = [(r[0][0] + r[1][0] + r[2][0] + r[3][0]) / 4, (r[0][1] + r[1][1] + r[2][1] + r[3][1]) / 4];
  const [mx, my] = mPerDeg(c[1]);
  let loc = r.map((p): Pt => [(p[0] - c[0]) * mx, (p[1] - c[1]) * my]);
  // counter-clockwise (maths axes: east, north)
  const area = loc.reduce((s, p, i) => s + p[0] * loc[(i + 1) % 4][1] - loc[(i + 1) % 4][0] * p[1], 0);
  if (area < 0) loc = [loc[0], loc[3], loc[2], loc[1]];
  const len = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  let face = facing && Math.hypot(facing[0], facing[1]) > 1e-9 ? ([facing[0], facing[1]] as Pt) : null;
  if (!face) {
    // the long side's outward normal (b = 0 side of the long axis, as defaultFacing)
    const U: Pt = [loc[1][0] - loc[0][0], loc[1][1] - loc[0][1]], V: Pt = [loc[3][0] - loc[0][0], loc[3][1] - loc[0][1]];
    const long = Math.hypot(...U) >= Math.hypot(...V);
    const A = long ? U : V;
    let B = long ? V : U;
    if (A[0] * B[1] - A[1] * B[0] < 0) B = [-B[0], -B[1]];
    face = [-B[0], -B[1]];
  }
  const fl = Math.hypot(face[0], face[1]);
  let best = { k: 0, score: -Infinity };
  for (let k = 0; k < 4; k++) {
    const a = loc[k], b = loc[(k + 1) % 4];
    const L = len(a, b) || 1;
    const fit = Math.abs(L - w);
    const n: Pt = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L]; // outward normal of a CCW ring's edge
    const toward = (n[0] * face[0] + n[1] * face[1]) / fl;
    const score = -Math.max(0, fit - 0.6) * 10 + toward;
    if (score > best.score + 1e-9) best = { k, score };
  }
  const a = loc[best.k], b = loc[(best.k + 1) % 4], back = loc[(best.k + 3) % 4];
  const lu = len(a, b) || 1, lv = len(a, back) || 1;
  const u: Pt = [(b[0] - a[0]) / lu, (b[1] - a[1]) / lu];
  const v: Pt = [(back[0] - a[0]) / lv, (back[1] - a[1]) / lv];
  const bearingX = ((Math.atan2(u[0], u[1]) * 180) / Math.PI + 360) % 360;
  return {
    center: c,
    w,
    d,
    u,
    v,
    bearingX,
    toPlan: (p) => {
      const e = (p[0] - c[0]) * mx, n = (p[1] - c[1]) * my;
      return { x: w / 2 + e * u[0] + n * u[1], y: d / 2 - (e * v[0] + n * v[1]) };
    },
    toLonLat: (p) => {
      const s = p.x - w / 2, t = d / 2 - p.y;
      const e = s * u[0] + t * v[0], n = s * u[1] + t * v[1];
      return [c[0] + e / mx, c[1] + n / my];
    },
  };
}

/** The doc's map placement (SiteDoc.geo): the box centre (lon, lat), the plan's +x bearing and the laid-out w x d. */
export interface GeoPlace {
  center: readonly [number, number] | readonly number[];
  bearingX: number;
  w: number;
  d: number;
}

/**
 * Local east / north metres around geo.center ↔ plan metres, and the 4x4 (column-major, three.js order) that takes a
 * point in east, north, up metres (render/'s scene frame: x east, y north, z up) to the studio's three.js space
 * (X = plan x, Y up, Z = plan y). A proper rotation plus a shift (determinant 1), so meshes keep their winding.
 */
export function geoAxes(geo: GeoPlace) {
  const br = (geo.bearingX * Math.PI) / 180;
  const u: Pt = [Math.sin(br), Math.cos(br)];
  const v: Pt = [-u[1], u[0]]; // plan −y (the back)
  const w = geo.w, d = geo.d;
  const toPlan = (e: number, n: number): Vec2 => ({ x: w / 2 + e * u[0] + n * u[1], y: d / 2 - (e * v[0] + n * v[1]) });
  const toEN = (p: Vec2): Pt => {
    const s = p.x - w / 2, t = d / 2 - p.y;
    return [s * u[0] + t * v[0], s * u[1] + t * v[1]];
  };
  // X = u0 e + u1 n + w/2; Y = z; Z = -(v0 e + v1 n) + d/2
  const matrix = [u[0], 0, -v[0], 0, u[1], 0, -v[1], 0, 0, 1, 0, 0, w / 2, 0, d / 2, 1];
  return { u, v, toPlan, toEN, matrix };
}
