import { beforeEach, describe, expect, it } from 'vitest';
import { blankDoc } from '../model';
import { asDoc, docFromHash, latestForLot, listSaved, loadSaved, packDoc, removeSaved, saveDoc, slug, unpackDoc } from './saved';

class Mem {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = new Mem();
});

describe('saved designs', () => {
  it('save, list, load, remove', () => {
    const a = blankDoc({ w: 6, d: 5 }, 'A');
    const b = { ...blankDoc({ w: 7, d: 5 }, 'B'), meta: { ...a.meta, source: 'lot' as const, lotId: 'L1', updatedAt: '2030-01-01T00:00:00Z' } };
    expect(saveDoc(a)).toBe(true);
    expect(saveDoc(b)).toBe(true);
    const list = listSaved();
    expect(list.map((x) => x.name)).toEqual(['B', 'A']);
    expect(loadSaved(a.id)?.name).toBe('A');
    expect(latestForLot('L1')?.name).toBe('B');
    expect(latestForLot('nope')).toBeNull();
    removeSaved(a.id);
    expect(listSaved()).toHaveLength(1);
  });

  it('goes through persist.ts slots: lot designs in lot:<id>, standalone ones each in their own slot', () => {
    const a = blankDoc({ w: 6, d: 5 }, 'A');
    const b = blankDoc({ w: 6, d: 5 }, 'B');
    const lot = { ...blankDoc({ w: 7, d: 5 }, 'L'), meta: { ...a.meta, source: 'lot' as const, lotId: 'L9' } };
    saveDoc(a), saveDoc(b), saveDoc(lot);
    const ls = (globalThis as unknown as { localStorage: Mem }).localStorage;
    expect(ls.getItem(`bh.design.v1:doc:${a.id}`)).not.toBeNull();
    expect(ls.getItem(`bh.design.v1:doc:${b.id}`)).not.toBeNull();
    expect(ls.getItem('bh.design.v1:lot:L9')).not.toBeNull();
    expect(listSaved()).toHaveLength(3);
  });

  it('never writes or opens a design whose footprint is not a number', () => {
    const bad = blankDoc({ w: 6, d: 5 }, 'Bad');
    bad.footprint = { ...bad.footprint, w: NaN, d: NaN };
    bad.walls = [];
    expect(saveDoc({ ...bad, meta: { ...bad.meta, lotId: 'L2' } })).toBe(false);
    // A NaN doc already sitting in the lot slot (saved by an older build) is dropped, not opened.
    const ls = (globalThis as unknown as { localStorage: Mem }).localStorage;
    ls.setItem('bh.design.v1:lot:L2', JSON.stringify({ ...bad, meta: { ...bad.meta, lotId: 'L2' } }));
    expect(latestForLot('L2')).toBeNull();
    expect(ls.getItem('bh.design.v1:lot:L2')).toBeNull();
  });

  it('moves the older bh-design: saves over once, dropping broken ones', () => {
    const ls = (globalThis as unknown as { localStorage: Mem }).localStorage;
    const good = { ...blankDoc({ w: 6, d: 5 }, 'Old'), meta: { ...blankDoc({ w: 1, d: 1 }).meta, lotId: 'L3' } };
    const bad = { ...blankDoc({ w: 6, d: 5 }, 'Broken'), walls: [] };
    bad.footprint = { ...bad.footprint, w: NaN };
    ls.setItem(`bh-design:${good.id}`, JSON.stringify(good));
    ls.setItem(`bh-design:${bad.id}`, JSON.stringify(bad));
    ls.setItem('bh-design:index', JSON.stringify([{ id: good.id }, { id: bad.id }]));
    expect(listSaved().map((x) => x.name)).toEqual(['Old']);
    expect(latestForLot('L3')?.name).toBe('Old');
    expect(ls.getItem('bh-design:index')).toBeNull();
    expect(ls.getItem(`bh-design:${bad.id}`)).toBeNull();
  });

  it('asDoc rejects things that are not designs', () => {
    expect(asDoc(null)).toBeNull();
    expect(asDoc({ version: 2 })).toBeNull();
    expect(asDoc({ version: 1, footprint: { w: 0, d: 3 }, walls: [], openings: [], items: [], rooms: [] })).toBeNull();
    expect(asDoc(blankDoc({ w: 5, d: 4 }))?.footprint.w).toBe(5);
  });

  it('share links round-trip', async () => {
    const d = blankDoc({ w: 6.5, d: 4.2 }, 'Shared');
    const s = await packDoc(d);
    expect(s.startsWith('z.') || s.startsWith('j.')).toBe(true);
    expect(s).not.toMatch(/[+/=]/);
    const back = await unpackDoc(s);
    expect(back?.name).toBe('Shared');
    expect(back?.walls).toEqual(d.walls);
    expect((await docFromHash(`#/design?doc=${s}`))?.footprint.w).toBe(6.5);
    expect(await unpackDoc('x.garbage')).toBeNull();
  });

  it('slug', () => expect(slug('5459 Beacon St — cottage!')).toBe('5459-beacon-st-cottage'));
});
