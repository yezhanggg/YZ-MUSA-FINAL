// The photoreal pass's sky and shapes (photoreal.ts): the sun painted into the sky map carries a directional light's
// energy, and the traced shapes are the lit, solid meshes of the scene with instanced copies written out.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { isTraced, resampleSky, skyData, sunSky, texelDir, tracedGeometry, type SkyData } from './photoreal';

const flatSky = (w: number, h: number, v: number): SkyData => {
  const data = new Float32Array(w * h * 4);
  for (let i = 0; i < data.length; i += 4) data.set([v, v, v, 1], i);
  return { width: w, height: h, data };
};

/** Light arriving on a surface facing `n` from the whole map (radiance x cos x solid angle), red channel. */
function irradiance(data: Float32Array, w: number, h: number, n: number[]): number {
  let e = 0;
  const cell = ((2 * Math.PI) / w) * (Math.PI / h);
  for (let y = 0; y < h; y++) {
    const cosLat = Math.cos(((y + 0.5) / h - 0.5) * Math.PI);
    for (let x = 0; x < w; x++) {
      const d = texelDir(x, y, w, h);
      const c = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
      if (c > 0) e += data[(y * w + x) * 4] * c * cell * cosLat;
    }
  }
  return e;
}

describe('the sky with the sun in it', () => {
  it('reads a flipped half-float texture bottom row first', () => {
    const half = (v: number) => THREE.DataUtils.toHalfFloat(v);
    // 1 x 2: the top row (first in a flipped texture) is 5, the bottom row is 2
    const tex = new THREE.DataTexture(new Uint16Array([half(5), half(5), half(5), half(1), half(2), half(2), half(2), half(1)]), 1, 2, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.flipY = true;
    const s = skyData(tex);
    expect(s.data[0]).toBeCloseTo(2);
    expect(s.data[4]).toBeCloseTo(5);
  });

  it('keeps a flat sky flat when resampled', () => {
    const s = resampleSky(flatSky(8, 4, 0.5), 32, 16);
    expect(s.width).toBe(32);
    expect(Math.min(...s.data.filter((_, i) => i % 4 === 0))).toBeCloseTo(0.5);
    expect(Math.max(...s.data.filter((_, i) => i % 4 === 0))).toBeCloseTo(0.5);
  });

  it('lights a surface facing the sun like a directional light of the same intensity', () => {
    const w = 1024, h = 512;
    const dir = [-0.579, 0.574, 0.579];
    const n = Math.hypot(...dir);
    const d = dir.map((v) => v / n);
    const out = sunSky(flatSky(w, h, 0), dir, 4, 1, 1.2, [1, 1, 1]);
    expect(irradiance(out, w, h, d)).toBeCloseTo(4, 1);
    // and on the flat ground by the sine of its height
    expect(irradiance(out, w, h, [0, 1, 0])).toBeCloseTo(4 * d[1], 1);
  });

  it('scales the sky and adds no sun at zero intensity', () => {
    const out = sunSky(flatSky(16, 8, 0.5), [0, 1, 0], 0, 0.5);
    expect(Math.max(...out.filter((_, i) => i % 4 === 0))).toBeCloseTo(0.25);
  });

  it('paints the sun across the seam of the map', () => {
    const w = 512, h = 256;
    // straight toward -x: u = 0 and u = 1 meet there
    const out = sunSky(flatSky(w, h, 0), [-1, 0.3, 0], 4, 1, 1.5, [1, 1, 1]);
    const row = Math.floor((Math.asin(0.3 / Math.hypot(1, 0.3)) / Math.PI + 0.5) * h);
    expect(out[(row * w + 0) * 4]).toBeGreaterThan(0);
    expect(out[(row * w + w - 1) * 4]).toBeGreaterThan(0);
  });
});

describe('the traced shapes', () => {
  const std = () => new THREE.MeshStandardMaterial();

  it('takes lit solid meshes and the photo ground, not the sky, shade layers or overlays', () => {
    const g = new THREE.PlaneGeometry(1, 1);
    expect(isTraced(new THREE.Mesh(g, std()))).toBe(true);
    expect(isTraced(new THREE.Mesh(g, new THREE.MeshBasicMaterial()))).toBe(false);
    expect(isTraced(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ transparent: true })))).toBe(false);
    const photo = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    photo.userData.bhPhoto = true;
    expect(isTraced(photo)).toBe(true);
    const shade = new THREE.Mesh(g, std());
    shade.userData.bhShade = true;
    expect(isTraced(shade)).toBe(false);
  });

  it('writes meshes out in world space and leaves hidden ones out', () => {
    const root = new THREE.Group();
    const a = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), std());
    a.position.set(10, 0, 0);
    const hidden = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), std());
    hidden.visible = false;
    root.add(a, hidden);
    const { geometry, triangles } = tracedGeometry(root);
    expect(triangles).toBe(12);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.min.x).toBeCloseTo(9.5);
    expect(geometry.boundingBox!.max.x).toBeCloseTo(10.5);
    expect(geometry.attributes.normal.count).toBe(geometry.attributes.position.count);
  });

  it('writes instanced copies out one by one, near the lot only', () => {
    const root = new THREE.Group();
    // plan metres inside a group turned to three.js axes, as the live scene
    root.rotation.x = -Math.PI / 2;
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), std(), 3);
    inst.setMatrixAt(0, new THREE.Matrix4().makeTranslation(5, 0, 0));
    inst.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 20, 0));
    inst.setMatrixAt(2, new THREE.Matrix4().makeTranslation(900, 0, 0));
    root.add(inst);
    const { geometry, triangles } = tracedGeometry(root, 170);
    expect(triangles).toBe(24);
    geometry.computeBoundingBox();
    // plan y = 20 (north) is three.js z = -20
    expect(geometry.boundingBox!.min.z).toBeCloseTo(-20.5);
    expect(geometry.boundingBox!.max.x).toBeCloseTo(5.5);
    const idx = geometry.index!;
    expect(Math.max(...(idx.array as unknown as number[]))).toBe(geometry.attributes.position.count - 1);
  });
});
