// Plan view geometry: pure functions on plan metres (model.ts axes: x right, y down).
// - wall outlines with thickness, clean joins (mitred L corners, extended T / multi-way ends) and gaps at openings
// - room loops from the wall centre lines (planar faces) and their net (inside-face) area
// - hit testing (items, walls, openings), marquee tests
// Local to the plan lane until design/geometry.ts (lane D1) exists; the view only calls the exported names.
//
// Side convention: `leftOf(u)` is the left hand of someone walking a→b in the plan (screen up when walking right),
// which is also their left in three.js (X = x, Z = y, Y up). Opening.swingLeft = true opens to that side.
import type { Id, Item, Opening, Vec2, Wall } from '../model';

export const EPS = 0.01; // joins: endpoints within 1 cm are the same point

// ------------------------------------------------------------------ vectors
export const v = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2, k = 1): Vec2 => ({ x: a.x + b.x * k, y: a.y + b.y * k });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
export const cross = (a: Vec2, b: Vec2) => a.x * b.y - a.y * b.x;
export const len = (a: Vec2) => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
export const norm = (a: Vec2): Vec2 => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l };
};
/** Rotate +90° in the algebraic sense (x,y) → (-y,x). In the y-down plan that is the walker's RIGHT. */
export const perp = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x });
/** The walker's left when moving along u (screen up when moving right). */
export const leftOf = (u: Vec2): Vec2 => ({ x: u.y, y: -u.x });
export const rot = (a: Vec2, r: number): Vec2 => {
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
};
export const near = (a: Vec2, b: Vec2, e = EPS) => Math.abs(a.x - b.x) <= e && Math.abs(a.y - b.y) <= e;

/** Intersection of the lines p + r·s and q + s·t, or null when (nearly) parallel. */
export function intersect(p: Vec2, r: Vec2, q: Vec2, s: Vec2): Vec2 | null {
  const d = cross(r, s);
  if (Math.abs(d) < 1e-9) return null;
  const t = cross(sub(q, p), s) / d;
  return add(p, r, t);
}

/** Distance from p to the segment ab, and the clamped parameter (metres from a). */
export function segDist(p: Vec2, a: Vec2, b: Vec2): { d: number; s: number; at: Vec2 } {
  const ab = sub(b, a);
  const L = len(ab);
  if (L < 1e-9) return { d: dist(p, a), s: 0, at: a };
  const u = mul(ab, 1 / L);
  const s = Math.max(0, Math.min(L, dot(sub(p, a), u)));
  const at = add(a, u, s);
  return { d: dist(p, at), s, at };
}

export function polyArea(pts: Vec2[]): number {
  let A = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    A += a.x * b.y - b.x * a.y;
  }
  return A / 2;
}

export function pointInPoly(p: Vec2, pts: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function polyCentroid(pts: Vec2[]): Vec2 {
  const A = polyArea(pts);
  if (Math.abs(A) < 1e-9) {
    const s = pts.reduce((m, p) => add(m, p), v(0, 0));
    return mul(s, 1 / Math.max(1, pts.length));
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const f = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * f;
    cy += (a.y + b.y) * f;
  }
  return { x: cx / (6 * A), y: cy / (6 * A) };
}

export interface Box { x0: number; y0: number; x1: number; y1: number }
export const boxOf = (pts: Vec2[]): Box => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return { x0, y0, x1, y1 };
};
export const boxUnion = (a: Box | null, b: Box): Box =>
  a ? { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) } : b;

/** Polygon path data, metres. */
export const pathOf = (pts: Vec2[], close = true) =>
  pts.map((p, i) => `${i ? 'L' : 'M'}${r4(p.x)} ${r4(p.y)}`).join('') + (close ? 'Z' : '');
export const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

// ------------------------------------------------------------------ walls
export interface WallFrame {
  u: Vec2; // unit a→b
  n: Vec2; // perp(u)
  L: number;
  h: number; // half thickness
}
export const wallFrame = (w: Wall): WallFrame => {
  const d = sub(w.b, w.a);
  const L = len(d);
  const u = L > 1e-9 ? mul(d, 1 / L) : v(1, 0);
  return { u, n: perp(u), L, h: w.thickness / 2 };
};
/** Plan point at distance s along the wall and offset o along its n side. */
export const wallPt = (w: Wall, f: WallFrame, s: number, o = 0): Vec2 => ({
  x: w.a.x + f.u.x * s + f.n.x * o,
  y: w.a.y + f.u.y * s + f.n.y * o,
});

