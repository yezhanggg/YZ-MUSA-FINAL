// Pictures of the 3D view: exportPNG for posters (2x or 4x the view, white paper or transparent) and thumbnail()
// for catalog cards. The blueprint export draws in tiles through the same passes as the screen (lines, labels and
// leaders included, line widths and label sizes scaled with the picture), so a 4x poster of a large window needs no
// giant buffers. Photo exports draw the live view larger through its effects (DesignStyle registers how).
import * as THREE from 'three';
import type { StyleMode } from '../contracts';
import { BlueprintPipeline, type BlueprintFrame } from './blueprint';
import { OVERLAY_LAYER } from './tags';

export interface StyleHandle {
  mode: StyleMode;
  blueprint?: { pipeline: BlueprintPipeline; frame(): Omit<BlueprintFrame, 'pixelScale' | 'transparent'> };
  /** Photo: the view drawn `scale` times larger on a new canvas. */
  capture?(scale: number): HTMLCanvasElement;
  invalidate(): void;
}

const handles = new WeakMap<THREE.WebGLRenderer, StyleHandle>();

/** DesignStyle tells the exporter how this renderer draws. */
export function registerStyle(gl: THREE.WebGLRenderer, h: StyleHandle | null) {
  if (h) handles.set(gl, h);
  else handles.delete(gl);
}

export interface ExportOpts {
  /** Picture size against the view's CSS size (2 or 4). */
  scale?: number;
  /** Blueprint: leave the paper out. */
  transparent?: boolean;
  /** Largest side in pixels (default 8192, and never past the GPU's limit). */
  maxSide?: number;
  /**
   * Frame the drawing: 'content' (default) crops to what is drawn plus a margin and pads to `aspect`; 'view' keeps the
   * whole view (a tall split pane stays tall).
   */
  crop?: 'content' | 'view';
  /** Width / height of a content-cropped picture (default 3:2). 0 = the content's own shape. */
  aspect?: number;
  /** Margin around the content, as a share of its larger side (default 0.06). */
  margin?: number;
}

/**
 * The box of what is drawn: pixels that differ from the background (the corner colour, or alpha when the picture is
 * transparent). Null when nothing is drawn.
 */
export function contentBox(data: Uint8ClampedArray, w: number, h: number, transparent: boolean): { x0: number; y0: number; x1: number; y1: number } | null {
  const br = data[0], bg = data[1], bb = data[2];
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    let row = y * w * 4;
    for (let x = 0; x < w; x++, row += 4) {
      const on = transparent ? data[row + 3] > 8 : Math.abs(data[row] - br) + Math.abs(data[row + 1] - bg) + Math.abs(data[row + 2] - bb) > 12;
      if (!on) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** The frame for a picture of `box` with a margin, widened or heightened to `aspect` (0: as is), in pixels. */
export function frameFor(box: { x0: number; y0: number; x1: number; y1: number }, aspect: number, margin: number): { x: number; y: number; w: number; h: number } {
  const m = Math.round(Math.max(box.x1 - box.x0, box.y1 - box.y0) * margin);
  let w = box.x1 - box.x0 + 2 * m, h = box.y1 - box.y0 + 2 * m;
  if (aspect > 0) {
    if (w / h < aspect) w = Math.round(h * aspect);
    else h = Math.round(w / aspect);
  }
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
  return { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h };
}

/** Crop (and pad with the background) a picture to its drawn content. */
function cropToContent(src: HTMLCanvasElement, transparent: boolean, aspect: number, margin: number): HTMLCanvasElement {
  const ctx = src.getContext('2d', { willReadFrequently: true })!;
  const { data } = ctx.getImageData(0, 0, src.width, src.height);
  const box = contentBox(data, src.width, src.height, transparent);
  if (!box) return src;
  const f = frameFor(box, aspect, margin);
  const out = document.createElement('canvas');
  out.width = f.w;
  out.height = f.h;
  const o = out.getContext('2d')!;
  if (!transparent) {
    o.fillStyle = `rgb(${data[0]},${data[1]},${data[2]})`;
    o.fillRect(0, 0, f.w, f.h);
  }
  o.drawImage(src, -f.x, -f.y);
  return out;
}

const TILE = 2048;

function toBlob(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encoding failed'))), 'image/png'));
}

/** Overlay fat lines take device-pixel widths and a resolution; set them for a tile and give back a restore. */
function scaleOverlayLines(scene: THREE.Object3D, scale: number, w: number, h: number): () => void {
  const undo: (() => void)[] = [];
  scene.traverse((o) => {
    if (!o.layers.isEnabled(OVERLAY_LAYER)) return;
    const m = (o as THREE.Mesh).material as (THREE.Material & { isLineMaterial?: boolean; linewidth: number; resolution: THREE.Vector2 }) | undefined;
    if (!m || Array.isArray(m) || !m.isLineMaterial) return;
    const lw = m.linewidth, res = m.resolution.clone();
    m.linewidth = ((m.userData.cssWidth as number | undefined) ?? lw) * scale;
    m.resolution.set(w, h);
    undo.push(() => {
      m.linewidth = lw;
      m.resolution.copy(res);
    });
  });
  return () => undo.forEach((f) => f());
}

/** The 3D view as a canvas, `scale` times its CSS size, framed on the drawing (see ExportOpts.crop). */
export function exportCanvas(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, opts: ExportOpts = {}): HTMLCanvasElement {
  const full = viewCanvas(gl, scene, camera, opts);
  if (opts.crop === 'view') return full;
  const h = handles.get(gl);
  return cropToContent(full, !!opts.transparent && h?.mode !== 'photo', opts.aspect ?? 1.5, opts.margin ?? 0.06);
}

/** The whole view drawn `scale` times larger. */
function viewCanvas(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, opts: ExportOpts): HTMLCanvasElement {
  const css = gl.getSize(new THREE.Vector2());
  const maxSide = Math.min(opts.maxSide ?? 8192, gl.capabilities.maxTextureSize || 8192);
  const scale = Math.min(opts.scale ?? 2, maxSide / Math.max(1, css.x, css.y));
  const h = handles.get(gl);
  if (h?.mode === 'photo' && h.capture) return h.capture(scale);

  const W = Math.round(css.x * scale), H = Math.round(css.y * scale);
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  const cam = camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
  const own = !h?.blueprint;
  const pipe = h?.blueprint?.pipeline ?? new BlueprintPipeline(gl);
  const frame = h?.blueprint?.frame() ?? {};
  const prevSize = pipe.size;
  const pad = Math.ceil(pipe.look.lineWidth * scale) + 4;
  const tile = Math.min(TILE, maxSide);
  const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace, depthBuffer: true });
  try {
    for (let ty = 0; ty < H; ty += tile)
      for (let tx = 0; tx < W; tx += tile) {
        const tw = Math.min(tile, W - tx), th = Math.min(tile, H - ty);
        const w = tw + pad * 2, hh = th + pad * 2;
        cam.setViewOffset(W, H, tx - pad, ty - pad, w, hh);
        cam.updateProjectionMatrix();
        pipe.setSize(w, hh);
        rt.setSize(w, hh);
        const restore = scaleOverlayLines(scene, scale, w, hh);
        pipe.render(gl, scene, cam, rt, { ...frame, pixelScale: scale, transparent: opts.transparent });
        restore();
        const px = new Uint8Array(w * hh * 4);
        gl.readRenderTargetPixels(rt, 0, 0, w, hh, px);
        const img = ctx.createImageData(tw, th);
        // Rows come bottom-up; keep the tile without its padding.
        for (let y = 0; y < th; y++) {
          const src = ((hh - 1 - (y + pad)) * w + pad) * 4;
          img.data.set(px.subarray(src, src + tw * 4), y * tw * 4);
        }
        ctx.putImageData(img, tx, ty);
      }
  } finally {
    cam.clearViewOffset();
    cam.updateProjectionMatrix();
    pipe.setSize(prevSize.width, prevSize.height);
    rt.dispose();
    if (own) pipe.dispose();
    h?.invalidate();
  }
  return out;
}

