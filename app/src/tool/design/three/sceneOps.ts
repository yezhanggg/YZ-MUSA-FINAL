// Small pure helpers of the 3D view's own: the rotate ring's angle and the 3D box round a set of ids (frame()).
// The edits themselves are core's (ops.ts: moveItems, setRotation, moveOpening, deleteIds) and so is snapping
// (geometry.ts snapItem).
import { levelZ, type DesignDoc, type Id, type Vec2 } from '../model';
import { frameOf } from './wallMesh';

/** Rotation normalised to (−π, π]. */
export const normRot = (r: number) => {
  let x = r % (Math.PI * 2);
  if (x > Math.PI) x -= Math.PI * 2;
  if (x <= -Math.PI) x += Math.PI * 2;
  return x;
};

/** Plan rotation whose front points from `c` toward `p` (the rotate ring). Snaps to `step` radians unless 0. */
export function rotToward(c: Vec2, p: Vec2, step = Math.PI / 12): number {
  const r = Math.atan2(-(p.x - c.x), p.y - c.y);
  return normRot(step > 0 ? Math.round(r / step) * step : r);
}

export type Box3 = { min: [number, number, number]; max: [number, number, number] };

/** World box (three axes) round the given ids; null if none of them is in the doc. */
export function boxOfIds(doc: DesignDoc, ids: readonly Id[]): Box3 | null {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number, z: number) => {
    min[0] = Math.min(min[0], x); min[1] = Math.min(min[1], y); min[2] = Math.min(min[2], z);
    max[0] = Math.max(max[0], x); max[1] = Math.max(max[1], y); max[2] = Math.max(max[2], z);
  };
  const s = new Set(ids);
  for (const it of doc.items) {
    if (!s.has(it.id)) continue;
    const r = Math.hypot(it.size.w, it.size.d) / 2;
    const y0 = levelZ(doc, it.level) + it.elev;
    add(it.pos.x - r, y0, it.pos.y - r);
    add(it.pos.x + r, y0 + it.size.h, it.pos.y + r);
  }
  for (const w of doc.walls) {
    if (!s.has(w.id)) continue;
    const y0 = levelZ(doc, w.level);
    add(w.a.x, y0, w.a.y);
    add(w.b.x, y0 + (w.height ?? doc.footprint.ceiling), w.b.y);
  }
  for (const o of doc.openings) {
    if (!s.has(o.id)) continue;
    const w = doc.walls.find((x) => x.id === o.wallId);
    if (!w) continue;
    const f = frameOf(w);
    const c = { x: w.a.x + f.d.x * o.t, y: w.a.y + f.d.y * o.t };
    const y0 = levelZ(doc, w.level);
    add(c.x - o.width / 2, y0 + o.sill, c.y - o.width / 2);
    add(c.x + o.width / 2, y0 + o.sill + o.height, c.y + o.width / 2);
  }
  for (const r of doc.rooms) {
    if (!s.has(r.id)) continue;
    const y0 = levelZ(doc, r.level);
    add(r.seed.x - 1.5, y0, r.seed.y - 1.5);
    add(r.seed.x + 1.5, y0 + 1, r.seed.y + 1.5);
  }
  return Number.isFinite(min[0]) ? { min, max } : null;
}

/**
 * Items floating above the cut-away (a range hood, wall cabinets, a pendant over a cut level) are drawn but should
 * not steal a press from the piece the user sees at floor level under the cursor (QA #20): they go after every other
 * hit. `above(id)` says whether an item id is above the cut.
 */
export function belowCutFirst<T extends { object: { userData: Record<string, unknown>; parent: unknown } }>(hits: T[], above: (id: string) => boolean): T[] {
  const seen: T[] = [], high: T[] = [];
  for (const h of hits) {
    let o = h.object as { userData: Record<string, unknown>; parent: unknown } | null, id: string | undefined;
    while (o && !id) {
      const t = o.userData.tag as { kind?: string; id?: string } | undefined;
      if (t?.kind === 'item' && t.id) id = t.id;
      o = o.parent as typeof o;
    }
    (id && above(id) ? high : seen).push(h);
  }
  return high.length && seen.length ? [...seen, ...high] : hits;
}