export interface WallGeom {
  wall: Wall;
  f: WallFrame;
  /** Outline corners: P = the +n face, M = the -n face, at the a and b ends (after joins). */
  aP: Vec2;
  aM: Vec2;
  bP: Vec2;
  bM: Vec2;
  /** The full outline (no openings) and the solid pieces between openings. */
  outline: Vec2[];
  pieces: Vec2[][];
  /** Opening gaps along the wall, metres from a. */
  cuts: [number, number][];
}

interface EndRef { w: Wall; end: 'a' | 'b' }
const awayDir = (w: Wall, end: 'a' | 'b') => {
  const u = wallFrame(w).u;
  return end === 'a' ? u : mul(u, -1);
};

/** Walls whose endpoint sits at p (other than `self`). */
export function endsAt(p: Vec2, walls: Wall[], self?: Wall): EndRef[] {
  const out: EndRef[] = [];
  for (const w of walls) {
    if (w === self) continue;
    if (near(w.a, p)) out.push({ w, end: 'a' });
    else if (near(w.b, p)) out.push({ w, end: 'b' });
  }
  return out;
}

/** A wall whose body (not its ends) holds p within its thickness: p is a T-junction on it. */
export function hostAt(p: Vec2, walls: Wall[], self?: Wall): Wall | null {
  for (const w of walls) {
    if (w === self) continue;
    const f = wallFrame(w);
    const q = sub(p, w.a);
    const s = dot(q, f.u);
    if (s <= EPS || s >= f.L - EPS) continue;
    if (Math.abs(dot(q, f.n)) <= f.h + EPS) return w;
  }
  return null;
}

/** The two outline corners at one end of a wall, as [+away-left, -away-left] (see wallGeoms for the mapping). */
function endCorners(w: Wall, end: 'a' | 'b', walls: Wall[]): [Vec2, Vec2] {
  const J = end === 'a' ? w.a : w.b;
  const vd = awayDir(w, end);
  const pl = perp(vd);
  const h = w.thickness / 2;
  const butt = (ext = 0): [Vec2, Vec2] => [add(add(J, pl, h), vd, -ext), add(add(J, pl, -h), vd, -ext)];
  const others = endsAt(J, walls, w);
  if (others.length === 1) {
    const o = others[0];
    const vo = awayDir(o.w, o.end);
    const ho = o.w.thickness / 2;
    if (Math.abs(cross(vd, vo)) < 0.02) return butt(); // straight run or folded back: plain end
    const p = intersect(add(J, pl, h), vd, add(J, perp(vo), -ho), vo);
    const m = intersect(add(J, pl, -h), vd, add(J, perp(vo), ho), vo);
    const lim = 4 * Math.max(h, ho);
    if (!p || !m || dist(p, J) > lim || dist(m, J) > lim) return butt(Math.max(h, ho));
    return [p, m];
  }
  if (others.length >= 2) return butt(Math.max(...others.map((o) => o.w.thickness / 2)));
  const host = hostAt(J, walls, w);
  if (host) {
    const hf = wallFrame(host);
    const p = intersect(add(J, pl, h), vd, host.a, hf.u);
    const m = intersect(add(J, pl, -h), vd, host.a, hf.u);
    if (p && m && dist(p, J) < 1 && dist(m, J) < 1) return [p, m];
  }
  return butt();
}

/** Opening gaps on a wall, metres from a, clamped and merged. */
export function wallCuts(w: Wall, L: number, openings: Opening[]): [number, number][] {
  const raw = openings
    .filter((o) => o.wallId === w.id)
    .map((o) => [Math.max(0, o.t - o.width / 2), Math.min(L, o.t + o.width / 2)] as [number, number])
    .filter(([a, b]) => b - a > 1e-3)
    .sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  for (const c of raw) {
    const last = out[out.length - 1];
    if (last && c[0] <= last[1]) last[1] = Math.max(last[1], c[1]);
    else out.push([c[0], c[1]]);
  }
  return out;
}

