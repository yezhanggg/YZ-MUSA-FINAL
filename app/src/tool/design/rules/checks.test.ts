import { describe, expect, it } from 'vitest';
import { blankDoc, mOf, newId, type DesignDoc, type Footprint, type Item, type Opening, type RoomKind, type Size3, type Vec2, type Wall } from '../model';
import type { Check } from '../contracts';
import { LIMITS, checkCounts, ftInText, runChecks } from './checks';
import { buildTemplate } from './templates';

// ------------------------------------------------------------------ tiny doc builders (metres; plan y down)
const IN = 0.0254;
/** A one-room shell, w x d feet, no rooms or openings. Walls: [top, right, bottom, left] per level. */
function shell(wFt: number, dFt: number, fp: Partial<Footprint> = {}): DesignDoc {
  const d = blankDoc({ w: mOf(wFt), d: mOf(dFt), ...fp });
  return { ...d, rooms: [] };
}
const wallOf = (doc: DesignDoc, side: 'top' | 'right' | 'bottom' | 'left', level = 0) => doc.walls.filter((w) => w.level === level && w.kind === 'exterior')[['top', 'right', 'bottom', 'left'].indexOf(side)];
function addWall(doc: DesignDoc, a: Vec2, b: Vec2, level = 0, extra: Partial<Wall> = {}): [DesignDoc, Wall] {
  const w: Wall = { id: newId('w'), level, a, b, thickness: 0.1, kind: 'interior', ...extra };
  return [{ ...doc, walls: [...doc.walls, w] }, w];
}
/** A room in the top-left corner, cw x cd metres clear; returns its right and bottom walls. */
function corner(doc: DesignDoc, cw: number, cd: number, kind: RoomKind, level = 0): { doc: DesignDoc; right: Wall; bottom: Wall; seed: Vec2 } {
  const x = 0.15 + cw + 0.05, y = 0.15 + cd + 0.05;
  let right: Wall, bottom: Wall;
  [doc, right] = addWall(doc, { x, y: 0.075 }, { x, y: y + 0.05 }, level);
  [doc, bottom] = addWall(doc, { x: 0.075, y }, { x: x + 0.05, y }, level);
  const seed = { x: 0.15 + cw / 2, y: 0.15 + cd / 2 };
  doc = { ...doc, rooms: [...doc.rooms, { id: newId('r'), level, name: '', kind, seed }] };
  return { doc, right, bottom, seed };
}
function addOpening(doc: DesignDoc, wall: Wall, o: Partial<Opening> & Pick<Opening, 'kind' | 'type' | 't' | 'width'>): [DesignDoc, Opening] {
  const op: Opening = { id: newId('o'), wallId: wall.id, height: o.kind === 'window' ? 1.22 : 2.03, sill: o.kind === 'window' ? 0.61 : 0, ...o };
  return [{ ...doc, openings: [...doc.openings, op] }, op];
}
function addItem(doc: DesignDoc, type: string, pos: Vec2, size: Size3, rot = 0, elev = 0, level = 0): [DesignDoc, Item] {
  const it: Item = { id: newId('i'), type, level, pos, rot, size, elev };
  return [{ ...doc, items: [...doc.items, it] }, it];
}
const ids = (cs: Check[], code: string) => cs.filter((c) => c.id.startsWith(`${code}:`));
const has = (cs: Check[], code: string) => ids(cs, code).length > 0;
const errors = (cs: Check[]) => cs.filter((c) => c.severity === 'error');

/** A front door that satisfies R311.2 on the bottom wall. */
const withDoor = (doc: DesignDoc) => addOpening(doc, wallOf(doc, 'bottom'), { kind: 'door', type: 'door.entry', t: 1.2, width: 0.914, swingLeft: false })[0];

