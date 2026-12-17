// Finish textures for three.js (photo mode) and swatch images for the pickers. Painted procedurally (paint.ts), no
// downloaded images. Browser only: touches the DOM canvas when called, never at import.
//
// WORLD SCALE: a texture covers `tile` metres (w x h). Meshes should carry UVs in METRES (u along the surface, v up or
// along the second axis, like render/cottageKit.ts planarUVs(geo, 1)). The cached textures already have
// repeat = (1 / tile.w, 1 / tile.h), so metre UVs give real-size planks, tiles and battens with no per-mesh setup.
// If a mesh has 0..1 UVs instead, clone the texture and set repeat = (faceWidthM / tile.w, faceHeightM / tile.h).
import * as THREE from 'three';
import { FINISHES, resolveFinish, type FinishDef } from './finishes';
import { albedoRGBA, normalRGBA, normalStrength, paintFinish, paintSize, tileOf, type TileSize } from './paint';

type Canvas = HTMLCanvasElement | OffscreenCanvas;

function canvasOf(w: number, h: number): Canvas {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}
function put(rgba: Uint8ClampedArray, w: number, h: number): Canvas {
  const c = canvasOf(w, h);
  const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  ctx.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return c;
}

export interface FinishTextures {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture | null;
  tile: TileSize;
  /** normalScale to use with normalMap. */
  normalScale: number;
}

let anisotropy = 8;
let resolution = 1024;
const texCache = new Map<string, FinishTextures>();

const asFinish = (f: FinishDef | string) => (typeof f === 'string' ? resolveFinish(f) : f);

/**
 * Texture set for a finish (cached by id). Herringbone floors come rotated 45°.
 *
 * In the browser the full-size paint happens off the main thread (paint.worker.ts): the textures come back at once,
 * already the right size, holding a tiny low-resolution paint of the same pattern stretched up (a soft preview), and
 * fill in with the real pixels a moment later (onFinishPainted tells who needs to redraw). So switching the 3D view
 * to the photo look costs a few milliseconds per finish, not ~150 ms. In node (tests) and with setFinishPaint('sync')
 * they are painted before this returns.
 */
export function finishTextures(fin: FinishDef | string): FinishTextures {
  const f = asFinish(fin);
  const hit = texCache.get(f.id);
  if (hit) return hit;
  const tile = tileOf(f.tex);
  const normal = normalStrength(f.tex);
  const setup = (t: THREE.CanvasTexture, srgb: boolean) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / tile.w, 1 / tile.h);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = anisotropy;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    if (f.tex.t === 'herring' && f.kind === 'floor') t.rotation = Math.PI / 4;
    t.name = `finish:${f.id}${srgb ? '' : ':normal'}`;
    t.needsUpdate = true;
    return t;
  };
  let out: FinishTextures;
  if (paintMode === 'lazy' && typeof document !== 'undefined') {
    const { W, H } = paintSize(f.tex, resolution);
    const albedo = canvasOf(W, H);
    const actx = albedo.getContext('2d') as CanvasRenderingContext2D;
    // The preview: the same pattern painted ~96 px wide (about a millisecond), smoothed up to size.
    const small = paintFinish(f, PREVIEW_PX).buf;
    actx.imageSmoothingEnabled = true;
    actx.imageSmoothingQuality = 'high';
    actx.drawImage(put(albedoRGBA(small), small.W, small.H) as CanvasImageSource, 0, 0, W, H);
    let nrm: Canvas | null = null;
    if (normal > 0) {
      nrm = canvasOf(W, H);
      const nctx = nrm.getContext('2d') as CanvasRenderingContext2D;
      nctx.fillStyle = 'rgb(128,128,255)'; // flat until the real relief comes in
      nctx.fillRect(0, 0, W, H);
    }
    out = { map: setup(new THREE.CanvasTexture(albedo as HTMLCanvasElement), true), normalMap: nrm ? setup(new THREE.CanvasTexture(nrm as HTMLCanvasElement), false) : null, tile, normalScale: 1 };
    texCache.set(f.id, out);
    queuePaint(f, out, resolution);
  } else {
    const { buf } = paintFinish(f, resolution);
    const map = setup(new THREE.CanvasTexture(put(albedoRGBA(buf), buf.W, buf.H) as HTMLCanvasElement), true);
    const normalMap = normal > 0 ? setup(new THREE.CanvasTexture(put(normalRGBA(buf, normal), buf.W, buf.H) as HTMLCanvasElement), false) : null;
    out = { map, normalMap, tile, normalScale: 1 };
    texCache.set(f.id, out);
  }
  return out;
}

