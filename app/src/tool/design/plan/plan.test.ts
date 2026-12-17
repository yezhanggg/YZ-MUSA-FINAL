// Plan view pure helpers: feet-and-inches labels, hit testing, wall outlines and rooms, edits, snapping, dimension
// chains, opening symbols.
import { describe, expect, it } from 'vitest';
import { blankDoc, type DesignDoc, type Item, type Opening, type Wall } from '../model';
import { exteriorDims, chainLengths } from './dims';
import {
  faceAt,
  hitItem,
  hitOpening,
  hitTest,
  hitWall,
  inMarquee,
  itemCorners,
  leftOf,
  mul,
  netPolygon,
  polyArea,
  wallFaces,
  wallFrame,
  wallGeoms,
} from './geom';
import * as G from '../geometry';
import * as Ops from '../ops';
import { wallGaps } from './snap';
import { doorStyle, fitLabel, openingSymbol } from './symbols';
import { ftIn, ftShort, snapIn, sqftText } from './units';

const W = 7.3;
const D = 6.1;
const H = 0.075;
const close = (a: number, b: number, e = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(e);

function doc2(): DesignDoc {
  const d = blankDoc({ w: W, d: D });
  d.walls.push({ id: 'v1', level: 0, a: { x: 4.2, y: H }, b: { x: 4.2, y: D - H }, thickness: 0.1, kind: 'interior' });
  return d;
}

const item = (id: string, x: number, y: number, rot = 0, w = 1, d = 0.5): Item => ({ id, type: 'box', level: 0, pos: { x, y }, rot, size: { w, d, h: 0.5 }, elev: 0 });

describe('ft-in labels', () => {
  it('formats architectural lengths', () => {
    expect(ftIn(7.3)).toBe(`23'-11"`);
    expect(ftIn(6.1)).toBe(`20'-0"`);
    expect(ftIn(0.1524)).toBe('6"');
    expect(ftIn(0.3048 * 12)).toBe(`12'-0"`);
    expect(ftIn(0)).toBe('0"');
  });
  it('carries 12 inches into the feet', () => {
    expect(ftIn(0.3048 - 0.004)).toBe(`1'-0"`);
    expect(ftIn(0.3048 * 2 - 0.004)).toBe(`2'-0"`);
  });
  it('does halves and quarters', () => {
    expect(ftIn(0.0127, 0.5)).toBe('½"');
    expect(ftIn(4.0, 0.5)).toBe(`13'-1½"`);
    expect(ftIn(0.3048 + 0.0254 * 3.25, 0.25)).toBe(`1'-3¼"`);
  });
  it('keeps the sign', () => {
    expect(ftIn(-0.3048)).toBe(`-1'-0"`);
  });
  it('short feet and square feet', () => {
    expect(ftShort(0.3048 * 24)).toBe(`24'`);
    expect(ftShort(7.3)).toBe(`23'-11"`);
    expect(sqftText(40.6)).toBe('437 sq ft');
    close(snapIn(0.03), 0.0254);
  });
});

describe('hit testing', () => {
  it('hits rotated items in their own frame', () => {
    const it45 = item('a', 2, 2, Math.PI / 4, 2, 0.2);
    // along the long axis (45°) it hits, across the corner of the axis-aligned box it does not
    expect(hitItem([it45], { x: 2.6, y: 2.6 })).toBe('a');
    expect(hitItem([it45], { x: 2.6, y: 1.4 })).toBeNull();
    expect(hitItem([it45], { x: 2.6, y: 1.4 }, 1)).toBe('a');
  });
  it('picks the topmost item', () => {
    expect(hitItem([item('under', 1, 1), item('over', 1.2, 1)], { x: 1.1, y: 1 })).toBe('over');
  });
  it('hits walls within half their thickness plus tolerance', () => {
    const d = doc2();
    expect(hitWall(d.walls, { x: 4.24, y: 3 })?.id).toBe('v1');
    expect(hitWall(d.walls, { x: 4.3, y: 3 })).toBeNull();
    expect(hitWall(d.walls, { x: 4.3, y: 3 }, 0.06)?.id).toBe('v1');
  });
  it('hits openings over walls, items over walls', () => {
    const d = doc2();
    const top = d.walls[0];
    const o: Opening = { id: 'o', wallId: top.id, kind: 'window', type: 'window.casement', t: 2, width: 1, height: 1, sill: 0.9 };
    const byId = new Map(d.walls.map((w) => [w.id, w]));
    expect(hitOpening([o], byId, { x: 2.0 + H, y: H })).toBe('o');
    expect(hitOpening([o], byId, { x: 3.0 + H, y: H })).toBeNull();
    expect(hitTest({ x: 2.0 + H, y: H }, [], d.walls, [o], 0.01)).toEqual({ kind: 'opening', id: 'o' });
    expect(hitTest({ x: 4.0, y: 3 }, [item('it', 4, 3)], d.walls, [], 0.01)).toEqual({ kind: 'item', id: 'it' });
    expect(hitTest({ x: 4.2, y: 1 }, [], d.walls, [], 0.01)?.kind).toBe('wall');
  });
  it('marquee: window needs the whole thing, crossing any touch', () => {
    const pts = itemCorners(item('a', 2, 2, 0, 1, 1));
    const box = { x0: 1.8, y0: 1.8, x1: 3, y1: 3 };
    expect(inMarquee(box, pts, false)).toBe(false);
    expect(inMarquee(box, pts, true)).toBe(true);
    expect(inMarquee({ x0: 1, y0: 1, x1: 3, y1: 3 }, pts, false)).toBe(true);
    expect(inMarquee({ x0: 5, y0: 5, x1: 6, y1: 6 }, pts, true)).toBe(false);
    // box fully inside a big item counts as crossing
    expect(inMarquee({ x0: 1.9, y0: 1.9, x1: 2.1, y1: 2.1 }, pts, true)).toBe(true);
  });
});

describe('walls and rooms (local fallback geometry)', () => {
  it('mitres L corners to the footprint corners', () => {
    const d = blankDoc({ w: W, d: D });
    const g = wallGeoms(d.walls, []);
    const outer = [...g.values()].flatMap((x) => x.outline);
    const xs = outer.map((p) => p.x);
    const ys = outer.map((p) => p.y);
    close(Math.min(...xs), 0);
    close(Math.max(...xs), W);
    close(Math.min(...ys), 0);
    close(Math.max(...ys), D);
  });
  it('cuts gaps for openings', () => {
    const d = blankDoc({ w: W, d: D });
    const top = d.walls[0];
    const g = wallGeoms(d.walls, [{ id: 'o', wallId: top.id, kind: 'door', type: 'door.single', t: 2, width: 0.9, height: 2, sill: 0 }]);
    const t = g.get(top.id)!;
    expect(t.pieces.length).toBe(2);
    expect(t.cuts).toEqual([[1.55, 2.45]]);
  });
  it('finds rooms with net areas inside the wall faces', () => {
    const d = blankDoc({ w: W, d: D });
    const faces = wallFaces(d.walls);
    expect(faces.length).toBe(1);
    const net = netPolygon(faces[0], d.walls);
    close(Math.abs(polyArea(net)), (W - 0.3) * (D - 0.3), 1e-6);
  });
  it('splits a room with a T-joined interior wall', () => {
    const d = doc2();
    const faces = wallFaces(d.walls);
    expect(faces.length).toBe(2);
    const left = faceAt(faces, { x: 1, y: 1 })!;
    const right = faceAt(faces, { x: 6, y: 1 })!;
    expect(left).not.toBe(right);
    close(Math.abs(polyArea(netPolygon(left, d.walls))), (4.2 - 0.05 - 0.15) * (D - 0.3), 1e-6);
  });
  it('ignores dangling walls and joins walls that stop at a face', () => {
    const d = blankDoc({ w: W, d: D });
    d.walls.push({ id: 'stub', level: 0, a: { x: 2, y: H }, b: { x: 2, y: 2 }, thickness: 0.1, kind: 'interior' });
    expect(wallFaces(d.walls).length).toBe(1);
    // a wall drawn to the inside face (not the centre line) of the bottom wall still closes the room
    d.walls.push({ id: 'v', level: 0, a: { x: 4, y: H }, b: { x: 4, y: D - 0.15 }, thickness: 0.1, kind: 'interior' });
    expect(wallFaces(d.walls).length).toBe(2);
  });
});

describe('plan edits through design/ops.ts (sign conventions the view relies on)', () => {
  it('moveWall with a vector along the plan n moves the wall that way, neighbours stretch', () => {
    const d = blankDoc({ w: W, d: D });
    const right = d.walls[1];
    const n = wallFrame(right).n; // (-1, 0): the right wall runs down the screen
    const next = Ops.moveWall(d, right.id, mul(n, 0.5));
    const r = next.walls.find((w) => w.id === right.id)!;
    close(r.a.x, W - H - 0.5);
    close(next.walls[0].b.x, W - H - 0.5);
    close(next.walls[2].a.x, W - H - 0.5);
  });
  it('moveWallEndpoint keeps the joined end with it', () => {
    const d = blankDoc({ w: W, d: D });
    const left = d.walls[3];
    const bottom = d.walls[2];
    const next = Ops.moveWallEndpoint(d, left.id, 'a', { x: -1, y: D - H });
    const b = next.walls.find((w) => w.id === bottom.id)!.b;
    close(b.x, -1);
    close(b.y, D - H);
  });
  it('resizeItem with a handle keeps the opposite edge, like the plan handles', () => {
    const d = { ...blankDoc({ w: W, d: D }), items: [item('a', 2, 2, Math.PI / 2, 2, 1)] };
    const next = Ops.resizeItem(d, 'a', { w: 3 }, { handle: { x: 1, y: 0 }, max: { w: 2.5 } });
    const it = next.items[0];
    close(it.size.w, 2.5);
    // local +x is screen +y at 90°: the far end moved 0.5 m down, the centre 0.25 m
    close(it.pos.y, 2.25);
  });
  it('rotateItems about a pivot', () => {
    const d = { ...blankDoc({ w: W, d: D }), items: [item('a', 1, 0), item('b', -1, 0)] };
    const n = Ops.rotateItems(d, ['a', 'b'], Math.PI / 2, { pivot: { x: 0, y: 0 } });
    close(n.items[0].pos.y, 1);
    close(n.items[0].rot, Math.PI / 2);
  });
  it('doors on outside walls swing into the cottage by default', () => {
    const d = blankDoc({ w: W, d: D });
    const top = d.walls[0];
    const next = Ops.addOpening(d, top.id, 'door.single', 2, { kind: 'door', width: 0.9, height: 2 }, { id: 'o' });
    const o = next.openings[0];
    // the plan draws swingLeft = true toward leftOf(u); for the top wall that is up, outside
    expect(o.swingLeft).toBe(false);
    const sym = openingSymbol(top, o, -1);
    expect(sym.leaf).toBeTruthy();
  });
  it('the door/window ghost target fits the opening on the wall', () => {
    const d = blankDoc({ w: W, d: D });
    const hit = G.openingTarget(d, { x: 0.3, y: 0.12 }, 0.9, { level: 0, maxDist: 0.3 })!;
    expect(hit.wall.id).toBe(d.walls[0].id);
    expect(hit.t).toBeGreaterThanOrEqual(0.45);
  });
});

describe('gap dimensions', () => {
  it('measures clear gaps to walls', () => {
    const d = doc2();
    const g = wallGaps({ x0: 1, y0: 2, x1: 2, y1: 3 }, d.walls);
    const lens = g.map((x) => Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y)).sort((a, b) => a - b);
    expect(lens.length).toBe(4);
    close(lens[0], 0.85); // left face at 0.15
    close(lens[1], 1.85); // up to the top face
  });
});