describe('basics on a blank shell', () => {
  it('a blank doc runs, notes missing fixtures, no door, and reminds about smoke alarms', () => {
    const cs = runChecks(blankDoc({ w: 7.3, d: 6.1 }));
    expect(has(cs, 'R311.2.none')).toBe(true);
    for (const code of ['R306.toilet', 'R306.lav', 'R306.bathe', 'R306.sink']) expect(ids(cs, code)[0]?.severity).toBe('warn');
    expect(ids(cs, 'R314')[0]?.severity).toBe('info');
    // Errors sort first.
    const order = cs.map((c) => ['error', 'warn', 'info'].indexOf(c.severity));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(checkCounts(cs).error).toBe(errors(cs).length);
  });
  it('every check carries text, a ref where the code has one, and ids', () => {
    const cs = runChecks(blankDoc({ w: 7.3, d: 6.1 }));
    for (const c of cs) {
      expect(c.text.length).toBeGreaterThan(8);
      expect(Array.isArray(c.ids)).toBe(true);
    }
    expect(ids(cs, 'R311.2.none')[0].ref).toBe('IRC R311.2');
  });
  it('formats feet and inches', () => {
    expect(ftInText(mOf(7))).toBe('7 ft');
    expect(ftInText(mOf(6.5))).toBe('6 ft 6 in');
  });
});

describe('R304 room size', () => {
  it('a 64 sq ft bedroom fails R304.1, an 81 sq ft one passes', () => {
    const small = corner(shell(30, 20), mOf(8), mOf(8), 'bedroom');
    const cs = runChecks(small.doc);
    expect(ids(cs, 'R304.1')[0]?.text).toMatch(/64 sq ft/);
    const ok = corner(shell(30, 20), mOf(9), mOf(9), 'bedroom');
    expect(has(runChecks(ok.doc), 'R304.1')).toBe(false);
  });
  it('a room 6 ft 6 in across fails R304.2; exactly 7 ft passes (walls snapped exactly)', () => {
    const narrow = corner(shell(30, 20), mOf(6.5), mOf(12), 'office');
    expect(ids(runChecks(narrow.doc), 'R304.2')[0]?.text).toMatch(/6 ft 6 in/);
    const seven = corner(shell(30, 20), mOf(7), mOf(10.5), 'bedroom');
    const cs = runChecks(seven.doc);
    expect(has(cs, 'R304.2')).toBe(false);
    expect(has(cs, 'R304.1')).toBe(false);
  });
  it('kitchens are exempt', () => {
    const k = corner(shell(30, 20), mOf(6), mOf(8), 'kitchen');
    const cs = runChecks(k.doc);
    expect(has(cs, 'R304.1') || has(cs, 'R304.2')).toBe(false);
  });
  it('an L-shaped room passes when 70 sq ft of it is 7 ft across both ways', () => {
    // A 10 x 10 ft room with a 4 ft deep, 6 ft wide alcove: the alcove is narrow but the room is fine.
    let doc = shell(30, 20);
    const x = 0.15 + mOf(10) + 0.05;
    [doc] = addWall(doc, { x, y: 0.075 }, { x, y: 0.15 + mOf(14) + 0.05 });
    [doc] = addWall(doc, { x: 0.075 + mOf(6) + 0.15, y: 0.15 + mOf(10) + 0.05 }, { x: x + 0.05, y: 0.15 + mOf(10) + 0.05 });
    [doc] = addWall(doc, { x: 0.15 + mOf(6) + 0.05, y: 0.15 + mOf(10) }, { x: 0.15 + mOf(6) + 0.05, y: 0.15 + mOf(14) + 0.1 });
    [doc] = addWall(doc, { x: 0.075, y: 0.15 + mOf(14) + 0.05 }, { x: 0.15 + mOf(6) + 0.1, y: 0.15 + mOf(14) + 0.05 });
    doc = { ...doc, rooms: [{ id: newId('r'), level: 0, name: 'Den', kind: 'office', seed: { x: 1.5, y: 1.5 } }] };
    expect(has(runChecks(doc), 'R304.2')).toBe(false);
  });
});

describe('R305 ceiling', () => {
  it('a 6 ft 8 in ceiling is an error', () => {
    expect(has(runChecks(shell(30, 20, { ceiling: mOf(6 + 8 / 12) })), 'R305.ceiling')).toBe(true);
    expect(has(runChecks(shell(30, 20)), 'R305.ceiling')).toBe(false);
  });
  it('a loft room needs half its counted floor at 7 ft: a flat pitch fails, a steep one passes', () => {
    const loft = (pitchDeg: number) => {
      let doc = shell(30, 20, { stories: 1.5, ceiling: 2.44, roof: { form: 'gable', pitchDeg, ridgeAxis: 'x', overhang: 0.3 } });
      // Outside walls on both levels (blankDoc only draws the second level for two stories).
      doc = { ...doc, walls: blankDoc({ w: doc.footprint.w, d: doc.footprint.d, stories: 2 }).walls };
      return { ...doc, rooms: [{ id: newId('r'), level: 1, name: 'Loft', kind: 'office' as RoomKind, seed: { x: doc.footprint.w / 2, y: doc.footprint.d / 2 } }] };
    };
    expect(has(runChecks(loft(20)), 'R305.loft')).toBe(true);
    expect(has(runChecks(loft(45)), 'R305.loft')).toBe(false);
  });
});

