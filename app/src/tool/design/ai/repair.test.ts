// Repair of AI and imported plans, fed deliberately messy input: tilted walls, corners that miss, walls broken at
// doors, duplicates, unknown catalog ids, furniture piled on top of itself and outside the walls.
import { describe, expect, it } from 'vitest';
import { blankDoc, EXT_WALL, type DesignDoc, type Wall } from '../model';
import { alignLines, bridgeGaps, closeGaps, douglasPeucker, len, mergeCollinear, snapOrthogonal, weldEndpoints, type Seg } from './geom';
import { applyFurnish, attachOpenings, backGapOf, backToWall, chooseScale, cleanWalls, haloOf, openingType, planToDoc, resolveOverlaps, scaleFromWall, shellBox, snapBack, wallFor, type CatalogLite } from './repair';
import { parseDimText, type FurnishOption, type ImportRaw } from './schema';
import { validateDoc } from '../persist';
import { refitOpenings } from '../ops';

const S = (x1: number, y1: number, x2: number, y2: number): Seg => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
const close = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

const CAT: CatalogLite[] = [
  { id: 'bed.queen', name: 'Queen bed', category: 'bedroom', size: { w: 1.6, d: 2.1, h: 0.6 }, mount: 'floor', rooms: ['bedroom'] },
  { id: 'sofa.3', name: 'Sofa', category: 'living', size: { w: 2.1, d: 0.9, h: 0.8 }, mount: 'floor' },
  { id: 'chair.arm', name: 'Armchair', category: 'living', size: { w: 0.8, d: 0.8, h: 0.8 }, mount: 'floor' },
  { id: 'rug.8x10', name: 'Rug', category: 'decor', size: { w: 2.4, d: 3.0, h: 0.01 }, mount: 'floor' },
  { id: 'shelf.wall', name: 'Wall shelf', category: 'storage', size: { w: 1.2, d: 0.25, h: 0.3 }, mount: 'wall', defaultElev: 1.4 },
  { id: 'lamp.pendant', name: 'Paper lantern', category: 'lighting', size: { w: 0.5, d: 0.5, h: 0.5 }, mount: 'ceiling' },
  { id: 'door.single', name: 'Door', category: 'door', size: { w: 0.86, d: 0.1, h: 2.03 }, mount: 'floor', opening: { kind: 'door', defaultSill: 0, swing: true } },
  { id: 'window.casement', name: 'Casement window', category: 'window', size: { w: 0.9, d: 0.1, h: 1.2 }, mount: 'wall', opening: { kind: 'window', defaultSill: 0.9 } },
  { id: 'window.picture', name: 'Picture window', category: 'window', size: { w: 1.5, d: 0.1, h: 1.5 }, mount: 'wall', opening: { kind: 'window', defaultSill: 0.6 } },
];

/** Every endpoint of every wall touches another wall (at its end or along it): the plan is closed. */
function closed(walls: Seg[]) {
  return walls.every((w, i) =>
    [w.a, w.b].every((p) =>
      walls.some((o, j) => {
        if (i === j) return false;
        const dx = o.b.x - o.a.x;
        const dy = o.b.y - o.a.y;
        const L2 = dx * dx + dy * dy;
        const t = Math.max(0, Math.min(1, ((p.x - o.a.x) * dx + (p.y - o.a.y) * dy) / L2));
        return Math.hypot(p.x - (o.a.x + dx * t), p.y - (o.a.y + dy * t)) < 1e-6;
      }),
    ),
  );
}
const squared = (w: Seg) => close(w.a.x, w.b.x) || close(w.a.y, w.b.y);