/** Outlines of every wall (one level) with joins and opening gaps. */
export function wallGeoms(walls: Wall[], openings: Opening[]): Map<Id, WallGeom> {
  const out = new Map<Id, WallGeom>();
  for (const w of walls) {
    const f = wallFrame(w);
    if (f.L < 1e-6) continue;
    // At end a the away direction is u, so its +left side is the +n face; at end b it is reversed.
    const [a1, a2] = endCorners(w, 'a', walls);
    const [b1, b2] = endCorners(w, 'b', walls);
    const aP = a1;
    const aM = a2;
    const bP = b2;
    const bM = b1;
    const cuts = wallCuts(w, f.L, openings);
    const P = (s: number) => wallPt(w, f, s, f.h);
    const M = (s: number) => wallPt(w, f, s, -f.h);
    const pieces: Vec2[][] = [];
    let start: { p: Vec2; m: Vec2 } | null = { p: aP, m: aM };
    let s0 = 0;
    for (const [c0, c1] of cuts) {
      if (start && c0 - s0 > 1e-3) pieces.push([start.p, P(c0), M(c0), start.m]);
      start = { p: P(c1), m: M(c1) };
      s0 = c1;
    }
    if (start && f.L - s0 > 1e-3) pieces.push([start.p, bP, bM, start.m]);
    out.set(w.id, { wall: w, f, aP, aM, bP, bM, outline: [aP, bP, bM, aM], pieces, cuts });
  }
  return out;
}

// ------------------------------------------------------------------ rooms (faces of the wall graph)
export interface Face {
  pts: Vec2[];
  /** Wall id of the edge pts[i] → pts[i+1]. */
  wallIds: Id[];
  area: number; // signed; bounded faces are > 0
}

/** Bounded faces of the wall centre-line graph (one level). Ends, T-junctions and crossings all split edges. */
export function wallFaces(walls: Wall[]): Face[] {
  const nodes: Vec2[] = [];
  const nodeOf = (p: Vec2) => {
    for (let i = 0; i < nodes.length; i++) if (near(nodes[i], p, EPS)) return i;
    nodes.push({ x: p.x, y: p.y });
    return nodes.length - 1;
  };
  const edges = new Map<string, { a: number; b: number; wall: Id }>();
  // A wall that stops at another wall's face (not its centre line) joins that centre line in the graph.
  const live = walls
    .filter((w) => dist(w.a, w.b) > EPS)
    .map((w, _i, all) => {
      const fix = (p: Vec2) => {
        if (endsAt(p, all, w).length) return p;
        const host = hostAt(p, all, w);
        return host ? segDist(p, host.a, host.b).at : p;
      };
      const a = fix(w.a);
      const b = fix(w.b);
      return a === w.a && b === w.b ? w : { ...w, a, b };
    });
  for (const w of live) {
    const f = wallFrame(w);
    const ss = [0, f.L];
    for (const o of live) {
      if (o === w) continue;
      for (const p of [o.a, o.b]) {
        const q = sub(p, w.a);
        const s = dot(q, f.u);
        if (s > EPS && s < f.L - EPS && Math.abs(dot(q, f.n)) <= Math.max(f.h, EPS)) ss.push(s);
      }
      // proper crossings
      const fo = wallFrame(o);
      const x = intersect(w.a, f.u, o.a, fo.u);
      if (x) {
        const s = dot(sub(x, w.a), f.u);
        const so = dot(sub(x, o.a), fo.u);
        if (s > EPS && s < f.L - EPS && so > -EPS && so < fo.L + EPS) ss.push(s);
      }
    }
    ss.sort((p, q) => p - q);
    let prev = nodeOf(w.a);
    for (let i = 1; i < ss.length; i++) {
      if (ss[i] - ss[i - 1] < EPS) continue;
      const nb = nodeOf(i === ss.length - 1 ? w.b : wallPt(w, f, ss[i]));
      if (nb !== prev) {
        const key = prev < nb ? `${prev}:${nb}` : `${nb}:${prev}`;
        if (!edges.has(key)) edges.set(key, { a: prev, b: nb, wall: w.id });
      }
      prev = nb;
    }
  }
  // half-edges sorted by angle around each node
  const out: { to: number; ang: number; wall: Id }[][] = nodes.map(() => []);
  for (const e of edges.values()) {
    const A = nodes[e.a];
    const B = nodes[e.b];
    out[e.a].push({ to: e.b, ang: Math.atan2(B.y - A.y, B.x - A.x), wall: e.wall });
    out[e.b].push({ to: e.a, ang: Math.atan2(A.y - B.y, A.x - B.x), wall: e.wall });
  }
  for (const l of out) l.sort((p, q) => p.ang - q.ang);
  const used = new Set<string>();
  const faces: Face[] = [];
  for (let s = 0; s < nodes.length; s++) {
    for (const h of out[s]) {
      if (used.has(`${s}>${h.to}`)) continue;
      const pts: Vec2[] = [];
      const ids: Id[] = [];
      let a = s;
      let he = h;
      let guard = 0;
      while (!used.has(`${a}>${he.to}`) && guard++ < 10000) {
        used.add(`${a}>${he.to}`);
        pts.push(nodes[a]);
        ids.push(he.wall);
        const b = he.to;
        const list = out[b];
        const back = list.findIndex((x) => x.to === a);
        // next = the edge just clockwise (algebraic) of the way back: traces bounded faces with positive area
        he = list[(back - 1 + list.length) % list.length];
        a = b;
      }
      const clean = dropSpikes(pts, ids);
      if (clean.pts.length < 3) continue;
      const area = polyArea(clean.pts);
      if (area > 1e-4) faces.push({ pts: clean.pts, wallIds: clean.ids, area });
    }
  }
  return faces;
}

