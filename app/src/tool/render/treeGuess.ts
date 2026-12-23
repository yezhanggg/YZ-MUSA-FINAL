// Trees for the full-screen 3D view where the place has no tree tiles and the lot no tree list (trees.ts): placed in
// the browser from what the lot records and the aerial photo say.
//   How much: each lot record's own tree cover (cover.tree: the canopy inside the lot, from the land cover model).
//   Where not: outside the lot's line, on a building or within a metre of its walls, or on the ground the record
//     calls buildable with the trees kept (buildable.today.keep, free of canopy by how it was made).
//   Where: of the ground left, the spots that look most like a crown in the leaf-off photo, darker and more broken
//     up than lawn or paving (bare branches over their own shadow) or dark green (an evergreen). The best spot
//     first, crowns kept apart, until the lot's canopy is used up.
// So the amount of tree on each lot is the model's, and the places are a reading of the photo: approximate, and said
// so in the credits. The real lists (trees.ts) replace this wherever they are published.
// Free of three.js.
import type { LotRecord } from '../../lib/lot/types';
import type { P2 } from './ground';
import { planPolygons } from './trees';

export interface GuessLot {
  id: string;
  /** The lot's polygons in plan metres (each: outline, then holes). */
  polys: P2[][][];
  /** Outlines of the buildings on it. */
  buildings: P2[][];
  /** Ground free of canopy: the buildable area with the trees kept. */
  keep: P2[][][];
  /** Canopy inside the lot, square metres. */
  canopy: number;
}

export interface GuessedTree {
  x: number;
  y: number;
  height: number;
  crownR: number;
  variant: number;
  rot: number;
}

/** sRGB colour of the photo (0 to 1) at a plan point, or null off it. */
export type PhotoAt = (x: number, y: number) => readonly [number, number, number] | null;

const SQFT = 0.09290304;
/** Less canopy than this on a lot (m2) is a sliver of a neighbour's crown: no tree of its own. */
export const MIN_CANOPY = 8;
/** Crown radius (m), as the stills' trees: 2.5 to 7 from the model; here a little less at the top. */
export const CROWN_MIN = 2.5;
export const CROWN_MAX = 6.5;
/** A full-grown yard tree's crown (m2), about 4.5 m of radius: larger canopies are shared between several trees. */
const CROWN_AREA = Math.PI * 4.5 * 4.5;
/** The share of a lot's canopy given to its own trees (the rest hangs over from next door). */
const OWN_SHARE = 0.85;
const MAX_PER_LOT = 8;
/** Trunks stand this far off a wall (m), and candidate spots are this far apart. */
const WALL_GAP = 1.2;
const STEP = 1.25;
/** The photo is read on a grid this fine (m), over windows this many cells across. */
const CELL = 0.5;
const WINDOW = 3;
/** Lighter than this (0 to 1) is paving or a pale roof the building data does not have, not ground a tree stands on. */
const PALE = 0.6;

function inRings(x: number, y: number, rings: P2[][]): boolean {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  return inside;
}

function distToRing(x: number, y: number, ring: P2[]): number {
  let d = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1e-12)));
    d = Math.min(d, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
  }
  return d;
}

/** A steady number in 0..1 from a plan point (the same trees on every load). */
export function hash2(x: number, y: number, k = 0): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Crown radius and count for a lot's canopy (m2): one small tree, or several full-grown ones. */
export function crownsFor(canopy: number): { n: number; r: number } {
  const a = canopy * OWN_SHARE;
  if (canopy < MIN_CANOPY) return { n: 0, r: 0 };
  const n = Math.min(MAX_PER_LOT, Math.max(1, Math.ceil(a / CROWN_AREA)));
  return { n, r: Math.min(CROWN_MAX, Math.max(CROWN_MIN, Math.sqrt(a / (n * Math.PI)))) };
}

/** The lots near the origin as the guess needs them. `reach`: how far out (m) a lot's first corner may be. */
export function guessLots(lots: LotRecord[], toLocal: (p: readonly number[]) => P2, reach: number): GuessLot[] {
  const out: GuessLot[] = [];
  const seen = new Set<string>();
  for (const l of lots) {
    if (!l?.lot?.polygon || seen.has(l.lot.id)) continue;
    seen.add(l.lot.id);
    const sqft = l.cover?.tree?.sqft;
    if (typeof sqft !== 'number' || !(sqft * SQFT >= MIN_CANOPY)) continue;
    const polys = planPolygons(l.lot.polygon, toLocal).filter((p) => p[0]?.length >= 3);
    const first = polys[0]?.[0]?.[0];
    if (!first || Math.hypot(first[0], first[1]) > reach + 60) continue;
    if (!polys.some((p) => p[0].some(([x, y]) => Math.abs(x) <= reach && Math.abs(y) <= reach))) continue;
    const buildings = (l.buildings ?? []).flatMap((b) => planPolygons(b.polygon, toLocal).map((p) => p[0])).filter((r) => r?.length >= 3);
    out.push({ id: l.lot.id, polys, buildings, keep: planPolygons(l.buildable?.today?.keep, toLocal), canopy: sqft * SQFT });
  }
  return out;
}

interface PhotoGrid {
  x0: number;
  y0: number;
  n: number;
  /** Per cell: lightness (0 to 1), or -1 off the photo; and how much greener than red and blue. */
  lum: Float32Array;
  green: Float32Array;
}

