// Small pure geometry for cleaning AI and imported plans: segments in plan metres (or pixels; nothing here cares).
// Ideas follow the floorplan-to-3d cleanup (MIT, Yytsi): close small gaps, simplify with Douglas-Peucker,
// then square the result up. Written fresh for this codebase; D1's geometry.ts stays the source for the live views.
import type { Vec2 } from '../model.js';

export interface Seg { a: Vec2; b: Vec2 }

export const dist = (p: Vec2, q: Vec2) => Math.hypot(p.x - q.x, p.y - q.y);
export const len = (s: Seg) => dist(s.a, s.b);
export const lerp = (p: Vec2, q: Vec2, t: number): Vec2 => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });

/** Closest point on segment s to p, with its parameter (0 at a, 1 at b). */
export function project(p: Vec2, s: Seg): { t: number; at: Vec2; d: number } {
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  const L2 = dx * dx + dy * dy;
  const t = L2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / L2));
  const at = { x: s.a.x + dx * t, y: s.a.y + dy * t };
  return { t, at, d: dist(p, at) };
}

/** Distance from p to the infinite line through s. */
export function lineDist(p: Vec2, s: Seg) {
  const L = len(s);
  if (L === 0) return dist(p, s.a);
  return Math.abs((s.b.x - s.a.x) * (s.a.y - p.y) - (s.a.x - p.x) * (s.b.y - s.a.y)) / L;
}

/** 'h' (along x), 'v' (along y) or null, for an already squared segment. */
export function axisOf(s: Seg, eps = 1e-6): 'h' | 'v' | null {
  if (Math.abs(s.a.y - s.b.y) <= eps && Math.abs(s.a.x - s.b.x) > eps) return 'h';
  if (Math.abs(s.a.x - s.b.x) <= eps && Math.abs(s.a.y - s.b.y) > eps) return 'v';
  return null;
}

/** Douglas-Peucker simplification of an open polyline (closed: repeat the first point at the end). */
export function douglasPeucker(pts: Vec2[], eps: number): Vec2[] {
  if (pts.length <= 2) return pts.slice();
  const keep = new Array<boolean>(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    let far = -1;
    let best = eps;
    const chord = { a: pts[i], b: pts[j] };
    for (let k = i + 1; k < j; k++) {
      const d = dist(pts[i], pts[j]) === 0 ? dist(pts[k], pts[i]) : lineDist(pts[k], chord);
      if (d > best) {
        best = d;
        far = k;
      }
    }
    if (far >= 0) {
      keep[far] = true;
      stack.push([i, far], [far, j]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

/**
 * Square up a segment: within `tolDeg` of horizontal or vertical it becomes exactly so, about its midpoint
 * (both ends get the mean y, or the mean x). Diagonals further off stay as drawn.
 */
export function snapOrthogonal<T extends Seg>(s: T, tolDeg = 5): T {
  if (len(s) === 0) return s;
  const ang = (Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x) * 180) / Math.PI;
  const r = ((ang % 180) + 180) % 180;
  const fromH = r > 90 ? 180 - r : r; // 0 = horizontal, 90 = vertical
  if (fromH <= tolDeg) {
    const y = (s.a.y + s.b.y) / 2;
    return { ...s, a: { x: s.a.x, y }, b: { x: s.b.x, y } };
  }
  if (90 - fromH <= tolDeg) {
    const x = (s.a.x + s.b.x) / 2;
    return { ...s, a: { x, y: s.a.y }, b: { x, y: s.b.y } };
  }
  return s;
}

/**
 * Weld endpoints that sit within `tol` of each other into one shared point (their mean), so corners close.
 * Then align squared walls again: a weld can tilt a wall by a hair, and the shared point keeps the wall's axis.
 */
export function weldEndpoints<T extends Seg>(segs: T[], tol: number): T[] {
  const pts: { si: number; end: 'a' | 'b'; p: Vec2 }[] = [];
  segs.forEach((s, si) => pts.push({ si, end: 'a', p: s.a }, { si, end: 'b', p: s.b }));
  const parent = pts.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++) if (pts[i].si !== pts[j].si && dist(pts[i].p, pts[j].p) <= tol) parent[find(i)] = find(j);
  const groups = new Map<number, number[]>();
  pts.forEach((_, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), i]));
  const out = segs.map((s) => ({ ...s, a: { ...s.a }, b: { ...s.b } }));
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    // Squared walls vote for the axis they keep: a vertical wall fixes x, a horizontal one fixes y.
    const xs: number[] = [];
    const ys: number[] = [];
    for (const i of g) {
      const ax = axisOf(segs[pts[i].si]);
      if (ax === 'v') xs.push(pts[i].p.x);
      if (ax === 'h') ys.push(pts[i].p.y);
    }
    // A group of only parallel walls (end to end) keeps its own axis; the other coordinate is the plain mean.
    const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
    const x = xs.length ? mean(xs) : mean(g.map((i) => pts[i].p.x));
    const y = ys.length ? mean(ys) : mean(g.map((i) => pts[i].p.y));
    for (const i of g) out[pts[i].si][pts[i].end] = { x, y };
  }
  // Two welds can pull the ends of one squared wall to slightly different lines; keep it squared on their mean.
  return out.map((s, i) => {
    const ax = axisOf(segs[i]);
    if (ax === 'h' && s.a.y !== s.b.y) {
      const y = (s.a.y + s.b.y) / 2;
      return { ...s, a: { ...s.a, y }, b: { ...s.b, y } };
    }
    if (ax === 'v' && s.a.x !== s.b.x) {
      const x = (s.a.x + s.b.x) / 2;
      return { ...s, a: { ...s.a, x }, b: { ...s.b, x } };
    }
    return s;
  });
}

