import { describe, expect, it } from 'vitest';
import { blankDoc, newId, type DesignDoc } from '../model';
import { sampleCottage } from './sampleDoc';
import { closestOnSeg, dist, doorCapsules, doorsOf, segsCross, wallCapsules } from './space';
import { buildTour, catmullRom, planRoute, rasterise, roomRegions, tourAt, walkWorld, type Route } from './tourPath';

/** Every step of the route stays clear of every wall piece (door gaps are open) and of the open door leaves, and
 * never crosses a wall centre line or a leaf. */
function assertNeverThroughWalls(doc: DesignDoc, route: Route, minClear = 0.1) {
  const caps = [...wallCapsules(doc, 0), ...doorCapsules(doorsOf(doc, 0), () => 1)];
  for (let k = 0; k < route.pts.length; k++) {
    const p = route.pts[k];
    for (const c of caps) {
      const d = dist(p, closestOnSeg(p, c.a, c.b).q) - c.r;
      if (d < minClear) throw new Error(`route point ${k} (${p.x.toFixed(2)}, ${p.y.toFixed(2)}) is ${d.toFixed(3)} m from wall ${c.id}`);
      if (k > 0 && segsCross(route.pts[k - 1], p, c.a, c.b)) throw new Error(`route step ${k} crosses wall ${c.id}`);
    }
  }
}

describe('rooms', () => {
  it('flood-fills each room and splits an open plan between its seeds', () => {
    const doc = sampleCottage();
    const g = rasterise(doc, walkWorld(doc, 0), 0.3);
    const rs = roomRegions(doc, 0, g);
    expect(rs.map((r) => r.room.id).sort()).toEqual(['room-bath', 'room-bed1', 'room-bed2', 'room-kitchen', 'room-living']);
    const by = Object.fromEntries(rs.map((r) => [r.room.id, r]));
    // bedroom 1: 3.45 x 3.25 m inside the walls ≈ 11 m²
    expect(by['room-bed1'].areaM2).toBeGreaterThan(9.5);
    expect(by['room-bed1'].areaM2).toBeLessThan(12.5);
    // living + kitchen share one open space, split near the middle
    const front = by['room-living'].areaM2 + by['room-kitchen'].areaM2;
    expect(front).toBeGreaterThan(28);
    expect(by['room-living'].stop.x).toBeLessThan(4.5);
    expect(by['room-kitchen'].stop.x).toBeGreaterThan(4.5);
    // every stop is on walkable floor (not in the bed, not in the island)
    for (const r of rs) expect(g.free[Math.floor((r.stop.y - g.y0) / g.cell) * g.nx + Math.floor((r.stop.x - g.x0) / g.cell)]).toBe(1);
  });
});

describe('route', () => {
  it('goes from outside the front door through every room, only through doors', () => {
    const doc = sampleCottage();
    const r = planRoute(doc)!;
    expect(r).toBeTruthy();
    expect(r.stops[0].kind).toBe('outside');
    expect(r.stops[1].kind).toBe('entry');
    expect(new Set(r.stops.filter((s) => s.kind === 'room').map((s) => s.id))).toEqual(
      new Set(['room-bath', 'room-bed1', 'room-bed2', 'room-kitchen', 'room-living']),
    );
    // starts outside the house
    expect(r.pts[0].y).toBeGreaterThan(doc.footprint.d);
    assertNeverThroughWalls(doc, r);
    // passes through each door it uses, close to its middle
    expect(new Set(r.doors)).toEqual(new Set(['door-front', 'door-bed1', 'door-bath', 'door-bed2']));
    for (const d of doorsOf(doc, 0)) {
      const near = Math.min(...r.pts.map((p) => dist(p, d.c)));
      expect(near).toBeLessThan(0.12);
    }
    // stops come in order along the curve
    for (let k = 1; k < r.stopS.length; k++) expect(r.stopS[k]).toBeGreaterThanOrEqual(r.stopS[k - 1]);
  });

  it('skips a room that has no door, and still never goes through a wall', () => {
    const doc = sampleCottage();
    doc.openings = doc.openings.filter((o) => o.id !== 'door-bath');
    const r = planRoute(doc)!;
    expect(r.stops.map((s) => s.id)).not.toContain('room-bath');
    expect(r.stops.filter((s) => s.kind === 'room')).toHaveLength(4);
    assertNeverThroughWalls(doc, r);
  });

  it('still visits a room whose door leaf swings into the way', () => {
    const doc = sampleCottage();
    // hinge the bedroom door so the open leaf pins the only way to the foot of the bed
    doc.openings = doc.openings.map((o) => (o.id === 'door-bed1' ? { ...o, hinge: 'a' as const } : o));
    doc.items = doc.items.map((i) => (i.id === 'wardrobe1' ? { ...i, pos: { x: 3.25, y: 2.4 }, rot: Math.PI / 2 } : i));
    const r = planRoute(doc)!;
    expect(r.stops.map((s) => s.id)).toContain('room-bed1');
    // walls are still never crossed (the leaf may be)
    const caps = wallCapsules(doc, 0);
    for (let k = 1; k < r.pts.length; k++) for (const c of caps) expect(segsCross(r.pts[k - 1], r.pts[k], c.a, c.b)).toBe(false);
  });

  it('handles a blank cottage with one front door', () => {
    const doc = blankDoc({ w: 7.3, d: 6.1 });
    const front = doc.walls[2];
    doc.openings.push({ id: newId('o'), wallId: front.id, kind: 'door', type: 'door.single', t: 3.6, width: 0.9, height: 2.03, sill: 0 });
    const r = planRoute(doc)!;
    expect(r.stops.map((s) => s.kind)).toEqual(['outside', 'entry', 'room']);
    assertNeverThroughWalls(doc, r);
  });

  it('works in a doorless blank cottage (starts inside, no crash)', () => {
    const doc = blankDoc({ w: 7.3, d: 6.1 });
    const t = buildTour(doc);
    expect(t).toBeTruthy();
    expect(t!.frames.every((f) => f.pos.every(Number.isFinite) && f.target.every(Number.isFinite))).toBe(true);
  });
});