describe('R310 escape openings', () => {
  const bedroom = () => corner(shell(30, 20), mOf(11), mOf(12), 'bedroom');
  it('a bedroom without an outside window fails', () => {
    expect(has(runChecks(bedroom().doc), 'R310.none')).toBe(true);
  });
  it('a 36 x 48 in casement at a 24 in sill passes; a picture window, a high sill and a narrow hung window fail', () => {
    const b = bedroom();
    const top = wallOf(b.doc, 'top');
    const at = (o: Partial<Opening>) => runChecks(addOpening(b.doc, top, { kind: 'window', type: 'window.casement', t: 1.5, width: 0.914, ...o })[0]);
    expect(has(at({}), 'R310.size') || has(at({}), 'R310.none')).toBe(false);
    expect(ids(at({ type: 'window.picture' }), 'R310.size')[0]?.text).toMatch(/fixed glass/);
    expect(ids(at({ sill: 1.2 }), 'R310.size')[0]?.text).toMatch(/sill 47 in/);
    expect(ids(at({ type: 'window.doublehung', width: 0.76 }), 'R310.size')[0]?.text).toMatch(/high \(needs 24 in\)/);
  });
  it('the opening needs 5.0 sq ft on the ground floor and 5.7 above', () => {
    // Net clear 0.55 x 0.88 m = 5.2 sq ft.
    const o = { kind: 'window' as const, type: 'window.casement', t: 1.5, width: 0.64, height: 1.0 };
    const ground = bedroom();
    expect(has(runChecks(addOpening(ground.doc, wallOf(ground.doc, 'top'), o)[0]), 'R310.size')).toBe(false);
    let up = shell(30, 20, { stories: 2 });
    up = corner(up, mOf(11), mOf(12), 'bedroom', 1).doc;
    expect(ids(runChecks(addOpening(up, wallOf(up, 'top', 1), o)[0]), 'R310.size')[0]?.text).toMatch(/needs 5\.7/);
  });
  it('an outside door counts as the escape opening', () => {
    const b = bedroom();
    // The left wall runs up from the bottom corner: t = d - 2 m puts the door 2 m below the top, in the bedroom.
    const t = b.doc.footprint.d - 0.075 - 2;
    expect(has(runChecks(addOpening(b.doc, wallOf(b.doc, 'left'), { kind: 'door', type: 'door.single', t, width: 0.914 })[0]), 'R310.none')).toBe(false);
  });
});

