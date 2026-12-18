// Walkthrough space: what a person standing in the cottage bumps into, where the doors are, where to start.
// Pure functions over the DesignDoc (no THREE, no React) so they can be unit tested.
//
// Walls are capsules round their centre line (radius = half the thickness). A door or a plain opening cuts a gap
// in its wall; windows do not. Tall floor items are convex boxes. Door leaves are thin capsules that move with
// the door's open amount, so a shut door blocks its gap and an open one blocks the floor it swings over.
import { levelZ, type DesignDoc, type Id, type Item, type Opening, type Vec2, type Wall } from '../model';

export const EYE = 1.6;
export const BODY_R = 0.22;
export const WALK_SPEED = 1.4; // m/s
export const RUN_SPEED = 2.8;

// ------------------------------------------------------------------ small vector helpers
export const v = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
export const cross = (a: Vec2, b: Vec2) => a.x * b.y - a.y * b.x;
export const len = (a: Vec2) => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
export const norm = (a: Vec2): Vec2 => {
  const l = len(a);
  return l > 1e-12 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
};
export const lerp2 = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
/** Left of a direction as drawn on the plan (y down): (1,0) → (0,-1), i.e. up the screen. */
export const leftOf = (u: Vec2): Vec2 => ({ x: u.y, y: -u.x });

/** Closest point on segment ab to p, and its parameter 0..1. */
export function closestOnSeg(p: Vec2, a: Vec2, b: Vec2): { q: Vec2; t: number } {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 1e-12 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  return { q: add(a, mul(ab, t)), t };
}

