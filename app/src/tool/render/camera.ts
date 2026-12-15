// The default camera of the full-screen 3D view, by the rule in app/public/render/view.json, so the live view and
// the Blender stills (tools/blender/render_lot.py) frame a lot the same way. Plan coordinates are metres, x east,
// y north, z up (the lot's local frame). Pure: no three.js, so Python can mirror it line for line.
//
//   1. Long side: the longest edge of the lot's minimum-area bounding rectangle, as a compass bearing, taken in the
//      direction that points more to the south (the sunny side).
//   2. Target T: the plan centroid of the lot's vertices plus the cottage's four corners, at the ground under it.
//   3. The camera stands on the bearing (long side + azimuthFromLongSideDeg, clockwise seen from above) from T,
//      elevationDeg above the horizontal, looking at T.
//   4. Distance: the smallest that keeps the four corners of the lot's rectangle grown by marginM (at T's height)
//      inside the vertical field of view vFovDeg and the horizontal one for `aspect` (view.json's 1.6, and the
//      screen's own when that is narrower).

export interface ViewSpec {
  camera: { azimuthFromLongSideDeg: number; elevationDeg: number; vFovDeg: number; marginM: number; aspect?: number };
  sun: { dir: [number, number, number]; intensity: number; skyIntensity?: number };
  exposure?: { ev?: number };
}

/** Used when view.json is missing or broken. Same field names. */
export const DEFAULT_VIEW: ViewSpec = {
  camera: { azimuthFromLongSideDeg: 35, elevationDeg: 35, vFovDeg: 38, marginM: 12, aspect: 1.6 },
  sun: { dir: [-0.579, 0.574, 0.579], intensity: 4, skyIntensity: 1 },
  exposure: { ev: 0 },
};

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** A view spec from parsed JSON, every missing or bad field taken from DEFAULT_VIEW. */
export function readViewSpec(raw: unknown): ViewSpec {
  const r = (raw ?? {}) as { camera?: Record<string, unknown>; sun?: Record<string, unknown>; exposure?: Record<string, unknown> };
  const c = r.camera ?? {}, s = r.sun ?? {}, d = DEFAULT_VIEW;
  const dir = Array.isArray(s.dir) && s.dir.length === 3 && s.dir.every((x) => typeof x === 'number' && Number.isFinite(x)) && Math.hypot(...(s.dir as number[])) > 0 ? (s.dir as [number, number, number]) : d.sun.dir;
  return {
    camera: {
      azimuthFromLongSideDeg: num(c.azimuthFromLongSideDeg, d.camera.azimuthFromLongSideDeg),
      elevationDeg: num(c.elevationDeg, d.camera.elevationDeg),
      vFovDeg: num(c.vFovDeg, d.camera.vFovDeg),
      marginM: num(c.marginM, d.camera.marginM),
      aspect: num(c.aspect, d.camera.aspect!),
    },
    sun: { dir, intensity: num(s.intensity, d.sun.intensity), skyIntensity: num(s.skyIntensity, d.sun.skyIntensity!) },
    exposure: { ev: num(r.exposure?.ev, 0) },
  };
}

export type P2 = [number, number];
export type P3 = [number, number, number];

/** Convex hull, counter-clockwise (monotone chain). */
export function convexHull(points: P2[]): P2[] {
  const s = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (s.length < 3) return s;
  const cross = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (pts: P2[]) => {
    const out: P2[] = [];
    for (const q of pts) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return [...half(s), ...half([...s].reverse())];
}

export interface Rect {
  /** Corners, counter-clockwise. */
  corners: [P2, P2, P2, P2];
  center: P2;
  /** Unit vector along the long side, pointing more to the south. */
  long: P2;
  length: number;
  width: number;
}

/** Minimum-area bounding rectangle (one of the hull's edges lies on a side). */
export function minAreaRect(points: P2[]): Rect {
  const h = convexHull(points);
  let best: { area: number; u: P2; lo: P2; hi: P2 } | null = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-9) continue;
    const u: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of h) {
      const pu = p[0] * u[0] + p[1] * u[1], pv = -p[0] * u[1] + p[1] * u[0];
      u0 = Math.min(u0, pu); u1 = Math.max(u1, pu); v0 = Math.min(v0, pv); v1 = Math.max(v1, pv);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area - 1e-9) best = { area, u, lo: [u0, v0], hi: [u1, v1] };
  }
  if (!best) {
    const p = points[0] ?? [0, 0];
    return { corners: [p, p, p, p], center: p, long: [0, -1], length: 0, width: 0 };
  }
  const { u, lo, hi } = best;
  const at = (s: number, t: number): P2 => [s * u[0] - t * u[1], s * u[1] + t * u[0]];
  const corners: [P2, P2, P2, P2] = [at(lo[0], lo[1]), at(hi[0], lo[1]), at(hi[0], hi[1]), at(lo[0], hi[1])];
  const lu = hi[0] - lo[0], lv = hi[1] - lo[1];
  let long: P2 = lu >= lv ? u : [-u[1], u[0]];
  // The direction that points more to the south (an exact east-west side points east).
  if (long[1] > 1e-9 || (Math.abs(long[1]) <= 1e-9 && long[0] < 0)) long = [-long[0], -long[1]];
  return { corners, center: at((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2), long, length: Math.max(lu, lv), width: Math.min(lu, lv) };
}

