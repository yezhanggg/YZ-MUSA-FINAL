// The aerial photo of the full-screen 3D view as the stills' photo material (tools/blender/render_lot.py,
// photo_material): two touches over the flown photo, both in the fragment shader of its (unlit) material.
//   De-purple, everywhere: the leaf-off PEMA photo has a magenta cast in its shadows; pulled out there only.
//   Winter ground, in the lot and a 15 m band around it: matted dry grass, tan leaf litter and grey-brown soil at
//   the 1-3 m scale, over a base colour that is the photo's own local average (a 16-pixel box mean of the z20
//   mosaic, about 1.8 m), on unpaved ground only (a bright average reads as paving). The band comes from a mask
//   texture of the lot polygon (1 inside, a smooth fall to 0 at 15 m out), so the photo shows through beyond.
//   Everywhere on the inner photo: fine grain, leaf-litter speckle and a little sun-side relief on dark unpaved
//   ground, the detail an 11 cm photo cannot hold when seen at 1-2 cm a pixel.
// Fine procedural detail fades to its mean where a pixel covers more than its feature size (no shimmer).
import * as THREE from 'three';
import type { P2 } from './ground';

/** Width of the band around the lot (m), as the stills' lot_band. */
export const BAND_M = 15;

export interface BandMask {
  data: Uint8Array;
  w: number;
  h: number;
  /** Plan bounds of the texture (m): the outer edges of its first and last pixels. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Point in ring (even-odd), plan metres. */
function inside(x: number, y: number, ring: P2[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi) c = !c;
  }
  return c;
}

function distToRing(x: number, y: number, ring: P2[]): number {
  let d = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1e-12)));
    d = Math.min(d, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
  }
  return d;
}

/**
 * The lot band as an 8-bit mask over the lot's box plus `width` (+1 m) on every side, `res` metres a pixel, row 0
 * at the south: 255 inside any ring, outside a smoothstep from 255 at the line to 0 at `width` out (as lot_band).
 */
export function bandMask(rings: P2[][], width = BAND_M, res = 0.25): BandMask | null {
  const pts = rings.flat();
  if (pts.length < 3) return null;
  const pad = width + 1;
  const x0 = Math.min(...pts.map((p) => p[0])) - pad, x1 = Math.max(...pts.map((p) => p[0])) + pad;
  const y0 = Math.min(...pts.map((p) => p[1])) - pad, y1 = Math.max(...pts.map((p) => p[1])) + pad;
  const w = Math.max(2, Math.ceil((x1 - x0) / res)), h = Math.max(2, Math.ceil((y1 - y0) / res));
  const data = new Uint8Array(w * h);
  const ok = rings.filter((r) => r.length >= 3);
  for (let j = 0; j < h; j++) {
    const y = y0 + (j + 0.5) * ((y1 - y0) / h);
    for (let i = 0; i < w; i++) {
      const x = x0 + (i + 0.5) * ((x1 - x0) / w);
      let v: number;
      if (ok.some((r) => inside(x, y, r))) v = 1;
      else {
        const s = Math.max(0, 1 - Math.min(...ok.map((r) => distToRing(x, y, r))) / width);
        v = s * s * (3 - 2 * s);
      }
      data[j * w + i] = Math.round(v * 255);
    }
  }
  return { data, w, h, x0, y0, x1, y1 };
}

/** Box mean of RGBA pixels over k x k blocks (the stills' avg image): RGBA out, ceil(w / k) x ceil(h / k). */
export function boxAverage(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, k: number): { data: Uint8ClampedArray<ArrayBuffer>; w: number; h: number } {
  const ow = Math.ceil(w / k), oh = Math.ceil(h / k);
  const sum = new Float64Array(ow * oh * 3), cnt = new Float64Array(ow * oh);
  for (let y = 0; y < h; y++) {
    const oy = Math.floor(y / k) * ow;
    for (let x = 0; x < w; x++) {
      const o = oy + Math.floor(x / k), i = (y * w + x) * 4;
      sum[o * 3] += rgba[i];
      sum[o * 3 + 1] += rgba[i + 1];
      sum[o * 3 + 2] += rgba[i + 2];
      cnt[o]++;
    }
  }
  const data = new Uint8ClampedArray(ow * oh * 4);
  for (let o = 0; o < ow * oh; o++) {
    data[o * 4] = sum[o * 3] / cnt[o];
    data[o * 4 + 1] = sum[o * 3 + 1] / cnt[o];
    data[o * 4 + 2] = sum[o * 3 + 2] / cnt[o];
    data[o * 4 + 3] = 255;
  }
  return { data, w: ow, h: oh };
}

