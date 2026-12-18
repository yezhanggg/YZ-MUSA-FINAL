import { describe, expect, it } from 'vitest';
import { blankDoc, EXT_WALL, INT_WALL, type DesignDoc, type Item, type Wall } from './model';
import {
  clearOfWalls, closestOnSeg, faceAt, fitOpening, itemBounds, levelFaces, openingSpan, vDist, wallJoins, wallLength, wallStems,
} from './geometry';
import {
  addItem, addOpening, addWall, addWallChain, align, clampFootprint, deleteIds, distribute, duplicate, moveItems, moveOpening,
  moveWall, moveWallEndpoint, patchItem, patchOpening, patchWall, resizeItem, rotateItems, setFootprint, setRoom, setRotation,
  setStories, splitWall, type CatalogDefaults,
} from './ops';

const W = 7.3, D = 6.1, T = EXT_WALL, H = T / 2;
const doc = (): DesignDoc => {
  const d = blankDoc({ w: W, d: D });
  return { ...d, walls: d.walls.map((w, i) => ({ ...w, id: `e${i}` })), rooms: d.rooms.map((r) => ({ ...r, id: 'r0' })) };
};
const box: CatalogDefaults = { size: { w: 1, d: 0.6, h: 0.8 }, mount: 'floor' };
const art: CatalogDefaults = { size: { w: 0.8, d: 0.05, h: 0.6 }, mount: 'wall' };
const pendant: CatalogDefaults = { size: { w: 0.5, d: 0.5, h: 0.4 }, mount: 'ceiling' };
const door: CatalogDefaults = { size: { w: 0.9, d: 0.1, h: 2.03 }, opening: { kind: 'door', defaultSill: 0, swing: true } };
const win: CatalogDefaults = { size: { w: 1.2, d: 0.1, h: 1.2 }, opening: { kind: 'window', defaultSill: 0.9 } };
const itm = (d: DesignDoc, id: string) => d.items.find((x) => x.id === id)!;
const wl = (d: DesignDoc, id: string) => d.walls.find((x) => x.id === id)!;
const op = (d: DesignDoc, id: string) => d.openings.find((x) => x.id === id)!;
/** Interior wall from the top wall to the bottom wall at x. */
const withPartition = (x = 3) => addWall(doc(), { x, y: H }, { x, y: D - H }, { id: 's' });

/** Every opening is on an existing wall, inside its free span, clear of the others. */
function openingsValid(d: DesignDoc) {
  for (const o of d.openings) {
    const w = d.walls.find((x) => x.id === o.wallId);
    expect(w, `opening ${o.id} wall`).toBeTruthy();
    const others = { walls: d.walls, openings: d.openings };
    const t = fitOpening(others, w!, o.t, o.width, { ignore: o.id });
    expect(t, `opening ${o.id} fits`).not.toBeNull();
    expect(Math.abs(t! - o.t), `opening ${o.id} placed where it fits`).toBeLessThan(1e-6);
  }
}

describe('addItem', () => {
  it('adds a floor item with the given id at the position', () => {
    const d0 = doc();
    const d = addItem(d0, 'box', { x: 2, y: 2 }, box, { id: 'b' });
    expect(itm(d, 'b')).toMatchObject({ type: 'box', pos: { x: 2, y: 2 }, rot: 0, elev: 0, level: 0, size: { w: 1, d: 0.6, h: 0.8 } });
    expect(d.walls).toBe(d0.walls);
    expect(d0.items).toHaveLength(0);
  });
  it('wall pieces back onto the nearest wall, ceiling pieces hang from the ceiling', () => {
    const d = addItem(doc(), 'art', { x: 3, y: 0.6 }, art, { id: 'a' });
    expect(itm(d, 'a').pos.y).toBeCloseTo(T + 0.025, 9);
    expect(itm(d, 'a').rot).toBe(0);
    expect(itm(d, 'a').elev).toBeCloseTo(1.2, 9);
    const p = addItem(doc(), 'pendant', { x: 3, y: 3 }, pendant, { id: 'p' });
    expect(itm(p, 'p').elev).toBeCloseTo(2.74 - 0.4, 9);
  });
  it('doors and windows go onto the nearest wall as openings; nowhere near a wall = no-op', () => {
    const d0 = doc();
    const d = addItem(d0, 'door.single', { x: 3, y: D - 0.3 }, door, { id: 'dr' });
    expect(d.items).toHaveLength(0);
    expect(op(d, 'dr')).toMatchObject({ wallId: 'e2', kind: 'door', sill: 0, width: 0.9 });
    expect(op(d, 'dr').swingLeft).toBe(false); // into the cottage (blankDoc walls have the outside on the left)
    expect(addItem(d0, 'window', { x: 3.6, y: 3 }, win)).toBe(d0);
  });
  it('rejects non-finite positions', () => {
    const d0 = doc();
    expect(addItem(d0, 'box', { x: Number.NaN, y: 1 }, box)).toBe(d0);
  });
});

