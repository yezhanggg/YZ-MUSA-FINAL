// Design Studio geometry. Pure functions over the DesignDoc: no React, no THREE, no store.
//
// Conventions (model.ts): metres; plan x to the right, y DOWN the screen.
// - A wall's LEFT side is screen-left of a→b, i.e. the normal (dir.y, -dir.x). blankDoc's exterior walls run
//   clockwise on screen, so their left side is the OUTSIDE and their right side faces the rooms.
// - Item rotation `rot` is clockwise on screen: a local point (lx, ly) sits at pos + R(rot)·(lx, ly) with
//   R = [[cos, -sin], [sin, cos]]. Local +y is the item's front.
// - Polygons are plain point arrays, not closed (the first point is not repeated).
// - Functions that take a doc + level only look at that level. Results that depend only on `doc.walls` are cached
//   on the walls array (docs are immutable, ops keep the array when walls do not change), so views can call them
//   every render.
import type { DesignDoc, Id, Item, Opening, Room, Size3, Vec2, Wall } from './model';

export type Poly = Vec2[];
export interface Bounds { minX: number; minY: number; maxX: number; maxY: number }
export type Seg = [Vec2, Vec2];

export const EPS = 1e-9;
/** Wall endpoints closer than this are one joint (metres). */
export const JOIN_TOL = 0.02;
/** Shortest wall the ops create. */
export const MIN_WALL = 0.1;
/** Gap kept between an opening and a wall end, a joining wall or another opening. */
export const OPENING_GAP = 0.05;
/** A mitre corner further than this × half-thickness from its joint is cut square instead (very sharp angles). */
export const MITER_LIMIT = 4;
/** Default floor-to-ceiling height when a doc is not at hand. */
export const DEFAULT_CEILING = 2.74;
/** Header kept above every opening (metres). */
export const MIN_HEADER = 0.05;

// ------------------------------------------------------------------ vectors
export const vec = (x: number, y: number): Vec2 => ({ x, y });
export const vAdd = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const vSub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const vScale = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const vDot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
/** z of the 3D cross product. */
export const vCross = (a: Vec2, b: Vec2) => a.x * b.y - a.y * b.x;
export const vLen = (a: Vec2) => Math.hypot(a.x, a.y);
export const vDist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
export const vDist2 = (a: Vec2, b: Vec2) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
export const vLerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const vMid = (a: Vec2, b: Vec2): Vec2 => vLerp(a, b, 0.5);
export const vEq = (a: Vec2, b: Vec2, tol = 1e-6) => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol;
/** Unit vector (zero stays zero). */
export function vNorm(a: Vec2): Vec2 {
  const l = Math.hypot(a.x, a.y);
  return l < EPS ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
}
/** Rotate by `ang` radians, clockwise on screen (plan y is down). */
export function vRot(a: Vec2, ang: number): Vec2 {
  const c = Math.cos(ang), s = Math.sin(ang);
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
}
/** Screen-left perpendicular of a direction (same length). */
export const vLeft = (a: Vec2): Vec2 => ({ x: a.y, y: -a.x });
/** Normalise an angle to [-π, π). */
export function normAngle(a: number): number {
  const t = 2 * Math.PI;
  const r = ((((a + Math.PI) % t) + t) % t) - Math.PI;
  return Math.abs(r) < 1e-12 ? 0 : r;
}
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const clean = (v: number) => Math.round(v * 1e9) / 1e9;

// ------------------------------------------------------------------ lines and segments
/** Closest point on segment a-b. `u` is the 0..1 parameter, `dist` the distance from p. */
export function closestOnSeg(p: Vec2, a: Vec2, b: Vec2): { point: Vec2; u: number; dist: number } {
  const ab = vSub(b, a);
  const l2 = vDot(ab, ab);
  const u = l2 < EPS ? 0 : clamp(vDot(vSub(p, a), ab) / l2, 0, 1);
  const point = vAdd(a, vScale(ab, u));
  return { point, u, dist: vDist(p, point) };
}

/** Intersection of the infinite lines p + t·r and q + u·s (null when parallel). */
export function lineIntersect(p: Vec2, r: Vec2, q: Vec2, s: Vec2): { point: Vec2; t: number; u: number } | null {
  const den = vCross(r, s);
  if (Math.abs(den) < 1e-12 * Math.max(1, vLen(r) * vLen(s))) return null;
  const qp = vSub(q, p);
  const t = vCross(qp, s) / den;
  const u = vCross(qp, r) / den;
  return { point: vAdd(p, vScale(r, t)), t, u };
}

/** Intersection of segments a1-a2 and b1-b2 (params t, u in 0..1), or null. */
export function segIntersect(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2, eps = 1e-9): { point: Vec2; t: number; u: number } | null {
  const hit = lineIntersect(a1, vSub(a2, a1), b1, vSub(b2, b1));
  if (!hit || hit.t < -eps || hit.t > 1 + eps || hit.u < -eps || hit.u > 1 + eps) return null;
  return hit;
}

// ------------------------------------------------------------------ polygons
/** Signed shoelace area (positive for the room faces planFaces returns). */
export function polyArea(poly: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}
export function polyPerimeter(poly: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0, n = poly.length; i < n; i++) s += vDist(poly[i], poly[(i + 1) % n]);
  return s;
}
/** Area centroid (falls back to the vertex mean for degenerate polygons). */
export function polyCentroid(poly: readonly Vec2[]): Vec2 {
  const n = poly.length;
  if (!n) return { x: 0, y: 0 };
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    const k = p.x * q.y - q.x * p.y;
    a += k; cx += (p.x + q.x) * k; cy += (p.y + q.y) * k;
  }
  if (Math.abs(a) < 1e-12) {
    const s = poly.reduce((m, p) => vAdd(m, p), { x: 0, y: 0 });
    return vScale(s, 1 / n);
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}
/** Even-odd point in polygon (points exactly on an edge may go either way). */
export function pointInPoly(p: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
export function polyBounds(poly: readonly Vec2[]): Bounds {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}
export const boundsCenter = (b: Bounds): Vec2 => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });
export const boundsUnion = (a: Bounds, b: Bounds): Bounds => ({
  minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY),
});

/** Sutherland–Hodgman clip: keep the part of `poly` where n·p ≤ c. */
export function clipPolyHalfPlane(poly: readonly Vec2[], n: Vec2, c: number): Poly {
  const out: Poly = [];
  const m = poly.length;
  for (let i = 0; i < m; i++) {
    const p = poly[i], q = poly[(i + 1) % m];
    const dp = vDot(n, p) - c, dq = vDot(n, q) - c;
    const pin = dp <= 1e-12, qin = dq <= 1e-12;
    if (pin) out.push(p);
    if (pin !== qin) {
      const t = dp / (dp - dq);
      out.push(vLerp(p, q, t));
    }
  }
  return dedupe(out);
}

/** Drop consecutive duplicate points (and a closing duplicate). */
export function dedupe(poly: readonly Vec2[], tol = 1e-7): Poly {
  const out: Poly = [];
  for (const p of poly) if (!out.length || !vEq(out[out.length - 1], p, tol)) out.push(p);
  while (out.length > 1 && vEq(out[0], out[out.length - 1], tol)) out.pop();
  return out;
}

/** Drop vertices that sit on a straight line between their neighbours. */
export function dropCollinear(poly: readonly Vec2[], tol = 1e-7): Poly {
  let pts = dedupe(poly);
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + pts.length - 1) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const ab = vSub(b, a), bc = vSub(c, b);
      if (Math.abs(vCross(ab, bc)) <= tol * Math.max(vLen(ab), vLen(bc), 1e-9) && vDot(ab, bc) >= 0) {
        pts = pts.filter((_, k) => k !== i);
        changed = true;
        break;
      }
    }
  }
  return pts;
}

/** A point well inside the polygon (and outside its holes): the centroid if it is inside, else the middle of the
 *  widest horizontal run. Good for room labels. */
export function polyInteriorPoint(poly: readonly Vec2[], holes: readonly (readonly Vec2[])[] = []): Vec2 {
  const inside = (p: Vec2) => pointInPoly(p, poly) && !holes.some((h) => pointInPoly(p, h));
  const c = polyCentroid(poly);
  if (poly.length >= 3 && inside(c)) return c;
  const b = polyBounds(poly);
  let best: { p: Vec2; w: number } | null = null;
  for (const f of [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9]) {
    const y = b.minY + (b.maxY - b.minY) * f;
    const xs: number[] = [];
    for (const ring of [poly, ...holes]) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const p = ring[i], q = ring[j];
        if (p.y > y !== q.y > y) xs.push(((q.x - p.x) * (y - p.y)) / (q.y - p.y) + p.x);
      }
    }
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const w = xs[k + 1] - xs[k];
      if (!best || w > best.w) best = { p: { x: (xs[k] + xs[k + 1]) / 2, y }, w };
    }
    if (best && best.w > 0) break;
  }
  return best?.p ?? c;
}

/** Penetration depth of two CONVEX polygons (separating axis test). 0 when they are apart or only touch. */
export function overlapDepth(a: readonly Vec2[], b: readonly Vec2[]): number {
  if (a.length < 2 || b.length < 2) return 0;
  let depth = Infinity;
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const e = vSub(poly[(i + 1) % poly.length], poly[i]);
      const ax = vNorm(vLeft(e));
      if (ax.x === 0 && ax.y === 0) continue;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const p of a) { const d = vDot(p, ax); if (d < a0) a0 = d; if (d > a1) a1 = d; }
      for (const p of b) { const d = vDot(p, ax); if (d < b0) b0 = d; if (d > b1) b1 = d; }
      const o = Math.min(a1, b1) - Math.max(a0, b0);
      if (o <= 0) return 0;
      if (o < depth) depth = o;
    }
  }
  return depth === Infinity ? 0 : depth;
}