describe('R311 doors, halls and stairs', () => {
  it('needs a door to the outside, 32 in clear and 78 in tall', () => {
    const doc = shell(30, 20);
    const bottom = wallOf(doc, 'bottom');
    expect(has(runChecks(doc), 'R311.2.none')).toBe(true);
    expect(ids(runChecks(addOpening(doc, bottom, { kind: 'door', type: 'door.single', t: 2, width: 0.762 })[0]), 'R311.2.width')[0]?.text).toMatch(/28 in clear/);
    expect(has(runChecks(addOpening(doc, bottom, { kind: 'door', type: 'door.single', t: 2, width: 0.914, height: 1.9 })[0]), 'R311.2.height')).toBe(true);
    const ok = runChecks(addOpening(doc, bottom, { kind: 'door', type: 'door.entry', t: 2, width: 0.914 })[0]);
    expect(ids(ok, 'R311.2').length + ids(ok, 'R311.2.none').length + ids(ok, 'R311.2.width').length).toBe(0);
  });
  it('a hall narrower than 36 in fails', () => {
    const narrow = corner(shell(30, 20), mOf(10), 0.8, 'hall');
    expect(ids(runChecks(narrow.doc), 'R311.6')[0]?.text).toMatch(/31 in wide/);
    expect(has(runChecks(corner(shell(30, 20), mOf(10), 1.0, 'hall').doc), 'R311.6')).toBe(false);
  });
  it('two levels need a stair at least 36 in wide', () => {
    const two = shell(24, 20, { stories: 2 });
    expect(has(runChecks(two), 'R311.7.none')).toBe(true);
    expect(has(runChecks(addItem(two, 'stair.straight', { x: 2, y: 0.6 }, { w: 0.8, d: 3.5, h: 3 }, Math.PI / 2)[0]), 'R311.7.1')).toBe(true);
    const ok = runChecks(addItem(two, 'stair.straight', { x: 2, y: 0.6 }, { w: 0.914, d: 3.5, h: 3 }, Math.PI / 2)[0]);
    expect(has(ok, 'R311.7.1') || has(ok, 'R311.7.none')).toBe(false);
  });
  it('a ship ladder only serves a loft of 200 sq ft or less, with no bath up there', () => {
    let doc = shell(30, 24, { stories: 1.5, ceiling: 2.44, roof: { form: 'gable', pitchDeg: 45, ridgeAxis: 'x', overhang: 0.3 } });
    doc = { ...doc, walls: blankDoc({ w: doc.footprint.w, d: doc.footprint.d, stories: 2 }).walls };
    doc = { ...doc, rooms: [{ id: newId('r'), level: 1, name: 'Loft', kind: 'bedroom', seed: { x: 4, y: 3 } }] };
    [doc] = addItem(doc, 'stair.ship', { x: 2, y: 3 }, { w: 0.61, d: 1.6, h: 2.74 }, Math.PI / 2);
    expect(ids(runChecks(doc), 'R311.7.12.loft')[0]?.text).toMatch(/200 sq ft or less/);
  });
});

describe('R307 bathroom clearances', () => {
  const bath = () => corner(shell(30, 20), 1.6, 2.4, 'bath');
  const toilet = { w: 19 * IN, d: 28 * IN, h: 0.79 };
  it('a toilet 12 in from the side wall fails; 16 in passes', () => {
    const b = bath();
    const at = (x: number) => runChecks(addItem(b.doc, 'bath.toilet', { x, y: 0.15 + toilet.d / 2 }, toilet)[0]);
    expect(ids(at(0.15 + 12 * IN), 'R307.toilet.right').length + ids(at(0.15 + 12 * IN), 'R307.toilet.left').length).toBe(1);
    const ok = at(0.15 + 16 * IN);
    expect(has(ok, 'R307.toilet.left') || has(ok, 'R307.toilet.right') || has(ok, 'R307.toilet.front')).toBe(false);
  });
  it('a toilet needs 21 in clear in front', () => {
    let doc = bath().doc;
    [doc] = addItem(doc, 'bath.toilet', { x: 0.8, y: 0.15 + toilet.d / 2 }, toilet);
    [doc] = addItem(doc, 'bath.vanity', { x: 0.8, y: 0.15 + toilet.d + 0.4 + 0.25 }, { w: 0.6, d: 0.5, h: 0.86 }, Math.PI);
    expect(ids(runChecks(doc), 'R307.toilet.front')[0]?.text).toMatch(/16 in clear/);
  });
  it('a shower needs 30 x 30 in and 24 in in front of its way in', () => {
    let doc = bath().doc;
    [doc] = addItem(doc, 'bath.shower', { x: 0.15 + 0.35, y: 0.15 + 0.35 }, { w: 0.7, d: 0.7, h: 2 });
    expect(has(runChecks(doc), 'P2708.1')).toBe(true);
    let blocked = bath().doc;
    [blocked] = addItem(blocked, 'bath.shower', { x: 0.15 + 0.46, y: 0.15 + 0.46 }, { w: 0.914, d: 0.914, h: 2 });
    [blocked] = addItem(blocked, 'bath.vanity', { x: 0.15 + 0.46, y: 0.15 + 0.914 + 0.4 + 0.25 }, { w: 0.914, d: 0.5, h: 0.86 }, Math.PI);
    expect(has(runChecks(blocked), 'R307.shower.front')).toBe(true);
  });
  it('a tub needs 21 in along some 30 in of its side', () => {
    let doc = bath().doc;
    [doc] = addItem(doc, 'bath.tub', { x: 0.15 + 0.381, y: 0.15 + 0.762 }, { w: 1.524, d: 0.762, h: 0.5 }, -Math.PI / 2);
    expect(has(runChecks(doc), 'R307.tub.front')).toBe(false);
    [doc] = addItem(doc, 'storage.chest', { x: 0.15 + 0.762 + 0.25, y: 0.15 + 0.762 }, { w: 1.5, d: 0.5, h: 0.9 }, Math.PI / 2);
    expect(has(runChecks(doc), 'R307.tub.front')).toBe(true);
  });
});

