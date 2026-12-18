// Catalog thumbnails: a small orthographic axonometric of each piece in the blueprint look (white fills, one ink
// colour for every line, accent parts and foliage solid), rendered lazily one per frame on a private WebGL canvas and cached as
// PNG data URLs. Lines come from screen-space edge detection on a normal + depth + part-id render, so they are clean
// at any size (silhouettes, creases, part boundaries), not mesh wireframes.
import * as THREE from 'three';
import { BLUEPRINT, type BuildCtx, type CatalogItem, type Part } from '../contracts';
import type { Item } from '../model';
import { byId } from './catalog';

const PARTS: Part[] = ['body', 'accent', 'wood', 'fabric', 'leather', 'metal', 'chrome', 'glass', 'ceramic', 'stone', 'plant', 'pot', 'light', 'paper', 'mattress', 'water'];
const PID = (p: Part) => PARTS.indexOf(p) + 1;

const hex3 = (h: string) => {
  const n = parseInt(h.replace('#', ''), 16);
  return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

const EDGE_FS = /* glsl */ `
uniform sampler2D tN; uniform sampler2D tI; uniform sampler2D tD;
uniform vec2 px; uniform float span; uniform float thr;
uniform vec3 ink; uniform vec3 paper; uniform vec3 glassC; uniform vec3 lightC;
uniform float accentId; uniform float glassId; uniform float lightId; uniform float plantId;
varying vec2 vUv;
float dep(vec2 uv) { return texture2D(tD, uv).r; }
vec3 nrm(vec2 uv) { return normalize(texture2D(tN, uv).rgb * 2.0 - 1.0); }
float pid(vec2 uv) { return floor(texture2D(tI, uv).r * 255.0 + 0.5); }
void main() {
  float d0 = dep(vUv);
  bool bg0 = d0 >= 0.999999;
  vec2 o[4];
  o[0] = vec2(px.x, 0.0); o[1] = vec2(-px.x, 0.0); o[2] = vec2(0.0, px.y); o[3] = vec2(0.0, -px.y);
  if (bg0) {
    for (int i = 0; i < 4; i++) if (dep(vUv + o[i]) < 0.999999) { gl_FragColor = vec4(ink, 1.0); return; }
    gl_FragColor = vec4(0.0); return;
  }
  float id0 = pid(vUv);
  // foliage: one solid ink silhouette, no lines inside (as the blueprint style draws plants)
  if (abs(id0 - plantId) < 0.5) { gl_FragColor = vec4(ink, 1.0); return; }
  vec3 n0 = nrm(vUv);
  bool sil = false, crease = false;
  for (int i = 0; i < 4; i++) {
    vec2 uv = vUv + o[i];
    float d = dep(uv);
    if (d >= 0.999999) { sil = true; continue; }
    if (abs(pid(uv) - id0) > 0.5) crease = true;
    if (dot(nrm(uv), n0) < 0.6) crease = true;
  }
  if (!sil) {
    // across two pixels as well: a sub-pixel rounded edge still gives a continuous line, not dots
    if (dot(nrm(vUv - o[0]), nrm(vUv + o[0])) < 0.72 || dot(nrm(vUv - o[2]), nrm(vUv + o[2])) < 0.72) crease = true;
    float dl = dep(vUv - o[0]), dr = dep(vUv + o[0]), dd = dep(vUv - o[2]), du = dep(vUv + o[2]);
    float lx = abs(dl + dr - 2.0 * d0) * span, ly = abs(dd + du - 2.0 * d0) * span;
    if (max(lx, ly) > thr) crease = true;
  }
  bool accent = abs(id0 - accentId) < 0.5;
  vec3 fill = accent ? ink : abs(id0 - glassId) < 0.5 ? glassC : abs(id0 - lightId) < 0.5 ? lightC : paper;
  vec3 line = accent && !sil ? paper : ink;
  gl_FragColor = vec4((sil || crease) ? line : fill, 1.0);
}`;

const QUAD_VS = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

interface Rig {
  gl: THREE.WebGLRenderer;
  px: number;
  rtN: THREE.WebGLRenderTarget;
  rtI: THREE.WebGLRenderTarget;
  scene: THREE.Scene;
  cam: THREE.OrthographicCamera;
  quadScene: THREE.Scene;
  quadCam: THREE.Camera;
  edge: THREE.ShaderMaterial;
  normalMat: THREE.MeshNormalMaterial;
  ctx: BuildCtx;
}

let rig: Rig | null = null;

function makeRig(px: number): Rig {
  const canvas = document.createElement('canvas');
  const gl = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, preserveDrawingBuffer: true });
  gl.setPixelRatio(1);
  gl.setSize(px, px, false);
  const mkRT = (depth: boolean) => {
    const rt = new THREE.WebGLRenderTarget(px, px, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: THREE.UnsignedByteType });
    if (depth) rt.depthTexture = new THREE.DepthTexture(px, px);
    return rt;
  };
  const idMats = new Map<Part, THREE.MeshBasicMaterial>();
  const ctx: BuildCtx = {
    lod: 1,
    mat(part) {
      let m = idMats.get(part);
      if (!m) {
        m = new THREE.MeshBasicMaterial();
        m.color.setRGB(PID(part) / 255, 0, 0, THREE.LinearSRGBColorSpace);
        idMats.set(part, m);
      }
      return m;
    },
  };
  const rtN = mkRT(true), rtI = mkRT(false);
  const edge = new THREE.ShaderMaterial({
    vertexShader: QUAD_VS,
    fragmentShader: EDGE_FS,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tN: { value: rtN.texture }, tI: { value: rtI.texture }, tD: { value: rtN.depthTexture },
      px: { value: new THREE.Vector2(1 / px, 1 / px) }, span: { value: 1 }, thr: { value: 0.02 },
      ink: { value: hex3(BLUEPRINT.ink) }, paper: { value: hex3(BLUEPRINT.paper) }, glassC: { value: hex3('#e3e8f8') }, lightC: { value: hex3('#fff7e2') },
      accentId: { value: PID('accent') }, glassId: { value: PID('glass') }, lightId: { value: PID('light') }, plantId: { value: PID('plant') },
    },
  });
  const quadScene = new THREE.Scene();
  quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), edge));
  return {
    gl, px, rtN, rtI, scene: new THREE.Scene(), cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100), quadScene, quadCam: new THREE.Camera(),
    edge, normalMat: new THREE.MeshNormalMaterial(), ctx,
  };
}

