import { describe, expect, it } from 'vitest';
import { fixture } from '../../../lib/lot/__fixtures__';
import { unitVerdict } from '../../../lib/lot/verdict';
import { eaveFt } from '../../cottage';
import type { UnitDraft } from '../../testState';
import { ftOf, mOf, type Footprint } from '../model';
import { runChecks } from './checks';
import { checkFootprint, docFromLot, footprintFromLot, lotFit, unitFor, withDefaultOpenings } from './lotLink';
import { floorAreaM2, ridgeM, wallTopM } from './shell';

const cottage = { type: 'detached_new' as const, width_ft: 20, depth_ft: 30, position: 'best' as const };
const draft: UnitDraft = { type: 'detached_new', width: 20, depth: 30, stories: 1, height: null, angle: null, at: null, units: 1 };

describe('unitFor', () => {
  it('takes the tool draft or the engine input', () => {
    expect(unitFor(draft, 'local_reform')).toMatchObject({ width_ft: 20, depth_ft: 30, stories: 1, position: 'best', scenario: 'local_reform' });
    expect(unitFor({ ...cottage, scenario: 'today' }, 'state_reform').scenario).toBe('state_reform');
  });
});

describe('docFromLot', () => {
  it('easy fit: the placed 20 x 30 box, the 3D cottage heights, the lot limits, meta and a starter layout', () => {
    const lot = fixture('easy_fit');
    const doc = docFromLot(lot, draft, 'today');
    const fp = doc.footprint;
    // Long side along plan x, the door side at y = d.
    expect(ftOf(fp.w)).toBeCloseTo(30, 1);
    expect(ftOf(fp.d)).toBeCloseTo(20, 1);
    expect(fp.stories).toBe(1);
    // Walls to the cottage's eave, the ridge at the tested height (15 ft for one story).
    expect(ftOf(wallTopM(fp))).toBeCloseTo(eaveFt(15, 1), 1);
    expect(ftOf(ridgeM(fp))).toBeCloseTo(15, 1);
    expect(fp.roof).toMatchObject({ form: 'gable', ridgeAxis: 'x' });
    // Limits from the rules (1,000 sq ft cap) and the room the yard has.
    expect(fp.limits?.maxAreaM2).toBeCloseTo(1000 * 0.09290304, 1);
    expect(fp.limits?.maxW).toBeGreaterThan(fp.w);
    expect(fp.limits?.maxD).toBeGreaterThan(fp.d);
    expect(doc.meta).toMatchObject({ source: 'lot', lotId: lot.lot.id, tract: lot.lot.tract });
    expect(doc.name).toMatch(/^Cottage at /);
    expect(doc.rooms.map((r) => r.kind).sort()).toEqual(['bath', 'bedroom', 'living']);
    expect(runChecks(doc).filter((c) => c.severity === 'error')).toEqual([]);
  });
  it('the height limit and the town minimum come through (Narberth 16 ft; Allentown 400 sq ft at least)', () => {
    expect(ftOf(docFromLot(fixture('nar_detached'), cottage, 'today').footprint.limits!.maxHeightM!)).toBeCloseTo(16, 1);
    const abe = docFromLot(fixture('abe_detached'), cottage, 'today').footprint.limits!;
    expect(abe.minAreaM2! / 0.09290304).toBeCloseTo(400, 0);
    expect(abe.maxFootprintM2).toBeGreaterThan(0);
  });
  it('a two-story unit gets two levels under the tested 25 ft ridge', () => {
    const doc = docFromLot(fixture('wch_detached'), { ...cottage, stories: 2 }, 'today', { template: 'one-bed' });
    expect(doc.footprint.stories).toBe(2);
    expect(ftOf(ridgeM(doc.footprint))).toBeCloseTo(25, 1);
    expect(doc.rooms.some((r) => r.level === 1 && r.kind === 'bedroom')).toBe(true);
  });
  it('a lot that allows no unit still opens a design; the checks carry the lot limits', () => {
    const doc = docFromLot(fixture('phl_historic'), cottage, 'today');
    expect(doc.walls.length).toBeGreaterThan(4);
    expect(runChecks(doc).some((c) => c.id.startsWith('lot.footprint'))).toBe(true);
  });
  it('a garage conversion takes the garage outline for its sides', () => {
    const lot = fixture('garage');
    const fit = lotFit(lot, { ...cottage, type: 'garage_conversion' }, 'today');
    const g = lot.buildings.filter((b) => b.role === 'garage').sort((a, b) => b.area_sqft - a.area_sqft)[0];
    if (g) expect(fit.longFt * fit.shortFt).toBeGreaterThan(g.area_sqft * 0.7);
    else expect(fit.longFt).toBe(30);
  });
  it("template 'none' gives the bare shell with a front door centred on y = d and windows", () => {
    const doc = docFromLot(fixture('easy_fit'), cottage, 'today', { template: 'none', measureRoom: false });
    expect(doc.items).toEqual([]);
    const door = doc.openings.find((o) => o.kind === 'door')!;
    const wall = doc.walls.find((w) => w.id === door.wallId)!;
    expect(wall.a.y).toBeCloseTo(doc.footprint.d - 0.075, 3);
    expect(door.t).toBeCloseTo(Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) / 2, 2);
    expect(door.swingLeft).toBe(false); // into the cottage (outside walls run clockwise, inside on the right)
    expect(doc.openings.filter((o) => o.kind === 'window').length).toBeGreaterThanOrEqual(4);
    const cs = runChecks(doc);
    expect(cs.some((c) => c.id.startsWith('R311.2'))).toBe(false);
  });
  it('withDefaultOpenings works on any blank doc', () => {
    const doc = docFromLot(fixture('easy_fit'), cottage, 'today', { template: 'none', measureRoom: false });
    expect(withDefaultOpenings({ ...doc, openings: [] }).openings.length).toBe(doc.openings.length);
  });
});

