// The ground of the full-screen 3D view: the place's terrain under the aerial photo.
//   Heights: the place's terrain.pmtiles (terrain.ts: 256 px Terrarium PNG, h = R x 256 + G + B / 256 - 32768 m),
//   read at its deepest zoom and sampled bilinearly. No file, or a tile missing: flat ground at the datum.
//   Meshes: an inner square (INNER_HALF either side of the origin) on a fine grid with a skirt, and an outer square
//   out to OUTER_HALF on a coarse grid with the inner square left open; the far edge melts into the fog.
//   Photo: PEMA tiles (aerial.ts) stitched into one canvas per mesh, z20 inside and z17 outside, so nothing shows a
//   tile seam. Each mesh's photo is one source only (aerialPolicy.ts: retries, a per-host queue, deadlines; PEMA, or
//   the whole ring from the fallback imagery, colour-matched toward PEMA's leaf-off look), then the shade lift
//   (aerialPolicy.ts shadeLift: a leaf-off wood no darker than open ground, its detail kept, as the stills). The inner
//   photo draws over the outer one as its tiles arrive. Finished photos are kept for the session (reopening is
//   instant).
// Plan coordinates: metres, x east, y north, from the origin (lon0, lat0); heights in metres above the scene datum.
import type { TerrainInfo } from '../terrain';
import { AERIAL_TILES, FALLBACK_TILES } from '../aerial';
import { applyTransform, channelStats, limiter, loadRing, matchTransform, POOL, shadeLift, tilePxM, type ColourTransform, type Source } from './aerialPolicy';

export const INNER_HALF = 120;
export const INNER_STEP = 2;
export const OUTER_HALF = 600;
export const OUTER_STEP = 20;
/** Skirt of the inner mesh, metres down from its edge (hides cracks against the coarse outer grid). */
export const SKIRT = 3;
export const INNER_Z = 20;
export const OUTER_Z = 17;
/** The fallback imagery stops here. */
const FALLBACK_MAX_Z = 19;

export type P2 = [number, number];

/** Terrarium height in metres from one pixel's red, green and blue. */
export const terrarium = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768;

/** Metres per degree at a latitude (small areas), as in cottage.ts and terrain.ts. */
export const mPerDeg = (lat: number) => [111320 * Math.cos((lat * Math.PI) / 180), 110540] as const;

export interface Frame {
  lon0: number;
  lat0: number;
  toLocal: (p: readonly number[]) => P2;
  toLonLat: (p: readonly number[]) => P2;
}

export function makeFrame(lon0: number, lat0: number): Frame {
  const [mx, my] = mPerDeg(lat0);
  return {
    lon0,
    lat0,
    toLocal: (p) => [(p[0] - lon0) * mx, (p[1] - lat0) * my],
    toLonLat: (p) => [lon0 + p[0] / mx, lat0 + p[1] / my],
  };
}

/** Web Mercator tile coordinates (fractional) of a point at zoom z. */
export function tileXY(lon: number, lat: number, z: number): P2 {
  const n = 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}

/** Tiles covering a lon/lat box at zoom z (inclusive ranges). */
export function tileRange([w, s, e, n]: [number, number, number, number], z: number) {
  const [x0, y0] = tileXY(w, n, z);
  const [x1, y1] = tileXY(e, s, z);
  return { x0: Math.floor(x0), y0: Math.floor(y0), x1: Math.floor(x1), y1: Math.floor(y1) };
}

/** The lon/lat box of a plan square of half-size `half` around the origin. */
export function boxOf(f: Frame, half: number): [number, number, number, number] {
  const [w, s] = f.toLonLat([-half, -half]);
  const [e, n] = f.toLonLat([half, half]);
  return [w, s, e, n];
}

// ------------------------------------------------------------------ heights

export interface DemTile {
  x: number;
  y: number;
  /** Heights, row by row from the top (north), size x size. */
  h: Float32Array;
  size: number;
}

/** Heights of decoded RGBA pixels. */
export function decodeTerrarium(rgba: Uint8ClampedArray | Uint8Array, size: number): Float32Array {
  const h = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) h[i] = terrarium(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
  return h;
}

