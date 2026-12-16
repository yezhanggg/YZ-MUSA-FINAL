// Cleaner building outlines for drawing only (never for the lot test): footprints traced from imagery carry small
// zig-zags and spikes that look like noise once extruded. Douglas-Peucker at a small tolerance, then spikes (a very
// sharp corner with a short edge) and near-straight corners are dropped. A ring that would lose its shape comes back
// as it was. Also the soft ground shadow of the cottage. Pure.
import type { Pt } from '../../lib/fitBox';
import type { AreaGeom } from '../../lib/lot/types';

const mPerDeg = (lat: number) => [111320 * Math.cos((lat * Math.PI) / 180), 110540] as const;

/** Douglas-Peucker on an open polyline in metres. */
function dp(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const [ax, ay] = pts[i], [bx, by] = pts[j];
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy);
    let best = -1, far = 0;
    for (let k = i + 1; k < j; k++) {
      const [px, py] = pts[k];
      const d = len < 1e-9 ? Math.hypot(px - ax, py - ay) : Math.abs(dx * (ay - py) - dy * (ax - px)) / len;
      if (d > far) {
        far = d;
        best = k;
      }
    }
    if (best >= 0 && far > tol) {
      keep[best] = 1;
      stack.push([i, best], [best, j]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

/** Corner angle at b (degrees, 0 = spike, 180 = straight). */
function corner(a: Pt, b: Pt, c: Pt): number {
  const u = [a[0] - b[0], a[1] - b[1]], v = [c[0] - b[0], c[1] - b[1]];
  const lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
  if (lu < 1e-9 || lv < 1e-9) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) * 180) / Math.PI;
}

/** Ring area in square metres (shoelace, unsigned). */
const areaOf = (r: Pt[]) => Math.abs(r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0)) / 2;

/**
 * A cleaner ring (lon, lat; closed or not, returned closed). `tol` metres for Douglas-Peucker; spikes sharper than
 * 25 degrees with an edge under `spike` metres go, and corners within 6 degrees of straight.
 */
export function cleanRing(ring: Pt[], tol = 0.4, spike = 1.5): Pt[] {
  const closed = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const open = closed ? ring.slice(0, -1) : ring.slice();
  if (open.length < 4) return closed ? ring : [...ring, ring[0]];
  const o = open[0];
  const [mx, my] = mPerDeg(o[1]);
  const m: Pt[] = open.map((p) => [(p[0] - o[0]) * mx, (p[1] - o[1]) * my]);
  // Spikes and near-straight corners.
  const prune = (r: Pt[]) => {
    for (let changed = true; changed && r.length > 4; ) {
      changed = false;
      for (let i = 0; i < r.length && r.length > 4; i++) {
        const a = r[(i - 1 + r.length) % r.length], b = r[i], c = r[(i + 1) % r.length];
        const ang = corner(a, b, c);
        const short = Math.min(Math.hypot(a[0] - b[0], a[1] - b[1]), Math.hypot(c[0] - b[0], c[1] - b[1])) < spike;
        if ((ang < 25 && short) || ang > 174) {
          r.splice(i, 1);
          changed = true;
          i--;
        }
      }
    }
    return r;
  };
  const pruned = prune(m.slice());
  // Douglas-Peucker on the ring split at its first point and the point farthest from it.
  let far = 0;
  for (let i = 1; i < pruned.length; i++) if (Math.hypot(pruned[i][0] - pruned[0][0], pruned[i][1] - pruned[0][1]) > Math.hypot(pruned[far][0] - pruned[0][0], pruned[far][1] - pruned[0][1])) far = i;
  const out = prune([...dp(pruned.slice(0, far + 1), tol).slice(0, -1), ...dp([...pruned.slice(far), pruned[0]], tol).slice(0, -1)]);
  // Keep the original when the cleaning changed the shape too much.
  const a0 = areaOf(m), a1 = areaOf(out);
  if (out.length < 3 || a0 <= 0 || Math.abs(a1 - a0) / a0 > 0.08) return closed ? ring : [...ring, ring[0]];
  const back = out.map(([x, y]) => [o[0] + x / mx, o[1] + y / my] as Pt);
  return [...back, back[0]];
}

/** The same polygon or multipolygon with every ring cleaned. */
export function cleanArea(g: AreaGeom): AreaGeom {
  if (g.type === 'Polygon') return { ...g, coordinates: g.coordinates.map((r) => cleanRing(r as Pt[])) } as AreaGeom;
  return { ...g, coordinates: g.coordinates.map((poly) => poly.map((r) => cleanRing(r as Pt[]))) } as AreaGeom;
}

/** Convex hull (monotone chain), counter-clockwise. */
function hull(points: Pt[]): Pt[] {
  const s = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Pt[] = [];
  for (const q of s) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Pt[] = [];
  for (const q of s.reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/**
 * The cottage's shadow on flat ground for a sun at `azimuth` (degrees from north, where the light comes from) and
 * `altitude`: the hull of the footprint, the eave line and the ridge, each moved away from the sun by its height
 * over the tangent of the altitude. A closed lon/lat ring.
 */
export function cottageShadow(ring: Pt[], eaveM: number, ridgeM: number, azimuth: number, altitude: number): Pt[] {
  const [o, p1, p2, p3] = ring;
  const [mx, my] = mPerDeg(o[1]);
  const t = 1 / Math.tan((altitude * Math.PI) / 180);
  const az = ((azimuth + 180) * Math.PI) / 180;
  const off = (h: number): Pt => [(Math.sin(az) * h * t) / mx, (Math.cos(az) * h * t) / my];
  const mv = (p: Pt, d: Pt): Pt => [p[0] + d[0], p[1] + d[1]];
  const len = (a: Pt, b: Pt) => Math.hypot((b[0] - a[0]) * mx, (b[1] - a[1]) * my);
  const longU = len(o, p1) >= len(o, p3);
  // Ridge ends: the middles of the short sides.
  const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const ends = longU ? [mid(o, p3), mid(p1, p2)] : [mid(o, p1), mid(p3, p2)];
  const corners = [o, p1, p2, p3];
  const pts = [...corners, ...corners.map((c) => mv(c, off(eaveM))), ...ends.map((e) => mv(e, off(ridgeM)))];
  const h = hull(pts);
  return [...h, h[0]];
}

/**
 * A building's shadow on flat ground: the hull of its outline and the outline moved away from the sun by its height
 * over the tangent of the altitude. Approximate for an L or a U (the hull fills the notch), which is enough for a
 * soft shadow. A closed lon/lat ring.
 */
export function buildingShadow(ring: Pt[], heightM: number, azimuth: number, altitude: number): Pt[] {
  const o = ring[0];
  const [mx, my] = mPerDeg(o[1]);
  const t = heightM / Math.tan((altitude * Math.PI) / 180);
  const az = ((azimuth + 180) * Math.PI) / 180;
  const d: Pt = [(Math.sin(az) * t) / mx, (Math.cos(az) * t) / my];
  const h = hull([...ring, ...ring.map((p) => [p[0] + d[0], p[1] + d[1]] as Pt)]);
  return [...h, h[0]];
}
