// A starter yard for a cottage on a lot: deck with steps at the door, a path from the steps toward the main house,
// a patio with a table and umbrella, a planted bed along a side wall, a privacy fence along the rear lot line and a
// few plants. Every piece is placed only where it fits: inside the lot (clear of the lot line), off the cottage,
// the house and the other pieces. Pieces with no room are left out. Pure (doc in, doc out); one undo step when the
// caller wraps it in edit().
import type { DesignDoc, Vec2 } from '../model';
import { boundsOf, distToRing, offsetInward, pointInPoly, rectRing } from './geom';
import { getSite } from './model';
import { addFence, addPath, addPlant, addSurface, deckAtDoor, outsideDoors } from './ops';

type Ring = readonly Vec2[];

const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
const add = (a: Vec2, b: Vec2, k = 1): Vec2 => ({ x: a.x + b.x * k, y: a.y + b.y * k });

/** Free-space test for the starter: inside the lot, off the cottage, the house, buildings and the pieces placed. */
export function makeFree(doc: DesignDoc) {
  const site = getSite(doc);
  const lot = site.lot ?? null;
  const fp = doc.footprint;
  const blocks: Ring[] = [];
  if (site.house?.ring) blocks.push(site.house.ring);
  for (const b of site.buildings ?? []) if (b.ring) blocks.push(b.ring);
  const taken: Ring[] = [];
  const point = (p: Vec2, edge = 0.35, gap = 0.3) => {
    if (lot && (!pointInPoly(p, lot as Vec2[]) || distToRing(p, lot).dist < edge)) return false;
    if (p.x > -gap && p.x < fp.w + gap && p.y > -gap && p.y < fp.d + gap) return false;
    for (const r of blocks) if (pointInPoly(p, r as Vec2[]) || distToRing(p, r).dist < gap) return false;
    for (const r of taken) if (pointInPoly(p, r as Vec2[]) || distToRing(p, r).dist < gap * 0.5) return false;
    return true;
  };
  const ring = (r: Ring, edge?: number, gap?: number) => {
    const b = boundsOf(r);
    for (let i = 0; i <= 4; i++)
      for (let j = 0; j <= 4; j++) {
        const p = { x: b.minX + ((b.maxX - b.minX) * i) / 4, y: b.minY + ((b.maxY - b.minY) * j) / 4 };
        if (pointInPoly(p, r as Vec2[]) || i % 4 === 0 || j % 4 === 0) if (!point(p, edge, gap)) return false;
      }
    return true;
  };
  return { point, ring, take: (r: Ring) => void taken.push(r), lot, fp };
}

/** The first free rectangle (w × d metres, axis-aligned) nearest to `near` on a 0.5 m grid within `reach` metres. */
function findRect(free: ReturnType<typeof makeFree>, near: Vec2, w: number, d: number, reach = 14): Vec2[] | null {
  let best: { r: Vec2[]; k: number } | null = null;
  for (let dx = -reach; dx <= reach; dx += 0.5)
    for (let dy = -reach; dy <= reach; dy += 0.5) {
      const k = dx * dx + dy * dy;
      if (best && k >= best.k) continue;
      const r = rectRing({ x: near.x + dx, y: near.y + dy }, w, d);
      if (free.ring(r)) best = { r, k };
    }
  return best?.r ?? null;
}

