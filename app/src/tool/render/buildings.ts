// Buildings of the full-screen 3D view: the lot's own and the neighbours' footprints (from the lot records loaded
// for the tract) stood up to their height on file, or the usual height for their role when there is none (as in
// siteLayers.ts). Each stands on the ground at the lowest point under its outline, its walls running SINK metres
// into the ground so nothing floats on a slope, and its top never below the ground on the high side plus a storey.
// Roofs take the aerial photo projected straight down (texture coordinates from lon/lat), walls a warm neutral that
// varies a little from building to building and darkens a touch toward the ground.
// Plan metres (x east, y north), z up, as ground.ts. Pure (three.js geometry only), so it runs in the unit tests.
import * as THREE from 'three';
import type { AreaGeom, Building, LotRecord } from '../../lib/lot/types';
import { cleanArea } from './footprint';
import type { Frame, P2 } from './ground';
import { minAreaRect } from './camera';

export const FT = 0.3048;
/** Height used for a building with no height on file, by role (ft), as siteLayers.ts. */
export const DEFAULT_HEIGHT_FT: Record<string, number> = { main: 25, garage: 12, shed: 9, other: 12 };
/** Walls reach this far below the lowest ground point. */
export const SINK = 1.2;
/** A building's top stays at least this far above the highest ground under it. */
const MIN_ABOVE_HIGH = 2.6;
/** Warm neutrals (linear-ish sRGB hex), chosen per building. */
const WALLS = ['#d9d0c2', '#cbbfae', '#e1d9cc', '#c3b39f', '#bcae9e', '#d3c7b6', '#a9938a', '#cfc9bf', '#a08a80', '#b8a99a'];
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
      out.push({ rings, lonlat, heightM: heightOf(b), role: b.role, key: `${tag}${b.id ?? bi}:${pi}:${c[0].toFixed(1)},${c[1].toFixed(1)}` });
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

/** Base and top of an extruded footprint on the ground. */
export function extrudeBounds(fp: Footprint, groundAt: (x: number, y: number) => number): Extruded {
  let lo = Infinity, hi = -Infinity;
  const pts = fp.rings[0];
  // The vertices and the middle of each edge.
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    for (const p of [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]]) {
      const h = groundAt(p[0], p[1]);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  }
  return { key: fp.key, baseZ: lo - SINK, topZ: Math.max(lo + fp.heightM, hi + MIN_ABOVE_HIGH), groundLow: lo, groundHigh: hi };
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

export interface BuildingGeometry {
  walls: THREE.BufferGeometry;
  roofs: THREE.BufferGeometry;
  bounds: Extruded[];
}

/**
 * Walls (positions, normals, colours) and roofs (positions, normals, photo coordinates from `uvOf(lon, lat)`) of
 * every footprint, each in one geometry.
 */
export function buildingGeometry(fps: Footprint[], groundAt: (x: number, y: number) => number, uvAt: (x: number, y: number) => P2): BuildingGeometry {
  const wp: number[] = [], wn: number[] = [], wc: number[] = [];
  const rp: number[] = [], rn: number[] = [], ru: number[] = [];
  const bounds: Extruded[] = [];
  const col = new THREE.Color();
  for (const fp of fps) {
    const e = extrudeBounds(fp, groundAt);
    bounds.push(e);
    const hip = hipRoof(fp, e.topZ);
    const wallTop = hip ? hip.eaveZ : e.topZ;
    const t = hash(fp.key);
    col.set(WALLS[Math.floor(t * WALLS.length) % WALLS.length]);
    const jitter = 0.94 + 0.08 * hash(fp.key + '#');
    const top = [col.r * jitter, col.g * jitter, col.b * jitter];
    const low = top.map((v) => v * 0.82);
    // Outer ring counter-clockwise, holes clockwise: each wall's outward normal is the edge turned right.
    const rings = fp.rings.map((r, i) => ((signedArea(r) > 0) === (i === 0) ? r : [...r].reverse()));
    for (const r of rings)
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const l = Math.hypot(dx, dy);
        if (l < 1e-6) continue;
        const n = [dy / l, -dx / l, 0];
        const quad = [[a[0], a[1], e.baseZ], [b[0], b[1], e.baseZ], [b[0], b[1], wallTop], [a[0], a[1], wallTop]];
        for (const k of [0, 1, 2, 0, 2, 3]) {
          wp.push(...quad[k]);
          wn.push(...n);
          wc.push(...(k === 0 || k === 1 ? low : top));
        }
      }
    if (hip) {
      // The rectangle's eaves sit a little out from the walls where the outline is smaller: a natural overhang.
      for (const t of hip.tris) {
        const n = new THREE.Vector3().subVectors(new THREE.Vector3(...t[1]), new THREE.Vector3(...t[0])).cross(new THREE.Vector3().subVectors(new THREE.Vector3(...t[2]), new THREE.Vector3(...t[0])));
        if (n.lengthSq() < 1e-12) continue;
        const pts = n.z < 0 ? [t[0], t[2], t[1]] : t;
        n.normalize();
        if (n.z < 0) n.negate();
        for (const q of pts) {
          rp.push(q[0], q[1], q[2]);
          rn.push(n.x, n.y, n.z);
          ru.push(...uvAt(q[0], q[1]));
        }
      }
      continue;
    }
    // Flat roof: the outline triangulated, at the top.
    const contour = rings[0].map((p) => new THREE.Vector2(p[0], p[1]));
    const holes = rings.slice(1).map((r) => r.map((p) => new THREE.Vector2(p[0], p[1])));
    const flat = [contour, ...holes].flat();
    for (const tri of THREE.ShapeUtils.triangulateShape(contour, holes)) {
      // Counter-clockwise seen from above, facing up.
      const [i, j, k] = tri;
      const sgn = (flat[j].x - flat[i].x) * (flat[k].y - flat[i].y) - (flat[k].x - flat[i].x) * (flat[j].y - flat[i].y);
      for (const v of sgn >= 0 ? [i, j, k] : [i, k, j]) {
        rp.push(flat[v].x, flat[v].y, e.topZ);
        rn.push(0, 0, 1);
        ru.push(...uvAt(flat[v].x, flat[v].y));
      }
    }
  }
  const walls = new THREE.BufferGeometry();
  walls.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
  walls.setAttribute('normal', new THREE.Float32BufferAttribute(wn, 3));
  walls.setAttribute('color', new THREE.Float32BufferAttribute(wc, 3));
  const roofs = new THREE.BufferGeometry();
  roofs.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
  roofs.setAttribute('normal', new THREE.Float32BufferAttribute(rn, 3));
  roofs.setAttribute('uv', new THREE.Float32BufferAttribute(ru, 2));
  for (const g of [walls, roofs]) {
    g.computeBoundingBox();
    g.computeBoundingSphere();
  }
  return { walls, roofs, bounds };
}
