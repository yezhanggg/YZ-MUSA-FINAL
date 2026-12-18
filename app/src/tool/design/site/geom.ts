// Plane geometry for the yard, plan metres. Pure (no three.js); the core helpers come from geometry.ts (D1).
import { closestOnSeg, polyArea, pointInPoly, segIntersect, vAdd, vDist, vLeft, vNorm, vScale, vSub } from '../geometry';
import type { Vec2 } from '../model';
import type { SiteGround } from './model';

export { polyArea, pointInPoly };

/** Area of a ring, m² (either winding). */
export const ringArea = (r: readonly Vec2[]) => Math.abs(polyArea(r));

/** Signed area (> 0: clockwise on screen with y down, i.e. counter-clockwise in maths axes). */
export function signedArea(r: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

export function centroidOf(r: readonly Vec2[]): Vec2 {
  const a = signedArea(r);
  if (Math.abs(a) < 1e-9) {
    const n = Math.max(1, r.length);
    return { x: r.reduce((s, p) => s + p.x, 0) / n, y: r.reduce((s, p) => s + p.y, 0) / n };
  }
  let cx = 0, cy = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    const k = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * k;
    cy += (p.y + q.y) * k;
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

export interface Box2 { minX: number; minY: number; maxX: number; maxY: number }
export function boundsOf(pts: readonly Vec2[]): Box2 {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of pts) {
    b.minX = Math.min(b.minX, p.x);
    b.minY = Math.min(b.minY, p.y);
    b.maxX = Math.max(b.maxX, p.x);
    b.maxY = Math.max(b.maxY, p.y);
  }
  return b;
}

/** A w x d rectangle centred at c, turned by rot (radians, clockwise on screen). Corners in order. */
export function rectRing(c: Vec2, w: number, d: number, rot = 0): Vec2[] {
  const cs = Math.cos(rot), sn = Math.sin(rot);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, y]) => ({ x: c.x + x * cs - y * sn, y: c.y + x * sn + y * cs }));
}

/** Length of a polyline. */
export function lineLength(line: readonly Vec2[]): number {
  let s = 0;
  for (let i = 1; i < line.length; i++) s += vDist(line[i - 1], line[i]);
  return s;
}

/**
 * Outline of a polyline drawn `width` wide (a path): mitred joins (limited), square ends. Open ring, consistent
 * winding. Fewer than 2 distinct points: an empty ring.
 */
export function pathRing(line: readonly Vec2[], width: number): Vec2[] {
  const pts: Vec2[] = [];
  for (const p of line) if (!pts.length || vDist(pts[pts.length - 1], p) > 1e-6) pts.push(p);
  if (pts.length < 2 || !(width > 0)) return [];
  const h = width / 2;
  const left: Vec2[] = [], right: Vec2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const dIn = i > 0 ? vNorm(vSub(pts[i], pts[i - 1])) : null;
    const dOut = i < pts.length - 1 ? vNorm(vSub(pts[i + 1], pts[i])) : null;
    let n: Vec2;
    let k = 1;
    if (dIn && dOut) {
      const nIn = vLeft(dIn), nOut = vLeft(dOut);
      const sum = vAdd(nIn, nOut);
      const len = Math.hypot(sum.x, sum.y);
      if (len < 1e-6) n = nIn;
      else {
        n = vScale(sum, 1 / len);
        const cos = n.x * nIn.x + n.y * nIn.y;
        k = Math.min(4, 1 / Math.max(0.25, cos));
      }
    } else n = vLeft((dIn ?? dOut)!);
    left.push(vAdd(pts[i], vScale(n, h * k)));
    right.push(vSub(pts[i], vScale(n, h * k)));
  }
  return [...left, ...right.reverse()];
}

/** Distance from a point to a polyline (and the closest point). */
export function distToLine(p: Vec2, line: readonly Vec2[]): { dist: number; point: Vec2; seg: number } {
  let best = { dist: Infinity, point: line[0] ?? p, seg: 0 };
  for (let i = 1; i < line.length; i++) {
    const c = closestOnSeg(p, line[i - 1], line[i]);
    if (c.dist < best.dist) best = { dist: c.dist, point: c.point, seg: i - 1 };
  }
  if (line.length === 1) best = { dist: vDist(p, line[0]), point: line[0], seg: 0 };
  return best;
}

/** Distance from a point to a ring's outline. */
export const distToRing = (p: Vec2, ring: readonly Vec2[]) => distToLine(p, ring.length ? [...ring, ring[0]] : []);

