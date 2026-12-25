import { describe, expect, it } from 'vitest';
import { FINISH_BY_ID, STANDARD } from '../finishes/finishes';
import { blankDoc } from '../model';
import { applyLook, lookOf, LOOK_KEYS, LOOKS } from './looks';

const KIND = { exterior: 'exterior', roof: 'roof', trim: 'trim', defaultFloor: 'floor', cabinets: 'cabinet', counters: 'counter' } as const;
const STD = { exterior: STANDARD.exterior, roof: STANDARD.roof, trim: STANDARD.trim, defaultFloor: STANDARD.floor, cabinets: STANDARD.cabinets, counters: STANDARD.counters };

describe('the looks', () => {
  it('use only finishes that exist, each of the right kind', () => {
    for (const l of LOOKS)
      for (const k of LOOK_KEYS) {
        const f = FINISH_BY_ID.get(l.finishes[k]);
        expect(f, `${l.id}.${k} = ${l.finishes[k]}`).toBeDefined();
        expect(f!.kind).toBe(KIND[k]);
      }
  });
  it('have their own ids, names and set of finishes', () => {
    expect(new Set(LOOKS.map((l) => l.id)).size).toBe(LOOKS.length);
    expect(new Set(LOOKS.map((l) => l.name)).size).toBe(LOOKS.length);
    expect(new Set(LOOKS.map((l) => LOOK_KEYS.map((k) => l.finishes[k]).join('|'))).size).toBe(LOOKS.length);
  });
  it('start with the standard spec the lot page prices', () => {
    for (const k of LOOK_KEYS) expect(LOOKS[0].finishes[k]).toBe(STD[k]);
  });
});

describe('applyLook and lookOf', () => {
  const doc = blankDoc({ w: 7.3, d: 6.1 });
  it('an untouched design wears the standard look', () => {
    expect(lookOf(doc)).toBeNull();
    expect(lookOf(doc, STD)?.id).toBe(LOOKS[0].id);
  });
  it('a look put on is the look read back', () => {
    for (const l of LOOKS) expect(lookOf(applyLook(doc, l), STD)?.id).toBe(l.id);
  });
  it('keeps the finishes a look does not set, and the rest of the design', () => {
    const d = { ...doc, finishes: { ...doc.finishes, bathTile: 'tile.subway.white', defaultWall: 'wall.paint.white' } };
    const out = applyLook(d, LOOKS[2]);
    expect(out.finishes.bathTile).toBe('tile.subway.white');
    expect(out.finishes.defaultWall).toBe('wall.paint.white');
    expect(out.walls).toBe(d.walls);
    expect(out.footprint).toBe(d.footprint);
  });
  it('a mix of finishes is no look', () => {
    const mixed = { ...applyLook(doc, LOOKS[1]), finishes: { ...applyLook(doc, LOOKS[1]).finishes, roof: LOOKS[3].finishes.roof } };
    expect(lookOf(mixed, STD)).toBeNull();
  });
});