describe('move / rotate / resize items', () => {
  const base = () => addItem(addItem(doc(), 'box', { x: 2, y: 2 }, box, { id: 'a' }), 'box', { x: 4, y: 2 }, box, { id: 'b' });
  it('moves items, skips locked ones, returns the same doc for zero moves', () => {
    const d0 = patchItem(base(), 'b', { locked: true });
    const d = moveItems(d0, ['a', 'b'], { x: 0.5, y: -0.25 });
    expect(itm(d, 'a').pos).toEqual({ x: 2.5, y: 1.75 });
    expect(itm(d, 'b').pos).toEqual({ x: 4, y: 2 });
    expect(moveItems(d0, ['a'], { x: 0, y: 0 })).toBe(d0);
    expect(moveItems(d0, ['b'], { x: 1, y: 0 })).toBe(d0);
    expect(moveItems(d0, ['missing'], { x: 1, y: 0 })).toBe(d0);
  });
  it('moving an opening slides it along its wall', () => {
    const d0 = addOpening(doc(), 'e0', 'window', 2, win, { id: 'w1' });
    const d = moveItems(d0, ['w1'], { x: 0.7, y: 3 });
    expect(op(d, 'w1').t).toBeCloseTo(2.7, 9);
    expect(op(d, 'w1').wallId).toBe('e0');
  });
  it('rotates one item about its centre, several about their common centre', () => {
    const d1 = rotateItems(base(), ['a'], Math.PI / 2);
    expect(itm(d1, 'a').pos).toEqual({ x: 2, y: 2 });
    expect(itm(d1, 'a').rot).toBeCloseTo(Math.PI / 2, 12);
    const d2 = rotateItems(base(), ['a', 'b'], Math.PI);
    expect(itm(d2, 'a').pos.x).toBeCloseTo(4, 9);
    expect(itm(d2, 'b').pos.x).toBeCloseTo(2, 9);
    expect(itm(d2, 'a').rot).toBeCloseTo(-Math.PI, 12); // normalised to [-π, π)
    const d3 = rotateItems(base(), ['a', 'b'], Math.PI, { each: true });
    expect(itm(d3, 'a').pos).toEqual({ x: 2, y: 2 });
    const b0 = base();
    expect(rotateItems(b0, ['a'], 2 * Math.PI)).toBe(b0);
    expect(setRotation(b0, 'a', Math.PI / 4).items[0].rot).toBeCloseTo(Math.PI / 4, 12);
  });
  it('resize from a handle keeps the opposite side in place; sizes clamp to limits', () => {
    const d0 = base();
    const before = itemBounds(itm(d0, 'a'));
    const d = resizeItem(d0, 'a', { w: 1.6 }, { handle: { x: 1, y: 0 } });
    const after = itemBounds(itm(d, 'a'));
    expect(after.minX).toBeCloseTo(before.minX, 9);
    expect(after.maxX).toBeCloseTo(before.maxX + 0.6, 9);
    // Rotated 90°: the item's local +x is plan +y.
    const r = rotateItems(d0, ['a'], Math.PI / 2);
    const rb = itemBounds(itm(r, 'a'));
    const r2 = resizeItem(r, 'a', { w: 2 }, { handle: { x: -1, y: 0 } });
    expect(itemBounds(itm(r2, 'a')).maxY).toBeCloseTo(rb.maxY, 9);
    expect(resizeItem(d0, 'a', { w: 5 }, { max: { w: 2 } }).items[0].size.w).toBe(2);
    expect(resizeItem(d0, 'a', { d: -1 }).items[0].size.d).toBe(0.02);
    expect(resizeItem(d0, 'a', { w: 1 })).toBe(d0);
  });
  it('patchItem merges, cleans and is a no-op for equal values', () => {
    const d0 = base();
    expect(patchItem(d0, 'a', { label: 'KEY VISUAL ARTWORK', lift: true }).items[0]).toMatchObject({ label: 'KEY VISUAL ARTWORK', lift: true });
    expect(patchItem(d0, 'a', { pos: { x: 2, y: 2 } })).toBe(d0);
    expect(patchItem(d0, 'a', { rot: 7 }).items[0].rot).toBeCloseTo(7 - 2 * Math.PI, 12);
    expect(patchItem(d0, 'a', { label: undefined })).toBe(d0);
  });
});

