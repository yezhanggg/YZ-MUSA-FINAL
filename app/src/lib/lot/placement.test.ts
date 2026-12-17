// Where the backyard unit goes, and how far it keeps from the house and the neighbors' buildings. Two Pittsburgh lots
// from the Blender batch stills (build of Dec 15, 2026), with the other lots' buildings near each as the loader links
// them (__fixtures__/placement_neighbors.json, only the today scenario kept):
//  - 1404 Belasco Ave (42003-0016P00062000000): the house next door reaches 3.8 ft over the side lot line, and the
//    tool's spot stood 2 ft from its wall.
//  - 1316 N Sheridan Ave (42003-0123J00082000000): a 20 x 30 ft cottage has no spot (the yard holds 446 sq ft), and the
//    site view drew it at the lot center, on top of the house.
import { describe, expect, it } from 'vitest';
import raw from './__fixtures__/placement_neighbors.json';
import { DEFAULT_UNIT, siteData } from '../../tool/testState';
import { boxCorners, type BoxSpec } from '../fitBox';
import { areaFeet, boxToArea, frameOf, type Poly, type Pt } from './geometry';
import { attachNearBuildings, nearBuildings, setNearBuildings } from './near';
import type { AreaGeom, LotRecord } from './types';
import { missRing, neighborGapFt, unitVerdict, type UnitInput } from './verdict';

const BELASCO = '42003-0016P00062000000';
const SHERIDAN = '42003-0123J00082000000';
const FIX = raw as unknown as { lots: LotRecord[]; near: Record<string, AreaGeom[]> };

/** A fresh copy of a fixture lot, linked to its neighbors' buildings unless `near` is false. */
function lotOf(id: string, near = true): LotRecord {
  const lot = structuredClone(FIX.lots.find((l) => l.lot.id === id)!);
  if (near) setNearBuildings(lot, FIX.near[id]);
  return lot;
}

const cottage = (over: Partial<UnitInput> = {}): UnitInput => ({ type: 'detached_new', width_ft: 20, depth_ft: 30, position: 'best', scenario: 'today', ...over });

/** A lon / lat ring (4 or 5 points) as a box in the lot's feet frame. */
function boxOfRing(lot: LotRecord, ring: Pt[]): BoxSpec {
  const f = frameOf(lot);
  const p = ring.slice(0, 4).map((c) => f.toFeet(c));
  const x = p.reduce((s, q) => s + q[0], 0) / 4, y = p.reduce((s, q) => s + q[1], 0) / 4;
  const a = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]), b = Math.hypot(p[2][0] - p[1][0], p[2][1] - p[1][1]);
  const along = a >= b ? [p[1][0] - p[0][0], p[1][1] - p[0][1]] : [p[2][0] - p[1][0], p[2][1] - p[1][1]];
  return { x, y, width: Math.min(a, b), depth: Math.max(a, b), angle: (Math.atan2(along[1], along[0]) * 180) / Math.PI };
}

/** Drop the ground that keeps sheds and trees: the only spots left are on the cleared ground. */
const noKeep = (lot: LotRecord) => {
  (lot.buildable.today as unknown as Record<string, unknown>).keep = undefined;
};

const feet = (lot: LotRecord, gs: AreaGeom[]): Poly[] => gs.flatMap((g) => areaFeet(g, frameOf(lot)));
const mains = (lot: LotRecord) => feet(lot, lot.buildings.filter((b) => b.role === 'main').map((b) => b.polygon));
const allOwn = (lot: LotRecord) => feet(lot, lot.buildings.map((b) => b.polygon));