// ------------------------------------------------------------------ painting off the main thread

const PREVIEW_PX = 96;
let paintMode: 'lazy' | 'sync' = 'lazy';
/** 'lazy' (default in the browser): textures come back as a preview and fill in. 'sync': painted before returning. */
export function setFinishPaint(mode: 'lazy' | 'sync') {
  paintMode = mode;
}

interface PaintJob { id: number; f: FinishDef; out: FinishTextures; px: number }
const jobs = new Map<number, PaintJob>();
const waiting: PaintJob[] = []; // main-thread fallback queue
let nextJob = 1;
let worker: Worker | null | undefined; // undefined: not tried yet; null: no worker here, paint on the main thread
const painted = new Set<() => void>();
let idleWaiters: (() => void)[] = [];

/** Called after a finish's real pixels land in its textures (redraw a frame-on-demand view). Returns the unsubscribe. */
export function onFinishPainted(cb: () => void): () => void {
  painted.add(cb);
  return () => void painted.delete(cb);
}
/** How many finishes are still showing their preview. */
export const finishPaintsPending = () => jobs.size;
/** Resolves when every queued finish has its real pixels (at once when none are queued). */
export function whenFinishesPainted(): Promise<void> {
  if (!jobs.size) return Promise.resolve();
  return new Promise((r) => idleWaiters.push(r));
}

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = typeof Worker === 'undefined' ? null : new Worker(new URL('./paint.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    worker = null;
  }
  if (worker) {
    worker.onmessage = (e: MessageEvent<{ id: number; W: number; H: number; albedo?: Uint8ClampedArray; normal?: Uint8ClampedArray | null; error?: string }>) => {
      const job = jobs.get(e.data.id);
      if (!job) return;
      if (e.data.error || !e.data.albedo) return paintHere(job);
      land(job, e.data.albedo, e.data.normal ?? null, e.data.W, e.data.H);
    };
    worker.onerror = () => {
      // The worker would not start (or died): paint what is left here, a finish per idle moment.
      worker = null;
      for (const j of jobs.values()) if (!waiting.includes(j)) waiting.push(j);
      pumpHere();
    };
  }
  return worker;
}

function queuePaint(f: FinishDef, out: FinishTextures, px: number) {
  const job: PaintJob = { id: nextJob++, f, out, px };
  jobs.set(job.id, job);
  const w = getWorker();
  if (w) w.postMessage({ id: job.id, def: JSON.parse(JSON.stringify(f)) as FinishDef, px });
  else paintHere(job);
}

function paintHere(job: PaintJob) {
  if (!waiting.includes(job)) waiting.push(job);
  pumpHere();
}
let pumping = false;
function pumpHere() {
  if (pumping || !waiting.length) return;
  pumping = true;
  const idle = (cb: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 500 }) : setTimeout(cb, 16));
  idle(() => {
    pumping = false;
    const job = waiting.shift();
    if (job && jobs.has(job.id)) {
      const { buf, normal } = paintFinish(job.f, job.px);
      land(job, albedoRGBA(buf), normal > 0 ? normalRGBA(buf, normal) : null, buf.W, buf.H);
    }
    pumpHere();
  });
}

/** Put the real pixels into the preview's canvases (same size) and let the views redraw. */
function land(job: PaintJob, albedo: Uint8ClampedArray, normal: Uint8ClampedArray | null, W: number, H: number) {
  jobs.delete(job.id);
  const { out } = job;
  // Dropped meanwhile (disposeFinishTextures, a new resolution): nothing to fill.
  if (texCache.get(job.f.id) === out) {
    const fill = (t: THREE.CanvasTexture, px: Uint8ClampedArray) => {
      const c = t.image as Canvas;
      if (c.width !== W || c.height !== H) return;
      (c.getContext('2d') as CanvasRenderingContext2D).putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, W, H), 0, 0);
      t.needsUpdate = true;
    };
    fill(out.map, albedo);
    if (out.normalMap && normal) fill(out.normalMap, normal);
    for (const cb of painted) cb();
  }
  if (!jobs.size) {
    const w = idleWaiters;
    idleWaiters = [];
    w.forEach((r) => r());
  }
}