describe('geom', () => {
  it('squares walls within 5 degrees and leaves real diagonals', () => {
    const tilt = snapOrthogonal(S(0, 0, 4, 4 * Math.tan((3 * Math.PI) / 180)));
    expect(tilt.a.y).toBe(tilt.b.y);
    const vert = snapOrthogonal(S(1, 0, 1.2, 3));
    expect(vert.a.x).toBe(vert.b.x);
    const diag = snapOrthogonal(S(0, 0, 3, 1));
    expect(diag).toEqual(S(0, 0, 3, 1));
  });

  it('Douglas-Peucker removes jitter but keeps corners', () => {
    const noisy = [0, 0.5, 1, 1.5, 2, 2.5, 3].map((x, i) => ({ x, y: i % 2 ? 0.02 : -0.02 }));
    expect(douglasPeucker(noisy, 0.05)).toHaveLength(2);
    const corner = [{ x: 0, y: 0 }, { x: 1, y: 0.01 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 2.01, y: 2 }];
    const out = douglasPeucker(corner, 0.05);
    expect(out).toContainEqual({ x: 2, y: 0 });
    expect(out).toHaveLength(3);
  });

  it('merges collinear overlapping runs, keeps separate runs apart', () => {
    const out = mergeCollinear([S(0, 1, 2, 1), S(1.9, 1, 4, 1), S(4.5, 1, 6, 1), S(3, 0, 3, 1)], 0.02, 0.05);
    const h = out.filter((s) => s.a.y === 1 && s.b.y === 1).map((s) => [Math.min(s.a.x, s.b.x), Math.max(s.a.x, s.b.x)]);
    expect(h).toContainEqual([0, 4]);
    expect(h).toContainEqual([4.5, 6]);
    expect(out).toHaveLength(3);
  });

  it('lines up walls a few centimetres apart', () => {
    const out = alignLines([S(2, 0, 2, 3), S(2.03, 3, 2.03, 5)], 0.075);
    expect(out[0].a.x).toBeCloseTo(out[1].a.x, 9);
  });

  it('welds corners that miss each other into a closed loop', () => {
    const box = [S(0, 0, 5.06, 0), S(5, 0.05, 5, 4), S(5.04, 4, 0, 4.02), S(-0.05, 4.03, 0.02, 0.04)].map((s) => snapOrthogonal(s));
    const out = weldEndpoints(box, 0.15);
    expect(closed(out)).toBe(true);
    expect(out.every(squared)).toBe(true);
  });

  it('extends a wall that stops short of another (closes the room)', () => {
    const out = closeGaps([S(0, 0, 6, 0), S(0, 4, 6, 4), S(3, 0.2, 3, 3.75)], 0.3);
    expect(out[2].a.y).toBe(0);
    expect(out[2].b.y).toBe(4);
  });

  it('bridges a wall traced in two pieces around a door', () => {
    const out = bridgeGaps([S(0, 2, 1.5, 2), S(2.4, 2, 5, 2)], [{ x: 1.95, y: 2 }], 2.6);
    expect(out).toHaveLength(1);
    expect(len(out[0])).toBeCloseTo(5);
    // no opening in the gap: stays two walls
    expect(bridgeGaps([S(0, 2, 1.5, 2), S(2.4, 2, 5, 2)], [{ x: 4, y: 3 }], 2.6)).toHaveLength(2);
  });
});

describe('cleanWalls', () => {
  it('turns a messy trace into a closed, squared plan', () => {
    const messy: Seg[] = [
      S(0.03, 0, 3.1, 0.12), // top, tilted ~2 degrees, split in two pieces that overlap
      S(3.0, 0.1, 8.02, 0.04),
      S(8, 0, 8.05, 6.01), // right
      S(8.04, 6, 0.1, 6.06), // bottom
      S(0, 6.02, 0.02, 0.08), // left, corner misses by 8 cm
      S(4.02, 0.25, 4, 5.8), // partition stops 20-25 cm short at both ends
      S(4.01, 2, 4, 3), // duplicate piece of the partition
      S(1, 1, 1.05, 1.05), // a speck
    ];
    const out = cleanWalls(messy, { weld: 0.15, gap: 0.3, minLen: 0.25, dp: 0.06 });
    expect(out.every(squared)).toBe(true);
    expect(closed(out)).toBe(true);
    expect(out).toHaveLength(5);
    const part = out.find((w) => close(w.a.x, w.b.x) && w.a.x > 3 && w.a.x < 5)!;
    expect(Math.min(part.a.y, part.b.y)).toBeCloseTo(out.find((w) => close(w.a.y, w.b.y) && w.a.y < 1)!.a.y, 6);
  });

  it('snaps new walls onto fixed shell lines and drops redrawn shell walls', () => {
    const shell = [S(0.075, 0.075, 6, 0.075), S(6, 0.075, 6, 5), S(6, 5, 0.075, 5), S(0.075, 5, 0.075, 0.075)];
    const out = cleanWalls([S(3, 0.3, 3, 4.8), S(0.1, 0.1, 5.9, 0.1)], { fixed: shell });
    expect(out).toHaveLength(1);
    expect(out[0].a.y).toBeCloseTo(0.075);
    expect(out[0].b.y).toBeCloseTo(5);
  });
});

