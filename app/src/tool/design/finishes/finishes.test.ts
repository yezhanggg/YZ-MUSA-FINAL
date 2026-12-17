import { describe, expect, test } from 'vitest';
import { blankDoc } from '../model';
import {
  FINISH_KINDS, FINISHES, FLOOR_BY_ROOM, STANDARD, finishById, finishesOfKind, floorOf, priceText, resolveFinish, roofOf, wallFinishOf,
} from './finishes';

describe('finish list', () => {
  test('60+ finishes, unique ids, every kind stocked', () => {
    expect(FINISHES.length).toBeGreaterThanOrEqual(60);
    expect(new Set(FINISHES.map((f) => f.id)).size).toBe(FINISHES.length);
    for (const k of FINISH_KINDS) expect(finishesOfKind(k).length, k).toBeGreaterThanOrEqual(4);
    expect(finishesOfKind('wall').filter((f) => f.id !== 'wall.paint.ceiling')).toHaveLength(12);
  });

  test('colours, PBR and prices are sane', () => {
    for (const f of FINISHES) {
      expect(f.color, f.id).toMatch(/^#[0-9a-f]{6}$/);
      expect(f.roughness, f.id).toBeGreaterThanOrEqual(0);
      expect(f.roughness, f.id).toBeLessThanOrEqual(1);
      if (['fabric', 'wood', 'metal'].includes(f.kind)) {
        expect(f.factor, f.id).toBeGreaterThan(0);
        continue;
      }
      const c = f.cost!;
      expect(c, f.id).toBeDefined();
      expect(c.low!, f.id).toBeLessThanOrEqual(c.usd);
      expect(c.high!, f.id).toBeGreaterThanOrEqual(c.usd);
      expect(c.unit).toBe(f.kind === 'cabinet' || f.kind === 'trim' ? 'lf' : 'sqft');
    }
  });

  test('the brief list is all there', () => {
    const names = FINISHES.map((f) => f.name.toLowerCase());
    const has = (s: string) => expect(names.some((n) => n.includes(s)), s).toBe(true);
    for (const s of ['white oak', 'walnut', 'maple', 'vinyl plank, light', 'vinyl plank, dark', 'porcelain 12×24, light', 'porcelain 12×24, dark', 'hex', 'terrazzo', 'polished concrete', 'cork', 'carpet']) has(s);
    for (const s of ['warm white', 'greige', 'sage', 'navy', 'terracotta']) has(s);
    for (const s of ['subway, white', 'zellige, green', 'large-format stone']) has(s);
    for (const s of ['shaker, white', 'oak slab', 'shaker, navy', 'slab, black']) has(s);
    for (const s of ['quartz, white', 'butcher block', 'soapstone', 'concrete']) has(s);
    for (const s of ['linen', 'bouclé', 'leather, cognac', 'wool, grey', 'black steel', 'brass', 'chrome']) has(s);
    for (const s of ['board & batten, white', 'board & batten, charcoal', 'lap siding', 'cedar shingles', 'brick, red', 'stucco']) has(s);
    for (const s of ['standing seam, charcoal', 'standing seam, galvalume', 'asphalt shingle', 'slate']) has(s);
  });

  test('standard spec and fallbacks resolve', () => {
    for (const id of Object.values(STANDARD)) expect(finishById(id), id).toBeDefined();
    for (const id of Object.values(FLOOR_BY_ROOM)) expect(finishById(id), id).toBeDefined();
    expect(resolveFinish('floor.nope').id).toBe('floor.oak');
    expect(resolveFinish('ext.unknown').id).toBe('ext.bnb.white');
    expect(resolveFinish('floor.lvp').id).toBe('floor.lvp.light');
    expect(resolveFinish(undefined, 'roof.slate').id).toBe('roof.slate');
    expect(priceText(finishById('floor.oak')!)).toBe('$12.50/sq ft');
    expect(priceText(finishById('cabinet.shaker.white')!)).toBe('$375/lf');
    expect(priceText(finishById('fabric.leather')!)).toBe('+60% on the piece');
  });

  test('what a doc wears', () => {
    const doc = blankDoc({ w: 7, d: 6 });
    const bath = { kind: 'bath' as const, floor: undefined };
    const bed = { kind: 'bedroom' as const, floor: undefined };
    expect(floorOf(doc, bed).id).toBe('floor.oak');
    expect(floorOf(doc, bath).id).toBe('floor.hex');
    const d2 = { ...doc, finishes: { defaultFloor: 'floor.walnut', defaultWall: 'wall.paint.sage' } };
    expect(floorOf(d2, bed).id).toBe('floor.walnut');
    expect(floorOf(d2, bath).id).toBe('floor.hex');
    expect(floorOf(d2, { kind: 'bath', floor: 'floor.terrazzo' }).id).toBe('floor.terrazzo');
    expect(wallFinishOf(d2, {}, 'left').id).toBe('wall.paint.sage');
    expect(wallFinishOf(d2, { finish: { right: 'wall.paint.navy' } }, 'right').id).toBe('wall.paint.navy');
    expect(roofOf(doc).id).toBe('roof.seam.charcoal');
    expect(roofOf({ ...doc, footprint: { ...doc.footprint, roof: { ...doc.footprint.roof, form: 'flat' } } }).id).toBe('roof.membrane');
  });
});
