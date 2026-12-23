// Photoreal light for the live 3D view, traced in the browser (three-gpu-pathtracer, WebGL 2). No server.
//
// The live scene keeps its detail: procedural brick, shingles and windows, the aerial photo, the winter ground. Those
// are shader work a path tracer cannot read. So the picture is made of three parts, joined per pixel:
//   colour  the live scene drawn once under a flat white light (what each surface is, no sun, no shade)
//   light   a path traced render of the same shapes, matte, each in its surface's plain colour (the wall's paint,
//           the roof's tone, the photo's ground), lit by the sky map with the sun in it as a small disc: soft
//           shadows, skylight, and light bouncing off the walls and the ground in their own colours. Divided by
//           the shape's plain colour (the tint) it is the light that falls on the surface.
//   shine   the live scene drawn once more for what matte shapes cannot carry: the sky and the sun mirrored in
//           glass, metal roofs and paint, and the glow of lit windows at dusk
// Picture = (colour x light / tint + shine) x exposure, hazed with distance, over the sky dome, then a camera's
// finish (FINISH_FRAG): the glare round what is brighter than white (the sun, its glints in glass and metal, lit
// windows), the live view's lift, a little more light in the deepest shade, Khronos PBR Neutral, a slight darkening
// toward the corners, fine grain and sRGB. Direct light is exact. Bounced light takes each surface's plain colour,
// not its pattern.
//
// Relief that lives in a normal map (board and batten, roof seams) is not in the traced shapes. The colour pass
// carries it: each such surface's colour is scaled by how much its bumps would change the light it gets (the sun
// through the live shadow map, plus the sky).
//
// The light is traced only while the camera rests: a move shows the live view again and the trace starts over.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { WebGLPathTracer } from 'three-gpu-pathtracer';

/** The colour of a traced shape nothing is known about (linear): about the mean of ground, walls and roofs. */
export const GREY = 0.36;
/** Angular radius of the traced sun (degrees). The real one is 0.27; a little wider softens the shadows' edges. */
export const SUN_RADIUS_DEG = 0.55;
/** Size of the traced sky map. A texel is 0.176 degrees, so the sun is about 30 texels. */
export const ENV_W = 2048;
export const ENV_H = 1024;
/** Samples per pixel when the picture is called done. */
export const MAX_SAMPLES = 96;
/** The trace goes on quietly to this many samples while the view rests (cleaner soft shadows and bounced light). */
export const REFINE_SAMPLES = 256;
/** Trees farther than this from the lot (m) are left out of the traced shapes. */
export const TREE_RADIUS = 170;
/** How much the deepest shade is brightened before the tone map (0.3: by 30 %, fading out by mid-shade). */
export const SHADOW_LIFT = 0.3;
/** The lens (linear light, before the tone map): what is brighter than GLARE_FROM spreads round itself. */
export const GLARE_FROM = 1.15;
export const GLARE = 0.085;
/** Corners darker by this share, and the grain's size (display values, 0 to 1). */
export const VIGNETTE = 0.14;
export const GRAIN = 0.018;
/** Sizes of the glare's blurred copies of the picture: a half, a quarter, an eighth and a sixteenth of it. */
const GLARE_LEVELS = 4;

// ------------------------------------------------------------------ exposure

const LUM = [0.2126, 0.7152, 0.0722];

/**
 * The sky's light on open flat ground, as a share of a white surface: (1 / pi) x the sky's radiance over the upper
 * half, weighted by the cosine to straight up. A uniform sky of radiance 1 gives 1.
 */
export function skyAmbient(sky: SkyData): number {
  const { width: w, height: h, data } = sky;
  const cell = (2 * Math.PI / w) * (Math.PI / h);
  let sum = 0;
  for (let y = Math.floor(h / 2); y < h; y++) {
    const lat = ((y + 0.5) / h - 0.5) * Math.PI;
    const k = cell * Math.cos(lat) * Math.sin(lat);
    let row = 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      row += data[i] * LUM[0] + data[i + 1] * LUM[1] + data[i + 2] * LUM[2];
    }
    sum += row * k;
  }
  return sum / Math.PI;
}

/** Light on open flat ground as a share of a white surface: the sun (three.js intensity, height dirY) and the sky. */
export function groundLight(intensity: number, dirY: number, ambient: number): number {
  return (Math.max(0, intensity) * Math.max(0, dirY)) / Math.PI + Math.max(0, ambient);
}

/**
 * How much brighter the picture is made when the light is lower than the default sun's (a camera opening up at
 * dusk): part of the way, so dusk still reads as dusk. Never much darker than the default.
 */
export function exposureFor(refLight: number, light: number): number {
  if (!(refLight > 0) || !(light > 0)) return 1;
  return Math.min(5, Math.max(0.85, Math.pow(refLight / light, 0.6)));
}

// ------------------------------------------------------------------ the sky with the sun in it

/** A sky map as plain floats, bottom row first (v = 0 is straight down), RGBA. */
export interface SkyData {
  width: number;
  height: number;
  data: Float32Array;
}

/** Read an equirect HDR texture (half or full float, flipped or not) into floats, bottom row first. */
export function skyData(tex: THREE.Texture): SkyData {
  const img = tex.image as { width: number; height: number; data: Uint16Array | Float32Array };
  const { width, height, data } = img;
  const half = tex.type === THREE.HalfFloatType;
  const out = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = tex.flipY ? height - 1 - y : y;
    for (let x = 0; x < width * 4; x++) {
      const v = data[sy * width * 4 + x];
      out[y * width * 4 + x] = half ? THREE.DataUtils.fromHalfFloat(v) : v;
    }
  }
  return { width, height, data: out };
}

/** The sky resampled to w x h (bilinear, wrapping around the horizon). */
export function resampleSky(src: SkyData, w: number, h: number): SkyData {
  const out = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(src.height - 1, Math.max(0, ((y + 0.5) / h) * src.height - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(src.height - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = ((x + 0.5) / w) * src.width - 0.5;
      const xf = Math.floor(fx), tx = fx - xf;
      const x0 = ((xf % src.width) + src.width) % src.width, x1 = (x0 + 1) % src.width;
      const a = (y0 * src.width + x0) * 4, b = (y0 * src.width + x1) * 4, c = (y1 * src.width + x0) * 4, d = (y1 * src.width + x1) * 4;
      const o = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) {
        const top = src.data[a + k] * (1 - tx) + src.data[b + k] * tx;
        const bot = src.data[c + k] * (1 - tx) + src.data[d + k] * tx;
        out[o + k] = top * (1 - ty) + bot * ty;
      }
      out[o + 3] = 1;
    }
  }
  return { width: w, height: h, data: out };
}