/**
 * Outline edges of a set of polygons that touch along edges (wall pieces): every edge piece shared by two polygons
 * cancels, what is left is the boundary of their union. Plan view strokes these over the poché fill so joins
 * show no seams.
 */
export function boundaryEdges(polys: readonly (readonly Vec2[])[], eps = 1e-4): Seg[] {
  const edges: Seg[] = [];
  for (const p of polys) for (let i = 0; i < p.length; i++) edges.push([p[i], p[(i + 1) % p.length]]);
  const verts: Vec2[] = polys.flat();
  const q = (v: number) => Math.round(v / eps);
  const key = (a: Vec2, b: Vec2) => {
    const ka = `${q(a.x)},${q(a.y)}`, kb = `${q(b.x)},${q(b.y)}`;
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
  };
  const count = new Map<string, { n: number; seg: Seg }>();
  for (const [a, b] of edges) {
    const ab = vSub(b, a);
    const l = vLen(ab);
    if (l < eps) continue;
    const ts = [0, 1];
    for (const v of verts) {
      const c = closestOnSeg(v, a, b);
      if (c.dist < eps && c.u * l > eps && (1 - c.u) * l > eps) ts.push(c.u);
    }
    ts.sort((m, n) => m - n);
    for (let i = 0; i + 1 < ts.length; i++) {
      if ((ts[i + 1] - ts[i]) * l < eps) continue;
      const p0 = vLerp(a, b, ts[i]), p1 = vLerp(a, b, ts[i + 1]);
      const k = key(p0, p1);
      const hit = count.get(k);
      if (hit) hit.n++;
      else count.set(k, { n: 1, seg: [p0, p1] });
    }
  }
  return [...count.values()].filter((x) => x.n === 1).map((x) => x.seg);
}

// ------------------------------------------------------------------ walls: basics
export const wallVec = (w: Pick<Wall, 'a' | 'b'>) => vSub(w.b, w.a);
export const wallLength = (w: Pick<Wall, 'a' | 'b'>) => vDist(w.a, w.b);
/** Unit direction a→b. */
export const wallDir = (w: Pick<Wall, 'a' | 'b'>) => vNorm(wallVec(w));
/** Unit normal on the wall's LEFT side (screen-left of a→b). */
export const wallNormal = (w: Pick<Wall, 'a' | 'b'>) => vLeft(wallDir(w));
/** Point at distance t from a along the centre line. */
export const wallPoint = (w: Pick<Wall, 'a' | 'b'>, t: number) => vAdd(w.a, vScale(wallDir(w), t));
/** Distance along the wall (from a) of p's projection onto the infinite centre line. */
export const wallParam = (w: Pick<Wall, 'a' | 'b'>, p: Vec2) => vDot(vSub(p, w.a), wallDir(w));
/** Which side of the centre line p is on. */
export const wallSide = (w: Pick<Wall, 'a' | 'b'>, p: Vec2): 'left' | 'right' =>
  vDot(vSub(p, w.a), wallNormal(w)) >= 0 ? 'left' : 'right';
export const wallHeight = (doc: Pick<DesignDoc, 'footprint'> | null | undefined, w: Pick<Wall, 'height'>) =>
  w.height ?? doc?.footprint.ceiling ?? DEFAULT_CEILING;
export const wallsOn = (doc: Pick<DesignDoc, 'walls'>, level: number) => doc.walls.filter((w) => w.level === level);

// ------------------------------------------------------------------ walls: joints
export interface WallEndRef { wallId: Id; end: 'a' | 'b' }
export interface WallJoin {
  /** Joint position (mean of the merged endpoints). */
  p: Vec2;
  level: number;
  /** Wall ends that meet here (1 = free end; 2 = L or straight; 3+ = star). */
  ends: WallEndRef[];
  /** Walls whose INSIDE passes through this joint: T joins (t = distance from that wall's a). */
  through: { wallId: Id; t: number }[];
}

const joinCache = new WeakMap<readonly Wall[], WallJoin[]>();

/** Joints of a wall set: endpoints within `tol` merge into one joint; joints on another wall's inside are T joins.
 *  Walls on different levels never join. */
export function wallJoins(walls: readonly Wall[], tol = JOIN_TOL): WallJoin[] {
  if (tol === JOIN_TOL) {
    const hit = joinCache.get(walls);
    if (hit) return hit;
  }
  const ws = walls.filter((w) => wallLength(w) > tol);
  const pts = ws.flatMap((w) => [w.a, w.b]);
  const parent = pts.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      if (ws[i >> 1].level !== ws[j >> 1].level) continue;
      if (vDist(pts[i], pts[j]) <= tol) {
        const a = find(i), b = find(j);
        if (a !== b) parent[b] = a;
      }
    }
  }
  const groups = new Map<number, number[]>();
  pts.forEach((_, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(i);
    else groups.set(r, [i]);
  });
  const out: WallJoin[] = [];
  for (const idx of groups.values()) {
    const p = vScale(idx.reduce((s, i) => vAdd(s, pts[i]), { x: 0, y: 0 }), 1 / idx.length);
    const level = ws[idx[0] >> 1].level;
    const ends: WallEndRef[] = idx.map((i) => ({ wallId: ws[i >> 1].id, end: i & 1 ? 'b' : 'a' }));
    const own = new Set(ends.map((e) => e.wallId));
    const through: WallJoin['through'] = [];
    for (const w of ws) {
      if (w.level !== level || own.has(w.id)) continue;
      const L = wallLength(w);
      const c = closestOnSeg(p, w.a, w.b);
      const t = c.u * L;
      if (c.dist <= tol && t > tol && t < L - tol) through.push({ wallId: w.id, t });
    }
    out.push({ p, level, ends, through });
  }
  if (tol === JOIN_TOL) joinCache.set(walls, out);
  return out;
}

/** Lookup `${wallId}:${end}` → joint. */
export function joinIndex(joins: readonly WallJoin[]): Map<string, WallJoin> {
  const m = new Map<string, WallJoin>();
  for (const j of joins) for (const e of j.ends) m.set(`${e.wallId}:${e.end}`, j);
  return m;
}

/** Walls whose end touches this wall's end (L/straight/star joins), per end. */
export function wallNeighbours(walls: readonly Wall[], wallId: Id, tol = JOIN_TOL): { a: WallEndRef[]; b: WallEndRef[] } {
  const idx = joinIndex(wallJoins(walls, tol));
  const of = (end: 'a' | 'b') => (idx.get(`${wallId}:${end}`)?.ends ?? []).filter((e) => e.wallId !== wallId);
  return { a: of('a'), b: of('b') };
}

/** Walls that end ON this wall's inside (T stems), with the distance from this wall's a. */
export function wallStems(walls: readonly Wall[], wallId: Id, tol = JOIN_TOL): { stem: WallEndRef; t: number }[] {
  const out: { stem: WallEndRef; t: number }[] = [];
  for (const j of wallJoins(walls, tol)) {
    const th = j.through.find((x) => x.wallId === wallId);
    if (th) for (const e of j.ends) out.push({ stem: e, t: th.t });
  }
  return out;
}

/**
 * Clean up a wall set: endpoints within `tol` move to their joint; an endpoint near another wall's inside moves
 * onto that wall's centre line (T join). Walls that do not change keep their object identity.
 */
export function snapWalls(walls: readonly Wall[], tol = JOIN_TOL): Wall[] {
  const moved = new Map<string, Vec2>();
  for (const j of wallJoins(walls, tol)) {
    let p = j.p;
    if (j.through.length) {
      const w = walls.find((x) => x.id === j.through[0].wallId)!;
      p = closestOnSeg(p, w.a, w.b).point;
    }
    for (const e of j.ends) moved.set(`${e.wallId}:${e.end}`, p);
  }
  const pick = (m: Vec2 | undefined, p: Vec2) => (m && !vEq(m, p, 0) ? { x: m.x, y: m.y } : p);
  return walls.map((w) => {
    const a = pick(moved.get(`${w.id}:a`), w.a), b = pick(moved.get(`${w.id}:b`), w.b);
    return a === w.a && b === w.b ? w : { ...w, a, b };
  });
}

// ------------------------------------------------------------------ walls: outlines with mitred joins
export interface WallOutline {
  wallId: Id;
  /** Plan outline: mitred at L / straight / star joins, cut flat at T joins, square at free ends. */
  poly: Poly;
  /** Left face (screen-left of a→b), from the a end to the b end. */
  left: Seg;
  right: Seg;
  /** Where each face starts and ends, as distance along the wall from a (can be < 0 or > length at outer corners). */
  leftSpan: [number, number];
  rightSpan: [number, number];
}

const outlineCache = new WeakMap<readonly Wall[], Map<Id, WallOutline>>();

/**
 * Outlines of every wall (all levels), ready for plan poché and 3D extrusion. Neighbouring outlines share their
 * join edges exactly, so they tile with no gaps or overlaps at L, straight and star joins; a T stem stops at the
 * face of the wall it meets.
 */