describe('duplicate / delete', () => {
  it('duplicates items with new ids and an offset; reports ids', () => {
    const d0 = addItem(doc(), 'box', { x: 2, y: 2 }, box, { id: 'a' });
    const out: string[] = [];
    const d = duplicate(patchItem(d0, 'a', { locked: true }), ['a'], { out });
    expect(out).toHaveLength(1);
    expect(itm(d, out[0]).pos).toEqual({ x: 2.3, y: 2.3 });
    expect(itm(d, out[0]).locked).toBeUndefined();
    expect(duplicate(d0, ['nope'])).toBe(d0);
  });
  it('duplicates walls with their openings; a lone opening lands next to itself', () => {
    let d = withPartition();
    d = addOpening(d, 's', 'door.single', 2, door, { id: 'dr' });
    const out: string[] = [];
    const d2 = duplicate(d, ['s'], { offset: { x: 1.5, y: 0 }, out });
    expect(d2.walls).toHaveLength(6);
    expect(d2.openings).toHaveLength(2);
    const copy = d2.openings.find((o) => o.id !== 'dr')!;
    expect(copy.wallId).toBe(out[0]);
    const out2: string[] = [];
    const d3 = duplicate(d, ['dr'], { out: out2 });
    expect(op(d3, out2[0]).wallId).toBe('s');
    openingsValid(d3);
  });
  it('deleting a wall takes its openings; locked items survive; nothing to delete = same doc', () => {
    let d = addOpening(doc(), 'e0', 'window', 2, win, { id: 'w1' });
    d = addItem(d, 'box', { x: 2, y: 2 }, box, { id: 'a' });
    d = patchItem(d, 'a', { locked: true });
    const d2 = deleteIds(d, ['e0', 'a']);
    expect(d2.walls).toHaveLength(3);
    expect(d2.openings).toHaveLength(0);
    expect(d2.items).toHaveLength(1);
    expect(deleteIds(d, ['zzz'])).toBe(d);
    expect(deleteIds(d, ['r0']).rooms).toHaveLength(0);
  });
});