function ensureRig(px: number): Rig {
  if (rig && rig.px === px) return rig;
  if (rig) {
    rig.gl.dispose();
    rig.rtN.dispose();
    rig.rtI.dispose();
  }
  rig = makeRig(px);
  return rig;
}

/** Camera direction per mount: a 30-ish degree axonometric from the front right; ceiling pieces from lower. */
export function viewDir(mount: CatalogItem['mount'], category: CatalogItem['category']): THREE.Vector3 {
  const [az, el] = mount === 'ceiling' ? [0.6, 0.22] : mount === 'wall' || category === 'door' || category === 'window' ? [0.55, 0.32] : [0.62, 0.52];
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
}

/** Point an orthographic camera at an object from `dir` so it fills the square frame (with a margin). */
export function frameOrtho(cam: THREE.OrthographicCamera, obj: THREE.Object3D, dir: THREE.Vector3, margin = 1.1) {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const c = box.getCenter(new THREE.Vector3());
  const R = Math.max(0.05, box.getSize(new THREE.Vector3()).length() / 2);
  cam.position.copy(c).addScaledVector(dir, R * 4);
  cam.up.set(0, 1, 0);
  cam.lookAt(c);
  cam.updateMatrixWorld(true);
  const inv = cam.matrixWorldInverse;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(inv);
    x0 = Math.min(x0, p.x), x1 = Math.max(x1, p.x), y0 = Math.min(y0, p.y), y1 = Math.max(y1, p.y);
  }
  const half = (Math.max(x1 - x0, y1 - y0) / 2) * margin, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  cam.left = cx - half;
  cam.right = cx + half;
  cam.top = cy + half;
  cam.bottom = cy - half;
  cam.near = R * 1.5;
  cam.far = R * 6.5;
  cam.updateProjectionMatrix();
  return half * 2;
}

const sample = (c: CatalogItem): Item => ({ id: `thumb-${c.id}`, type: c.id, level: 0, pos: { x: 0, y: 0 }, rot: 0, size: { ...c.size }, elev: 0 });

function disposeTree(o: THREE.Object3D) {
  o.traverse((m) => (m as THREE.Mesh).geometry?.dispose());
}

/** Render one piece now (needs WebGL) and return a PNG data URL. `item` overrides the size (min/max previews). */
export function renderThumbnail(c: CatalogItem, o: { px?: number; item?: Item; dir?: THREE.Vector3 } = {}): string {
  const r = ensureRig(o.px ?? 192);
  const obj = c.build(o.item ?? sample(c), r.ctx);
  r.scene.add(obj);
  const width = frameOrtho(r.cam, obj, o.dir ?? viewDir(c.mount, c.category));
  const u = r.edge.uniforms;
  u.span.value = r.cam.far - r.cam.near;
  u.thr.value = Math.max(0.012, (width / r.px) * 2.5);
  r.gl.setClearColor(0x000000, 0);
  r.gl.setRenderTarget(r.rtI);
  r.gl.clear();
  r.gl.render(r.scene, r.cam);
  r.scene.overrideMaterial = r.normalMat;
  r.gl.setRenderTarget(r.rtN);
  r.gl.clear();
  r.gl.render(r.scene, r.cam);
  r.scene.overrideMaterial = null;
  r.gl.setRenderTarget(null);
  r.gl.clear();
  r.gl.render(r.quadScene, r.quadCam);
  const url = r.gl.domElement.toDataURL('image/png');
  r.scene.remove(obj);
  disposeTree(obj);
  return url;
}

const cache = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();
let queue: Promise<unknown> = Promise.resolve();
const nextFrame = () => new Promise<void>((res) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => res()) : setTimeout(res, 0)));

/** The cached thumbnail, if it has been rendered. */
export const cachedThumbnail = (id: string, px = 192) => cache.get(`${id}@${px}`);

/**
 * A blueprint thumbnail of a catalog piece (by item or id) as a PNG data URL. Lazy: rendered on first ask, one per
 * animation frame, then cached. Rejects for unknown ids or when WebGL is not available.
 */
export function thumbnail(x: CatalogItem | string, px = 192): Promise<string> {
  const c = typeof x === 'string' ? byId(x) : x;
  if (!c) return Promise.reject(new Error(`unknown catalog id ${String(x)}`));
  const key = `${c.id}@${px}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const running = inflight.get(key);
  if (running) return running;
  const p = queue.then(nextFrame).then(() => {
    const url = renderThumbnail(c, { px });
    cache.set(key, url);
    inflight.delete(key);
    return url;
  });
  inflight.set(key, p);
  queue = p.catch(() => inflight.delete(key));
  return p;
}

/** Same as thumbnail(); the name the studio shell looks for first. */
export const thumbnailUrl = (x: CatalogItem | string) => thumbnail(x);