export function wallOutlines(walls: readonly Wall[], tol = JOIN_TOL): Map<Id, WallOutline> {
  if (tol === JOIN_TOL) {
    const hit = outlineCache.get(walls);
    if (hit) return hit;
  }
  const byId = new Map(walls.map((w) => [w.id, w] as const));
  type C = { aL: Vec2; aR: Vec2; bL: Vec2; bR: Vec2; aTip?: Vec2; bTip?: Vec2 };
  const cs = new Map<Id, C>();
  for (const w of walls) {
    if (wallLength(w) <= tol) continue;
    const n = vScale(wallNormal(w), w.thickness / 2);
    cs.set(w.id, { aL: vAdd(w.a, n), aR: vSub(w.a, n), bL: vAdd(w.b, n), bR: vSub(w.b, n) });
  }
  // Outgoing direction from the joint, the "+m" normal (CCW-perp of the outgoing direction) and half thickness.
  const endInfo = (e: WallEndRef) => {
    const w = byId.get(e.wallId)!;
    const d = wallDir(w);
    const u = e.end === 'a' ? d : vScale(d, -1);
    return { w, e, u, m: { x: -u.y, y: u.x }, h: w.thickness / 2, at: e.end === 'a' ? w.a : w.b, ang: Math.atan2(u.y, u.x) };
  };
  // +m side of an end is the wall's right side at end a, its left side at end b.
  const setPlus = (c: C, end: 'a' | 'b', p: Vec2) => (end === 'a' ? (c.aR = p) : (c.bL = p));
  const setMinus = (c: C, end: 'a' | 'b', p: Vec2) => (end === 'a' ? (c.aL = p) : (c.bR = p));

  for (const j of wallJoins(walls, tol)) {
    const ends = j.ends.filter((e) => cs.has(e.wallId)).map(endInfo);
    if (!ends.length) continue;
    if (j.through.length) {
      // T join: each stem end is cut flat at the face of the wall it runs into.
      for (const s of ends) {
        const T = j.through.map((x) => byId.get(x.wallId)!).find((t) => Math.abs(vCross(wallDir(t), s.u)) > 0.17);
        if (!T) continue;
        const nT = wallNormal(T);
        const side = vDot(nT, s.u) >= 0 ? 1 : -1;
        const faceP = vAdd(T.a, vScale(nT, (side * T.thickness) / 2));
        const dT = wallDir(T);
        const cp = lineIntersect(vAdd(s.at, vScale(s.m, s.h)), s.u, faceP, dT);
        const cm = lineIntersect(vSub(s.at, vScale(s.m, s.h)), s.u, faceP, dT);
        if (!cp || !cm) continue;
        const lim = MITER_LIMIT * Math.max(s.h, T.thickness / 2) + T.thickness;
        if (vDist(cp.point, s.at) > lim || vDist(cm.point, s.at) > lim) continue;
        const c = cs.get(s.w.id)!;
        setPlus(c, s.e.end, cp.point);
        setMinus(c, s.e.end, cm.point);
      }
      continue;
    }
    if (ends.length < 2) continue;
    ends.sort((p, q) => p.ang - q.ang);
    for (let i = 0; i < ends.length; i++) {
      const A = ends[i], B = ends[(i + 1) % ends.length];
      // Corner between A's +m edge and B's -m edge (B is the next wall counter-clockwise in angle order).
      const pa = vAdd(A.at, vScale(A.m, A.h));
      const pb = vSub(B.at, vScale(B.m, B.h));
      const hit = lineIntersect(pa, A.u, pb, B.u);
      const lim = MITER_LIMIT * Math.max(A.h, B.h);
      const ok = hit && vDist(hit.point, j.p) <= lim;
      setPlus(cs.get(A.w.id)!, A.e.end, ok ? hit.point : pa);
      setMinus(cs.get(B.w.id)!, B.e.end, ok ? hit.point : pb);
    }
    for (const s of ends) {
      const c = cs.get(s.w.id)!;
      if (s.e.end === 'a') c.aTip = j.p;
      else c.bTip = j.p;
    }
  }

  const out = new Map<Id, WallOutline>();
  for (const w of walls) {
    let c = cs.get(w.id);
    if (!c) continue;
    const span = (p: Vec2) => wallParam(w, p);
    let leftSpan: [number, number] = [span(c.aL), span(c.bL)];
    let rightSpan: [number, number] = [span(c.aR), span(c.bR)];
    if (leftSpan[1] - leftSpan[0] < 1e-6 || rightSpan[1] - rightSpan[0] < 1e-6) {
      // Joints too close together for mitres (very short wall): plain rectangle.
      const n = vScale(wallNormal(w), w.thickness / 2);
      c = { aL: vAdd(w.a, n), aR: vSub(w.a, n), bL: vAdd(w.b, n), bR: vSub(w.b, n) };
      leftSpan = [0, wallLength(w)];
      rightSpan = [0, wallLength(w)];
    }
    const poly = dedupe([c.aL, c.bL, ...(c.bTip ? [c.bTip] : []), c.bR, c.aR, ...(c.aTip ? [c.aTip] : [])]);
    out.set(w.id, { wallId: w.id, poly, left: [c.aL, c.bL], right: [c.aR, c.bR], leftSpan, rightSpan });
  }
  if (tol === JOIN_TOL) outlineCache.set(walls, out);
  return out;
}

/** Outline of one wall in the context of its doc (cached). */
export const wallOutline = (doc: Pick<DesignDoc, 'walls'>, wallId: Id) => wallOutlines(doc.walls).get(wallId);

/** Plain rectangle outline (no joins). */
export function wallRect(w: Pick<Wall, 'a' | 'b' | 'thickness'>): Poly {
  const n = vScale(wallNormal(w), w.thickness / 2);
  return [vAdd(w.a, n), vAdd(w.b, n), vSub(w.b, n), vSub(w.a, n)];
}

export interface WallFaceLine {
  side: 'left' | 'right';
  a: Vec2;
  b: Vec2;
  /** Unit normal pointing AWAY from the wall on this side. */
  n: Vec2;
}
/** The two face lines of a wall (trimmed by its joins when an outline is given). */
export function wallFaceLines(w: Wall, outline?: WallOutline): WallFaceLine[] {
  const n = wallNormal(w);
  const h = vScale(n, w.thickness / 2);
  const left: Seg = outline?.left ?? [vAdd(w.a, h), vAdd(w.b, h)];
  const right: Seg = outline?.right ?? [vSub(w.a, h), vSub(w.b, h)];
  return [
    { side: 'left', a: left[0], b: left[1], n },
    { side: 'right', a: right[0], b: right[1], n: vScale(n, -1) },
  ];
}

// ------------------------------------------------------------------ openings on walls
export const openingSpan = (o: Pick<Opening, 't' | 'width'>): [number, number] => [o.t - o.width / 2, o.t + o.width / 2];
/** Centre of the opening on the wall's centre line. */
export const openingPoint = (w: Pick<Wall, 'a' | 'b'>, o: Pick<Opening, 't'>) => wallPoint(w, o.t);
/** The opening's two ends on the centre line (a side first). */
export function openingEnds(w: Pick<Wall, 'a' | 'b'>, o: Pick<Opening, 't' | 'width'>): Seg {
  const [t0, t1] = openingSpan(o);
  return [wallPoint(w, t0), wallPoint(w, t1)];
}
/** The opening's rectangle in plan (through the full wall thickness). */
export function openingRect(w: Pick<Wall, 'a' | 'b' | 'thickness'>, o: Pick<Opening, 't' | 'width'>): Poly {
  const [p0, p1] = openingEnds(w, o);
  return wallRect({ a: p0, b: p1, thickness: w.thickness });
}

/** The part of the wall where openings can go: between its inner face ends, `gap` away from them. */
export function wallFreeSpan(doc: Pick<DesignDoc, 'walls'>, w: Wall, gap = OPENING_GAP): [number, number] {
  const L = wallLength(w);
  const o = wallOutlines(doc.walls).get(w.id);
  const s0 = Math.max(0, o ? Math.max(o.leftSpan[0], o.rightSpan[0]) : 0);
  const s1 = Math.min(L, o ? Math.min(o.leftSpan[1], o.rightSpan[1]) : L);
  return [s0 + gap, s1 - gap];
}

/** Spans along the wall that openings must keep clear of: T stems, crossing walls, other openings (`ignore` skipped). */
export function wallObstacles(doc: Pick<DesignDoc, 'walls' | 'openings'>, w: Wall, opts: { ignore?: Id; gap?: number } = {}): [number, number][] {
  const gap = opts.gap ?? OPENING_GAP;
  const out: [number, number][] = [];
  const d = wallDir(w);
  const L = wallLength(w);
  const byId = new Map(doc.walls.map((x) => [x.id, x] as const));
  const ext = (other: Wall) => other.thickness / 2 / Math.max(0.2, Math.abs(vCross(d, wallDir(other))));
  for (const s of wallStems(doc.walls, w.id)) {
    const other = byId.get(s.stem.wallId);
    if (other) out.push([s.t - ext(other) - gap, s.t + ext(other) + gap]);
  }
  for (const other of doc.walls) {
    if (other.id === w.id || other.level !== w.level) continue;
    const hit = segIntersect(w.a, w.b, other.a, other.b);
    if (!hit) continue;
    const t = hit.t * L;
    const lo = hit.u * wallLength(other);
    // Crossings only (ends and T joins are handled by the outline and the stems).
    if (t <= JOIN_TOL || t >= L - JOIN_TOL || lo <= JOIN_TOL || lo >= wallLength(other) - JOIN_TOL) continue;
    out.push([t - ext(other) - gap, t + ext(other) + gap]);
  }
  for (const o of doc.openings) {
    if (o.wallId !== w.id || o.id === opts.ignore) continue;
    const [t0, t1] = openingSpan(o);
    out.push([t0 - gap, t1 + gap]);
  }
  return out.sort((p, q) => p[0] - q[0]);
}