describe('walls', () => {
  it('addWall snaps ends onto walls (T joins) and refuses tiny or duplicate walls', () => {
    const d0 = doc();
    const d = addWall(d0, { x: 3, y: 0.11 }, { x: 3.02, y: D - 0.1 }, { id: 's' });
    expect(wl(d, 's').a).toEqual({ x: 3, y: H });
    expect(wl(d, 's').b.y).toBeCloseTo(D - H, 9);
    expect(wl(d, 's')).toMatchObject({ kind: 'interior', thickness: INT_WALL });
    expect(wallStems(d.walls, 'e0')).toHaveLength(1);
    expect(levelFaces(d, 0)).toHaveLength(2);
    expect(addWall(d0, { x: 1, y: 1 }, { x: 1.05, y: 1 })).toBe(d0);
    expect(addWall(d, wl(d, 's').b, wl(d, 's').a)).toBe(d);
    expect(addWall(d0, { x: Number.NaN, y: 1 }, { x: 2, y: 2 })).toBe(d0);
  });
  it('addWallChain draws a closed loop that joins at the corners', () => {
    const out: string[] = [];
    const d = addWallChain(doc(), [{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 3 }, { x: 1, y: 3 }], { closed: true, out });
    expect(out).toHaveLength(4);
    const joins = wallJoins(d.walls).filter((j) => j.ends.some((e) => out.includes(e.wallId)));
    expect(joins.every((j) => j.ends.length === 2)).toBe(true);
    expect(levelFaces(d, 0)).toHaveLength(2);
  });
  it('splitWall keeps the first id and moves openings to the right piece', () => {
    let d = addOpening(doc(), 'e0', 'window', 1.5, win, { id: 'w1' });
    d = addOpening(d, 'e0', 'window', 5, win, { id: 'w2' });
    const s = splitWall(d, 'e0', 3, { id: 'e0b' });
    expect(wl(s, 'e0').b).toEqual({ x: 3 + H, y: H });
    expect(wl(s, 'e0b').a).toEqual({ x: 3 + H, y: H });
    expect(op(s, 'w1').wallId).toBe('e0');
    expect(op(s, 'w2')).toMatchObject({ wallId: 'e0b', t: 2 });
    // Split inside an opening moves out to its nearer edge.
    const s2 = splitWall(d, 'e0', 1.7, { id: 'x' });
    expect(wallLength(wl(s2, 'e0'))).toBeCloseTo(1.5 + 0.6 + 0.05, 9); // edge + the opening gap
    expect(splitWall(d, 'e0', 0.01)).toBe(d);
    // Splitting keeps the room closed.
    expect(levelFaces(s, 0)).toHaveLength(1);
  });
  it('moveWallEndpoint drags joined walls along (L stays closed)', () => {
    const d0 = doc();
    const d = moveWallEndpoint(d0, 'e0', 'b', { x: W - H + 1, y: H });
    expect(wl(d, 'e1').a).toEqual({ x: W - H + 1, y: H });
    expect(wallJoins(d.walls).filter((j) => j.ends.length === 2)).toHaveLength(4);
    const loose = moveWallEndpoint(d0, 'e0', 'b', { x: W - H + 1, y: H }, { keepJoins: false });
    expect(wl(loose, 'e1').a).toEqual(wl(d0, 'e1').a);
    expect(moveWallEndpoint(d0, 'e0', 'b', { x: H + 0.05, y: H })).toBe(d0); // too short
  });
  it('moveWallEndpoint keeps T stems on the wall and openings in place', () => {
    let d = withPartition(3);
    d = addOpening(d, 'e2', 'window', 1, win, { id: 'w' });
    const before = closestOnSeg({ x: 0, y: 0 }, wl(d, 'e2').a, wl(d, 'e2').b);
    void before;
    // Tilt the bottom wall by dragging its a end (bottom-right corner) down 0.5 m.
    const d2 = moveWallEndpoint(d, 'e2', 'a', { x: W - H, y: D - H + 0.5 });
    const s = wl(d2, 's');
    const bottom = wl(d2, 'e2');
    expect(closestOnSeg(s.b, bottom.a, bottom.b).dist).toBeLessThan(1e-9);
    expect(s.b.x).toBeCloseTo(3, 9); // stem kept its direction
    openingsValid(d2);
  });
  it('moveWall slides an interior wall; its ends stay on the walls they meet', () => {
    const d = moveWall(withPartition(3), 's', { x: 1, y: 0 });
    const s = wl(d, 's');
    expect(s.a.x).toBeCloseTo(4, 9);
    expect(s.a.y).toBeCloseTo(H, 9);
    expect(s.b.x).toBeCloseTo(4, 9);
    expect(s.b.y).toBeCloseTo(D - H, 9);
    expect(levelFaces(d, 0)).toHaveLength(2);
  });
  it('moveWall on an exterior wall stretches its neighbours and keeps stems and openings', () => {
    let d = withPartition(3);
    d = addOpening(d, 'e1', 'window', 2, win, { id: 'side' });
    d = addOpening(d, 'e0', 'window', 1.5, win, { id: 'top' });
    // Right wall's left normal points outside (+x): +1 m grows the cottage.
    const d2 = moveWall(d, 'e1', 1);
    expect(wl(d2, 'e1').a.x).toBeCloseTo(W - H + 1, 9);
    expect(wl(d2, 'e0').b.x).toBeCloseTo(W - H + 1, 9);
    expect(wl(d2, 'e2').a.x).toBeCloseTo(W - H + 1, 9);
    expect(op(d2, 'top').t).toBeCloseTo(1.5, 9); // still at the same plan spot
    expect(op(d2, 'side').t).toBeCloseTo(2, 9);
    expect(wallJoins(d2.walls).filter((j) => j.ends.length === 2)).toHaveLength(4);
    openingsValid(d2);
    expect(moveWall(d, 'e1', 0)).toBe(d);
  });
  it('patchWall clamps thickness and refits openings', () => {
    const d = addOpening(doc(), 'e0', 'window', 1.5, win, { id: 'w' });
    expect(patchWall(d, 'e0', { thickness: 5 }).walls[0].thickness).toBe(1);
    expect(patchWall(d, 'e0', { thickness: 0.15 })).toBe(d);
    openingsValid(patchWall(d, 'e1', { thickness: 0.4 }));
  });
});