/** Unit direction of a texel's middle (three.js equirect: u from atan(z, x), v from asin(y)). */
export function texelDir(x: number, y: number, w: number, h: number): [number, number, number] {
  const lon = ((x + 0.5) / w - 0.5) * 2 * Math.PI;
  const lat = ((y + 0.5) / h - 0.5) * Math.PI;
  const c = Math.cos(lat);
  return [c * Math.cos(lon), Math.sin(lat), c * Math.sin(lon)];
}

/**
 * The sky scaled by `skyScale`, with the sun added as a disc toward `dir` (three.js axes). The disc's radiance is
 * set so that it lights a surface facing it exactly like a directional light of `intensity`: intensity = radiance x
 * the disc's solid angle (counted over the texels actually painted). Returns a new array.
 */
export function sunSky(sky: SkyData, dir: readonly number[], intensity: number, skyScale: number, radiusDeg = SUN_RADIUS_DEG, tint: readonly number[] = [1, 0.965, 0.918]): Float32Array {
  const { width: w, height: h } = sky;
  const out = new Float32Array(sky.data.length);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = sky.data[i] * skyScale;
    out[i + 1] = sky.data[i + 1] * skyScale;
    out[i + 2] = sky.data[i + 2] * skyScale;
    out[i + 3] = 1;
  }
  if (!(intensity > 0)) return out;
  const n = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const d = [dir[0] / n, dir[1] / n, dir[2] / n];
  const r = (radiusDeg * Math.PI) / 180;
  const cosR = Math.cos(r);
  const lat = Math.asin(Math.max(-1, Math.min(1, d[1])));
  const lon = Math.atan2(d[2], d[0]);
  const yc = (lat / Math.PI + 0.5) * h, xc = (lon / (2 * Math.PI) + 0.5) * w;
  const ry = Math.ceil((r / Math.PI) * h) + 1;
  const rx = Math.min(w / 2, Math.ceil((r / (2 * Math.PI) / Math.max(0.05, Math.cos(lat))) * w) + 1);
  const cell = (2 * Math.PI / w) * (Math.PI / h);
  const hits: number[] = [];
  let omega = 0;
  for (let y = Math.max(0, Math.floor(yc - ry)); y <= Math.min(h - 1, Math.ceil(yc + ry)); y++) {
    for (let k = Math.floor(xc - rx); k <= Math.ceil(xc + rx); k++) {
      const x = ((k % w) + w) % w;
      const t = texelDir(x, y, w, h);
      if (t[0] * d[0] + t[1] * d[1] + t[2] * d[2] < cosR) continue;
      hits.push((y * w + x) * 4);
      omega += cell * Math.cos(((y + 0.5) / h - 0.5) * Math.PI);
    }
  }
  if (!hits.length || !(omega > 0)) return out;
  const L = intensity / omega;
  for (const i of hits) {
    out[i] += L * tint[0];
    out[i + 1] += L * tint[1];
    out[i + 2] += L * tint[2];
  }
  return out;
}

/** The sun's colour by its height: the live view's warm white by day, toward orange as it nears the horizon, at
 * the same brightness (the height already dims it). `dirY`: the unit direction's up part. */
export function sunTint(dirY: number): [number, number, number] {
  const day = [1, 0.965, 0.918], low = [1, 0.6, 0.32];
  const el = (Math.asin(Math.max(-1, Math.min(1, dirY))) * 180) / Math.PI;
  const t = Math.min(1, Math.max(0, (el - 2) / 22));
  const k = t * t * (3 - 2 * t);
  const c = day.map((d, i) => low[i] + (d - low[i]) * k);
  const lum = (v: number[]) => v[0] * LUM[0] + v[1] * LUM[1] + v[2] * LUM[2];
  const s = lum(day) / lum(c);
  return [c[0] * s, c[1] * s, c[2] * s];
}

// ------------------------------------------------------------------ the traced shapes

/** Does the tracer take this mesh? Lit, solid surfaces and the photo ground; not the sky, shade layers or overlays. */
export function isTraced(m: THREE.Mesh): boolean {
  if (m.userData.bhSky || m.userData.bhShade) return false;
  if (m.userData.bhPhoto) return true;
  const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.Material & { isMeshStandardMaterial?: boolean };
  return !!mat && mat.visible !== false && !!mat.isMeshStandardMaterial && !mat.transparent;
}

/** Writes vertex i's colour (linear RGB) of one mesh into `out` at `o`. */
export type VertexColour = (i: number, out: Float32Array, o: number) => void;

/**
 * Every traced mesh under `root`, as one geometry in world space (positions, normals, colours, index). Instanced
 * meshes are written out copy by copy; copies farther than `treeRadius` from the world's origin (the lot) are left
 * out. `colourOf` gives each mesh its colours for the bounced light (proxyColour); without it every vertex is GREY.
 */
export function tracedGeometry(root: THREE.Object3D, treeRadius = TREE_RADIUS, colourOf?: (mesh: THREE.Mesh) => VertexColour | null): { geometry: THREE.BufferGeometry; triangles: number } {
  root.updateMatrixWorld(true);
  const parts: { mesh: THREE.Mesh; matrices: THREE.Matrix4[] }[] = [];
  const tmp = new THREE.Matrix4();
  let nVert = 0, nIdx = 0;
  root.traverseVisible((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry?.attributes.position || !isTraced(mesh)) return;
    const pos = mesh.geometry.attributes.position;
    const idx = mesh.geometry.index ? mesh.geometry.index.count : pos.count;
    const matrices: THREE.Matrix4[] = [];
    const inst = mesh as THREE.InstancedMesh;
    if (inst.isInstancedMesh) {
      for (let i = 0; i < inst.count; i++) {
        inst.getMatrixAt(i, tmp);
        const m = new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, tmp);
        if (Math.hypot(m.elements[12], m.elements[14]) <= treeRadius) matrices.push(m);
      }
    } else matrices.push(mesh.matrixWorld.clone());
    if (!matrices.length) return;
    parts.push({ mesh, matrices });
    nVert += pos.count * matrices.length;
    nIdx += idx * matrices.length;
  });

  const P = new Float32Array(nVert * 3), N = new Float32Array(nVert * 3), C = new Float32Array(nVert * 4).fill(GREY), I = new Uint32Array(nIdx);
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  let vo = 0, io = 0;
  for (const { mesh, matrices } of parts) {
    const g = mesh.geometry;
    const pos = g.attributes.position;
    let nor = g.attributes.normal as THREE.BufferAttribute | undefined;
    if (!nor) {
      const c = g.clone();
      c.computeVertexNormals();
      nor = c.attributes.normal as THREE.BufferAttribute;
    }
    const index = g.index;
    const count = index ? index.count : pos.count;
    const colour = colourOf ? colourOf(mesh) : null;
    for (const m of matrices) {
      nm.getNormalMatrix(m);
      for (let i = 0; i < pos.count; i++) {
        if (colour) colour(i, C, (vo + i) * 4);
        C[(vo + i) * 4 + 3] = 1;
        v.fromBufferAttribute(pos, i).applyMatrix4(m);
        P[(vo + i) * 3] = v.x;
        P[(vo + i) * 3 + 1] = v.y;
        P[(vo + i) * 3 + 2] = v.z;
        v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
        N[(vo + i) * 3] = v.x;
        N[(vo + i) * 3 + 1] = v.y;
        N[(vo + i) * 3 + 2] = v.z;
      }
      for (let i = 0; i < count; i++) I[io + i] = vo + (index ? index.getX(i) : i);
      vo += pos.count;
      io += count;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(C, 4));
  geometry.setIndex(new THREE.BufferAttribute(I, 1));
  return { geometry, triangles: nIdx / 3 };
}

