// Walls in 3D with real openings, no CSG. Each wall is a prism over its plan outline (centre line ± half the
// thickness, ends mitred at corners and trimmed at T junctions). Openings split the wall into columns along its
// length; every column keeps the solid height bands left after its openings are taken out (below the sill, above
// the head). Faces are made only where solid meets air, so reveals (jambs, sills, heads) come for free and nothing
// is hidden inside another face. The cut-away lowers the top of the wall; bands above it go, so a door becomes a gap
// and a window keeps its sill wall.
//
// Wall-local frame: u along a→b (metres from a), v along the left normal n (plan y is down, so "left" is the
// left of a→b as seen on screen: walking right, left is up). Output geometry: three X = plan x, Z = plan y, Y = height
// above the level's floor (the mesh is placed at levelZ).
// Pure: no WebGL. Joins come from core's wall outlines (geometry.ts wallOutlines: the same mitres and T cuts the plan
// draws); wallEnds() below is a local stand-in for walls core gives no outline (and for the tests).
import type * as THREE from 'three';
import { wallOutlines } from '../geometry';
import type { DesignDoc, Id, Item, Opening, Vec2, Wall } from '../model';
import { TriSink, type V3 } from './tris';

export interface WallFrame {
  L: number;
  /** Unit direction a→b. */
  d: Vec2;
  /** Unit left normal (screen left of a→b). */
  n: Vec2;
  /** Half thickness. */
  h: number;
}

/** Where the left (+n) and right (−n) faces of a wall end, as u along a→b. A plain wall: aL = aR = 0, bL = bR = L. */
export interface WallEnds { aL: number; aR: number; bL: number; bR: number }

export type WallGroup = 'left' | 'right' | 'cap' | 'reveal';
/**
 * Draw-group order of wall geometries: 0 = left face (+n), 1 = right face (−n), 2 = tops (the cut face when cut),
 * 3 = reveals (jambs, sills, heads, wall ends). The outside face of an exterior wall is the group of its outSide.
 */
export const WALL_GROUPS: readonly WallGroup[] = ['left', 'right', 'cap', 'reveal'];

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
const crs = (a: Vec2, b: Vec2) => a.x * b.y - a.y * b.x;
const neg = (a: Vec2): Vec2 => ({ x: -a.x, y: -a.y });
const rot90 = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x });
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

export function frameOf(w: Pick<Wall, 'a' | 'b' | 'thickness'>): WallFrame {
  const L = dist(w.a, w.b);
  const d = L > 1e-9 ? { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L } : { x: 1, y: 0 };
  return { L, d, n: { x: d.y, y: -d.x }, h: w.thickness / 2 };
}

/** Ends meet when closer than this (metres). */
const JOIN_EPS = 0.02;

interface Ray { o: Vec2; dir: Vec2; h: number }

/** Walls meeting the point P (other than w): rays leaving P along them. A wall passing through P gives two rays. */
function raysAt(w: Wall, P: Vec2, walls: readonly Wall[]): Ray[] {
  const rays: Ray[] = [];
  for (const v of walls) {
    if (v.id === w.id) continue;
    const f = frameOf(v);
    if (f.L < 1e-6) continue;
    if (dist(v.a, P) < JOIN_EPS) rays.push({ o: v.a, dir: f.d, h: f.h });
    else if (dist(v.b, P) < JOIN_EPS) rays.push({ o: v.b, dir: neg(f.d), h: f.h });
    else {
      const rel = sub(P, v.a);
      const u = dot(rel, f.d);
      if (u > JOIN_EPS && u < f.L - JOIN_EPS && Math.abs(dot(rel, f.n)) < f.h + JOIN_EPS) {
        const o = { x: v.a.x + f.d.x * u, y: v.a.y + f.d.y * u };
        rays.push({ o, dir: f.d, h: f.h }, { o, dir: neg(f.d), h: f.h });
      }
    }
  }
  return rays;
}

/**
 * How far along e1 (from P, into the wall) the face on side s (s = +1: rot90(e1) side) ends, given the walls meeting
 * at P. Corner: the mitre point of the two faces that bound the same angle. T: the face of the through wall.
 */