describe('openings', () => {
  it('addOpening fits it on the wall and clamps the sill/height', () => {
    const d0 = doc();
    const d = addOpening(d0, 'e0', 'window', 0, { kind: 'window', width: 1, height: 3, sill: 0.9 }, { id: 'w' });
    expect(op(d, 'w').t).toBeCloseTo(H + 0.05 + 0.5, 9);
    expect(op(d, 'w').sill + op(d, 'w').height).toBeLessThanOrEqual(2.74 - 0.05 + 1e-9);
    expect(addOpening(d0, 'e0', 'window', 2, { kind: 'window', width: 50, height: 1 })).toBe(d0);
    expect(addOpening(d0, 'nope', 'window', 2, win)).toBe(d0);
  });
  it('never overlaps another opening on the same wall', () => {
    let d = doc();
    for (let i = 0; i < 12; i++) d = addOpening(d, 'e0', 'window', 3, win, { id: `w${i}` });
    const spans = d.openings.map(openingSpan).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBeGreaterThanOrEqual(spans[i - 1][1] + 0.05 - 1e-9);
    expect(d.openings.length).toBeLessThan(12); // the wall ran out of room
    openingsValid(d);
  });
  it('moveOpening slides along its wall and hops to a nearer wall', () => {
    const d = addOpening(doc(), 'e0', 'window', 2, win, { id: 'w' });
    const s = moveOpening(d, 'w', { x: 4, y: 1 });
    expect(op(s, 'w')).toMatchObject({ wallId: 'e0' });
    expect(op(s, 'w').t).toBeCloseTo(4 - H, 9);
    const h = moveOpening(d, 'w', { x: W - 0.1, y: 3 });
    expect(op(h, 'w').wallId).toBe('e1');
    const no = moveOpening(d, 'w', { x: W - 0.1, y: 3 }, { hop: false });
    expect(op(no, 'w').wallId).toBe('e0');
    openingsValid(h);
  });
  it('patchOpening re-fits width and keeps doors on the floor', () => {
    const d = addOpening(doc(), 'e0', 'door.single', 2, door, { id: 'd' });
    const p = patchOpening(d, 'd', { width: 1.2, sill: 0.5 });
    expect(op(p, 'd')).toMatchObject({ width: 1.2, sill: 0 });
    expect(patchOpening(d, 'd', { width: 0.9 })).toBe(d);
    expect(patchOpening(d, 'd', { wallId: 'missing' })).toBe(d);
  });
});

describe('setFootprint', () => {
  const furnished = () => {
    let d = withPartition(3);
    d = addOpening(d, 'e0', 'window', 2, win, { id: 'top' });
    d = addOpening(d, 'e1', 'window', 2, win, { id: 'side' });
    d = addItem(d, 'bed', { x: W - T - 0.8, y: 3 }, { size: { w: 2, d: 1.6, h: 0.6 } }, { id: 'bed', rot: Math.PI / 2 });
    d = addItem(d, 'chair', { x: 5, y: 3 }, box, { id: 'chair' });
    return d;
  };
  it('moves the exterior walls to the new size and keeps joins and stems', () => {
    const d = setFootprint(furnished(), { w: 9 });
    expect(d.footprint.w).toBe(9);
    expect(wl(d, 'e1').a.x).toBeCloseTo(9 - H, 9);
    expect(wl(d, 'e0').b.x).toBeCloseTo(9 - H, 9);
    expect(wallJoins(d.walls).filter((j) => j.ends.length === 2)).toHaveLength(4);
    expect(wallStems(d.walls, 'e0')).toHaveLength(1);
    expect(levelFaces(d, 0)).toHaveLength(2);
    openingsValid(d);
  });
  it('items against a wall stay against it; others keep their relative place', () => {
    const d0 = furnished();
    const d = setFootprint(d0, { w: 9 });
    const bed = itemBounds(itm(d, 'bed'));
    expect(bed.maxX).toBeCloseTo(9 - T, 9);
    const k = (9 - 2 * H) / (W - 2 * H);
    expect(itm(d, 'chair').pos.x).toBeCloseTo(H + (5 - H) * k, 9);
  });
  it('room seeds follow their rooms', () => {
    const d = setFootprint(furnished(), { w: 4, d: 4 });
    for (const r of d.rooms) expect(faceAt(d, r.seed, r.level)).not.toBeNull();
  });
  it('clamps to the lot limits and minimum size; no change = same doc', () => {
    const d0 = furnished();
    const lim = { ...d0, footprint: { ...d0.footprint, limits: { maxW: 8, maxAreaM2: 50 } } };
    const d = setFootprint(lim, { w: 12 });
    expect(d.footprint.w).toBe(8);
    expect(d.footprint.w * d.footprint.d).toBeLessThanOrEqual(50 + 1e-6);
    expect(setFootprint(d0, { w: 0.5 }).footprint.w).toBe(2.4);
    expect(setFootprint(d0, { w: W })).toBe(d0);
    const c = clampFootprint({ w: 6, d: 6, limits: { minAreaM2: 40 } }, 5, 6);
    expect(c.w).toBeCloseTo(40 / 6, 6);
    expect(c.d).toBe(6);
  });
});