// ------------------------------------------------------------------ the traced shapes' colours

/** The darkest and the lightest colour a traced shape takes (a black or a pure white surface would break the light's sums). */
export const TINT_MIN = 0.03;
export const TINT_MAX = 0.85;

const srgbToLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

/** An image texture's pixels at n x n, linear RGB (row 0 at the top), or null when it cannot be read. */
function readTexture(tex: THREE.Texture | null | undefined, n: number): Float32Array | null {
  const img = tex?.image as CanvasImageSource | undefined;
  if (!tex || !img || typeof document === 'undefined') return null;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, n, n);
    const d = ctx.getImageData(0, 0, n, n).data;
    const out = new Float32Array(n * n * 3);
    const lin = tex.colorSpace === THREE.SRGBColorSpace;
    for (let i = 0; i < n * n; i++) for (let k = 0; k < 3; k++) out[i * 3 + k] = lin ? srgbToLinear(d[i * 4 + k] / 255) : d[i * 4 + k] / 255;
    return out;
  } catch {
    return null;
  }
}

const means = new WeakMap<THREE.Texture, [number, number, number] | null>();

/** A colour map's mean (linear), read once per texture; null when it cannot be read. */
function mapMean(tex: THREE.Texture | null | undefined): [number, number, number] | null {
  if (!tex) return null;
  if (means.has(tex)) return means.get(tex)!;
  const px = readTexture(tex, 16);
  let mean: [number, number, number] | null = null;
  if (px) {
    mean = [0, 0, 0];
    for (let i = 0; i < px.length; i += 3) for (let k = 0; k < 3; k++) mean[k] += px[i + k] / (px.length / 3);
  }
  means.set(tex, mean);
  return mean;
}

/** How much of a house's window quad is dark pane and not light sash. */
const GLASS_SHARE = 0.45;
const PHOTO_N = 160;

/**
 * A mesh's colours for the bounced light: its material's colour times its map's mean and its vertex colours; the
 * photo ground read from the photo itself. Held between TINT_MIN and TINT_MAX. What the eye sees stays with the
 * colour pass; this only tints the light that leaves the surface for the next one.
 */
export function proxyColour(mesh: THREE.Mesh): VertexColour {
  const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
  const g = mesh.geometry;
  const clamp = (v: number) => Math.min(TINT_MAX, Math.max(TINT_MIN, v));
  if (mesh.userData.bhPhoto) {
    const px = readTexture(mat.map, PHOTO_N);
    const uv = g.attributes.uv as THREE.BufferAttribute | undefined;
    const base = (mat.userData.bhBase as THREE.Color | undefined) ?? new THREE.Color(GREY, GREY, GREY);
    if (!px || !uv) return (_i, out, o) => void (out[o] = clamp(base.r), out[o + 1] = clamp(base.g), out[o + 2] = clamp(base.b));
    return (i, out, o) => {
      const x = Math.min(PHOTO_N - 1, Math.max(0, Math.floor(uv.getX(i) * PHOTO_N)));
      const y = Math.min(PHOTO_N - 1, Math.max(0, Math.floor((1 - uv.getY(i)) * PHOTO_N)));
      const p = (y * PHOTO_N + x) * 3;
      out[o] = clamp(px[p]);
      out[o + 1] = clamp(px[p + 1]);
      out[o + 2] = clamp(px[p + 2]);
    };
  }
  const mean = mapMean(mat.map);
  const k = mesh.name === 'house-glass' ? GLASS_SHARE : 1;
  const base = [(mat.color?.r ?? 1) * (mean?.[0] ?? 1) * k, (mat.color?.g ?? 1) * (mean?.[1] ?? 1) * k, (mat.color?.b ?? 1) * (mean?.[2] ?? 1) * k];
  const vc = mat.vertexColors ? (g.attributes.color as THREE.BufferAttribute | undefined) : undefined;
  // a house wall's second colour (its upper storeys): half and half
  const vc2 = vc ? (g.attributes.wallCol2 as THREE.BufferAttribute | undefined) : undefined;
  if (!vc) return (_i, out, o) => void (out[o] = clamp(base[0]), out[o + 1] = clamp(base[1]), out[o + 2] = clamp(base[2]));
  return (i, out, o) => {
    let r = vc.getX(i), gr = vc.getY(i), b = vc.getZ(i);
    if (vc2) {
      r = (r + vc2.getX(i)) / 2;
      gr = (gr + vc2.getY(i)) / 2;
      b = (b + vc2.getZ(i)) / 2;
    }
    out[o] = clamp(base[0] * r);
    out[o + 1] = clamp(base[1] * gr);
    out[o + 2] = clamp(base[2] * b);
  };
}

// ------------------------------------------------------------------ the live materials' two extra faces

/**
 * Shared by every patched material. bhMode: 0 the live view (the patch does nothing), 1 the colour pass (the
 * surface's colour alone, with the relief of its normal map), 2 the shine pass (mirrored light and glow alone).
 * bhSunK, bhSkyK: the sun's and the sky's light on a white surface facing them (for the relief).
 */
export const PASS = { bhMode: { value: 0 }, bhSunK: { value: 0 }, bhSkyK: { value: 0 } };

const PATCH_PARS = /* glsl */ `uniform float bhMode;
uniform float bhSunK;
uniform float bhSkyK;`;