/** Do segments p1p2 and q1q2 properly cross (touching ends count)? */
export function segsCross(p1: Vec2, p2: Vec2, q1: Vec2, q2: Vec2): boolean {
  const r = sub(p2, p1);
  const s = sub(q2, q1);
  const den = cross(r, s);
  if (Math.abs(den) < 1e-12) return false; // parallel: treated as not crossing (walls are thick; caught by distance)
  const qp = sub(q1, p1);
  const t = cross(qp, s) / den;
  const u = cross(qp, r) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

/** Shortest distance between two segments. */
export function segSegDist(p1: Vec2, p2: Vec2, q1: Vec2, q2: Vec2): number {
  if (segsCross(p1, p2, q1, q2)) return 0;
  return Math.min(
    dist(p1, closestOnSeg(p1, q1, q2).q),
    dist(p2, closestOnSeg(p2, q1, q2).q),
    dist(q1, closestOnSeg(q1, p1, p2).q),
    dist(q2, closestOnSeg(q2, p1, p2).q),
  );
}

// ------------------------------------------------------------------ colliders
export interface Capsule {
  a: Vec2;
  b: Vec2;
  r: number;
  kind: 'wall' | 'door' | 'rail';
  id: Id;
}
/** Convex polygon (item footprint), counter-clockwise or clockwise, no repeat of the first point. */
export interface Poly {
  pts: Vec2[];
  id: Id;
}
export interface World {
  caps: Capsule[];
  polys: Poly[];
}

const isWalkableOpening = (o: Opening) => o.kind === 'door' || o.kind === 'opening';

/** Wall frame: start, unit direction, left normal, length. */
export function wallFrame(w: Wall) {
  const d = sub(w.b, w.a);
  const L = len(d);
  const u = L > 1e-9 ? mul(d, 1 / L) : v(1, 0);
  return { a: w.a, u, n: leftOf(u), L };
}

/**
 * Wall centre-line capsules for one level. Door and plain-opening spans are left open (unless `closeDoors`),
 * windows stay solid. Pieces next to a gap are shortened by the wall radius so the round cap ends at the jamb.
 */
export function wallCapsules(doc: DesignDoc, level: number, opts: { closeDoors?: boolean } = {}): Capsule[] {
  const out: Capsule[] = [];
  for (const w of doc.walls) {
    if (w.level !== level) continue;
    const { a, u, L } = wallFrame(w);
    const r = w.thickness / 2;
    const gaps: [number, number][] = opts.closeDoors
      ? []
      : doc.openings
          .filter((o) => o.wallId === w.id && isWalkableOpening(o))
          .map((o): [number, number] => [Math.max(0, o.t - o.width / 2), Math.min(L, o.t + o.width / 2)])
          .filter(([s0, s1]) => s1 > s0)
          .sort((p, q) => p[0] - q[0]);
    // merge overlapping gaps
    const merged: [number, number][] = [];
    for (const g of gaps) {
      const last = merged[merged.length - 1];
      if (last && g[0] <= last[1]) last[1] = Math.max(last[1], g[1]);
      else merged.push([...g]);
    }
    let s = 0;
    let startCut = false;
    const pieces: [number, number, boolean, boolean][] = [];
    for (const [g0, g1] of merged) {
      if (g0 > s) pieces.push([s, g0, startCut, true]);
      s = g1;
      startCut = true;
    }
    if (s < L) pieces.push([s, L, startCut, false]);
    for (const [s0, s1, cut0, cut1] of pieces) {
      let p0 = s0 + (cut0 ? r : 0);
      let p1 = s1 - (cut1 ? r : 0);
      let rr = r;
      if (p1 < p0) {
        const m = (s0 + s1) / 2;
        rr = Math.min(r, (s1 - s0) / 2);
        p0 = p1 = m;
      }
      out.push({ a: add(a, mul(u, p0)), b: add(a, mul(u, p1)), r: rr, kind: 'wall', id: w.id });
    }
  }
  return out;
}

/** Footprint corners of an item in plan space (rotation clockwise on screen). */
export function itemCorners(it: Pick<Item, 'pos' | 'rot' | 'size'>, grow = 0): Vec2[] {
  const c = Math.cos(it.rot);
  const s = Math.sin(it.rot);
  const hw = it.size.w / 2 + grow;
  const hd = it.size.d / 2 + grow;
  return [v(-hw, -hd), v(hw, -hd), v(hw, hd), v(-hw, hd)].map((p) => v(it.pos.x + p.x * c - p.y * s, it.pos.y + p.x * s + p.y * c));
}

export const isStair = (it: Item) => /stair/i.test(it.type);

/** Items a person cannot walk through: on the floor (bottom below chest) and taller than a shin. Rugs, art, wall
 * cabinets and lights do not count. Stairs are handled separately (they are walkable ramps). */
export function blocksWalking(it: Item): boolean {
  if (isStair(it) || /^rug|\.rug|rug\./i.test(it.type)) return false;
  return it.elev < 1.0 && it.elev + it.size.h > 0.3;
}

export function itemPolys(doc: DesignDoc, level: number): Poly[] {
  return doc.items.filter((it) => it.level === level && blocksWalking(it)).map((it) => ({ pts: itemCorners(it), id: it.id }));
}

// ------------------------------------------------------------------ doors
export type LeafMotion = 'swing' | 'slide' | 'none';
export interface DoorInfo {
  id: Id;
  wallId: Id;
  level: number;
  type: string;
  /** Centre of the opening on the wall centre line. */
  c: Vec2;
  /** Unit along the wall (a→b) and its left normal. */
  u: Vec2;
  n: Vec2;
  width: number;
  height: number;
  /** Wall thickness (for leaf placement). */
  thick: number;
  exterior: boolean;
  motion: LeafMotion;
  /** One entry per leaf: hinge point, closed direction (unit, from the hinge across the gap), leaf length. */
  leaves: { hinge: Vec2; closed: Vec2; length: number }[];
  /** Unit normal of the side the door swings to. */
  swingTo: Vec2;
}

export function leafMotionFor(o: Opening): LeafMotion {
  if (o.kind !== 'door') return 'none';
  if (/pocket|slid|barn|bypass/i.test(o.type)) return 'slide';
  if (/arch|cased|opening/i.test(o.type)) return 'none';
  return 'swing';
}

/** Middle of a level's exterior walls (the footprint centre if there are none) — the same point the 3D view uses to
 * tell a wall's outside from its inside. */
export function exteriorMid(doc: DesignDoc, level: number): Vec2 {
  const ext = doc.walls.filter((w) => w.level === level && w.kind === 'exterior');
  if (!ext.length) return v(doc.footprint.w / 2, doc.footprint.d / 2);
  let x = 0;
  let y = 0;
  for (const w of ext) {
    x += w.a.x + w.b.x;
    y += w.a.y + w.b.y;
  }
  return v(x / (2 * ext.length), y / (2 * ext.length));
}

export function doorsOf(doc: DesignDoc, level?: number): DoorInfo[] {
  const walls = new Map(doc.walls.map((w) => [w.id, w]));
  const mids = new Map<number, Vec2>();
  const out: DoorInfo[] = [];
  for (const o of doc.openings) {
    if (!isWalkableOpening(o)) continue;
    const w = walls.get(o.wallId);
    if (!w || (level !== undefined && w.level !== level)) continue;
    const { a, u, n } = wallFrame(w);
    const c = add(a, mul(u, o.t));
    const s0 = add(c, mul(u, -o.width / 2));
    const s1 = add(c, mul(u, o.width / 2));
    const motion = leafMotionFor(o);
    const double = /double|french/i.test(o.type) && motion === 'swing';
    const hingeB = o.hinge === 'b';
    const leaves =
      motion === 'none'
        ? []
        : double
          ? [
              { hinge: s0, closed: u, length: o.width / 2 },
              { hinge: s1, closed: mul(u, -1), length: o.width / 2 },
            ]
          : [hingeB ? { hinge: s1, closed: mul(u, -1), length: o.width } : { hinge: s0, closed: u, length: o.width }];
    out.push({
      id: o.id,
      wallId: w.id,
      level: w.level,
      type: o.type,
      c,
      u,
      n,
      width: o.width,
      height: o.height,
      thick: w.thickness,
      exterior: w.kind === 'exterior',
      motion,
      leaves,
      // no swing side given: outside doors swing in, inside doors swing to the wall's left (as the 3D view draws them)
      swingTo:
        o.swingLeft === true
          ? n
          : o.swingLeft === false
            ? mul(n, -1)
            : w.kind === 'exterior'
              ? (() => {
                  if (!mids.has(w.level)) mids.set(w.level, exteriorMid(doc, w.level));
                  return dot(sub(c, mids.get(w.level)!), n) >= 0 ? mul(n, -1) : n;
                })()
              : n,
    });
  }
  return out;
}

/** Signed plan angle (radians, clockwise on screen) that turns a leaf from shut to fully open. */
export function swingAngle(door: DoorInfo, leaf: DoorInfo['leaves'][number]): number {
  return cross(leaf.closed, door.swingTo) >= 0 ? Math.PI / 2 : -Math.PI / 2;
}

/** Where each leaf of a door is, for an open amount 0 (shut) .. 1 (open): segment from the hinge to the tip. */
export function leafSegments(door: DoorInfo, open: number): [Vec2, Vec2][] {
  return door.leaves.map((lf) => {
    if (door.motion === 'slide') {
      // slides along the wall, back over the solid wall beside the gap
      const off = mul(lf.closed, -lf.length * open * 0.92);
      const h = add(lf.hinge, off);
      return [h, add(h, mul(lf.closed, lf.length))];
    }
    const ang = swingAngle(door, lf) * open;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const d = v(lf.closed.x * c - lf.closed.y * s, lf.closed.x * s + lf.closed.y * c);
    return [lf.hinge, add(lf.hinge, mul(d, lf.length))];
  });
}

/**
 * Where a door's leaves really are, when the 3D scene knows better than the doc (the drawn leaf is the truth: what
 * you see is what you bump into). Plan segments hinge → tip, or null to work them out from the doc.
 */
export type LeafOverride = (doorId: Id, open: number) => [Vec2, Vec2][] | null;

/** Door leaves as colliders. A slide door's leaf sits in/against the wall and never blocks once open. */
export function doorCapsules(doors: DoorInfo[], open: (id: Id) => number, override?: LeafOverride): Capsule[] {
  const out: Capsule[] = [];
  for (const d of doors) {
    const o = open(d.id);
    if (d.motion === 'none') continue;
    if (d.motion === 'slide' && o > 0.6) continue;
    for (const [a, b] of override?.(d.id, o) ?? leafSegments(d, o)) out.push({ a, b, r: 0.025, kind: 'door', id: d.id });
  }
  return out;
}

// ------------------------------------------------------------------ stairs (simple ramps between levels)
export interface Stair {
  id: Id;
  level: number; // bottom level
  corners: Vec2[]; // footprint, from itemCorners: [back-left, back-right, front-right, front-left] in item frame
  front: Vec2; // midpoint of the bottom (entry) edge
  up: Vec2; // unit, from the bottom edge toward the top edge
  run: number; // horizontal length
  rise: number;
}

/**
 * The flight the 3D view draws when a two-storey doc has no stair of its own (three/solids.ts stairPlan: a straight
 * flight along the inside of the right-hand exterior wall, climbing toward the back). Same numbers, so you walk up
 * the steps you see.
 */
export function standInStair(doc: DesignDoc): Stair | null {
  const fp = doc.footprint;
  if (fp.stories !== 2 || doc.items.some(isStair)) return null;
  const t = Math.max(0.1, ...doc.walls.filter((w) => w.kind === 'exterior').map((w) => w.thickness));
  const H = fp.ceiling + fp.floorDepth;
  const n = Math.ceil(H / 0.19);
  const width = Math.min(0.95, fp.w / 3);
  const y0 = fp.d - t - 0.3;
  const tread = Math.max(0.18, Math.min(0.27, (y0 - t - 0.9) / (n - 1)));
  const run = n * tread; // the last rise lands on the upper floor one tread beyond the last step
  const x1 = fp.w - t;
  const x0 = x1 - width;
  const yb = Math.max(t, y0 - run);
  const corners = [v(x0, yb), v(x1, yb), v(x1, y0), v(x0, y0)];
  return { id: 'stand-in-stair', level: 0, corners, front: v((x0 + x1) / 2, y0), up: v(0, -1), run: y0 - yb, rise: levelZ(doc, 1) - levelZ(doc, 0) };
}

/** Stairs are items whose type contains "stair" (or the 3D view's stand-in flight). You step on at the item's front
 * (+y local) and climb toward the back. Each rises one level. */
export function stairsOf(doc: DesignDoc): Stair[] {
  const top = doc.footprint.stories > 1 ? 1 : 0;
  const standIn = standInStair(doc);
  if (standIn) return [standIn];
  return doc.items
    .filter((it) => isStair(it) && it.level + 1 <= top)
    .map((it) => {
      const corners = itemCorners(it);
      const front = lerp2(corners[2], corners[3], 0.5);
      const back = lerp2(corners[0], corners[1], 0.5);
      return {
        id: it.id,
        level: it.level,
        corners,
        front,
        up: norm(sub(back, front)),
        run: dist(front, back),
        rise: levelZ(doc, it.level + 1) - levelZ(doc, it.level),
      };
    });
}

/** 0 at the bottom edge, 1 at the top edge (unclamped). */
export const stairProgress = (s: Stair, p: Vec2) => dot(sub(p, s.front), s.up) / Math.max(1e-6, s.run);

export function insideConvex(p: Vec2, pts: Vec2[]): boolean {
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const c = cross(sub(pts[(i + 1) % pts.length], pts[i]), sub(p, pts[i]));
    if (Math.abs(c) < 1e-12) continue;
    const sg = Math.sign(c);
    if (sign === 0) sign = sg;
    else if (sg !== sign) return false;
  }
  return true;
}

