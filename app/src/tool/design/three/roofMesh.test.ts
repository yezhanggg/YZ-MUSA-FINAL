import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { roofMesh, type RoofInput } from './roofMesh';

const base: RoofInput = { w: 7.3, d: 6.1, form: 'gable', pitchDeg: 30, ridgeAxis: 'x', overhang: 0.3, eave: 2.74, wallT: 0.15 };
const t30 = Math.tan(Math.PI / 6);
const T = 0.18 / Math.cos(Math.PI / 6);

function bbox(g: THREE.BufferGeometry) {
  g.computeBoundingBox();
  return g.boundingBox!;
}
function groupNormalsY(g: THREE.BufferGeometry, gi: number) {
  const n = g.getAttribute('normal');
  const gr = g.groups[gi];
  const ys: number[] = [];
  for (let i = gr.start; i < gr.start + gr.count; i++) ys.push(n.getY(i));
  return ys;
}
function area(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position');
  let s = 0;
  for (let i = 0; i < p.count; i += 3) {
    const a = [p.getX(i), p.getY(i), p.getZ(i)], b = [p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1)], c = [p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2)];
    const u = b.map((v, k) => v - a[k]), v = c.map((x, k) => x - a[k]);
    s += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  return s;
}

describe('roofMesh', () => {
  it('gable along x: ridge over the middle of the depth, overhang on all sides', () => {
    const r = roofMesh(base);
    expect(r.top).toBeCloseTo(2.74 + 3.05 * t30 + T, 6);
    const bb = bbox(r.roof!);
    expect(bb.min.x).toBeCloseTo(-0.3, 6);
    expect(bb.max.x).toBeCloseTo(7.6, 6);
    expect(bb.min.z).toBeCloseTo(-0.3, 6);
    expect(bb.max.z).toBeCloseTo(6.4, 6);
    expect(bb.max.y).toBeCloseTo(r.top, 6);
    expect(bb.min.y).toBeCloseTo(2.74 - 0.3 * t30, 6);
    expect(r.ridge![0].y).toBeCloseTo(3.05, 6);
    expect(groupNormalsY(r.roof!, 0).every((y) => y > 0.5)).toBe(true);
  });
  it('gable infill: two triangles each side of each end wall', () => {
    const r = roofMesh(base);
    expect(area(r.infill!)).toBeCloseTo(4 * (6.1 * 3.05 * t30) / 2, 4);
    const bb = bbox(r.infill!);
    expect(bb.max.y).toBeCloseTo(2.74 + 3.05 * t30, 6);
  });
  it('gable along y turns the ridge', () => {
    const r = roofMesh({ ...base, ridgeAxis: 'y' });
    expect(r.ridge![0].x).toBeCloseTo(3.65, 6);
    expect(r.top).toBeCloseTo(2.74 + 3.65 * t30 + T, 6);
  });
  it('hip: ridge along the long side, four slopes, no infill', () => {
    const r = roofMesh({ ...base, form: 'hip', ridgeAxis: 'y' });
    expect(r.infill).toBeNull();
    expect(r.top).toBeCloseTo(2.74 + 3.05 * t30 + T, 6);
    expect(r.ridge![0].x).toBeCloseTo(3.05, 6);
    expect(r.ridge![1].x).toBeCloseTo(7.3 - 3.05, 6);
    expect(groupNormalsY(r.roof!, 0).every((y) => y > 0.5)).toBe(true);
  });
  it('hip on a square is a pyramid', () => {
    const r = roofMesh({ ...base, form: 'hip', w: 6, d: 6 });
    expect(r.ridge).toBeNull();
    expect(r.top).toBeCloseTo(2.74 + 3 * t30 + T, 6);
  });
  it('shed: high at the back, the high wall and side triangles filled', () => {
    const r = roofMesh({ ...base, form: 'shed', pitchDeg: 10 });
    const t10 = Math.tan(Math.PI / 18);
    expect(r.top).toBeCloseTo(2.74 + 6.4 * t10 + 0.18 / Math.cos(Math.PI / 18), 6);
    expect(bbox(r.infill!).max.y).toBeCloseTo(2.74 + 6.1 * t10, 6);
  });
  it('flat: a slab one thickness above the eave', () => {
    const r = roofMesh({ ...base, form: 'flat' });
    expect(r.top).toBeCloseTo(2.74 + 0.18, 6);
    expect(r.infill).toBeNull();
  });
  it('1.5 storeys add a knee wall band below the eave', () => {
    const r = roofMesh({ ...base, form: 'flat', eave: 4, kneeFrom: 2.74 });
    const bb = bbox(r.infill!);
    expect(bb.min.y).toBeCloseTo(2.74, 6);
    expect(bb.max.y).toBeCloseTo(4, 6);
  });
});
