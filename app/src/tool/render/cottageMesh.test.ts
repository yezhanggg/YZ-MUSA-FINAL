import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Pt } from '../../lib/fitBox';
import { eaveFt } from '../cottage';
import { FT, WALK_OUT_M, cottageMesh } from './cottageMesh';

// A 20 x 30 ft rectangle near Pittsburgh, turned 30 degrees (as in cottage.test.ts).
const lat = 40.44;
const mx = 111320 * Math.cos((lat * Math.PI) / 180);
const my = 110540;
function ring(w: number, d: number, deg: number): Pt[] {
  const a = (deg * Math.PI) / 180;
  const c: Pt = [-79.93, lat];
  const pts = [[-d / 2, -w / 2], [d / 2, -w / 2], [d / 2, w / 2], [-d / 2, w / 2]].map(([x, y]) => {
    const X = (x * Math.cos(a) - y * Math.sin(a)) * FT;
    const Y = (x * Math.sin(a) + y * Math.cos(a)) * FT;
    return [c[0] + X / mx, c[1] + Y / my] as Pt;
  });
  return [...pts, pts[0]];
}

const part = (g: THREE.Group, name: string) => g.children.find((c) => c.name === name) as THREE.Mesh;
const boxOf = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o);

describe('cottageMesh', () => {
  for (const [stories, height, deg, drop] of [[1, 15, 30, 0], [2, 25, -65, 0], [1, 16, 10, 4.5], [2, 24, 90, 2]] as const) {
    const r = ring(20, 30, deg);
    const m = cottageMesh({ ring: r, heightFt: height, stories, roofColor: '#5b8a5f', dropFt: drop });
    const label = `${stories} story, ${deg} deg, drop ${drop} ft`;

    it(`${label}: the walls stand on the tested rectangle (within 1 cm)`, () => {
      const wall = boxOf(part(m.group, 'wall'));
      const xs = m.corners.map((c) => c[0]), ys = m.corners.map((c) => c[1]);
      expect(Math.abs(wall.min.x - Math.min(...xs))).toBeLessThan(0.01);
      expect(Math.abs(wall.max.x - Math.max(...xs))).toBeLessThan(0.01);
      expect(Math.abs(wall.min.y - Math.min(...ys))).toBeLessThan(0.01);
      expect(Math.abs(wall.max.y - Math.max(...ys))).toBeLessThan(0.01);
      // Every corner of the rectangle is a wall corner at the floor and at the eave.
      const pos = part(m.group, 'wall').geometry.getAttribute('position');
      for (const [x, y] of m.corners) {
        for (const z of [m.floorM, m.eaveM]) {
          let hit = false;
          for (let i = 0; i < pos.count && !hit; i++) hit = Math.hypot(pos.getX(i) - x, pos.getY(i) - y) < 0.01 && Math.abs(pos.getZ(i) - z) < 0.001;
          expect(hit, `corner ${x.toFixed(2)}, ${y.toFixed(2)} at ${z.toFixed(2)} m`).toBe(true);
        }
      }
    });

    it(`${label}: the ridge top is the tested height and the eave is eaveFt`, () => {
      expect(boxOf(m.group).max.z).toBeCloseTo(height * FT, 4);
      expect(m.ridgeM).toBeCloseTo(height * FT, 9);
      expect(m.eaveM).toBeCloseTo(eaveFt(height, stories) * FT, 9);
      // The long walls stop at the eave: only the gable ends rise above it.
      expect(m.eaveM).toBeLessThan(m.ridgeM);
      const pos = part(m.group, 'wall').geometry.getAttribute('position');
      let above = 0;
      for (let i = 0; i < pos.count; i++) if (pos.getZ(i) > m.eaveM + 1e-4) above++;
      expect(above).toBeGreaterThan(0); // gables
      // The roof edge is at or below the eave line plus the slab (it slopes down over the overhang).
      expect(boxOf(part(m.group, 'roof')).min.z).toBeLessThan(m.eaveM + 0.01);
    });

    it(`${label}: the plinth reaches below the lowest ground corner`, () => {
      expect(boxOf(part(m.group, 'concrete')).min.z).toBeLessThanOrEqual(-drop * FT);
      expect(m.plinthBottomM).toBeLessThanOrEqual(-drop * FT);
      expect(boxOf(part(m.group, 'wall')).min.z).toBeCloseTo(m.floorM, 6);
    });

    it(`${label}: the parts are all there and the normals face out`, () => {
      for (const n of ['wall', 'trim', 'roof', 'seam', 'glass', 'door', 'concrete', 'accent']) expect(part(m.group, n), n).toBeTruthy();
      // Roof faces point up, never down into the house.
      const roof = part(m.group, 'roof').geometry.getAttribute('normal');
      for (let i = 0; i < roof.count; i++) expect(roof.getZ(i)).toBeGreaterThan(-1e-6);
    });
  }

  it('walk-out on a slope: the siding reaches the ground on the low side, the uphill side keeps the plinth', () => {
    const r = ring(20, 30, 25);
    // Ground falls 6 ft toward corners 1 and 2.
    const drops: [number, number, number, number] = [0, 6, 6, 0.4];
    const m = cottageMesh({ ring: r, heightFt: 16, stories: 1, roofColor: '#5b8a5f', dropFt: 6, cornerDropFt: drops });
    const pos = part(m.group, 'wall').geometry.getAttribute('position');
    const lowestNear = (x: number, y: number) => {
      let z = Infinity;
      for (let i = 0; i < pos.count; i++) if (Math.hypot(pos.getX(i) - x, pos.getY(i) - y) < 0.01) z = Math.min(z, pos.getZ(i));
      return z;
    };
    m.corners.forEach(([x, y], i) => {
      const ground = -drops[i] * FT;
      const z = lowestNear(x, y);
      // Siding bottom: at most WALK_OUT_M above the ground there, never above the floor, never below the ground.
      expect(z).toBeLessThanOrEqual(Math.min(m.floorM, ground + WALK_OUT_M) + 1e-6);
      expect(z).toBeGreaterThanOrEqual(ground - 1e-6);
    });
    // The low side: siding within 0.3 m of the ground.
    expect(lowestNear(...m.corners[1])).toBeLessThanOrEqual(-6 * FT + 0.3 + 1e-6);
    // Uphill corner (on grade): the siding stops at the floor.
    expect(lowestNear(...m.corners[0])).toBeCloseTo(m.floorM, 6);
    expect(boxOf(part(m.group, 'concrete')).min.z).toBeLessThanOrEqual(-6 * FT);
    // The ridge is still the tested height.
    expect(boxOf(m.group).max.z).toBeCloseTo(16 * FT, 4);
  });
});