const edge = (pts: Vec2[], i: number, id: Id): Capsule => ({ a: pts[i], b: pts[(i + 1) % pts.length], r: 0.03, kind: 'rail', id });

/**
 * Everything solid for a person on `level` (or on stair `onStair`). Off a stair, the stairs going up from this level
 * can only be entered from their bottom edge and the stairwells coming up from the level below only from their top edge.
 */
export function worldFor(doc: DesignDoc, level: number, open: (id: Id) => number, onStair?: Stair | null, leaves?: LeafOverride): World {
  if (onStair) {
    const lvl = level;
    return {
      caps: [...wallCapsules(doc, lvl), edge(onStair.corners, 1, onStair.id), edge(onStair.corners, 3, onStair.id)],
      polys: [],
    };
  }
  const caps = [...wallCapsules(doc, level), ...doorCapsules(doorsOf(doc, level), open, leaves)];
  for (const s of stairsOf(doc)) {
    // corners: 0 back-left, 1 back-right, 2 front-right, 3 front-left. Edges: 0 back, 1 right, 2 front, 3 left.
    if (s.level === level) caps.push(edge(s.corners, 0, s.id), edge(s.corners, 1, s.id), edge(s.corners, 3, s.id));
    else if (s.level + 1 === level) caps.push(edge(s.corners, 1, s.id), edge(s.corners, 2, s.id), edge(s.corners, 3, s.id));
  }
  return { caps, polys: itemPolys(doc, level) };
}