describe('stories and rooms', () => {
  it('setStories adds level 1 walls + a room, and removes them going back', () => {
    const d2 = setStories(doc(), 2);
    expect(d2.walls.filter((w) => w.level === 1)).toHaveLength(4);
    expect(levelFaces(d2, 1)).toHaveLength(1);
    const d1 = setStories(d2, 1);
    expect(d1.walls.every((w) => w.level === 0)).toBe(true);
    expect(d1.rooms.every((r) => r.level === 0)).toBe(true);
  });
  it('setRoom creates rooms per loop and updates the owner of a loop instead of duplicating', () => {
    const d0 = withPartition(3);
    const out: string[] = [];
    const d = setRoom(d0, { seed: { x: 1.5, y: 3 }, kind: 'bedroom' }, { out });
    expect(d.rooms).toHaveLength(2);
    expect(d.rooms[1]).toMatchObject({ name: 'Bedroom', kind: 'bedroom' });
    const again = setRoom(d, { seed: { x: 2, y: 2 }, name: 'Main bedroom' });
    expect(again.rooms).toHaveLength(2);
    expect(again.rooms.find((r) => r.id === out[0])!.name).toBe('Main bedroom');
    const renamed = setRoom(d, { id: out[0], kind: 'office' });
    expect(renamed.rooms.find((r) => r.id === out[0])!.name).toBe('Office');
    expect(setRoom(d, { id: out[0], kind: 'bedroom' })).toBe(d);
    expect(setRoom(d0, { name: 'no seed' })).toBe(d0);
  });
});

describe('align / distribute', () => {
  const three = () => {
    let d = doc();
    d = addItem(d, 'box', { x: 1, y: 1 }, box, { id: 'a' });
    d = addItem(d, 'box', { x: 2.2, y: 2 }, box, { id: 'b' });
    d = addItem(d, 'box', { x: 5, y: 3 }, { size: { w: 2, d: 1, h: 1 } }, { id: 'c' });
    return d;
  };
  it('aligns left edges and vertical centres', () => {
    const d = align(three(), ['a', 'b', 'c'], 'left');
    for (const id of ['a', 'b', 'c']) expect(itemBounds(itm(d, id)).minX).toBeCloseTo(0.5, 9);
    const c = align(three(), ['a', 'b', 'c'], 'centerY');
    for (const id of ['a', 'b', 'c']) expect(itm(c, id).pos.y).toBeCloseTo((0.7 + 3.5) / 2, 9);
    const d0 = three();
    expect(align(d0, ['a'], 'left')).toBe(d0);
  });
  it('distributes equal gaps; ends stay', () => {
    const d = distribute(three(), ['a', 'b', 'c'], 'x');
    const bs = ['a', 'b', 'c'].map((id) => itemBounds(itm(d, id)));
    expect(bs[0].minX).toBeCloseTo(0.5, 9);
    expect(bs[2].maxX).toBeCloseTo(6, 9);
    expect(bs[1].minX - bs[0].maxX).toBeCloseTo(bs[2].minX - bs[1].maxX, 9);
  });
});