/**
 * Line up squared walls that should share a line: vertical walls whose x differ by at most `tol` get one x (the
 * length-weighted mean), and the same for horizontal walls and y. A hand-drawn or AI-traced plan has walls 2 cm
 * apart that are meant to be one.
 */
export function alignLines<T extends Seg>(segs: T[], tol: number): T[] {
  const out = segs.map((s) => ({ ...s, a: { ...s.a }, b: { ...s.b } }));
  for (const ax of ['h', 'v'] as const) {
    const idx = out.map((s, i) => [s, i] as const).filter(([s]) => axisOf(s) === ax).map(([, i]) => i);
    const key = (i: number) => (ax === 'h' ? out[i].a.y : out[i].a.x);
    idx.sort((i, j) => key(i) - key(j));
    let group: number[] = [];
    const flush = () => {
      if (group.length > 1) {
        let wsum = 0;
        let vsum = 0;
        for (const i of group) {
          const w = Math.max(len(out[i]), 1e-6);
          wsum += w;
          vsum += key(i) * w;
        }
        const v = vsum / wsum;
        for (const i of group) {
          if (ax === 'h') out[i].a.y = out[i].b.y = v;
          else out[i].a.x = out[i].b.x = v;
        }
      }
      group = [];
    };
    for (const i of idx) {
      if (group.length && key(i) - key(group[0]) > tol) flush();
      group.push(i);
    }
    flush();
  }
  return out;
}

/**
 * Merge squared segments that lie on one line (offset within `tol`) and overlap or nearly touch (gap <= `gap`).
 * Diagonal segments pass through untouched. The merged wall keeps the first wall's other fields.
 */
