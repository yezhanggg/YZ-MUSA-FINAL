// Hand-checked numbers. The blank 7.3 x 6.1 m (24 x 20 ft) cottage, 0.15 m exterior walls, 2.74 m ceilings,
// 0.3 m floor depth, 30° gable along x with 0.3 m overhang:
//   clear floor 7.0 x 5.8 = 40.6 m2 = 437.01 sq ft
//   wall faces 2 x (7.0 + 5.8) x 2.74 = 70.144 m2 = 755.03 sq ft
//   siding 2 x (7.3 + 6.1) x (2.74 + 0.3) + gables 2 x 1/2 x 6.1 x 3.05 tan30 = 81.472 + 10.7416 = 92.2136 m2 = 992.58 sq ft
//   roof (7.9 x 6.7) / cos30 = 61.118 m2 = 657.86 sq ft
//   trim 4 x 3.04 + 2 x 7.9 + 4 x 3.35 / cos30 = 12.16 + 15.8 + 15.473 = 43.433 m = 142.50 lf
import { describe, expect, test } from 'vitest';
import { aduCost } from '../../../lib/money';
import { blankDoc, type DesignDoc, type Item, type Opening } from '../model';
import { estimate, finishShare, referenceCottage, softCosts, SQFT_PER_M2 } from './cost';
import { furniturePrice, itemRole, levelAreas, openingPrice, takeoff } from './takeoff';

const blank = () => blankDoc({ w: 7.3, d: 6.1 });
const line = (e: ReturnType<typeof estimate>, label: string) => e.lines.find((l) => l.label === label || l.label.endsWith(label))!;
const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(tol);

describe('takeoff', () => {
  test('blank cottage quantities', () => {
    const t = takeoff(blank());
    const q = (what: string) => t.qtys.filter((x) => x.what.startsWith(what)).reduce((s, x) => s + x.amount, 0);
    near(q('Studio'), 40.6, 0.4);
    near(q('Walls'), 70.144, 0.01);
    near(q('Siding'), 92.2136, 0.001);
    near(q('Roofing'), 61.118, 0.001);
    near(q('Trim'), 43.433, 0.001);
    near(t.grossM2 * SQFT_PER_M2, 479.3, 0.1);
  });

  test('room areas from seeds (reference cottage)', () => {
    const ref = referenceCottage();
    const la = levelAreas(ref, 0);
    // bedroom: from the 4.4 m wall face (4.45) to the right wall face (7.47), from the top face (0.15) to 3.85
    near(la.rooms.get('ref-r2')!, 3.02 * 3.7, 0.12);
    // bath: 4.45..7.47 x 3.95..5.55
    near(la.rooms.get('ref-r3')!, 3.02 * 1.6, 0.1);
    expect(la.unassigned).toBeLessThan(0.05);
    expect(la.open).toEqual([]);
  });

  test('open walls share the open floor', () => {
    const doc = blank();
    const walls = doc.walls.slice(0, 3); // one exterior wall missing
    const rooms = [...doc.rooms, { id: 'r2', level: 0, name: 'Nook', kind: 'other' as const, seed: { x: 1, y: 1 } }];
    const la = levelAreas({ ...doc, walls, rooms }, 0);
    expect(la.open.length).toBe(2);
    near([...la.rooms.values()].reduce((s, a) => s + a, 0), la.interior, 1e-6);
  });

  test('item roles from catalog ids', () => {
    const it = (type: string, h = 0.9) => ({ type, size: { w: 1, d: 0.6, h } });
    expect(itemRole(it('kitchen.base'))).toBe('base');
    expect(itemRole(it('kitchen.wall_cabinet'))).toBe('upper');
    expect(itemRole(it('kitchen.upper'))).toBe('upper');
    expect(itemRole(it('kitchen.island'))).toBe('island');
    expect(itemRole(it('kitchen.pantry'))).toBe('tall');
    expect(itemRole(it('kitchen.sink'))).toBe('sinkbase');
    expect(itemRole(it('kitchen.sink', 0.2))).toBe('system');
    expect(itemRole(it('kitchen.fridge'))).toBe('system');
    expect(itemRole(it('kitchen.range'))).toBe('system');
    expect(itemRole(it('kitchen.dishwasher'))).toBe('dishwasher');
    expect(itemRole(it('bath.vanity'))).toBe('vanity');
    expect(itemRole(it('bath.tub'))).toBe('tub');
    expect(itemRole(it('bath.shower'))).toBe('shower');
    expect(itemRole(it('bath.toilet'))).toBe('system');
    expect(itemRole(it('living.sofa'))).toBe('furniture');
    expect(itemRole(it('decor.minisplit'))).toBe('system');
    expect(itemRole(it('door.single'))).toBe('skip');
    // the D5 catalog's own ids
    expect(itemRole(it('kitchen.wall'))).toBe('upper');
    expect(itemRole(it('kitchen.tall'))).toBe('tall');
    expect(itemRole(it('kitchen.drawers'))).toBe('base');
    expect(itemRole(it('kitchen.counter'))).toBe('base');
    expect(itemRole(it('kitchen.sink', 1.27))).toBe('sinkbase');
    expect(itemRole(it('stool.counter'), { id: 'stool.counter', name: 'Counter stool', category: 'kitchen', tags: ['stool', 'island'] } as never)).toBe('furniture');
    expect(itemRole(it('bath.tub.free'))).toBe('system');
    expect(itemRole(it('bath.vanity.double'))).toBe('vanity');
    expect(itemRole(it('laundry.stack'))).toBe('system');
    expect(itemRole(it('laundry.heater'))).toBe('system');
    expect(itemRole(it('ac.minisplit'))).toBe('system');
    expect(itemRole(it('sofa.sectional'))).toBe('furniture');
    expect(itemRole(it('table.dining'))).toBe('furniture');
  });

  test('opening and furniture prices', () => {
    const win = (type: string, width: number, height: number): Opening => ({ id: 'o', wallId: 'w', kind: 'window', type, t: 1, width, height, sill: 0.9 });
    expect(openingPrice(win('window.casement', 0.9, 1.2), true).tier.mid).toBeCloseTo(950, 6);
    // 1.8 x 1.5 picture: 700 x (0.55 + 0.45 x 2.7 / 1.08) = 700 x 1.675
    expect(openingPrice(win('window.picture', 1.8, 1.5), true).tier.mid).toBeCloseTo(1172.5, 6);
    const door = (type: string): Opening => ({ id: 'o', wallId: 'w', kind: 'door', type, t: 1, width: 0.9, height: 2.03, sill: 0 });
    expect(openingPrice(door('door.single'), true).tier.mid).toBe(2400);
    expect(openingPrice(door('door.single'), false).tier.mid).toBe(475);
    expect(openingPrice(door('door.slider'), true).name).toBe('Patio slider');
    expect(openingPrice(door('door.slider'), false).name).toBe('Barn slider');
    const sofa = { type: 'living.sofa', size: { w: 2.1, d: 0.9, h: 0.8 }, finish: 'fabric.leather' };
    expect(furniturePrice(sofa)).toMatchObject({ name: 'Sofa', factor: 1.6 });
    expect(furniturePrice({ ...sofa, type: 'dining.table' }).factor).toBe(1); // a fabric does not reprice a table
    const rug = furniturePrice({ type: 'decor.rug', size: { w: 2.4, d: 1.5, h: 0.01 } });
    expect(rug.tier.mid).toBeCloseTo(40 * 3.6, 6);
  });
});