/** Remove there-and-back excursions (dangling walls) from a face loop. */
function dropSpikes(pts: Vec2[], ids: Id[]) {
  const P = pts.slice();
  const I = ids.slice();
  let changed = true;
  while (changed && P.length >= 3) {
    changed = false;
    for (let k = 0; k < P.length; k++) {
      const prev = P[(k - 1 + P.length) % P.length];
      const next = P[(k + 1) % P.length];
      if (near(prev, next, 1e-6)) {
        const kn = (k + 1) % P.length;
        const kp = (k - 1 + P.length) % P.length;
        I[kp] = I[kn];
        const drop = [k, kn].sort((x, y) => y - x);
        for (const d of drop) {
          P.splice(d, 1);
          I.splice(d, 1);
        }
        changed = true;
        break;
      }
    }
  }
  // merge collinear runs
  for (let k = 0; P.length > 3 && k < P.length; ) {
    const a = P[(k - 1 + P.length) % P.length];
    const b = P[k];
    const c = P[(k + 1) % P.length];
    if (Math.abs(cross(sub(b, a), sub(c, b))) < 1e-7 && dot(sub(b, a), sub(c, b)) > 0 && I[(k - 1 + P.length) % P.length] === I[k]) {
      P.splice(k, 1);
      I.splice(k, 1);
    } else k++;
  }
  return { pts: P, ids: I };
}

/** The smallest bounded face holding p, or null. */
export function faceAt(faces: Face[], p: Vec2): Face | null {
  let best: Face | null = null;
  for (const f of faces) if (pointInPoly(p, f.pts) && (!best || f.area < best.area)) best = f;
  return best;
}

/** A face shrunk to the wall faces: each edge moves in by half its wall's thickness. */
export function netPolygon(face: Face, walls: Wall[]): Vec2[] {
  const th = new Map(walls.map((w) => [w.id, w.thickness / 2]));
  const n = face.pts.length;
  const lines = face.pts.map((p, i) => {
    const q = face.pts[(i + 1) % n];
    const d = norm(sub(q, p));
    const inward = perp(d); // area > 0 → interior on the perp side
    const h = th.get(face.wallIds[i]) ?? 0;
    return { p: add(p, inward, h), d, inward, h };
  });
  return face.pts.map((p, i) => {
    const l0 = lines[(i - 1 + n) % n];
    const l1 = lines[i];
    return intersect(l0.p, l0.d, l1.p, l1.d) ?? add(p, l1.inward, l1.h);
  });
}

/** A label point well inside a polygon: the centroid if inside, else the best of a coarse grid. */
export function labelPoint(pts: Vec2[], fallback?: Vec2): Vec2 {
  const c = polyCentroid(pts);
  if (pointInPoly(c, pts)) return c;
  const b = boxOf(pts);
  let best: Vec2 | null = null;
  let bestD = -1;
  for (let i = 1; i < 12; i++)
    for (let j = 1; j < 12; j++) {
      const p = v(b.x0 + ((b.x1 - b.x0) * i) / 12, b.y0 + ((b.y1 - b.y0) * j) / 12);
      if (!pointInPoly(p, pts)) continue;
      let d = Infinity;
      for (let k = 0; k < pts.length; k++) d = Math.min(d, segDist(p, pts[k], pts[(k + 1) % pts.length]).d);
      if (d > bestD) {
        bestD = d;
        best = p;
      }
    }
  return best ?? fallback ?? c;
}

