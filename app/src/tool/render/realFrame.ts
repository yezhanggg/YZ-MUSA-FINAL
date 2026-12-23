// The real surroundings (Google Photorealistic 3D Tiles): the maths that puts Google's earth-centred mesh into the
// view's own frame, and the check that drops it onto the view's ground. The drawing is in RealWorld.tsx.
//
// Off unless the build has a key (VITE_GOOGLE_MAPS_KEY): each opening of the view is billed to that key by Google.
import * as THREE from 'three';
import type { P2 } from './ground';
import { pointInRing } from './houseGen';

/** The Map Tiles API key of this build, or null: without one the real surroundings are not offered. */
export function googleKey(): string | null {
  const v = typeof import.meta.env === 'object' ? (import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined) : undefined;
  return v && v.trim() ? v.trim() : null;
}

/** Shown with the view and on saved pictures while Google's mesh is on screen. */
export const GOOGLE_CREDIT = 'Surroundings: Google Photorealistic 3D Tiles';

/** Height of the geoid above the ellipsoid over Pennsylvania (m), to start from: the probes then set the real shift. */
export const GEOID_GUESS_M = -33;

const WGS84_A = 6378137;
const WGS84_E2 = 0.00669437999014;

/** Earth-centred (ECEF) metres of a point given in degrees and metres above the ellipsoid. */
export function ecef(lonDeg: number, latDeg: number, h: number): [number, number, number] {
  const lon = (lonDeg * Math.PI) / 180, lat = (latDeg * Math.PI) / 180;
  const s = Math.sin(lat), c = Math.cos(lat);
  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * s * s);
  return [(n + h) * c * Math.cos(lon), (n + h) * c * Math.sin(lon), (n * (1 - WGS84_E2) + h) * s];
}

/**
 * The matrix from earth-centred metres to the view's three.js frame at a point: x east, y up, z south, the point
 * itself at the origin. (The view's plan is x east, y north, turned -90 degrees about x.)
 */
export function ecefToScene(lonDeg: number, latDeg: number, h: number): THREE.Matrix4 {
  const lon = (lonDeg * Math.PI) / 180, lat = (latDeg * Math.PI) / 180;
  const sl = Math.sin(lon), cl = Math.cos(lon), sp = Math.sin(lat), cp = Math.cos(lat);
  const e = [-sl, cl, 0], n = [-sp * cl, -sp * sl, cp], u = [cp * cl, cp * sl, sp];
  const o = ecef(lonDeg, latDeg, h);
  const dot = (a: number[]) => a[0] * o[0] + a[1] * o[1] + a[2] * o[2];
  // rows: east, up, south
  return new THREE.Matrix4().set(
    e[0], e[1], e[2], -dot(e),
    u[0], u[1], u[2], -dot(u),
    -n[0], -n[1], -n[2], dot(n),
    0, 0, 0, 1,
  );
}

/** Points on the lot's open ground (plan metres), a grid inside its rings and off the buildings: where the two grounds are compared. */
export function lotProbes(rings: P2[][], buildings: P2[][], max = 36): P2[] {
  const pts = rings.flat();
  if (pts.length < 3) return [];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const step = Math.max(1.5, Math.sqrt(((x1 - x0) * (y1 - y0)) / max));
  const out: P2[] = [];
  for (let y = y0 + step / 2; y < y1; y += step) {
    for (let x = x0 + step / 2; x < x1; x += step) {
      if (!rings.some((r) => pointInRing(x, y, r))) continue;
      if (buildings.some((b) => pointInRing(x, y, b))) continue;
      out.push([x, y]);
    }
  }
  return out;
}

/**
 * How far to move Google's mesh up (m) so its ground meets the view's: the upper quartile of (view ground - mesh top)
 * over the probes. The mesh's top is a tree or a car at some probes, which only ever makes the difference smaller, so
 * the high side is the ground. Null with too few probes to trust.
 */
export function groundShift(diffs: number[]): number | null {
  const d = diffs.filter(Number.isFinite).sort((a, b) => b - a);
  if (d.length < 4) return null;
  return d[Math.floor((d.length - 1) * 0.25)];
}

/** The mesh's brightness for the light: full by day, dimmed toward dusk (its photos are lit by their own noon sun). */
export function meshLight(light: number): number {
  return 0.22 + 0.78 * Math.min(1, Math.max(0, light));
}