describe('checkFootprint', () => {
  const lot = fixture('easy_fit');
  const base = () => docFromLot(lot, cottage, 'today', { measureRoom: false }).footprint;
  it('the footprint as placed still fits; resized past the yard it does not, with the engine reasons', () => {
    const fp = base();
    const ok = checkFootprint(lot, cottage, fp, 'today');
    expect(ok).toMatchObject({ fits: true, status: 'fits', reasons: [] });
    expect(ok.footprintSqft).toBe(600);
    const big = checkFootprint(lot, cottage, { ...fp, w: mOf(48), d: mOf(30) }, 'today');
    expect(big.fits).toBe(false);
    expect(big.reasons.join(' ')).toMatch(/too big for the open yard|cap is 1,000 sq ft/);
  });
  it('a roof over the height limit does not fit (Narberth, 16 ft)', () => {
    const nar = fixture('nar_detached');
    const fp = docFromLot(nar, cottage, 'today', { measureRoom: false }).footprint;
    expect(checkFootprint(nar, cottage, fp, 'today').fits).toBe(true);
    const steep: Footprint = { ...fp, roof: { ...fp.roof, pitchDeg: 45 } };
    const r = checkFootprint(nar, cottage, steep, 'today');
    expect(r.fits).toBe(false);
    expect(r.heightFt).toBeGreaterThan(16);
    expect(r.reasons.join(' ')).toMatch(/limit is 16 ft/);
  });
  it('agrees with the lot engine for the same sides', () => {
    const fp = { ...base(), w: mOf(36), d: mOf(22) };
    const v = unitVerdict(lot, { ...cottage, width_ft: 22, depth_ft: 36, height_ft: ftOf(ridgeM(fp)), scenario: 'today' });
    expect(checkFootprint(lot, cottage, fp, 'today').status).toBe(v.status);
  });
  it('a loft adds its floor (where the roof is 5 ft up) to the floor the caps see', () => {
    const nar = fixture('nar_detached'); // 800 sq ft cap
    const fp: Footprint = { ...docFromLot(nar, cottage, 'today', { measureRoom: false }).footprint, stories: 1.5, ceiling: 2.44, roof: { form: 'gable', pitchDeg: 45, ridgeAxis: 'x', overhang: 0.3 } };
    const r = checkFootprint(nar, cottage, fp, 'today');
    expect(r.floorSqft).toBe(Math.round(floorAreaM2(fp) / 0.09290304));
    expect(r.floorSqft).toBeGreaterThan(800);
    expect(r.fits).toBe(false);
    expect(r.reasons.join(' ')).toMatch(/With the loft/);
  });
  it('the footprint from a lot fit has the tested sides', () => {
    const f = footprintFromLot({ longFt: 30, shortFt: 20, stories: 1, heightFt: 15 });
    expect(f.w).toBeCloseTo(mOf(30), 3);
    expect(ftOf(ridgeM(f))).toBeCloseTo(15, 2);
  });
});