describe('kitchen aisle', () => {
  const kitchen = (gap: number) => {
    let doc = withDoor(shell(30, 20));
    [doc] = addItem(doc, 'kitchen.base', { x: 3, y: 0.15 + 0.32 }, { w: 2.4, d: 0.64, h: 0.91 });
    [doc] = addItem(doc, 'kitchen.island', { x: 3, y: 0.15 + 0.64 + gap + 0.45 }, { w: 1.8, d: 0.9, h: 0.91 });
    return runChecks(doc);
  };
  it('under 36 in warns, 36 to 42 in notes, 42 in is quiet', () => {
    expect(ids(kitchen(0.8), 'kitchen.aisle')[0]?.severity).toBe('warn');
    expect(ids(kitchen(1.0), 'kitchen.aisle')[0]?.severity).toBe('info');
    expect(has(kitchen(1.12), 'kitchen.aisle')).toBe(false);
  });
});

describe('geometry checks', () => {
  const sofa = { w: 2.1, d: 0.9, h: 0.85 };
  it('pieces over each other warn; a chair under a table and a rug under a sofa do not', () => {
    let doc = withDoor(shell(30, 20));
    [doc] = addItem(doc, 'sofa.3', { x: 3, y: 3 }, sofa);
    [doc] = addItem(doc, 'sofa.loveseat', { x: 3.5, y: 3.2 }, { w: 1.6, d: 0.9, h: 0.85 });
    expect(has(runChecks(doc), 'item.overlap')).toBe(true);
    let ok = withDoor(shell(30, 20));
    [ok] = addItem(ok, 'table.dining', { x: 3, y: 3 }, { w: 1.2, d: 0.8, h: 0.76 });
    [ok] = addItem(ok, 'chair.dining', { x: 3, y: 3.45 }, { w: 0.46, d: 0.5, h: 0.85 }, Math.PI);
    [ok] = addItem(ok, 'rug.rect', { x: 6, y: 3 }, { w: 2.4, d: 1.8, h: 0.01 });
    [ok] = addItem(ok, 'sofa.3', { x: 6, y: 3 }, sofa);
    expect(has(runChecks(ok), 'item.overlap')).toBe(false);
  });
  it('a piece through a wall or outside the walls warns', () => {
    let doc = withDoor(shell(30, 20));
    [doc] = addItem(doc, 'sofa.3', { x: 3, y: 0.2 }, sofa);
    expect(has(runChecks(doc), 'item.wall')).toBe(true);
    let out = withDoor(shell(30, 20));
    [out] = addItem(out, 'sofa.3', { x: -2, y: 3 }, sofa);
    expect(has(runChecks(out), 'item.outside')).toBe(true);
    let flush = withDoor(shell(30, 20));
    [flush] = addItem(flush, 'sofa.3', { x: 3, y: 0.15 + sofa.d / 2 }, sofa);
    expect(has(runChecks(flush), 'item.wall')).toBe(false);
  });
  it('a bed in a door swing warns; behind a pocket door it does not', () => {
    const room = corner(shell(30, 20), mOf(11), mOf(12), 'bedroom');
    const door = (type: string) => {
      let doc = addOpening(room.doc, room.right, { kind: 'door', type, t: 1.0, width: 0.813, swingLeft: false, hinge: 'a' })[0];
      // The right wall runs down (a→b is +y), so its right side faces -x: into the room.
      [doc] = addItem(doc, 'bed.queen', { x: room.right.a.x - 0.05 - 0.5, y: 1.0 }, { w: 1.6, d: 0.9, h: 0.6 });
      return runChecks(doc);
    };
    expect(has(door('door.single'), 'door.swing')).toBe(true);
    expect(has(door('door.pocket'), 'door.swing')).toBe(false);
  });
  it('a wardrobe in front of a window warns (about escape in a bedroom)', () => {
    const room = corner(shell(30, 20), mOf(11), mOf(12), 'bedroom');
    let doc = addOpening(room.doc, wallOf(room.doc, 'top'), { kind: 'window', type: 'window.casement', t: 1.5, width: 0.914 })[0];
    [doc] = addItem(doc, 'wardrobe', { x: 1.5, y: 0.15 + 0.3 }, { w: 1.2, d: 0.6, h: 2.1 });
    expect(ids(runChecks(doc), 'window.blocked')[0]?.text).toMatch(/escape/);
  });
  it('openings past a wall end or over each other are errors; pieces on a level that is not there too', () => {
    let doc = shell(30, 20);
    const top = wallOf(doc, 'top');
    [doc] = addOpening(doc, top, { kind: 'window', type: 'window.casement', t: 0.2, width: 0.914 });
    expect(has(runChecks(doc), 'opening.end')).toBe(true);
    let two = shell(30, 20);
    const top2 = wallOf(two, 'top');
    [two] = addOpening(two, top2, { kind: 'window', type: 'window.casement', t: 2, width: 1 });
    [two] = addOpening(two, top2, { kind: 'window', type: 'window.casement', t: 2.5, width: 1 });
    expect(has(runChecks(two), 'opening.overlap')).toBe(true);
    expect(has(runChecks(addItem(shell(30, 20), 'sofa.3', { x: 3, y: 3 }, sofa, 0, 0, 1)[0]), 'item.level')).toBe(true);
  });
  it('a room label in a wall warns', () => {
    const doc = { ...shell(30, 20), rooms: [{ id: newId('r'), level: 0, name: 'Den', kind: 'office' as RoomKind, seed: { x: -1, y: -1 } }] };
    expect(has(runChecks(doc), 'room.seed')).toBe(true);
  });
});