describe('invariants under random edits', () => {
  it('openings stay valid, ids stay unique, input docs are never mutated', () => {
    let seed = Number(process.env.OPS_SEED ?? 7);
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let d = withPartition(3);
    const frozen: string[] = [];
    for (let step = 0; step < 300; step++) {
      const snap = JSON.stringify(d);
      const walls = d.walls;
      const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
      const p = { x: rnd() * W, y: rnd() * D };
      const k = Math.floor(rnd() * 11);
      let next = d;
      if (k === 0) next = addOpening(d, pick(walls).id, rnd() < 0.5 ? 'window' : 'door.single', rnd() * 7, rnd() < 0.5 ? win : door);
      else if (k === 1 && d.openings.length) next = moveOpening(d, pick(d.openings).id, p);
      else if (k === 2) next = addItem(d, 'box', p, box);
      else if (k === 3 && d.items.length) next = moveItems(d, [pick(d.items).id], { x: rnd() - 0.5, y: rnd() - 0.5 });
      else if (k === 4) next = moveWall(d, pick(walls).id, (rnd() - 0.5) * 0.6);
      else if (k === 5) next = moveWallEndpoint(d, pick(walls).id, rnd() < 0.5 ? 'a' : 'b', p);
      else if (k === 6 && walls.length < 14) next = splitWall(d, pick(walls).id, rnd() * 4);
      else if (k === 7) next = setFootprint(d, { w: 5 + rnd() * 5, d: 5 + rnd() * 4 });
      else if (k === 8 && d.items.length) next = rotateItems(d, [pick(d.items).id], rnd() * 6);
      else if (k === 9 && d.openings.length) next = duplicate(d, [pick(d.openings).id]);
      else if (k === 10 && d.openings.length > 3) next = deleteIds(d, [pick(d.openings).id]);
      expect(JSON.stringify(d), `step ${step} mutated its input`).toBe(snap);
      d = next;
      const ids = [...d.walls, ...d.openings, ...d.items, ...d.rooms].map((x) => x.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const w of d.walls) expect(wallLength(w), `step ${step} op ${k}`).toBeGreaterThan(0.04);
      for (const o of d.openings) {
        const w = d.walls.find((x) => x.id === o.wallId)!;
        expect(w).toBeTruthy();
        const [t0, t1] = openingSpan(o);
        expect(t0).toBeGreaterThanOrEqual(-1e-6);
        expect(t1).toBeLessThanOrEqual(wallLength(w) + 1e-6);
      }
      openingsValid(d);
      if (levelFaces(d, 0).length) for (const r of d.rooms) expect(faceAt(d, r.seed, 0), `step ${step} op ${k} room seed`).not.toBeNull();
      frozen.push(String(k));
    }
    expect(frozen).toHaveLength(300);
    expect(vDist({ x: 0, y: 0 }, { x: 0, y: 0 })).toBe(0);
  });
});

describe('item type sanity', () => {
  it('keeps all Item fields JSON-plain', () => {
    const d = addItem(doc(), 'box', { x: 1, y: 1 }, box, { id: 'a', label: 'L', finish: 'wood.oak' });
    const x: Item = JSON.parse(JSON.stringify(itm(d, 'a')));
    expect(x).toEqual(itm(d, 'a'));
    const w: Wall = JSON.parse(JSON.stringify(wl(d, 'e0')));
    expect(w).toEqual(wl(d, 'e0'));
  });
});

describe('wall pieces always back onto a wall (QA #6)', () => {
  const last = (d: DesignDoc) => d.items[d.items.length - 1];
  it('art clicked in the middle of the room snaps to the nearest wall face, facing in, at its elevation', () => {
    const d = addItem(doc(), 'art', { x: 2, y: 2.6 }, { ...art, defaultElev: 1.2 });
    const it = last(d);
    // Nearest wall: the left exterior wall (x = H). Back on its inner face, front facing +x (into the room).
    expect(it.pos.x).toBeCloseTo(T + art.size.d / 2, 6);
    expect(it.pos.y).toBeCloseTo(2.6, 6);
    expect(Math.sin(it.rot)).toBeCloseTo(-1, 6); // rotFacing({x:1,y:0}) = atan2(-1, 0) = -pi/2
    expect(it.elev).toBe(1.2);
  });
  it('snaps even when the caller passes toWall: false (plan click with no ghost snap)', () => {
    const it = last(addItem(doc(), 'art', { x: 3.6, y: 4.5 }, art, { toWall: false }));
    expect(it.pos.y).toBeCloseTo(D - T - art.size.d / 2, 6); // bottom wall is nearest
    expect(Math.abs(it.rot)).toBeCloseTo(Math.PI, 6); // faces -y, into the room
  });
  it('keeps a piece the caller already backed onto a wall near a corner on that wall', () => {
    const pos = { x: T + art.size.d / 2, y: T + 0.5 };
    const rot = -Math.PI / 2;
    const it = last(addItem(doc(), 'art', pos, art, { rot, toWall: false }));
    expect(it.pos.x).toBeCloseTo(pos.x, 6);
    expect(it.rot).toBeCloseTo(rot, 6);
    // and its ends are clear of the top wall
    expect(itemBounds(it).minY).toBeGreaterThanOrEqual(T - 1e-6);
  });
  it('floor pieces in the open are left where they were put', () => {
    expect(last(addItem(doc(), 'box', { x: 3, y: 3 }, box)).pos).toEqual({ x: 3, y: 3 });
  });
});