/** Ground heights from Terrarium tiles at one zoom, sampled bilinearly between pixel centres. */
export class HeightField {
  private tiles = new Map<string, DemTile>();
  constructor(readonly z: number, tiles: DemTile[]) {
    for (const t of tiles) this.tiles.set(`${t.x}/${t.y}`, t);
  }
  get empty() {
    return this.tiles.size === 0;
  }
  /** Height at a global pixel (integer), or null where no tile is loaded. */
  private pix(gx: number, gy: number): number | null {
    const t = this.tiles.get(`${Math.floor(gx / 256)}/${Math.floor(gy / 256)}`);
    if (!t) return null;
    const s = t.size / 256;
    const i = Math.min(t.size - 1, Math.floor((gx - t.x * 256) * s)), j = Math.min(t.size - 1, Math.floor((gy - t.y * 256) * s));
    return t.h[j * t.size + i];
  }
  /** Height at a lon/lat, or null outside the tiles. */
  at(lon: number, lat: number): number | null {
    const [tx, ty] = tileXY(lon, lat, this.z);
    const u = tx * 256 - 0.5, v = ty * 256 - 0.5;
    const i = Math.floor(u), j = Math.floor(v);
    const fu = u - i, fv = v - j;
    const a = this.pix(i, j), b = this.pix(i + 1, j), c = this.pix(i, j + 1), d = this.pix(i + 1, j + 1);
    const got = [a, b, c, d].filter((x): x is number => x !== null);
    if (!got.length) return null;
    const avg = got.reduce((s, x) => s + x, 0) / got.length;
    const [A, B, C, D] = [a ?? avg, b ?? avg, c ?? avg, d ?? avg];
    return (A * (1 - fu) + B * fu) * (1 - fv) + (C * (1 - fu) + D * fu) * fv;
  }
}

/** Decode a PNG (bytes) to RGBA pixels in the browser, colours untouched. */
async function pngPixels(bytes: ArrayBuffer): Promise<{ data: Uint8ClampedArray; size: number }> {
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const size = bmp.width;
  const c = new OffscreenCanvas(size, bmp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return { data: ctx.getImageData(0, 0, size, size).data, size };
}

/**
 * The terrain under a lon/lat box at the file's deepest zoom. Null when there is no terrain or nothing loads (flat
 * ground); a tile that fails is left out (its area reads from its neighbours).
 */
export async function loadHeights(info: TerrainInfo | null, box: [number, number, number, number]): Promise<HeightField | null> {
  if (!info) return null;
  try {
    const { PMTiles } = await import('pmtiles');
    const file = new PMTiles(info.url);
    const z = info.maxzoom;
    const r = tileRange(box, z);
    const jobs: Promise<DemTile | null>[] = [];
    for (let x = r.x0; x <= r.x1; x++)
      for (let y = r.y0; y <= r.y1; y++)
        jobs.push(
          file
            .getZxy(z, x, y)
            .then(async (t) => {
              if (!t?.data) return null;
              const { data, size } = await pngPixels(t.data);
              return { x, y, size, h: decodeTerrarium(data, size) };
            })
            .catch(() => null),
        );
    const tiles = (await Promise.all(jobs)).filter((t): t is DemTile => !!t);
    return tiles.length ? new HeightField(z, tiles) : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ meshes (pure)

export interface GridMesh {
  positions: Float32Array;
  indices: Uint32Array;
  /** Lon, lat of each vertex (for the photo's coordinates). */
  lonlat: Float64Array;
}

/**
 * A square grid of half-size `half` and spacing `step` around the origin, heights from `height(x, y)`. `hole`: leave
 * the cells inside this half-size open (the outer ring). `skirt`: hang a strip this far down from the outer edge.
 */
export function gridMesh(f: Frame, half: number, step: number, height: (x: number, y: number) => number, hole = 0, skirt = 0): GridMesh {
  const n = Math.round((2 * half) / step);
  const pos: number[] = [];
  const ll: number[] = [];
  const idx: number[] = [];
  const add = (x: number, y: number, z: number) => {
    pos.push(x, y, z);
    const [lon, lat] = f.toLonLat([x, y]);
    ll.push(lon, lat);
    return pos.length / 3 - 1;
  };
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const x = -half + i * step, y = -half + j * step;
    add(x, y, height(x, y));
  }
  const at = (i: number, j: number) => j * (n + 1) + i;
  const eps = 1e-6;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x0 = -half + i * step, y0 = -half + j * step;
    if (hole > 0 && x0 >= -hole - eps && x0 + step <= hole + eps && y0 >= -hole - eps && y0 + step <= hole + eps) continue;
    const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
    idx.push(a, b, c, a, c, d);
  }
  if (skirt > 0) {
    // Walk the border counter-clockwise; each edge gets a quad hanging `skirt` down.
    const ring: number[] = [];
    for (let i = 0; i < n; i++) ring.push(at(i, 0));
    for (let j = 0; j < n; j++) ring.push(at(n, j));
    for (let i = n; i > 0; i--) ring.push(at(i, n));
    for (let j = n; j > 0; j--) ring.push(at(0, j));
    const low = ring.map((k) => add(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2] - skirt));
    for (let k = 0; k < ring.length; k++) {
      const k2 = (k + 1) % ring.length;
      idx.push(ring[k], low[k], low[k2], ring[k], low[k2], ring[k2]);
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx), lonlat: new Float64Array(ll) };
}

