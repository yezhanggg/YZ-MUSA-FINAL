// Small 2D helpers for the rules lane: item rectangles, wall bodies, door swings and convex overlap tests, in plan
// metres (x right, y down). An item's local frame: origin at its centre, +x along its width, +y toward its front;
// rot turns it clockwise on screen, so local (lx, ly) sits at pos + R(rot)·(lx, ly) with the plain rotation matrix.
import type { Item, Vec2, Wall } from '../model';

export const v = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
export const len = (a: Vec2) => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

/** Rotate a vector by `rot` (clockwise on screen, since y is down). */
export const rotate = (p: Vec2, rot: number): Vec2 => {
  const c = Math.cos(rot), s = Math.sin(rot);
  return { x: c * p.x - s * p.y, y: s * p.x + c * p.y };
};

type Placed = Pick<Item, 'pos' | 'rot' | 'size'>;

/** Plan point of an item-local point. */
export const toWorld = (it: Placed, p: Vec2): Vec2 => add(it.pos, rotate(p, it.rot));
/** Item-local point of a plan point. */
export const toLocal = (it: Placed, p: Vec2): Vec2 => rotate(sub(p, it.pos), -it.rot);
/** The way the item's front faces, unit vector. */
export const frontOf = (it: Pick<Item, 'rot'>): Vec2 => rotate({ x: 0, y: 1 }, it.rot);

/** Corners of a local rectangle [x0..x1] x [y0..y1] of an item, in plan. */
export function localRect(it: Placed, x0: number, y0: number, x1: number, y1: number): Vec2[] {
  return [v(x0, y0), v(x1, y0), v(x1, y1), v(x0, y1)].map((p) => toWorld(it, p));
}

/** The item's footprint, grown (or shrunk, negative) by `grow` on every side. */
export const itemPoly = (it: Placed, grow = 0): Vec2[] => {
  const hw = Math.max(0.001, it.size.w / 2 + grow), hd = Math.max(0.001, it.size.d / 2 + grow);
  return localRect(it, -hw, -hd, hw, hd);
};

export const wallLen = (w: Pick<Wall, 'a' | 'b'>) => dist(w.a, w.b);
export const wallDir = (w: Pick<Wall, 'a' | 'b'>): Vec2 => {
  const L = wallLen(w) || 1;
  return { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
};
/** Left of a→b as seen on screen (walking right, left is up the screen), unit vector. Same as ui/localOps. */
export const wallLeft = (w: Pick<Wall, 'a' | 'b'>): Vec2 => {
  const u = wallDir(w);
  return { x: u.y, y: -u.x };
};
/** Point at distance t from a along the wall's centre line. */
export const wallAt = (w: Pick<Wall, 'a' | 'b'>, t: number): Vec2 => add(w.a, mul(wallDir(w), t));

/** The wall's body between distances t0 and t1 along it (no end caps), grown by `grow` across its thickness. */
export function wallPoly(w: Wall, t0 = 0, t1 = wallLen(w), grow = 0): Vec2[] {
  const n = wallLeft(w);
  const h = w.thickness / 2 + grow;
  const p0 = wallAt(w, t0), p1 = wallAt(w, t1);
  return [add(p0, mul(n, h)), add(p1, mul(n, h)), add(p1, mul(n, -h)), add(p0, mul(n, -h))];
}

/** Distance from p to the segment a-b. */
export function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a);
  const L2 = dot(ab, ab);
  const t = L2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / L2)) : 0;
  return dist(p, add(a, mul(ab, t)));
}

/** Quarter-circle door swing (centre = hinge on the wall face), as a convex polygon. */
export function sectorPoly(c: Vec2, r: number, from: Vec2, to: Vec2, steps = 8): Vec2[] {
  const a0 = Math.atan2(from.y, from.x);
  let a1 = Math.atan2(to.y, to.x);
  let d = a1 - a0;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  a1 = a0 + d;
  const pts = [c];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + (d * i) / steps;
    pts.push(v(c.x + r * Math.cos(a), c.y + r * Math.sin(a)));
  }
  return pts;
}

function project(poly: Vec2[], axis: Vec2): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const p of poly) {
    const d = dot(p, axis);
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  return [lo, hi];
}

/**
 * Do two convex polygons overlap by more than `eps` (metres of penetration)? Separating axis test. Touching faces
 * (a bed against a wall) do not count.
 */
export function overlaps(A: Vec2[], B: Vec2[], eps = 0.01): boolean {
  for (const poly of [A, B]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      const e = sub(q, p);
      const L = len(e);
      if (L < 1e-9) continue;
      const axis = { x: -e.y / L, y: e.x / L };
      const [a0, a1] = project(A, axis);
      const [b0, b1] = project(B, axis);
      if (Math.min(a1, b1) - Math.max(a0, b0) <= eps) return false;
    }
  }
  return true;
}

/** Clip a polygon to x0 <= x <= x1 (Sutherland–Hodgman on two half-planes). */
export function clipX(poly: Vec2[], x0: number, x1: number): Vec2[] {
  const half = (pts: Vec2[], inside: (p: Vec2) => boolean, cut: (p: Vec2, q: Vec2) => Vec2) => {
    const out: Vec2[] = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      const pin = inside(p), qin = inside(q);
      if (pin) out.push(p);
      if (pin !== qin) out.push(cut(p, q));
    }
    return out;
  };
  const at = (x: number) => (p: Vec2, q: Vec2) => {
    const t = (x - p.x) / (q.x - p.x);
    return v(x, p.y + t * (q.y - p.y));
  };
  let out = half(poly, (p) => p.x >= x0, at(x0));
  if (out.length) out = half(out, (p) => p.x <= x1, at(x1));
  return out;
}

/**
 * Free distance in front of an item's local strip: how far +y from `y0` (item-local) the strip x0..x1 stays clear of
 * the obstacles (plan polygons), up to `max`. Infinity when nothing is within `max`.
 */
export function gapAlong(it: Placed, x0: number, x1: number, y0: number, max: number, obstacles: Vec2[][]): number {
  let best = Infinity;
  for (const ob of obstacles) {
    const local = ob.map((p) => toLocal(it, p));
    const c = clipX(local, x0 + 0.005, x1 - 0.005);
    if (c.length < 3) continue;
    let lo = Infinity, hi = -Infinity;
    for (const p of c) {
      lo = Math.min(lo, p.y);
      hi = Math.max(hi, p.y);
    }
    if (hi <= y0 + 0.005 || lo >= y0 + max) continue;
    best = Math.min(best, Math.max(0, lo - y0));
  }
  return best;
}

export const centroidOf = (poly: Vec2[]): Vec2 => mul(poly.reduce((s, p) => add(s, p), v(0, 0)), 1 / Math.max(1, poly.length));

/** Normalise an angle to (-PI, PI]. */
export function normAngle(a: number): number {
  let r = a % (2 * Math.PI);
  if (r <= -Math.PI) r += 2 * Math.PI;
  if (r > Math.PI) r -= 2 * Math.PI;
  return r;
}