/** Free intervals of the wall (for openings of any width), after obstacles. */
export function wallFreeIntervals(doc: Pick<DesignDoc, 'walls' | 'openings'>, w: Wall, opts: { ignore?: Id; gap?: number } = {}): [number, number][] {
  const [s0, s1] = wallFreeSpan(doc, w, opts.gap ?? OPENING_GAP);
  let free: [number, number][] = s1 > s0 ? [[s0, s1]] : [];
  for (const [o0, o1] of wallObstacles(doc, w, opts)) {
    const next: [number, number][] = [];
    for (const [f0, f1] of free) {
      if (o1 <= f0 || o0 >= f1) next.push([f0, f1]);
      else {
        if (o0 > f0) next.push([f0, o0]);
        if (o1 < f1) next.push([o1, f1]);
      }
    }
    free = next;
  }
  return free;
}

/**
 * Where an opening of `width` centred near `t` can sit on the wall: inside the free span, clear of T joins and
 * other openings (by `gap`). Returns the nearest valid centre, or null when it does not fit anywhere on the wall.
 */
export function fitOpening(
  doc: Pick<DesignDoc, 'walls' | 'openings'>,
  w: Wall,
  t: number,
  width: number,
  opts: { ignore?: Id; gap?: number } = {},
): number | null {
  let best: number | null = null;
  for (const [f0, f1] of wallFreeIntervals(doc, w, opts)) {
    if (f1 - f0 + 1e-9 < width) continue;
    const c = clamp(t, f0 + width / 2, Math.max(f0 + width / 2, f1 - width / 2));
    if (best === null || Math.abs(c - t) < Math.abs(best - t)) best = c;
  }
  return best === null ? null : clean(best);
}

/** Widest opening the wall can take anywhere (0 if none). */
export function maxOpeningWidth(doc: Pick<DesignDoc, 'walls' | 'openings'>, w: Wall, opts: { ignore?: Id; gap?: number } = {}): number {
  return wallFreeIntervals(doc, w, opts).reduce((m, [a, b]) => Math.max(m, b - a), 0);
}

/** Keep sill and height inside the wall: sill ≥ 0, top ≤ wall height − MIN_HEADER. Doors keep sill 0. */
export function clampOpeningHeight(o: Pick<Opening, 'kind' | 'sill' | 'height'>, wallH: number): { sill: number; height: number } {
  const top = Math.max(0.3, wallH - MIN_HEADER);
  const sill = o.kind === 'door' ? 0 : clamp(Number.isFinite(o.sill) ? o.sill : 0, 0, top - 0.2);
  const height = clamp(Number.isFinite(o.height) ? o.height : top - sill, 0.2, top - sill);
  return { sill: clean(sill), height: clean(height) };
}

/**
 * Best wall for an opening dropped at `p`: the nearest wall on the level within `maxDist` (centre-line distance)
 * where it fits, with the fitted centre `t`. Used by drag-and-drop of doors/windows and by moveOpening hops.
 */
export function openingTarget(
  doc: Pick<DesignDoc, 'walls' | 'openings'>,
  p: Vec2,
  width: number,
  opts: { level?: number; maxDist?: number; ignore?: Id; only?: Id } = {},
): { wall: Wall; t: number; dist: number } | null {
  const level = opts.level ?? 0;
  const maxDist = opts.maxDist ?? 0.75;
  const cands = doc.walls
    .filter((w) => w.level === level && (!opts.only || w.id === opts.only) && wallLength(w) > MIN_WALL / 2)
    .map((w) => ({ w, c: closestOnSeg(p, w.a, w.b) }))
    .filter((x) => x.c.dist <= maxDist)
    .sort((m, n) => m.c.dist - n.c.dist);
  for (const { w, c } of cands) {
    const t = fitOpening(doc, w, c.u * wallLength(w), width, { ignore: opts.ignore });
    if (t !== null) return { wall: w, t, dist: c.dist };
  }
  return null;
}

// ------------------------------------------------------------------ walls: pieces around openings (3D + plan)
export interface WallPiece {
  /** solid = full height between openings; sill = under a window; header = over a door/window. */
  kind: 'solid' | 'sill' | 'header';
  /** Distance range along the wall from a (end pieces report 0 / length; their poly includes the mitre). */
  t0: number;
  t1: number;
  /** Height range above the level's floor, metres. */
  z0: number;
  z1: number;
  /** Plan footprint of this piece: extrude it from z0 to z1. */
  poly: Poly;
  openingId?: Id;
}

/** Clip a wall outline to the strip t0 ≤ t ≤ t1 along the wall (null = open on that side). */
export function clipWallStrip(w: Pick<Wall, 'a' | 'b'>, poly: readonly Vec2[], t0: number | null, t1: number | null): Poly {
  const d = wallDir(w);
  const base = vDot(w.a, d);
  let out: Poly = [...poly];
  if (t1 !== null) out = clipPolyHalfPlane(out, d, base + t1);
  if (t0 !== null && out.length) out = clipPolyHalfPlane(out, vScale(d, -1), -(base + t0));
  return out;
}

/** Openings of this wall as sorted, non-overlapping spans clamped to the wall. */
function openingSpans(w: Wall, openings: readonly Opening[]) {
  const L = wallLength(w);
  const spans = openings
    .filter((o) => o.wallId === w.id && o.width > 0)
    .map((o) => {
      const [t0, t1] = openingSpan(o);
      return { o, t0: clamp(t0, 0, L), t1: clamp(t1, 0, L) };
    })
    .filter((s) => s.t1 - s.t0 > 1e-4)
    .sort((p, q) => p.t0 - q.t0);
  let end = -Infinity;
  const out: typeof spans = [];
  for (const s of spans) {
    const t0 = Math.max(s.t0, end);
    if (s.t1 - t0 <= 1e-4) continue;
    out.push({ ...s, t0 });
    end = s.t1;
  }
  return out;
}

/**
 * Solid pieces of a wall around its openings, for 3D (no CSG): full-height pieces between openings, a sill piece
 * under each window and a header over each opening. Pass the wall's outline so end pieces keep their mitres.
 */
export function wallSegmentsAround(
  wall: Wall,
  openings: readonly Opening[],
  opts: { height?: number; outline?: WallOutline | Poly } = {},
): WallPiece[] {
  const H = opts.height ?? wall.height ?? DEFAULT_CEILING;
  const L = wallLength(wall);
  if (L < EPS || H <= 0) return [];
  const poly: Poly = Array.isArray(opts.outline) ? opts.outline : ((opts.outline as WallOutline | undefined)?.poly ?? wallRect(wall));
  const spans = openingSpans(wall, openings);
  const pieces: WallPiece[] = [];
  let prev: number | null = null;
  const solid = (t0: number | null, t1: number | null) => {
    const a = t0 ?? 0, b = t1 ?? L;
    if (b - a <= 1e-4 && t0 !== null && t1 !== null) return;
    const p = clipWallStrip(wall, poly, t0, t1);
    if (p.length >= 3) pieces.push({ kind: 'solid', t0: a, t1: b, z0: 0, z1: H, poly: p });
  };
  for (const s of spans) {
    // Solid piece from the previous opening (or the wall start, mitre included) up to this opening.
    if (s.t0 > (prev ?? 0) + 1e-4) solid(prev, s.t0);
    const strip = clipWallStrip(wall, poly, s.t0, s.t1);
    const sill = clamp(s.o.sill, 0, H);
    const top = clamp(s.o.sill + s.o.height, sill, H);
    if (strip.length >= 3) {
      if (sill > 1e-4) pieces.push({ kind: 'sill', t0: s.t0, t1: s.t1, z0: 0, z1: sill, poly: strip, openingId: s.o.id });
      if (top < H - 1e-4) pieces.push({ kind: 'header', t0: s.t0, t1: s.t1, z0: top, z1: H, poly: strip, openingId: s.o.id });
    }
    prev = s.t1;
  }
  if (prev === null) solid(null, null);
  else if (prev < L - 1e-4) solid(prev, null);
  return pieces;
}

/** Plan poché pieces of a wall: its outline with every opening cut out (the plan draws door/window symbols in the gaps). */
export function wallPlanPieces(wall: Wall, openings: readonly Opening[], outline?: WallOutline | Poly): Poly[] {
  return wallSegmentsAround(wall, openings, { height: 1, outline })
    .filter((p) => p.kind === 'solid')
    .map((p) => p.poly);
}