/** Compass bearing of a plan direction (degrees clockwise from north, 0 to 360). */
export const bearingOf = ([x, y]: P2) => ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;

/** The rectangle grown by m on every side. */
export function growRect(r: Rect, m: number): [P2, P2, P2, P2] {
  const [cx, cy] = r.center;
  const u = r.long, v: P2 = [-u[1], u[0]];
  const hl = r.length / 2 + m, hw = r.width / 2 + m;
  return [
    [cx - u[0] * hl - v[0] * hw, cy - u[1] * hl - v[1] * hw],
    [cx + u[0] * hl - v[0] * hw, cy + u[1] * hl - v[1] * hw],
    [cx + u[0] * hl + v[0] * hw, cy + u[1] * hl + v[1] * hw],
    [cx - u[0] * hl + v[0] * hw, cy - u[1] * hl + v[1] * hw],
  ];
}

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: P3): P3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Do all points fall inside the view of a camera at `eye` looking at `target` (z up)? */
export function inView(eye: P3, target: P3, pts: P3[], vFovDeg: number, aspect: number): boolean {
  const f = norm(sub(target, eye));
  const r = norm(cross(f, [0, 0, 1]));
  const u = cross(r, f);
  const tv = Math.tan((vFovDeg * Math.PI) / 360), th = tv * aspect;
  return pts.every((p) => {
    const v = sub(p, eye);
    const z = dot(v, f);
    return z > 0 && Math.abs(dot(v, r)) <= th * z + 1e-9 && Math.abs(dot(v, u)) <= tv * z + 1e-9;
  });
}

export interface CameraPose {
  eye: P3;
  target: P3;
  vFovDeg: number;
  distance: number;
  /** Bearing of the long side (to the south) and of the camera as seen from the target. */
  longBearingDeg: number;
  cameraBearingDeg: number;
}

/**
 * The default camera. `lot`: the lot's vertices (every part), `cottage`: the unit's corners (or none), both plan
 * metres. `groundAt`: ground height under a plan point (metres, the scene's datum). `aspect`: the screen's.
 */
export function defaultCamera(spec: ViewSpec, lot: P2[], cottage: P2[], groundAt: (p: P2) => number, aspect = spec.camera.aspect ?? 1.6): CameraPose {
  const rect = minAreaRect(lot);
  const all = [...lot, ...cottage];
  const c: P2 = all.length ? [all.reduce((s, p) => s + p[0], 0) / all.length, all.reduce((s, p) => s + p[1], 0) / all.length] : [0, 0];
  const target: P3 = [c[0], c[1], groundAt(c)];
  const longBearingDeg = bearingOf(rect.long);
  const cameraBearingDeg = (longBearingDeg + spec.camera.azimuthFromLongSideDeg + 360) % 360;
  const b = (cameraBearingDeg * Math.PI) / 180, e = (spec.camera.elevationDeg * Math.PI) / 180;
  const dir: P3 = [Math.sin(b) * Math.cos(e), Math.cos(b) * Math.cos(e), Math.sin(e)];
  const corners: P3[] = growRect(rect, spec.camera.marginM).map(([x, y]) => [x, y, target[2]]);
  const eyeAt = (d: number): P3 => [target[0] + dir[0] * d, target[1] + dir[1] * d, target[2] + dir[2] * d];
  const fits = (d: number) => inView(eyeAt(d), target, corners, spec.camera.vFovDeg, Math.min(aspect, spec.camera.aspect ?? 1.6));
  let lo = 1, hi = 20;
  while (!fits(hi) && hi < 20000) hi *= 2;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  return { eye: eyeAt(hi), target, vFovDeg: spec.camera.vFovDeg, distance: hi, longBearingDeg, cameraBearingDeg };
}