export function starterYard(doc: DesignDoc): DesignDoc {
  const fp = doc.footprint;
  let d = doc;
  const hadDeck = getSite(d).surfaces.some((s) => s.kind === 'deck');
  if (!hadDeck) d = deckAtDoor(d);
  const site = getSite(d);
  const free = makeFree(d);
  for (const s of site.surfaces) free.take(s.ring);
  for (const f of site.fences) for (let i = 1; i < f.line.length; i++) free.take([f.line[i - 1], f.line[i], f.line[i - 1]]);

  const door = outsideDoors(d)[0];
  const deck = site.surfaces.find((s) => s.kind === 'deck');
  const out = door?.out ?? { x: 0, y: 1 };
  const at = door?.at ?? { x: fp.w / 2, y: fp.d };
  const far = deck ? Math.max(...deck.ring.map((p) => dot({ x: p.x - at.x, y: p.y - at.y }, out))) : 0;

  // Path: from the foot of the steps (or, with no room there, from the deck's end) toward the main house.
  const hc = site.house?.ring?.length ? boundsOf(site.house.ring) : null;
  const along = { x: -out.y, y: out.x };
  const half = deck ? Math.max(...deck.ring.map((p) => Math.abs(dot({ x: p.x - at.x, y: p.y - at.y }, along)))) : 0.6;
  const target: Vec2 = hc ? { x: (hc.minX + hc.maxX) / 2, y: (hc.minY + hc.maxY) / 2 } : add(at, out, far + 6);
  const sgn = dot({ x: target.x - at.x, y: target.y - at.y }, along) >= 0 ? 1 : -1;
  const starts = [add(at, out, far + 1.0), add(add(at, out, far * 0.5), along, sgn * (half + 0.7))];
  for (const start of starts) {
    if (!free.point(start, 0.5, 0)) continue;
    let p = start;
    for (let k = 0.5; k <= 30; k += 0.5) {
      const q = add(start, along, sgn * k);
      if (!free.point(q, 0.6, 0.1)) break;
      p = q;
      if (hc && q.x > hc.minX - 1.2 && q.x < hc.maxX + 1.2 && q.y > hc.minY - 1.2 && q.y < hc.maxY + 1.2) break;
    }
    if (Math.hypot(p.x - start.x, p.y - start.y) < 2) continue;
    d = addPath(d, [start, p], 1.1);
    free.take(getSite(d).surfaces.at(-1)!.ring);
    break;
  }

  // Patio with a table and umbrella: nearest free 3.6 × 3.0 m to the cottage's middle.
  const mid = { x: fp.w / 2, y: fp.d / 2 };
  const patio = findRect(free, mid, 3.6, 3.0) ?? findRect(free, mid, 3.0, 2.6);
  if (patio) {
    d = addSurface(d, 'patio', patio);
    free.take(patio);
    const c = { x: (patio[0].x + patio[2].x) / 2, y: (patio[0].y + patio[2].y) / 2 };
    d = addPlant(d, 'outdoor.table', c, { w: 0.91, d: 0.91, h: 0.74 });
    d = addPlant(d, 'outdoor.umbrella', c, { w: 2.74, d: 2.74, h: 2.44 });
  }

  // Planted bed along a side wall (the first side with room), 0.9 m wide.
  for (const x0 of [-1.3, fp.w + 0.4]) {
    const bed = [{ x: x0, y: 0.4 }, { x: x0 + 0.9, y: 0.4 }, { x: x0 + 0.9, y: fp.d - 0.4 }, { x: x0, y: fp.d - 0.4 }];
    if (free.ring(bed, 0.3, 0)) {
      d = addSurface(d, 'garden', bed);
      free.take(bed);
      break;
    }
  }

  // Privacy fence along the rear lot line, 0.3 m inside it.
  const lot = free.lot;
  const rear = getSite(d).edges?.find((e) => e.role === 'rear');
  if (lot && rear) {
    const [a, b] = offsetInward(rear.a, rear.b, 0.3, lot);
    d = addFence(d, [a, b], 'privacy');
  }

  // Plants: an ornamental tree in the most open spot near the cottage, shrubs and grasses by the deck.
  const tree = findRect(free, mid, 3.2, 3.2, 16);
  if (tree) {
    const c = { x: (tree[0].x + tree[2].x) / 2, y: (tree[0].y + tree[2].y) / 2 };
    d = addPlant(d, 'site.tree.ornamental', c, { w: 4, d: 4, h: 5 });
    free.take(tree);
  }
  if (deck) {
    const side = along;
    for (const s of [-1, 1]) {
      const p = add(add(at, out, far * 0.5), side, s * (half + 0.8));
      if (free.point(p, 0.6, 0.3)) {
        d = addPlant(d, s < 0 ? 'site.shrub' : 'site.grass', p, s < 0 ? { w: 1.2, d: 1.2, h: 1.0 } : { w: 0.9, d: 0.9, h: 1.1 });
        free.take(rectRing(p, 1, 1));
      }
    }
    // Two chairs on the deck, either side of the door, facing out.
    const rot = Math.atan2(out.x, out.y) + Math.PI;
    for (const s of [-1, 1]) d = addPlant(d, 'outdoor.adirondack', add(add(at, out, far * 0.55), side, s * Math.min(half - 0.5, 1.1)), { w: 0.76, d: 0.89, h: 0.97 }, { rot });
  }
  return d;
}