function endOffset(P: Vec2, e1: Vec2, h1: number, s: 1 | -1, rays: Ray[]): number {
  let best: Ray | null = null;
  let bestA = s === 1 ? Infinity : -Infinity;
  for (const r of rays) {
    let a = Math.atan2(crs(e1, r.dir), dot(e1, r.dir));
    if (a < 0) a += Math.PI * 2;
    if (a < 1e-3 || a > Math.PI * 2 - 1e-3) continue; // lies along this wall: ignore
    if (s === 1 ? a < bestA : a > bestA) {
      bestA = a;
      best = r;
    }
  }
  if (!best) return 0;
  const p1 = rot90(e1);
  const pr = rot90(best.dir);
  const c = crs(e1, best.dir);
  if (Math.abs(c) < 0.05) return 0; // straight on: square end at P
  const P1 = { x: P.x + p1.x * h1 * s, y: P.y + p1.y * h1 * s };
  const P2 = { x: best.o.x - pr.x * best.h * s, y: best.o.y - pr.y * best.h * s };
  const t = crs(sub(P2, P1), best.dir) / c;
  return Math.abs(t) > 4 * Math.max(h1, best.h) + 0.05 ? 0 : t;
}

/** Local joins for the walls of one level: mitred corners, T junctions trimmed to the through wall's face. */
export function wallEnds(walls: readonly Wall[]): Map<Id, WallEnds> {
  const out = new Map<Id, WallEnds>();
  for (const w of walls) {
    const f = frameOf(w);
    if (f.L < 1e-6) continue;
    const ra = raysAt(w, w.a, walls);
    const rb = raysAt(w, w.b, walls);
    // End a: e1 = d, rot90(d) = −n, so s = +1 is the right face. End b: e1 = −d, rot90(−d) = n, s = +1 is the left face.
    const aR = endOffset(w.a, f.d, f.h, 1, ra);
    const aL = endOffset(w.a, f.d, f.h, -1, ra);
    const bL = f.L - endOffset(w.b, neg(f.d), f.h, 1, rb);
    const bR = f.L - endOffset(w.b, neg(f.d), f.h, -1, rb);
    out.set(w.id, { aL, aR, bL, bR });
  }
  return out;
}

/** Face spans of every wall (all levels) from core's outlines, with the local joins for any wall it leaves out. */
export function endsOf(walls: readonly Wall[]): Map<Id, WallEnds> {
  const out = new Map<Id, WallEnds>();
  const ol = wallOutlines(walls);
  const missing: Wall[] = [];
  for (const w of walls) {
    const o = ol.get(w.id);
    if (o) out.set(w.id, { aL: o.leftSpan[0], bL: o.leftSpan[1], aR: o.rightSpan[0], bR: o.rightSpan[1] });
    else missing.push(w);
  }
  if (missing.length) {
    for (const lv of new Set(missing.map((w) => w.level))) {
      const local = wallEnds(walls.filter((w) => w.level === lv));
      for (const w of missing) if (w.level === lv && local.has(w.id)) out.set(w.id, local.get(w.id)!);
    }
  }
  return out;
}

export type Band = [number, number];

/** Bands of `a` not covered by any band of `b` (both sorted or not; result sorted, merged). */
export function bandsMinus(a: Band[], b: Band[]): Band[] {
  let cur: Band[] = a.map((x) => [x[0], x[1]] as Band).filter((x) => x[1] - x[0] > 1e-6);
  for (const [h0, h1] of b) {
    const next: Band[] = [];
    for (const [z0, z1] of cur) {
      if (h1 <= z0 || h0 >= z1) next.push([z0, z1]);
      else {
        if (h0 > z0) next.push([z0, h0]);
        if (h1 < z1) next.push([h1, z1]);
      }
    }
    cur = next.filter((x) => x[1] - x[0] > 1e-6);
  }
  return cur.sort((p, q) => p[0] - q[0]);
}

export interface Column {
  /** u of the left (+n) and right (−n) faces at the column's start and end (they differ only at mitred ends). */
  startL: number;
  startR: number;
  endL: number;
  endR: number;
  /** Solid height bands, sorted. */
  solid: Band[];
}

export interface OpeningSpan { id: Id; u0: number; u1: number; z0: number; z1: number }

/** Openings as spans along the wall, kept inside the straight part of the wall (never into a mitre). */
export function openingSpans(ends: WallEnds, openings: readonly Opening[], height: number): OpeningSpan[] {
  const lo = Math.max(ends.aL, ends.aR);
  const hi = Math.min(ends.bL, ends.bR);
  const out: OpeningSpan[] = [];
  for (const o of openings) {
    const u0 = Math.max(lo, o.t - o.width / 2);
    const u1 = Math.min(hi, o.t + o.width / 2);
    const z0 = Math.max(0, o.sill);
    const z1 = Math.min(height, o.sill + o.height);
    if (u1 - u0 > 0.01 && z1 - z0 > 0.01) out.push({ id: o.id, u0, u1, z0, z1 });
  }
  return out;
}

