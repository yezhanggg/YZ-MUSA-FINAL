// Procedural finish textures, painted in plain JS into float buffers: albedo + a height field (for a normal map).
// No canvas, no images, no randomness between runs (seeded): the same finish paints the same pixels in the browser and
// in node tests. Every pattern tiles seamlessly: shapes that cross an edge are painted again on the other side and the
// noise is periodic. textures.ts turns a painted Buf into THREE.CanvasTextures and swatches.
//
// Units: a Buf covers `tile` metres (tileOf) at `ppm` pixels per metre. Painters work in pixels.
import type { FinishDef, Tex } from './finishes';

export type RGB = [number, number, number];
export interface TileSize { w: number; h: number }

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const hexRGB = (s: string): RGB => [parseInt(s.slice(1, 3), 16) / 255, parseInt(s.slice(3, 5), 16) / 255, parseInt(s.slice(5, 7), 16) / 255];
const mul = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

// ------------------------------------------------------------------ seeded randomness + periodic noise
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const seedOf = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};
function hash(x: number, y: number, s: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Value noise, periodic with integer periods px, py (lattice units). */
function vnoise(x: number, y: number, px: number, py: number, s: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const x0 = ((xi % px) + px) % px, y0 = ((yi % py) + py) % py;
  const x1 = (x0 + 1) % px, y1 = (y0 + 1) % py;
  const a = hash(x0, y0, s), b = hash(x1, y0, s), c = hash(x0, y1, s), d = hash(x1, y1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Periodic fBm over tile coords u, v in [0, 1): `fx`, `fy` = integer cycles across the tile at the base octave. 0..1. */
export function fbm(u: number, v: number, fx: number, fy: number, oct: number, s: number): number {
  let sum = 0, amp = 0.5, norm = 0, f = 1;
  for (let i = 0; i < oct; i++) {
    const px = Math.max(1, Math.round(fx * f)), py = Math.max(1, Math.round(fy * f));
    sum += amp * vnoise(u * px, v * py, px, py, s + i * 101);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

// ------------------------------------------------------------------ the buffer
export class Buf {
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
  /** Height 0..1 (normal map source). */
  readonly h: Float32Array;
  constructor(readonly W: number, readonly H: number, readonly ppm: number) {
    const n = W * H;
    this.r = new Float32Array(n);
    this.g = new Float32Array(n);
    this.b = new Float32Array(n);
    this.h = new Float32Array(n);
  }
  fill(c: RGB, h = 0) {
    this.r.fill(c[0]);
    this.g.fill(c[1]);
    this.b.fill(c[2]);
    this.h.fill(h);
  }
  blend(i: number, c: RGB, a: number, h?: number) {
    if (a <= 0) return;
    if (a >= 1) {
      this.r[i] = c[0]; this.g[i] = c[1]; this.b[i] = c[2];
      if (h !== undefined) this.h[i] = h;
      return;
    }
    this.r[i] += (c[0] - this.r[i]) * a;
    this.g[i] += (c[1] - this.g[i]) * a;
    this.b[i] += (c[2] - this.b[i]) * a;
    if (h !== undefined) this.h[i] += (h - this.h[i]) * a;
  }
  /** Run `fn` for every wrapped copy of a box [x, x+w) x [y, y+h) (px) that touches the tile. */
  wrap(x: number, y: number, w: number, h: number, fn: (ox: number, oy: number) => void) {
    for (const ox of [0, -this.W, this.W]) {
      if (x + ox >= this.W || x + w + ox <= 0) continue;
      for (const oy of [0, -this.H, this.H]) {
        if (y + oy >= this.H || y + h + oy <= 0) continue;
        fn(ox, oy);
      }
    }
  }
  /**
   * An axis-aligned rectangle with exact edge coverage (anti-aliased). `shade(lx, ly)` = colour at local pixel coords
   * from the rect's top-left; `height` a number or a function of the same coords.
   */
  rect(x: number, y: number, w: number, h: number, shade: (lx: number, ly: number) => RGB, height?: number | ((lx: number, ly: number) => number)) {
    if (w <= 0 || h <= 0) return;
    this.wrap(x, y, w, h, (ox, oy) => {
      const x0 = x + ox, y0 = y + oy;
      const i0 = Math.max(0, Math.floor(x0)), i1 = Math.min(this.W - 1, Math.ceil(x0 + w) - 1);
      const j0 = Math.max(0, Math.floor(y0)), j1 = Math.min(this.H - 1, Math.ceil(y0 + h) - 1);
      for (let j = j0; j <= j1; j++) {
        const cy = Math.min(j + 1, y0 + h) - Math.max(j, y0);
        if (cy <= 0) continue;
        for (let i = i0; i <= i1; i++) {
          const cx = Math.min(i + 1, x0 + w) - Math.max(i, x0);
          if (cx <= 0) continue;
          const lx = i + 0.5 - x0, ly = j + 0.5 - y0;
          const hv = height === undefined ? undefined : typeof height === 'number' ? height : height(lx, ly);
          this.blend(j * this.W + i, shade(lx, ly), cx * cy, hv);
        }
      }
    });
  }
  /** A filled shape given by a signed distance (px, negative inside) around (cx, cy) within radius `reach`. */
  sdf(cx: number, cy: number, reach: number, dist: (dx: number, dy: number) => number, shade: (dx: number, dy: number, d: number) => RGB, height?: number | ((d: number) => number)) {
    this.wrap(cx - reach, cy - reach, 2 * reach, 2 * reach, (ox, oy) => {
      const x0 = cx + ox, y0 = cy + oy;
      const i0 = Math.max(0, Math.floor(x0 - reach)), i1 = Math.min(this.W - 1, Math.ceil(x0 + reach));
      const j0 = Math.max(0, Math.floor(y0 - reach)), j1 = Math.min(this.H - 1, Math.ceil(y0 + reach));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const dx = i + 0.5 - x0, dy = j + 0.5 - y0;
          const d = dist(dx, dy);
          const a = clamp01(0.5 - d);
          if (a <= 0) continue;
          this.blend(j * this.W + i, shade(dx, dy, d), a, height === undefined ? undefined : typeof height === 'number' ? height : height(d));
        }
      }
    });
  }
  /** Per-pixel pass over the whole tile (u, v in tile coords 0..1). */
  each(fn: (i: number, u: number, v: number, x: number, y: number) => void) {
    const { W, H } = this;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) fn(y * W + x, (x + 0.5) / W, (y + 0.5) / H, x, y);
  }
  /** Multiply albedo by k(u, v) (and optionally add to height). */
  modulate(k: (u: number, v: number, x: number, y: number) => number, hk?: (u: number, v: number, x: number, y: number) => number) {
    this.each((i, u, v, x, y) => {
      const m = k(u, v, x, y);
      this.r[i] *= m; this.g[i] *= m; this.b[i] *= m;
      if (hk) this.h[i] += hk(u, v, x, y);
    });
  }
}

// ------------------------------------------------------------------ tile sizes (metres one texture covers)
const roundUp = (x: number, step: number) => Math.max(step, Math.round(x / step) * step);
export function tileOf(tex: Tex): TileSize {
  switch (tex.t) {
    case 'plank': return { w: Math.max(2.4, 2 * tex.l), h: roundUp(1.2, tex.w) };
    case 'herring': {
      const P = 2 * tex.l;
      const k = Math.max(1, Math.round(0.6 / P));
      return { w: P * k, h: P * k };
    }
    case 'tile': {
      const period = tex.bond === 0 ? 1 : tex.bond === 0.5 ? 2 : 3;
      const nx = Math.max(2, Math.round(1.2 / tex.w));
      const ny = period * Math.max(1, Math.round(1.2 / (tex.h * period)));
      return { w: nx * tex.w, h: ny * tex.h };
    }
    case 'hex': return { w: 12 * tex.s, h: 7 * tex.s * Math.sqrt(3) };
    case 'terrazzo': return { w: 0.8, h: 0.8 };
    case 'concrete': return { w: 2, h: 2 };
    case 'carpet': return { w: 0.5, h: 0.5 };
    case 'paint': return { w: 1, h: 1 };
    case 'board': return { w: roundUp(1.2, tex.s), h: 1.2 };
    case 'lap': return { w: 2.4, h: roundUp(1.2, tex.e) };
    case 'shingle': return { w: 2.4, h: roundUp(1.2, tex.e) };
    case 'brick': return { w: 6 * 0.2032, h: 18 * 0.0677 };
    case 'stucco': return { w: 1, h: 1 };
    case 'seam': return { w: 2 * tex.s, h: 2 * tex.s };
    case 'membrane': return { w: 3.05, h: 3.05 };
    case 'slab': return { w: 1.2, h: 1.2 };
    case 'butcher': return { w: 1.2, h: roundUp(0.6, tex.w) };
    case 'cabinet': return { w: 1, h: 1 };
    case 'weave': return { w: 0.3, h: 0.3 };
    case 'leather': return { w: 0.4, h: 0.4 };
    case 'grain': return { w: 1, h: 1 };
    case 'metal': return { w: 0.5, h: 0.5 };
  }
}

/** How strongly the height field bends the normals (0 = no normal map). */
export function normalStrength(tex: Tex): number {
  switch (tex.t) {
    case 'plank': return tex.grain === 'cork' ? 1.2 : 1.6;
    case 'herring': return 1.6;
    case 'tile': return tex.w < 0.15 ? 2.2 : 2.8;
    case 'hex': return 2.2;
    case 'carpet': return 2.2;
    case 'board': return 4;
    case 'lap': return 5;
    case 'shingle': return tex.kind === 'asphalt' ? 3 : 4.5;
    case 'brick': return 3;
    case 'stucco': return 2;
    case 'seam': return 4;
    case 'weave': return 1.6;
    case 'leather': return 1.4;
    case 'concrete': return 0.6;
    case 'paint': return 0.35;
    case 'membrane': return 1;
    default: return 0;
  }
}

// ------------------------------------------------------------------ material shaders
/** Wood figure at a point: x along the grain (m), y across (m). Returns a multiplier around 1. */
function wood(x: number, y: number, kind: 'oak' | 'walnut' | 'maple' | 'lvp', p: number[]): number {
  const freq = kind === 'walnut' ? 140 : kind === 'maple' ? 260 : 190;
  const depth = kind === 'walnut' ? 0.22 : kind === 'maple' ? 0.07 : kind === 'lvp' ? 0.09 : 0.15;
  const warp = 0.9 * Math.sin(x * 1.3 + p[0]) + 0.45 * Math.sin(x * 3.7 + p[1]) + 0.18 * Math.sin(x * 9.1 + p[2]);
  // cathedral arches: rings bend around a centre line that drifts along the board
  const c = 0.5 * Math.sin(x * 0.8 + p[3]);
  const phase = y * freq + warp + 2.2 * (y - c * 0.05) * (y - c * 0.05) * freq * 0.6;
  const f = phase - Math.floor(phase);
  const line = smooth(0.5, 0.82, f) * (1 - smooth(0.86, 1, f)) * (0.7 + 0.3 * Math.sin(phase * 0.37 + p[5]));
  const streak = 0.5 + 0.5 * Math.sin(y * freq * 7.3 + Math.sin(x * 2.1 + p[4]) * 3 + p[5]);
  const low = 0.5 + 0.5 * Math.sin(x * 0.9 + p[6]) * Math.sin(y * 13 + p[7]);
  return 1 - depth * line - 0.05 * streak * (kind === 'maple' ? 0.5 : 1) + 0.05 * (low - 0.5);
}
const phases = (r: () => number) => Array.from({ length: 8 }, () => r() * Math.PI * 2);

/** A vein field (0 = no vein, 1 = vein) periodic over the tile: `a`, `b` integer cycles, warp from fbm. */
function vein(u: number, v: number, a: number, b: number, s: number, width: number): number {
  const w = fbm(u, v, 2, 2, 5, s) * 2.4 + fbm(u, v, 6, 6, 3, s + 9) * 0.45;
  const t = Math.abs(Math.sin((u * a + v * b + w) * Math.PI));
  return 1 - smooth(0, width, t);
}

// ------------------------------------------------------------------ painters
function paintPlanks(B: Buf, tex: Extract<Tex, { t: 'plank' }>, base: RGB, r: () => number, tile: TileSize) {
  const pw = tex.w * B.ppm;
  const rows = Math.round(tile.h / tex.w);
  B.fill(mul(base, 0.45), 0);
  const gap = Math.max(0.6, 0.0006 * B.ppm); // ~0.6 mm joint
  for (let j = 0; j < rows; j++) {
    let x = r() * B.W;
    const end = x + B.W;
    while (x < end - 1) {
      const fixed = tex.grain === 'lvp' || tex.grain === 'cork';
      let L = (fixed ? tex.l : tex.l * (0.35 + 0.65 * r())) * B.ppm;
      if (end - (x + L) < 0.3 * tex.l * B.ppm) L = end - x; // no slivers: the last plank takes the rest
      L = Math.min(L, end - x);
      const tone = 1 + (r() * 2 - 1) * tex.tone;
      const warm = (r() * 2 - 1) * tex.tone * 0.5;
      const ph = phases(r);
      const col: RGB = [base[0] * (tone + warm * 0.4), base[1] * tone, base[2] * (tone - warm * 0.5)];
      const y0 = j * pw;
      const knot = tex.grain === 'oak' || tex.grain === 'walnut' ? (r() < 0.35 ? { x: r() * L, y: (0.2 + 0.6 * r()) * pw, s: (0.006 + r() * 0.01) * B.ppm } : null) : null;
      B.rect(x + gap / 2, y0 + gap / 2, L - gap, pw - gap, (lx, ly) => {
        let k: number;
        if (tex.grain === 'cork') {
          const n = hash(Math.floor((x + lx) / 1.2), Math.floor((y0 + ly) / 1.2), 7) * 0.5 + hash(Math.floor((x + lx) / 3), Math.floor((y0 + ly) / 3), 8) * 0.5;
          k = 0.86 + 0.26 * n - (n > 0.93 ? 0.25 : 0);
        } else k = wood(lx / B.ppm, ly / B.ppm, tex.grain, ph);
        if (knot) {
          const dx = (lx - knot.x) / (knot.s * 2.2), dy = (ly - knot.y) / knot.s;
          const d2 = dx * dx + dy * dy;
          if (d2 < 9) k *= 1 - 0.35 * Math.exp(-d2 * 1.4) - 0.06 * Math.sin(Math.sqrt(d2) * 6) * Math.exp(-d2 * 0.4);
        }
        // micro bevel along the long edges
        const e = Math.min(ly, pw - gap - ly);
        if (e < 1.5) k *= 0.9 + 0.067 * e;
        return mul(col, k);
      }, (lx, ly) => {
        const e = Math.min(ly, pw - gap - ly, lx, L - gap - lx);
        return 0.6 + 0.4 * smooth(0, 2.5, e);
      });
      x += L;
    }
  }
}

function paintHerring(B: Buf, tex: Extract<Tex, { t: 'herring' }>, base: RGB, r: () => number, f: FinishDef) {
  const w = tex.w * B.ppm, l = tex.l * B.ppm;
  const stone = f.kind === 'tile';
  const grout: RGB = stone ? [0.86, 0.85, 0.83] : mul(base, 0.45);
  B.fill(grout, stone ? 0.15 : 0);
  const gap = stone ? Math.max(0.8, 0.0015 * B.ppm) : Math.max(0.6, 0.0006 * B.ppm);
  const n = Math.round(tex.l / tex.w);
  const seen = new Set<string>();
  const P = 2 * l;
  const veinSeed = Math.floor(r() * 1000);
  for (let s = -6; s <= 6; s++) {
    for (let k = -4 * n - 4; k <= 4 * n + 4; k++) {
      for (const vert of [true, false]) {
        // staircase step (w, -w), staircase shift T = (l + w, l - w) (see the report: period 2l x 2l)
        let x = k * w + s * (l + w) + (vert ? 0 : w);
        let y = -k * w + s * (l - w) + (vert ? 0 : l - w);
        x = ((x % P) + P) % P;
        y = ((y % P) + P) % P;
        const key = `${vert}|${Math.round(x)}|${Math.round(y)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const bw = vert ? w : l, bh = vert ? l : w;
        const tone = 1 + (r() * 2 - 1) * tex.tone;
        const ph = phases(r);
        for (let ox = 0; ox < B.W; ox += P) for (let oy = 0; oy < B.H; oy += P) {
          B.rect(x + ox + gap / 2, y + oy + gap / 2, bw - gap, bh - gap, (lx, ly) => {
            if (stone) {
              const u = (x + ox + lx) / B.W, v = (y + oy + ly) / B.H;
              return mul(base, tone * (1 - 0.16 * vein(u, v, 1, 2, veinSeed, 0.025) - 0.05 * vein(u, v, 3, 1, veinSeed + 7, 0.05)));
            }
            const along = vert ? ly : lx, across = vert ? lx : ly;
            return mul(base, tone * wood(along / B.ppm, across / B.ppm, 'oak', ph));
          }, (lx, ly) => 0.6 + 0.4 * smooth(0, 2, Math.min(lx, ly, bw - gap - lx, bh - gap - ly)));
        }
      }
    }
  }
}

function paintTiles(B: Buf, tex: Extract<Tex, { t: 'tile' }>, base: RGB, r: () => number, tile: TileSize, f: FinishDef) {
  const tw = tex.w * B.ppm, th = tex.h * B.ppm;
  const nx = Math.round(tile.w / tex.w), ny = Math.round(tile.h / tex.h);
  const grout = hexRGB(tex.grout);
  B.fill(grout, 0);
  B.modulate((u, v) => 0.94 + 0.12 * fbm(u, v, 40, 40, 2, 3)); // sandy grout
  const g = Math.max(0.7, tex.gw * B.ppm);
  const slate = f.id === 'floor.slate';
  for (let j = 0; j < ny; j++) {
    const off = ((j * tex.bond) % 1) * tw;
    for (let i = 0; i < nx; i++) {
      const tone = 1 + (r() * 2 - 1) * tex.tone;
      const hue = (r() * 2 - 1) * tex.tone * 0.35;
      const col: RGB = [base[0] * (tone + hue), base[1] * tone, base[2] * (tone - hue)];
      const s = Math.floor(r() * 1e6);
      const x0 = i * tw + off, y0 = j * th;
      const bevel = tex.zellige ? 3.5 : tex.gloss ? 2.2 : 1.4;
      B.rect(x0 + g / 2, y0 + g / 2, tw - g, th - g, (lx, ly) => {
        const u = lx / (tw - g), v = ly / (th - g);
        let k = 1;
        if (tex.zellige) {
          k *= 0.88 + 0.24 * fbm(u, v, 2, 2, 3, s);
          const e = Math.min(u, v, 1 - u, 1 - v);
          k *= 0.9 + 0.1 * smooth(0, 0.12, e); // glaze pools darker at the edges
          if (hash(Math.floor(lx / 2), Math.floor(ly / 2), s) > 0.996) k *= 0.8; // pits
        } else if (slate) {
          k *= 0.82 + 0.3 * fbm(u, v, 3, 3, 5, s);
          k *= 1 - 0.08 * (Math.sin((u * 2 + fbm(u, v, 2, 2, 3, s + 3) * 3) * Math.PI * 4) * 0.5 + 0.5);
        } else {
          k *= 0.975 + 0.05 * fbm(u, v, 3, 3, 3, s);
          if (tex.vein) {
            const gu = (x0 + lx) / B.W, gv = (y0 + ly) / B.H;
            k *= 1 - 0.3 * vein(gu, gv, 1, 1, s % 97, 0.035) - 0.1 * vein(gu, gv, 2, 1, (s % 89) + 5, 0.08);
          }
        }
        return mul(col, k);
      }, (lx, ly) => {
        const e = Math.min(lx, ly, tw - g - lx, th - g - ly);
        let hgt = 0.35 + 0.65 * smooth(0, bevel, e);
        if (tex.zellige) hgt += 0.08 * (fbm(lx / (tw - g), ly / (th - g), 3, 3, 3, s + 1) - 0.5);
        if (slate) hgt += 0.25 * (fbm(lx / (tw - g), ly / (th - g), 4, 4, 5, s + 2) - 0.5);
        return hgt;
      });
    }
  }
}

function paintHex(B: Buf, tex: Extract<Tex, { t: 'hex' }>, base: RGB, r: () => number) {
  const s = tex.s * B.ppm;
  const grout = hexRGB(tex.grout);
  B.fill(grout, 0);
  const rowH = (s * Math.sqrt(3)) / 2;
  const rows = Math.round(B.H / rowH), cols = Math.round(B.W / s);
  const a = s / 2 - Math.max(0.6, tex.gw * B.ppm) / 2;
  const n0 = [1, 0], n1 = [0.5, Math.sqrt(3) / 2], n2 = [-0.5, Math.sqrt(3) / 2];
  const dist = (dx: number, dy: number) => Math.max(Math.abs(dx * n0[0] + dy * n0[1]), Math.abs(dx * n1[0] + dy * n1[1]), Math.abs(dx * n2[0] + dy * n2[1])) - a;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const cx = i * s + (j % 2 ? s / 2 : 0), cy = j * rowH;
      const tone = 1 + (r() * 2 - 1) * tex.tone;
      B.sdf(cx, cy, s * 0.62, dist, (_dx, _dy, d) => mul(base, tone * (0.97 + 0.03 * smooth(-2, 0, -d))), (d) => 0.35 + 0.65 * smooth(0, 1.8, -d));
    }
  }
}

function paintTerrazzo(B: Buf, tex: Extract<Tex, { t: 'terrazzo' }>, base: RGB, r: () => number) {
  B.fill(base, 0.5);
  B.modulate((u, v) => 0.96 + 0.08 * fbm(u, v, 6, 6, 4, 11) + (hash(Math.floor(u * B.W), Math.floor(v * B.H), 4) - 0.5) * 0.04);
  const chips = tex.chips.map(hexRGB);
  const areaM2 = (B.W / B.ppm) * (B.H / B.ppm);
  const count = Math.round(areaM2 * 5200);
  for (let c = 0; c < count; c++) {
    const big = r() < 0.12;
    const rad = (big ? 0.005 + r() * 0.007 : 0.0012 + r() * 0.0035) * B.ppm;
    if (rad < 0.6) continue;
    const col = mul(chips[Math.floor(r() * chips.length)], 0.92 + r() * 0.16);
    const lobes = 3 + Math.floor(r() * 4), ph = r() * 6.28, amp = 0.18 + r() * 0.2, rot = r() * 6.28, sq = 0.7 + r() * 0.3;
    B.sdf(r() * B.W, r() * B.H, rad * 1.5 + 1, (dx, dy) => {
      const x = dx * Math.cos(rot) - dy * Math.sin(rot), y = (dx * Math.sin(rot) + dy * Math.cos(rot)) / sq;
      const th = Math.atan2(y, x);
      return Math.hypot(x, y) - rad * (1 + amp * Math.sin(lobes * th + ph));
    }, () => col);
  }
}

function paintConcrete(B: Buf, base: RGB, tone: number, r: () => number) {
  B.fill(base, 0.5);
  B.each((i, u, v, x, y) => {
    const m = 1 + tone * 2 * (fbm(u, v, 3, 3, 5, 21) - 0.5) + 0.05 * (fbm(u, v, 24, 24, 3, 22) - 0.5) + (hash(x, y, 23) - 0.5) * 0.035;
    B.r[i] *= m; B.g[i] *= m; B.b[i] *= m * 0.995;
    B.h[i] = 0.5 + 0.3 * (fbm(u, v, 40, 40, 2, 24) - 0.5);
  });
  const pores = Math.round((B.W / B.ppm) * (B.H / B.ppm) * 260);
  for (let p = 0; p < pores; p++) {
    const rad = (0.0003 + r() * 0.0007) * B.ppm + 0.4;
    B.sdf(r() * B.W, r() * B.H, rad + 1, (dx, dy) => Math.hypot(dx, dy) - rad, () => mul(base, 0.72), 0.2);
  }
}

function paintCarpet(B: Buf, base: RGB) {
  const light = mul(base, 1.1), dark = mul(base, 0.84);
  B.each((i, u, v, x, y) => {
    const loops = fbm(u, v, 120, 120, 2, 31);
    const fiber = hash(x, y, 32);
    const heather = hash(Math.floor(x / 2), Math.floor(y / 2), 33);
    let c = mix(dark, light, 0.25 + 0.5 * loops + 0.25 * (fiber - 0.5));
    if (heather > 0.93) c = mul(c, 1.08);
    if (heather < 0.05) c = mul(c, 0.9);
    const low = 0.96 + 0.08 * fbm(u, v, 3, 3, 3, 34);
    B.r[i] = c[0] * low; B.g[i] = c[1] * low; B.b[i] = c[2] * low;
    B.h[i] = 0.3 + 0.5 * loops + 0.2 * fiber;
  });
}

function paintPaint(B: Buf, base: RGB) {
  B.fill(base, 0.5);
  B.each((i, u, v, x, y) => {
    const m = 1 + 0.025 * (fbm(u, v, 4, 4, 4, 41) - 0.5) + 0.012 * (hash(x, y, 42) - 0.5);
    B.r[i] *= m; B.g[i] *= m; B.b[i] *= m;
    B.h[i] = 0.5 + 0.5 * (fbm(u, v, 70, 70, 2, 43) - 0.5);
  });
}

function paintBoard(B: Buf, tex: Extract<Tex, { t: 'board' }>, base: RGB) {
  B.fill(base, 0);
  B.modulate((u, v) => 0.97 + 0.05 * fbm(u, v, 40, 2, 3, 51) + 0.03 * (fbm(u, v, 2, 2, 3, 52) - 0.5));
  const s = tex.s * B.ppm, bw = tex.bw * B.ppm;
  const n = Math.round(B.W / s);
  for (let k = 0; k < n; k++) {
    const x0 = k * s + s / 2 - bw / 2;
    // ambient shadow on the board next to each batten
    B.rect(x0 - 0.02 * B.ppm, 0, bw + 0.04 * B.ppm, B.H, (lx) => {
      const d = Math.min(Math.abs(lx - 0.02 * B.ppm), Math.abs(lx - 0.02 * B.ppm - bw)) / (0.02 * B.ppm);
      return mul(base, 0.86 + 0.14 * smooth(0, 1, d));
    });
    B.rect(x0, 0, bw, B.H, (lx, ly) => mul(base, (1.03 + 0.02 * fbm(lx / bw, ly / B.H, 2, 30, 3, 53 + k)) * (lx < 1.2 ? 0.92 : 1)), (lx) => smooth(0, 2.5, Math.min(lx, bw - lx)));
  }
}

function paintLap(B: Buf, tex: Extract<Tex, { t: 'lap' }>, base: RGB, r: () => number) {
  const e = tex.e * B.ppm;
  const n = Math.round(B.H / e);
  B.fill(base, 0);
  for (let k = 0; k < n; k++) {
    const y0 = k * e, s = 60 + k;
    const joints = tex.vinyl ? [] : r() < 0.6 ? [r() * B.W] : [];
    B.rect(0, y0, B.W, e, (lx, ly) => {
      const v = ly / e;
      let m = 0.9 + 0.1 * v; // the board tilts out toward its bottom edge
      if (v < 0.1) m *= 0.62 + 0.38 * smooth(0, 0.1, v); // shadow under the course above
      if (!tex.vinyl) m *= 0.97 + 0.06 * fbm(lx / B.W, (y0 + ly) / B.H, 6, 60, 3, s);
      else m *= 1 + 0.015 * (fbm(lx / B.W, (y0 + ly) / B.H, 8, 30, 2, s) - 0.5);
      for (const jx of joints) {
        const dd = Math.min(Math.abs(lx - jx), B.W - Math.abs(lx - jx));
        if (dd < 1.2) m *= 0.7;
      }
      return mul(base, m);
    }, (_lx, ly) => ly / e);
  }
}

function paintShingles(B: Buf, tex: Extract<Tex, { t: 'shingle' }>, base: RGB, r: () => number) {
  const e = tex.e * B.ppm;
  const n = Math.round(B.H / e);
  const dark = mul(base, 0.35);
  B.fill(dark, 0);
  const kind = tex.kind;
  for (let k = 0; k < n; k++) {
    const y0 = k * e;
    let x = r() * B.W;
    const end = x + B.W;
    while (x < end - 1) {
      const wmin = kind === 'slate' ? tex.w * 0.95 : kind === 'asphalt' ? tex.w * 0.35 : tex.w * 0.45;
      const wmax = kind === 'slate' ? tex.w * 1.05 : kind === 'asphalt' ? tex.w * 1.1 : tex.w * 1.6;
      let w = (wmin + r() * (wmax - wmin)) * B.ppm;
      if (end - (x + w) < wmin * B.ppm * 0.6) w = end - x;
      w = Math.min(w, end - x);
      const gap = kind === 'asphalt' ? 0.6 : kind === 'slate' ? Math.max(0.8, 0.004 * B.ppm) : Math.max(0.8, 0.005 * B.ppm);
      const tone = 1 + (r() * 2 - 1) * tex.tone;
      let col: RGB = mul(base, tone);
      if (kind === 'cedar' || kind === 'shake') {
        const t = r();
        col = t < 0.2 ? mix(col, [0.62, 0.38, 0.25], 0.25) : t > 0.85 ? mix(col, [0.66, 0.56, 0.42], 0.3) : col;
      }
      if (kind === 'asphalt' && r() < 0.45) col = mul(col, 0.72); // laminated shadow tabs
      const s = Math.floor(r() * 1e6);
      const drop = kind === 'shake' ? r() * 0.08 * e : 0;
      B.rect(x + gap / 2, y0 + drop, w - gap, e - drop, (lx, ly) => {
        const v = ly / (e - drop);
        let m = 0.86 + 0.14 * v;
        if (v < 0.14) m *= 0.55 + 0.45 * smooth(0, 0.14, v);
        if (kind === 'asphalt') {
          const g = hash(Math.floor(x + lx), Math.floor(y0 + ly), s);
          m *= 0.86 + 0.28 * g;
        } else if (kind === 'slate') {
          m *= 0.9 + 0.2 * fbm(lx / w, ly / e, 2, 2, 4, s);
        } else {
          m *= 0.88 + 0.2 * fbm(lx / w, ly / e, 2, 14, 3, s) + (kind === 'shake' ? 0.08 * (fbm(lx / w, ly / e, 3, 30, 2, s + 1) - 0.5) : 0);
        }
        return mul(col, m);
      }, (lx, ly) => {
        const v = ly / (e - drop);
        const edge = smooth(0, 1.5, Math.min(lx, w - gap - lx));
        return (0.2 + 0.8 * v) * edge + (kind === 'shake' ? 0.15 * (fbm(lx / w, ly / e, 3, 30, 2, s + 2) - 0.5) : 0);
      });
      x += w;
    }
  }
}

function paintBrick(B: Buf, tex: Extract<Tex, { t: 'brick' }>, base: RGB, r: () => number) {
  const L = 0.2032 * B.ppm, C = 0.0677 * B.ppm, joint = 0.0095 * B.ppm;
  const mortar = hexRGB(tex.mortar);
  B.fill(mortar, 0.1);
  B.modulate((u, v) => 0.92 + 0.14 * fbm(u, v, 60, 60, 2, 71));
  const rows = Math.round(B.H / C), cols = Math.round(B.W / L);
  for (let j = 0; j < rows; j++) {
    const off = j % 2 ? L / 2 : 0;
    for (let i = 0; i < cols; i++) {
      const tone = 1 + (r() * 2 - 1) * tex.tone;
      let col = mul(base, tone);
      if (!tex.painted && r() < 0.15) col = mix(col, [0.32, 0.16, 0.12], 0.35); // flashed headers
      const s = Math.floor(r() * 1e6);
      const bw = L - joint, bh = C - joint;
      B.rect(i * L + off + joint / 2, j * C + joint / 2, bw, bh, (lx, ly) => {
        const u = lx / bw, v = ly / bh;
        let m = 0.9 + 0.18 * fbm(u, v, 3, 1, 4, s) + (hash(Math.floor(lx), Math.floor(ly), s) - 0.5) * (tex.painted ? 0.03 : 0.1);
        const ed = Math.min(lx, ly, bw - lx, bh - ly);
        m *= 0.9 + 0.1 * smooth(0, 2.5, ed);
        return mul(col, m);
      }, (lx, ly) => {
        const ed = Math.min(lx, ly, bw - lx, bh - ly);
        return 0.25 + 0.75 * smooth(0, 1.8, ed) + 0.1 * (fbm(lx / bw, ly / bh, 4, 2, 3, s + 1) - 0.5);
      });
    }
  }
}

function paintStucco(B: Buf, base: RGB) {
  B.fill(base, 0.5);
  B.each((i, u, v, x, y) => {
    const blot = fbm(u, v, 4, 4, 5, 81);
    const sand = hash(x, y, 82);
    const m = 0.95 + 0.1 * blot + (sand - 0.5) * 0.05;
    B.r[i] *= m; B.g[i] *= m; B.b[i] *= m;
    B.h[i] = 0.55 * fbm(u, v, 30, 30, 3, 83) + 0.25 * sand + 0.2 * blot;
  });
}

function paintSeam(B: Buf, tex: Extract<Tex, { t: 'seam' }>, base: RGB) {
  B.fill(base, 0);
  B.each((i, u, v, x, y) => {
    let m = 0.97 + 0.06 * fbm(u, v, 2, 1, 3, 91);
    if (tex.galv) {
      const cell = hash(Math.floor((x + hash(Math.floor(y / 9), 0, 92) * 9) / 9), Math.floor(y / 7), 93);
      m *= 0.95 + 0.1 * cell;
    }
    B.r[i] *= m; B.g[i] *= m; B.b[i] *= m;
  });
  const s = tex.s * B.ppm, rib = 0.025 * B.ppm;
  const n = Math.round(B.W / s);
  for (let k = 0; k < n; k++) {
    const x0 = k * s - rib / 2;
    B.rect(x0, 0, rib, B.H, (lx) => mul(base, lx < rib * 0.35 ? 1.18 : lx > rib * 0.7 ? 0.72 : 1.02), (lx) => smooth(0, rib * 0.3, Math.min(lx, rib - lx)));
    // two faint stiffening ribs in each pan
    for (const f of [1 / 3, 2 / 3]) B.rect(k * s + f * s - 1, 0, 2, B.H, (lx) => mul(base, lx < 1 ? 1.04 : 0.96), 0.12);
  }
}

function paintMembrane(B: Buf, base: RGB) {
  B.fill(base, 0.2);
  B.modulate((u, v, x, y) => 0.975 + 0.04 * fbm(u, v, 5, 5, 4, 101) + (hash(x, y, 102) - 0.5) * 0.02, (u, v) => 0.1 * fbm(u, v, 20, 20, 2, 103));
  const lap = 0.06 * B.ppm;
  B.rect(B.W / 2, 0, lap, B.H, (lx) => mul(base, lx > lap - 1.5 ? 0.82 : 1.02), 0.8);
}

function paintSlab(B: Buf, tex: Extract<Tex, { t: 'slab' }>, base: RGB) {
  const specks = (tex.speck ?? []).map(hexRGB);
  const veinC = tex.vein ? hexRGB(tex.vein) : null;
  B.each((i, u, v, x, y) => {
    let c: RGB = mul(base, 1 + (tex.cloud ?? 0.03) * 2 * (fbm(u, v, 3, 3, 5, 111) - 0.5));
    if (specks.length) {
      const h = hash(x, y, 112);
      if (h < 0.22) c = mix(c, specks[Math.floor(hash(x, y, 113) * specks.length)], 0.55 + 0.45 * hash(x, y, 114));
    }
    if (veinC) {
      const vv = vein(u, v, 1, 1, 115, 0.04) * 0.8 + vein(u, v, 2, 3, 116, 0.02) * 0.5;
      c = mix(c, veinC, Math.min(1, vv) * 0.7);
    }
    B.r[i] = c[0]; B.g[i] = c[1]; B.b[i] = c[2]; B.h[i] = 0.5;
  });
}

function paintButcher(B: Buf, tex: Extract<Tex, { t: 'butcher' }>, base: RGB, r: () => number) {
  const w = tex.w * B.ppm;
  const rows = Math.round(B.H / w);
  B.fill(mul(base, 0.6), 0.5);
  for (let j = 0; j < rows; j++) {
    let x = r() * B.W;
    const end = x + B.W;
    while (x < end - 1) {
      let L = (0.3 + r() * 0.6) * B.ppm;
      if (end - (x + L) < 0.15 * B.ppm) L = end - x;
      L = Math.min(L, end - x);
      const t = r();
      const tone = 0.86 + 0.28 * t;
      const ph = phases(r);
      B.rect(x + 0.4, j * w + 0.4, L - 0.8, w - 0.8, (lx, ly) => mul(base, tone * wood(lx / B.ppm, ly / B.ppm + j * 0.01, 'maple', ph)), 0.5);
      x += L;
    }
  }
}

function paintGrain(B: Buf, base: RGB, dark: boolean) {
  B.each((i, u, v) => {
    const w = fbm(u, v, 1, 1, 3, 121) * 1.4 + fbm(u, v, 2, 1, 2, 122) * 0.35 + 0.6 * Math.abs(Math.sin((u + fbm(u, v, 1, 1, 2, 126) * 0.3) * Math.PI * 2)) * Math.sin(v * Math.PI * 2);
    const phase = v * 38 + w;
    const f = phase - Math.floor(phase);
    const late = smooth(0.52, 0.8, f) * (1 - smooth(0.84, 1, f)) * (0.6 + 0.4 * fbm(u, v, 2, 4, 2, 125));
    const pores = fbm(u, v, 5, 300, 2, 123);
    const m = 1 - (dark ? 0.18 : 0.14) * late - 0.1 * (pores - 0.5) + 0.05 * (fbm(u, v, 2, 2, 3, 124) - 0.5);
    B.r[i] = base[0] * m; B.g[i] = base[1] * m; B.b[i] = base[2] * m; B.h[i] = 0.5 - 0.3 * late;
  });
}

function paintWeave(B: Buf, kind: Extract<Tex, { t: 'weave' }>['kind'], base: RGB) {
  const p0 = kind === 'canvas' ? 2 : kind === 'linen' ? 3 : 4;
  // an even number of threads across the tile each way, so the over-under weave wraps
  const px = B.W / (2 * Math.max(1, Math.round(B.W / (2 * p0)))), py = B.H / (2 * Math.max(1, Math.round(B.H / (2 * p0))));
  B.each((i, u, v, x, y) => {
    let m = 1, hgt = 0.5;
    if (kind === 'linen' || kind === 'canvas') {
      const warp = Math.sin(((x % px) / px) * Math.PI), weft = Math.sin(((y % py) / py) * Math.PI);
      const over = (Math.floor(x / px) + Math.floor(y / py)) % 2 === 0;
      const t = over ? warp : weft;
      const slubX = fbm(u, v, 6, 160, 2, 131), slubY = fbm(u, v, 160, 6, 2, 132);
      m = 0.88 + 0.12 * t + (kind === 'linen' ? 0.14 * ((over ? slubY : slubX) - 0.5) : 0.04 * (slubX - 0.5));
      hgt = 0.3 + 0.7 * t;
    } else if (kind === 'boucle') {
      const n = vnoise(u * 230, v * 230, 230, 230, 133) * 0.65 + vnoise(u * 460, v * 460, 460, 460, 139) * 0.35;
      const loop = smooth(0.42, 0.72, n);
      m = 0.84 + 0.22 * loop + 0.05 * (fbm(u, v, 30, 30, 2, 134) - 0.5);
      hgt = loop;
    } else if (kind === 'wool') {
      const f = hash(Math.floor(x / 1.5), y, 135) * 0.6 + hash(x, Math.floor(y / 1.5), 136) * 0.4;
      m = 0.86 + 0.24 * f + 0.06 * (fbm(u, v, 4, 4, 3, 137) - 0.5);
      hgt = f;
    } else {
      // velvet: soft crush marks and sheen
      const s = fbm(u, v, 3, 3, 5, 138);
      m = 0.9 + 0.18 * s + 0.04 * (fbm(u, v, 40, 40, 2, 139) - 0.5);
      hgt = 0.5;
    }
    B.r[i] = base[0] * m; B.g[i] = base[1] * m; B.b[i] = base[2] * m; B.h[i] = hgt;
  });
}

function paintLeather(B: Buf, base: RGB) {
  B.each((i, u, v, x, y) => {
    const pebble = fbm(u, v, 140, 140, 2, 141);
    const cell = Math.abs(pebble - 0.5) * 2;
    const crease = 1 - smooth(0, 0.018, Math.abs(fbm(u, v, 4, 4, 4, 142) - 0.5));
    const patina = fbm(u, v, 3, 3, 4, 143);
    const m = (1 - 0.08 * (1 - cell) - 0.07 * crease) * (0.95 + 0.1 * patina) + (hash(x, y, 144) - 0.5) * 0.02;
    B.r[i] = base[0] * m; B.g[i] = base[1] * m; B.b[i] = base[2] * m; B.h[i] = 0.5 + 0.4 * cell - 0.3 * crease;
  });
}

function paintMetal(B: Buf, base: RGB, brushed: boolean) {
  B.each((i, u, v, x, y) => {
    const m = brushed ? 0.95 + 0.1 * fbm(u, v, 2, 220, 2, 151) + (hash(x, y, 152) - 0.5) * 0.02 : 0.985 + 0.03 * fbm(u, v, 3, 3, 3, 153);
    B.r[i] = base[0] * m; B.g[i] = base[1] * m; B.b[i] = base[2] * m; B.h[i] = 0.5;
  });
}

// ------------------------------------------------------------------ entry point
/** The pixel size paintFinish(f, maxPx) paints (without painting it). */
export function paintSize(tex: Tex, maxPx = 1024): { W: number; H: number } {
  const tile = tileOf(tex);
  const ppm = maxPx / Math.max(tile.w, tile.h);
  return { W: Math.max(8, Math.round(tile.w * ppm)), H: Math.max(8, Math.round(tile.h * ppm)) };
}

/** Paint one finish's tile. `maxPx` caps the longer side (1024 for 3D, ~256 for swatches). */
export function paintFinish(f: FinishDef, maxPx = 1024): { buf: Buf; tile: TileSize; normal: number } {
  const tex = f.tex;
  const tile = tileOf(tex);
  const { W, H } = paintSize(tex, maxPx);
  // keep the exact tile proportions: recompute ppm from the integer width
  const B = new Buf(W, H, W / tile.w);
  const base = hexRGB(f.color);
  const r = rng(seedOf(f.id));
  switch (tex.t) {
    case 'plank': paintPlanks(B, tex, base, r, tile); break;
    case 'herring': paintHerring(B, tex, base, r, f); break;
    case 'tile': paintTiles(B, tex, base, r, tile, f); break;
    case 'hex': paintHex(B, tex, base, r); break;
    case 'terrazzo': paintTerrazzo(B, tex, base, r); break;
    case 'concrete': paintConcrete(B, base, tex.tone, r); break;
    case 'carpet': paintCarpet(B, base); break;
    case 'paint': paintPaint(B, base); break;
    case 'board': paintBoard(B, tex, base); break;
    case 'lap': paintLap(B, tex, base, r); break;
    case 'shingle': paintShingles(B, tex, base, r); break;
    case 'brick': paintBrick(B, tex, base, r); break;
    case 'stucco': paintStucco(B, base); break;
    case 'seam': paintSeam(B, tex, base); break;
    case 'membrane': paintMembrane(B, base); break;
    case 'slab': paintSlab(B, tex, base); break;
    case 'butcher': paintButcher(B, tex, base, r); break;
    case 'cabinet': tex.grain ? paintGrain(B, base, false) : paintPaint(B, base); break;
    case 'weave': paintWeave(B, tex.kind, base); break;
    case 'leather': paintLeather(B, base); break;
    case 'grain': paintGrain(B, base, !!tex.dark); break;
    case 'metal': paintMetal(B, base, tex.brushed); break;
  }
  return { buf: B, tile, normal: normalStrength(tex) };
}

/** RGBA bytes of the albedo (sRGB values as painted). */
export function albedoRGBA(B: Buf): Uint8ClampedArray {
  const out = new Uint8ClampedArray(B.W * B.H * 4);
  for (let i = 0, n = B.W * B.H; i < n; i++) {
    out[i * 4] = B.r[i] * 255;
    out[i * 4 + 1] = B.g[i] * 255;
    out[i * 4 + 2] = B.b[i] * 255;
    out[i * 4 + 3] = 255;
  }
  return out;
}

/**
 * Tangent-space normal map (OpenGL convention, +Y up in UV space; canvas rows run down and three flips them) from the
 * height field, with wrap-around differences so it tiles.
 */
export function normalRGBA(B: Buf, strength: number): Uint8ClampedArray {
  const { W, H, h } = B;
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const yu = ((y - 1 + H) % H) * W, yd = ((y + 1) % H) * W;
    for (let x = 0; x < W; x++) {
      const xl = (x - 1 + W) % W, xr = (x + 1) % W;
      const dx = (h[y * W + xr] - h[y * W + xl]) * 0.5;
      const dy = (h[yd + x] - h[yu + x]) * 0.5;
      let nx = -dx * strength, ny = dy * strength, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      const i = (y * W + x) * 4;
      out[i] = (nx * 0.5 + 0.5) * 255;
      out[i + 1] = (ny * 0.5 + 0.5) * 255;
      out[i + 2] = (nz * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}