// ------------------------------------------------------------------ photo

export interface Mosaic {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  z: number;
  /** Top-left tile of the canvas. */
  x0: number;
  y0: number;
  nx: number;
  ny: number;
  /** The imagery on the canvas now: one source once final (a ring never mixes); while it loads, the outer photo
   * under the arriving tiles can add a second. */
  sources: Set<Source>;
  /** Tiles that loaded from nothing (the ring's mean colour). */
  missing: number;
  /** All tiles in (or the deadline passed); false while tiles still arrive over the backdrop. */
  final: boolean;
  /** The display adjustment on a fallback photo ('matched' from overlapping statistics, 'fixed' otherwise). */
  adjust: ColourTransform['kind'] | null;
}

export interface StitchOpts {
  signal?: AbortSignal;
  /** A coarser photo of the same ground to show under the tiles until they arrive (the outer ring). */
  backdrop?: Promise<Mosaic | null>;
  /** Called (at most every PROGRESS_MS) with a fresh Mosaic object while tiles arrive. */
  onProgress?: (m: Mosaic) => void;
  /** Deadlines of the PEMA and fallback phases (ms). */
  pemaMs?: number;
  fallbackMs?: number;
}

/** Texture coordinates of a lon/lat on a mosaic (v up, as three.js flips canvas textures). */
export function mosaicUV(m: Pick<Mosaic, 'z' | 'x0' | 'y0' | 'nx' | 'ny'>, lon: number, lat: number): P2 {
  const [tx, ty] = tileXY(lon, lat, m.z);
  return [(tx - m.x0) / m.nx, 1 - (ty - m.y0) / m.ny];
}

const tileUrl = (tpl: string, z: number, x: number, y: number) => tpl.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));

function loadImage(url: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    if (signal?.aborted) return rej(new Error('aborted'));
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    const stop = () => {
      img.src = '';
      rej(new Error('aborted'));
    };
    img.onload = () => {
      signal?.removeEventListener('abort', stop);
      if (img.naturalWidth > 0) res(img);
      else rej(new Error('empty'));
    };
    img.onerror = () => {
      signal?.removeEventListener('abort', stop);
      rej(new Error('tile'));
    };
    signal?.addEventListener('abort', stop, { once: true });
    img.src = url;
  });
}

/** One queue per server, shared by every photo of the session. */
const pemaQueue = limiter(POOL);
const fallbackQueue = limiter(POOL);
const PROGRESS_MS = 1000;
const NEUTRAL = '#8a8a80';

/** Finished photos of this session by zoom and box (about 40 MB a lot, so only the last few lots). */
const done = new Map<string, Mosaic>();
const KEEP = 8;
const keyOf = (box: [number, number, number, number], z: number) => `${z}:${box.map((v) => v.toFixed(7)).join(',')}`;
/** For tests: forget the session's photos. */
export const clearAerialCache = () => done.clear();

/** A tile image and how to cut it: `k` > 1 is a coarser tile whose (x % k, y % k) part covers this tile. */
interface Got {
  img: HTMLImageElement;
  k: number;
}

/**
 * The aerial photo over a lon/lat box at zoom z, as one canvas of one source (aerialPolicy.ts). PEMA gaps come from
 * PEMA's parent tile; a fallback ring is Esri (at most z19, its parent tile's part scaled up), colour-matched.
 * Rejects only when the signal aborts.
 */