describe('items', () => {
  const doc = blankDoc({ w: 6, d: 5 });
  const box = shellBox(doc);
  const cat = new Map(CAT.map((c) => [c.id, c]));
  const item = (id: string, type: string, x: number, y: number, rot = 0, extra: Partial<DesignDoc['items'][number]> = {}) => {
    const c = cat.get(type)!;
    return { id, type, level: 0, pos: { x, y }, rot, size: { ...c.size }, elev: c.defaultElev ?? 0, ...extra };
  };

  it('shell box is the inside faces of the exterior walls', () => {
    expect(box.x0).toBeCloseTo(EXT_WALL);
    expect(box.x1).toBeCloseTo(6 - EXT_WALL);
  });

  it('pushes overlapping pieces apart, keeps them inside, ignores rugs and lamps', () => {
    const items = [item('a', 'sofa.3', 3, 2.5), item('b', 'chair.arm', 3.2, 2.6), item('c', 'chair.arm', 3.3, 2.4), item('r', 'rug.8x10', 3, 2.5), item('l', 'lamp.pendant', 3, 2.5, 0, { elev: 2.2 }), item('x', 'chair.arm', 5.9, 4.9)];
    const { items: out, overlaps } = resolveOverlaps(items, cat, box);
    expect(overlaps).toBe(0);
    const rug = out.find((i) => i.id === 'r')!;
    expect(rug.pos).toEqual({ x: 3, y: 2.5 }); // rugs stay under furniture
    for (const i of out) {
      expect(i.pos.x - i.size.w / 2).toBeGreaterThanOrEqual(box.x0 - 1e-9);
      expect(i.pos.y + i.size.d / 2).toBeLessThanOrEqual(box.y1 + 1e-9);
    }
  });

  it('a cabinet run with small overlaps shuffles along the wall instead of ping-ponging', () => {
    const base = { id: 'base', name: 'Base cabinet', category: 'kitchen' as const, size: { w: 0.61, d: 0.64, h: 0.91 }, mount: 'floor' as const };
    const range = { id: 'range', name: 'Range', category: 'kitchen' as const, size: { w: 0.76, d: 0.66, h: 0.97 }, mount: 'floor' as const };
    const cat2 = new Map([...cat, ['base', base], ['range', range]] as [string, CatalogLite][]);
    const mk = (id: string, c: CatalogLite, x: number) => ({ id, type: c.id, level: 0, pos: { x, y: 0.47 }, rot: 0, size: { ...c.size }, elev: 0 });
    const run = [mk('b1', base, 1.4), mk('b2', base, 2.0), mk('r', range, 2.65), mk('b3', base, 3.3)];
    const { items: out, overlaps } = resolveOverlaps(run, cat2, box);
    expect(overlaps).toBe(0);
    for (const i of out) expect(i.pos.y - i.size.d / 2).toBeCloseTo(0.15, 1); // still backed onto the wall
    expect(Math.max(...out.map((i) => Math.abs(i.pos.x - run.find((r) => r.id === i.id)!.pos.x)))).toBeLessThan(0.1); // small shuffles only
  });

  it('does not move locked pieces', () => {
    const { items: out } = resolveOverlaps([item('a', 'sofa.3', 3, 2.5, 0, { locked: true }), item('b', 'chair.arm', 3, 2.5)], cat, box);
    expect(out[0].pos).toEqual({ x: 3, y: 2.5 });
    expect(out[1].pos).not.toEqual({ x: 3, y: 2.5 });
  });

  it('backs a wall shelf onto the nearest wall, facing into the room', () => {
    const walls = doc.walls;
    const right = backToWall(item('s', 'shelf.wall', 5.5, 2.5), walls);
    expect(right.rot).toBeCloseTo(Math.PI / 2); // front faces -x
    expect(right.pos.x + right.size.d / 2).toBeCloseTo(6 - EXT_WALL);
    const top = backToWall(item('s', 'shelf.wall', 3, 0.4), walls);
    expect(top.rot).toBe(0);
    expect(top.pos.y - top.size.d / 2).toBeCloseTo(EXT_WALL);
  });
});

describe('openings', () => {
  const walls: Wall[] = [
    { id: 'top', level: 0, a: { x: 0.075, y: 0.075 }, b: { x: 5.925, y: 0.075 }, thickness: 0.15, kind: 'exterior' },
    { id: 'mid', level: 0, a: { x: 3, y: 0.075 }, b: { x: 3, y: 4.925 }, thickness: 0.1, kind: 'interior' },
  ];
  const cat = new Map(CAT.map((c) => [c.id, c]));

  it('puts openings on the nearest wall, inside its length, spread apart', () => {
    const { openings, dropped } = attachOpenings(
      [
        { kind: 'window', type: 'window.casement', at: { x: 0.2, y: 0.12 }, width: 0.9 }, // past the wall start
        { kind: 'window', type: 'window.casement', at: { x: 0.5, y: 0.05 }, width: 0.9 }, // overlaps the first
        { kind: 'door', type: 'door.single', at: { x: 3.05, y: 2.5 }, width: 0.86 },
        { kind: 'window', type: 'window.casement', at: { x: 3, y: 2 }, width: 0.9 }, // window on an interior wall: no
        { kind: 'door', type: 'door.single', at: { x: 1.5, y: 3 }, width: 0.86 }, // nowhere near a wall
      ],
      walls,
      cat,
    );
    expect(dropped).toBe(2);
    const win = openings.filter((o) => o.kind === 'window').sort((p, q) => p.t - q.t);
    expect(win).toHaveLength(2);
    expect(win[0].t).toBeGreaterThanOrEqual(0.45 + 0.05 - 1e-9);
    expect(win[1].t - win[0].t).toBeGreaterThanOrEqual(0.9 + 0.1 - 1e-9);
    expect(win[0].sill).toBe(0.9);
    const door = openings.find((o) => o.kind === 'door')!;
    expect(door.wallId).toBe('mid');
    expect(door.t).toBeCloseTo(2.5 - 0.075);
  });

  it('picks catalog door/window ids by style, with conventional ids when the catalog has none', () => {
    expect(openingType('window', 'picture', CAT)).toBe('window.picture');
    expect(openingType('window', 'double_hung', CAT)).toBe('window.casement');
    expect(openingType('door', 'pocket', [])).toBe('door.pocket');
    expect(openingType('opening', 'cased', [])).toBe('door.opening');
  });
});

