// Photoreal light for the live 3D view, traced in the browser (three-gpu-pathtracer, WebGL 2). No server.
//
// The live scene keeps its detail: procedural brick, shingles and windows, the aerial photo, the winter ground. Those
// are shader work a path tracer cannot read. So the picture is made of two parts, joined per pixel:
//   colour  the live scene drawn once under a flat white light (what each surface is, no sun, no shade)
//   light   a path traced render of the same shapes in one neutral grey, lit by the sky map with the sun in it as a
//           small disc (soft shadows, skylight, light bouncing off the walls and the ground)
// Picture = colour x light / grey, over the sky dome, then the live view's lift, Khronos PBR Neutral and sRGB.
// Direct light is exact. Bounced light takes the grey for every surface's colour.
//
// The light is traced only while the camera rests: a move shows the live view again and the trace starts over.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { WebGLPathTracer } from 'three-gpu-pathtracer';

/** The grey of the traced shapes (linear): about the mean of ground, walls and roofs. */
export const GREY = 0.36;
/** Angular radius of the traced sun (degrees). The real one is 0.27; a little wider softens the shadows' edges. */
export const SUN_RADIUS_DEG = 0.55;
/** Size of the traced sky map. A texel is 0.176 degrees, so the sun is about 30 texels. */
export const ENV_W = 2048;
export const ENV_H = 1024;
/** Samples per pixel when the picture is called done. */
export const MAX_SAMPLES = 96;
/** Trees farther than this from the lot (m) are left out of the traced shapes. */
export const TREE_RADIUS = 170;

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

// ------------------------------------------------------------------ the traced shapes

/** Does the tracer take this mesh? Lit, solid surfaces and the photo ground; not the sky, shade layers or overlays. */
export function isTraced(m: THREE.Mesh): boolean {
  if (m.userData.bhSky || m.userData.bhShade) return false;
  if (m.userData.bhPhoto) return true;
  const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.Material & { isMeshStandardMaterial?: boolean };
  return !!mat && mat.visible !== false && !!mat.isMeshStandardMaterial && !mat.transparent;
}

/**
 * Every traced mesh under `root`, as one geometry in world space (positions, normals, index). Instanced meshes are
 * written out copy by copy; copies farther than `treeRadius` from the world's origin (the lot) are left out.
 */
