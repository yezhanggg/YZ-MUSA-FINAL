// Buildings of the full-screen 3D view: the lot's own and the neighbours' footprints (from the lot records loaded
// for the tract) stood up to their height on file, or the usual height for their role when there is none (as in
// siteLayers.ts). As the Blender stills (tools/blender/render_lot.py, buildings()): walls reach SINK metres under
// the lowest ground point along the outline, the ridge (or flat roof) stands at the median ground along the outline
// plus the height. Roof form from the footprint: houses that fill their minimum rectangle (>= 85 %) get a 30 degree
// gable along the long side with gable end walls, other houses a low 22 degree hip; garages and sheds a 14 degree
// gable (>= 80 %) or flat; footprints of 420 m2 or more, very narrow ones, and large non-residential ones are flat.
// Roof colour: the median aerial colour inside the footprint, held to plausible roofing (roofColour). The geometry
// carries what the facade and roofing shaders need (buildingLook.ts): walls a palette colour, a wall UV in metres
// and per-face random / height / length; roofs their colour and a roof UV in metres.
// Plan metres (x east, y north), z up, as ground.ts. Pure (three.js geometry only), so it runs in the unit tests.
import * as THREE from 'three';
import type { AreaGeom, Building, LotRecord } from '../../lib/lot/types';
import { cleanArea } from './footprint';
import type { Frame, P2 } from './ground';
import { minAreaRect } from './camera';

export const FT = 0.3048;
/** Height used for a building with no height on file, by role (ft), as siteLayers.ts. */
export const DEFAULT_HEIGHT_FT: Record<string, number> = { main: 25, garage: 12, shed: 9, other: 12 };
/** Walls reach this far below the lowest ground point (as the stills). */
export const SINK = 0.6;
/** Pittsburgh walls: worn red and brown brick, buff brick, painted and vinyl siding (sRGB, muted), as the stills. */
export const FACADES = ['#7d6355', '#86705f', '#6e5a4f', '#a39a8b', '#b8b0a1', '#9b9890', '#c6c0b2', '#8a857c', '#a8957a', '#726458', '#b1aa9c', '#857767', '#93806b', '#c0b9aa'];
/** Roof overhang of pitched roofs, metres. */
export const ROOF_OVERHANG = 0.3;
/** Roof pitch of the hip roofs, and the most it rises. */
const PITCH = Math.tan((28 * Math.PI) / 180);
const MAX_RISE = 3.4;

export interface Footprint {
  /** Outer ring then holes, plan metres, each open (no repeated first point). */
  rings: P2[][];
  /** Lon/lat of the same rings, for the photo. */
  lonlat: P2[][];
  heightM: number;
  key: string;
  role?: string;
  /** The height is on file (not the role's default). */
  heightKnown?: boolean;
}

export interface Extruded {
  key: string;
  baseZ: number;
  topZ: number;
  groundLow: number;
  groundHigh: number;
}

const polysOf = (g: AreaGeom): number[][][][] => (g.type === 'Polygon' ? [g.coordinates as number[][][]] : (g.coordinates as number[][][][]));

const open = <T extends readonly number[]>(r: T[]) => (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r);

/** Signed area (counter-clockwise positive). */
export const signedArea = (r: P2[]) => r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2;

/** Height of a building in metres: its own, else the role's default. */
export const heightOf = (b: Pick<Building, 'height_ft' | 'role'>) => (b.height_ft && b.height_ft > 0 ? b.height_ft : DEFAULT_HEIGHT_FT[b.role] ?? 12) * FT;

/** Footprints of buildings in the frame, cleaned for drawing, those whose centre lies within `reach` m. */
export function footprintsOf(buildings: Building[], f: Frame, reach = Infinity, tag = ''): Footprint[] {
  const out: Footprint[] = [];
  buildings.forEach((b, bi) => {
    const g = cleanArea(b.polygon);
    polysOf(g).forEach((poly, pi) => {
      const lonlat = poly.map((r) => open(r.map((p) => [p[0], p[1]] as P2)));
      if (!lonlat[0] || lonlat[0].length < 3) return;
      const rings = lonlat.map((r) => r.map((p) => f.toLocal(p)));
      const c = rings[0].reduce((s, p) => [s[0] + p[0] / rings[0].length, s[1] + p[1] / rings[0].length], [0, 0]);
      if (Math.hypot(c[0], c[1]) > reach) return;
      out.push({ rings, lonlat, heightM: heightOf(b), heightKnown: !!(b.height_ft && b.height_ft > 0), role: b.role, key: `${tag}${b.id ?? bi}:${pi}:${c[0].toFixed(1)},${c[1].toFixed(1)}` });
    });
  });
  return out;
}