describe('lot limits', () => {
  it('floor area, footprint and height over the lot limits are errors; width over the yard warns', () => {
    const doc = shell(30, 20);
    const fp = doc.footprint;
    const cs = runChecks({ ...doc, footprint: { ...fp, limits: { maxAreaM2: 50, maxFootprintM2: 40, maxHeightM: 3, maxW: 8, minAreaM2: 60 } } });
    for (const code of ['lot.area', 'lot.footprint', 'lot.height', 'lot.minArea']) expect(ids(cs, code)[0]?.severity).toBe('error');
    expect(ids(cs, 'lot.width')[0]?.severity).toBe('warn');
    const ok = runChecks({ ...doc, footprint: { ...fp, limits: { maxAreaM2: 80, maxHeightM: 6 } } });
    expect(ids(ok, 'lot.area').length + ids(ok, 'lot.height').length).toBe(0);
  });
});

describe('accessible option', () => {
  it('asks 32 in clear at every door and a 60 in turning circle in the bath', () => {
    const b = corner(shell(30, 20), 1.5, 2.0, 'bath');
    let doc = addOpening(b.doc, b.bottom, { kind: 'door', type: 'door.single', t: 0.6, width: 0.813, swingLeft: true })[0];
    [doc] = addItem(doc, 'bath.toilet', { x: 0.15 + 0.45, y: 0.15 + 0.36 }, { w: 0.48, d: 0.71, h: 0.79 });
    const cs = runChecks(doc, null, { accessible: true });
    expect(ids(cs, 'A117.door')[0]?.text).toMatch(/30 in clear/);
    expect(has(cs, 'A117.turn')).toBe(true);
    expect(has(runChecks(doc), 'A117.turn')).toBe(false);
  });
});

describe('speed', () => {
  it('a furnished cottage checks in under 5 ms once its walls are drawn (moving furniture)', () => {
    const doc = buildTemplate('two-bed', { w: mOf(28), d: mOf(24) })!;
    runChecks(doc);
    const times: number[] = [];
    for (let i = 0; i < 9; i++) {
      const moved = { ...doc, items: doc.items.map((it, k) => (k === i ? { ...it, pos: { x: it.pos.x + 0.01, y: it.pos.y } } : it)) };
      const t0 = performance.now();
      runChecks(moved);
      times.push(performance.now() - t0);
    }
    // The fastest run: the machine may be busy (other test files run alongside), the code should not be slow.
    times.sort((a, b) => a - b);
    expect(times[0]).toBeLessThan(5);
  });
  it('limits are the IRC numbers', () => {
    expect(LIMITS.egressSill / IN).toBeCloseTo(44);
    expect(LIMITS.roomArea / 0.09290304).toBeCloseTo(70);
  });
});