/** The parts of segment a→b inside a ring (for setback lines kept inside the lot). */
export function clipSegToRing(a: Vec2, b: Vec2, ring: readonly Vec2[]): [Vec2, Vec2][] {
  const ts = [0, 1];
  for (let i = 0; i < ring.length; i++) {
    const h = segIntersect(a, b, ring[i], ring[(i + 1) % ring.length]);
    if (h && h.t > 1e-9 && h.t < 1 - 1e-9) ts.push(h.t);
  }
  ts.sort((x, y) => x - y);
  const at = (t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const out: [Vec2, Vec2][] = [];
  for (let i = 1; i < ts.length; i++) {
    if (ts[i] - ts[i - 1] < 1e-6) continue;
    if (pointInPoly(at((ts[i] + ts[i - 1]) / 2), ring as Vec2[])) out.push([at(ts[i - 1]), at(ts[i])]);
  }
  return out;
}

/** Segment a→b moved `d` toward the inside of a ring (the side the ring's interior is on). */
export function offsetInward(a: Vec2, b: Vec2, d: number, ring: readonly Vec2[]): [Vec2, Vec2] {
  const n = vLeft(vNorm(vSub(b, a)));
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const probe = vAdd(mid, vScale(n, 0.05));
  const s = pointInPoly(probe, ring as Vec2[]) ? 1 : -1;
  const o = vScale(n, s * d);
  return [vAdd(a, o), vAdd(b, o)];
}

/** Ground height at a plan point (bilinear; 0 off the grid or with no grid). */
export function groundAt(g: SiteGround | null | undefined, x: number, y: number): number {
  if (!g || g.nx < 2 || g.ny < 2) return 0;
  const fx = Math.max(0, Math.min(g.nx - 1.000001, (x - g.x0) / g.step));
  const fy = Math.max(0, Math.min(g.ny - 1.000001, (y - g.y0) / g.step));
  const i = Math.floor(fx), j = Math.floor(fy);
  const tx = fx - i, ty = fy - j;
  const z = (ii: number, jj: number) => g.z[jj * g.nx + ii];
  return (z(i, j) * (1 - tx) + z(i + 1, j) * tx) * (1 - ty) + (z(i, j + 1) * (1 - tx) + z(i + 1, j + 1) * tx) * ty;
}

/** Union area of rings on a grid (overlaps counted once), m². `cell` metres. Cheap and robust for coverage sums. */
export function unionArea(rings: readonly (readonly Vec2[])[], cell = 0.1, clip?: readonly Vec2[]): number {
  const rs = rings.filter((r) => r.length >= 3);
  if (!rs.length) return 0;
  const b = boundsOf(rs.flat());
  const nx = Math.ceil((b.maxX - b.minX) / cell), ny = Math.ceil((b.maxY - b.minY) / cell);
  if (nx * ny > 4e6) return rs.reduce((s, r) => s + ringArea(r), 0);
  let n = 0;
  // Scanline per row: mark spans inside any ring.
  const row = new Uint8Array(nx);
  for (let j = 0; j < ny; j++) {
    row.fill(0);
    const y = b.minY + (j + 0.5) * cell;
    for (const r of rs) {
      const xs: number[] = [];
      for (let i = 0; i < r.length; i++) {
        const p = r[i], q = r[(i + 1) % r.length];
        if ((p.y <= y && q.y > y) || (q.y <= y && p.y > y)) xs.push(p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x));
      }
      xs.sort((u, v) => u - v);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] - b.minX) / cell - 0.5)), i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - b.minX) / cell - 0.5));
        for (let i = i0; i <= i1; i++) row[i] = 1;
      }
    }
    for (let i = 0; i < nx; i++) {
      if (!row[i]) continue;
      if (clip && !pointInPoly({ x: b.minX + (i + 0.5) * cell, y }, clip as Vec2[])) continue;
      n++;
    }
  }
  return n * cell * cell;
}

/** Snap a value to a step. */
export const snap = (v: number, step: number) => (step > 0 ? Math.round(v / step) * step : v);
export const snapPt = (p: Vec2, step: number): Vec2 => ({ x: snap(p.x, step), y: snap(p.y, step) });

/**
 * Contour segments of a ground grid every `interval` metres (marching squares; each segment is one cell's crossing).
 * Returned with their level so the caller can draw every fifth heavier.
 */
export function contours(g: SiteGround | null | undefined, interval = 0.5): { level: number; a: Vec2; b: Vec2 }[] {
  if (!g || g.nx < 2 || g.ny < 2 || !(interval > 0)) return [];
  let lo = Infinity, hi = -Infinity;
  for (const z of g.z) {
    lo = Math.min(lo, z);
    hi = Math.max(hi, z);
  }
  if (!(hi - lo >= interval * 0.5)) return [];
  const out: { level: number; a: Vec2; b: Vec2 }[] = [];
  const Z = (i: number, j: number) => g.z[j * g.nx + i];
  const P = (i: number, j: number): Vec2 => ({ x: g.x0 + i * g.step, y: g.y0 + j * g.step });
  for (let lv = Math.ceil(lo / interval) * interval; lv <= hi; lv += interval) {
    const level = Math.round(lv * 1000) / 1000;
    for (let j = 0; j < g.ny - 1; j++)
      for (let i = 0; i < g.nx - 1; i++) {
        const c = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]] as const;
        const z = c.map(([a, b]) => Z(a, b) + 1e-7);
        const hits: Vec2[] = [];
        for (let k = 0; k < 4; k++) {
          const z0 = z[k], z1 = z[(k + 1) % 4];
          if ((z0 < level) === (z1 < level)) continue;
          const t = (level - z0) / (z1 - z0);
          const p0 = P(...c[k]), p1 = P(...c[(k + 1) % 4]);
          hits.push({ x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t });
        }
        if (hits.length === 2) out.push({ level, a: hits[0], b: hits[1] });
        else if (hits.length === 4) out.push({ level, a: hits[0], b: hits[1] }, { level, a: hits[2], b: hits[3] });
      }
  }
  return out;
}