export function mergeCollinear<T extends Seg>(segs: T[], tol: number, gap = tol): T[] {
  const rest: T[] = [];
  const lines: { ax: 'h' | 'v'; off: number; lo: number; hi: number; s: T }[] = [];
  for (const s of segs) {
    const ax = axisOf(s);
    if (!ax) {
      rest.push(s);
      continue;
    }
    const off = ax === 'h' ? s.a.y : s.a.x;
    const [p, q] = ax === 'h' ? [s.a.x, s.b.x] : [s.a.y, s.b.y];
    lines.push({ ax, off, lo: Math.min(p, q), hi: Math.max(p, q), s });
  }
  lines.sort((m, n) => (m.ax === n.ax ? m.off - n.off || m.lo - n.lo : m.ax < n.ax ? -1 : 1));
  const merged: typeof lines = [];
  let changed = true;
  let cur = lines;
  while (changed) {
    changed = false;
    merged.length = 0;
    for (const l of cur) {
      const hit = merged.find((m) => m.ax === l.ax && Math.abs(m.off - l.off) <= tol && l.lo <= m.hi + gap && l.hi >= m.lo - gap);
      if (hit) {
        const wa = hit.hi - hit.lo;
        const wb = l.hi - l.lo;
        hit.off = wa + wb > 0 ? (hit.off * wa + l.off * wb) / (wa + wb) : hit.off;
        hit.lo = Math.min(hit.lo, l.lo);
        hit.hi = Math.max(hit.hi, l.hi);
        changed = true;
      } else merged.push({ ...l });
    }
    cur = merged.slice();
  }
  const back = cur.map((m) =>
    m.ax === 'h' ? { ...m.s, a: { x: m.lo, y: m.off }, b: { x: m.hi, y: m.off } } : { ...m.s, a: { x: m.off, y: m.lo }, b: { x: m.off, y: m.hi } },
  );
  return [...back, ...rest];
}

/**
 * Close loops: an endpoint that stops short of (or runs past) another wall by at most `tol` is moved onto that
 * wall's line, so rooms are closed. Only squared walls extend/trim; the end moves along its own wall's axis.
 */
export function closeGaps<T extends Seg>(segs: T[], tol: number, movable: (i: number) => boolean = () => true): T[] {
  const out = segs.map((s) => ({ ...s, a: { ...s.a }, b: { ...s.b } }));
  for (let i = 0; i < out.length; i++) {
    if (!movable(i)) continue;
    const ax = axisOf(out[i]);
    if (!ax) continue;
    for (const end of ['a', 'b'] as const) {
      const p = out[i][end];
      const other = end === 'a' ? out[i].b : out[i].a;
      // already touching another wall? then leave it
      if (out.some((s, j) => j !== i && project(p, s).d <= 1e-6)) continue;
      let best: { d: number; q: Vec2 } | null = null;
      for (let j = 0; j < out.length; j++) {
        if (j === i) continue;
        const ox = axisOf(out[j]);
        if (!ox || ox === ax) continue; // only perpendicular walls stop a wall
        const s = out[j];
        // where our line meets theirs
        const q = ax === 'h' ? { x: s.a.x, y: p.y } : { x: p.x, y: s.a.y };
        const along = ax === 'h' ? Math.abs(q.x - p.x) : Math.abs(q.y - p.y);
        if (along > tol) continue;
        // the meeting point has to be on their wall (within tol of its ends)
        if (project(q, s).d > tol) continue;
        // and moving must not flip our wall over its other end
        const before = ax === 'h' ? Math.sign(p.x - other.x) : Math.sign(p.y - other.y);
        const after = ax === 'h' ? Math.sign(q.x - other.x) : Math.sign(q.y - other.y);
        if (before !== after) continue;
        if (!best || along < best.d) best = { d: along, q };
      }
      if (best) out[i][end] = best.q;
    }
  }
  return out;
}

/**
 * Join collinear squared segments across a gap of up to `maxGap` when one of `points` (door/window centres) sits
 * in the gap: a traced wall that stops at each side of a door is one wall with an opening in it.
 */