// ------------------------------------------------------------------ furnish
describe('applyFurnish', () => {
  const base = () => {
    const d = blankDoc({ w: 7.3, d: 6.1 });
    d.items.push({ id: 'keep', type: 'sofa.3', level: 0, pos: { x: 2, y: 5 }, rot: Math.PI, size: { w: 2.1, d: 0.9, h: 0.8 }, elev: 0, locked: true });
    d.items.push({ id: 'old', type: 'chair.arm', level: 0, pos: { x: 5, y: 5 }, rot: 0, size: { w: 0.8, d: 0.8, h: 0.8 }, elev: 0 });
    return d;
  };
  const option = (doc: DesignDoc): FurnishOption => {
    const front = doc.walls.find((w) => w.a.y > 6 && w.b.y > 6)!; // bottom exterior wall
    return {
      title: 'Calm one bed',
      summary: 'Bedroom at the back.',
      walls: [
        { ref: 'w1', x1: 0.2, y1: 3.02, x2: 7.0, y2: 3.1 }, // tilted ~0.7 degrees, ends short of the shell
        { ref: 'w2', x1: 0.075, y1: 0.075, x2: 7.225, y2: 0.075 }, // redraws the shell: dropped
      ],
      openings: [
        { wall: 'w1', kind: 'door', type: 'door.single', t: 2, width: 0.86, swingLeft: true, hinge: 'a' },
        { wall: front.id, kind: 'door', type: 'door.single', t: 3.6, width: 0.91, swingLeft: false, hinge: 'b' },
        { wall: 'nope', kind: 'door', type: 'door.single', t: 1, width: 0.86, swingLeft: false, hinge: 'a' },
        { wall: 'w1', kind: 'window', type: 'window.casement', t: 4, width: 0.9, swingLeft: false, hinge: 'a' }, // window on interior: no
      ],
      rooms: [
        { name: 'Bedroom', kind: 'bedroom', x: 3.6, y: 1.5, floor: 'floor.oak' },
        { name: 'Living', kind: 'living', x: 3.6, y: 3.06, floor: '' }, // seed on the wall: moved off it
      ],
      items: [
        { type: 'bed.queen', x: 3.6, y: 1.2, rot: 2, w: 0, d: 0, h: 0, elev: -1, finish: '', label: 'MAIN BED', lift: true, accent: false },
        { type: 'chair.arm', x: 3.7, y: 1.3, rot: 0, w: 0, d: 0, h: 0, elev: -1, finish: '', label: '', lift: false, accent: true }, // on the bed
        { type: 'sofa.3', x: 8.5, y: 4.5, rot: 91, w: 9, d: 0, h: 0, elev: -1, finish: '', label: '', lift: false, accent: false }, // outside, huge
        { type: 'unicorn.statue', x: 2, y: 2, rot: 0, w: 0, d: 0, h: 0, elev: -1, finish: '', label: '', lift: false, accent: false },
        { type: 'door.single', x: 2, y: 2, rot: 0, w: 0, d: 0, h: 0, elev: -1, finish: '', label: '', lift: false, accent: false }, // a door as an item: no
        { type: 'shelf.wall', x: 6.6, y: 4.2, rot: 0, w: 0, d: 0, h: 0, elev: -1, finish: '', label: '', lift: false, accent: false },
      ],
      finishes: { exterior: '', roof: '', trim: '', defaultFloor: 'floor.oak', defaultWall: '', cabinets: '', counters: '', backsplash: '', bathTile: '' },
      notes: [],
    };
  };

  it('layout: squares and joins the new wall, drops bad ids, keeps locked items, one clean doc', () => {
    const doc = base();
    const { doc: out, report } = applyFurnish(doc, option(doc), CAT, { mode: 'layout' });
    // walls: 4 exterior + 1 interior, interior squared and landing on the exterior centre lines
    expect(out.walls.filter((w) => w.kind === 'exterior')).toEqual(doc.walls);
    const inner = out.walls.filter((w) => w.kind === 'interior');
    expect(inner).toHaveLength(1);
    expect(inner[0].a.y).toBe(inner[0].b.y);
    expect(Math.min(inner[0].a.x, inner[0].b.x)).toBeCloseTo(EXT_WALL / 2);
    expect(Math.max(inner[0].a.x, inner[0].b.x)).toBeCloseTo(7.3 - EXT_WALL / 2);
    expect(inner[0].id).not.toBe('w1');
    // openings: door on the new wall + front door; unknown wall and interior window dropped
    expect(out.openings).toHaveLength(2);
    expect(out.openings.some((o) => o.wallId === inner[0].id && o.kind === 'door')).toBe(true);
    expect(report.droppedOpenings).toBe(2);
    // rooms replaced; seeds off the wall
    expect(out.rooms.map((r) => r.name).sort()).toEqual(['Bedroom', 'Living']);
    const living = out.rooms.find((r) => r.name === 'Living')!;
    expect(Math.abs(living.seed.y - inner[0].a.y)).toBeGreaterThanOrEqual(0.2 - 1e-9);
    // items: unknown + door-as-item dropped; locked kept; old unlocked replaced
    expect(report.droppedItems).toBe(2);
    expect(out.items.find((i) => i.id === 'keep')).toBeTruthy();
    expect(out.items.find((i) => i.id === 'old')).toBeUndefined();
    const bed = out.items.find((i) => i.type === 'bed.queen')!;
    expect(bed.rot).toBe(0); // 2 degrees snapped
    expect(bed.size).toEqual({ w: 1.6, d: 2.1, h: 0.6 });
    expect(bed.label).toBe('MAIN BED');
    expect(bed.lift).toBe(true);
    const sofa = out.items.find((i) => i.type === 'sofa.3' && i.id !== 'keep')!;
    expect(sofa.size.w).toBeCloseTo(4.2); // clamped to 2x default
    expect(sofa.rot).toBeCloseTo(Math.PI / 2);
    const box = shellBox(out);
    for (const i of out.items) {
      const hx = Math.abs(Math.cos(i.rot)) * i.size.w / 2 + Math.abs(Math.sin(i.rot)) * i.size.d / 2;
      expect(i.pos.x - hx).toBeGreaterThanOrEqual(box.x0 - 1e-6);
      expect(i.pos.x + hx).toBeLessThanOrEqual(box.x1 + 1e-6);
    }
    expect(report.overlaps).toBe(0);
    expect(report.crossing).toBe(1); // the 4.2 m sofa fits neither room
    expect(report.notes.some((n) => /crosses a wall/.test(n))).toBe(true);
    const shelf = out.items.find((i) => i.type === 'shelf.wall')!;
    expect(shelf.elev).toBe(1.4);
    expect(shelf.rot).toBeCloseTo(Math.PI / 2);
    // finishes merged, source stamped
    expect(out.finishes.defaultFloor).toBe('floor.oak');
    expect(out.meta.source).toBe('ai');
    // ids are fresh and unique
    const ids = [...out.walls, ...out.openings, ...out.items, ...out.rooms].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("hands off to the core: the result is already valid and fitted (validateDoc and refitOpenings change nothing)", () => {
    const doc = base();
    const opt = option(doc);
    const front = doc.walls.find((w) => w.a.y > 6 && w.b.y > 6)!;
    // a door jammed into the corner: the core's clearance rule slides it clear of the side wall
    opt.openings.push({ wall: front.id, kind: 'door', type: 'door.single', t: 0.3, width: 0.86, swingLeft: false, hinge: 'a' });
    const { doc: out } = applyFurnish(doc, opt, CAT, { mode: 'layout' });
    const v = validateDoc(JSON.parse(JSON.stringify(out)));
    expect(v.ok && v.warnings).toEqual([]);
    expect(refitOpenings(out)).toBe(out);
    const corner = out.openings.filter((o) => o.wallId === front.id).sort((p, q) => p.t - q.t)[0];
    expect(corner.t - corner.width / 2).toBeGreaterThanOrEqual(EXT_WALL / 2 - 1e-9);
  });

  it('furnish mode keeps walls, openings and rooms', () => {
    const doc = base();
    const opt = option(doc);
    const { doc: out } = applyFurnish(doc, { ...opt, walls: [], openings: [], rooms: [] }, CAT, { mode: 'furnish' });
    expect(out.walls).toEqual(doc.walls);
    expect(out.rooms).toEqual(doc.rooms);
    expect(out.items.length).toBeGreaterThan(2);
  });

  it('does not mutate its input', () => {
    const doc = base();
    const copy = JSON.parse(JSON.stringify(doc));
    applyFurnish(doc, option(doc), CAT, { mode: 'layout' });
    expect(doc).toEqual(copy);
  });

  it('with an empty catalog: still lays out walls, rooms and conventional doors; no furniture', () => {
    const doc = base();
    const { doc: out, report } = applyFurnish(doc, option(doc), [], { mode: 'layout' });
    expect(out.walls.filter((w) => w.kind === 'interior')).toHaveLength(1);
    expect(out.openings.filter((o) => o.kind === 'door')).toHaveLength(2);
    expect(out.items.filter((i) => i.id !== 'keep')).toHaveLength(0);
    expect(report.droppedItems).toBe(6);
  });
});

// ------------------------------------------------------------------ import
describe('planToDoc', () => {
  // A 10 m x 7.5 m cottage drawn at 50 px per metre (0.02 m/px) with an origin offset, traced sloppily.
  const P = (m: number) => 40 + m * 50;
  const raw = (over: Partial<ImportRaw> = {}): ImportRaw => ({
    imageWidth: 640,
    imageHeight: 480,
    metresPerPixel: 0.02,
    scaleSource: 'dimension',
    scaleEvidence: '33\'-0" across the top',
    walls: [
      { x1: P(0), y1: P(0), x2: P(5.1), y2: P(0.08), exterior: true }, // top, in two tilted pieces
      { x1: P(4.9), y1: P(0.05), x2: P(10.05), y2: P(0), exterior: true },
      { x1: P(10), y1: P(-0.04), x2: P(10.06), y2: P(7.5), exterior: true }, // right
      { x1: P(10), y1: P(7.5), x2: P(6.2), y2: P(7.52), exterior: true }, // bottom left of the door
      { x1: P(5.2), y1: P(7.5), x2: P(0.06), y2: P(7.47), exterior: true }, // bottom right of the door (gap 1 m)
      { x1: P(0), y1: P(7.55), x2: P(-0.05), y2: P(0.07), exterior: true }, // left
      { x1: P(4), y1: P(0.2), x2: P(4.03), y2: P(7.3), exterior: false }, // partition short at both ends
      { x1: P(4), y1: P(3.5), x2: P(9.8), y2: P(3.52), exterior: false }, // partition short of the right wall
    ],
    openings: [
      { kind: 'door', style: 'single', x: P(5.7), y: P(7.5), widthPx: 45 }, // in the gap of the bottom wall
      { kind: 'door', style: 'pocket', x: P(4.02), y: P(2), widthPx: 40 },
      { kind: 'window', style: 'picture', x: P(2), y: P(0.03), widthPx: 75 },
      { kind: 'window', style: 'casement', x: P(7), y: P(4), widthPx: 45 }, // in mid-room: left out
    ],
    rooms: [
      { name: 'LIVING ROOM', kind: 'living', x: P(2), y: P(4), areaSqft: 320 },
      { name: 'BEDROOM 1', kind: 'bedroom', x: P(7), y: P(1.7), areaSqft: 200 },
      { name: 'bath', kind: 'bath', x: P(7), y: P(5.5), areaSqft: -1 },
    ],
    confidence: 0.8,
    notes: ['Stair symbol ignored.'],
    ...over,
  });

  it('cleans, scales and places the plan at the origin', () => {
    const out = planToDoc(raw(), { catalog: CAT });
    const { doc } = out;
    expect(doc.footprint.w).toBeCloseTo(10 + EXT_WALL, 1);
    expect(doc.footprint.d).toBeCloseTo(7.5 + EXT_WALL, 1);
    expect(doc.walls.every(squared)).toBe(true);
    expect(closed(doc.walls)).toBe(true);
    expect(doc.walls.filter((w) => w.kind === 'exterior')).toHaveLength(4);
    expect(doc.walls.filter((w) => w.kind === 'interior')).toHaveLength(2);
    const xs = doc.walls.flatMap((w) => [w.a.x, w.b.x]);
    expect(Math.min(...xs)).toBeCloseTo(EXT_WALL / 2);
    // openings on walls, window not mid-room
    expect(doc.openings).toHaveLength(3);
    for (const o of doc.openings) {
      const w = doc.walls.find((x) => x.id === o.wallId)!;
      expect(o.t - o.width / 2).toBeGreaterThan(0);
      expect(o.t + o.width / 2).toBeLessThan(len(w));
    }
    expect(doc.openings.find((o) => o.kind === 'window')!.type).toBe('window.picture');
    expect(doc.openings.find((o) => o.type === 'door.pocket') ?? doc.openings.filter((o) => o.kind === 'door')).toBeTruthy();
    // rooms tidy and inside
    expect(doc.rooms.map((r) => r.name)).toEqual(['Living Room', 'Bedroom 1', 'Bath']);
    for (const r of doc.rooms) {
      expect(r.seed.x).toBeGreaterThan(0);
      expect(r.seed.x).toBeLessThan(doc.footprint.w);
    }
    expect(doc.meta.source).toBe('import');
    expect(out.scale.source).toBe('dimension');
    expect(out.notes.some((n) => /left out/.test(n))).toBe(true);
    expect(out.notes).toContain('Stair symbol ignored.');
    // overlay is back in image pixels
    const ow = out.overlay.walls.map((w) => w.a.x);
    expect(Math.min(...ow)).toBeCloseTo(40, -1);
  });

  it('import output is a fixed point of the core checks', () => {
    const { doc } = planToDoc(raw(), { catalog: CAT });
    const v = validateDoc(JSON.parse(JSON.stringify(doc)));
    expect(v.ok && v.warnings).toEqual([]);
    expect(refitOpenings(doc)).toBe(doc);
  });

  it('the user scale wins; known width beats the model', () => {
    const user = planToDoc(raw(), { metresPerPixel: 0.04 });
    expect(user.scale.source).toBe('user');
    expect(user.doc.footprint.w).toBeCloseTo(20 + EXT_WALL, 0);
    const known = planToDoc(raw(), { knownWidthM: 12 });
    expect(known.scale.source).toBe('known_width');
    expect(known.doc.footprint.w).toBeCloseTo(12, 1);
  });

  it('falls back to door widths, then to an assumed width, and lowers confidence', () => {
    const doors = chooseScale(raw({ metresPerPixel: 0, scaleSource: 'assumed' }), {});
    expect(doors.source).toBe('door');
    expect(doors.mpp).toBeCloseTo(0.84 / 42.5, 4);
    const none = planToDoc(raw({ metresPerPixel: 0, scaleSource: 'assumed', openings: [] }));
    expect(none.scale.source).toBe('assumed');
    expect(none.doc.footprint.w).toBeCloseTo(9, 1);
    expect(none.confidence).toBeLessThan(0.8);
  });

  it('a picked wall sets the scale', () => {
    const out = planToDoc(raw());
    const top = out.overlay.walls.reduce((p, q) => (len(q) > len(p) ? q : p));
    const mpp = scaleFromWall(top, 30);
    const again = planToDoc(raw(), { metresPerPixel: mpp });
    expect(again.doc.footprint.w).toBeCloseTo(30 * 0.3048 + EXT_WALL, 1);
  });

  it('nothing found: an empty starter square, confidence 0', () => {
    const out = planToDoc(raw({ walls: [], openings: [], rooms: [], confidence: 0 }));
    expect(out.doc.walls).toHaveLength(4);
    expect(out.doc.rooms).toHaveLength(1);
    expect(out.confidence).toBe(0);
  });

  it('flags written areas that do not match the traced size', () => {
    const out = planToDoc(raw({ rooms: [{ name: 'Living', kind: 'living', x: P(2), y: P(4), areaSqft: 3000 }] }));
    expect(out.notes.some((n) => /do not match/.test(n))).toBe(true);
  });
});

describe('wall backing, clear floor, dimension scale (D10b)', () => {
  const doc = blankDoc({ w: 6, d: 5 });
  const walls = doc.walls;
  const box = shellBox(doc);
  const base: CatalogLite = { id: 'kitchen.base', name: 'Base cabinet', category: 'kitchen', size: { w: 0.61, d: 0.64, h: 0.91 }, mount: 'floor' };
  const toilet: CatalogLite = { id: 'bath.toilet', name: 'Toilet', category: 'bath', size: { w: 0.48, d: 0.71, h: 0.76 }, mount: 'floor' };
  const table: CatalogLite = { id: 'table.round', name: 'Round table', category: 'dining', size: { w: 0.9, d: 0.9, h: 0.75 }, mount: 'floor' };
  const cat = new Map([...CAT, base, toilet, table].map((c) => [c.id, c]));
  const mk = (id: string, c: CatalogLite, x: number, y: number, rot = 0) => ({ id, type: c.id, level: 0, pos: { x, y }, rot, size: { ...c.size }, elev: 0 });

  it('snapBack: a bed 0.3 m off the top wall goes flush; a cabinet facing the wall is turned round', () => {
    const bed = snapBack(mk('b', cat.get('bed.queen')!, 3, 0.15 + 0.3 + 1.05), walls);
    expect(bed.rot).toBe(0);
    expect(bed.pos.y - bed.size.d / 2).toBeCloseTo(0.155, 2);
    expect(bed.pos.x).toBeCloseTo(3);
    const cab = snapBack(mk('c', base, 2, 0.6, Math.PI), walls); // front toward the top wall
    expect(cab.rot).toBe(0);
    expect(backGapOf(cab, walls)).toBeLessThan(0.01);
  });

  it('snapBack: turns a turnable piece a quarter only when asked, and leaves free-standing pieces alone', () => {
    const t = mk('t', toilet, 0.15 + 0.4, 2.5, 0); // beside the left wall, facing +y
    expect(snapBack(t, walls, { reach: 0.45 }).rot).toBe(0);
    const turned = snapBack(t, walls, { reach: 0.45, turn: true });
    expect(turned.rot).toBeCloseTo((3 * Math.PI) / 2); // front faces +x, back on the left wall
    expect(backGapOf(turned, walls)).toBeLessThan(0.01);
    const mid = mk('m', table, 3, 2.5);
    expect(snapBack(mid, walls)).toBe(mid);
  });

  it('the wall the model names wins over a nearer one', () => {
    const left = walls.find((w) => Math.abs(w.a.x - w.b.x) < 1e-6 && w.a.x < 1)!;
    const bed = mk('b', cat.get('bed.queen')!, 1.5, 1.3); // nearer the top wall
    const out = snapBack(bed, walls, { only: wallFor(left, walls, bed.pos), reach: 1.5, turn: true });
    expect(out.rot).toBeCloseTo((3 * Math.PI) / 2);
    expect(out.pos.x - out.size.d / 2).toBeCloseTo(0.155, 2);
  });

  it('a toilet has clear floor in front and to its sides; a table in it moves out', () => {
    const t = mk('t', toilet, 2, 0.15 + 0.355);
    const h = haloOf(t, 'toilet')!;
    expect(h.y1 - (t.pos.y + 0.355)).toBeCloseTo(0.54);
    expect(h.x1 - h.x0).toBeCloseTo(0.78);
    const tb = mk('x', table, 2, 1.3);
    const { items: out } = resolveOverlaps([t, tb], cat, box, walls, 40, { halo: (i) => (i.id === 't' ? haloOf(i, 'toilet') : null) });
    const moved = out.find((i) => i.id === 'x')!;
    const hb = haloOf(out.find((i) => i.id === 't')!, 'toilet')!;
    const tbBox = { x0: moved.pos.x - 0.45, x1: moved.pos.x + 0.45, y0: moved.pos.y - 0.45, y1: moved.pos.y + 0.45 };
    expect(Math.min(hb.x1, tbBox.x1) - Math.max(hb.x0, tbBox.x0) <= 0.01 || Math.min(hb.y1, tbBox.y1) - Math.max(hb.y0, tbBox.y0) <= 0.01).toBe(true);
  });

  it('keep-clear zones (door swings) push pieces out when there is room', () => {
    const tb = mk('x', table, 3, 4.3);
    const { items: out } = resolveOverlaps([tb], cat, box, walls, 40, { zones: [{ x0: 2.5, y0: 3.9, x1: 3.5, y1: 4.85 }] });
    expect(out[0].pos.y + 0.45).toBeLessThanOrEqual(3.9);
  });

  it('applyFurnish: `against` puts a mis-placed, mis-turned bed flush on the named wall', () => {
    const top = walls.find((w) => Math.abs(w.a.y - w.b.y) < 1e-6 && w.a.y < 1)!;
    const opt: FurnishOption = {
      title: 't', summary: '', walls: [], openings: [], rooms: [],
      items: [{ type: 'bed.queen', against: top.id, x: 3.2, y: 1.6, rot: 180, w: 0, d: 0, h: 0, elev: -1, finish: '', label: '', lift: false, accent: false }],
      finishes: { exterior: '', roof: '', trim: '', defaultFloor: '', defaultWall: '', cabinets: '', counters: '', backsplash: '', bathTile: '' },
      notes: [],
    };
    const { doc: out } = applyFurnish(doc, opt, [...CAT], { mode: 'furnish' });
    const bed = out.items[0];
    expect(bed.rot).toBe(0);
    expect(bed.pos.y - bed.size.d / 2).toBeCloseTo(0.155, 2);
    expect(bed.pos.x).toBeCloseTo(3.2, 1);
  });

  it('dimension strings: parsed and measured by us, the median wins over the model\'s arithmetic', () => {
    expect(parseDimText('24\'-0"')).toBeCloseTo(7.3152, 4);
    expect(parseDimText('12\' 6"')).toBeCloseTo(3.81, 3);
    expect(parseDimText('20\'')).toBeCloseTo(6.096, 3);
    expect(parseDimText('3.80 m')).toBeCloseTo(3.8);
    expect(parseDimText('3800')).toBeCloseTo(3.8);
    expect(parseDimText('380 cm')).toBeCloseTo(3.8);
    expect(parseDimText('kitchen')).toBeNull();
    const r: ImportRaw = {
      imageWidth: 800, imageHeight: 800, metresPerPixel: 0.05, scaleSource: 'dimension', scaleEvidence: '',
      walls: [{ x1: 100, y1: 100, x2: 700, y2: 100, exterior: true }, { x1: 700, y1: 100, x2: 700, y2: 600, exterior: true }, { x1: 700, y1: 600, x2: 100, y2: 600, exterior: true }, { x1: 100, y1: 600, x2: 100, y2: 100, exterior: true }],
      openings: [], rooms: [], confidence: 0.9, notes: [],
      dims: [
        { text: '24\'-0"', metres: 7.3152, x1: 95, y1: 50, x2: 705, y2: 50 },
        { text: '20\'-0"', metres: 6.096, x1: 50, y1: 95, x2: 50, y2: 603 },
        { text: '9\'', metres: 2.7432, x1: 95, y1: 70, x2: 323, y2: 70 },
      ],
    };
    const s = chooseScale(r, {});
    expect(s.source).toBe('dimension');
    expect(s.mpp).toBeCloseTo(7.3152 / 610, 4);
  });
});
