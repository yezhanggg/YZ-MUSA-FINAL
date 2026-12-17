import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Pt } from '../../lib/fitBox';
import { eaveFt } from '../cottage';
import { FT, PLINTH_FT, WALK_OUT_M, cottageMesh } from './cottageMesh';
import { blankDoc, EXT_WALL, type DesignDoc, type RoofForm } from '../design/model';
import { exteriorSpec } from '../design/exterior';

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

// ------------------------------------------------------------------ a studio design on the box

describe('cottageMesh with a design (exterior)', () => {
  // A 9 x 6 m design; its box on the ground: front (o -> p1) along the south side west to east, back to the north.
  const c: Pt = [-79.93, lat];
  const box = (w: number, d: number): Pt[] => {
    const pts = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, y]) => [c[0] + x / mx, c[1] + y / my] as Pt);
    return [...pts, pts[0]];
  };
  const H = EXT_WALL / 2;
  function design(form: RoofForm = 'gable', ridgeAxis: 'x' | 'y' = 'x'): DesignDoc {
    const d = blankDoc({ w: 9, d: 6 });
    d.footprint.roof = { form, pitchDeg: 30, ridgeAxis, overhang: 0.4 };
    const [back, right, front] = d.walls;
    d.openings = [
      // Front door 2 m from the front's left (west) end: blankDoc's front wall runs east to west from x = w - h.
      { id: 'o1', wallId: front.id, kind: 'door', type: 'door.single', t: 9 - H - 2, width: 0.9, height: 2.03, sill: 0 },
      // Right (east) side window 1.5 m from its left end seen from outside (the front corner): y = d - 1.5.
      { id: 'o2', wallId: right.id, kind: 'window', type: 'window.picture', t: 6 - 1.5 - H, width: 1.2, height: 1.2, sill: 0.9 },
      // A slider on the back.
      { id: 'o3', wallId: back.id, kind: 'door', type: 'door.slider', t: 4.5 - H, width: 1.8, height: 2.03, sill: 0 },
    ];
    return d;
  }
  const world = (m: ReturnType<typeof cottageMesh>, a: number, b: number) => [m.frame.base[0] + a * m.frame.A[0] + b * m.frame.B[0], m.frame.base[1] + a * m.frame.A[1] + b * m.frame.B[1]];

  for (const axis of ['x', 'y'] as const) {
    it(`ridge along ${axis}: the front door is where the design has it, the main door first`, () => {
      const spec = exteriorSpec(design('gable', axis));
      const m = cottageMesh({ ring: box(9, 6), heightFt: 15, stories: 1, roofColor: '#5b8a5f', exterior: spec });
      expect(m.doors.length).toBe(2);
      expect(m.doors[0].main).toBe(true);
      const [x, y] = world(m, m.doors[0].a, m.doors[0].b);
      expect(x).toBeCloseTo(-4.5 + 2, 2);
      expect(y).toBeCloseTo(-3, 2);
      // Out of the front wall: south.
      const out = [m.doors[0].out[0] * m.frame.A[0] + m.doors[0].out[1] * m.frame.B[0], m.doors[0].out[0] * m.frame.A[1] + m.doors[0].out[1] * m.frame.B[1]];
      expect(out[1]).toBeCloseTo(-1, 6);
      // The back slider: on the north wall.
      const [, yb] = world(m, m.doors[1].a, m.doors[1].b);
      expect(yb).toBeCloseTo(3, 2);
      // The design's height, not the tested one.
      expect(m.eaveM).toBeCloseTo(PLINTH_FT * FT + spec.eave, 6);
      expect(m.roofForm).toBe('gable');
    });

    it(`ridge along ${axis}: the picture window is on the east wall, 1.5 m from its front corner`, () => {
      const m = cottageMesh({ ring: box(9, 6), heightFt: 15, stories: 1, roofColor: '#5b8a5f', exterior: exteriorSpec(design('gable', axis)) });
      const pos = part(m.group, 'glass').geometry.getAttribute('position');
      let ys: number[] = [];
      for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getX(i) - (4.5 - 0.085)) < 0.01) ys.push(pos.getY(i));
      ys = [...new Set(ys.map((v) => Math.round(v * 1000) / 1000))];
      expect(ys.length).toBeGreaterThan(0);
      expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(-3 + 1.5, 2);
      expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(1.2, 2);
    });
  }

  for (const form of ['gable', 'hip', 'shed', 'flat'] as const) {
    it(`${form} roof: walls on the box, roof faces up, the top is ridgeM`, () => {
      const spec = exteriorSpec(design(form));
      const m = cottageMesh({ ring: box(9, 6), heightFt: 15, stories: 1, roofColor: '#5b8a5f', exterior: spec });
      expect(m.roofForm).toBe(form);
      const wall = boxOf(part(m.group, 'wall'));
      expect(wall.min.x).toBeCloseTo(-4.5, 2);
      expect(wall.max.x).toBeCloseTo(4.5, 2);
      expect(wall.min.y).toBeCloseTo(-3, 2);
      expect(wall.max.y).toBeCloseTo(3, 2);
      const roof = part(m.group, 'roof').geometry.getAttribute('normal');
      for (let i = 0; i < roof.count; i++) expect(roof.getZ(i)).toBeGreaterThan(-1e-6);
      expect(Math.abs(boxOf(m.group).max.z - m.ridgeM)).toBeLessThan(0.01);
      if (form !== 'flat') expect(m.ridgeM).toBeGreaterThan(m.eaveM + 1);
      expect(m.eaves.length).toBe(form === 'hip' || form === 'flat' ? 4 : 2);
      // Walls never poke through the roof: no wall vertex above the ridge.
      expect(wall.max.z).toBeLessThanOrEqual(m.ridgeM + 1e-6);
    });
  }

  it('finish colours go on the plain materials; no design openings keeps the default ones', () => {
    const d = design();
    d.openings = [];
    d.finishes = { exterior: 'ext.brick.red', trim: 'trim.black' };
    const m = cottageMesh({ ring: box(9, 6), heightFt: 15, stories: 1, roofColor: '#5b8a5f', exterior: exteriorSpec(d) });
    const mat = (n: string) => (part(m.group, n).material as THREE.MeshStandardMaterial).color.getHexString();
    expect(mat('wall')).toBe('9a4b36');
    expect(mat('trim')).toBe('232425');
    expect(m.doors.length).toBe(1);
    expect(part(m.group, 'glass')).toBeTruthy();
  });

  it('default cottage: one main door at the middle of the front, two eaves', () => {
    const m = cottageMesh({ ring: ring(20, 30, 30), heightFt: 15, stories: 1, roofColor: '#5b8a5f' });
    expect(m.doors).toHaveLength(1);
    expect(m.doors[0].a).toBeCloseTo(m.frame.L / 2, 6);
    expect(m.doors[0].b).toBeCloseTo(0, 6);
    expect(m.eaves).toHaveLength(2);
    expect(m.roofForm).toBe('gable');
  });
});