// After the normal map is read (or a pattern's own relief: houseLook.ts sets BH_RELIEF). The light a bumpy
// surface gets over the light its flat face gets: the sun (where the
// live shadow map lets it through) and a sky that favours the open side of the face and straight up.
const PATCH_RELIEF = /* glsl */ `
#if defined( USE_NORMALMAP ) || defined( BH_RELIEF )
if ( bhMode > 0.5 && bhMode < 1.5 ) {
  float bhVis = 1.0;
  vec3 bhL = vec3( 0.0, 1.0, 0.0 );
  #if NUM_DIR_LIGHTS > 0
    bhL = directionalLights[ 0 ].direction;
  #endif
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    DirectionalLightShadow bhS = directionalLightShadows[ 0 ];
    bhVis = receiveShadow ? getShadow( directionalShadowMap[ 0 ], bhS.shadowMapSize, bhS.shadowIntensity, bhS.shadowBias, bhS.shadowRadius, vDirectionalShadowCoord[ 0 ] ) : 1.0;
  #endif
  vec3 bhUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
  float bhA1 = bhSkyK * ( 0.5 + 0.2 * dot( normal, bhUp ) + 0.3 * dot( normal, nonPerturbedNormal ) );
  float bhA0 = bhSkyK * ( 0.8 + 0.2 * dot( nonPerturbedNormal, bhUp ) );
  float bhN1 = bhVis * bhSunK * max( dot( normal, bhL ), 0.0 ) + max( bhA1, 0.0 );
  float bhN0 = bhVis * bhSunK * max( dot( nonPerturbedNormal, bhL ), 0.0 ) + max( bhA0, 0.0 );
  diffuseColor.rgb *= clamp( bhN1 / max( bhN0, 1e-3 ), 0.4, 2.0 );
}
#endif`;

// Before the colour is written: the diffuse part alone, or the mirrored part and the glow alone.
const PATCH_OUT = /* glsl */ `
if ( bhMode > 0.5 ) outgoingLight = bhMode < 1.5 ? totalDiffuse : totalSpecular + totalEmissiveRadiance;`;

// After it: in the shine pass the alpha says how much of the pixel is glow (glow is not dimmed in a dark corner).
const PATCH_ALPHA = /* glsl */ `
if ( bhMode > 1.5 ) {
  float bhGlow = dot( totalEmissiveRadiance, vec3( 0.2126, 0.7152, 0.0722 ) );
  gl_FragColor.a = clamp( bhGlow / max( dot( outgoingLight, vec3( 0.2126, 0.7152, 0.0722 ) ), 1e-5 ), 0.0, 1.0 );
}`;

/** A standard material's fragment shader with the two extra faces. Anything else is returned as it came. */
export function patchFragment(src: string): string {
  const need = ['#include <common>', '#include <normal_fragment_maps>', '#include <opaque_fragment>', 'totalSpecular'];
  if (need.some((s) => !src.includes(s)) || src.includes('bhMode')) return src;
  return src
    .replace('#include <common>', `#include <common>\n${PATCH_PARS}`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${PATCH_RELIEF}`)
    .replace('#include <opaque_fragment>', `${PATCH_OUT}\n#include <opaque_fragment>\n${PATCH_ALPHA}`);
}

/** Give a lit material its two extra faces (once). It compiles again the next time it is drawn. */
export function patchMaterial(mat: THREE.Material): boolean {
  const m = mat as THREE.MeshStandardMaterial;
  if (!m.isMeshStandardMaterial || m.userData.bhPatched) return false;
  const before = m.onBeforeCompile;
  // the key it had: its own, or three's default (the text of its onBeforeCompile), read before that is replaced
  const own = Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey') ? m.customProgramCacheKey : null;
  const was = own ? null : m.customProgramCacheKey();
  m.onBeforeCompile = function (this: THREE.Material, sh, renderer) {
    before.call(this, sh, renderer);
    Object.assign(sh.uniforms, PASS);
    sh.fragmentShader = patchFragment(sh.fragmentShader);
  };
  m.customProgramCacheKey = function (this: THREE.Material) {
    return `${own ? own.call(this) : was}|bh-photoreal-2`;
  };
  m.userData.bhPatched = true;
  m.needsUpdate = true;
  return true;
}

/** Patch every lit material under `root`. Returns how many were new. */
export function patchMaterials(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material;
    if (!mat) return;
    for (const m of Array.isArray(mat) ? mat : [mat]) if (patchMaterial(m)) n++;
  });
  return n;
}

// ------------------------------------------------------------------ joining colour and light

const COPY_FRAG = /* glsl */ `
uniform sampler2D tMap;
uniform float weight;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(tMap, vUv) * weight;
}`;

/** The tracer's pixel filter (three-gpu-pathtracer tentFilter): a tent one pixel to each side. u in 0..1. */
export const tent = (u: number) => (u < 0.5 ? Math.sqrt(2 * u) - 1 : 1 - Math.sqrt(2 - 2 * u));
/** Term i of the Halton sequence in base b (0..1). */
export function halton(i: number, b: number): number {
  let f = 1, r = 0;
  for (let n = i; n > 0; n = Math.floor(n / b)) {
    f /= b;
    r += f * (n % b);
  }
  return r;
}
/** Draws of the traced shapes' colours summed into the tint, each shifted as the tracer shifts its rays. */
const TINT_DRAWS = 32;

// Khronos PBR Neutral (as three.js NeutralToneMapping).
const NEUTRAL_GLSL = /* glsl */ `vec3 neutral(vec3 color) {
  const float startCompression = 0.8 - 0.04;
  const float desaturation = 0.15;
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < startCompression) return color;
  float d = 1.0 - startCompression;
  float newPeak = 1.0 - d * d / (peak + d - startCompression);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}`;

const JOIN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