// ------------------------------------------------------------------ items
/** Item corners in plan space (local ±w/2, ±d/2 rotated by rot, clockwise on screen). */
export function itemCorners(it: Pick<Item, 'pos' | 'rot' | 'size'>, pad = 0): Vec2[] {
  const hw = it.size.w / 2 + pad;
  const hd = it.size.d / 2 + pad;
  return [v(-hw, -hd), v(hw, -hd), v(hw, hd), v(-hw, hd)].map((p) => add(it.pos, rot(p, it.rot)));
}
export const itemBox = (it: Pick<Item, 'pos' | 'rot' | 'size'>) => boxOf(itemCorners(it));
/** Plan point → item-local (origin at the centre, +y = front). */
export const toLocal = (it: Pick<Item, 'pos' | 'rot'>, p: Vec2) => rot(sub(p, it.pos), -it.rot);
export const toWorld = (it: Pick<Item, 'pos' | 'rot'>, p: Vec2) => add(it.pos, rot(p, it.rot));

// ------------------------------------------------------------------ hit testing
export type Hit =
  | { kind: 'item'; id: Id }
  | { kind: 'opening'; id: Id }
  | { kind: 'wall'; id: Id; s: number }
  | null;

/** Topmost item under p (items drawn later win). `tol` metres of slack. */
export function hitItem(items: Item[], p: Vec2, tol = 0): Id | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    const l = toLocal(it, p);
    if (Math.abs(l.x) <= it.size.w / 2 + tol && Math.abs(l.y) <= it.size.d / 2 + tol) return it.id;
  }
  return null;
}

export function hitOpening(openings: Opening[], walls: Map<Id, Wall>, p: Vec2, tol = 0): Id | null {
  for (let i = openings.length - 1; i >= 0; i--) {
    const o = openings[i];
    const w = walls.get(o.wallId);
    if (!w) continue;
    const f = wallFrame(w);
    const q = sub(p, w.a);
    const s = dot(q, f.u);
    const off = dot(q, f.n);
    if (Math.abs(s - o.t) <= o.width / 2 + tol && Math.abs(off) <= f.h + tol) return o.id;
  }
  return null;
}

/** Nearest wall whose body is within tol of p (distance to the centre line minus half the thickness). */
export function hitWall(walls: Wall[], p: Vec2, tol = 0): { id: Id; s: number; d: number } | null {
  let best: { id: Id; s: number; d: number } | null = null;
  for (const w of walls) {
    const r = segDist(p, w.a, w.b);
    const d = r.d - w.thickness / 2;
    if (d <= tol && (!best || d < best.d)) best = { id: w.id, s: r.s, d };
  }
  return best;
}

/** One hit, in the order the drawing stacks: openings, then items, then walls. */
export function hitTest(p: Vec2, items: Item[], walls: Wall[], openings: Opening[], tol: number): Hit {
  const byId = new Map(walls.map((w) => [w.id, w]));
  const o = hitOpening(openings, byId, p, tol);
  if (o) return { kind: 'opening', id: o };
  const it = hitItem(items, p, tol * 0.5);
  if (it) return { kind: 'item', id: it };
  const w = hitWall(walls, p, tol);
  if (w) return { kind: 'wall', id: w.id, s: w.s };
  return null;
}

/** Marquee: window (left→right, fully inside) or crossing (right→left, any overlap). */
export function inMarquee(box: Box, pts: Vec2[], crossing: boolean): boolean {
  const b = boxOf(pts);
  if (!crossing) return b.x0 >= box.x0 && b.x1 <= box.x1 && b.y0 >= box.y0 && b.y1 <= box.y1;
  if (b.x1 < box.x0 || b.x0 > box.x1 || b.y1 < box.y0 || b.y0 > box.y1) return false;
  // any corner inside, or any edge crossing the box
  if (pts.some((p) => p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1)) return true;
  const bc = [v(box.x0, box.y0), v(box.x1, box.y0), v(box.x1, box.y1), v(box.x0, box.y1)];
  if (pts.length >= 3 && bc.some((c) => pointInPoly(c, pts))) return true;
  const segs = (q: Vec2[], closed: boolean) => q.map((a, i) => [a, q[(i + 1) % q.length]] as const).slice(0, closed ? q.length : q.length - 1);
  for (const [a, b2] of segs(pts, pts.length > 2)) for (const [c, d] of segs(bc, true)) if (segX(a, b2, c, d)) return true;
  return false;
}