// ------------------------------------------------------------------ collision resolution
function pushOutCapsule(p: Vec2, R: number, c: Capsule, prev: Vec2): Vec2 | null {
  const { q } = closestOnSeg(p, c.a, c.b);
  const d = sub(p, q);
  const l = len(d);
  const need = R + c.r;
  if (l >= need) return null;
  let nrm: Vec2;
  if (l > 1e-9) nrm = mul(d, 1 / l);
  else {
    // exactly on the centre line: push back to the side we came from
    const segN = leftOf(norm(sub(c.b, c.a)));
    nrm = dot(sub(prev, q), segN) >= 0 ? segN : mul(segN, -1);
    if (len(segN) < 1e-9) nrm = norm(sub(prev, q));
  }
  return add(q, mul(nrm, need));
}

function pushOutPoly(p: Vec2, R: number, poly: Poly): Vec2 | null {
  const pts = poly.pts;
  let best: { q: Vec2; d: number; i: number } | null = null;
  for (let i = 0; i < pts.length; i++) {
    const { q } = closestOnSeg(p, pts[i], pts[(i + 1) % pts.length]);
    const d = dist(p, q);
    if (!best || d < best.d) best = { q, d, i };
  }
  if (!best) return null;
  const inside = insideConvex(p, pts);
  if (!inside && best.d >= R) return null;
  if (inside) {
    // out through the nearest edge
    const dir = best.d > 1e-9 ? norm(sub(best.q, p)) : leftOf(norm(sub(pts[(best.i + 1) % pts.length], pts[best.i])));
    return add(best.q, mul(dir, R));
  }
  return add(best.q, mul(norm(sub(p, best.q)), R));
}

