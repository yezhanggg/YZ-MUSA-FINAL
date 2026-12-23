// The photoreal pass's sky and shapes (photoreal.ts): the sun painted into the sky map carries a directional light's
// energy, and the traced shapes are the lit, solid meshes of the scene with instanced copies written out, each
// vertex with its surface's colour. Also the exposure, the low sun's colour, the tint's shifts and the patch that
// gives a live material its colour-only and shine-only faces.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  exposureFor,
  GREY,
  groundLight,
  halton,
  isTraced,
  PASS,
  patchFragment,
  patchMaterial,
  patchMaterials,
  proxyColour,
  resampleSky,
  skyAmbient,
  skyData,
  sunSky,
  sunTint,
  tent,
  texelDir,
  TINT_MAX,
  TINT_MIN,
  tracedGeometry,
  type SkyData,
} from './photoreal';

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

describe('the traced shapes\' colours', () => {
  it('is grey at every vertex without colours, alpha 1', () => {
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial()));
    const c = tracedGeometry(root).geometry.attributes.color;
    expect(c.itemSize).toBe(4);
    for (let i = 0; i < c.count; i++) {
      expect(c.getX(i)).toBeCloseTo(GREY);
      expect(c.getW(i)).toBe(1);
    }
  });

  it('takes the material colour times the vertex colour, held off black and white', () => {
    const g = new THREE.PlaneGeometry(1, 1);
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array([1, 1, 1, 0.5, 0.5, 0.5, 0, 0, 0, 1, 0.2, 0.1]), 3));
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true }));
    mesh.material.color.setRGB(0.8, 0.8, 0.8);
    const root = new THREE.Group();
    root.add(mesh);
    const c = tracedGeometry(root, 170, proxyColour).geometry.attributes.color;
    expect(c.getX(0)).toBeCloseTo(0.8);
    expect(c.getX(1)).toBeCloseTo(0.4);
    expect(c.getX(2)).toBeCloseTo(TINT_MIN);
    expect(c.getY(3)).toBeCloseTo(0.16);
    // without vertexColors on the material the attribute is not read
    const plain = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
    plain.material.color.setRGB(2, 0.5, 0.01);
    const out = new Float32Array(4);
    proxyColour(plain)(0, out, 0);
    expect(Array.from(out.slice(0, 3)).map((v) => +v.toFixed(3))).toEqual([TINT_MAX, 0.5, TINT_MIN]);
  });

  it('darkens a house window (mostly pane) and averages a wall\'s two colours', () => {
    const g = new THREE.PlaneGeometry(1, 1);
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(12).fill(0.8), 3));
    const glass = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true }));
    glass.name = 'house-glass';
    const out = new Float32Array(4);
    proxyColour(glass)(0, out, 0);
    expect(out[0]).toBeCloseTo(0.36);
    const wg = g.clone();
    wg.setAttribute('wallCol2', new THREE.BufferAttribute(new Float32Array(12).fill(0.2), 3));
    proxyColour(new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ vertexColors: true })))(0, out, 0);
    expect(out[0]).toBeCloseTo(0.5);
  });

  it('gives the photo ground its base colour when the photo cannot be read', () => {
    const mat = new THREE.MeshBasicMaterial();
    mat.userData.bhBase = new THREE.Color(0.3, 0.2, 0.1);
    const photo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    photo.userData.bhPhoto = true;
    const out = new Float32Array(4);
    proxyColour(photo)(0, out, 0);
    expect(Array.from(out.slice(0, 3)).map((v) => +v.toFixed(3))).toEqual([0.3, 0.2, 0.1]);
  });
});

describe('exposure and the low sun', () => {
  it('measures a uniform sky as its radiance', () => {
    expect(skyAmbient(flatSky(256, 128, 0.7))).toBeCloseTo(0.7, 2);
    // only the upper half counts
    const s = flatSky(64, 32, 0);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 64; x++) s.data.set([9, 9, 9, 1], (y * 64 + x) * 4);
    expect(skyAmbient(s)).toBeCloseTo(0);
  });

  it('adds the sun by its height to the sky', () => {
    expect(groundLight(Math.PI, 0.5, 0.2)).toBeCloseTo(0.7);
    expect(groundLight(4, -0.2, 0.2)).toBeCloseTo(0.2);
  });

  it('opens up as the light drops, part of the way, and hardly closes down', () => {
    expect(exposureFor(1, 1)).toBe(1);
    const dusk = exposureFor(1, 0.2);
    expect(dusk).toBeGreaterThan(2);
    expect(dusk).toBeLessThan(5);
    // dusk stays darker than noon after the exposure
    expect(0.2 * dusk).toBeLessThan(1);
    expect(exposureFor(1, 1e-6)).toBe(5);
    expect(exposureFor(1, 10)).toBe(0.85);
    expect(exposureFor(0, 1)).toBe(1);
  });

  it('warms the sun toward the horizon at the same brightness', () => {
    const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const day = sunTint(Math.sin((35 * Math.PI) / 180));
    expect(day.map((v) => +v.toFixed(3))).toEqual([1, 0.965, 0.918]);
    const low = sunTint(Math.sin((3 * Math.PI) / 180));
    expect(low[0] / low[2]).toBeGreaterThan(2.5);
    expect(lum(low)).toBeCloseTo(lum(day), 5);
  });
});

