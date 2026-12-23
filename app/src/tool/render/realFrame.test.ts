import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ecef, ecefToScene, groundShift, lotProbes, meshLight } from './realFrame';
import { makeFrame, type P2 } from './ground';

const LON = -79.9959, LAT = 40.4406; // Pittsburgh

describe('ecef', () => {
  it('puts the equator at the prime meridian one radius out on x', () => {
    const [x, y, z] = ecef(0, 0, 0);
    expect(x).toBeCloseTo(6378137, 3);
    expect(y).toBeCloseTo(0, 6);
    expect(z).toBeCloseTo(0, 6);
  });
  it('puts the pole at the polar radius', () => {
    expect(ecef(0, 90, 0)[2]).toBeCloseTo(6356752.314, 2);
  });
});

describe('ecefToScene', () => {
  const m = ecefToScene(LON, LAT, 250);
  const at = (lon: number, lat: number, h: number) => new THREE.Vector3(...ecef(lon, lat, h)).applyMatrix4(m);
  it('puts the point itself at the origin', () => {
    expect(at(LON, LAT, 250).length()).toBeLessThan(1e-6);
  });
  it('up is +y', () => {
    const p = at(LON, LAT, 260);
    expect(p.y).toBeCloseTo(10, 6);
    expect(Math.hypot(p.x, p.z)).toBeLessThan(1e-6);
  });
  it('agrees with the plan frame: east is +x, north is -z', () => {
    const f = makeFrame(LON, LAT);
    for (const local of [[80, 0], [0, 80], [-60, 45]] as P2[]) {
      const [lon, lat] = f.toLonLat(local);
      const p = at(lon, lat, 250);
      expect(p.x).toBeCloseTo(local[0], 0);
      expect(p.z).toBeCloseTo(-local[1], 0);
      expect(Math.abs(p.y)).toBeLessThan(0.01); // the earth's curve over 100 m
    }
  });
  it('keeps lengths (a rigid move)', () => {
    expect(Math.abs(m.determinant())).toBeCloseTo(1, 9);
  });
});

describe('lotProbes', () => {
  const lot: P2[] = [[0, 0], [10, 0], [10, 30], [0, 30]];
  const house: P2[] = [[2, 2], [8, 2], [8, 12], [2, 12]];
  const inside = (p: P2, r: P2[]) => p[0] > r[0][0] && p[0] < r[2][0] && p[1] > r[0][1] && p[1] < r[2][1];
  it('stays on the lot and off the buildings', () => {
    const ps = lotProbes([lot], [house]);
    expect(ps.length).toBeGreaterThan(8);
    expect(ps.length).toBeLessThanOrEqual(40);
    for (const p of ps) {
      expect(inside(p, lot)).toBe(true);
      expect(inside(p, house)).toBe(false);
    }
  });
  it('gives none for no lot', () => {
    expect(lotProbes([], [])).toEqual([]);
  });
});

describe('groundShift', () => {
  it('reads the ground, not the trees over it', () => {
    // the mesh is 2 m low everywhere; a third of the probes hit a crown 8 m up
    const diffs = [2, 2.05, 1.95, 2, 2.1, 1.9, 2, 2, -6, -6.5, -5, -7];
    expect(groundShift(diffs)!).toBeGreaterThan(1.9);
    expect(groundShift(diffs)!).toBeLessThan(2.11);
  });
  it('does not guess from a few probes', () => {
    expect(groundShift([1, 1, 1])).toBeNull();
    expect(groundShift([1, NaN, 1, NaN, 1])).toBeNull();
  });
});

describe('meshLight', () => {
  it('is full by day and dim, not black, at night', () => {
    expect(meshLight(1)).toBeCloseTo(1);
    expect(meshLight(3)).toBeCloseTo(1);
    expect(meshLight(0)).toBeGreaterThan(0.15);
    expect(meshLight(0)).toBeLessThan(0.3);
  });
});