export interface PlanWalls {
  /** Poché pieces of every wall on the level (openings cut out). */
  pieces: Poly[];
  byWall: Map<Id, Poly[]>;
  /** Outline strokes of the poché union (shared join edges cancelled). */
  edges: Seg[];
  outlines: Map<Id, WallOutline>;
}
const planWallCache = new WeakMap<readonly Wall[], WeakMap<readonly Opening[], Map<number, PlanWalls>>>();
/** Everything the plan view needs to draw the walls of one level, cached on doc.walls + doc.openings. */
export function planWalls(doc: Pick<DesignDoc, 'walls' | 'openings'>, level: number): PlanWalls {
  let a = planWallCache.get(doc.walls);
  if (!a) planWallCache.set(doc.walls, (a = new WeakMap()));
  let b = a.get(doc.openings);
  if (!b) a.set(doc.openings, (b = new Map()));
  const hit = b.get(level);
  if (hit) return hit;
  const outlines = wallOutlines(doc.walls);
  const byWall = new Map<Id, Poly[]>();
  for (const w of doc.walls) {
    if (w.level !== level) continue;
    const o = outlines.get(w.id);
    if (o) byWall.set(w.id, wallPlanPieces(w, doc.openings, o));
  }
  const pieces = [...byWall.values()].flat();
  const out: PlanWalls = { pieces, byWall, edges: boundaryEdges(pieces), outlines };
  b.set(level, out);
  return out;
}

export interface WallSolid { wall: Wall; outline: WallOutline; height: number; pieces: WallPiece[] }
/** 3D-ready walls: outline + pieces around openings for every wall (optionally one level). */
export function wallSolids(doc: Pick<DesignDoc, 'walls' | 'openings' | 'footprint'>, level?: number): WallSolid[] {
  const outlines = wallOutlines(doc.walls);
  const out: WallSolid[] = [];
  for (const w of doc.walls) {
    if (level !== undefined && w.level !== level) continue;
    const outline = outlines.get(w.id);
    if (!outline) continue;
    const height = wallHeight(doc, w);
    out.push({ wall: w, outline, height, pieces: wallSegmentsAround(w, doc.openings, { height, outline }) });
  }
  return out;
}

// ------------------------------------------------------------------ rooms: planar faces of the wall graph
export interface PlanFace {
  /** Wall centre-line loop (positive shoelace area). */
  poly: Poly;
  /** Wall id of each edge poly[i] → poly[i+1]. */
  walls: Id[];
  holes: Poly[];
  holeWalls: Id[][];
  /** Inside the wall faces: every edge pushed in by half its wall's thickness. */
  inner: Poly;
  innerHoles: Poly[];
  /** Net floor area inside the wall faces (holes taken out), m². */
  area: number;
  /** Perimeter of the inner outline (and holes), m. */
  perimeter: number;
  /** Area inside the centre lines (holes taken out), m². */
  grossArea: number;
  /** A point well inside, for labels. */
  label: Vec2;
}

interface PEdge { u: number; v: number; wallId: Id }

/** Split the centre lines at every joint, T join and crossing into a planar graph (dangling walls pruned). */
function planarize(walls: readonly Wall[], tol: number): { pts: Vec2[]; edges: PEdge[] } {
  const pts: Vec2[] = [];
  const vid = (p: Vec2) => {
    for (let i = 0; i < pts.length; i++) if (vDist(pts[i], p) <= tol) return i;
    pts.push(p);
    return pts.length - 1;
  };
  const ws = walls.filter((w) => wallLength(w) > tol);
  // Register endpoints first so joints get their merged positions.
  for (const w of ws) { vid(w.a); vid(w.b); }
  const edges = new Map<string, PEdge>();
  for (const w of ws) {
    const L = wallLength(w);
    const ts: number[] = [0, L];
    for (const o of ws) {
      if (o === w) continue;
      for (const p of [o.a, o.b]) {
        const c = closestOnSeg(p, w.a, w.b);
        if (c.dist <= tol && c.u * L > tol && c.u * L < L - tol) ts.push(c.u * L);
      }
      const x = segIntersect(w.a, w.b, o.a, o.b);
      if (x && x.t * L > tol && x.t * L < L - tol) ts.push(x.t * L);
    }
    ts.sort((p, q) => p - q);
    let prev = vid(w.a);
    for (let i = 1; i < ts.length; i++) {
      const id = i === ts.length - 1 ? vid(w.b) : vid(wallPoint(w, ts[i]));
      if (id !== prev) {
        const k = prev < id ? `${prev}|${id}` : `${id}|${prev}`;
        if (!edges.has(k)) edges.set(k, { u: prev, v: id, wallId: w.id });
      }
      prev = id;
    }
  }
  // Prune dangling edges (partial walls, stubs) so they do not split rooms.
  let list = [...edges.values()];
  for (;;) {
    const deg = new Map<number, number>();
    for (const e of list) { deg.set(e.u, (deg.get(e.u) ?? 0) + 1); deg.set(e.v, (deg.get(e.v) ?? 0) + 1); }
    const next = list.filter((e) => (deg.get(e.u) ?? 0) > 1 && (deg.get(e.v) ?? 0) > 1);
    if (next.length === list.length) break;
    list = next;
  }
  return { pts, edges: list };
}

/** Push each loop edge toward the face (left of the traversal) by half its wall's thickness. */
function offsetLoop(poly: Poly, wallIds: Id[], half: (id: Id) => number): Poly {
  const n = poly.length;
  const lines = poly.map((p, i) => {
    const q = poly[(i + 1) % n];
    const d = vNorm(vSub(q, p));
    const inn = { x: -d.y, y: d.x };
    const h = half(wallIds[i]);
    return { p: vAdd(p, vScale(inn, h)), d, inn, h };
  });
  const out: Poly = [];
  for (let i = 0; i < n; i++) {
    const A = lines[(i + n - 1) % n], B = lines[i];
    const hit = lineIntersect(A.p, A.d, B.p, B.d);
    const lim = MITER_LIMIT * Math.max(A.h, B.h, 1e-6);
    if (hit && vDist(hit.point, poly[i]) <= lim) out.push(hit.point);
    else {
      const pa = vAdd(poly[i], vScale(A.inn, A.h)), pb = vAdd(poly[i], vScale(B.inn, B.h));
      out.push(pa);
      if (!vEq(pa, pb, 1e-9)) out.push(pb);
    }
  }
  return dropCollinear(out);
}

const inFace = (f: Pick<PlanFace, 'poly' | 'holes'>, p: Vec2) => pointInPoly(p, f.poly) && !f.holes.some((h) => pointInPoly(p, h));

/** Closed rooms of a wall set (one level): every bounded face of the centre-line graph, with holes and net areas. */
export function planFaces(walls: readonly Wall[], tol = JOIN_TOL): PlanFace[] {
  const { pts, edges } = planarize(walls, tol);
  if (!edges.length) return [];
  const thick = new Map(walls.map((w) => [w.id, w.thickness / 2] as const));
  const half = (id: Id) => thick.get(id) ?? 0;
  // Half-edges, outgoing lists sorted by angle.
  type HE = { from: number; to: number; wallId: Id; ang: number; used: boolean };
  const out = new Map<number, HE[]>();
  const add = (from: number, to: number, wallId: Id) => {
    const he: HE = { from, to, wallId, ang: Math.atan2(pts[to].y - pts[from].y, pts[to].x - pts[from].x), used: false };
    const l = out.get(from);
    if (l) l.push(he);
    else out.set(from, [he]);
  };
  for (const e of edges) { add(e.u, e.v, e.wallId); add(e.v, e.u, e.wallId); }
  for (const l of out.values()) l.sort((p, q) => p.ang - q.ang);
  const cycles: { vs: number[]; walls: Id[]; area: number }[] = [];
  for (const l of out.values()) {
    for (const start of l) {
      if (start.used) continue;
      const vs: number[] = [], ws: Id[] = [];
      let he = start;
      let guard = 0;
      while (!he.used && guard++ < 100000) {
        he.used = true;
        vs.push(he.from);
        ws.push(he.wallId);
        const at = out.get(he.to)!;
        const back = at.findIndex((x) => x.to === he.from);
        he = at[(back - 1 + at.length) % at.length];
      }
      const poly = vs.map((i) => pts[i]);
      cycles.push({ vs, walls: ws, area: polyArea(poly) });
    }
  }
  const pos = cycles.filter((c) => c.area > 1e-9);
  const neg = cycles.filter((c) => c.area < -1e-9);
  const faces = pos.map((c) => {
    const poly = c.vs.map((i) => pts[i]);
    return { c, poly, holes: [] as Poly[], holeWalls: [] as Id[][], set: new Set(c.vs) };
  });
  // A component's outer boundary (negative cycle) inside another component's face is a hole of that face.
  for (const c of neg) {
    const probe = pts[c.vs[0]];
    let best: (typeof faces)[number] | null = null;
    for (const f of faces) {
      if (c.vs.some((v) => f.set.has(v))) continue;
      if (!pointInPoly(probe, f.poly)) continue;
      if (!best || f.c.area < best.c.area) best = f;
    }
    if (best) {
      best.holes.push(c.vs.map((i) => pts[i]));
      best.holeWalls.push(c.walls);
    }
  }
  return faces.map((f) => {
    const inner = offsetLoop(f.poly, f.c.walls, half);
    const innerHoles = f.holes.map((h, i) => offsetLoop(h, f.holeWalls[i], half));
    const holeArea = innerHoles.reduce((s, h) => s + Math.abs(polyArea(h)), 0);
    const grossHoles = f.holes.reduce((s, h) => s + Math.abs(polyArea(h)), 0);
    // A face narrower than its walls turns its inner outline inside out (negative area): no floor left.
    const innerArea = polyArea(inner);
    const face = { poly: f.poly, holes: f.holes };
    let label = innerArea > 1e-9 ? polyInteriorPoint(inner, innerHoles) : polyInteriorPoint(f.poly, f.holes);
    if (!inFace(face, label)) label = polyInteriorPoint(f.poly, f.holes);
    return {
      poly: f.poly,
      walls: f.c.walls,
      holes: f.holes,
      holeWalls: f.holeWalls,
      inner,
      innerHoles,
      area: Math.max(0, innerArea - holeArea),
      perimeter: polyPerimeter(inner) + innerHoles.reduce((s, h) => s + polyPerimeter(h), 0),
      grossArea: Math.abs(f.c.area) - grossHoles,
      label,
    };
  });
}