// The traced light is smaller than the screen, its colour is not multiplied by its cover, and early on it is noisy.
// It is read through a 5 x 5 filter weighted by distance, by cover (a plain filter would pull black in from the sky
// around every roof) and by likeness to the middle (so a shadow's edge stays an edge). The filter narrows as the
// samples add up: wide and forgiving at first, close to a plain bilinear read at the end.
const JOIN_FRAG = /* glsl */ `
uniform sampler2D tColour;
uniform sampler2D tDepth;
uniform sampler2D tShine;
uniform sampler2D tLight;
uniform sampler2D tTint;
uniform sampler2D tSky;
uniform vec2 lightSize;
uniform float grey;
uniform float samples;
uniform float exposure;
uniform float skyK;
uniform vec2 nearFar;
uniform vec3 fogColor;
uniform vec2 fogRange;
varying vec2 vUv;

float lumOf(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// The traced light over the traced shape's own colour there: the light that falls on the surface (alpha: cover).
vec4 tap(vec2 uv) {
  vec4 t = texture2D(tLight, uv);
  vec4 q = texture2D(tTint, uv);
  vec3 tint = q.a > 0.05 ? q.rgb / q.a : vec3(grey);
  return vec4(t.rgb / max(tint, vec3(0.02)), t.a);
}

vec4 lightAt(vec2 uv) {
  vec2 p = uv * lightSize - 0.5;
  vec2 f = fract(p);
  vec2 b = (floor(p) + 0.5) / lightSize;
  vec2 s = 1.0 / lightSize;
  vec4 a = tap(b);
  vec4 c = tap(b + vec2(s.x, 0.0));
  vec4 d = tap(b + vec2(0.0, s.y));
  vec4 e = tap(b + s);
  float wa = (1.0 - f.x) * (1.0 - f.y) * a.a, wc = f.x * (1.0 - f.y) * c.a, wd = (1.0 - f.x) * f.y * d.a, we = f.x * f.y * e.a;
  float w = wa + wc + wd + we;
  if (w < 1e-5) {
    // no traced surface under this pixel (a far tree, an overlay): the nearest light there is
    vec4 m = a.a > 0.0 ? a : c.a > 0.0 ? c : d.a > 0.0 ? d : e;
    return vec4(m.rgb, 0.0);
  }
  vec3 mid = (a.rgb * wa + c.rgb * wc + d.rgb * wd + e.rgb * we) / w;
  float noise = inversesqrt(max(samples, 1.0));
  float sigmaS = 0.75 + 4.0 * noise;
  float sigmaR = (0.05 + 1.6 * noise) * (lumOf(mid) + 0.01);
  vec3 sum = vec3(0.0);
  float ws = 0.0;
  for (int j = -2; j <= 3; j++) {
    for (int i = -2; i <= 3; i++) {
      vec2 o = vec2(float(i), float(j));
      vec4 t = tap(b + o * s);
      vec2 dp = o - f;
      float dl = lumOf(t.rgb) - lumOf(mid);
      float k = t.a * exp(-dot(dp, dp) / (2.0 * sigmaS * sigmaS)) * exp(-dl * dl / (2.0 * sigmaR * sigmaR));
      sum += t.rgb * k;
      ws += k;
    }
  }
  return ws > 1e-5 ? vec4(sum / ws, w) : vec4(mid, w);
}

void main() {
  // the colour is already multiplied by how much of the pixel the surface covers (col.a)
  vec4 col = texture2D(tColour, vUv);
  float cover = clamp(col.a, 0.0, 1.0);
  // (no sky read where a surface covers the pixel: nothing of it shows, and nothing odd in it can leak)
  vec3 sky = cover < 0.999 ? texture2D(tSky, vUv).rgb : vec3(0.0);
  vec4 light = lightAt(vUv);
  // where nothing was traced at all, a flat skylight keeps the surface readable
  vec3 l = light.a > 0.0 || dot(light.rgb, vec3(1.0)) > 0.0 ? light.rgb : vec3(0.33);
  vec3 surf = col.rgb * l;
  // mirrored light and glow. A mirror in a corner the sky hardly reaches shows a dark world, not the open sky.
  vec4 shine = texture2D(tShine, vUv);
  float open = clamp(lumOf(l) / max(skyK, 1e-4), 0.0, 1.0);
  // (a lit window is its own light: it takes only a little of the exposure, or it burns out to white at dusk)
  surf = surf * exposure + shine.rgb * mix((0.3 + 0.7 * sqrt(open)) * exposure, mix(1.0, exposure, 0.15), shine.a);
  // haze with distance, after the light (three.js linear fog on the view depth)
  float z = texture2D(tDepth, vUv).r * 2.0 - 1.0;
  float dist = 2.0 * nearFar.x * nearFar.y / (nearFar.y + nearFar.x - z * (nearFar.y - nearFar.x));
  surf = mix(surf, fogColor * cover, smoothstep(fogRange.x, fogRange.y, dist));
  // linear light: the finish (FINISH_FRAG) comes after
  gl_FragColor = vec4(max(sky * (1.0 - cover) + surf, 0.0), 1.0);
}`;

// The glare's blurred copies: each half the size of the one before, through a 13-tap filter (no blocks, no
// flicker from one bright pixel). The first keeps only what is brighter than white, held to a ceiling so the sun's
// disc does not flood the picture.
const DOWN_FRAG = /* glsl */ `
uniform sampler2D tMap;
uniform float first;
uniform float from;
varying vec2 vUv;
vec3 rd(vec2 o) {
  vec3 c = texture2D(tMap, vUv + o / vec2(textureSize(tMap, 0))).rgb;
  if (first < 0.5) return c;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return min(c, vec3(10.0)) * smoothstep(from, from + 0.7, l);
}
void main() {
  vec3 o = rd(vec2(0.0)) * 0.125;
  o += (rd(vec2(-2.0, -2.0)) + rd(vec2(2.0, -2.0)) + rd(vec2(-2.0, 2.0)) + rd(vec2(2.0, 2.0))) * 0.03125;
  o += (rd(vec2(0.0, -2.0)) + rd(vec2(-2.0, 0.0)) + rd(vec2(2.0, 0.0)) + rd(vec2(0.0, 2.0))) * 0.0625;
  o += (rd(vec2(-1.0, -1.0)) + rd(vec2(1.0, -1.0)) + rd(vec2(-1.0, 1.0)) + rd(vec2(1.0, 1.0))) * 0.125;
  gl_FragColor = vec4(o, 1.0);
}`;

// The camera's finish, to the screen.
const FINISH_FRAG = /* glsl */ `
uniform sampler2D tHdr;
uniform sampler2D tG0;
uniform sampler2D tG1;
uniform sampler2D tG2;
uniform sampler2D tG3;
uniform float opacity;
uniform float shadowLift;
uniform float glare;
uniform float vignette;
uniform float grain;
varying vec2 vUv;

NEUTRAL
vec3 soft(sampler2D t) {
  vec2 s = 1.0 / vec2(textureSize(t, 0));
  vec3 c = texture2D(t, vUv).rgb * 4.0;
  c += (texture2D(t, vUv + vec2(s.x, 0.0)).rgb + texture2D(t, vUv - vec2(s.x, 0.0)).rgb + texture2D(t, vUv + vec2(0.0, s.y)).rgb + texture2D(t, vUv - vec2(0.0, s.y)).rgb) * 2.0;
  c += texture2D(t, vUv + s).rgb + texture2D(t, vUv - s).rgb + texture2D(t, vUv + vec2(s.x, -s.y)).rgb + texture2D(t, vUv + vec2(-s.x, s.y)).rgb;
  return c / 16.0;
}
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  vec3 c = texture2D(tHdr, vUv).rgb;
  // glare: tight round the source, with a wide faint veil
  c += (soft(tG0) * 0.34 + soft(tG1) * 0.28 + soft(tG2) * 0.22 + soft(tG3) * 0.16) * glare * 4.0;
  // the live view's lift (LiveScene LIFT)
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float k = 0.16 * smoothstep(0.2, 0.45, lum) * (1.0 - smoothstep(0.6, 0.85, lum));
  // and the deep shade opened a little: traced shade is as dark as real shade (about a fifth of the sun), which a
  // screen shows as near black on dark roofs and brick
  k += shadowLift * (1.0 - smoothstep(0.0, 0.16, lum));
  c = max(mix(vec3(lum), c, 1.1), 0.0) * (1.0 + k);
  c = neutral(c);
  // the lens: a little darker toward the corners
  vec2 q = vUv - 0.5;
  c *= 1.0 - vignette * smoothstep(0.25, 0.75, dot(q, q) * 2.0);
  gl_FragColor = linearToOutputTexel(vec4(c, 1.0));
  // grain, finest in the mid-tones (after the screen's curve, as film or a sensor shows it)
  float g = hash(gl_FragCoord.xy) + hash(gl_FragCoord.yx + 17.0) - 1.0;
  float l2 = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  gl_FragColor.rgb = clamp(gl_FragColor.rgb + g * grain * (0.35 + 0.65 * (1.0 - abs(2.0 * l2 - 1.0))), 0.0, 1.0);
  gl_FragColor.a = opacity;
}`.replace('NEUTRAL', NEUTRAL_GLSL);

