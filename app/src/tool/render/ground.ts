// The ground of the full-screen 3D view: the place's terrain under the aerial photo.
//   Heights: the place's terrain.pmtiles (terrain.ts: 256 px Terrarium PNG, h = R x 256 + G + B / 256 - 32768 m),
//   read at its deepest zoom and sampled bilinearly. No file, or a tile missing: flat ground at the datum.
//   Meshes: an inner square (INNER_HALF either side of the origin) on a fine grid with a skirt, and an outer square
//   out to OUTER_HALF on a coarse grid with the inner square left open; the far edge melts into the fog.
//   Photo: PEMA tiles (aerial.ts) stitched into one canvas per mesh, z20 inside and z17 outside, so nothing shows a
//   tile seam. A tile PEMA does not give comes from the fallback imagery (its z19 parent at most), and the credit line
//   names whichever was used.
// Plan coordinates: metres, x east, y north, from the origin (lon0, lat0); heights in metres above the scene datum.
import type { TerrainInfo } from '../terrain';
import { AERIAL_TILES, FALLBACK_TILES } from '../aerial';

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
  /** Which imagery was used: 'pema', 'fallback' or both. */
  sources: Set<'pema' | 'fallback'>;
  /** Tiles that loaded from neither. */
  missing: number;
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
    img.onload = () => (img.naturalWidth > 0 ? res(img) : rej(new Error('empty')));
    img.onerror = () => rej(new Error('tile'));
    signal?.addEventListener('abort', () => {
      img.src = '';
      rej(new Error('aborted'));
    });
    img.src = url;
  });
}

/** Run jobs with at most `k` at a time. */
async function pool<T>(jobs: (() => Promise<T>)[], k: number): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(k, jobs.length) }, async () => {
      while (next < jobs.length) {
        const i = next++;
        out[i] = await jobs[i]();
      }
    }),
  );
  return out;
}

/**
 * The aerial photo over a lon/lat box at zoom z, as one canvas. Each tile: PEMA, then the fallback imagery (at most
 * z19, its parent tile's quarter scaled up). Tiles that load from neither stay a soft neutral.
 */
export async function stitchAerial(box: [number, number, number, number], z: number, signal?: AbortSignal): Promise<Mosaic> {
  const r = tileRange(box, z);
  const nx = r.x1 - r.x0 + 1, ny = r.y1 - r.y0 + 1;
  const canvas = document.createElement('canvas');
  canvas.width = nx * 256;
  canvas.height = ny * 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#8a8a80';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const m: Mosaic = { canvas, z, x0: r.x0, y0: r.y0, nx, ny, sources: new Set(), missing: 0 };
  let pemaFails = 0;
  const jobs: (() => Promise<void>)[] = [];
  for (let x = r.x0; x <= r.x1; x++)
    for (let y = r.y0; y <= r.y1; y++)
      jobs.push(async () => {
        const dx = (x - r.x0) * 256, dy = (y - r.y0) * 256;
        // After several PEMA failures in a row the server is down: go straight to the fallback.
        if (pemaFails < 6) {
          try {
            const img = await loadImage(tileUrl(AERIAL_TILES, z, x, y), signal);
            ctx.drawImage(img, dx, dy, 256, 256);
            m.sources.add('pema');
            pemaFails = 0;
            return;
          } catch {
            if (signal?.aborted) return;
            pemaFails++;
          }
        }
        const fz = Math.min(z, FALLBACK_MAX_Z), k = 2 ** (z - fz);
        try {
          const img = await loadImage(tileUrl(FALLBACK_TILES, fz, Math.floor(x / k), Math.floor(y / k)), signal);
          const s = 256 / k;
          ctx.drawImage(img, (x % k) * s, (y % k) * s, s, s, dx, dy, 256, 256);
          m.sources.add('fallback');
        } catch {
          m.missing++;
        }
      });
  await pool(jobs, 8);
  return m;
}
