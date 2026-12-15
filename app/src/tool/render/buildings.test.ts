import { describe, expect, it } from 'vitest';
import type { Building, LotRecord } from '../../lib/lot/types';
import { buildingGeometry, extrudeBounds, footprintsOf, heightOf, neighbourBuildings, SINK } from './buildings';
import { makeFrame } from './ground';

const f = makeFrame(-79.93, 40.46);
/** A rectangle of w x d metres with its south-west corner at (x, y) plan metres, as a lon/lat polygon. */
const rect = (x: number, y: number, w: number, d: number) => ({ type: 'Polygon' as const, coordinates: [[[x, y], [x + w, y], [x + w, y + d], [x, y + d], [x, y]].map((p) => f.toLonLat(p))] });
const bld = (x: number, y: number, w: number, d: number, extra: Partial<Building> = {}): Building => ({ polygon: rect(x, y, w, d), role: 'main', source: 'city', area_sqft: w * d * 10.76, ...extra });

describe('building extrusion', () => {
  it('heights: on file, else the role default', () => {
    expect(heightOf({ height_ft: 30, role: 'main' })).toBeCloseTo(9.144);
    expect(heightOf({ height_ft: null, role: 'garage' })).toBeCloseTo(12 * 0.3048);
    expect(heightOf({ role: 'shed' })).toBeCloseTo(9 * 0.3048);
  });

  it('stands at the lowest ground under it and sinks its walls into the ground', () => {
    const [fp] = footprintsOf([bld(0, 0, 10, 8, { height_ft: 30 })], f);
    // A slope rising 0.5 m per metre to the north.
    const slope = (_x: number, y: number) => 100 + 0.5 * y;
    const e = extrudeBounds(fp, slope);
    expect(e.groundLow).toBeCloseTo(100, 3);
    expect(e.groundHigh).toBeCloseTo(104, 3);
    expect(e.baseZ).toBeCloseTo(100 - SINK, 3);
    expect(e.topZ).toBeCloseTo(100 + 9.144, 3);
    // Steeper: the top keeps clear of the high side.
    const steep = extrudeBounds(fp, (_x, y) => 100 + 1.5 * y);
    expect(steep.topZ).toBeGreaterThanOrEqual(112 + 2.5);
  });

  it('geometry spans base to top, roofs face up, walls face out', () => {
    const fps = footprintsOf([bld(0, 0, 10, 8, { height_ft: 20 }), bld(20, 0, 4, 4, { role: 'shed' })], f);
    const g = buildingGeometry(fps, () => 50, () => [0.5, 0.5]);
    const bb = g.walls.boundingBox!;
    expect(bb.min.z).toBeCloseTo(50 - SINK, 3);
    expect(bb.max.z).toBeLessThan(50 + 20 * 0.3048 - 1);
    expect(bb.min.x).toBeCloseTo(0, 1);
    expect(bb.max.x).toBeCloseTo(24, 1);
    const rn = g.roofs.getAttribute('normal');
    for (let i = 0; i < rn.count; i++) expect(rn.getZ(i)).toBeGreaterThan(0.5);
    // The house gets a hip roof: walls stop at the eaves, the ridge is the top.
    expect(g.roofs.boundingBox!.max.z).toBeCloseTo(50 + 20 * 0.3048, 3);
    // Every roof triangle winds counter-clockwise seen from above.
    const p = g.roofs.getAttribute('position');
    for (let i = 0; i < p.count; i += 3) {
      const s = (p.getX(i + 1) - p.getX(i)) * (p.getY(i + 2) - p.getY(i)) - (p.getX(i + 2) - p.getX(i)) * (p.getY(i + 1) - p.getY(i));
      expect(s).toBeGreaterThan(0);
    }
    // The shed (not a house or garage) keeps a flat roof at its full height.
    expect(rn.count).toBeGreaterThan(6 * 3);
    // The south wall of the first building faces south.
    const n = g.walls.getAttribute('normal');
    const pos = g.walls.getAttribute('position');
    let south = 0;
    for (let i = 0; i < n.count; i++) if (Math.abs(pos.getY(i)) < 0.05 && pos.getX(i) < 10.5) south += n.getY(i) < -0.99 ? 1 : 0;
    expect(south).toBeGreaterThan(0);
    expect(g.bounds).toHaveLength(2);
  });

  it('neighbours: other loaded lots near by, no repeats, not the open lot', () => {
    const lot = (id: string, x: number, bs: Building[]) => ({ lot: { id, polygon: rect(x, 0, 15, 30) }, buildings: bs }) as unknown as LotRecord;
    const lots = [lot('self', 0, [bld(2, 2, 8, 8)]), lot('a', 20, [bld(22, 2, 8, 8)]), lot('b', 20, [bld(22, 2, 8, 8)]), lot('far', 900, [bld(902, 2, 8, 8)])];
    const n = neighbourBuildings(lots, 'self', f, 100);
    expect(n).toHaveLength(1);
    expect(n[0].key.startsWith('a/')).toBe(true);
  });
});