/**
 * A PNG of the 3D view: the blueprint as a poster (white paper, or transparent), labels and leaders drawn into the
 * picture; in photo mode the live view with its effects. `scale` 2 or 4 times the view's CSS size.
 */
export async function exportPNG(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, opts: ExportOpts = {}): Promise<Blob> {
  return toBlob(exportCanvas(gl, scene, camera, opts));
}

/** Save a blob as a file. */
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ------------------------------------------------------------------ thumbnails

let thumbGl: THREE.WebGLRenderer | null = null;
let thumbPipe: BlueprintPipeline | null = null;

/** A camera looking at a box from the axonometric angle (30° down, 45° around, from the front right). */
export function axonCamera(box: THREE.Box3, aspect = 1, margin = 1.12): THREE.OrthographicCamera {
  const c = box.getCenter(new THREE.Vector3());
  const r = Math.max(0.05, box.getBoundingSphere(new THREE.Sphere()).radius) * margin;
  const cam = new THREE.OrthographicCamera(-r * aspect, r * aspect, r, -r, 0.01, r * 20);
  const el = THREE.MathUtils.degToRad(30), az = THREE.MathUtils.degToRad(45);
  cam.position.set(c.x + Math.sin(az) * Math.cos(el) * r * 6, c.y + Math.sin(el) * r * 6, c.z + Math.cos(az) * Math.cos(el) * r * 6);
  cam.lookAt(c);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return cam;
}

/**
 * A blueprint thumbnail of one object (a catalog build), as a PNG data URL, on a shared offscreen renderer.
 * The object is drawn where it is; it is not moved or changed.
 */
export function thumbnail(obj: THREE.Object3D, opts: { size?: number; transparent?: boolean; lineWidth?: number } = {}): string {
  const size = opts.size ?? 160;
  if (!thumbGl) {
    thumbGl = new THREE.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: true });
    thumbPipe = new BlueprintPipeline(thumbGl);
  }
  const gl = thumbGl, pipe = thumbPipe!;
  gl.setPixelRatio(1);
  gl.setSize(size, size, false);
  const scene = new THREE.Scene();
  const parent = obj.parent;
  scene.add(obj);
  obj.updateMatrixWorld(true);
  const cam = axonCamera(new THREE.Box3().setFromObject(obj));
  pipe.look.lineWidth = opts.lineWidth ?? 1.1;
  pipe.setSize(size, size);
  if (!opts.transparent) scene.background = new THREE.Color(pipe.look.paper);
  pipe.render(gl, scene, cam, null, { pixelScale: 1, transparent: opts.transparent });
  const url = gl.domElement.toDataURL('image/png');
  scene.remove(obj);
  if (parent) parent.add(obj);
  return url;
}
