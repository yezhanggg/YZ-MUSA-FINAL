// Floor slabs (with a stair hole) and the stair stand-in for two-storey cottages. Pure.
import type * as THREE from 'three';
import type { DesignDoc } from '../model';
import { TriSink, type V3 } from './tris';

export interface Rect { x0: number; y0: number; x1: number; y1: number }

/** Add an axis-aligned box (plan rect, y0..y1 high) to a sink. Bottom face only if `bottom`. */
export function addBox<G extends string>(sink: TriSink<G>, g: G, r: Rect, y0: number, y1: number, bottom = true) {
  if (r.x1 - r.x0 < 1e-6 || r.y1 - r.y0 < 1e-6 || y1 - y0 < 1e-6) return;
  const P = (x: number, y: number, z: number): V3 => [x, z, y];
  const top = [P(r.x0, r.y0, y1), P(r.x1, r.y0, y1), P(r.x1, r.y1, y1), P(r.x0, r.y1, y1)];
  sink.poly(g, top, [0, 1, 0], [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]]);
  if (bottom) sink.poly(g, [P(r.x0, r.y0, y0), P(r.x1, r.y0, y0), P(r.x1, r.y1, y0), P(r.x0, r.y1, y0)], [0, -1, 0]);
  const side = (ax: number, ay: number, bx: number, by: number, out: V3) => {
    const L = Math.hypot(bx - ax, by - ay);
    sink.poly(g, [P(ax, ay, y0), P(bx, by, y0), P(bx, by, y1), P(ax, ay, y1)], out, [[0, y0], [L, y0], [L, y1], [0, y1]]);
  };
  side(r.x0, r.y0, r.x1, r.y0, [0, 0, -1]);
  side(r.x1, r.y0, r.x1, r.y1, [1, 0, 0]);
  side(r.x1, r.y1, r.x0, r.y1, [0, 0, 1]);
  side(r.x0, r.y1, r.x0, r.y0, [-1, 0, 0]);
}

/** A rectangle minus a hole inside it, as up to four rectangles. */
export function rectMinus(r: Rect, h: Rect | null): Rect[] {
  if (!h) return [r];
  const x0 = Math.max(r.x0, h.x0), x1 = Math.min(r.x1, h.x1), y0 = Math.max(r.y0, h.y0), y1 = Math.min(r.y1, h.y1);
  if (x1 <= x0 || y1 <= y0) return [r];
  return [
    { x0: r.x0, y0: r.y0, x1: r.x1, y1: y0 },
    { x0: r.x0, y0: y1, x1: r.x1, y1: r.y1 },
    { x0: r.x0, y0, x1: x0, y1 },
    { x0: x1, y0, x1: r.x1, y1 },
  ].filter((q) => q.x1 - q.x0 > 1e-6 && q.y1 - q.y0 > 1e-6);
}

export interface StairPlan {
  /** Plan rect of the whole flight. */
  rect: Rect;
  /** Steps: plan rect and top height above the lower floor. */
  steps: { r: Rect; top: number }[];
  /** Hole in the upper slab (headroom over the upper part of the flight). */
  hole: Rect;
}

const RISE_MAX = 0.19;
const HEADROOM = 2.0;

/**
 * A straight flight along the inside of the right-hand exterior wall, climbing toward the back, when the doc has
 * two storeys and no stair of its own (any item whose type has 'stair' in it). Null otherwise.
 */
export function stairPlan(doc: DesignDoc): StairPlan | null {
  const fp = doc.footprint;
  if (fp.stories !== 2) return null;
  if (doc.items.some((i) => /stair/i.test(i.type))) return null;
  const t = Math.max(0.1, ...doc.walls.filter((w) => w.kind === 'exterior').map((w) => w.thickness));
  const H = fp.ceiling + fp.floorDepth;
  const n = Math.ceil(H / RISE_MAX);
  const rise = H / n;
  const width = Math.min(0.95, fp.w / 3);
  const y0 = fp.d - t - 0.3;
  const tread = Math.max(0.18, Math.min(0.27, (y0 - t - 0.9) / (n - 1)));
  const x1 = fp.w - t, x0 = x1 - width;
  const steps: { r: Rect; top: number }[] = [];
  for (let i = 0; i < n - 1; i++) steps.push({ r: { x0, x1, y0: y0 - (i + 1) * tread, y1: y0 - i * tread }, top: (i + 1) * rise });
  const run = (n - 1) * tread;
  const k = steps.findIndex((s) => s.top > H - fp.floorDepth - HEADROOM);
  const holeFront = y0 - Math.max(0, k) * tread;
  return { rect: { x0, x1, y0: y0 - run, y1: y0 }, steps, hole: { x0, x1, y0: Math.max(t, y0 - run - 0.05), y1: holeFront } };
}

/** The stair as one geometry (in level-0 coordinates). */
export function stairGeometry(sp: StairPlan): THREE.BufferGeometry | null {
  const sink = new TriSink<'stair'>(['stair']);
  for (const s of sp.steps) addBox(sink, 'stair', s.r, 0, s.top, false);
  return sink.geometry();
}

/** A slab over `r` minus `hole`, y0..y1. */
export function slabGeometry(r: Rect, y0: number, y1: number, hole: Rect | readonly Rect[] | null = null): THREE.BufferGeometry | null {
  const sink = new TriSink<'slab'>(['slab']);
  const holes = !hole ? [] : Array.isArray(hole) ? hole : [hole as Rect];
  let rects: Rect[] = [r];
  for (const h of holes) rects = rects.flatMap((q) => rectMinus(q, h));
  for (const q of rects) addBox(sink, 'slab', q, y0, y1);
  return sink.geometry();
}

/**
 * The hole a placed stair (any level-`below` item whose type has 'stair' in it: stair.straight, stair.ship) needs
 * in the floor above: the axis-aligned bounds of its footprint. Null when there is none.
 */
export function stairItemHoles(doc: DesignDoc, below: number): Rect[] {
  const out: Rect[] = [];
  for (const it of doc.items) {
    if (it.level !== below || !/stair/i.test(it.type)) continue;
    const c = Math.abs(Math.cos(it.rot)), s = Math.abs(Math.sin(it.rot));
    const hw = (it.size.w * c + it.size.d * s) / 2, hd = (it.size.w * s + it.size.d * c) / 2;
    if (![hw, hd, it.pos.x, it.pos.y].every(Number.isFinite)) continue;
    out.push({ x0: it.pos.x - hw, y0: it.pos.y - hd, x1: it.pos.x + hw, y1: it.pos.y + hd });
  }
  return out;
}