export async function stitchAerial(box: [number, number, number, number], z: number, opts: StitchOpts = {}): Promise<Mosaic> {
  const key = keyOf(box, z);
  const hit = done.get(key);
  if (hit) {
    done.delete(key);
    done.set(key, hit);
    return hit;
  }
  const { signal } = opts;
  const t0 = performance.now();
  const r = tileRange(box, z);
  const nx = r.x1 - r.x0 + 1, ny = r.y1 - r.y0 + 1;
  const canvas = document.createElement('canvas');
  canvas.width = nx * 256;
  canvas.height = ny * 256;
  const ctx = canvas.getContext('2d', { willReadFrequently: false })!;
  ctx.fillStyle = NEUTRAL;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const m: Mosaic = { canvas, z, x0: r.x0, y0: r.y0, nx, ny, sources: new Set(), missing: 0, final: false, adjust: null };
  const keys: P2[] = [];
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) keys.push([x, y]);

  const draw = ([x, y]: P2, g: Got) => {
    const s = 256 / g.k;
    ctx.drawImage(g.img, (x % g.k) * s, (y % g.k) * s, s, s, (x - r.x0) * 256, (y - r.y0) * 256, 256, 256);
  };

  // Progressive drawing: tiles as they arrive, over the backdrop where they have not yet.
  const drawn = new Set<string>();
  const tileSources = new Set<Source>();
  let backdrop = false, finished = false, timer: ReturnType<typeof setTimeout> | null = null;
  const emit = () => {
    timer = null;
    if (finished || signal?.aborted || !opts.onProgress) return;
    if (!backdrop && drawn.size < keys.length / 2) return;
    // Between the PEMA tries and a switch to the fallback, both can be on the canvas: show nothing new until the
    // final photo, rather than a patchwork.
    if (tileSources.size > 1) return;
    opts.onProgress({ ...m, sources: new Set(m.sources) });
  };
  const later = () => void (timer ??= setTimeout(emit, PROGRESS_MS));
  void opts.backdrop?.then((b) => {
    if (!b || finished || signal?.aborted) return;
    const k = 2 ** (z - b.z);
    if (!(k >= 1)) return;
    const s = 256 / k;
    for (const [x, y] of keys) {
      if (drawn.has(`${x}/${y}`)) continue;
      const bx = Math.floor(x / k) - b.x0, by = Math.floor(y / k) - b.y0;
      if (bx < 0 || by < 0 || bx >= b.nx || by >= b.ny) continue;
      ctx.drawImage(b.canvas as HTMLCanvasElement, bx * 256 + (x % k) * s, by * 256 + (y % k) * s, s, s, (x - r.x0) * 256, (y - r.y0) * 256, 256, 256);
    }
    b.sources.forEach((src) => m.sources.add(src));
    backdrop = true;
    later();
  });

  // Tiles of the ring's own source that come in after its deadline: drawn in (with the same colour match) later.
  const late: [P2, Got][] = [];
  let lateDraw: ((k: P2, g: Got) => void) | null = null;

  // Fallback tiles: one coarser image can serve several tiles; ask for it once.
  const fz = Math.min(z, FALLBACK_MAX_Z), fk = 2 ** (z - fz);
  const shared = new Map<string, Promise<HTMLImageElement>>();
  const fallback = ([x, y]: P2, s: AbortSignal): Promise<Got> => {
    const url = tileUrl(FALLBACK_TILES, fz, Math.floor(x / fk), Math.floor(y / fk));
    let p = shared.get(url);
    if (!p) {
      p = loadImage(url, s);
      shared.set(url, p);
      p.catch(() => shared.delete(url));
    }
    return p.then((img) => ({ img, k: fk }));
  };

  // PEMA's parent tiles for its gaps: four tiles share one parent; ask for it once.
  const parents = new Map<string, Promise<HTMLImageElement>>();
  const pemaGap = ([x, y]: P2, s: AbortSignal): Promise<Got> => {
    const url = tileUrl(AERIAL_TILES, z - 1, x >> 1, y >> 1);
    let p = parents.get(url);
    if (!p) {
      p = loadImage(url, s);
      parents.set(url, p);
      p.catch(() => parents.delete(url));
    }
    return p.then((img) => ({ img, k: 2 }));
  };

  const ring = await loadRing<P2, Got>(
    keys,
    {
      pema: ([x, y], s) => loadImage(tileUrl(AERIAL_TILES, z, x, y), s).then((img) => ({ img, k: 1 })),
      pemaGap,
      fallback,
      onLate: (k, g) => (lateDraw ? lateDraw(k, g) : late.push([k, g])),
      onTile: (k, g, src) => {
        draw(k, g);
        drawn.add(`${k[0]}/${k[1]}`);
        tileSources.add(src);
        m.sources.add(src);
        later();
      },
    },
    { pemaQueue, fallbackQueue, signal, pemaMs: opts.pemaMs, fallbackMs: opts.fallbackMs },
  );
  finished = true;
  if (timer) clearTimeout(timer);

  // The final photo: only the ring's source, on a clear canvas (transparent where nothing loaded).
  const paint = (list: Iterable<[P2, Got]>) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const [k, g] of list) draw(k, g);
  };
  const pixels = () => ctx.getImageData(0, 0, canvas.width, canvas.height);
  let adjust: ColourTransform | null = null;
  if (ring.source === 'fallback' && ring.got.size) {
    // Statistics of both sources over the tiles that loaded from both (PEMA first, then Esri, same cells).
    const both = [...ring.got.keys()].filter((k) => ring.pemaGot.has(k));
    let ref = null, src = null;
    if (both.length >= 4) {
      paint(both.map((k) => [k, ring.pemaGot.get(k)!] as [P2, Got]));
      ref = channelStats(pixels().data, 3);
      paint(both.map((k) => [k, ring.got.get(k)!] as [P2, Got]));
      src = channelStats(pixels().data, 3);
    }
    adjust = matchTransform(ref, src);
  }
  paint(ring.got);
  const img = pixels();
  if (adjust) applyTransform(img.data, adjust);
  const pxM = tilePxM(z, (box[1] + box[3]) / 2);
  shadeLift(img.data, canvas.width, canvas.height, pxM);
  const mean = channelStats(img.data, 5);
  ctx.putImageData(img, 0, 0);
  // Tiles that loaded from nothing: the ring's mean colour (or a soft neutral when nothing loaded).
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = mean.n ? `rgb(${mean.mean.map(Math.round).join(',')})` : NEUTRAL;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'source-over';

  m.sources = new Set(ring.got.size ? [ring.source] : []);
  m.missing = ring.missing.length;
  m.adjust = adjust?.kind ?? null;
  m.final = true;
  const report = () => {
    if (typeof window === 'undefined') return;
    const w = window as { __bhAerial?: Record<string, unknown> };
    w.__bhAerial = { ...w.__bhAerial, [`z${z}`]: { source: ring.source, tiles: keys.length, missing: m.missing, pemaFailed: ring.pemaFailed, adjust: m.adjust, ms: Math.round(performance.now() - t0) } };
  };
  const keep = () => {
    if (m.missing) return; // a photo with holes is not kept: the next opening tries again
    done.set(key, m);
    while (done.size > KEEP) done.delete(done.keys().next().value!);
  };
  report();
  keep();
  let lateTimer: ReturnType<typeof setTimeout> | null = null;
  lateDraw = (k, g) => {
    if (signal?.aborted || !ring.missing.some((q) => q[0] === k[0] && q[1] === k[1])) return;
    const t = document.createElement('canvas');
    t.width = t.height = 256;
    const tc = t.getContext('2d')!;
    const s = 256 / g.k;
    tc.drawImage(g.img, (k[0] % g.k) * s, (k[1] % g.k) * s, s, s, 0, 0, 256, 256);
    const d = tc.getImageData(0, 0, 256, 256);
    if (adjust) applyTransform(d.data, adjust);
    shadeLift(d.data, 256, 256, pxM);
    tc.putImageData(d, 0, 0);
    ctx.drawImage(t, (k[0] - r.x0) * 256, (k[1] - r.y0) * 256);
    m.missing = Math.max(0, m.missing - 1);
    report();
    keep();
    lateTimer ??= setTimeout(() => {
      lateTimer = null;
      if (!signal?.aborted) opts.onProgress?.({ ...m, sources: new Set(m.sources) });
    }, PROGRESS_MS);
  };
  for (const [k, g] of late.splice(0)) lateDraw(k, g);
  return m;
}