/** The box mean of a mosaic canvas as a texture laid like the photo (same uv). Null when the canvas cannot be read. */
export function averageTexture(canvas: HTMLCanvasElement | OffscreenCanvas, k = 16): THREE.Texture | null {
  let src: ImageData;
  try {
    src = (canvas.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, canvas.width, canvas.height);
  } catch {
    return null;
  }
  const a = boxAverage(src.data, canvas.width, canvas.height, k);
  const c = document.createElement('canvas');
  c.width = a.w;
  c.height = a.h;
  c.getContext('2d')!.putImageData(new ImageData(a.data, a.w, a.h), 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export function bandTexture(m: BandMask): THREE.DataTexture {
  const t = new THREE.DataTexture(m.data, m.w, m.h, THREE.RedFormat, THREE.UnsignedByteType);
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

const EMPTY_BAND = () => bandTexture({ data: new Uint8Array(4), w: 2, h: 2, x0: 0, y0: 0, x1: 1, y1: 1 });

// ------------------------------------------------------------------ shader

const NOISE = /* glsl */ `
varying vec2 vPlan;
float bhHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float bhValue(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(bhHash(i), bhHash(i + vec2(1, 0)), u.x), mix(bhHash(i + vec2(0, 1)), bhHash(i + vec2(1, 1)), u.x), u.y);
}
// Blender-like noise: fractal value noise around 0.5; octaves fade out where a pixel covers them (fp: pixel size, m).
float bhNoise(vec2 p, float scale, int oct, float rough, float fp) {
  float a = 1.0, s = 0.0, n = 0.0, f = scale;
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    float k = 1.0 - smoothstep(0.25, 0.7, fp * f);
    s += a * mix(0.5, bhValue(p * f + float(i) * 17.31), k);
    n += a;
    a *= rough;
    f *= 2.0;
  }
  return 0.5 + (s / n - 0.5) * 1.25;
}
// Cells (the stills' Voronoi leaves): a random value per cell, faded to 'under' when the cells are under a pixel.
float bhCells(vec2 p, float scale, float fp, float under, float fade) {
  vec2 q = p * scale, i = floor(q), f = fract(q);
  float best = 9.0, val = 0.5;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 o = vec2(bhHash(i + g), bhHash(i + g + 71.7));
    float d = length(g + o - f);
    if (d < best) { best = d; val = bhHash(i + g + 13.1); }
  }
  return mix(val, under, smoothstep(0.4 * fade, fade, fp * scale));
}
vec3 bhLin(vec3 s) { return pow(s, vec3(2.2)); }
`;

const DEPURPLE = /* glsl */ `
  {
    vec3 c = diffuseColor.rgb;
    float mag = max((c.r + c.b) * 0.5 - c.g, 0.0);
    float l0 = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float sh = (1.0 - smoothstep(0.03, 0.2, l0)) * mag;
    diffuseColor.rgb = max(c + vec3(-0.35, 0.55, -0.6) * sh, 0.0);
  }
`;

const WINTER = /* glsl */ `
  #ifdef USE_MAP
  {
    float fp = max(max(length(dFdx(vPlan)), length(dFdy(vPlan))), 1e-4);
    vec3 c = diffuseColor.rgb;
    // fine grain the photo cannot hold (the stills' detail texture), a small multiplier around 1
    float grain = smoothstep(0.3, 0.7, bhNoise(vPlan, 9.0, 3, 0.65, fp) * 0.6 + bhNoise(vPlan, 38.0, 2, 0.6, fp) * 0.4);
    c *= mix(0.86, 1.12, grain);
    // leaf litter at the 3-5 cm scale on dark unpaved ground (the stills' Voronoi speckle), and a little relief
    // lit from the sun's side (south-west) so the 11 cm photo does not read as a flat smear close up; both fade to
    // nothing where a pixel covers them
    float dark = 1.0 - smoothstep(0.12, 0.25, dot(c, vec3(0.2126, 0.7152, 0.0722)));
    float lc = bhCells(vPlan, 24.0, fp, 0.5, 1.8);
    c *= mix(vec3(1.0), mix(vec3(0.82, 0.82, 0.85), vec3(1.16, 1.12, 1.02), lc), dark);
    vec2 toSun = vec2(-0.7071, -0.7071) * 0.012;
    float rel = bhNoise(vPlan + toSun, 26.0, 2, 0.6, fp) - bhNoise(vPlan, 26.0, 2, 0.6, fp);
    c *= 1.0 + clamp(rel * 4.0, -0.12, 0.12) * dark;
    vec2 bq = (vPlan - bandBox.xy) / (bandBox.zw - bandBox.xy);
    float band = texture2D(bandMap, bq).r;
    if (band > 0.0) {
      vec3 acol = texture2D(avgMap, vMapUv).rgb;
      float paved = smoothstep(0.14, 0.24, dot(acol, vec3(0.2126, 0.7152, 0.0722)));
      // leaf litter: a colour per small cell, kept down to about a pixel (the stills' fine speckle); past that, faint
      // clumps a few times larger
      float lv = bhCells(vPlan, 22.0, fp, mix(0.5, bhCells(vPlan + 7.7, 6.0, fp, 0.5, 0.9), 0.2), 1.8);
      vec3 litter = lv < 0.3 ? mix(vec3(0.5, 0.42, 0.34), vec3(0.85, 0.82, 0.66), lv / 0.3)
        : lv < 0.55 ? mix(vec3(0.85, 0.82, 0.66), vec3(1.15, 1.0, 0.78), (lv - 0.3) / 0.25)
        : lv < 0.8 ? mix(vec3(1.15, 1.0, 0.78), vec3(0.95, 0.95, 0.85), (lv - 0.55) / 0.25)
        : mix(vec3(0.95, 0.95, 0.85), vec3(1.45, 1.25, 0.9), (lv - 0.8) / 0.2);
      // matted straw: streaks along one direction
      vec2 sp = mat2(0.825, 0.565, -0.565, 0.825) * (vPlan * vec2(1.0, 7.0));
      vec3 straw = mix(vec3(0.7, 0.72, 0.6), vec3(1.35, 1.3, 1.0), smoothstep(0.3, 0.7, bhNoise(sp, 28.0, 4, 0.6, fp * 4.0)));
      float grassy = smoothstep(0.42, 0.62, bhNoise(vPlan, 0.6, 3, 0.5, fp));
      vec3 pattern = mix(litter, straw, grassy);
      // base: the photo's local average lifted toward dry winter tones (olive-grey, tan, grey-brown soil)
      float pn = bhNoise(vPlan + 31.0, 0.45, 4, 0.55, fp);
      vec3 tone = pn < 0.5 ? mix(bhLin(vec3(0.424, 0.380, 0.322)), bhLin(vec3(0.486, 0.482, 0.384)), smoothstep(0.3, 0.5, pn))
        : mix(bhLin(vec3(0.486, 0.482, 0.384)), bhLin(vec3(0.639, 0.569, 0.435)), smoothstep(0.5, 0.7, pn));
      vec3 winter = mix(acol, tone, 0.55) * pattern;
      // the photo's own detail kept under the winter tones (trunks, their shadows, paths): the photo over its local
      // average, square root, held to 0.6-1.5 (as the stills); without it the band is a flat brown mush
      float detail = clamp(sqrt(dot(c, vec3(0.2126, 0.7152, 0.0722)) / max(dot(acol, vec3(0.2126, 0.7152, 0.0722)), 0.005)), 0.6, 1.5);
      winter *= detail;
      winter = mix(vec3(dot(winter, vec3(0.2126, 0.7152, 0.0722))), winter, 0.72);
      c = mix(c, winter, band * (1.0 - paved) * winterAmount);
    }
    diffuseColor.rgb = c;
  }
  #endif
`;

export interface PhotoLook {
  material: THREE.MeshBasicMaterial;
  /** Lay the winter ground: the lot band mask and the photo's box mean (null: de-purple only). */
  setWinter(band: BandMask | null, avg: THREE.Texture | null): void;
  dispose(): void;
}

/**
 * The photo's unlit material with the stills' touches: de-purple always; with `winter`, the lot band (setWinter).
 * The scene's group keeps plan metres in `position`, so the shader reads plan x, y from it.
 */
export function photoLook(fallback: string, winter: boolean): PhotoLook {
  const material = new THREE.MeshBasicMaterial({ color: fallback });
  const own = { band: EMPTY_BAND(), avg: null as THREE.Texture | null };
  const uniforms = {
    bandMap: { value: own.band as THREE.Texture },
    bandBox: { value: new THREE.Vector4(0, 0, 1, 1) },
    avgMap: { value: null as THREE.Texture | null },
    winterAmount: { value: 0 },
  };
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPlan;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlan = position.xy;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE}\nuniform sampler2D bandMap;\nuniform vec4 bandBox;\nuniform sampler2D avgMap;\nuniform float winterAmount;`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${DEPURPLE}${winter ? WINTER : ''}`);
  };
  material.customProgramCacheKey = () => (winter ? 'bh-photo-winter' : 'bh-photo');
  return {
    material,
    setWinter(band, avg) {
      own.band.dispose();
      own.band = band ? bandTexture(band) : EMPTY_BAND();
      uniforms.bandMap.value = own.band;
      if (band) uniforms.bandBox.value.set(band.x0, band.y0, band.x1, band.y1);
      uniforms.avgMap.value = avg;
      uniforms.winterAmount.value = band && avg ? 0.68 : 0;
    },
    dispose() {
      own.band.dispose();
      material.dispose();
    },
  };
}
