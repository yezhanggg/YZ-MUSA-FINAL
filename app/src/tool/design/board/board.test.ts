import { describe, expect, it } from 'vitest';
import { boardFrame, defaultCallouts, fileBase, ftIn, hexRgb, inkMatrix, isIdentityInk, LAYOUTS, mapInk, moneyShort, roomCounts, SHEET, wrapText } from './data';

describe('board data', () => {
  it('every layout keeps its pictures on the sheet', () => {
    for (const { id } of LAYOUTS) {
      const f = boardFrame(id);
      expect(f.w).toBe(SHEET[id].w);
      for (const r of [...f.shots.map((s) => s.rect), ...(f.plan ? [f.plan] : [])]) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(f.w);
        expect(r.y + r.h).toBeLessThanOrEqual(f.h);
      }
    }
    expect(SHEET.square).toEqual({ w: 1080, h: 1080 });
    expect(SHEET.story).toEqual({ w: 1080, h: 1920 });
  });

  it('feet and inches, money', () => {
    expect(ftIn(7.3152)).toBe(`24'-0"`);
    expect(ftIn(0.9144)).toBe(`3'-0"`);
    expect(moneyShort(186400)).toBe('$186k');
    expect(moneyShort(1_240_000)).toBe('$1.2M');
    expect(moneyShort(0)).toBe('—');
  });

  it('ink map: blue blueprint to any ink on any paper', () => {
    const m = inkMatrix('#b0502c', '#f6f0e4');
    expect(mapInk(hexRgb('#ffffff'), m)).toEqual(hexRgb('#f6f0e4'));
    const ink = mapInk(hexRgb('#2b3a9e'), m);
    hexRgb('#b0502c').forEach((v, i) => expect(Math.abs(ink[i] - v)).toBeLessThanOrEqual(1));
    expect(isIdentityInk('#2b3a9e', '#ffffff')).toBe(true);
    expect(isIdentityInk('#2b3a9e', '#f6f0e4')).toBe(false);
  });

  it('wraps text and ellipsises the last line', () => {
    const w = (s: string) => s.length;
    expect(wrapText('one two three four', 9, w)).toEqual(['one two', 'three', 'four']);
    const cut = wrapText('one two three four five', 9, w, 2);
    expect(cut).toHaveLength(2);
    expect(cut[1].endsWith('…')).toBe(true);
  });

  it('counts rooms and names files', () => {
    const rooms = [{ kind: 'bedroom' }, { kind: 'bedroom' }, { kind: 'bath' }] as never;
    expect(roomCounts({ rooms, items: [] })).toEqual({ beds: 2, baths: 1 });
    expect(roomCounts({ rooms: [] as never, items: [{ type: 'bath.toilet' }] as never })).toEqual({ beds: 0, baths: 1 });
    expect(fileBase('Garden Studio!', 'hero')).toBe('garden-studio-board-hero');
  });

  it('default callouts: lifted items first, topped up with key pieces', () => {
    const items = [
      { id: 'a', type: 'art.frame', level: 0, lift: true },
      { id: 'b', type: 'plant.tree', level: 0 },
      { id: 'c', type: 'lighting.lantern', level: 0 },
    ] as never[];
    const picks = (its: { id: string }[]) => its as never[];
    expect(defaultCallouts(items, picks)).toEqual(['a', 'b', 'c']);
  });
});