/** The wall cut into columns at every opening edge; `top` is the wall's top after the cut-away (≤ its height). */
export function wallColumns(ends: WallEnds, spans: readonly OpeningSpan[], top: number): Column[] {
  const lo = Math.max(ends.aL, ends.aR);
  const hi = Math.min(ends.bL, ends.bR);
  const cuts = [...new Set(spans.flatMap((s) => [s.u0, s.u1]).map((u) => Math.round(u * 1e5) / 1e5))]
    .filter((u) => u >= lo - 1e-6 && u <= hi + 1e-6)
    .sort((a, b) => a - b);
  const bounds: { L: number; R: number }[] = [{ L: ends.aL, R: ends.aR }, ...cuts.map((u) => ({ L: u, R: u })), { L: ends.bL, R: ends.bR }];
  const cols: Column[] = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const s = bounds[i], e = bounds[i + 1];
    if (Math.max(e.L - s.L, e.R - s.R) < 1e-4) continue;
    const um = (s.L + s.R + e.L + e.R) / 4;
    const holes: Band[] = spans.filter((sp) => sp.u0 <= um && um <= sp.u1).map((sp) => [sp.z0, sp.z1]);
    cols.push({ startL: s.L, startR: s.R, endL: e.L, endR: e.R, solid: top > 1e-4 ? bandsMinus([[0, top]], holes) : [] });
  }
  return cols;
}

export interface WallMeshInput {
  wall: Wall;
  ends: WallEnds;
  openings: readonly Opening[];
  /** Full height of the wall (wall.height ?? ceiling). */
  height: number;
  /** Top after the cut-away; = height when not cut. */
  top: number;
  /** Which face is outside: +1 left, −1 right, 0 none (interior wall). Only used to pick materials. */
  outSide: 1 | -1 | 0;
}

/** The wall's geometry (groups in WALL_GROUPS order), or null for a zero-length wall. */
export function wallGeometry(inp: WallMeshInput): THREE.BufferGeometry | null {
  const sink = wallTris(inp);
  return sink ? sink.geometry() : null;
}

/** The triangles of a wall, by group (tests count them). */
export function wallTris({ wall, ends, openings, height, top }: WallMeshInput): TriSink<WallGroup> | null {
  const f = frameOf(wall);
  if (f.L < 1e-6) return null;
  const { a } = wall;
  const { d, n, h } = f;
  const P = (u: number, v: number, z: number): V3 => [a.x + d.x * u + n.x * v, z, a.y + d.y * u + n.y * v];
  const N = (x: number, y: number, z = 0): V3 => [x, z, y]; // plan direction (+ height) → three vector
  const sink = new TriSink<WallGroup>(WALL_GROUPS);
  const T = Math.min(top, height);
  const cols = wallColumns(ends, openingSpans(ends, openings, height), T);
  const up = N(0, 0, 1), down = N(0, 0, -1);

  cols.forEach((c, i) => {
    for (const [z0, z1] of c.solid) {
      // Faces of the two sides.
      sink.poly('right', [P(c.startR, -h, z0), P(c.endR, -h, z0), P(c.endR, -h, z1), P(c.startR, -h, z1)], N(-n.x, -n.y),
        [[c.startR, z0], [c.endR, z0], [c.endR, z1], [c.startR, z1]]);
      sink.poly('left', [P(c.startL, h, z0), P(c.endL, h, z0), P(c.endL, h, z1), P(c.startL, h, z1)], N(n.x, n.y),
        [[c.startL, z0], [c.endL, z0], [c.endL, z1], [c.startL, z1]]);
      // Top and bottom of the band. The wall top is a cap; sill tops and head soffits are reveals.
      const ring = (z: number) => [P(c.startR, -h, z), P(c.endR, -h, z), P(c.endL, h, z), P(c.startL, h, z)];
      const planUV = (z: number) => ring(z).map((p) => [p[0], p[2]] as [number, number]);
      sink.poly(z1 >= T - 1e-6 ? 'cap' : 'reveal', ring(z1), up, planUV(z1));
      if (z0 > 1e-6) sink.poly('reveal', ring(z0), down, planUV(z0));
    }
    // Ends and the faces between columns: only where one side is solid and the other is not.
    const endFace = (uR: number, uL: number, bands: Band[], out: V3) => {
      for (const [z0, z1] of bands) {
        sink.poly('reveal', [P(uR, -h, z0), P(uL, h, z0), P(uL, h, z1), P(uR, -h, z1)], out, [[-h, z0], [h, z0], [h, z1], [-h, z1]]);
      }
    };
    const prev = cols[i - 1];
    if (!prev) endFace(c.startR, c.startL, c.solid, N(-d.x, -d.y));
    else {
      endFace(c.startR, c.startL, bandsMinus(c.solid, prev.solid), N(-d.x, -d.y));
      endFace(c.startR, c.startL, bandsMinus(prev.solid, c.solid), N(d.x, d.y));
    }
    if (i === cols.length - 1) endFace(c.endR, c.endL, c.solid, N(d.x, d.y));
  });
  return sink;
}