export function tracedGeometry(root: THREE.Object3D, treeRadius = TREE_RADIUS): { geometry: THREE.BufferGeometry; triangles: number } {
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

  const P = new Float32Array(nVert * 3), N = new Float32Array(nVert * 3), I = new Uint32Array(nIdx);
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
    for (const m of matrices) {
      nm.getNormalMatrix(m);
      for (let i = 0; i < pos.count; i++) {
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
  geometry.setIndex(new THREE.BufferAttribute(I, 1));
  return { geometry, triangles: nIdx / 3 };
}

// ------------------------------------------------------------------ joining colour and light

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
uniform sampler2D tLight;
uniform sampler2D tSky;
uniform vec2 lightSize;
uniform float grey;
uniform float opacity;
uniform float samples;
varying vec2 vUv;

float lumOf(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec4 lightAt(vec2 uv) {
  vec2 p = uv * lightSize - 0.5;
  vec2 f = fract(p);
  vec2 b = (floor(p) + 0.5) / lightSize;
  vec2 s = 1.0 / lightSize;
  vec4 a = texture2D(tLight, b);
  vec4 c = texture2D(tLight, b + vec2(s.x, 0.0));
  vec4 d = texture2D(tLight, b + vec2(0.0, s.y));
  vec4 e = texture2D(tLight, b + s);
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
      vec4 t = texture2D(tLight, b + o * s);
      vec2 dp = o - f;
      float dl = lumOf(t.rgb) - lumOf(mid);
      float k = t.a * exp(-dot(dp, dp) / (2.0 * sigmaS * sigmaS)) * exp(-dl * dl / (2.0 * sigmaR * sigmaR));
      sum += t.rgb * k;
      ws += k;
    }
  }
  return ws > 1e-5 ? vec4(sum / ws, w) : vec4(mid, w);
}

vec3 neutral(vec3 color) {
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
}

void main() {
  vec4 col = texture2D(tColour, vUv);
  vec3 sky = texture2D(tSky, vUv).rgb;
  vec4 light = lightAt(vUv);
  vec3 albedo = col.rgb / max(col.a, 1e-4);
  // where nothing was traced at all, a flat skylight keeps the surface readable
  vec3 l = light.a > 0.0 || dot(light.rgb, vec3(1.0)) > 0.0 ? light.rgb : vec3(0.12);
  vec3 c = mix(sky, albedo * l / grey, clamp(col.a, 0.0, 1.0));
  // the live view's lift (LiveScene LIFT)
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float k = 0.16 * smoothstep(0.2, 0.45, lum) * (1.0 - smoothstep(0.6, 0.85, lum));
  c = max(mix(vec3(lum), c, 1.1), 0.0) * (1.0 + k);
  gl_FragColor = linearToOutputTexel(vec4(neutral(c), 1.0));
  gl_FragColor.a = opacity;
}`;

export interface PhotorealParts {
  /** Lights switched off for the colour pass (the sun, its ground copy, the hemisphere light). */
  lights: THREE.Light[];
  /** The flat white light of the colour pass (intensity 0 outside it). */
  flat: THREE.AmbientLight;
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
  private material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide });
  private env: THREE.DataTexture | null = null;
  private colour: THREE.WebGLRenderTarget;
  private sky: THREE.WebGLRenderTarget;
  private quad: FullScreenQuad;
  private join: THREE.ShaderMaterial;
  private size = new THREE.Vector2();
  private skyBase: SkyData | null = null;
  private skyOf: THREE.Texture | null = null;
  triangles = 0;
  hasShapes = false;
  hasSky = false;

  constructor(private gl: THREE.WebGLRenderer, Tracer: typeof WebGLPathTracer) {
    this.material.color.setRGB(GREY, GREY, GREY);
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
    this.colour = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthBuffer: true });
    this.sky = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.join = new THREE.ShaderMaterial({
      vertexShader: JOIN_VERT,
      fragmentShader: JOIN_FRAG,
      uniforms: { tColour: { value: null }, tLight: { value: null }, tSky: { value: null }, lightSize: { value: new THREE.Vector2(1, 1) }, grey: { value: GREY }, opacity: { value: 1 }, samples: { value: 1 } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.quad = new FullScreenQuad(this.join);
  }

  /** Trace at about `scale` of the screen's pixels on a side. */
  setScale(scale: number) {
    this.tracer.renderScale = Math.max(0.25, Math.min(1, scale));
  }

  /** Rebuild the traced shapes from the live scene (blocks for a moment: the BVH is built here). */
  setShapes(root: THREE.Object3D, camera: THREE.Camera) {
    const { geometry, triangles } = tracedGeometry(root);
    this.mesh?.geometry.dispose();
    if (this.mesh) this.scene.remove(this.mesh);
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.scene.add(this.mesh);
    this.triangles = triangles;
    this.tracer.setScene(this.scene, camera);
    this.hasShapes = triangles > 0;
  }

  /** The sky map with the sun in it, as the tracer's only light. */
  setSun(sky: THREE.Texture, dir: readonly number[], intensity: number, skyScale: number) {
    if (this.skyOf !== sky || !this.skyBase) {
      this.skyBase = resampleSky(skyData(sky), ENV_W, ENV_H);
      this.skyOf = sky;
    }
    const data = sunSky(this.skyBase, dir, intensity, skyScale);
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

  /** The live scene's colour under a flat white light, and the sky dome on its own, for the current camera. */
  drawColour(scene: THREE.Scene, camera: THREE.Camera, parts: PhotorealParts) {
    const gl = this.gl;
    gl.getDrawingBufferSize(this.size);
    const w = Math.max(1, this.size.x), h = Math.max(1, this.size.y);
    if (this.colour.width !== w || this.colour.height !== h) {
      this.colour.setSize(w, h);
      this.sky.setSize(w, h);
    }
    const hidden: THREE.Object3D[] = [];
    const tinted: { mat: THREE.MeshBasicMaterial; was: THREE.Color }[] = [];
    let dome: THREE.Object3D | null = null;
    scene.traverse((o) => {
      if (o.userData.bhSky) dome = o;
      if ((o.userData.bhSky || o.userData.bhShade) && o.visible) {
        o.visible = false;
        hidden.push(o);
      }
      const base = o.userData.bhPhoto && ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).userData.bhBase;
      if (base) {
        const mat = (o as THREE.Mesh).material as THREE.MeshBasicMaterial;
        tinted.push({ mat, was: mat.color.clone() });
        mat.color.copy(base as THREE.Color);
      }
    });
    const was = parts.lights.map((l) => l.intensity);
    parts.lights.forEach((l) => void (l.intensity = 0));
    const envWas = scene.environmentIntensity;
    scene.environmentIntensity = 0;
    parts.flat.intensity = Math.PI;

    const target = gl.getRenderTarget();
    const clear = new THREE.Color();
    gl.getClearColor(clear);
    const alpha = gl.getClearAlpha();
    const auto = gl.autoClear;
    gl.autoClear = true;
    gl.setClearColor(0x000000, 0);
    gl.setRenderTarget(this.colour);
    gl.render(scene, camera);

    parts.flat.intensity = 0;
    scene.environmentIntensity = envWas;
    parts.lights.forEach((l, i) => void (l.intensity = was[i]));
    tinted.forEach(({ mat, was: c }) => mat.color.copy(c));
    hidden.forEach((o) => void (o.visible = true));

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
  draw(opacity: number) {
    const gl = this.gl;
    const light = this.tracer.target;
    const u = this.join.uniforms;
    u.tColour.value = this.colour.texture;
    u.tSky.value = this.sky.texture;
    u.tLight.value = light.texture;
    u.lightSize.value.set(light.width, light.height);
    u.opacity.value = opacity;
    u.samples.value = Math.max(1, this.tracer.samples);
    const auto = gl.autoClear;
    gl.autoClear = false;
    gl.setRenderTarget(null);
    this.quad.render(gl);
    gl.autoClear = auto;
  }

  dispose() {
    this.tracer.dispose();
    this.mesh?.geometry.dispose();
    this.material.dispose();
    this.env?.dispose();
    this.colour.dispose();
    this.sky.dispose();
    this.join.dispose();
    this.quad.dispose();
  }
}

/** The tracer's code, fetched when photoreal is first switched on. */
export const loadTracer = () => import('three-gpu-pathtracer').then((m) => m.WebGLPathTracer);
