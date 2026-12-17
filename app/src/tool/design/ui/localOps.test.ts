import { describe, expect, it } from 'vitest';
import { blankDoc } from '../model';
import { addItemAt, addOpeningAt, duplicateIds, grossArea, kindOf, leftNormal, nearestWall, nudgeIds, removeIds, resizeFootprint, rotateIds, rotFacing, setStories } from './localOps';

const doc = () => blankDoc({ w: 7.3, d: 6.1 });
const bed = { id: 'bed.queen', size: { w: 1.6, d: 2.1, h: 0.6 }, mount: 'floor' as const };
const art = { id: 'art.frame', size: { w: 0.9, d: 0.04, h: 0.6 }, mount: 'wall' as const, defaultElev: 1.3 };
const door = { id: 'door.single', size: { w: 0.9, d: 0.1, h: 2.03 }, category: 'door' as const, opening: { kind: 'door' as const, defaultSill: 0, swing: true } };
const win = { id: 'window.casement', size: { w: 0.9, d: 0.1, h: 1.2 }, category: 'window' as const };

describe('placing', () => {
  it('adds a floor item where asked, clamped into the footprint', () => {
    const { doc: d, id } = addItemAt(doc(), bed, { x: 3, y: 2 }, 0);
    const it = d.items.find((i) => i.id === id)!;
    expect(it).toMatchObject({ type: 'bed.queen', level: 0, pos: { x: 3, y: 2 }, rot: 0, elev: 0 });
    const far = addItemAt(doc(), bed, { x: 99, y: -5 }, 0).doc.items[0];
    expect(far.pos).toEqual({ x: 7.3, y: 0 });
  });

  it('a wall piece near a wall faces the room and sits on the wall', () => {
    // Near the top wall (centre line y = 0.075): front should face +y (rot 0), sitting just below the wall.
    const { doc: d } = addItemAt(doc(), art, { x: 3, y: 0.4 }, 0);
    const a = d.items[0];
    expect(Math.abs(a.rot)).toBeLessThan(1e-9);
    expect(a.pos.y).toBeCloseTo(0.075 + 0.075 + 0.02 + 0.005, 6);
    expect(a.elev).toBe(1.3);
    // Near the right wall: front faces -x.
    const r = addItemAt(doc(), art, { x: 7.0, y: 3 }, 0).doc.items[0];
    expect(Math.sin(r.rot)).toBeCloseTo(1, 6); // front = (-sin, cos) = (-1, 0)
  });

  it('rotFacing matches the model convention (front = +y at 0, clockwise)', () => {
    expect(rotFacing({ x: 0, y: 1 })).toBeCloseTo(0);
    const r = rotFacing({ x: -1, y: 0 });
    expect(-Math.sin(r)).toBeCloseTo(-1);
    expect(Math.cos(r)).toBeCloseTo(0);
  });

  it('a door goes into the nearest wall and swings inside', () => {
    const d0 = doc();
    const res = addOpeningAt(d0, door, { x: 3.6, y: 5.8 }, 0)!;
    const o = res.doc.openings[0];
    const wall = d0.walls.find((w) => w.id === o.wallId)!;
    expect(Math.abs(wall.a.y - (6.1 - 0.075))).toBeLessThan(1e-9); // bottom (front) wall
    expect(o.kind).toBe('door');
    expect(o.sill).toBe(0);
    // The bottom wall runs right to left; its left normal points down (outside), so inside is right.
    const n = leftNormal(wall);
    expect(n.y).toBeGreaterThan(0);
    expect(o.swingLeft).toBe(false);
  });

  it('a window gets a sill and stays inside its wall near a corner', () => {
    const res = addOpeningAt(doc(), win, { x: 0.1, y: 0.2 }, 0)!;
    const o = res.doc.openings[0];
    expect(o.kind).toBe('window');
    expect(o.sill).toBe(0.9);
    expect(o.t).toBeGreaterThanOrEqual(o.width / 2);
  });

  it('nearestWall ignores other levels', () => {
    expect(nearestWall(doc(), { x: 1, y: 1 }, 1)).toBeNull();
  });
});

describe('edits', () => {
  it('kinds, remove, duplicate, nudge, rotate', () => {
    let d = addItemAt(doc(), bed, { x: 3, y: 3 }, 0).doc;
    const id = d.items[0].id;
    d = addOpeningAt(d, win, { x: 3, y: 0 }, 0)!.doc;
    const oid = d.openings[0].id;
    expect(kindOf(d, id)).toBe('item');
    expect(kindOf(d, oid)).toBe('opening');
    expect(kindOf(d, d.walls[0].id)).toBe('wall');
    expect(kindOf(d, d.rooms[0].id)).toBe('room');
    expect(kindOf(d, 'nope')).toBeNull();

    const dup = duplicateIds(d, [id, oid]);
    expect(dup.ids).toHaveLength(2);
    expect(dup.doc.items[1].pos).toEqual({ x: 3.3, y: 3.3 });
    expect(dup.doc.openings).toHaveLength(2);

    const moved = nudgeIds(d, [id, oid], 0.1, 0);
    expect(moved.items[0].pos.x).toBeCloseTo(3.1);
    expect(moved.openings[0].t).toBeCloseTo(d.openings[0].t + 0.1);

    const turned = rotateIds(d, [id], -Math.PI / 2);
    expect(turned.items[0].rot).toBeCloseTo((3 * Math.PI) / 2);

    // Removing a wall takes its openings with it.
    const noWall = removeIds(d, [d.openings[0].wallId]);
    expect(noWall.openings).toHaveLength(0);
    expect(noWall.walls).toHaveLength(3);
    // Locked items stay.
    const locked = { ...d, items: d.items.map((i) => ({ ...i, locked: true })) };
    expect(removeIds(locked, [id]).items).toHaveLength(1);
  });

  it('resizing keeps the outside walls a closed box', () => {
    const d = resizeFootprint(doc(), 9, 5);
    const ext = d.walls.filter((w) => w.kind === 'exterior');
    const xs = ext.flatMap((w) => [w.a.x, w.b.x]);
    const ys = ext.flatMap((w) => [w.a.y, w.b.y]);
    expect(Math.max(...xs)).toBeCloseTo(9 - 0.075);
    expect(Math.max(...ys)).toBeCloseTo(5 - 0.075);
    expect(Math.min(...xs)).toBeCloseTo(0.075);
    for (let i = 0; i < 4; i++) expect(ext[i].b).toEqual(ext[(i + 1) % 4].a);
    expect(d.footprint).toMatchObject({ w: 9, d: 5 });
  });

  it('stories up and down', () => {
    const two = setStories(doc(), 2);
    expect(two.walls.filter((w) => w.level === 1)).toHaveLength(4);
    expect(two.rooms.some((r) => r.level === 1)).toBe(true);
    expect(grossArea(two)).toBeCloseTo(7.3 * 6.1 * 2);
    const one = setStories(two, 1);
    expect(one.walls.every((w) => w.level === 0)).toBe(true);
    expect(one.rooms.every((r) => r.level === 0)).toBe(true);
  });
});