/**
 * The neighbours' buildings from other loaded lot records whose lot lies near the origin, without the open lot's
 * own and without repeats (a building on two records).
 */
export function neighbourBuildings(lots: LotRecord[], self: string, f: Frame, reach: number): Footprint[] {
  const seen = new Set<string>();
  const out: Footprint[] = [];
  for (const l of lots) {
    if (l.lot.id === self || !l.buildings?.length) continue;
    const ring = polysOf(l.lot.polygon)[0]?.[0];
    if (!ring?.length) continue;
    const [x, y] = f.toLocal(ring[0]);
    if (Math.hypot(x, y) > reach + 80) continue;
    for (const fp of footprintsOf(l.buildings, f, reach, `${l.lot.id}/`)) {
      const c = fp.rings[0].reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0]).map((v) => Math.round(v / fp.rings[0].length));
      const k = `${c[0]},${c[1]}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(fp);
    }
  }
  return out;
}

/** Ground heights along an outline, about one a metre (as the stills). */
function groundAlong(ring: P2[], groundAt: (x: number, y: number) => number): number[] {
  const gs: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const k = Math.max(1, Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1])));
    for (let j = 0; j < k; j++) gs.push(groundAt(a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k));
  }
  return gs;
}

/** Base and top of an extruded footprint on the ground: base SINK under the lowest ground along the outline, top
 *  (the ridge of a pitched roof) at the median ground along it plus the height. */
export function extrudeBounds(fp: Footprint, groundAt: (x: number, y: number) => number): Extruded {
  const gs = groundAlong(fp.rings[0], groundAt).sort((a, b) => a - b);
  const lo = gs[0], hi = gs[gs.length - 1];
  const med = gs.length % 2 ? gs[(gs.length - 1) / 2] : (gs[gs.length / 2 - 1] + gs[gs.length / 2]) / 2;
  return { key: fp.key, baseZ: lo - SINK, topZ: med + fp.heightM, groundLow: lo, groundHigh: hi };
}

/** A small stable number from a string. */
function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

/**
 * A hip roof for a house or garage whose outline is close to a rectangle (at least 85 % of its minimum-area
 * rectangle, 4 to 16 m wide): the rectangle's eaves at `rise` under the top, a ridge along the long side (a point
 * for a square). Null for other outlines (they keep a flat roof). Faces counter-clockwise from outside.
 */
export function hipRoof(fp: Footprint, topZ: number): { eaveZ: number; tris: [number, number, number][][] } | null {
  if (fp.rings.length !== 1 || (fp.role !== 'main' && fp.role !== 'garage')) return null;
  const r = minAreaRect(fp.rings[0]);
  if (r.width < 4 || r.width > 16 || Math.abs(signedArea(fp.rings[0])) < 0.85 * r.length * r.width) return null;
  const rise = Math.min(MAX_RISE, (r.width / 2) * PITCH);
  const eaveZ = topZ - rise;
  const u = r.long, v: P2 = [-u[1], u[0]];
  const at = (s: number, t: number, z: number): [number, number, number] => [r.center[0] + u[0] * s + v[0] * t, r.center[1] + u[1] * s + v[1] * t, z];
  const hl = r.length / 2, hw = r.width / 2, rl = Math.max(0, hl - hw);
  const e = [at(-hl, -hw, eaveZ), at(hl, -hw, eaveZ), at(hl, hw, eaveZ), at(-hl, hw, eaveZ)];
  const k0 = at(-rl, 0, topZ), k1 = at(rl, 0, topZ);
  const tris: [number, number, number][][] = [
    [e[0], e[1], k1], [e[0], k1, k0], // side -v
    [e[2], e[3], k0], [e[2], k0, k1], // side +v
    [e[1], e[2], k1], // end +u
    [e[3], e[0], k0], // end -u
  ];
  return { eaveZ, tris };
}

export type RoofForm = 'gable' | 'hip' | 'flat';

/** The roof form and pitch of a footprint (the stills' rule), and its minimum-area rectangle. */
export function roofForm(fp: Footprint): { form: RoofForm; pitchDeg: number; rect: ReturnType<typeof minAreaRect>; area: number } {
  const ring = fp.rings[0];
  const rect = minAreaRect(ring);
  const area = Math.abs(signedArea(ring));
  const hw = rect.width / 2;
  const rectness = area / Math.max(rect.length * rect.width, 1e-6);
  const role = fp.role ?? 'main';
  const small = role === 'garage' || role === 'shed';
  let form: RoofForm;
  if (area >= 420 || hw < 1.2 || (role !== 'main' && !small && area >= 250)) form = 'flat';
  else if (small) form = rectness >= 0.8 ? 'gable' : 'flat';
  else form = rectness >= 0.85 ? 'gable' : 'hip';
  const pitchDeg = form === 'gable' ? (small ? 14 : 30) : form === 'hip' ? 22 : 0;
  return { form, pitchDeg, rect, area };
}

/**
 * Roof colour from the aerial photo: the median colour of samples inside the footprint (shrunk 30 % toward its
 * middle, away from the photo's lean), held to plausible roofing: greys and charcoals, only red-browns keep a little
 * colour. `sample(x, y)` gives sRGB 0..1 at a plan point (or null). Returns linear RGB.
 */
export function roofColour(ring: P2[], sample?: ((x: number, y: number) => [number, number, number] | null) | null): [number, number, number] {
  const fallback = new THREE.Color('#5d5a56');
  if (!sample) return [fallback.r, fallback.g, fallback.b];
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  const cx = xs.reduce((a, b) => a + b, 0) / xs.length, cy = ys.reduce((a, b) => a + b, 0) / ys.length;
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const px: [number, number, number][] = [];
  for (let i = 0; i < 14; i++)
    for (let j = 0; j < 14; j++) {
      const x = x0 + ((x1 - x0) * i) / 13, y = y0 + ((y1 - y0) * j) / 13;
      if (!pointIn(x, y, ring)) continue;
      const c = sample(cx + (x - cx) * 0.7, cy + (y - cy) * 0.7);
      if (c) px.push(c);
    }
  if (px.length < 4) return [fallback.r, fallback.g, fallback.b];
  const med = (k: number) => {
    const v = px.map((c) => c[k]).sort((a, b) => a - b);
    return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  };
  // HSV from the sRGB values (as Python's colorsys in the stills).
  const [r, g, b] = [med(0), med(1), med(2)];
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let h = 0;
  if (mx > mn) h = mx === r ? ((g - b) / (mx - mn) + 6) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4;
  h /= 6;
  let sat = mx > 0 ? (mx - mn) / mx : 0;
  let v = mx;
  sat = h <= 0.11 || h >= 0.95 ? Math.min(sat, 0.28) : Math.min(sat, 0.16);
  v = Math.min(0.52, Math.max(0.17, v * 0.9));
  // back to RGB
  const f = (n: number) => {
    const k = (n + h * 6) % 6;
    return v - v * sat * Math.max(0, Math.min(k, 4 - k, 1));
  };
  const out = new THREE.Color().setRGB(f(5), f(3), f(1), THREE.SRGBColorSpace);
  return [out.r, out.g, out.b];
}

function pointIn(x: number, y: number, ring: P2[]): boolean {
  let ins = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[j];
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) ins = !ins;
  }
  return ins;
}

/** Clip a polygon in (s, t) to t >= 0 (keepPos) or t <= 0. */
function clipHalf(poly: P2[], keepPos: boolean): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ina = keepPos ? a[1] >= -1e-9 : a[1] <= 1e-9;
    const inb = keepPos ? b[1] >= -1e-9 : b[1] <= 1e-9;
    if (ina) out.push(a);
    if (ina !== inb) {
      const k = a[1] / (a[1] - b[1]);
      out.push([a[0] + (b[0] - a[0]) * k, 0]);
    }
  }
  return out;
}

export interface BuildingGeometry {
  walls: THREE.BufferGeometry;
  roofs: THREE.BufferGeometry;
  bounds: Extruded[];
}

export interface BuildingOptions {
  /** Aerial colour at a plan point (sRGB 0..1), for the roof colours; none gives a neutral grey. */
  sample?: ((x: number, y: number) => [number, number, number] | null) | null;
}

/**
 * Walls and roofs of every footprint, each in one geometry.
 * Walls: position, normal, color (the building's palette colour, linear), wallUv (u metres along the wall from its
 * middle, v metres up from the ground there), wallInfo (random 0..1 per building, wall height to the eave above
 * the ground, wall length).
 * Roofs: position, normal, color (roof colour, linear), uv (metres along the eave and down the slope; plan metres
 * on flat roofs), roofFlat (1 on flat roofs). `uvAt` is no longer used (kept for callers).
 */
export function buildingGeometry(fps: Footprint[], groundAt: (x: number, y: number) => number, uvAt?: (x: number, y: number) => P2, opts: BuildingOptions = {}): BuildingGeometry {
  void uvAt;
  const wp: number[] = [], wn: number[] = [], wc: number[] = [], wuv: number[] = [], wi: number[] = [];
  const rp: number[] = [], rn: number[] = [], rc: number[] = [], ru: number[] = [], rf: number[] = [];
  const bounds: Extruded[] = [];
  const col = new THREE.Color();
  for (const fp of fps) {
    const e = extrudeBounds(fp, groundAt);
    bounds.push(e);
    const rnd = hash(fp.key);
    col.set(FACADES[Math.floor(rnd * FACADES.length) % FACADES.length]);
    const wallCol = [col.r, col.g, col.b];
    const rings = fp.rings.map((r, i) => ((signedArea(r) > 0) === (i === 0) ? r : [...r].reverse()));
    const outer = rings[0];
    const { form, pitchDeg, rect } = roofForm(fp);
    const hw = rect.width / 2, hl = rect.length / 2;
    const small = fp.role === 'garage' || fp.role === 'shed';
    const top = e.topZ;
    let slope = Math.tan((pitchDeg * Math.PI) / 180);
    if (form !== 'flat') slope = Math.min(slope, (0.45 * fp.heightM) / Math.max(hw, 1e-6), small ? 0.6 / Math.max(hw, 1e-6) : 9);
    const [ux, uy] = rect.long;
    const [cx, cy] = rect.center;
    const st = (p: P2): P2 => {
      const dx = p[0] - cx, dy = p[1] - cy;
      return [dx * ux + dy * uy, -dx * uy + dy * ux];
    };
    const xy = (s_: number, t: number): P2 => [cx + ux * s_ - uy * t, cy + uy * s_ + ux * t];
    // Outline with points where it crosses the ridge line (gable ends).
    let pts = outer;
    if (form === 'gable') {
      pts = [];
      for (let i = 0; i < outer.length; i++) {
        const p = outer[i], q = outer[(i + 1) % outer.length];
        pts.push(p);
        const tp = st(p)[1], tq = st(q)[1];
        if (tp * tq < 0) {
          const k = tp / (tp - tq);
          pts.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]);
        }
      }
    }
    const eave = top - hw * slope;
    const ztop = (p: P2) => (form === 'gable' ? top - Math.abs(st(p)[1]) * slope : form === 'hip' ? eave : top);
    // Walls (outer ring with gable ends; holes straight up to the top or the eave).
    const wallRings = [pts, ...rings.slice(1)];
    wallRings.forEach((r, ri) => {
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const L = Math.hypot(dx, dy);
        if (L < 0.02) continue;
        const n = [dy / L, -dx / L, 0];
        const gm = (groundAt(a[0], a[1]) + groundAt(b[0], b[1])) / 2;
        const za = ri === 0 ? ztop(a) : form === 'flat' ? top : eave;
        const zb = ri === 0 ? ztop(b) : form === 'flat' ? top : eave;
        const v = [[a[0], a[1], e.baseZ, -L / 2], [b[0], b[1], e.baseZ, L / 2], [b[0], b[1], zb, L / 2], [a[0], a[1], za, -L / 2]];
        const hgt = Math.min(za, zb) - gm;
        for (const k of [0, 1, 2, 0, 2, 3]) {
          wp.push(v[k][0], v[k][1], v[k][2]);
          wn.push(n[0], n[1], n[2]);
          wc.push(...wallCol);
          wuv.push(v[k][3], v[k][2] - gm);
          wi.push(rnd, hgt, L);
        }
      }
    });
    // Roofs.
    const rcol = roofColour(outer, opts.sample);
    const tri = (a: number[], b: number[], c: number[], ua: P2, ub: P2, uc: P2, flat: number) => {
      const nv = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]));
      if (nv.lengthSq() < 1e-12) return;
      let P = [a, b, c], U = [ua, ub, uc];
      if (nv.z < 0) {
        P = [a, c, b];
        U = [ua, uc, ub];
        nv.negate();
      }
      nv.normalize();
      for (let k = 0; k < 3; k++) {
        rp.push(P[k][0], P[k][1], P[k][2]);
        rn.push(nv.x, nv.y, nv.z);
        rc.push(...rcol);
        ru.push(U[k][0], U[k][1]);
        rf.push(flat);
      }
    };
    /** A planar polygon (possibly concave), triangulated in its own 2D coordinates `q`. */
    const poly = (vs: number[][], q: P2[], uvs: P2[], flat: number) => {
      if (vs.length < 3) return;
      const idx = THREE.ShapeUtils.triangulateShape(q.map((p) => new THREE.Vector2(p[0], p[1])), []);
      for (const [i, j, k] of idx) tri(vs[i], vs[j], vs[k], uvs[i], uvs[j], uvs[k], flat);
    };
    if (form === 'flat') {
      const contour = outer.map((p) => new THREE.Vector2(p[0], p[1]));
      const holes = rings.slice(1).map((r) => r.map((p) => new THREE.Vector2(p[0], p[1])));
      const flatPts = [outer, ...rings.slice(1)].flat();
      for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, holes)) {
        const P = [i, j, k].map((m) => [flatPts[m][0], flatPts[m][1], top]);
        tri(P[0], P[1], P[2], flatPts[i], flatPts[j], flatPts[k], 1);
      }
    } else if (form === 'gable') {
      const sts = pts.map(st);
      const ks = (hl + ROOF_OVERHANG) / Math.max(hl, 1e-6), kt = (hw + ROOF_OVERHANG) / Math.max(hw, 1e-6);
      const cosp = Math.cos(Math.atan(slope));
      for (const keep of [true, false]) {
        const half = clipHalf(sts, keep);
        if (half.length < 3) continue;
        const vs: number[][] = [], q: P2[] = [], uvs: P2[] = [];
        for (const [s_, t] of half) {
          const s2 = s_ * ks, t2 = t * kt;
          const [x, y] = xy(s2, t2);
          vs.push([x, y, top - Math.abs(t2) * slope]);
          q.push([s2, t2]);
          uvs.push([s2, Math.abs(t2) / cosp]);
        }
        poly(vs, q, uvs, 0);
      }
    } else {
      // Hip over the minimum rectangle's ridge.
      const ext = Math.max(0, hl - hw);
      const ridgePt = (p: P2): P2 => {
        const s_ = Math.max(-ext, Math.min(ext, (p[0] - cx) * ux + (p[1] - cy) * uy));
        return [cx + ux * s_, cy + uy * s_];
      };
      const rpts = outer.map(ridgePt);
      const out = outer.map((p, i) => {
        const dx = p[0] - rpts[i][0], dy = p[1] - rpts[i][1];
        const n_ = Math.hypot(dx, dy) || 1;
        return [p[0] + (dx / n_) * ROOF_OVERHANG, p[1] + (dy / n_) * ROOF_OVERHANG] as P2;
      });
      const ze = eave - ROOF_OVERHANG * slope;
      const sl = (hw + ROOF_OVERHANG) * Math.sqrt(1 + slope * slope);
      for (let i = 0; i < outer.length; i++) {
        const j = (i + 1) % outer.length;
        const a = out[i], b = out[j], ri = rpts[i], rj = rpts[j];
        const ea = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const A = [a[0], a[1], ze], B = [b[0], b[1], ze], RI = [ri[0], ri[1], top], RJ = [rj[0], rj[1], top];
        if (Math.hypot(ri[0] - rj[0], ri[1] - rj[1]) < 0.02) tri(A, B, RI, [0, sl], [ea, sl], [ea / 2, 0], 0);
        else {
          tri(A, B, RJ, [0, sl], [ea, sl], [ea, 0], 0);
          tri(A, RJ, RI, [0, sl], [ea, 0], [0, 0], 0);
        }
      }
    }
  }
  const walls = new THREE.BufferGeometry();
  walls.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
  walls.setAttribute('normal', new THREE.Float32BufferAttribute(wn, 3));
  walls.setAttribute('color', new THREE.Float32BufferAttribute(wc, 3));
  walls.setAttribute('wallUv', new THREE.Float32BufferAttribute(wuv, 2));
  walls.setAttribute('wallInfo', new THREE.Float32BufferAttribute(wi, 3));
  const roofs = new THREE.BufferGeometry();
  roofs.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
  roofs.setAttribute('normal', new THREE.Float32BufferAttribute(rn, 3));
  roofs.setAttribute('color', new THREE.Float32BufferAttribute(rc, 3));
  roofs.setAttribute('uv', new THREE.Float32BufferAttribute(ru, 2));
  roofs.setAttribute('roofFlat', new THREE.Float32BufferAttribute(rf, 1));
  for (const g of [walls, roofs]) {
    g.computeBoundingBox();
    g.computeBoundingSphere();
  }
  return { walls, roofs, bounds };
}