const faceCache = new WeakMap<readonly Wall[], Map<number, PlanFace[]>>();
/** Rooms (closed faces) of one level, cached on doc.walls. */
export function levelFaces(doc: Pick<DesignDoc, 'walls'>, level: number): PlanFace[] {
  let m = faceCache.get(doc.walls);
  if (!m) faceCache.set(doc.walls, (m = new Map()));
  let f = m.get(level);
  if (!f) m.set(level, (f = planFaces(wallsOn(doc, level))));
  return f;
}


/** The smallest closed face of the level containing p, or null when p is outside every closed loop. */
export function faceAt(doc: Pick<DesignDoc, 'walls'>, p: Vec2, level: number): PlanFace | null {
  let best: PlanFace | null = null;
  for (const f of levelFaces(doc, level)) if (inFace(f, p) && (!best || f.grossArea < best.grossArea)) best = f;
  return best;
}

/** A room, or its id (looked up in doc.rooms). */
export type RoomRef = Pick<Room, 'seed' | 'level'> | Id;
type RoomDoc = Pick<DesignDoc, 'walls'> & Partial<Pick<DesignDoc, 'rooms'>>;
function roomOf(doc: RoomDoc, r: RoomRef): Pick<Room, 'seed' | 'level'> | null {
  const room = typeof r === 'string' ? doc.rooms?.find((x) => x.id === r) ?? null : r;
  return room && room.seed && Number.isFinite(room.seed.x) && Number.isFinite(room.seed.y) ? room : null;
}

/** The room's loop (its seed's face), or null when the walls around the seed are not closed. */
export function roomLoop(doc: RoomDoc, room: RoomRef): PlanFace | null {
  const r = roomOf(doc, room);
  return r ? faceAt(doc, r.seed, r.level ?? 0) : null;
}

/** Loops of every room (optionally one level). */
export function roomLoops(doc: Pick<DesignDoc, 'walls' | 'rooms'>, level?: number): Map<Id, PlanFace | null> {
  const m = new Map<Id, PlanFace | null>();
  for (const r of doc.rooms) if (level === undefined || r.level === level) m.set(r.id, roomLoop(doc, r));
  return m;
}

/** The room whose loop contains p (first room if two share a loop), or null. */
export function roomAt(doc: Pick<DesignDoc, 'walls' | 'rooms'>, p: Vec2, level: number): Room | null {
  const f = faceAt(doc, p, level);
  if (!f) return null;
  return doc.rooms.find((r) => r.level === level && faceAt(doc, r.seed, level) === f) ?? null;
}

/** Is p inside the room's floor (inside its wall faces)? */
export function pointInRoom(doc: RoomDoc, room: RoomRef, p: Vec2): boolean {
  const f = roomLoop(doc, room);
  return !!f && pointInPoly(p, f.inner) && !f.innerHoles.some((h) => pointInPoly(p, h));
}

/** Net floor area of a room (m², inside wall faces), 0 when its loop is open. */
export const roomArea = (doc: RoomDoc, room: RoomRef) => roomLoop(doc, room)?.area ?? 0;

// ------------------------------------------------------------------ items
type Placed = Pick<Item, 'pos' | 'rot' | 'size'>;
/** Plan point of an item-local point (origin = item centre, +y = item front). */
export const itemToPlan = (it: Pick<Item, 'pos' | 'rot'>, local: Vec2) => vAdd(it.pos, vRot(local, it.rot));
/** Item-local coordinates of a plan point. */
export const planToItem = (it: Pick<Item, 'pos' | 'rot'>, p: Vec2) => vRot(vSub(p, it.pos), -it.rot);

/** Footprint corners (rotated rectangle), order: back-left, back-right, front-right, front-left in item terms. */
export function itemCorners(it: Placed, pad = 0): Poly {
  const w = it.size.w / 2 + pad, d = it.size.d / 2 + pad;
  return [{ x: -w, y: -d }, { x: w, y: -d }, { x: w, y: d }, { x: -w, y: d }].map((p) => itemToPlan(it, p));
}
export const itemFootprint = itemCorners;
export const itemBounds = (it: Placed, pad = 0): Bounds => polyBounds(itemCorners(it, pad));
/** Bounding size of an item turned by rot (axis-aligned). */
export function rotatedExtent(size: Pick<Size3, 'w' | 'd'>, rot: number): { w: number; d: number } {
  const c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
  return { w: size.w * c + size.d * s, d: size.w * s + size.d * c };
}
/** Is p on the item's footprint? */
export function pointInItem(it: Placed, p: Vec2, pad = 0): boolean {
  const l = planToItem(it, p);
  return Math.abs(l.x) <= it.size.w / 2 + pad && Math.abs(l.y) <= it.size.d / 2 + pad;
}

/** Do two items collide? Same level, vertical ranges overlap and footprints overlap by more than `tol`. Touching is fine. */
export function itemsOverlap(a: Item, b: Item, tol = 0.005): boolean {
  if (a.id === b.id || a.level !== b.level) return false;
  const za0 = a.elev, za1 = a.elev + a.size.h, zb0 = b.elev, zb1 = b.elev + b.size.h;
  if (Math.min(za1, zb1) - Math.max(za0, zb0) <= tol) return false;
  return overlapDepth(itemCorners(a), itemCorners(b)) > tol;
}

/** Every colliding pair of items (ids sorted within each pair). */
export function overlappingItems(doc: Pick<DesignDoc, 'items'>, level?: number, tol = 0.005): [Id, Id][] {
  const its = doc.items.filter((i) => level === undefined || i.level === level);
  const bs = its.map((i) => itemBounds(i));
  const out: [Id, Id][] = [];
  for (let i = 0; i < its.length; i++) {
    for (let j = i + 1; j < its.length; j++) {
      const p = bs[i], q = bs[j];
      if (p.maxX <= q.minX || q.maxX <= p.minX || p.maxY <= q.minY || q.maxY <= p.minY) continue;
      if (itemsOverlap(its[i], its[j], tol)) out.push(its[i].id < its[j].id ? [its[i].id, its[j].id] : [its[j].id, its[i].id]);
    }
  }
  return out;
}

/** Walls an item runs into (footprint overlaps the wall outline by more than `tol`, below the wall top). */
export function itemWallHits(doc: Pick<DesignDoc, 'walls' | 'openings' | 'footprint'>, it: Item, tol = 0.01): Id[] {
  const fp = itemCorners(it);
  const fb = polyBounds(fp);
  const z0 = it.elev, z1 = it.elev + it.size.h;
  const out: Id[] = [];
  const outlines = wallOutlines(doc.walls);
  for (const w of doc.walls) {
    if (w.level !== it.level) continue;
    const o = outlines.get(w.id);
    if (!o) continue;
    const wb = polyBounds(o.poly);
    if (wb.maxX <= fb.minX || fb.maxX <= wb.minX || wb.maxY <= fb.minY || fb.maxY <= wb.minY) continue;
    // Pieces around openings: an item can stand in a door gap, or under a window only if it is below the sill.
    const pieces = wallSegmentsAround(w, doc.openings, { height: wallHeight(doc, w), outline: o });
    if (pieces.some((p) => Math.min(z1, p.z1) - Math.max(z0, p.z0) > tol && overlapDepth(fp, p.poly) > tol)) out.push(w.id);
  }
  return out;
}

// ------------------------------------------------------------------ nearest wall
export interface WallHit {
  wall: Wall;
  /** Distance along the wall from a of the closest point (clamped to the wall). */
  t: number;
  /** Closest point on the centre line. */
  point: Vec2;
  /** Distance from p to the centre line. */
  dist: number;
  side: 'left' | 'right';
  /** Unit normal from the wall toward p. */
  normal: Vec2;
  /** Distance from p to the near face (negative = inside the wall). */
  faceDist: number;
}
/** Nearest wall to p (optionally on a level, within maxDist, skipping ids). */
export function nearestWall(
  walls: readonly Wall[],
  p: Vec2,
  opts: { level?: number; maxDist?: number; exclude?: Iterable<Id> } = {},
): WallHit | null {
  const ex = new Set(opts.exclude ?? []);
  let best: WallHit | null = null;
  for (const w of walls) {
    if ((opts.level !== undefined && w.level !== opts.level) || ex.has(w.id)) continue;
    const L = wallLength(w);
    if (L < EPS) continue;
    const c = closestOnSeg(p, w.a, w.b);
    if (opts.maxDist !== undefined && c.dist > opts.maxDist) continue;
    if (best && c.dist >= best.dist) continue;
    const side = wallSide(w, p);
    const n = wallNormal(w);
    best = { wall: w, t: c.u * L, point: c.point, dist: c.dist, side, normal: side === 'left' ? n : vScale(n, -1), faceDist: c.dist - w.thickness / 2 };
  }
  return best;
}

