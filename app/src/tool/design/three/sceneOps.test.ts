import { describe, expect, it } from 'vitest';
import { blankDoc, type Item } from '../model';
import { belowCutFirst, boxOfIds, normRot, rotToward } from './sceneOps';

const doc = blankDoc({ w: 7.3, d: 6.1 });
const sofa: Item = { id: 'i1', type: 'sofa', level: 0, pos: { x: 3, y: 1 }, rot: 0, size: { w: 2, d: 0.9, h: 0.8 }, elev: 0 };

describe('rotation', () => {
  it('rotToward points the front at the pointer', () => {
    expect(rotToward({ x: 0, y: 0 }, { x: 0, y: 1 }, 0)).toBeCloseTo(0, 9); // front = +y
    expect(rotToward({ x: 0, y: 0 }, { x: -1, y: 0 }, 0)).toBeCloseTo(Math.PI / 2, 9); // clockwise on screen: left
    expect(rotToward({ x: 0, y: 0 }, { x: 1, y: 0.05 }, Math.PI / 12)).toBeCloseTo(-Math.PI / 2, 9);
  });
  it('normRot keeps (-pi, pi]', () => {
    expect(normRot(3 * Math.PI)).toBeCloseTo(Math.PI, 9);
    expect(normRot(-Math.PI)).toBeCloseTo(Math.PI, 9);
  });
});

describe('boxOfIds', () => {
  const wall = doc.walls[2];
  const d2 = { ...doc, items: [sofa], openings: [{ id: 'o1', wallId: wall.id, kind: 'door' as const, type: 'door.single', t: 3, width: 0.9, height: 2.03, sill: 0 }] };
  it('covers an item, a wall and an opening', () => {
    const b = boxOfIds(d2, ['i1'])!;
    expect(b.min[1]).toBe(0);
    expect(b.max[1]).toBeCloseTo(0.8, 9);
    expect(b.min[0]).toBeLessThan(2.1);
    const w = boxOfIds(d2, [wall.id])!;
    expect(w.max[1]).toBeCloseTo(2.74, 9);
    const o = boxOfIds(d2, ['o1'])!;
    expect(o.max[1]).toBeCloseTo(2.03, 9);
    expect(boxOfIds(d2, ['nope'])).toBeNull();
  });
});

describe('belowCutFirst (QA #20)', () => {
  const node = (tag?: { kind: string; id: string }, parent: unknown = null) => ({ userData: tag ? { tag } : {}, parent });
  it('puts hits on items above the cut after everything else', () => {
    const hoodRoot = node({ kind: 'item', id: 'hood' });
    const hood = { object: node(undefined, hoodRoot), name: 'hood' };
    const table = { object: node({ kind: 'item', id: 'table' }), name: 'table' };
    const floor = { object: node({ kind: 'floor', id: 'r' }), name: 'floor' };
    const out = belowCutFirst([hood, table, floor], (id) => id === 'hood');
    expect(out.map((h) => h.name)).toEqual(['table', 'floor', 'hood']);
  });
  it('keeps the hits as they are when only high items were hit', () => {
    const hits = [{ object: node({ kind: 'item', id: 'hood' }) }];
    expect(belowCutFirst(hits, () => true)).toBe(hits);
  });
});