/** MeshStandardMaterial parameters for a finish in photo mode (map, normals, roughness, metalness). */
export function finishMaterialParams(fin: FinishDef | string, opts: { textured?: boolean } = {}): THREE.MeshStandardMaterialParameters {
  const f = asFinish(fin);
  const base: THREE.MeshStandardMaterialParameters = { color: new THREE.Color(f.color), roughness: f.roughness, metalness: f.metalness ?? 0 };
  if (opts.textured === false) return base;
  const t = finishTextures(f);
  return {
    ...base,
    color: new THREE.Color(0xffffff),
    map: t.map,
    ...(t.normalMap ? { normalMap: t.normalMap, normalScale: new THREE.Vector2(t.normalScale, t.normalScale) } : {}),
  };
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();
/** A shared photo-mode material for a finish (cached; do not dispose it yourself, call disposeFinishTextures). */
export function finishMaterial(fin: FinishDef | string): THREE.MeshStandardMaterial {
  const f = asFinish(fin);
  let m = matCache.get(f.id);
  if (!m) {
    m = new THREE.MeshStandardMaterial(finishMaterialParams(f));
    m.name = `finish:${f.id}`;
    matCache.set(f.id, m);
  }
  return m;
}

/** Copy a finish onto an existing material (keeps its other settings). */
export function applyFinish(mat: THREE.MeshStandardMaterial, fin: FinishDef | string) {
  const p = finishMaterialParams(fin);
  mat.color.copy(p.color as THREE.Color);
  mat.roughness = p.roughness ?? 1;
  mat.metalness = p.metalness ?? 0;
  mat.map = p.map ?? null;
  mat.normalMap = p.normalMap ?? null;
  if (p.normalScale) mat.normalScale.copy(p.normalScale as THREE.Vector2);
  mat.needsUpdate = true;
}

/** Set texture anisotropy (renderer.capabilities.getMaxAnisotropy()) for every cached and future texture. */
export function setFinishAnisotropy(n: number) {
  anisotropy = n;
  for (const t of texCache.values()) {
    t.map.anisotropy = n;
    if (t.normalMap) t.normalMap.anisotropy = n;
  }
}
/** Longest side of the painted textures (default 1024; 512 on phones). Clears the cache. */
export function setFinishResolution(px: number) {
  resolution = px;
  disposeFinishTextures();
}
export function disposeFinishTextures() {
  jobs.clear();
  waiting.length = 0;
  const w = idleWaiters;
  idleWaiters = [];
  w.forEach((r) => r());
  for (const t of texCache.values()) {
    t.map.dispose();
    t.normalMap?.dispose();
  }
  texCache.clear();
  for (const m of matCache.values()) m.dispose();
  matCache.clear();
}

// ------------------------------------------------------------------ swatches (picker thumbnails)
/** How much of the material a swatch shows (metres across), so planks look like planks and fabric like fabric. */
function viewOf(f: FinishDef): number {
  const t = f.tex;
  switch (t.t) {
    case 'plank': return t.grain === 'cork' ? 1.1 : t.w < 0.1 ? 0.7 : 1.2;
    case 'herring': return Math.min(1, t.l * 3.2);
    case 'tile': return Math.min(1.6, Math.max(0.36, Math.max(t.w, t.h) * 2.6));
    case 'hex': return 0.3;
    case 'terrazzo': return 0.35;
    case 'concrete': return 1;
    case 'carpet': return 0.25;
    case 'board': return 1.3;
    case 'lap': return 1.1;
    case 'shingle': return t.kind === 'asphalt' ? 1.4 : 1.1;
    case 'brick': return 0.9;
    case 'stucco': return 0.5;
    case 'seam': return 1.4;
    case 'membrane': return 2.5;
    case 'slab': return 0.5;
    case 'butcher': return 0.45;
    case 'weave': return 0.09;
    case 'leather': return 0.2;
    case 'grain': return 0.45;
    case 'metal': return 0.3;
    default: return 0.6;
  }
}

const swatchTile = new Map<string, Canvas>();
/** The finish's tile painted at swatch resolution (enough pixels for `px` swatches). */
function tileForSwatch(f: FinishDef, px: number): { canvas: Canvas; tile: TileSize; ppm: number } {
  const view = viewOf(f);
  const ppmWanted = (px * 1.5) / view;
  const probe = tileOf(f.tex);
  const maxPx = Math.min(2048, Math.max(64, Math.round(Math.max(probe.w, probe.h) * ppmWanted)));
  const key = `${f.id}@${maxPx}`;
  let c = swatchTile.get(key);
  if (!c) {
    const { buf } = paintFinish(f, maxPx);
    c = put(albedoRGBA(buf), buf.W, buf.H);
    swatchTile.set(key, c);
  }
  return { canvas: c, tile: probe, ppm: c.width / probe.w };
}
const swatchCache = new Map<string, string>();

/**
 * Draw a swatch of a finish into a 2D context at (0, 0, size, size): the material at real scale, a soft top-left
 * light, a shaker door on cabinets, a sheen on metals. Used by the FinishPanel and the QA sheet.
 */
export function drawSwatch(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, fin: FinishDef | string, size: number) {
  const f = asFinish(fin);
  const { canvas, ppm } = tileForSwatch(f, size);
  const scale = size / (viewOf(f) * ppm);
  ctx.save();
  const pat = ctx.createPattern(canvas as CanvasImageSource, 'repeat');
  if (pat) {
    const m = new DOMMatrix();
    if (f.tex.t === 'herring' && f.kind === 'floor') {
      m.translateSelf(size / 2, size / 2).rotateSelf(45).translateSelf(-size / 2, -size / 2);
    }
    m.scaleSelf(scale, scale);
    pat.setTransform(m);
    ctx.fillStyle = pat;
  } else ctx.fillStyle = f.color;
  ctx.fillRect(0, 0, size, size);
  // light: brighter top-left, a touch darker bottom-right; glossier finishes get a highlight
  const g = ctx.createLinearGradient(0, 0, size, size);
  const gloss = 1 - f.roughness;
  g.addColorStop(0, `rgba(255,255,255,${0.06 + 0.16 * gloss})`);
  g.addColorStop(0.55, 'rgba(255,255,255,0)');
  g.addColorStop(1, `rgba(0,0,0,${0.08 + 0.06 * (f.metalness ?? 0)})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  if ((f.metalness ?? 0) > 0.5) {
    const s = ctx.createLinearGradient(0, size * 0.25, size, size * 0.75);
    s.addColorStop(0, 'rgba(255,255,255,0)');
    s.addColorStop(0.45, `rgba(255,255,255,${0.35 * gloss + 0.1})`);
    s.addColorStop(0.6, 'rgba(255,255,255,0)');
    ctx.fillStyle = s;
    ctx.fillRect(0, 0, size, size);
  }
  if (f.kind === 'cabinet') {
    // a door front: shaker = frame + recessed panel; slab = one reveal line
    const pad = size * 0.14;
    ctx.lineWidth = Math.max(1, size / 64);
    if (f.tex.t === 'cabinet' && f.tex.door === 'shaker') {
      const fr = size * 0.15;
      ctx.strokeStyle = 'rgba(0,0,0,0.28)';
      ctx.strokeRect(pad, pad, size - 2 * pad, size - 2 * pad);
      ctx.strokeStyle = 'rgba(0,0,0,0.32)';
      ctx.strokeRect(pad + fr, pad + fr, size - 2 * (pad + fr), size - 2 * (pad + fr));
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.strokeRect(pad + fr + ctx.lineWidth, pad + fr + ctx.lineWidth, size - 2 * (pad + fr + ctx.lineWidth), size - 2 * (pad + fr + ctx.lineWidth));
    } else {
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      ctx.moveTo(size / 2, 0);
      ctx.lineTo(size / 2, size);
      ctx.stroke();
    }
    // a pull
    ctx.fillStyle = f.color === '#232323' ? 'rgba(0,0,0,0)' : 'rgba(40,40,40,0.75)';
    ctx.fillRect(size * 0.4, size * 0.2, size * 0.2, Math.max(2, size * 0.035));
  }
  ctx.restore();
}

/** A swatch as a data URL (cached per finish and size). */
export function swatchURL(fin: FinishDef | string, size = 72): string {
  const f = asFinish(fin);
  const key = `${f.id}@${size}`;
  const hit = swatchCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  drawSwatch(c.getContext('2d')!, f, size);
  const url = c.toDataURL('image/png');
  swatchCache.set(key, url);
  return url;
}

/** Every finish (for QA sheets). */
export const ALL_FINISHES = FINISHES;