describe('dropped pieces stay clear of wall bodies (QA #15)', () => {
  const last = (d: DesignDoc) => d.items[d.items.length - 1];
  it('a sofa dropped half into the top wall is pushed into the room', () => {
    const it = last(addItem(doc(), 'box', { x: 3, y: 0.1 }, box));
    expect(itemBounds(it).minY).toBeCloseTo(T, 3);
    expect(it.pos.x).toBe(3);
  });
  it('a bed dropped into a corner clears both walls', () => {
    const it = last(addItem(doc(), 'box', { x: W - 0.2, y: D - 0.1 }, box));
    const b = itemBounds(it);
    expect(b.maxX).toBeLessThanOrEqual(W - T + 1e-3);
    expect(b.maxY).toBeLessThanOrEqual(D - T + 1e-3);
  });
  it('a piece over a partition goes to the side its centre is on; near a free end it slides past the end', () => {
    const d = addWall(doc(), { x: 3, y: H }, { x: 3, y: 3 }, { id: 'p' });
    const a = last(addItem(d, 'box', { x: 3.2, y: 1.5 }, box));
    expect(itemBounds(a).minX).toBeGreaterThanOrEqual(3 + INT_WALL / 2 - 1e-6);
    const b = last(addItem(d, 'box', { x: 3, y: 3.33 }, box)); // just past the partition's end
    expect(itemBounds(b).minY).toBeGreaterThanOrEqual(3 + INT_WALL / 2 - 1e-6);
    expect(b.pos.x).toBe(3);
  });
  it('clearOfWalls returns the same position when nothing overlaps', () => {
    const it: Item = { id: 'x', type: 'box', level: 0, pos: { x: 3, y: 3 }, rot: 0, size: { w: 1, d: 0.6, h: 0.8 }, elev: 0 };
    const walls: Wall[] = doc().walls;
    expect(clearOfWalls(walls, it, 0)).toBe(it.pos);
  });
});

describe('wall pieces clicked outside the cottage hang inside', () => {
  it('a mini-split clicked above the top wall goes on its inner face, facing in', () => {
    const d = addItem(doc(), 'ac', { x: 3.6, y: -0.8 }, { size: { w: 0.84, d: 0.22, h: 0.3 }, mount: 'wall', defaultElev: 2.1 });
    const it = d.items[d.items.length - 1];
    expect(it.pos.y).toBeCloseTo(T + 0.11, 6);
    expect(it.pos.x).toBeCloseTo(3.6, 6);
    expect(Math.abs(it.rot)).toBeCloseTo(0, 6); // faces +y, into the room
    expect(it.elev).toBe(2.1);
  });
});

describe('drags stop at the inside of the outer walls (QA #19)', () => {
  const withBed = () => addItem(doc(), 'box', { x: 3, y: 3 }, box, { id: 'bed' });
  it('a piece dragged past the right wall stops at its inner face', () => {
    const d = moveItems(withBed(), ['bed'], { x: 10, y: 0.2 });
    const b = itemBounds(d.items[0]);
    expect(b.maxX).toBeCloseTo(W - T, 9);
    expect(d.items[0].pos.y).toBeCloseTo(3.2, 9);
  });
  it('a group keeps its shape: the whole move is shortened', () => {
    let d = withBed();
    d = addItem(d, 'box', { x: 5, y: 3 }, box, { id: 'b2' });
    const out = moveItems(d, ['bed', 'b2'], { x: 3, y: 0 });
    const [a, b] = out.items;
    expect(b.pos.x - a.pos.x).toBeCloseTo(2, 9);
    expect(itemBounds(b).maxX).toBeCloseTo(W - T, 9);
  });
  it('free moves (Alt) and pieces already outside are not held', () => {
    expect(moveItems(withBed(), ['bed'], { x: 10, y: 0 }, { free: true }).items[0].pos.x).toBe(13);
    const out = addItem(doc(), 'box', { x: 12, y: 3 }, box, { id: 'patio' });
    expect(moveItems(out, ['patio'], { x: 2, y: 0 }).items[0].pos.x).toBe(14);
  });
  it('a move pinned to the wall makes no change (same doc, no undo step)', () => {
    const d = moveItems(withBed(), ['bed'], { x: 10, y: 0 });
    expect(moveItems(d, ['bed'], { x: 1, y: 0 })).toBe(d);
  });
});