function segX(a: Vec2, b: Vec2, c: Vec2, d: Vec2) {
  const d1 = cross(sub(b, a), sub(c, a));
  const d2 = cross(sub(b, a), sub(d, a));
  const d3 = cross(sub(d, c), sub(a, c));
  const d4 = cross(sub(d, c), sub(b, c));
  return d1 * d2 <= 0 && d3 * d4 <= 0;
}

// ------------------------------------------------------------------ room label placement
/** Signed distance from p to a closed ring's edges: positive inside, negative outside. */
function ringSigned(p: Vec2, ring: Vec2[]): number {
  let d = Infinity;
  for (let k = 0; k < ring.length; k++) d = Math.min(d, segDist(p, ring[k], ring[(k + 1) % ring.length]).d);
  return pointInPoly(p, ring) ? d : -d;
}

/**
 * The visual centre of a room for its label: the "pole of inaccessibility" (the point farthest from every edge,
 * polylabel's cell search) of the room polygon minus its holes, also kept clear of `obstacles` (furniture outlines)
 * when there is room for that. `aspect` (label height / width) squeezes x so a wide label finds wide space.
 * Returns null for an empty polygon.
 */
export function visualCentre(poly: Vec2[], holes: Vec2[][] = [], obstacles: Vec2[][] = [], opts: { aspect?: number; precision?: number } = {}): Vec2 | null {
  if (poly.length < 3) return null;
  const k = opts.aspect ?? 0.45;
  const sq = (p: Vec2): Vec2 => ({ x: p.x * k, y: p.y });
  const P = poly.map(sq);
  const H = holes.map((h) => h.map(sq));
  const pb = boxOf(P);
  // only obstacles that touch the room matter
  const O = obstacles
    .map((o) => o.map(sq))
    .filter((o) => {
      const b = boxOf(o);
      return b.x1 > pb.x0 && b.x0 < pb.x1 && b.y1 > pb.y0 && b.y0 < pb.y1;
    });
  const base = (p: Vec2) => {
    let d = ringSigned(p, P);
    for (const h of H) d = Math.min(d, -ringSigned(p, h));
    return d;
  };
  const withItems = (p: Vec2) => {
    let d = base(p);
    for (const o of O) d = Math.min(d, -ringSigned(p, o));
    return d;
  };
  const search = (f: (p: Vec2) => number): { p: Vec2; d: number } => {
    const w = pb.x1 - pb.x0;
    const h = pb.y1 - pb.y0;
    const size = Math.min(w, h);
    const precision = opts.precision ?? Math.max(0.01, size / 200);
    let best = { p: polyCentroid(P), d: -Infinity };
    best.d = f(best.p);
    if (!(size > 0)) return best;
    type Cell = { c: Vec2; h: number; d: number; max: number };
    const cell = (x: number, y: number, hh: number): Cell => {
      const c = { x, y };
      const d = f(c);
      return { c, h: hh, d, max: d + hh * Math.SQRT2 };
    };
    const q: Cell[] = [];
    const h0 = size / 2;
    for (let x = pb.x0; x < pb.x1; x += size) for (let y = pb.y0; y < pb.y1; y += size) q.push(cell(x + h0, y + h0, h0));
    const box = cell(pb.x0 + w / 2, pb.y0 + h / 2, 0);
    if (box.d > best.d) best = { p: box.c, d: box.d };
    let n = 0;
    while (q.length && n++ < 4000) {
      // pop the most promising cell
      let bi = 0;
      for (let i = 1; i < q.length; i++) if (q[i].max > q[bi].max) bi = i;
      const c = q[bi];
      q[bi] = q[q.length - 1];
      q.pop();
      if (c.d > best.d) best = { p: c.c, d: c.d };
      if (c.max - best.d <= precision) continue;
      const hh = c.h / 2;
      q.push(cell(c.c.x - hh, c.c.y - hh, hh), cell(c.c.x + hh, c.c.y - hh, hh), cell(c.c.x - hh, c.c.y + hh, hh), cell(c.c.x + hh, c.c.y + hh, hh));
    }
    return best;
  };
  const plain = search(base);
  let pick = plain;
  if (O.length) {
    const clear = search(withItems);
    // clear of the furniture when there is a label's worth of free floor (about 0.35 m to the nearest thing)
    if (clear.d >= Math.min(0.35, plain.d * 0.6)) pick = clear;
  }
  return { x: pick.p.x / k, y: pick.p.y };
}