/** Which face of an exterior wall is outside: the one facing away from the middle of the exterior walls. */
export function outsideOf(wall: Wall, centre: Vec2): 1 | -1 | 0 {
  if (wall.kind !== 'exterior') return 0;
  const f = frameOf(wall);
  const mid = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 };
  return dot(f.n, sub(mid, centre)) >= 0 ? 1 : -1;
}

/** Middle of the exterior walls of a level (falls back to the footprint centre). */
export function exteriorCentre(doc: DesignDoc, level: number): Vec2 {
  const ext = doc.walls.filter((w) => w.level === level && w.kind === 'exterior');
  if (!ext.length) return { x: doc.footprint.w / 2, y: doc.footprint.d / 2 };
  let x = 0, y = 0;
  for (const w of ext) {
    x += w.a.x + w.b.x;
    y += w.a.y + w.b.y;
  }
  return { x: x / (2 * ext.length), y: y / (2 * ext.length) };
}

/**
 * Plan outline of each wall column and whether it blocks walking (solid somewhere between knee and head height).
 * For the walkthrough (D9) and the item collision checks: door columns are open, window columns block.
 */
export function wallFootprints(doc: DesignDoc, level: number, ends?: Map<Id, WallEnds>): { wallId: Id; poly: Vec2[]; blocks: boolean }[] {
  const walls = doc.walls.filter((w) => w.level === level);
  const je = ends ?? endsOf(doc.walls);
  const out: { wallId: Id; poly: Vec2[]; blocks: boolean }[] = [];
  for (const w of walls) {
    const e = je.get(w.id);
    if (!e) continue;
    const f = frameOf(w);
    const height = w.height ?? doc.footprint.ceiling;
    const spans = openingSpans(e, doc.openings.filter((o) => o.wallId === w.id), height);
    const at = (u: number, v: number): Vec2 => ({ x: w.a.x + f.d.x * u + f.n.x * v, y: w.a.y + f.d.y * u + f.n.y * v });
    for (const c of wallColumns(e, spans, height)) {
      const blocks = c.solid.some(([z0, z1]) => z0 < 1.8 && z1 > 0.3);
      out.push({ wallId: w.id, poly: [at(c.startR, -f.h), at(c.endR, -f.h), at(c.endL, f.h), at(c.startL, f.h)], blocks });
    }
  }
  return out;
}

/** An opening as the catalog builds it (catalog/opening.ts OpeningItem): an Item plus the swing fields. */
export interface OpeningAsItem extends Item {
  swingLeft?: boolean;
  hinge?: 'a' | 'b';
}

/**
 * The item a door or window is built as, in the catalog's opening frame (catalog/opening.ts): origin = centre of the
 * gap at the sill, local X along the wall a→b, local +Z = the RIGHT of a→b (the room side of the clockwise exterior
 * walls blankDoc makes); size = width × wall thickness × height; swingLeft/hinge read by the catalog's swingOf().
 * An exterior wall drawn the other way round (its right side outside) gets the frame turned half round, with the
 * swing side and hinge end swapped to match, so +Z is always the room side: sills outside, doors open in by default.
 */
export function openingItem(o: Opening, wall: Wall, outSide: 1 | -1 | 0): OpeningAsItem {
  const f = frameOf(wall);
  const base: OpeningAsItem = {
    id: o.id,
    type: o.type,
    level: wall.level,
    pos: { x: wall.a.x + f.d.x * o.t, y: wall.a.y + f.d.y * o.t },
    rot: Math.atan2(f.d.y, f.d.x),
    size: { w: o.width, d: wall.thickness, h: o.height },
    elev: o.sill,
    swingLeft: o.swingLeft,
    hinge: o.hinge,
  };
  if (outSide !== -1) return base;
  return {
    ...base,
    rot: base.rot + Math.PI,
    swingLeft: o.swingLeft === undefined ? undefined : !o.swingLeft,
    hinge: (o.hinge ?? 'a') === 'a' ? 'b' : 'a',
  };
}