/** One relaxation pass: push the circle out of everything it overlaps. */
export function depenetrate(p: Vec2, R: number, world: World, prev: Vec2 = p, iters = 4): Vec2 {
  let q = p;
  for (let k = 0; k < iters; k++) {
    let moved = false;
    for (const c of world.caps) {
      const r = pushOutCapsule(q, R, c, prev);
      if (r) {
        q = r;
        moved = true;
      }
    }
    for (const poly of world.polys) {
      const r = pushOutPoly(q, R, poly);
      if (r) {
        q = r;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return q;
}

/**
 * Move a circle of radius R from `from` by `delta`, sliding along anything it hits. Sub-steps keep each step
 * well under the radius so it never tunnels through a thin wall or a door leaf.
 */
export function resolveMove(from: Vec2, delta: Vec2, R: number, world: World): Vec2 {
  const L = len(delta);
  const steps = Math.max(1, Math.ceil(L / (R * 0.4)));
  const step = mul(delta, 1 / steps);
  let p = from;
  for (let i = 0; i < steps; i++) {
    const prev = p;
    p = depenetrate(add(p, step), R, world, prev);
  }
  return p;
}

/** True if a circle at p overlaps anything. */
export function overlaps(p: Vec2, R: number, world: World): boolean {
  for (const c of world.caps) if (dist(p, closestOnSeg(p, c.a, c.b).q) < R + c.r - 1e-6) return true;
  for (const poly of world.polys) {
    if (insideConvex(p, poly.pts)) return true;
    for (let i = 0; i < poly.pts.length; i++) if (dist(p, closestOnSeg(p, poly.pts[i], poly.pts[(i + 1) % poly.pts.length]).q) < R - 1e-6) return true;
  }
  return false;
}

// ------------------------------------------------------------------ spawn
export interface Pose {
  pos: Vec2;
  level: number;
  /** Plan direction the person faces (unit). */
  dir: Vec2;
}

/** The main door: a door on an exterior wall of the lowest level, preferring the front (y = d) and the middle. */
export function frontDoor(doc: DesignDoc, level = 0): DoorInfo | null {
  const centre = v(doc.footprint.w / 2, doc.footprint.d / 2);
  const ds = doorsOf(doc, level).filter((d) => d.exterior);
  if (!ds.length) return null;
  const score = (d: DoorInfo) => {
    const out = outward(d, centre);
    return out.y * 10 - Math.abs(d.c.x - centre.x) / Math.max(1, doc.footprint.w) + (d.motion === 'swing' ? 0.5 : 0);
  };
  return ds.sort((p, q) => score(q) - score(p))[0];
}

/** Unit normal of a door pointing out of the building (away from the footprint centre). */
export function outward(d: DoorInfo, centre: Vec2): Vec2 {
  return dot(sub(d.c, centre), d.n) >= 0 ? d.n : mul(d.n, -1);
}

/** Just inside the front door, facing in. Falls back to the front wall's middle, then the first room. */
export function spawnPose(doc: DesignDoc, level = 0, open: (id: Id) => number = () => 1): Pose {
  const centre = v(doc.footprint.w / 2, doc.footprint.d / 2);
  const world = worldFor(doc, level, open);
  const door = level === 0 ? frontDoor(doc, level) : null;
  let pos: Vec2;
  let dir: Vec2;
  if (door) {
    const inward = mul(outward(door, centre), -1);
    pos = add(door.c, mul(inward, door.thick / 2 + 0.75));
    dir = inward;
  } else {
    const stair = stairsOf(doc).find((s) => s.level + 1 === level);
    if (stair) {
      pos = add(stair.front, mul(stair.up, stair.run + 0.5));
      dir = stair.up;
    } else {
      const room = doc.rooms.find((r) => r.level === level);
      pos = room ? { ...room.seed } : v(centre.x, doc.footprint.d - 1.0);
      dir = v(0, -1);
    }
  }
  pos = depenetrate(pos, BODY_R, world, pos, 8);
  return { pos, level, dir: norm(dir) };
}

// ------------------------------------------------------------------ door picking (click / E)
export interface Ray3 {
  /** Plan-space origin with height: x, y = plan, z = metres above the level floor. */
  o: { x: number; y: number; z: number };
  d: { x: number; y: number; z: number };
}

/** Ray hit with a vertical rectangle standing on plan segment p0→p1 from height 0 to h; distance or null. */
function hitPanel(ray: Ray3, p0: Vec2, p1: Vec2, h: number): number | null {
  const u = sub(p1, p0);
  const n = leftOf(norm(u));
  const den = ray.d.x * n.x + ray.d.y * n.y;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((p0.x - ray.o.x) * n.x + (p0.y - ray.o.y) * n.y) / den;
  if (t <= 0) return null;
  const hx = ray.o.x + ray.d.x * t;
  const hy = ray.o.y + ray.d.y * t;
  const hz = ray.o.z + ray.d.z * t;
  const s = dot(sub(v(hx, hy), p0), u) / Math.max(1e-9, dot(u, u));
  if (s < -0.02 || s > 1.02 || hz < -0.05 || hz > h + 0.05) return null;
  return t * Math.hypot(ray.d.x, ray.d.y, ray.d.z);
}

/** The door a ray points at (its opening or any of its leaves), within `maxDist` metres. Walls (with their door
 * gaps open) in front of it hide it when `walls` is given. */
export function pickDoor(
  ray: Ray3,
  doors: DoorInfo[],
  open: (id: Id) => number,
  maxDist = 3,
  walls?: { caps: Capsule[]; height: number },
  leaves?: LeafOverride,
): DoorInfo | null {
  let best: { d: DoorInfo; t: number } | null = null;
  for (const d of doors) {
    if (d.motion === 'none') continue;
    const o = open(d.id);
    const panels: [Vec2, Vec2][] = [[add(d.c, mul(d.u, -d.width / 2)), add(d.c, mul(d.u, d.width / 2))], ...(leaves?.(d.id, o) ?? leafSegments(d, o))];
    for (const [p0, p1] of panels) {
      const t = hitPanel(ray, p0, p1, d.height);
      if (t !== null && t <= maxDist && (!best || t < best.t)) best = { d, t };
    }
  }
  if (best && walls) {
    for (const c of walls.caps) {
      if (dist(c.a, c.b) < 1e-6) continue;
      const t = hitPanel(ray, c.a, c.b, walls.height);
      if (t !== null && t < best.t - 0.05) return null;
    }
  }
  return best?.d ?? null;
}

/** Nearest door in front of a standing person (for E with nothing under the crosshair). */
export function nearestDoorAhead(pos: Vec2, dir: Vec2, doors: DoorInfo[], maxDist = 1.8): DoorInfo | null {
  let best: { d: DoorInfo; s: number } | null = null;
  for (const d of doors) {
    if (d.motion === 'none') continue;
    const to = sub(d.c, pos);
    const l = len(to);
    if (l > maxDist) continue;
    const facing = l < 1e-6 ? 1 : dot(mul(to, 1 / l), dir);
    if (facing < 0.2) continue;
    const s = l - facing;
    if (!best || s < best.s) best = { d, s };
  }
  return best?.d ?? null;
}

// ------------------------------------------------------------------ one walking step (stairs included)
export interface WalkState {
  pos: Vec2;
  level: number;
  /** Stair being climbed, if any. */
  stairId: Id | null;
  /** Floor height under the person, metres above level 0's floor. */
  floorY: number;
}

export function floorAt(doc: DesignDoc, s: WalkState, stairs: Stair[]): number {
  const st = s.stairId ? stairs.find((x) => x.id === s.stairId) : null;
  if (st) return levelZ(doc, st.level) + Math.max(0, Math.min(1, stairProgress(st, s.pos))) * st.rise;
  return levelZ(doc, s.level);
}

/** Advance a walker by a plan displacement: collide, then step onto / off stairs. */
export function walkStep(doc: DesignDoc, s: WalkState, delta: Vec2, open: (id: Id) => number, stairs = stairsOf(doc), leaves?: LeafOverride): WalkState {
  const st = s.stairId ? (stairs.find((x) => x.id === s.stairId) ?? null) : null;
  const lvlForWalls = st ? (stairProgress(st, s.pos) > 0.5 ? st.level + 1 : st.level) : s.level;
  const world = worldFor(doc, lvlForWalls, open, st, leaves);
  const pos = resolveMove(s.pos, delta, BODY_R, world);
  let level = s.level;
  let stairId = s.stairId;
  if (st) {
    if (!insideConvex(pos, st.corners)) {
      const u = stairProgress(st, pos);
      level = u >= 0.5 ? st.level + 1 : st.level;
      stairId = null;
    } else level = stairProgress(st, pos) > 0.5 ? st.level + 1 : st.level;
  } else {
    const enter = stairs.find((x) => (x.level === level || x.level + 1 === level) && insideConvex(pos, x.corners));
    if (enter) stairId = enter.id;
  }
  const next: WalkState = { pos, level, stairId, floorY: 0 };
  next.floorY = floorAt(doc, next, stairs);
  return next;
}