describe('the unit keeps clear of the neighbors’ buildings (1404 Belasco Ave)', () => {
  it('without the neighbors on file the old spot stood about 2 ft from the house next door', () => {
    const lot = lotOf(BELASCO, false);
    const v = unitVerdict(lot, cottage());
    expect(v.status).toBe('fits');
    const gap = boxToArea(boxOfRing(lot, v.placed!.ring as Pt[]), feet(lot, FIX.near[BELASCO]));
    expect(gap).toBeLessThan(3);
  });

  it('with them, the tool finds a spot that keeps the gap, and it still fits', () => {
    const lot = lotOf(BELASCO);
    const v = unitVerdict(lot, cottage());
    expect(v.status).toBe('fits');
    const box = boxOfRing(lot, v.placed!.ring as Pt[]);
    const need = neighborGapFt(lot.rules.today);
    expect(need).toBe(5);
    expect(boxToArea(box, feet(lot, nearBuildings(lot)))).toBeGreaterThanOrEqual(need - 0.5);
    expect(boxToArea(box, mains(lot))).toBeGreaterThanOrEqual(lot.rules.today!.separation_ft! - 0.5);
    expect(v.checks.find((c) => c.key === 'separation')!.pass).toBe(true);
  });

  it('a unit put by hand where the old spot was fails on the neighbor’s building and is told to move', () => {
    const old = unitVerdict(lotOf(BELASCO, false), cottage()).placed!;
    const lot = lotOf(BELASCO);
    const v = unitVerdict(lot, cottage({ position: { lon: old.center[0], lat: old.center[1] }, angle_deg: old.angle_deg }));
    const sep = v.checks.find((c) => c.key === 'separation')!;
    expect(sep.pass).toBe(false);
    expect(sep.text).toMatch(/neighbor's building/);
    expect(v.status).toBe('fits_with_changes');
    expect(v.changes.join(' ')).toMatch(/Move it to the marked spot/);
  });
});

describe('the distance from the house holds on every path', () => {
  it('a spot found only by clearing trees or a shed keeps it', () => {
    const lot = lotOf(BELASCO);
    // No ground left when sheds and trees stay: the only spots are on the cleared ground.
    noKeep(lot);
    const v = unitVerdict(lot, cottage());
    expect(v.placed?.needs_clearing).toBe(true);
    expect(boxToArea(boxOfRing(lot, v.placed!.ring as Pt[]), mains(lot))).toBeGreaterThanOrEqual(10 - 0.5);
  });

  it('cleared ground that was not cut around the house does not let the unit near it', () => {
    const lot = lotOf(BELASCO);
    noKeep(lot);
    lot.buildable.today!.clear = lot.lot.polygon;
    const v = unitVerdict(lot, cottage());
    expect(v.placed).not.toBeNull();
    expect(boxToArea(boxOfRing(lot, v.placed!.ring as Pt[]), mains(lot))).toBeGreaterThanOrEqual(10 - 0.5);
  });

  it('a larger distance than the ground was cut for is still kept', () => {
    const lot = lotOf(BELASCO);
    lot.rules.today!.separation_ft = 12;
    const v = unitVerdict(lot, cottage({ width_ft: 14, depth_ft: 20 }));
    expect(v.placed).not.toBeNull();
    expect(boxToArea(boxOfRing(lot, v.placed!.ring as Pt[]), mains(lot))).toBeGreaterThanOrEqual(12 - 0.5);
  });

  it('the smaller size the answer suggests on 1316 N Sheridan Ave keeps it too', () => {
    const lot = lotOf(SHERIDAN);
    const v = unitVerdict(lot, cottage());
    expect(v.status).toBe('fits_with_changes');
    expect(v.placed).toBeNull();
    expect(v.changes.join(' ')).toMatch(/Make the footprint 446 sq ft or less/);
    const f = lot.fit.today!.detached_new!;
    const small = unitVerdict(lot, cottage({ width_ft: Math.floor(f.width_ft!), depth_ft: Math.floor(f.depth_ft!) }));
    expect(small.status).toBe('fits');
    const box = boxOfRing(lot, small.placed!.ring as Pt[]);
    expect(boxToArea(box, mains(lot))).toBeGreaterThanOrEqual(10 - 0.5);
    expect(boxToArea(box, feet(lot, nearBuildings(lot)))).toBeGreaterThanOrEqual(neighborGapFt(lot.rules.today) - 0.5);
  });
});

describe('a unit with no spot is drawn as an honest miss', () => {
  it('1316 N Sheridan Ave: a red box clear of every building, not on the house', () => {
    const lot = lotOf(SHERIDAN);
    const v = unitVerdict(lot, cottage());
    const sd = siteData(lot, DEFAULT_UNIT, v);
    expect(sd.unit).not.toBeNull();
    expect(sd.unit!.fits).toBe(false);
    expect(sd.best).toBeNull();
    const box = boxOfRing(lot, sd.unit!.ring as Pt[]);
    expect(boxToArea(box, allOwn(lot))).toBeGreaterThanOrEqual(1);
    expect(boxToArea(box, feet(lot, nearBuildings(lot)))).toBeGreaterThanOrEqual(1);
    // Mostly on the lot: its center is inside the lot outline.
    const lotFeet = areaFeet(lot.lot.polygon, frameOf(lot));
    expect(boxToArea({ ...box, width: 0.01, depth: 0.01 }, lotFeet)).toBe(0);
  });

  it('no box at all when nothing that size stands clear of the buildings', () => {
    const lot = lotOf(SHERIDAN);
    const unit = cottage({ width_ft: 60, depth_ft: 90 });
    expect(unitVerdict(lot, unit).placed).toBeNull();
    expect(missRing(lot, unit)).toBeNull();
    const v = unitVerdict(lot, unit);
    expect(siteData(lot, { ...DEFAULT_UNIT, width: 60, depth: 90 }, v).unit).toBeNull();
  });

  it('a box the user put by hand stays where they put it', () => {
    const lot = lotOf(SHERIDAN);
    const [lon, lat] = (lot.buildings[0].polygon.coordinates[0] as number[][])[0];
    const draft = { ...DEFAULT_UNIT, at: { lon, lat } };
    const v = unitVerdict(lot, cottage({ position: { lon, lat } }));
    const sd = siteData(lot, draft, v);
    const c = boxCorners(boxOfRing(lot, sd.unit!.ring as Pt[]));
    const [x, y] = frameOf(lot).toFeet([lon, lat]);
    expect(Math.hypot(c.reduce((s, p) => s + p[0], 0) / 4 - x, c.reduce((s, p) => s + p[1], 0) / 4 - y)).toBeLessThan(0.01);
    expect(sd.unit!.fits).toBe(false);
  });
});

describe('attachNearBuildings', () => {
  const square = (x: number, y: number, s: number): AreaGeom => ({ type: 'Polygon', coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]] });
  const lotAt = (x: number, house: AreaGeom): LotRecord => ({ lot: { id: `l${x}`, polygon: square(x, 40, 0.0002) }, buildings: [{ polygon: house, role: 'main', source: 'city', area_sqft: 1 }] }) as unknown as LotRecord;

  it('links each lot to the other lots’ buildings next to it, not its own or far ones', () => {
    const a = lotAt(-80, square(-79.99995, 40.00005, 0.00005));
    const b = lotAt(-79.9998, square(-79.99978, 40.00005, 0.00005));
    const far = lotAt(-79.99, square(-79.98995, 40.00005, 0.00005));
    attachNearBuildings([a, b, far]);
    expect(nearBuildings(a)).toEqual([b.buildings[0].polygon]);
    expect(nearBuildings(b)).toEqual([a.buildings[0].polygon]);
    expect(nearBuildings(far)).toEqual([]);
  });
});