describe('the tint\'s shifts', () => {
  it('follows the tracer\'s tent: within a pixel to each side, mean 0', () => {
    expect(tent(0)).toBeCloseTo(-1);
    expect(tent(0.5)).toBeCloseTo(0);
    expect(tent(1)).toBeCloseTo(1);
    let sum = 0;
    for (let i = 1; i <= 64; i++) {
      const v = tent(halton(i, 2));
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
      sum += v;
    }
    expect(Math.abs(sum / 64)).toBeLessThan(0.05);
  });

  it('counts Halton terms', () => {
    expect([1, 2, 3, 4].map((i) => halton(i, 2))).toEqual([0.5, 0.25, 0.75, 0.125]);
    expect(halton(1, 3)).toBeCloseTo(1 / 3);
  });
});

describe('the live materials\' extra faces', () => {
  const FRAG = ['#include <common>', 'void main() {', '#include <normal_fragment_maps>', 'vec3 totalSpecular = vec3( 0.0 );', '#include <opaque_fragment>', '}'].join('\n');

  it('adds the uniforms, the relief and the two outputs once', () => {
    const out = patchFragment(FRAG);
    expect(out).toContain('uniform float bhMode;');
    expect(out.indexOf('USE_NORMALMAP')).toBeGreaterThan(out.indexOf('#include <normal_fragment_maps>'));
    expect(out.indexOf('outgoingLight = bhMode')).toBeLessThan(out.indexOf('#include <opaque_fragment>'));
    expect(out.indexOf('gl_FragColor.a')).toBeGreaterThan(out.indexOf('#include <opaque_fragment>'));
    expect(patchFragment(out)).toBe(out);
  });

  it('leaves a shader it does not know alone', () => {
    const basic = 'void main() {\n#include <opaque_fragment>\n}';
    expect(patchFragment(basic)).toBe(basic);
  });

  it('patches lit materials once, keeps their own hook and gives a new program key', () => {
    let ran = 0;
    const m = new THREE.MeshStandardMaterial();
    m.onBeforeCompile = () => void ran++;
    m.customProgramCacheKey = () => 'mine';
    const v = m.version;
    expect(patchMaterial(m)).toBe(true);
    expect(patchMaterial(m)).toBe(false);
    expect(m.version).toBeGreaterThan(v);
    expect(m.customProgramCacheKey()).toBe('mine|bh-photoreal-2');
    const sh = { uniforms: {} as Record<string, unknown>, fragmentShader: FRAG, vertexShader: '' };
    m.onBeforeCompile(sh as never, null as never);
    expect(ran).toBe(1);
    expect(sh.uniforms.bhMode).toBe(PASS.bhMode);
    expect(sh.fragmentShader).toContain('bhMode');
    expect(patchMaterial(new THREE.MeshBasicMaterial())).toBe(false);
  });

  it('keeps two materials with different default hooks apart', () => {
    const a = new THREE.MeshStandardMaterial(), b = new THREE.MeshStandardMaterial();
    b.onBeforeCompile = (sh) => void (sh.fragmentShader += '// b');
    patchMaterial(a);
    patchMaterial(b);
    expect(a.customProgramCacheKey()).not.toBe(b.customProgramCacheKey());
  });

  it('finds every lit material under a root', () => {
    const root = new THREE.Group();
    const g = new THREE.PlaneGeometry(1, 1);
    const shared = new THREE.MeshStandardMaterial();
    root.add(new THREE.Mesh(g, shared), new THREE.Mesh(g, shared), new THREE.Mesh(g, [new THREE.MeshStandardMaterial(), new THREE.MeshBasicMaterial()]));
    expect(patchMaterials(root)).toBe(2);
    expect(patchMaterials(root)).toBe(0);
  });

  it('is off in the live view', () => {
    expect(PASS.bhMode.value).toBe(0);
  });
});