describe('dimension chains', () => {
  it('overall only on a plain box, chains where walls and openings break a side', () => {
    const d = doc2();
    const top = d.walls[0];
    const openings: Opening[] = [{ id: 'o', wallId: top.id, kind: 'window', type: 'w', t: 2 - H, width: 1, height: 1, sill: 1 }];
    const ch = exteriorDims(d.walls, openings, wallGeoms(d.walls, openings));
    const topOverall = ch.find((c) => c.side === 'top' && c.tier === 2)!;
    expect(topOverall.stops.map((x) => Math.round(x * 1000) / 1000)).toEqual([0, W]);
    const topChain = ch.find((c) => c.side === 'top' && c.tier === 1)!;
    expect(topChain.stops.map((x) => Math.round(x * 1000) / 1000)).toEqual([0, 1.5, 2.5, 4.2, W]);
    close(chainLengths(topChain).reduce((a, b) => a + b, 0), W);
    // the left side has no breaks: no tier 1
    expect(ch.some((c) => c.side === 'left' && c.tier === 1)).toBe(false);
    // bottom gets the interior wall junction only
    expect(ch.find((c) => c.side === 'bottom' && c.tier === 1)!.stops.length).toBe(3);
  });
});

describe('opening symbols', () => {
  const wall: Wall = { id: 'w', level: 0, a: { x: 0, y: 0 }, b: { x: 4, y: 0 }, thickness: 0.1, kind: 'interior' };
  const door = (extra: Partial<Opening>): Opening => ({ id: 'o', wallId: 'w', kind: 'door', type: 'door.single', t: 2, width: 0.9, height: 2, sill: 0, ...extra });
  it('opens the leaf to the chosen side', () => {
    const left = leftOf(wallFrame(wall).u); // (0, -1): up the screen
    const sL = openingSymbol(wall, door({ swingLeft: true }));
    const sR = openingSymbol(wall, door({ swingLeft: false }));
    const ys = (d: string) => [...d.matchAll(/-?\d+(\.\d+)?/g)].map((m) => Number(m[0])).filter((_, i) => i % 2 === 1);
    expect(Math.min(...ys(sL.leaf)) * left.y).toBeGreaterThan(0.5); // leaf reaches 0.9 m up
    expect(Math.max(...ys(sR.leaf))).toBeGreaterThan(0.5); // and 0.9 m down
    expect(sL.thin).toContain('A0.9 0.9');
  });
  it('names door styles from catalog ids', () => {
    expect(doorStyle({ kind: 'door', type: 'door.pocket' })).toBe('pocket');
    expect(doorStyle({ kind: 'door', type: 'door.barn' })).toBe('barn');
    expect(doorStyle({ kind: 'door', type: 'door.slider' })).toBe('slider');
    expect(doorStyle({ kind: 'door', type: 'door.french' })).toBe('double');
    expect(doorStyle({ kind: 'opening', type: 'opening.arch' })).toBe('open');
    expect(doorStyle({ kind: 'door', type: 'door.single' })).toBe('swing');
  });
  it('windows get a sill only on the outside of exterior walls', () => {
    const w: Opening = { id: 'o', wallId: 'w', kind: 'window', type: 'window.casement', t: 2, width: 1, height: 1, sill: 1 };
    const inside = openingSymbol(wall, w, 0);
    const outside = openingSymbol(wall, w, -1);
    expect(outside.thin.length).toBeGreaterThan(inside.thin.length);
    expect(inside.paper).not.toBe('');
  });
  it('fits fallback labels on one or two lines', () => {
    expect(fitLabel('SOFA', 2, 0.9).lines).toEqual(['SOFA']);
    const two = fitLabel('LAUNDRY WASHER', 0.69, 0.76);
    expect(two.lines).toEqual(['LAUNDRY', 'WASHER']);
    expect(two.fs * 0.7 * 7).toBeLessThanOrEqual(0.69 * 0.84 + 1e-9);
    expect(fitLabel('A VERY LONG NAME INDEED', 0.05, 0.05).lines).toEqual([]);
  });
});

describe('shared geometry link (core.ts)', () => {
  it('draws walls and rooms from design/geometry.ts', async () => {
    const { planWallData, planRooms, roomAtPoint } = await import('./core');
    const d = doc2();
    d.rooms = [
      { id: 'L', level: 0, name: 'Living', kind: 'living', seed: { x: 1, y: 1 } },
      { id: 'B', level: 0, name: 'Bed', kind: 'bedroom', seed: { x: 6, y: 1 } },
    ];
    const pw = planWallData(d, 0, d.walls, []);
    expect(pw.shared).toBe(true);
    expect(pw.geoms.size).toBe(5);
    expect(pw.edges).toBeTruthy();
    const rooms = planRooms(d, 0, d.rooms, d.walls);
    close(rooms[0].area!, (4.2 - 0.05 - 0.15) * (D - 0.3), 1e-6);
    close(rooms[1].area!, (W - 0.15 - 4.25) * (D - 0.3), 1e-6);
    expect(roomAtPoint(d, 0, d.walls, { x: 6.5, y: 5 })?.id).toBe('B');
    expect(roomAtPoint(d, 0, d.walls, { x: -1, y: 5 })).toBeNull();
  });
});