// ------------------------------------------------------------------ snapping
export type SnapKind = 'endpoint' | 'midpoint' | 'wall' | 'face' | 'edge' | 'center' | 'align' | 'angle' | 'length' | 'grid';
export interface SnapGuide {
  kind: SnapKind;
  a: Vec2;
  b: Vec2;
}
export interface SnapResult {
  /** The snapped point (items: the snapped centre). */
  p: Vec2;
  snapped: boolean;
  /** What it snapped to, strongest first. */
  kinds: SnapKind[];
  /** Lines for the views to draw (dashed guides, highlighted wall faces, angle rays). */
  guides: SnapGuide[];
  /** Where to draw the snap marker (endpoint / on-wall point). */
  marker?: Vec2;
  /** Set when the point snapped onto a wall (wall tool T joins, openings) or an item snapped to a wall face. */
  wallId?: Id;
  /** Distance along that wall from its a. */
  t?: number;
  /** Items: rotation that turns its back to the wall it snapped to (orient). */
  rot?: number;
}
export interface SnapOpts {
  level?: number;
  /** Capture distance, metres (views: pixels × metres per pixel). Default 0.12. */
  tol?: number;
  /** Grid step, metres (0 = off). Default 0.1; 0.05 when zoomed in. */
  grid?: number;
  /** Angle step in degrees from `from` (0 = off). Default 15. */
  angleStep?: number;
  /** Anchor for angle and length snapping (the wall tool's previous point). */
  from?: Vec2;
  /** Ids to ignore (what is being dragged). */
  exclude?: Iterable<Id>;
  /** Turn on/off groups (all default true). */
  endpoints?: boolean;
  walls?: boolean;
  items?: boolean;
  align?: boolean;
}

export const snapGrid = (v: number, step: number) => (step > 0 ? clean(Math.round(v / step) * step) : v);
/** Snap an angle (radians) to the nearest multiple of stepDeg. */
export const snapAngle = (rad: number, stepDeg = 15) => {
  if (stepDeg <= 0) return rad;
  const s = (stepDeg * Math.PI) / 180;
  return normAngle(Math.round(rad / s) * s);
};
/** Snap a rotation only when within tolDeg of a multiple of stepDeg (free otherwise). */
export function snapRotation(rad: number, stepDeg = 15, tolDeg = 4): number {
  const s = snapAngle(rad, stepDeg);
  return Math.abs(normAngle(rad - s)) <= (tolDeg * Math.PI) / 180 ? s : normAngle(rad);
}

/** Rotation that makes an item's front face along `n` (back against a wall whose normal toward the room is n). */
export const rotFacing = (n: Vec2) => normAngle(Math.atan2(-n.x, n.y));

interface RefPt { p: Vec2; id?: Id }

function refPoints(doc: Pick<DesignDoc, 'walls' | 'items'>, level: number, ex: Set<Id>, items: boolean): RefPt[] {
  const out: RefPt[] = [];
  for (const w of doc.walls) {
    if (w.level !== level || ex.has(w.id)) continue;
    out.push({ p: w.a, id: w.id }, { p: w.b, id: w.id });
  }
  if (items) for (const it of doc.items) if (it.level === level && !ex.has(it.id)) out.push({ p: it.pos, id: it.id });
  return out;
}

/**
 * Snap a free point (wall tool, measure tool, room seeds, openings). Order: wall endpoints, wall midpoints, then
 * with an anchor: angle ray (15°) with its length snapped to walls / alignments / grid; without an anchor: onto a
 * wall centre line (T joins), then x/y alignment with endpoints and item centres, then the grid.
 */
export function snapPoint(doc: Pick<DesignDoc, 'walls' | 'items'>, p: Vec2, opts: SnapOpts = {}): SnapResult {
  const level = opts.level ?? 0;
  const tol = opts.tol ?? 0.12;
  const grid = opts.grid ?? 0.1;
  const step = opts.angleStep ?? 15;
  const ex = new Set(opts.exclude ?? []);
  const walls = doc.walls.filter((w) => w.level === level && !ex.has(w.id) && wallLength(w) > EPS);
  const refs = opts.align === false ? [] : refPoints(doc, level, ex, opts.items !== false);
  const res = (q: Vec2, kinds: SnapKind[], guides: SnapGuide[], extra: Partial<SnapResult> = {}): SnapResult => ({
    p: { x: clean(q.x), y: clean(q.y) }, snapped: kinds.length > 0, kinds, guides, ...extra,
  });

  if (opts.endpoints !== false) {
    let best: { q: Vec2; d: number; w: Wall } | null = null;
    for (const w of walls) for (const q of [w.a, w.b]) {
      const d = vDist(p, q);
      if (d <= tol && (!best || d < best.d)) best = { q, d, w };
    }
    if (best) return res(best.q, ['endpoint'], [], { marker: best.q, wallId: best.w.id, t: vEq(best.q, best.w.a) ? 0 : wallLength(best.w) });
    let mid: { q: Vec2; d: number; w: Wall } | null = null;
    for (const w of walls) {
      const q = vMid(w.a, w.b);
      const d = vDist(p, q);
      if (d <= tol * 0.6 && (!mid || d < mid.d)) mid = { q, d, w };
    }
    if (mid) return res(mid.q, ['midpoint'], [{ kind: 'wall', a: mid.w.a, b: mid.w.b }], { marker: mid.q, wallId: mid.w.id, t: wallLength(mid.w) / 2 });
  }

  if (opts.from && step > 0 && vDist(p, opts.from) > EPS) {
    const from = opts.from;
    const ang = snapAngle(Math.atan2(p.y - from.y, p.x - from.x), step);
    const u = { x: Math.cos(ang), y: Math.sin(ang) };
    const L = vDot(vSub(p, from), u);
    type Cand = { s: number; kind: SnapKind; guide?: SnapGuide; wallId?: Id; t?: number };
    const cands: Cand[] = [];
    if (opts.walls !== false) {
      for (const w of walls) {
        const hit = lineIntersect(from, u, w.a, wallVec(w));
        if (!hit || hit.u < -1e-9 || hit.u > 1 + 1e-9 || hit.t <= EPS) continue;
        if (Math.abs(hit.t - L) <= tol) cands.push({ s: hit.t, kind: 'wall', guide: { kind: 'wall', a: w.a, b: w.b }, wallId: w.id, t: hit.u * wallLength(w) });
      }
    }
    for (const r of refs) {
      if (Math.abs(u.x) > 0.05) {
        const s = (r.p.x - from.x) / u.x;
        if (s > EPS && Math.abs(s - L) <= tol) cands.push({ s, kind: 'align', guide: { kind: 'align', a: r.p, b: vAdd(from, vScale(u, s)) } });
      }
      if (Math.abs(u.y) > 0.05) {
        const s = (r.p.y - from.y) / u.y;
        if (s > EPS && Math.abs(s - L) <= tol) cands.push({ s, kind: 'align', guide: { kind: 'align', a: r.p, b: vAdd(from, vScale(u, s)) } });
      }
    }
    const pick = (k: SnapKind) => cands.filter((c) => c.kind === k).sort((m, n) => Math.abs(m.s - L) - Math.abs(n.s - L))[0];
    const c = pick('wall') ?? pick('align');
    const s = c ? c.s : grid > 0 ? Math.max(grid, snapGrid(L, grid)) : L;
    const q = vAdd(from, vScale(u, s));
    const kinds: SnapKind[] = ['angle', c ? c.kind : grid > 0 ? 'length' : 'angle'];
    const guides: SnapGuide[] = [{ kind: 'angle', a: from, b: q }];
    if (c?.guide) guides.push(c.guide);
    return res(q, [...new Set(kinds)], guides, c?.kind === 'wall' ? { wallId: c.wallId, t: c.t, marker: q } : {});
  }

  if (opts.walls !== false) {
    const hit = nearestWall(walls, p, { maxDist: tol });
    if (hit) {
      const w = hit.wall;
      const d = wallDir(w);
      let t = hit.t;
      const kinds: SnapKind[] = ['wall'];
      const guides: SnapGuide[] = [{ kind: 'wall', a: w.a, b: w.b }];
      // Slide along the wall to line up with a reference point, else to the grid along the wall.
      let al: { t: number; r: RefPt } | null = null;
      for (const r of refs) {
        if (r.id === w.id) continue;
        for (const ax of ['x', 'y'] as const) {
          if (Math.abs(d[ax]) < 0.05) continue;
          const tt = (r.p[ax] - w.a[ax]) / d[ax];
          if (tt >= 0 && tt <= wallLength(w) && Math.abs(tt - hit.t) <= tol && (!al || Math.abs(tt - hit.t) < Math.abs(al.t - hit.t))) al = { t: tt, r };
        }
      }
      if (al) {
        t = al.t;
        kinds.push('align');
        guides.push({ kind: 'align', a: al.r.p, b: wallPoint(w, t) });
      } else if (grid > 0) {
        t = clamp(snapGrid(t, grid), 0, wallLength(w));
      }
      const q = wallPoint(w, t);
      return res(q, kinds, guides, { wallId: w.id, t: clean(t), marker: q });
    }
  }

  const guides: SnapGuide[] = [];
  const kinds: SnapKind[] = [];
  let x = p.x, y = p.y;
  let bx: RefPt | null = null, by: RefPt | null = null;
  for (const r of refs) {
    if (Math.abs(r.p.x - p.x) <= tol && (!bx || Math.abs(r.p.x - p.x) < Math.abs(bx.p.x - p.x))) bx = r;
    if (Math.abs(r.p.y - p.y) <= tol && (!by || Math.abs(r.p.y - p.y) < Math.abs(by.p.y - p.y))) by = r;
  }
  if (bx) x = bx.p.x;
  else x = snapGrid(x, grid);
  if (by) y = by.p.y;
  else y = snapGrid(y, grid);
  if (bx) guides.push({ kind: 'align', a: bx.p, b: { x, y } });
  if (by) guides.push({ kind: 'align', a: by.p, b: { x, y } });
  if (bx || by) kinds.push('align');
  if ((!bx || !by) && grid > 0) kinds.push('grid');
  return res({ x, y }, kinds, guides);
}