export function bridgeGaps<T extends Seg>(segs: T[], points: Vec2[], maxGap: number, tol = 0.1): T[] {
  let out = segs.slice();
  for (let guard = 0; guard < 200; guard++) {
    let joined = false;
    outer: for (let i = 0; i < out.length; i++) {
      const ax = axisOf(out[i]);
      if (!ax) continue;
      for (let j = 0; j < out.length; j++) {
        if (i === j || axisOf(out[j]) !== ax) continue;
        const p = out[i];
        const q = out[j];
        const off = ax === 'h' ? p.a.y : p.a.x;
        if (Math.abs((ax === 'h' ? q.a.y : q.a.x) - off) > tol) continue;
        const pHi = ax === 'h' ? Math.max(p.a.x, p.b.x) : Math.max(p.a.y, p.b.y);
        const pLo = ax === 'h' ? Math.min(p.a.x, p.b.x) : Math.min(p.a.y, p.b.y);
        const qLo = ax === 'h' ? Math.min(q.a.x, q.b.x) : Math.min(q.a.y, q.b.y);
        const qHi = ax === 'h' ? Math.max(q.a.x, q.b.x) : Math.max(q.a.y, q.b.y);
        const gap = qLo - pHi;
        if (gap <= 0 || gap > maxGap) continue;
        const hit = points.some((pt) => {
          const along = ax === 'h' ? pt.x : pt.y;
          const across = ax === 'h' ? pt.y : pt.x;
          return Math.abs(across - off) <= Math.max(tol, 0.3) && along >= pHi - 0.05 && along <= qLo + 0.05;
        });
        if (!hit) continue;
        const lo = Math.min(pLo, qLo);
        const hi = Math.max(pHi, qHi);
        const merged = (ax === 'h' ? { ...p, a: { x: lo, y: off }, b: { x: hi, y: off } } : { ...p, a: { x: off, y: lo }, b: { x: off, y: hi } }) as T;
        out = out.filter((_, k) => k !== i && k !== j);
        out.push(merged);
        joined = true;
        break outer;
      }
    }
    if (!joined) break;
  }
  return out;
}

/** Chain segments that share endpoints (within tol) into polylines, for Douglas-Peucker. */
export function chains<T extends Seg>(segs: T[], tol: number): { pts: Vec2[]; src: T[] }[] {
  const used = new Array<boolean>(segs.length).fill(false);
  const out: { pts: Vec2[]; src: T[] }[] = [];
  const degree = (p: Vec2) => segs.filter((s) => dist(s.a, p) <= tol || dist(s.b, p) <= tol).length;
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const pts = [segs[i].a, segs[i].b];
    const src = [segs[i]];
    const grow = (atEnd: boolean) => {
      for (;;) {
        const tip = atEnd ? pts[pts.length - 1] : pts[0];
        if (degree(tip) !== 2) return; // stop at junctions and free ends
        const j = segs.findIndex((s, k) => !used[k] && (dist(s.a, tip) <= tol || dist(s.b, tip) <= tol));
        if (j < 0) return;
        used[j] = true;
        src.push(segs[j]);
        const next = dist(segs[j].a, tip) <= tol ? segs[j].b : segs[j].a;
        if (atEnd) pts.push(next);
        else pts.unshift(next);
      }
    };
    grow(true);
    grow(false);
    out.push({ pts, src });
  }
  return out;
}

/** Axis-aligned bounds of a rectangle w x d centred at c, turned by rot radians. */
export function rotatedHalf(w: number, d: number, rot: number) {
  const c = Math.abs(Math.cos(rot));
  const s = Math.abs(Math.sin(rot));
  return { hx: (c * w + s * d) / 2, hy: (s * w + c * d) / 2 };
}

export interface Box { x0: number; y0: number; x1: number; y1: number }
export const boxOf = (c: Vec2, hx: number, hy: number): Box => ({ x0: c.x - hx, y0: c.y - hy, x1: c.x + hx, y1: c.y + hy });
/** Overlap depth on each axis (<= 0 means apart on that axis). */
export function overlap(p: Box, q: Box) {
  return { ox: Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0), oy: Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0) };
}

/** Even-odd point in polygon. */
export function inPolygon(p: Vec2, poly: Vec2[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Snap an angle (radians) to the nearest quarter turn when it is within tolDeg of one. */
export function snapQuarter(rot: number, tolDeg = 8) {
  const q = Math.PI / 2;
  const n = Math.round(rot / q);
  const r = Math.abs(rot - n * q) <= (tolDeg * Math.PI) / 180 ? n * q : rot;
  const two = Math.PI * 2;
  return ((r % two) + two) % two;
}