export interface PhotorealParts {
  /** The live lights, the sun first: all off for the colour pass, all but the sun off for the shine pass. */
  lights: THREE.Light[];
  /** The flat white light of the colour pass (intensity 0 outside it). */
  flat: THREE.AmbientLight;
}

/** The default sun the exposure is measured against (view.json). */
export interface RefSun {
  dirY: number;
  intensity: number;
  skyScale: number;
}

/** Can this renderer trace? (Float render targets.) */
export function canTrace(gl: THREE.WebGLRenderer): boolean {
  try {
    return gl.capabilities.isWebGL2 !== false && !!gl.extensions.get('EXT_color_buffer_float');
  } catch {
    return false;
  }
}

/** Everything the photoreal view owns on the GPU. Made once per live scene, disposed with it. */
export class Photoreal {
  readonly tracer: WebGLPathTracer;
  private scene = new THREE.Scene();
  private mesh: THREE.Mesh | null = null;
  // the traced shapes: matte, each vertex its surface's colour (proxyColour); the same colours drawn flat give the
  // tint the traced light is divided by, at the light's own size
  private material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide, vertexColors: true });
  private flatTint = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, vertexColors: true, toneMapped: false, fog: false });
  private tint: THREE.WebGLRenderTarget;
  private tintDraw: THREE.WebGLRenderTarget;
  private tintCam: THREE.PerspectiveCamera | null = null;
  private add: THREE.ShaderMaterial;
  private addQuad: FullScreenQuad;
  private tintDirty = true;
  private cam: THREE.Camera | null = null;
  private env: THREE.DataTexture | null = null;
  private colour: THREE.WebGLRenderTarget;
  private shine: THREE.WebGLRenderTarget;
  private sky: THREE.WebGLRenderTarget;
  private quad: FullScreenQuad;
  private join: THREE.ShaderMaterial;
  private hdr: THREE.WebGLRenderTarget;
  private glare: THREE.WebGLRenderTarget[] = [];
  private down: THREE.ShaderMaterial;
  private downQuad: FullScreenQuad;
  private finish: THREE.ShaderMaterial;
  private finishQuad: FullScreenQuad;
  private copy: THREE.ShaderMaterial;
  private copyQuad: FullScreenQuad;
  private size = new THREE.Vector2();
  private skyBase: SkyData | null = null;
  private skyOf: THREE.Texture | null = null;
  private ambient0 = 0;
  /** The sun's and the sky's light on a white surface facing them, and the sky's strength against the live one. */
  private sunK = 0;
  private skyK = 0;
  private envScale = 1;
  /** The picture's exposure against the default sun's (1 at the default). */
  exposure = 1;
  triangles = 0;
  hasShapes = false;
  hasSky = false;

  constructor(private gl: THREE.WebGLRenderer, Tracer: typeof WebGLPathTracer) {
    const warn = console.warn;
    // (the library's own notice that its WebGL tracer is the older of its two)
    console.warn = () => undefined;
    try {
      this.tracer = new Tracer(gl);
    } finally {
      console.warn = warn;
    }
    const t = this.tracer;
    t.renderToCanvas = false;
    t.rasterizeScene = false;
    t.dynamicLowRes = false;
    t.renderDelay = 0;
    t.fadeDuration = 0;
    t.minSamples = 0;
    t.bounces = 3;
    t.filterGlossyFactor = 0.5;
    t.tiles.set(2, 2);
    this.scene.background = null;
    // The colour pass keeps its depth (resolved from the four samples) for the haze. The shine pass is drawn into
    // the same target first and copied out, so it gets the same smooth edges without a second multisampled target.
    this.colour = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthBuffer: true, depthTexture: new THREE.DepthTexture(1, 1) });
    this.shine = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    // (one sample a pixel, as the tracer's rays: the tent's shifts do the smoothing)
    this.tintDraw = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.tint = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.sky = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.join = new THREE.ShaderMaterial({
      vertexShader: JOIN_VERT,
      fragmentShader: JOIN_FRAG,
      uniforms: {
        tColour: { value: null },
        tDepth: { value: null },
        tShine: { value: null },
        tLight: { value: null },
        tTint: { value: null },
        tSky: { value: null },
        lightSize: { value: new THREE.Vector2(1, 1) },
        grey: { value: GREY },
        samples: { value: 1 },
        exposure: { value: 1 },
        skyK: { value: 1 },
        nearFar: { value: new THREE.Vector2(0.5, 12000) },
        fogColor: { value: new THREE.Color(0, 0, 0) },
        fogRange: { value: new THREE.Vector2(1e9, 2e9) },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.quad = new FullScreenQuad(this.join);
    // The joined picture in linear light, its blurred copies for the glare, and the finish to the screen.
    this.hdr = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    for (let i = 0; i < GLARE_LEVELS; i++) this.glare.push(new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
    this.down = new THREE.ShaderMaterial({ vertexShader: JOIN_VERT, fragmentShader: DOWN_FRAG, uniforms: { tMap: { value: null }, first: { value: 0 }, from: { value: GLARE_FROM } }, depthTest: false, depthWrite: false, toneMapped: false });
    this.downQuad = new FullScreenQuad(this.down);
    this.finish = new THREE.ShaderMaterial({
      vertexShader: JOIN_VERT,
      fragmentShader: FINISH_FRAG,
      uniforms: {
        tHdr: { value: this.hdr.texture },
        tG0: { value: this.glare[0].texture },
        tG1: { value: this.glare[1].texture },
        tG2: { value: this.glare[2].texture },
        tG3: { value: this.glare[3].texture },
        opacity: { value: 1 },
        shadowLift: { value: SHADOW_LIFT },
        glare: { value: GLARE },
        vignette: { value: VIGNETTE },
        grain: { value: GRAIN },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.finishQuad = new FullScreenQuad(this.finish);
    this.copy = new THREE.ShaderMaterial({ vertexShader: JOIN_VERT, fragmentShader: COPY_FRAG, uniforms: { tMap: { value: null }, weight: { value: 1 } }, depthTest: false, depthWrite: false, toneMapped: false });
    this.copyQuad = new FullScreenQuad(this.copy);
    this.add = new THREE.ShaderMaterial({
      vertexShader: JOIN_VERT,
      fragmentShader: COPY_FRAG,
      uniforms: { tMap: { value: null }, weight: { value: 1 } },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneFactor,
    });
    this.addQuad = new FullScreenQuad(this.add);
  }

  /** Trace at about `scale` of the screen's pixels on a side. */
  setScale(scale: number) {
    this.tracer.renderScale = Math.max(0.25, Math.min(1, scale));
  }

  /** Trace 1 / (n x n) of the picture per frame (2 to 4): more parts keep a slow machine's page moving. */
  setTiles(n: number) {
    const k = Math.max(1, Math.min(4, Math.round(n)));
    if (this.tracer.tiles.x !== k || this.tracer.tiles.y !== k) this.tracer.tiles.set(k, k);
  }

  /** Rebuild the traced shapes from the live scene (blocks for a moment: the BVH is built here). */
  setShapes(root: THREE.Object3D, camera: THREE.Camera) {
    patchMaterials(root);
    // (dev: window.__bhGreyBounce = true traces every shape in one grey, to compare)
    const grey = import.meta.env.DEV && (window as { __bhGreyBounce?: boolean }).__bhGreyBounce;
    const { geometry, triangles } = tracedGeometry(root, TREE_RADIUS, grey ? undefined : proxyColour);
    this.tintDirty = true;
    this.mesh?.geometry.dispose();
    if (this.mesh) this.scene.remove(this.mesh);
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.scene.add(this.mesh);
    this.triangles = triangles;
    this.tracer.setScene(this.scene, camera);
    this.hasShapes = triangles > 0;
  }

  /** The sky map with the sun in it, as the tracer's only light. `ref`: the default sun, for the exposure. */
  setSun(sky: THREE.Texture, dir: readonly number[], intensity: number, skyScale: number, ref?: RefSun) {
    if (this.skyOf !== sky || !this.skyBase) {
      this.skyBase = resampleSky(skyData(sky), ENV_W, ENV_H);
      this.ambient0 = skyAmbient(this.skyBase);
      this.skyOf = sky;
    }
    const n = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    this.sunK = Math.max(0, intensity) / Math.PI;
    this.skyK = this.ambient0 * skyScale;
    this.envScale = ref && ref.skyScale > 0 ? skyScale / ref.skyScale : 1;
    this.exposure = ref ? exposureFor(groundLight(ref.intensity, ref.dirY, this.ambient0 * ref.skyScale), groundLight(intensity, dir[1] / n, this.skyK)) : 1;
    const data = sunSky(this.skyBase, dir, intensity, skyScale, SUN_RADIUS_DEG, sunTint(dir[1] / n));
    this.env?.dispose();
    const env = new THREE.DataTexture(data, ENV_W, ENV_H, THREE.RGBAFormat, THREE.FloatType);
    env.mapping = THREE.EquirectangularReflectionMapping;
    env.wrapS = THREE.RepeatWrapping;
    env.wrapT = THREE.ClampToEdgeWrapping;
    env.minFilter = env.magFilter = THREE.LinearFilter;
    env.needsUpdate = true;
    this.env = env;
    this.scene.environment = env;
    this.scene.environmentIntensity = 1;
    this.tracer.updateEnvironment();
    this.hasSky = true;
  }

  get ready() {
    return this.hasShapes && this.hasSky;
  }

  get samples() {
    return this.tracer.samples;
  }

  /** The camera moved (or the picture's size changed): start the light over. */
  restart() {
    this.tracer.updateCamera();
  }

  /** The live scene's shine, its colour under a flat white light and the sky dome on its own, for this camera. */
  drawColour(scene: THREE.Scene, camera: THREE.Camera, parts: PhotorealParts) {
    const gl = this.gl;
    this.cam = camera;
    this.tintDirty = true;
    gl.getDrawingBufferSize(this.size);
    const w = Math.max(1, this.size.x), h = Math.max(1, this.size.y);
    if (this.colour.width !== w || this.colour.height !== h) this.colour.setSize(w, h);
    if (this.shine.width !== w || this.shine.height !== h) this.shine.setSize(w, h);
    // the sky is smooth: a quarter of the pixels is plenty
    const sw = Math.max(1, Math.ceil(w / 2)), sh = Math.max(1, Math.ceil(h / 2));
    if (this.sky.width !== sw || this.sky.height !== sh) this.sky.setSize(sw, sh);
    patchMaterials(scene);

    // What the passes leave out. always: the sky dome and the shade layers. shine: everything that is not a solid
    // lit surface (the photo keeps its depth but writes no colour; overlays, labels and see-through things go).
    const always: THREE.Object3D[] = [];
    const extra: THREE.Object3D[] = [];
    const photos: THREE.MeshBasicMaterial[] = [];
    const tinted: { mat: THREE.MeshBasicMaterial; was: THREE.Color }[] = [];
    let dome: THREE.Object3D | null = null;
    scene.traverse((o) => {
      if (o.userData.bhSky) dome = o;
      if (!o.visible) return;
      if (o.userData.bhSky || o.userData.bhShade) return void always.push(o);
      const mat = (o as THREE.Mesh).material as (THREE.Material & { isMeshStandardMaterial?: boolean }) | THREE.Material[] | undefined;
      if (!mat) return;
      if (o.userData.bhPhoto) {
        const m = mat as THREE.MeshBasicMaterial;
        photos.push(m);
        const base = m.userData.bhBase as THREE.Color | undefined;
        if (base) {
          tinted.push({ mat: m, was: m.color.clone() });
          m.color.copy(base);
        }
        return;
      }
      const one = Array.isArray(mat) ? mat[0] : mat;
      if (!(one as { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial || one.transparent) extra.push(o);
    });
    const fog = scene.fog as (THREE.Fog & { isFog?: boolean }) | null;
    const fogWas = fog?.isFog ? [fog.near, fog.far] : null;
    const u = this.join.uniforms;
    if (fog && fogWas) {
      u.fogColor.value.copy(fog.color);
      u.fogRange.value.set(fogWas[0], fogWas[1]);
      // the passes are drawn without haze: it is laid over the lit picture
      fog.near = 1e9;
      fog.far = 2e9;
    } else u.fogRange.value.set(1e9, 2e9);
    const pc = camera as THREE.PerspectiveCamera;
    u.nearFar.value.set(pc.near ?? 0.5, pc.far ?? 12000);
    u.exposure.value = this.exposure;
    u.skyK.value = Math.max(1e-4, this.skyK);

    const was = parts.lights.map((l) => l.intensity);
    const envWas = scene.environmentIntensity;
    const target = gl.getRenderTarget();
    const clear = new THREE.Color();
    gl.getClearColor(clear);
    const alpha = gl.getClearAlpha();
    const auto = gl.autoClear;
    gl.autoClear = true;
    gl.setClearColor(0x000000, 0);
    always.forEach((o) => void (o.visible = false));
    PASS.bhSunK.value = this.sunK;
    PASS.bhSkyK.value = this.skyK;

    // 1. shine: the sun and the sky mirrored (the live shadow map holds the sun back), and the glow
    extra.forEach((o) => void (o.visible = false));
    photos.forEach((m) => void (m.colorWrite = false));
    parts.lights.forEach((l, i) => void (l.intensity = i === 0 ? was[0] : 0));
    scene.environmentIntensity = envWas * this.envScale;
    parts.flat.intensity = 0;
    PASS.bhMode.value = 2;
    gl.setRenderTarget(this.colour);
    gl.render(scene, camera);
    this.copy.uniforms.tMap.value = this.colour.texture;
    gl.setRenderTarget(this.shine);
    this.copyQuad.render(gl);
    photos.forEach((m) => void (m.colorWrite = true));
    extra.forEach((o) => void (o.visible = true));

    // 2. colour: each surface's own colour under a flat white light
    parts.lights.forEach((l) => void (l.intensity = 0));
    scene.environmentIntensity = 0;
    parts.flat.intensity = Math.PI;
    PASS.bhMode.value = 1;
    gl.setRenderTarget(this.colour);
    gl.render(scene, camera);

    PASS.bhMode.value = 0;
    parts.flat.intensity = 0;
    scene.environmentIntensity = envWas;
    parts.lights.forEach((l, i) => void (l.intensity = was[i]));
    tinted.forEach(({ mat, was: c }) => mat.color.copy(c));
    always.forEach((o) => void (o.visible = true));
    if (fog && fogWas) {
      fog.near = fogWas[0];
      fog.far = fogWas[1];
    }

    // 3. the sky dome on its own
    gl.setRenderTarget(this.sky);
    gl.clear();
    if (dome) gl.render(dome, camera);
    gl.setRenderTarget(target);
    gl.setClearColor(clear, alpha);
    gl.autoClear = auto;
  }

  /** One more pass of light (a quarter of the picture per call). */
  sample() {
    this.tracer.renderSample();
  }

  /** Draw the joined picture to the canvas at `opacity` over what is there. */
  /**
   * The traced shapes' own colours, flat, at the traced light's size and from the same camera. The traced light
   * is that colour times the light that fell on it, each pixel gathered through the tracer's tent; dividing it by a
   * tint gathered any other way leaves a bright or dark line wherever two colours meet. So the tint is gathered the
   * same way: TINT_DRAWS draws, each shifted by a tent's worth of a pixel, summed.
   */
  private drawTint() {
    const gl = this.gl, light = this.tracer.target;
    const live = this.cam as THREE.PerspectiveCamera | null;
    if (!this.mesh || !live) return;
    const w = light.width, h = light.height;
    if (this.tint.width !== w || this.tint.height !== h) {
      this.tint.setSize(w, h);
      this.tintDraw.setSize(w, h);
    }
    const cam = (this.tintCam ??= new THREE.PerspectiveCamera());
    cam.copy(live, false);
    cam.layers.mask = live.layers.mask;
    const target = gl.getRenderTarget();
    const clear = new THREE.Color();
    gl.getClearColor(clear);
    const alpha = gl.getClearAlpha();
    const auto = gl.autoClear;
    gl.setClearColor(0x000000, 0);
    gl.setRenderTarget(this.tint);
    gl.clear();
    this.mesh.material = this.flatTint;
    this.add.uniforms.tMap.value = this.tintDraw.texture;
    this.add.uniforms.weight.value = 1 / TINT_DRAWS;
    for (let i = 0; i < TINT_DRAWS; i++) {
      if (live.isPerspectiveCamera) cam.setViewOffset(w, h, tent(halton(i + 1, 2)), tent(halton(i + 1, 3)), w, h);
      gl.autoClear = true;
      gl.setRenderTarget(this.tintDraw);
      gl.render(this.scene, live.isPerspectiveCamera ? cam : live);
      gl.autoClear = false;
      gl.setRenderTarget(this.tint);
      this.addQuad.render(gl);
    }
    this.mesh.material = this.material;
    gl.setRenderTarget(target);
    gl.setClearColor(clear, alpha);
    gl.autoClear = auto;
    this.tintDirty = false;
  }

  draw(opacity: number) {
    const gl = this.gl;
    const light = this.tracer.target;
    if (this.tintDirty || this.tint.width !== light.width || this.tint.height !== light.height) this.drawTint();
    const u = this.join.uniforms;
    u.tTint.value = this.tint.texture;
    u.tColour.value = this.colour.texture;
    u.tDepth.value = this.colour.depthTexture;
    u.tShine.value = this.shine.texture;
    u.tSky.value = this.sky.texture;
    u.tLight.value = light.texture;
    u.lightSize.value.set(light.width, light.height);
    u.samples.value = Math.max(1, this.tracer.samples);
    const w = this.colour.width, h = this.colour.height;
    if (this.hdr.width !== w || this.hdr.height !== h) {
      this.hdr.setSize(w, h);
      this.glare.forEach((t, i) => t.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
    }
    const target = gl.getRenderTarget();
    const auto = gl.autoClear;
    gl.autoClear = false;
    // the joined picture in linear light
    gl.setRenderTarget(this.hdr);
    this.quad.render(gl);
    // its bright parts, blurred at four sizes
    this.glare.forEach((t, i) => {
      this.down.uniforms.tMap.value = i ? this.glare[i - 1].texture : this.hdr.texture;
      this.down.uniforms.first.value = i ? 0 : 1;
      gl.setRenderTarget(t);
      this.downQuad.render(gl);
    });
    // and the finish, over what is on the screen
    this.finish.uniforms.opacity.value = opacity;
    gl.setRenderTarget(null);
    this.finishQuad.render(gl);
    gl.setRenderTarget(target);
    gl.autoClear = auto;
  }

  dispose() {
    this.tracer.dispose();
    this.mesh?.geometry.dispose();
    this.material.dispose();
    this.flatTint.dispose();
    this.tint.dispose();
    this.tintDraw.dispose();
    this.add.dispose();
    this.addQuad.dispose();
    this.env?.dispose();
    this.colour.depthTexture?.dispose();
    this.colour.dispose();
    this.shine.dispose();
    this.sky.dispose();
    this.join.dispose();
    this.quad.dispose();
    this.hdr.dispose();
    this.glare.forEach((t) => t.dispose());
    this.down.dispose();
    this.downQuad.dispose();
    this.finish.dispose();
    this.finishQuad.dispose();
    this.copy.dispose();
    this.copyQuad.dispose();
  }
}

/** The tracer's code, fetched when photoreal is first switched on. */
export const loadTracer = () => import('three-gpu-pathtracer').then((m) => m.WebGLPathTracer);