/** The photo's lightness and greenness over the square [-half, half]^2, a value per CELL. */
export function photoGrid(photo: PhotoAt, half: number): PhotoGrid {
  const n = Math.max(1, Math.ceil((2 * half) / CELL));
  const lum = new Float32Array(n * n).fill(-1), green = new Float32Array(n * n);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const c = photo(-half + (i + 0.5) * CELL, -half + (j + 0.5) * CELL);
      if (!c) continue;
      lum[j * n + i] = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      green[j * n + i] = c[1] - (c[0] + c[2]) / 2;
    }
  return { x0: -half, y0: -half, n, lum, green };
}

/**
 * How much the photo round a plan point looks like a crown, 0 to about 1: dark and broken up (bare branches and
 * their shadow), or dark green (an evergreen). Lawn is light and even, paving lighter still, a building's shadow dark
 * but even. 0.3 off the photo (no opinion).
 */
export function crownScore(g: PhotoGrid, x: number, y: number): number {
  const ci = Math.floor((x - g.x0) / CELL), cj = Math.floor((y - g.y0) / CELL);
  let s = 0, s2 = 0, gr = 0, k = 0, pale = 0;
  for (let j = cj - WINDOW; j <= cj + WINDOW; j++)
    for (let i = ci - WINDOW; i <= ci + WINDOW; i++) {
      if (i < 0 || j < 0 || i >= g.n || j >= g.n) continue;
      const l = g.lum[j * g.n + i];
      if (l < 0) continue;
      s += l;
      s2 += l * l;
      gr += g.green[j * g.n + i];
      if (l > PALE) pale++;
      k++;
    }
  if (k < 8) return 0.3;
  // the spot itself (and half a metre round it) pale: a roof or a drive, no place for a trunk
  for (let j = cj - 1; j <= cj + 1; j++)
    for (let i = ci - 1; i <= ci + 1; i++) if (i >= 0 && j >= 0 && i < g.n && j < g.n && g.lum[j * g.n + i] > PALE) return 0;
  const mean = s / k, sd = Math.sqrt(Math.max(0, s2 / k - mean * mean));
  const step = (a: number, b: number, v: number) => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const dark = 1 - step(0.25, 0.6, mean);
  const broken = Math.min(1, sd / 0.09);
  const evergreen = gr / k > 0.02 && mean < 0.3 ? 1 : 0;
  // (a pale roof or a drive beside a dark gap is broken up too: not a crown)
  return (0.55 * broken * (0.4 + 0.6 * dark) + 0.3 * dark + 0.35 * evergreen) * (1 - 0.85 * Math.min(1, (pale / k) * 2.5));
}

/**
 * Trees for the lots: each lot's canopy as one to MAX_PER_LOT crowns, on its own ground off the buildings and the
 * tree-free buildable area, at the spots the photo scores highest (or, without a photo, steady scattered spots).
 * Crowns stand at least 0.75 x the sum of their radii apart, next door's included. `half`: the photo's half size.
 */
export function guessTrees(lots: GuessLot[], photo: PhotoAt | null, half = 120): GuessedTree[] {
  const grid = photo ? photoGrid(photo, half) : null;
  const out: GuessedTree[] = [];
  // the lots in a steady order, so the same trees come out whatever order they were loaded in
  for (const lot of [...lots].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const { n, r } = crownsFor(lot.canopy);
    if (!n) continue;
    const cands: { x: number; y: number; s: number }[] = [];
    for (const rings of lot.polys) {
      const xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1]);
      const x0 = Math.floor(Math.min(...xs) / STEP) * STEP, y0 = Math.floor(Math.min(...ys) / STEP) * STEP;
      for (let y = y0; y <= Math.max(...ys); y += STEP)
        for (let x = x0; x <= Math.max(...xs); x += STEP) {
          if (Math.abs(x) > half || Math.abs(y) > half) continue;
          if (!inRings(x, y, rings)) continue;
          if (lot.keep.some((k) => k.length && inRings(x, y, k))) continue;
          let wall = Infinity;
          let on = false;
          for (const b of lot.buildings) {
            if (inRings(x, y, [b])) {
              on = true;
              break;
            }
            wall = Math.min(wall, distToRing(x, y, b));
          }
          if (on || wall < WALL_GAP) continue;
          // a crown mostly clear of the walls reads better than one grown through a roof
          const clear = 0.12 * Math.min(1, wall / 4);
          const look = grid ? crownScore(grid, x, y) : hash2(x, y, 3);
          if (grid && look <= 0) continue;
          cands.push({ x, y, s: look + clear + 0.02 * hash2(x, y, 9) });
        }
    }
    cands.sort((a, b) => b.s - a.s || a.x - b.x || a.y - b.y);
    let placed = 0;
    for (const c of cands) {
      if (placed >= n) break;
      if (out.some((t) => Math.hypot(t.x - c.x, t.y - c.y) < 0.75 * (t.crownR + r))) continue;
      // no two crowns quite the same size
      const cr = Math.min(CROWN_MAX, Math.max(CROWN_MIN, r * (0.85 + 0.3 * hash2(c.x, c.y, 1))));
      out.push({
        x: c.x,
        y: c.y,
        crownR: cr,
        height: Math.min(18, Math.max(8, 2.2 * cr)),
        variant: Math.floor(hash2(c.x, c.y, 5) * 1000),
        rot: hash2(c.x, c.y, 7) * Math.PI * 2,
      });
      placed++;
    }
  }
  return out;
}