describe('estimate', () => {
  test('site, fees and contingency match the lot page to the cent', () => {
    for (const [size, place, type] of [[600, 'rest_of_pa', 'detached_new'], [450, 'philadelphia', 'detached_new'], [800, 'pittsburgh', 'over_garage']] as const) {
      const lot = aduCost(size, type, place, 'standard');
      const soft = softCosts(lot.build_cost, place, type, false);
      for (const s of soft) for (const c of ['low', 'mid', 'high'] as const) near(s.r[c], lot.items[s.key as keyof typeof lot.items][c], 0.01);
    }
  });

  test('the reference cottage in the standard spec costs what the lot page says', () => {
    const e = estimate(referenceCottage());
    const lot = aduCost(600, 'detached_new', 'rest_of_pa', 'standard');
    expect(e.sqft).toBe(600);
    near(e.total, lot.total.mid, 1);
    expect(e.standard).toBe(e.total);
    expect(e.lotPage.mid).toBe(lot.total.mid);
    // the band is the lot page's, a little wider (finish prices spread more than one build rate)
    expect(e.low).toBeLessThan(lot.total.low * 1.0);
    expect(e.low).toBeGreaterThan(lot.total.low * 0.9);
    expect(e.high).toBeGreaterThan(lot.total.high);
    expect(e.high).toBeLessThan(lot.total.high * 1.1);
    const share = finishShare().mid;
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeLessThan(0.5);
  });

  test('hand-checked finish lines on the blank cottage', () => {
    const e = estimate(blank());
    expect(line(e, 'White oak').usd).toBe(Math.round(40.6 * SQFT_PER_M2 * 1.07 * 12.5)); // 5845
    near(line(e, 'Walls · Warm white').usd, 755.03 * 2.4, 1); // 1812
    near(line(e, 'Ceilings · Ceiling white').usd, 437.01 * 2.0, 1); // 874
    near(line(e, 'Siding · Board & batten, white').usd, 992.58 * 1.08 * 11, 1); // 11792
    near(line(e, 'Standing seam, charcoal').usd, 657.86 * 1.05 * 12.5, 1); // 8634
    near(line(e, 'Trim, white').usd, 142.5 * 9, 1); // 1282
    expect(e.notes.join(' ')).toMatch(/Not drawn yet/);
  });

  test('a finish swap moves the total by its line plus fees and contingency', () => {
    const base = blank();
    const walnut: DesignDoc = { ...base, rooms: base.rooms.map((r) => ({ ...r, floor: 'floor.walnut' })) };
    const a = estimate(base), b = estimate(walnut);
    const dLine = line(b, 'Walnut').usd - line(a, 'White oak').usd;
    near(dLine, 437.01 * 1.07 * 2.5, 2); // 1169
    near(b.total - a.total, dLine * (1 + 0.1 + 0.1 + 0.006), 3); // contingency 10%, design 10%, permits 0.6%
    expect(b.standard).toBe(a.total);
    expect(line(b, 'Walnut').std).toBe(line(a, 'White oak').usd);
  });

  test('levels, place and options', () => {
    const doc = referenceCottage();
    const mid = estimate(doc), low = estimate(doc, null, 'low'), high = estimate(doc, null, 'high');
    expect(low.total).toBe(mid.low);
    expect(high.total).toBe(mid.high);
    expect(low.total).toBeLessThan(mid.total);
    expect(mid.total).toBeLessThan(high.total);
    expect(mid.perSqft).toBe(Math.round(mid.total / 600));
    // Philadelphia: finishes scale by its area factor 1.17 / 1.09
    const phl = estimate(doc, null, 'mid', { place: 'philadelphia' });
    near(line(phl, 'Siding · Board & batten, white').usd, line(mid, 'Siding · Board & batten, white').usd * (1.17 / 1.09), 1);
    // building only drops site, fees and contingency
    const bare = estimate(doc, null, 'mid', { allIn: false });
    expect(bare.groups.find((g) => g.group === 'Site, fees & contingency')).toBeUndefined();
    expect(bare.total).toBeLessThan(mid.total);
    // furniture: a leather sofa at the mid tier
    const sofa: Item = { id: 's', type: 'living.sofa', level: 0, pos: { x: 2, y: 4 }, rot: 0, size: { w: 2.1, d: 0.9, h: 0.8 }, elev: 0, finish: 'fabric.leather' };
    const withSofa = { ...doc, items: [...doc.items, sofa] };
    expect(estimate(withSofa).total).toBe(mid.total); // off by default
    const f = estimate(withSofa, null, 'mid', { furniture: true });
    expect(line(f, 'Sofa').usd).toBe(2240);
    expect(f.total - mid.total).toBe(2240);
  });

  test('the shell can call estimate(doc, { place })', () => {
    const doc = referenceCottage();
    const a = estimate(doc, { place: 'philadelphia', county: '42101' } as never);
    const b = estimate(doc, null, 'mid', { place: 'philadelphia' });
    expect(a.total).toBe(b.total);
    expect(a.place).toBe('philadelphia');
    expect(estimate(doc, { level: 'high' }).total).toBe(estimate(doc).high);
  });

  test('roof form and pitch move the roof framing', () => {
    const doc = blank();
    const flat = { ...doc, footprint: { ...doc.footprint, roof: { ...doc.footprint.roof, form: 'flat' as const } } };
    const plan = 7.9 * 6.7 * SQFT_PER_M2;
    near(line(estimate(flat), 'Roof framing, flat').usd, plan * 8.5, 1);
    near(line(estimate(doc), 'Roof framing, gable 30°').usd, (plan / Math.cos(Math.PI / 6)) * 8.5, 1);
    expect(estimate(flat).total).toBeLessThan(estimate(doc).total);
    const steep = { ...doc, footprint: { ...doc.footprint, roof: { ...doc.footprint.roof, pitchDeg: 45 } } };
    expect(estimate(steep).total).toBeGreaterThan(estimate(doc).total);
    const shingles = { ...doc, finishes: { roof: 'roof.asphalt.charcoal' }, footprint: { ...doc.footprint, roof: { ...doc.footprint.roof, pitchDeg: 5 } } };
    expect(estimate(shingles).notes.join(' ')).toMatch(/2:12/);
  });

  test('never throws on an empty or odd doc', () => {
    const empty = blankDoc({ w: 0, d: 0 });
    expect(estimate(empty).total).toBe(0);
    const two = blankDoc({ w: 6, d: 8, stories: 2 });
    const e = estimate(two);
    near(e.sqft, 6 * 8 * 2 * SQFT_PER_M2, 1);
    expect(e.total).toBeGreaterThan(0);
    const odd = { ...blank(), rooms: [{ id: 'r', level: 0, name: 'X', kind: 'bath' as const, seed: { x: 99, y: 99 }, floor: 'floor.nope' }] };
    expect(estimate(odd).total).toBeGreaterThan(0);
  });
});
