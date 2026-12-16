import { describe, expect, it } from 'vitest';
import type { Building, LotRecord } from '../../lib/lot/types';
import { buildingGeometry, extrudeBounds, footprintsOf, heightOf, neighbourBuildings, roofColour, roofForm, SINK } from './buildings';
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

  it('walls reach under the lowest ground; the top is the median ground along the outline plus the height', () => {
    const [fp] = footprintsOf([bld(0, 0, 10, 8, { height_ft: 30 })], f);
    // A slope rising 0.5 m per metre to the north: the outline runs from 100 m to 104 m, median 102 m.
    const e = extrudeBounds(fp, (_x, y) => 100 + 0.5 * y);
    expect(e.groundLow).toBeCloseTo(100, 3);
    expect(e.groundHigh).toBeGreaterThan(103);
    expect(e.baseZ).toBeCloseTo(100 - SINK, 3);
    expect(e.topZ).toBeCloseTo(102 + 9.144, 1);
  });

  it('roof forms follow the stills: gable, hip, low gable or flat', () => {
    const one = (b: Building) => roofForm(footprintsOf([b], f)[0]);
    expect(one(bld(0, 0, 10, 8))).toMatchObject({ form: 'gable', pitchDeg: 30 });
    // An L-shaped house fills under 85 % of its rectangle: a low hip.
    const L = { type: 'Polygon' as const, coordinates: [[[0, 0], [12, 0], [12, 5], [5, 5], [5, 10], [0, 10], [0, 0]].map((p) => f.toLonLat(p))] };
    expect(one({ polygon: L, role: 'main', source: 'city', area_sqft: 0 })).toMatchObject({ form: 'hip', pitchDeg: 22 });
    expect(one(bld(0, 0, 6, 6, { role: 'garage' }))).toMatchObject({ form: 'gable', pitchDeg: 14 });
    expect(one(bld(0, 0, 25, 20))).toMatchObject({ form: 'flat' });
    expect(one(bld(0, 0, 20, 14, { role: 'other' }))).toMatchObject({ form: 'flat' });
  });

  it('roof colour: the median photo colour, held to plausible roofing', () => {
    const ring: [number, number][] = [[0, 0], [10, 0], [10, 8], [0, 8]];
    const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    // A bright green photo becomes a dull, darker grey-green.
    const g = roofColour(ring, () => [0.2, 0.9, 0.2]);
    expect(g[1] / Math.max(g[0], 1e-6)).toBeLessThan(1.6);
    expect(lum(g)).toBeLessThan(0.25);
    // A red-brown roof keeps some colour.
    const r = roofColour(ring, () => [0.55, 0.3, 0.25]);
    expect(r[0]).toBeGreaterThan(r[2] * 1.3);
    // No photo: neutral grey.
    const n = roofColour(ring, null);
    expect(Math.abs(n[0] - n[2])).toBeLessThan(0.02);
  });

  it('geometry spans base to top, roofs face up, walls face out', () => {
    const fps = footprintsOf([bld(0, 0, 10, 8, { height_ft: 20 }), bld(20, 0, 4, 4, { role: 'shed' })], f);
    const g = buildingGeometry(fps, () => 50, () => [0.5, 0.5]);
    const bb = g.walls.boundingBox!;
    expect(bb.min.z).toBeCloseTo(50 - SINK, 3);
    // Gable end walls reach the ridge.
    expect(bb.max.z).toBeCloseTo(50 + 20 * 0.3048, 3);
    expect(g.walls.getAttribute('wallUv').count).toBe(g.walls.getAttribute('position').count);
    expect(g.walls.getAttribute('wallInfo').itemSize).toBe(3);
    expect(bb.min.x).toBeCloseTo(0, 1);
    expect(bb.max.x).toBeCloseTo(24, 1);
    const rn = g.roofs.getAttribute('normal');
    for (let i = 0; i < rn.count; i++) expect(rn.getZ(i)).toBeGreaterThan(0.5);
    // The ridge is the top.
    expect(g.roofs.boundingBox!.max.z).toBeCloseTo(50 + 20 * 0.3048, 3);
    // Every roof triangle winds counter-clockwise seen from above.
    const p = g.roofs.getAttribute('position');
    for (let i = 0; i < p.count; i += 3) {
      const s = (p.getX(i + 1) - p.getX(i)) * (p.getY(i + 2) - p.getY(i)) - (p.getX(i + 2) - p.getX(i)) * (p.getY(i + 1) - p.getY(i));
      expect(s).toBeGreaterThan(0);
    }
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