export interface ItemSnapOpts extends SnapOpts {
  /** Turn the item so its back sits on the nearest wall (wall-mounted pieces, beds, sofas, counters). */
  orient?: boolean;
}

/**
 * Snap a dragged item (centre at `pos`). Order: flush against a wall face (optionally turning its back to the
 * wall), then edge/centre alignment with other items on the free axes, then the grid (item's min corner).
 */
export function snapItem(doc: Pick<DesignDoc, 'walls' | 'items'>, item: Item, pos: Vec2, opts: ItemSnapOpts = {}): SnapResult {
  const level = opts.level ?? item.level;
  const tol = opts.tol ?? 0.12;
  const grid = opts.grid ?? 0.1;
  const ex = new Set(opts.exclude ?? []);
  ex.add(item.id);
  const walls = doc.walls.filter((w) => w.level === level && !ex.has(w.id) && wallLength(w) > EPS);
  const outlines = wallOutlines(doc.walls);
  let cur: Item = { ...item, pos };
  const kinds: SnapKind[] = [];
  const guides: SnapGuide[] = [];
  let wallId: Id | undefined, t: number | undefined, rot: number | undefined;
  let lockN: Vec2 | null = null;

  if (opts.walls !== false) {
    if (opts.orient) {
      const hit = nearestWall(walls, pos);
      // Snap when the item's back (once turned) would be within tol of the face.
      if (hit && hit.faceDist <= item.size.d / 2 + tol) {
        const w = hit.wall;
        rot = rotFacing(hit.normal);
        const along = clamp(wallParam(w, pos), 0, wallLength(w));
        const q = vAdd(wallPoint(w, along), vScale(hit.normal, w.thickness / 2 + item.size.d / 2));
        cur = { ...cur, pos: q, rot };
        wallId = w.id;
        t = along;
        lockN = hit.normal;
        kinds.push('face');
        const f = wallFaceLines(w, outlines.get(w.id)).find((x) => vDot(x.n, hit.normal) > 0)!;
        guides.push({ kind: 'face', a: f.a, b: f.b });
      }
    } else {
      const fp = itemCorners(cur);
      let best: { gap: number; f: WallFaceLine; w: Wall } | null = null;
      for (const w of walls) {
        const d = wallDir(w);
        for (const f of wallFaceLines(w, outlines.get(w.id))) {
          // The item must sit on this face's side, and overlap the face along the wall.
          const proj = fp.map((c) => vDot(vSub(c, f.a), f.n));
          const gap = Math.min(...proj);
          if (Math.max(...proj) <= 0 || Math.abs(gap) > tol) continue;
          const along = fp.map((c) => vDot(vSub(c, f.a), d));
          const fl = vDot(vSub(f.b, f.a), d);
          if (Math.max(...along) <= 0 || Math.min(...along) >= fl) continue;
          if (!best || Math.abs(gap) < Math.abs(best.gap)) best = { gap, f, w };
        }
      }
      if (best) {
        cur = { ...cur, pos: vSub(cur.pos, vScale(best.f.n, best.gap)) };
        wallId = best.w.id;
        t = clamp(wallParam(best.w, cur.pos), 0, wallLength(best.w));
        lockN = best.f.n;
        kinds.push('face');
        guides.push({ kind: 'face', a: best.f.a, b: best.f.b });
      }
    }
  }

  // Free axes after a wall snap: an axis is free when the wall normal has no component along it.
  const freeX = !lockN || Math.abs(lockN.x) < 1e-6;
  const freeY = !lockN || Math.abs(lockN.y) < 1e-6;
  const mb = itemBounds(cur);
  type AxisSnap = { d: number; g: SnapGuide; k: SnapKind };
  let dx: AxisSnap | null = null;
  let dy: AxisSnap | null = null;
  if (opts.items !== false && opts.align !== false) {
    const mine = { x: [mb.minX, (mb.minX + mb.maxX) / 2, mb.maxX], y: [mb.minY, (mb.minY + mb.maxY) / 2, mb.maxY] };
    for (const other of doc.items) {
      if (other.level !== level || ex.has(other.id)) continue;
      const ob = itemBounds(other);
      const theirs = { x: [ob.minX, (ob.minX + ob.maxX) / 2, ob.maxX], y: [ob.minY, (ob.minY + ob.maxY) / 2, ob.maxY] };
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        const k: SnapKind = i === 1 && j === 1 ? 'center' : 'edge';
        if (freeX) {
          const d = theirs.x[j] - mine.x[i];
          if (Math.abs(d) <= tol && (!dx || Math.abs(d) < Math.abs(dx.d))) {
            const X = theirs.x[j];
            dx = { d, k, g: { kind: k, a: { x: X, y: Math.min(mb.minY, ob.minY) }, b: { x: X, y: Math.max(mb.maxY, ob.maxY) } } };
          }
        }
        if (freeY) {
          const d = theirs.y[j] - mine.y[i];
          if (Math.abs(d) <= tol && (!dy || Math.abs(d) < Math.abs(dy.d))) {
            const Y = theirs.y[j];
            dy = { d, k, g: { kind: k, a: { x: Math.min(mb.minX, ob.minX), y: Y }, b: { x: Math.max(mb.maxX, ob.maxX), y: Y } } };
          }
        }
      }
    }
  }
  // Free axes with no alignment go to the grid (the item's min corner, so its edges land on grid lines).
  let { x, y } = cur.pos;
  if (freeX) {
    if (dx) { x += dx.d; kinds.push(dx.k); guides.push(dx.g); }
    else if (grid > 0) { x += snapGrid(mb.minX, grid) - mb.minX; kinds.push('grid'); }
  }
  if (freeY) {
    if (dy) { y += dy.d; kinds.push(dy.k); guides.push(dy.g); }
    else if (grid > 0) { y += snapGrid(mb.minY, grid) - mb.minY; kinds.push('grid'); }
  }
  const out: SnapResult = { p: { x: clean(x), y: clean(y) }, snapped: kinds.length > 0, kinds: [...new Set(kinds)], guides };
  if (wallId) { out.wallId = wallId; out.t = t; }
  if (rot !== undefined) out.rot = rot;
  return out;
}

/**
 * Where an item's centre has to go so its footprint is clear of every wall body on `level` (QA #15: pieces dropped
 * near a wall sat half inside it). Each wall the footprint cuts into pushes it out by the smallest move: across the
 * wall to the side the item's centre is on, or past a free end (a partition's end). A few passes settle corners.
 * A centre inside a wall body goes to the side of `inside` (the room, e.g. the footprint's middle). Returns
 * `item.pos` itself when nothing overlaps.
 */
export function clearOfWalls(walls: readonly Wall[], item: Placed, level: number, opts: { inside?: Vec2; slack?: number } = {}): Vec2 {
  const slack = opts.slack ?? 1e-4;
  const ws = walls.filter((w) => w.level === level && wallLength(w) > EPS);
  // A wall end that meets another wall (corner, T) is not a way out: only free ends can be slid past.
  const free = new Map<Id, { a: boolean; b: boolean }>();
  for (const w of ws) {
    const meets = (p: Vec2) => ws.some((o) => o !== w && closestOnSeg(p, o.a, o.b).dist <= o.thickness / 2 + JOIN_TOL);
    free.set(w.id, { a: !meets(w.a), b: !meets(w.b) });
  }
  let pos = item.pos;
  for (let pass = 0; pass < 6; pass++) {
    let moved = false;
    for (const w of ws) {
      const L = wallLength(w), h = w.thickness / 2;
      const d = wallDir(w), n = wallNormal(w);
      const cs = itemCorners({ ...item, pos });
      const rel = (c: Vec2) => vSub(c, w.a);
      const sv = cs.map((c) => vDot(rel(c), n)), uv = cs.map((c) => vDot(rel(c), d));
      const uMin = Math.min(...uv), uMax = Math.max(...uv), sMin = Math.min(...sv), sMax = Math.max(...sv);
      // The wall body: |s| <= h, u in [-h, L + h] (ends reach into the corner joins).
      if (uMax <= -h + slack || uMin >= L + h - slack || sMax <= -h + slack || sMin >= h - slack) continue;
      const sc = vDot(rel(pos), n);
      const hint = opts.inside && Math.abs(sc) < h ? vDot(rel(opts.inside), n) : sc;
      const side = hint >= 0 ? 1 : -1;
      const across = side > 0 ? h - sMin : sMax + h;
      const fe = free.get(w.id)!;
      const pastA = fe.a ? uMax + h : Infinity, pastB = fe.b ? L + h - uMin : Infinity;
      const past = Math.min(pastA, pastB);
      if (across <= slack) continue;
      if (past < across) {
        // Move along the wall past its nearer end.
        const dir = pastA < pastB ? -1 : 1;
        pos = vAdd(pos, vScale(d, dir * (past + slack)));
      } else {
        pos = vAdd(pos, vScale(n, side * (across + slack)));
      }
      moved = true;
    }
    if (!moved) break;
  }
  return pos;
}