describe('catmull-rom', () => {
  it('passes through every control point', () => {
    const ctrl = [{ x: 0, y: 0 }, { x: 1, y: 0.2 }, { x: 2, y: 1.5 }, { x: 2.2, y: 3 }];
    const { pts } = catmullRom(ctrl);
    for (const c of ctrl) expect(Math.min(...pts.map((p) => dist(p, c)))).toBeLessThan(1e-9);
  });
});

describe('tour timeline', () => {
  it('spends about 4–6 s per room, moves smoothly and looks where it is going', () => {
    const doc = sampleCottage();
    const t = buildTour(doc, { fps: 30 })!;
    const rooms = t.route.stops.filter((s) => s.kind === 'room').length;
    expect(rooms).toBe(5);
    // about 4–6 s per room: travel (≤ ~5 s) + a pan in the room, plus the aerial shot and a longer last pan
    expect(t.duration).toBeGreaterThan(rooms * 4);
    expect(t.duration).toBeLessThan(rooms * 7 + 4.6 + 1.4);
    // chapter marks in time order, one per stop after the aerial shot
    for (let k = 1; k < t.marks.length; k++) expect(t.marks[k].t).toBeGreaterThan(t.marks[k - 1].t);
    // walking part: never jumps, eye height constant
    const walk = t.frames.filter((f) => f.t >= t.marks[0].t + 4.6);
    for (let k = 1; k < walk.length; k++) {
      const a = walk[k - 1].pos;
      const b = walk[k].pos;
      expect(Math.hypot(b[0] - a[0], b[2] - a[2])).toBeLessThan(0.12); // < 3.6 m/s at 30 fps
      expect(b[1]).toBeCloseTo(1.6, 6);
    }
    // the camera looks roughly along its motion most of the time (not while backing out of a room on purpose)
    let agree = 0;
    let moving = 0;
    expect(t.pulls.length).toBeGreaterThan(0); // the bedrooms and bath are dead ends
    expect(t.arrivals.length).toBeGreaterThan(2);
    for (let k = 1; k < walk.length; k++) {
      if ([...t.pulls, ...t.arrivals].some(([a, b]) => walk[k].t >= a - 0.05 && walk[k].t <= b + 0.3)) continue;
      const m = [walk[k].pos[0] - walk[k - 1].pos[0], walk[k].pos[2] - walk[k - 1].pos[2]];
      const ml = Math.hypot(m[0], m[1]);
      if (ml < 0.3 / 30) continue; // only while actually walking (pans happen standing still)
      moving++;
      const l = [walk[k].target[0] - walk[k].pos[0], walk[k].target[2] - walk[k].pos[2]];
      if ((m[0] * l[0] + m[1] * l[1]) / (ml * Math.hypot(l[0], l[1])) > 0.3) agree++;
    }
    // (the rest: anticipating a turn just inside a doorway, a sideways step round a table)
    expect(agree / moving).toBeGreaterThan(0.9);
    // sampling between frames interpolates
    const mid = tourAt(t, t.duration / 2);
    expect(mid.pos.every(Number.isFinite)).toBe(true);
    // starts high above the cottage, ends inside at eye height
    expect(t.frames[0].pos[1]).toBeGreaterThan(6);
    expect(t.frames[t.frames.length - 1].pos[1]).toBeCloseTo(1.6, 6);
  });
});
