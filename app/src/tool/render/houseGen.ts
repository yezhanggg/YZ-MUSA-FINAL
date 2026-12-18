// The house generator: one "house spec" per drawn building, a pure function of its footprint, the county assessor's
// look record (look.ts: wall and roof material, style, storeys, year, basement), the LiDAR roof record when there is
// one (roofs.ts: form, ridge direction, eave and ridge height) and the lot (which way the street is). The spec is
// plain JSON (no three.js): houseMesh.ts builds the live scene's geometry from it, and the Blender stills
// (tools/blender, "House spec" in its README) can build the same house from the same spec.
//   Massing: storeys from the look (floor at the foundation, ~3 m a storey, a half storey adds a knee wall and
//   dormers); the top from LiDAR, else the city's roof height on file, else the storeys and the style's pitch.
//   Roof form and ridge: LiDAR when present, else by style (Pittsburgh old style and rows: gable to the street, or a
//   flat roof with a cornice when the city height leaves no room for a pitched roof; colonial and cape cod: side
//   gable; bungalow and ranch: low hip or gable; foursquare-shaped old style: hip; big multi family, commercial and
//   contemporary: flat with a parapet).
//   Walls and roofing per material, colours varied per house by a seeded hash (brick reds and browns, lap siding
//   colours, stucco, stone); the photo's roof colour tints the roofing.
//   Garages and sheds (detached, under ~60 m2 and ~4.5 m): a low gable (or shed) roof with shingles, lap siding or
//   brick by the look record, an overhead door on the side to the alley (else the street) from ~20 m2, a man door
//   and small windows; a garage height on file taller than an accessory building can be (the house's LiDAR or record
//   height joined to it) falls back to the role's height.
//   Twins and rows: a hip roof against a party wall closes that end (the party wall runs up as a gable, `roof.closed`),
//   only the free end is hipped.
//   Facade: double-hung windows per storey aligned in bays by facade length, none on party walls (edges touching the
//   next house), the front door on the edge facing the street, porches (seeded) with columns and a roof, stoops,
//   basement windows where the ground falls away, attic windows in tall gables, dormers on half storeys, chimneys on
//   old houses, a canted bay window on the front of victorian (and some old-style) houses.
// Everything is seeded from the building's key, so a house looks the same every time. Plan metres (x east, y north)
// in the scene frame; heights in the spec are metres above `ground` (the median ground along the outline).
import type { Footprint } from './buildings';
import { signedArea } from './buildings';
import { minAreaRect } from './camera';
import type { P2 } from './ground';
import type { Look, RoofMat, StyleClass } from './look';
import type { Roof } from './roofs';

export type WallMat = 'brick' | 'siding' | 'stucco' | 'stone' | 'concrete' | 'log';
export type HouseRoofForm = 'gable' | 'hip' | 'flat' | 'shed' | 'gambrel';
export type OpeningKind = 'window' | 'door' | 'garage' | 'basement' | 'attic';
export type HouseRoofMat = 'shingle' | 'slate' | 'metal' | 'roll' | 'tile';

export interface Opening {
  /** Ring edge (ring[edge] -> ring[edge + 1]). */
  edge: number;
  kind: OpeningKind;
  /** Centre along the edge, metres from ring[edge]. */
  u: number;
  w: number;
  /** Bottom (sill) above ground, and height. */
  z: number;
  h: number;
  /** Window pattern: 1 one-over-one, 6 six-over-six (old houses). */
  lites?: 1 | 6;
}

export interface Dormer {
  /** Position along the ridge axis from the roof centre (metres), and the slope it sits on (+1: the +v side). */
  s: number;
  side: 1 | -1;
  w: number;
  /** Window height in the dormer face. */
  h: number;
}

export interface Porch {
  edge: number;
  u0: number;
  u1: number;
  depth: number;
  /** Deck top and porch roof (at the wall) above ground. */
  deck: number;
  roof: number;
  columns: number;
  /** A gap in the railing for the steps, centre along the edge. */
  stepsU: number;
}

export interface Stoop {
  edge: number;
  u: number;
  w: number;
  /** Top step above ground (the floor) and the number of steps. */
  top: number;
  steps: number;
}

/**
 * A canted bay window on the front: a three-sided box (45 degree sides) standing out of the wall, from the ground or,
 * over a porch, from above the porch roof (an oriel), under its own small hipped roof.
 */
export interface Bay {
  edge: number;
  /** Centre along the edge, width at the wall, and how far it stands out (the sides run at 45 degrees). */
  u: number;
  w: number;
  depth: number;
  /** Bottom and top above ground. */
  z0: number;
  z1: number;
  /** Windows in each of its three faces, one per storey: sill above ground and height. */
  windows: { z: number; h: number }[];
}

export interface Chimney {
  at: P2;
  w: number;
  d: number;
  /** Top above ground. */
  top: number;
}

export interface HouseSpec {
  v: 1;
  key: string;
  lot: string | null;
  building: string | null;
  role: string;
  /** 'whole' building, or the 'main' block / rear 'ell' of a footprint split in two (the ell's key ends in #ell). */
  part: 'whole' | 'main' | 'ell';
  seed: number;
  /** Outer ring, plan metres in the scene frame, counter-clockwise, open. */
  ring: P2[];
  /** The same ring in lon/lat. */
  lonlat: P2[];
  /** Scene heights of the ground along the outline: median, lowest, highest. */
  ground: number;
  groundLow: number;
  groundHigh: number;
  /** First floor above ground. */
  floor: number;
  /** Full storeys, a half storey under the roof, and the storey height. */
  storeys: number;
  half: boolean;
  storeyH: number;
  /** Wall top (eave; flat: roof surface) and ridge (flat: = eave) above ground. */
  eave: number;
  ridge: number;
  style: StyleClass | null;
  year: number | null;
  roof: {
    form: HouseRoofForm;
    /** Ridge direction (unit, plan) and the outline's rectangle along it (centre, length along, width across). */
    axis: P2;
    center: P2;
    length: number;
    width: number;
    /** Gambrel: share of the half width (from the eave) on the steep lower slope. */
    pitchDeg: number;
    overhang: number;
    /** Flat roofs: parapet height above the roof surface; cornice on the front edge. */
    parapet: number;
    /**
     * Hip roofs only, optional: the ends along the ridge axis (-1: the -axis end, +1: the +axis end) closed by a wall
     * (a party wall running up as a gable to the ridge) instead of hipped. Absent or empty: hipped all round.
     */
    closed?: (-1 | 1)[];
    cornice: boolean;
    mat: HouseRoofMat;
    /** sRGB hex. */
    color: string;
    corniceColor: string;
  };
  wall: {
    mat: WallMat;
    /** masonry_frame: siding above the first floor. */
    upper: WallMat | null;
    color: string;
    upperColor: string | null;
    trim: string;
    /** Window sash / frame colour. */
    sash: string;
    door: string;
    foundation: string;
    /** Stone lintels and sills on masonry. */
    lintel: string | null;
    /** Window shutters (colonials, capes, some frame houses), or null. */
    shutters: string | null;
  };
  /** Edge facing the street, or null when not known. */
  front: number | null;
  /** Edges against the next building (no windows). */
  party: number[];
  openings: Opening[];
  dormers: Dormer[];
  porch: Porch | null;
  stoop: Stoop | null;
  /** A bay window on the front (victorian and some old-style houses), or null. */
  bay: Bay | null;
  chimney: Chimney | null;
  source: { look: boolean; lidar: boolean; height: 'lidar' | 'record' | 'stories' | 'default' };
}

/** What the generator knows about a building's lot. */
export interface LotContext {
  /** Front lot lines in plan metres. */
  front: [P2, P2][];
  /** A point inside the lot (its centroid). */
  inside: P2;
  alley?: boolean;
}

export interface HouseInput {
  fp: Footprint;
  look?: Look;
  roof?: Roof;
  /** The LiDAR record's origin in scene plan metres (to use its ridge points). */
  roofOrigin?: P2;
  lot?: LotContext;
  /** The aerial photo's roof colour (sRGB 0..1), when there is one. */
  photo?: [number, number, number] | null;
  /** Massing part (set by houseSpecs): the main block, or the lower rear ell of a house split in two. */
  part?: 'whole' | 'main' | 'ell';
  /** An ell's main block. */
  mainSpec?: HouseSpec;
  /** A front porch cut off the footprint (plan points of its outline). */
  porchPts?: P2[];
}

// ------------------------------------------------------------------ seeded numbers

/** FNV-1a of a string, 0..1. */
export function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

/** A small seeded generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = Math.floor(seed * 4294967295) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T,>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length) % list.length];

// ------------------------------------------------------------------ palettes (sRGB)

/** Pittsburgh brick: reds, browns, a little buff and painted brick. */
const BRICK = ['#8a4636', '#7b3d30', '#94523e', '#6f3a2e', '#8b5844', '#a0614a', '#7c4c3c', '#9b5b42', '#83473a', '#a66b50', '#704236'];
const BRICK_BUFF = ['#b89a74', '#c2a37e', '#a98d6c'];
const BRICK_PAINTED = ['#d9d4c9', '#bdb8ad', '#8f9493', '#c9bfa9', '#6d6f6b'];
/** Lap siding: white, greys, beige, yellow, blue, green. */
const SIDING = ['#e9e7e0', '#dcdad2', '#b9bbb6', '#a3a7a5', '#d2c6aa', '#cbbd9b', '#dccc93', '#97a7b2', '#7f93a0', '#a1aa8f', '#c9b8a0', '#8c8f8a', '#e2dccb'];
const STUCCO = ['#d8cdb7', '#cbbfa5', '#e3dbca', '#c2b49a', '#d6d0c3'];
const STONE = ['#8f897e', '#9d9586', '#7e776b', '#a39b8a', '#877f72'];
const CONCRETE = ['#a8a59e', '#9a978f'];
const TRIM_LIGHT = ['#ece9e1', '#e4e0d4', '#f2f0ea'];
const TRIM_DARK = ['#3b3530', '#2f3330', '#4b3b2f', '#3d4a3e', '#5b4636'];
const DOORS = ['#5a2a22', '#2f3a33', '#1f2a3a', '#4a3424', '#6e2b25', '#2b2b2b', '#7a5a3a', '#e8e4da', '#38494f'];
const ROOF: Record<HouseRoofMat, string[]> = {
  shingle: ['#3d3c3d', '#4a4744', '#55524d', '#5b4b40', '#3b4046', '#66645f', '#4d3d34', '#454545', '#5a5752'],
  slate: ['#3e434a', '#474c55', '#3a3d44', '#4b4a4f', '#52575d'],
  metal: ['#5c6266', '#6e2f29', '#3f4a40', '#7a7d7c', '#41474e'],
  roll: ['#3b3937', '#4a4845', '#5c5955', '#6d6a64'],
  tile: ['#9a5a3c', '#8a4c34', '#a8694a'],
};
const SHUTTERS = ['#2b3a2f', '#1f2933', '#3a2a24', '#2a2a2a', '#4b5d6b', '#5a2e2a'];
const CORNICE = ['#4a3b30', '#e6e1d6', '#2c2a28', '#3d4a3c', '#6b5a48', '#d9d2c2'];
const FOUNDATION = ['#8d877c', '#7f796f', '#9a9387'];

// ------------------------------------------------------------------ geometry helpers

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const len = (a: P2) => Math.hypot(a[0], a[1]);
const norm = (a: P2): P2 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l];
};

export function pointInRing(x: number, y: number, ring: P2[]): boolean {
  let ins = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[j];
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) ins = !ins;
  }
  return ins;
}

/** Outward unit normal of edge i of a counter-clockwise ring. */
export function edgeNormal(ring: P2[], i: number): P2 {
  const a = ring[i], b = ring[(i + 1) % ring.length];
  const d = norm(sub(b, a));
  return [d[1], -d[0]];
}

/** The rectangle of a ring along a direction: centre, length along `u`, width across. */
export function rectAlong(ring: P2[], u: P2): { center: P2; length: number; width: number } {
  const v: P2 = [-u[1], u[0]];
  let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
  for (const p of ring) {
    const s = dot(p, u), t = dot(p, v);
    s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t);
  }
  const sc = (s0 + s1) / 2, tc = (t0 + t1) / 2;
  return { center: [u[0] * sc + v[0] * tc, u[1] * sc + v[1] * tc], length: s1 - s0, width: t1 - t0 };
}

/** The street side of a lot: outward unit normal of its front lot lines (the longest wins), or null. */
export function frontDir(lot: LotContext | undefined): P2 | null {
  if (!lot?.front.length) return null;
  let best: { l: number; n: P2 } | null = null;
  for (const [a, b] of lot.front) {
    const l = len(sub(b, a));
    if (l < 0.5) continue;
    const d = norm(sub(b, a));
    let n: P2 = [d[1], -d[0]];
    const m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (dot(n, sub(m, lot.inside)) < 0) n = [-n[0], -n[1]];
    if (!best || l > best.l) best = { l, n };
  }
  return best?.n ?? null;
}

/** The ring edge facing `dir` best (at least 50 degrees toward it), longer edges preferred; null when none. */
export function facingEdge(ring: P2[], dir: P2 | null): number | null {
  if (!dir) return null;
  let best = -1, score = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const L = len(sub(ring[(i + 1) % ring.length], ring[i]));
    if (L < 1.2) continue;
    const c = dot(edgeNormal(ring, i), dir);
    if (c < 0.64) continue;
    const sc = c * 2 + Math.min(L, 12) * 0.15;
    if (sc > score) {
      score = sc;
      best = i;
    }
  }
  return best >= 0 ? best : null;
}

/**
 * Party edges: the edges of each ring that touch another building (points 0.45 m out from the edge fall inside
 * another footprint). Returns, per ring, the edge indices.
 */
export function partyEdges(rings: P2[][]): number[][] {
  const boxes = rings.map((r) => {
    const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    return [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) + 1, Math.max(...ys) + 1];
  });
  return rings.map((r, k) => {
    const out: number[] = [];
    const near = rings.map((_, j) => j).filter((j) => j !== k && boxes[j][0] <= boxes[k][2] && boxes[j][2] >= boxes[k][0] && boxes[j][1] <= boxes[k][3] && boxes[j][3] >= boxes[k][1]);
    if (!near.length) return out;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      const L = len(sub(b, a));
      if (L < 0.8) continue;
      const n = edgeNormal(r, i);
      let hits = 0;
      for (const f of [0.2, 0.5, 0.8]) {
        const x = a[0] + (b[0] - a[0]) * f + n[0] * 0.45, y = a[1] + (b[1] - a[1]) * f + n[1] * 0.45;
        if (near.some((j) => pointInRing(x, y, rings[j]))) hits++;
      }
      if (hits >= 2) out.push(i);
    }
    return out;
  });
}

// ------------------------------------------------------------------ style rules

const GABLE_TO_STREET = new Set<StyleClass>(['rowhouse', 'end_row', 'old_style', 'victorian', 'townhouse', 'multi_family', 'other']);
const SIDE_GABLE = new Set<StyleClass>(['colonial', 'cape_cod', 'split_level']);
const FLAT_OK = new Set<StyleClass>(['rowhouse', 'end_row', 'old_style', 'multi_family', 'townhouse', 'commercial', 'contemporary']);

/** Default pitch (degrees) of a style's pitched roof. */
export function stylePitch(style: StyleClass | null, r: () => number): number {
  switch (style) {
    case 'cape_cod': return 42 + r() * 6;
    case 'victorian': return 42 + r() * 8;
    case 'rowhouse': case 'end_row': case 'old_style': return 34 + r() * 8;
    case 'colonial': return 32 + r() * 6;
    case 'bungalow': return 24 + r() * 6;
    case 'ranch': return 18 + r() * 5;
    case 'split_level': return 20 + r() * 5;
    case 'contemporary': return 14 + r() * 6;
    default: return 30 + r() * 6;
  }
}

/** A style guessed from the outline when the look record has none. */
function guessStyle(fp: Footprint, frontLen: number | null, depth: number, area: number): StyleClass {
  if (fp.role !== 'main' && fp.role) return 'other';
  if (area > 450) return 'commercial';
  if (frontLen !== null && frontLen < 7 && depth > frontLen * 1.6) return 'rowhouse';
  return 'old_style';
}

function wallOf(look: Look | undefined, r: () => number): { mat: WallMat; upper: WallMat | null } {
  switch (look?.wall) {
    case 'brick': return { mat: 'brick', upper: null };
    case 'frame': return { mat: 'siding', upper: null };
    case 'stucco': return { mat: 'stucco', upper: null };
    case 'stone': return { mat: 'stone', upper: null };
    case 'masonry_frame': return { mat: 'brick', upper: 'siding' };
    case 'concrete': return { mat: 'concrete', upper: null };
    case 'log': return { mat: 'log', upper: null };
    default: {
      const x = r();
      return { mat: x < 0.62 ? 'brick' : x < 0.88 ? 'siding' : x < 0.94 ? 'stucco' : 'stone', upper: null };
    }
  }
}

function wallColour(mat: WallMat, r: () => number): string {
  switch (mat) {
    case 'brick': {
      const x = r();
      return x < 0.1 ? pick(r, BRICK_PAINTED) : x < 0.2 ? pick(r, BRICK_BUFF) : pick(r, BRICK);
    }
    case 'siding': case 'log': return pick(r, SIDING);
    case 'stucco': return pick(r, STUCCO);
    case 'stone': return pick(r, STONE);
    default: return pick(r, CONCRETE);
  }
}

function roofMatOf(m: RoofMat | undefined, form: HouseRoofForm): HouseRoofMat {
  if (form === 'flat') return m === 'metal' ? 'metal' : 'roll';
  switch (m) {
    case 'slate': return 'slate';
    case 'metal': return 'metal';
    case 'tile': return 'tile';
    case 'roll': return 'roll';
    default: return 'shingle';
  }
}

/** sRGB hex of a 0..1 sRGB triple. */
const hex = (c: [number, number, number]) => `#${c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('')}`;
const unhex = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];

/** The roofing colour: the material's own, tinted toward the photo's colour where the photo has one. */
export function roofTint(mat: HouseRoofMat, own: string, photo: [number, number, number] | null | undefined, flat: boolean): string {
  if (!photo) return own;
  const o = unhex(own);
  // The photo's cool cast (sky light on dark roofing) would turn roofs navy: only red-browns keep their colour.
  const mx = Math.max(...photo), mn = Math.min(...photo);
  const redBrown = photo[0] >= photo[1] && photo[1] >= photo[2] * 0.9 && mx - mn > 0.06;
  if (!redBrown) {
    const grey = photo[0] * 0.3 + photo[1] * 0.55 + photo[2] * 0.15;
    photo = [0, 1, 2].map((k) => grey + (photo![k] - grey) * 0.25) as [number, number, number];
  }
  // Grey photo colours stand for any dark roofing; a clearly coloured one (red-brown, green) is the roof's own.
  const w = flat ? 0.8 : mat === 'metal' || mat === 'tile' ? 0.4 : 0.6;
  return hex([0, 1, 2].map((k) => o[k] * (1 - w) + photo[k] * w) as [number, number, number]);
}

// ------------------------------------------------------------------ outbuildings

/** Outbuildings (detached garages, sheds): largest footprint (m2) and top (m above ground; LiDAR tops of ~4.5 m read up to ~5 m with gutters and noise) that get their look. */
const ACC_MAX_AREA = 60;
const ACC_MAX_H = 5.2;
/** A garage or shed height on file above this is someone else's (the house's LiDAR or record joined to it). */
const ACC_BOGUS_H = 6.5;
/** Their height when the one on file is bogus (as buildings.ts DEFAULT_HEIGHT_FT: garage 12 ft, shed 9 ft). */
const ACC_DEFAULT_H: Record<string, number> = { garage: 3.66, shed: 2.74 };
/** Outbuilding siding: painted whites, creams, tans, greys, a barn red and a green. */
const SIDING_OUTBUILDING = ['#e9e7e0', '#e2dccb', '#d2c6aa', '#cbbd9b', '#b9bbb6', '#c9b8a0', '#8f3b2e', '#7d8a6e', '#dcdad2'];

/** Outbuilding walls: brick where the house is brick (mostly), else lap siding. */
function accessoryWall(look: Look | undefined, r: () => number): { mat: WallMat; upper: WallMat | null } {
  const w = look?.wall;
  const brickP = w === 'brick' || w === 'masonry_frame' || w === 'stone' || w === 'concrete' ? 0.7 : w === 'frame' || w === 'log' || w === 'stucco' ? 0.12 : 0.5;
  return { mat: r() < brickP ? 'brick' : 'siding', upper: null };
}

/**
 * Outbuilding openings: from about 20 m2 an overhead door (one 2.75 m single, a 4.9 m double or two singles on a wide
 * front) on the side to the alley or street, a man door on a side wall and a small window or two; a shed a door
 * (single or a pair) and a small window. No openings on party edges.
 */
function dressOutbuilding(spec: HouseSpec, r: () => number, opts: SpecOptions, area: number) {
  const ring = spec.ring;
  const n = ring.length;
  const groundAt = (p: P2) => opts.groundAt(p[0], p[1]) - spec.ground;
  const party = new Set(spec.party);
  const free = (e: number) => !party.has(e);
  let e = spec.front !== null && free(spec.front) ? spec.front : -1;
  if (e < 0) {
    let best = -1;
    for (let i = 0; i < n; i++) if (free(i) && (best < 0 || edgeLen(ring, i) > edgeLen(ring, best))) best = i;
    e = best;
  }
  if (e < 0) return;
  const L = edgeLen(ring, e);
  const topOn = (edge: number, u0: number, u1: number) => Math.min(wallTopAt(spec, ring, edge, u0), wallTopAt(spec, ring, edge, u1), wallTopAt(spec, ring, edge, (u0 + u1) / 2));
  const used: { edge: number; u0: number; u1: number }[] = [];
  const put = (o: Opening) => {
    spec.openings.push(o);
    used.push({ edge: o.edge, u0: o.u - o.w / 2, u1: o.u + o.w / 2 });
  };
  const doorH = (edge: number, u: number, w: number) => Math.min(2.0, topOn(edge, u - w / 2, u + w / 2) - 0.12 - 0.3);
  const garage = area >= 20 && L >= 2.8;
  if (garage) {
    const gz = Math.max(0.02, groundAt(lerp(ring, e, 0.5)) + 0.02);
    const doors: { u: number; w: number }[] = L >= 6.2 ? (r() < 0.55 ? [{ u: L / 2, w: 4.9 }] : [{ u: L / 2 - 1.5, w: 2.5 }, { u: L / 2 + 1.5, w: 2.5 }]) : [{ u: L / 2, w: Math.min(2.75, L - 0.5) }];
    for (const d of doors) {
      const h = Math.min(2.15, topOn(e, d.u - d.w / 2, d.u + d.w / 2) - gz - 0.25);
      if (h > 1.6) put({ edge: e, kind: 'garage', u: d.u, w: d.w, z: gz, h });
    }
  } else if (L >= 1.4) {
    const w = L >= 3 && r() < 0.4 ? 1.5 : 0.85;
    const h = doorH(e, L / 2, w);
    if (h > 1.5) put({ edge: e, kind: 'door', u: L / 2, w, z: 0.12, h });
  }
  // the other walls, longest first
  const sides = Array.from({ length: n }, (_, i) => i).filter((i) => i !== e && free(i) && edgeLen(ring, i) >= 1.8).sort((a, b) => edgeLen(ring, b) - edgeLen(ring, a));
  if (garage && sides.length) {
    // a man door on the longest side wall, toward the front
    const s0 = sides[0];
    const Ls = edgeLen(ring, s0);
    const towardFront = (s0 + 1) % n === e ? 1 : s0 === (e + 1) % n ? 0 : 0.5;
    const u = Math.max(0.75, Math.min(Ls - 0.75, towardFront === 1 ? Ls - 1.0 : towardFront === 0 ? 1.0 : Ls / 2));
    const h = doorH(s0, u, 0.85);
    if (Ls >= 2.4 && h > 1.6) put({ edge: s0, kind: 'door', u, w: 0.85, z: 0.12, h });
  }
  let windows = 0;
  for (const [k, i] of sides.entries()) {
    if (windows >= 2 || (k > 0 && r() < 0.45)) continue;
    const Li = edgeLen(ring, i);
    const w = 0.75, h = 0.6;
    const z = Math.min(1.45, topOn(i, 0, Li) - h - 0.3);
    if (z < 0.9) continue;
    const cands = [Li / 2, Li * 0.3, Li * 0.7].filter((u) => u - w / 2 > 0.35 && u + w / 2 < Li - 0.35);
    const u = cands.find((c) => !used.some((o) => o.edge === i && c + w / 2 + 0.3 > o.u0 && c - w / 2 - 0.3 < o.u1));
    if (u === undefined) continue;
    put({ edge: i, kind: 'window', u, w, z, h, lites: 1 });
    windows++;
  }
}

// ------------------------------------------------------------------ the spec

export interface SpecOptions {
  /** Ground height (scene z) at a plan point. */
  groundAt: (x: number, y: number) => number;
}

function groundStats(ring: P2[], groundAt: (x: number, y: number) => number) {
  const gs: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const k = Math.max(1, Math.floor(len(sub(b, a))));
    for (let j = 0; j < k; j++) gs.push(groundAt(a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k));
  }
  gs.sort((x, y) => x - y);
  const med = gs.length % 2 ? gs[(gs.length - 1) / 2] : (gs[gs.length / 2 - 1] + gs[gs.length / 2]) / 2;
  return { med, lo: gs[0], hi: gs[gs.length - 1] };
}

/** Lot id and building id of a footprint key (`<lot id>/<building id>:<part>:<x>,<y>`). */
function idsOf(key: string): { lot: string | null; building: string | null } {
  const s = key.indexOf('/');
  const lot = s > 0 ? key.slice(0, s) : null;
  const m = /^(.+):(\d+):-?[\d.]+,-?[\d.]+$/.exec(key.slice(s + 1));
  return { lot, building: m ? (m[2] === '0' ? m[1] : `${m[1]}:${m[2]}`) : null };
}

/** Width of a ring across `dd` at depth c (sum of the chords of the line s = c). */
function chordAt(st: P2[], c: number): number {
  const ts: number[] = [];
  for (let i = 0; i < st.length; i++) {
    const a = st[i], b = st[(i + 1) % st.length];
    if ((a[0] - c) * (b[0] - c) < 0) ts.push(a[1] + ((b[1] - a[1]) * (c - a[0])) / (b[0] - a[0]));
  }
  ts.sort((x, y) => x - y);
  let w = 0;
  for (let i = 0; i + 1 < ts.length; i += 2) w += ts[i + 1] - ts[i];
  return w;
}

/** The part of a ring with dot(p, dd) <= c (keepBelow) or >= c. */
function clipDepth(ring: P2[], dd: P2, c: number, keepBelow: boolean): P2[] {
  const out: P2[] = [];
  const inside = (p: P2) => (keepBelow ? dot(p, dd) <= c + 1e-9 : dot(p, dd) >= c - 1e-9);
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const ia = inside(a), ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib) {
      const k = (c - dot(a, dd)) / (dot(b, dd) - dot(a, dd));
      out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
    }
  }
  // drop repeated points
  return out.filter((p, i) => len(sub(p, out[(i + 1) % out.length])) > 0.02);
}

/**
 * A house footprint read as Pittsburgh massing: a front porch (a shallow, narrower strip at the street side), the
 * main block, and a lower rear ell (a narrower part at the back). `dd` points from the street into the lot.
 */
export function splitMassing(ring: P2[], dd: P2): { main: P2[]; ell: P2[] | null; porch: P2[] | null } {
  const v: P2 = [-dd[1], dd[0]];
  const st = ring.map((p) => [dot(p, dd), dot(p, v)] as P2);
  const s0 = Math.min(...st.map((p) => p[0])), s1 = Math.max(...st.map((p) => p[0]));
  const depth = s1 - s0;
  const none = { main: ring, ell: null, porch: null };
  if (depth < 7) return none;
  const step = 0.4;
  const cs: number[] = [], ws: number[] = [];
  for (let c = s0 + step / 2; c < s1; c += step) {
    cs.push(c);
    ws.push(chordAt(st, c));
  }
  const mid = ws.filter((_, i) => cs[i] > s0 + depth * 0.2 && cs[i] < s0 + depth * 0.55).sort((a, b) => a - b);
  const W = mid.length ? mid[Math.floor(mid.length / 2)] : Math.max(...ws);
  if (W < 3) return none;
  let main = ring;
  let porch: P2[] | null = null;
  // front porch: the first 1.2 to 3.4 m narrower than the block
  let k = 0;
  while (k < cs.length && ws[k] < 0.85 * W) k++;
  const pd = k * step;
  if (k > 0 && pd >= 1.2 && pd <= 3.4 && depth - pd >= 6) {
    const cut = s0 + pd;
    const p = clipDepth(ring, dd, cut, true);
    const m = clipDepth(ring, dd, cut, false);
    if (p.length >= 3 && m.length >= 3 && Math.abs(signedArea(p)) > 2.5) {
      porch = p;
      main = m;
    }
  }
  // rear ell: from some depth to the back, narrower than 0.8 of the block
  let j = cs.length - 1;
  while (j >= 0 && ws[j] < 0.8 * W && ws[j] > 0.5) j--;
  const ellDepth = (cs.length - 1 - j) * step;
  const mainDepth = cs[j] !== undefined ? cs[j] + step / 2 - (s0 + pd) : 0;
  let ell: P2[] | null = null;
  if (ellDepth >= 2.4 && mainDepth >= 4) {
    const cut = cs[j] + step / 2;
    const a = clipDepth(main, dd, cut, true);
    const b = clipDepth(main, dd, cut, false);
    if (a.length >= 3 && b.length >= 3 && Math.abs(signedArea(b)) > 6) {
      main = a;
      ell = b;
    }
  }
  return { main, ell, porch };
}

/** Lon/lat of plan points from a ring and its lon/lat (the frame is affine). */
function toLonLatFrom(xy: P2[], ll: P2[]): (p: P2) => P2 {
  const n = Math.min(xy.length, ll.length);
  let best: [number, number, number] | null = null;
  for (let i = 1; i < n && !best; i++)
    for (let j = i + 1; j < n; j++) {
      const d = (xy[i][0] - xy[0][0]) * (xy[j][1] - xy[0][1]) - (xy[j][0] - xy[0][0]) * (xy[i][1] - xy[0][1]);
      if (Math.abs(d) > 1) {
        best = [i, j, d];
        break;
      }
    }
  if (!best) return () => ll[0] ?? [0, 0];
  const [i, j, d] = best;
  const ax = xy[i][0] - xy[0][0], ay = xy[i][1] - xy[0][1], bx = xy[j][0] - xy[0][0], by = xy[j][1] - xy[0][1];
  return (p) => {
    const px = p[0] - xy[0][0], py = p[1] - xy[0][1];
    const a = (px * by - bx * py) / d, b = (ax * py - px * ay) / d;
    return [ll[0][0] + a * (ll[i][0] - ll[0][0]) + b * (ll[j][0] - ll[0][0]), ll[0][1] + a * (ll[i][1] - ll[0][1]) + b * (ll[j][1] - ll[0][1])];
  };
}

/** House specs for a set of buildings drawn together (party walls need the others). Footprints of houses are read
 *  as massing (splitMassing): the porch becomes a porch, a rear ell its own lower part (key `<key>#ell`). */
export function houseSpecs(inputs: HouseInput[], opts: SpecOptions): HouseSpec[] {
  const parts: { inp: HouseInput; ring: P2[]; src: number }[] = [];
  inputs.forEach((inp, src) => {
    const r0 = inp.fp.rings[0];
    const ring = signedArea(r0) >= 0 ? r0 : [...r0].reverse();
    const fdir = frontDir(inp.lot);
    if (fdir && isMain(inp.fp.role) && inp.fp.rings.length === 1 && Math.abs(signedArea(ring)) > 45 && inp.look?.styleClass !== 'commercial') {
      const m = splitMassing(ring, [-fdir[0], -fdir[1]]);
      if (m.ell || m.porch) {
        const ll = toLonLatFrom(ring, signedArea(r0) >= 0 ? inp.fp.lonlat[0] : [...inp.fp.lonlat[0]].reverse());
        const sub_ = (r: P2[], key: string): Footprint => ({ ...inp.fp, key, rings: [r], lonlat: [r.map(ll)] });
        parts.push({ inp: { ...inp, fp: sub_(m.main, inp.fp.key), part: m.ell ? 'main' : 'whole', porchPts: m.porch ?? undefined }, ring: m.main, src });
        if (m.ell) parts.push({ inp: { ...inp, fp: sub_(m.ell, `${inp.fp.key}#ell`), part: 'ell', roof: undefined }, ring: m.ell, src });
        return;
      }
    }
    parts.push({ inp, ring, src });
  });
  const party = partyEdges(parts.map((p) => p.ring));
  const out: (HouseSpec | null)[] = parts.map((p, k) => (p.inp.part === 'ell' ? null : houseSpec(p.inp, p.ring, party[k], opts)));
  parts.forEach((p, k) => {
    if (p.inp.part !== 'ell') return;
    const main = out[k - 1];
    out[k] = houseSpec({ ...p.inp, mainSpec: main ?? undefined }, p.ring, party[k], opts);
  });
  return out as HouseSpec[];
}

const isMain = (role: string | undefined) => !role || role === 'main' || role === 'other';

export function houseSpec(inp: HouseInput, ring: P2[], party: number[], opts: SpecOptions): HouseSpec {
  const { fp, look, roof: lidar } = inp;
  const ms = inp.part === 'ell' ? inp.mainSpec : undefined;
  const seed = hash01(ms ? ms.key : fp.key);
  const r = rng(seed);
  const role = fp.role ?? 'main';
  const main = isMain(role);
  const small = role === 'garage' || role === 'shed';
  const lonlat = (signedArea(fp.rings[0]) >= 0 ? fp.lonlat[0] : [...fp.lonlat[0]].reverse()) ?? [];
  const g = groundStats(ring, opts.groundAt);
  const area = Math.abs(signedArea(ring));
  // A garage or shed with a height on file taller than an outbuilding can be: the main house's LiDAR or record
  // height joined to it. Use the role's own height instead.
  const bogusH = small && (lidar ? lidar.ridgeM > ACC_BOGUS_H : (fp.heightKnown ?? false) && fp.heightM > ACC_BOGUS_H);
  const lidarOk = !!lidar && lidar.ridgeM > 1 && lidar.pts >= 8 && !bogusH;
  const fpH = bogusH ? ACC_DEFAULT_H[role] ?? 3.6 : fp.heightM;
  /** A small detached garage or shed: gets the outbuilding look (low pitched roof, siding or brick, overhead door). */
  const accessory = small && area < ACC_MAX_AREA && (lidarOk ? lidar!.ridgeM : fpH) <= ACC_MAX_H;
  const mar = minAreaRect(ring);
  const fdir = frontDir(inp.lot);
  let front = facingEdge(ring, fdir);
  // Garages open to the alley when the lot has one.
  if (small && inp.lot?.alley && fdir) front = facingEdge(ring, [-fdir[0], -fdir[1]]) ?? front;
  const frontLen = front !== null ? len(sub(ring[(front + 1) % ring.length], ring[front])) : null;
  const depthAlong = fdir ? rectAlong(ring, fdir).length : mar.length;
  const style: StyleClass | null = main ? (look?.styleClass ?? guessStyle(fp, frontLen, depthAlong, area)) : null;
  const year = look?.year ?? null;
  const old = year !== null ? year < 1945 : style === 'old_style' || style === 'rowhouse' || style === 'end_row' || style === 'victorian';

  // Storeys.
  let stories = main ? (look?.stories ?? 0) : 1;
  const heightKnown = (fp.heightKnown ?? false) && !bogusH;
  const found = small ? 0.12 : look?.basement === false || look?.basementKind === 'slab' ? 0.45 : 0.85;
  let floor = small ? 0.1 : Math.min(Math.max(g.med + found, g.hi + 0.2), g.med + found + 1.6) - g.med;
  if (!stories) stories = small ? 1 : Math.max(1, Math.min(4, Math.round((fpH - floor - 2.2) / 3.0)));
  const half = main && stories % 1 >= 0.4;
  const full = Math.max(1, Math.floor(stories + 0.01));
  let storeyH = small ? 2.6 : old ? 3.15 : 2.85;
  const knee = half ? 1.1 : 0;

  // Roof form and axis.
  let form: HouseRoofForm;
  let pitchDeg = small ? 16 : stylePitch(style, r);
  let axis: P2 = mar.long;
  let lidarUsed = false;
  let heightSrc: HouseSpec['source']['height'] = heightKnown ? 'record' : look?.stories ? 'stories' : 'default';
  let eave = floor + full * storeyH + knee;
  let ridge: number;
  const towards = (u: P2, d: P2 | null) => (d ? Math.abs(dot(u, d)) : 0);
  const perp = (u: P2): P2 => [-u[1], u[0]];
  // Style rule.
  if (accessory) form = r() < 0.78 ? 'gable' : 'shed';
  else if (small) form = mar.width >= 2.4 && area / Math.max(1, mar.length * mar.width) >= 0.8 && r() < 0.65 ? 'gable' : 'flat';
  else if (style === 'commercial' || style === 'contemporary' || area >= 420 || mar.width < 2.4 || (style === 'multi_family' && area > 260)) form = 'flat';
  else if (style === 'ranch' || style === 'split_level') form = r() < 0.55 ? 'hip' : 'gable';
  else if (style === 'bungalow') form = r() < 0.4 ? 'hip' : 'gable';
  else if (style === 'old_style' && mar.length / Math.max(mar.width, 1) < 1.35 && mar.width >= 7.5) form = r() < 0.7 ? 'hip' : 'gable'; // foursquare
  else if (area / Math.max(1, mar.length * mar.width) < 0.72) form = 'hip';
  else form = 'gable';
  if (form === 'gable' && style === 'victorian' && r() < 0.3) form = 'gambrel';
  // Ridge direction for gables: to the street for rows and old style, along it for colonials and capes.
  if (form !== 'flat' && fdir && style) {
    const along = towards(mar.long, fdir) >= towards(perp(mar.long), fdir) ? mar.long : perp(mar.long);
    const across = along === mar.long ? perp(mar.long) : mar.long;
    if (GABLE_TO_STREET.has(style)) axis = along;
    else if (SIDE_GABLE.has(style)) axis = across;
    else if (style === 'bungalow') axis = r() < 0.5 ? along : across;
    // Never span more than 14 m across the ridge.
    if (rectAlong(ring, axis).width > 14) axis = perp(axis);
  }
  // LiDAR.
  if (lidar && lidarOk) {
    lidarUsed = true;
    heightSrc = 'lidar';
    const f = lidar.form;
    form = f === 'mansard' ? 'hip' : f === 'complex' ? form : f;
    if (f !== 'flat' && f !== 'complex') {
      const az = (lidar.ridgeAzDeg * Math.PI) / 180;
      axis = [Math.sin(az), Math.cos(az)];
    }
    if (lidar.slopeDeg) pitchDeg = Math.max(8, Math.min(60, lidar.slopeDeg));
  }
  // Twins and rows: a hip against a party wall runs its ridge into that wall (perpendicular to it) and closes that end.
  let closed: (-1 | 1)[] = [];
  if (form === 'hip' && party.length && !small && !inp.mainSpec) {
    const pe = [...party].sort((a, b) => edgeLen(ring, b) - edgeLen(ring, a))[0];
    const pn = edgeNormal(ring, pe);
    if (Math.abs(dot(pn, axis)) < 0.7) {
      const side = rectAlong(ring, pn).width;
      if (edgeLen(ring, pe) >= side * 0.5 && rectAlong(ring, pn).width <= 14) axis = pn;
    }
    const rc = rectAlong(ring, axis);
    for (const e of party) {
      const n_ = edgeNormal(ring, e);
      const c = dot(n_, axis);
      if (Math.abs(c) < 0.7 || edgeLen(ring, e) < 1.5) continue;
      const end: -1 | 1 = c > 0 ? 1 : -1;
      const mid = lerp(ring, e, 0.5);
      if (dot(sub(mid, rc.center), axis) * end >= rc.length / 2 - 0.5 && !closed.includes(end)) closed.push(end);
    }
    // closed at both ends (the middle of a row): a plain gable between the party walls
    if (closed.length === 2) {
      form = 'gable';
      closed = [];
    }
  }
  const rect = rectAlong(ring, axis);
  const hw = Math.max(0.5, rect.width / 2);
  const maxRise = Math.min(form === 'hip' ? 4.2 : 6.5, hw * Math.tan((Math.min(pitchDeg + 12, 60) * Math.PI) / 180));
  const ruleRise = Math.min(maxRise, hw * Math.tan((pitchDeg * Math.PI) / 180));
  if (lidarUsed && lidar) {
    // The LiDAR eave is the lowest roof point (porch roofs, a rear ell): the main eave is where the roof's own pitch
    // brings it down from the ridge.
    ridge = lidar.ridgeM;
    const fromPitch = form === 'shed' ? ridge - 2 * hw * Math.tan((pitchDeg * Math.PI) / 180) : ridge - Math.min(maxRise, ruleRise);
    eave = Math.min(ridge - 0.6, Math.max(lidar.eaveM, fromPitch, floor + 2.4));
    if (form === 'flat') ridge = eave = Math.max(lidar.eaveM, Math.min(lidar.ridgeM, lidar.eaveM + 0.6));
    else if (ridge - eave < 0.6) form = 'flat';
  } else if (heightKnown && !small) {
    const H = fp.heightM;
    if (form === 'flat') ridge = eave = H;
    else {
      const gap = H - eave;
      if (gap < 0.9 && style && FLAT_OK.has(style) && (style !== 'old_style' || r() < 0.6)) {
        form = 'flat';
        ridge = eave = H;
      } else {
        const rise = Math.max(Math.min(gap, maxRise), Math.min(ruleRise, 1.4));
        ridge = H;
        eave = H - rise;
      }
    }
  } else {
    ridge = form === 'flat' ? eave : eave + ruleRise;
    if (small) {
      eave = Math.max(2.2, fpH - (form === 'flat' ? 0 : ruleRise));
      ridge = form === 'flat' ? eave : eave + Math.min(ruleRise, 0.9);
    }
  }
  if (small && form !== 'flat') {
    // Garages and sheds: a low roof over walls of at least 2.2 m.
    eave = Math.max(2.2, Math.min(eave, ridge - 0.4));
    ridge = Math.max(ridge, eave + 0.5);
  }
  if (accessory) {
    // Outbuildings: walls 2.3-3.1 m under a low gable (18-26 degrees) or a shed (9-13 degrees); a flat LiDAR roof is
    // a low shed (tar paper or shingles on a slight fall), a hip only where LiDAR says so.
    if (form === 'flat' || form === 'gambrel') form = 'shed';
    if (form === 'hip' && !lidarUsed) form = 'gable';
    const lidarPitch = lidarUsed && lidar && lidar.form !== 'flat' && lidar.slopeDeg ? Math.max(14, Math.min(35, lidar.slopeDeg)) : null;
    const accPitch = form === 'shed' ? 9 + r() * 4 : lidarPitch ?? 18 + r() * 8;
    const span = form === 'shed' ? 2 * hw : hw;
    const rise = Math.max(0.45, Math.min(1.9, span * Math.tan((accPitch * Math.PI) / 180)));
    const top = Math.min(4.8, Math.max(lidarUsed ? ridge : fpH, 2.9));
    eave = Math.max(2.3, Math.min(3.1, top - rise));
    ridge = eave + rise;
  }
  // A rear ell: as tall as the main block or a storey lower, under a low roll roof (or a shed off the block).
  let ellStoreys = 0;
  if (ms) {
    floor = ms.floor;
    const lower = ms.storeys >= 2 && r() < 0.55;
    ellStoreys = lower ? ms.storeys - 1 : ms.storeys;
    eave = floor + ellStoreys * ms.storeyH;
    form = r() < 0.7 ? 'flat' : 'shed';
    ridge = form === 'flat' ? eave : eave + Math.min(1.2, hw * 0.25);
    if (ridge > ms.eave - 0.1 && lower) ridge = Math.max(eave + 0.3, ms.eave - 0.1);
    // a shed falls toward the back of the lot
    if (form === 'shed' && fdir) axis = perp(fdir);
  }
  // Storey height from the walls actually there (between 2.5 and 3.6 m); the floor sinks on low walls.
  if (ms) storeyH = ms.storeyH;
  else if (!small) {
    const wallsH = eave - knee;
    storeyH = Math.max(2.5, Math.min(3.6, (wallsH - floor) / full));
    if (floor + full * storeyH > wallsH + 0.01) floor = Math.max(0.15, wallsH - full * storeyH);
  }
  const rect2 = ms ? rectAlong(ring, axis) : rect;
  if (form !== 'flat') pitchDeg = (Math.atan2(ridge - eave, form === 'shed' ? 2 * hw : hw) * 180) / Math.PI;
  else pitchDeg = 0;

  // Materials and colours.
  const wall = accessory ? accessoryWall(look, r) : wallOf(look, r);
  const wallColor = accessory && wall.mat === 'siding' ? pick(r, SIDING_OUTBUILDING) : wallColour(wall.mat, r);
  const upperColor = wall.upper ? wallColour(wall.upper, r) : null;
  const masonry = wall.mat === 'brick' || wall.mat === 'stone';
  const darkTrim = masonry && r() < 0.45;
  const trim = darkTrim ? pick(r, TRIM_DARK) : pick(r, TRIM_LIGHT);
  const sash = masonry ? (r() < 0.6 ? pick(r, TRIM_LIGHT) : trim) : pick(r, TRIM_LIGHT);
  const roofMat = accessory ? (look?.roofMat === 'metal' && r() < 0.5 ? 'metal' : 'shingle') : roofMatOf(look?.roofMat, form);
  const roofColor = roofTint(roofMat, pick(r, ROOF[roofMat]), inp.photo, form === 'flat');
  const parapet = form === 'flat' ? (style === 'rowhouse' || style === 'end_row' || style === 'commercial' || style === 'multi_family' || style === 'old_style' ? 0.35 + r() * 0.5 : 0.15) : 0;
  const cornice = form === 'flat' && main && front !== null && !!style && FLAT_OK.has(style) && style !== 'contemporary';

  const spec: HouseSpec = {
    v: 1, key: fp.key, ...idsOf(fp.key), role, seed, ring, lonlat,
    ground: g.med, groundLow: g.lo, groundHigh: g.hi,
    floor, storeys: ms ? Math.max(1, ellStoreys) : full, half: ms ? false : half, storeyH, eave, ridge, style, year, part: inp.part ?? 'whole',
    roof: {
      form, axis, center: rect2.center, length: rect2.length, width: rect2.width, pitchDeg,
      overhang: form === 'flat' ? 0 : accessory ? (form === 'shed' ? 0.3 : 0.25) : small ? 0.2 : style === 'bungalow' || style === 'ranch' ? 0.55 : 0.35,
      parapet, cornice, mat: roofMat, color: roofColor, corniceColor: pick(r, CORNICE),
      ...(closed.length ? { closed } : {}),
    },
    wall: {
      mat: wall.mat, upper: wall.upper, color: wallColor, upperColor, trim, sash,
      door: pick(r, DOORS), foundation: pick(r, FOUNDATION), lintel: masonry ? (r() < 0.6 ? '#b9b0a0' : '#8e8478') : null,
      shutters: main && !small && (style === 'colonial' || style === 'cape_cod' || (wall.mat === 'siding' && r() < 0.35)) && r() < 0.65 ? pick(r, SHUTTERS) : null,
    },
    front, party, openings: [], dormers: [], porch: null, stoop: null, bay: null, chimney: null,
    source: { look: !!look, lidar: lidarUsed, height: heightSrc },
  };
  if (ms) {
    // the ell is built like its main block
    spec.wall = { ...ms.wall };
    spec.roof.color = form === 'flat' ? roofTint('roll', pick(r, ROOF.roll), inp.photo, true) : ms.roof.color;
    spec.roof.mat = form === 'flat' ? 'roll' : ms.roof.mat;
    spec.roof.parapet = form === 'flat' ? 0.12 : 0;
    spec.roof.cornice = false;
    spec.roof.overhang = form === 'flat' ? 0 : 0.25;
    spec.style = ms.style;
    spec.building = ms.building;
    spec.front = null;
  }
  if (inp.porchPts && front !== null && !ms) {
    // the footprint's own front porch
    const a = ring[front], b = ring[(front + 1) % ring.length];
    const L = len(sub(b, a));
    const d = norm(sub(b, a));
    const nn: P2 = [d[1], -d[0]];
    const us = inp.porchPts.map((p) => dot(sub(p, a), d));
    const ds = inp.porchPts.map((p) => dot(sub(p, a), nn));
    const u0 = Math.max(0, Math.min(...us)), u1 = Math.min(L, Math.max(...us));
    const depth = Math.max(...ds);
    if (u1 - u0 > 1.5 && depth > 0.9 && depth < 4) {
      spec.porch = { edge: front, u0, u1, depth, deck: Math.min(spec.floor, 2.4), roof: Math.min(spec.floor, 2.4) + Math.min(2.9, spec.storeyH - 0.15), columns: Math.max(2, Math.round((u1 - u0) / 2.6) + 1), stepsU: (u0 + u1) / 2 };
    }
  }
  if (accessory) dressOutbuilding(spec, r, opts, area);
  else dress(spec, r, opts, main, small, old, look, !!ms);
  return spec;
}

/** The wall top (above ground) at a plan point, from the roof. */
export function wallTop(spec: HouseSpec, p: P2): number {
  const { form, axis, center } = spec.roof;
  if (form === 'flat') return spec.eave + spec.roof.parapet;
  const t = dot(sub(p, center), [-axis[1], axis[0]]);
  if (form === 'hip') return hipClosedAt(spec, p) ? profileZ(spec, t) : spec.eave;
  return profileZ(spec, t);
}

/** A hip roof's closed end (roof.closed) at plan point p: the point lies on that end's wall line (within 0.3 m). */
export function hipClosedAt(spec: HouseSpec, p: P2): boolean {
  const { closed, axis, center, length } = spec.roof;
  if (spec.roof.form !== 'hip' || !closed?.length) return false;
  const s = dot(sub(p, center), axis);
  return closed.some((e) => s * e >= length / 2 - 0.3);
}

/** Roof height above ground at a distance t across the ridge (gable family; continues past the eaves). */
export function profileZ(spec: HouseSpec, t: number): number {
  const { form, width } = spec.roof;
  const hw = Math.max(0.5, width / 2);
  const rise = spec.ridge - spec.eave;
  if (form === 'shed') return spec.eave + (rise * (hw - t)) / (2 * hw);
  const a = Math.abs(t);
  if (form === 'gambrel') {
    const b = hw * 0.55; // lower steep part from hw to b, upper from b to 0
    const zb = spec.eave + rise * 0.72;
    return a >= b ? zb - ((a - b) / (hw - b)) * (zb - spec.eave) : spec.ridge - (a / b) * (spec.ridge - zb);
  }
  return spec.ridge - (a / hw) * rise;
}

/** Breakpoints across the ridge where the profile bends (gable: 0; gambrel: 0 and +-b; shed: none). */
export function profileBreaks(spec: HouseSpec): number[] {
  const hw = Math.max(0.5, spec.roof.width / 2);
  if (spec.roof.form === 'gable' || (spec.roof.form === 'hip' && spec.roof.closed?.length)) return [0];
  if (spec.roof.form === 'gambrel') return [-hw * 0.55, 0, hw * 0.55];
  return [];
}

/** Windows, doors, porch, stoop, bay window, dormers and chimney. */
function dress(spec: HouseSpec, r: () => number, opts: SpecOptions, main: boolean, small: boolean, old: boolean, look: Look | undefined, ell = false) {
  const ring = spec.ring;
  const n = ring.length;
  const groundAt = (p: P2) => opts.groundAt(p[0], p[1]) - spec.ground;
  const partySet = new Set(spec.party);
  const style = spec.style;
  const lites: 1 | 6 = old && r() < 0.3 ? 6 : 1;
  if (small) {
    // A garage door on the front (or the longest edge); a shed a plain door.
    const e = spec.front ?? longestEdge(ring);
    const L = edgeLen(ring, e);
    if (spec.role === 'garage' && L >= 2.8) {
      const w = L >= 6.2 ? (r() < 0.5 ? 4.9 : 2.75) : Math.min(2.75, L - 0.5);
      const gz = groundAt(lerp(ring, e, 0.5)) + 0.02;
      spec.openings.push({ edge: e, kind: 'garage', u: L / 2, w, z: Math.max(0.02, gz), h: Math.min(2.15, spec.eave - Math.max(0, gz) - 0.25) });
    } else if (L >= 1.4) spec.openings.push({ edge: e, kind: 'door', u: L / 2, w: 0.85, z: 0.12, h: Math.min(2.0, spec.eave - 0.35) });
    return;
  }
  if (!main) return;
  const winW = lites === 6 ? 0.85 : old ? 0.85 : 0.9;
  const winH = Math.min(old ? 1.65 : 1.4, spec.storeyH - 1.2);
  const sillAt = (k: number) => spec.floor + k * spec.storeyH + (old ? 0.75 : 0.85);
  const front = spec.front;
  // Porch / stoop and the door.
  const porchStyle = style === 'old_style' || style === 'bungalow' || style === 'colonial' || style === 'victorian' || style === 'cape_cod' || style === 'end_row' || style === 'rowhouse';
  const porchP = style === 'bungalow' ? 0.85 : style === 'old_style' || style === 'victorian' ? 0.6 : style === 'rowhouse' || style === 'end_row' ? 0.4 : 0.45;
  let doorU: number | null = null;
  if (front !== null) {
    const L = edgeLen(ring, front);
    const narrow = L < 7.5;
    // Rows put the door to one side (away from the party wall that is not there); detached houses near the middle.
    const side = r() < 0.5 ? -1 : 1;
    doorU = narrow ? (side < 0 ? 1.05 : L - 1.05) : L / 2 + side * (r() < 0.5 ? 0 : Math.min(1.6, L / 4));
    const preset = spec.porch;
    if (preset) doorU = Math.max(preset.u0 + 0.7, Math.min(preset.u1 - 0.7, doorU));
    doorU = Math.max(0.7, Math.min(L - 0.7, doorU));
    if (preset) preset.stepsU = doorU;
    const doorBottom = spec.floor;
    spec.openings.push({ edge: front, kind: 'door', u: doorU, w: 0.95, z: doorBottom, h: Math.min(2.2, spec.storeyH - 0.5) });
    if (preset) {
      // set by the footprint
    } else if (porchStyle && r() < porchP && L >= 3.2 && spec.floor < 2.6) {
      const full = narrow || r() < 0.6;
      const pw = full ? L : Math.min(L, Math.max(3.2, L * (0.45 + r() * 0.2)));
      const u0 = full ? 0 : Math.max(0, Math.min(L - pw, doorU - pw / 2));
      spec.porch = {
        edge: front, u0, u1: u0 + pw, depth: style === 'rowhouse' || style === 'end_row' ? 1.8 + r() * 0.5 : 2.1 + r() * 0.6,
        deck: spec.floor, roof: spec.floor + Math.min(2.9, spec.storeyH - 0.15), columns: Math.max(2, Math.round(pw / 2.6) + 1), stepsU: doorU,
      };
    } else {
      const gd = groundAt(lerp(ring, front, doorU / L));
      const rise = spec.floor - gd;
      if (rise > 0.25) spec.stoop = { edge: front, u: doorU, w: 1.3, top: spec.floor, steps: Math.max(1, Math.round(rise / 0.18)) };
    }
  }
  // A bay window on the front of victorian and some old-style houses, beside the door (over a porch: an oriel).
  if (!ell && front !== null && doorU !== null && spec.storeys >= 1 && (style === 'victorian' ? r() < 0.8 : style === 'old_style' ? spec.storeys >= 2 && r() < 0.3 : false)) {
    const L = edgeLen(ring, front);
    const w = 2.6, depth = 0.7;
    const u = doorU < L / 2 ? Math.min(L - w / 2 - 0.45, Math.max(L * 0.68, doorU + w / 2 + 0.75)) : Math.max(w / 2 + 0.45, Math.min(L * 0.32, doorU - w / 2 - 0.75));
    const clear = Math.abs(u - doorU) >= w / 2 + 0.6 && u - w / 2 >= 0.4 && u + w / 2 <= L - 0.4;
    const p = spec.porch;
    const overPorch = !!p && p.edge === front && p.u0 < u + w / 2 && p.u1 > u - w / 2;
    const gMin = Math.min(groundAt(lerp(ring, front, (u - w / 2) / L)), groundAt(lerp(ring, front, (u + w / 2) / L)));
    const z0 = overPorch ? p!.roof + 0.45 : gMin - 0.3;
    const top = Math.min(wallTopAt(spec, ring, front, u - w / 2 - 0.2), wallTopAt(spec, ring, front, u + w / 2 + 0.2), spec.eave);
    const z1 = Math.min(spec.floor + Math.min(2, spec.storeys) * spec.storeyH - 0.1, top - 0.45);
    const windows: { z: number; h: number }[] = [];
    for (let k = 0; k < spec.storeys; k++) {
      const z = sillAt(k);
      if (z >= z0 + 0.3 && z + winH <= z1 - 0.12) windows.push({ z, h: winH });
    }
    if (clear && z1 - z0 > 1.9 && windows.length) spec.bay = { edge: front, u, w, depth, z0, z1, windows };
  }
  const bayW = spec.bay;
  // Windows per edge.
  for (let e = 0; e < n; e++) {
    if (partySet.has(e)) continue;
    const L = edgeLen(ring, e);
    if (L < 1.6) continue;
    const isFront = e === front;
    const margin = L < 4 ? 0.5 : 0.75;
    const avail = L - 2 * margin;
    const bay = isFront ? (old ? 2.1 : 2.6) : 2.7 + r() * 0.6;
    const cols = Math.max(1, Math.round(avail / bay));
    const us = Array.from({ length: cols }, (_, k) => margin + (avail * (k + 0.5)) / cols);
    const colKeep = us.map(() => isFront || r() > 0.28);
    if (!isFront && !colKeep.some(Boolean)) colKeep[Math.floor(r() * cols)] = true;
    // Wide ranch fronts get a picture window.
    for (let k = 0; k < spec.storeys; k++) {
      us.forEach((u, c) => {
        if (!colKeep[c]) return;
        if (!isFront && r() < 0.12) return;
        const z = sillAt(k);
        if (k === 0 && isFront && doorU !== null && Math.abs(u - doorU) < winW / 2 + 0.95 / 2 + 0.25) return;
        if (bayW && e === bayW.edge && Math.abs(u - bayW.u) < bayW.w / 2 + winW / 2 + 0.15 && z < bayW.z1 && z + winH > bayW.z0) return;
        const pic = k === 0 && isFront && (style === 'ranch' || style === 'bungalow') && c === Math.floor(cols / 2) && avail > 6 && doorU !== null && Math.abs(u - doorU) > 2;
        const w = pic ? 1.9 : winW;
        if (u - w / 2 < 0.3 || u + w / 2 > L - 0.3) return;
        const top = z + winH;
        const wt = Math.min(wallTopAt(spec, ring, e, u - w / 2), wallTopAt(spec, ring, e, u + w / 2));
        if (top > wt - 0.25) return;
        spec.openings.push({ edge: e, kind: 'window', u, w, z, h: pic ? winH * 0.85 : winH, lites: pic ? 1 : lites });
      });
    }
    // Basement windows where the ground falls away under the first floor.
    if (look?.basement !== false) {
      for (const [c, u] of us.entries()) {
        if (!colKeep[c] || (isFront && doorU !== null && Math.abs(u - doorU) < 1.0)) continue;
        if (bayW && e === bayW.edge && Math.abs(u - bayW.u) < bayW.w / 2 + 0.5) continue;
        const gd = groundAt(lerp(ring, e, u / L));
        if (spec.floor - gd > 2.6) {
          // A walk-out: a full window a storey down.
          const z = spec.floor - spec.storeyH + 0.85;
          if (z > gd + 0.3) spec.openings.push({ edge: e, kind: 'window', u, w: winW, z, h: winH * 0.9, lites });
        } else if (spec.floor - gd > 0.65 && r() < 0.8) spec.openings.push({ edge: e, kind: 'basement', u, w: 0.8, z: Math.max(gd + 0.12, spec.floor - 0.55), h: 0.38 });
      }
    }
    // Attic windows in a tall gable end.
    if (spec.roof.form === 'gable' || spec.roof.form === 'gambrel') {
      const mid = lerp(ring, e, 0.5);
      const t0 = wallTop(spec, ring[e]), t1 = wallTop(spec, ring[(e + 1) % n]);
      const peak = wallTopAt(spec, ring, e, L / 2);
      if (peak - Math.max(t0, t1) > 1.9 && peak - spec.eave > 2.2 && L > 3) {
        const two = spec.half && L > 6.5;
        const z = spec.eave + 0.25;
        const h = Math.min(1.25, peak - z - 0.6);
        if (h > 0.6) {
          const offs = two ? [-0.75, 0.75] : [0];
          for (const o of offs) spec.openings.push({ edge: e, kind: 'attic', u: L / 2 + o, w: two ? 0.75 : 0.8, z, h, lites });
        }
        void mid;
      }
    }
  }
  // Dormers on half storeys (gable roofs): on the slope facing the street, or both slopes along a deep house.
  if (!ell && (spec.half || style === 'cape_cod') && (spec.roof.form === 'gable') && spec.ridge - spec.eave > 2.4 && spec.roof.length > 4) {
    const v: P2 = [-spec.roof.axis[1], spec.roof.axis[0]];
    const fd = front !== null ? edgeNormal(ring, front) : null;
    const facing = fd ? dot(fd, v) : 0;
    const sides: (1 | -1)[] = Math.abs(facing) > 0.6 ? [facing > 0 ? 1 : -1] : [1, -1];
    const count = Math.max(1, Math.min(3, Math.floor((spec.roof.length - 1.5) / 3.2)));
    for (const side of sides)
      for (let k = 0; k < (Math.abs(facing) > 0.6 ? count : 1); k++) {
        const s = sides.length === 1 ? (count === 1 ? 0 : -spec.roof.length / 2 + 1.2 + ((spec.roof.length - 2.4) * (k + 0.5)) / count) : (r() - 0.5) * spec.roof.length * 0.3;
        spec.dormers.push({ s, side, w: 1.7, h: 1.05 });
      }
  }
  // Chimney on old houses: brick, by the ridge near one end (flat roofs: by a side wall).
  if (!ell && (old ? r() < 0.8 : r() < 0.25)) {
    const { axis, center, length, width } = spec.roof;
    const v: P2 = [-axis[1], axis[0]];
    const end = r() < 0.5 ? -1 : 1;
    const s = end * Math.max(0, length / 2 - 1.1);
    const t = spec.roof.form === 'flat' ? (r() < 0.5 ? -1 : 1) * Math.max(0, width / 2 - 0.6) : (r() - 0.5) * 0.6;
    const at: P2 = [center[0] + axis[0] * s + v[0] * t, center[1] + axis[1] * s + v[1] * t];
    if (pointInRing(at[0], at[1], ring)) spec.chimney = { at, w: 0.6, d: 0.85, top: spec.ridge + (spec.roof.form === 'flat' ? spec.roof.parapet + 1.0 : 0.9) };
  }
}

const edgeLen = (ring: P2[], e: number) => len(sub(ring[(e + 1) % ring.length], ring[e]));
const lerp = (ring: P2[], e: number, f: number): P2 => {
  const a = ring[e], b = ring[(e + 1) % ring.length];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
};
function longestEdge(ring: P2[]): number {
  let best = 0;
  for (let i = 1; i < ring.length; i++) if (edgeLen(ring, i) > edgeLen(ring, best)) best = i;
  return best;
}
/** Wall top above ground at u metres along edge e. */
export function wallTopAt(spec: HouseSpec, ring: P2[], e: number, u: number): number {
  const L = edgeLen(ring, e);
  return wallTop(spec, lerp(ring, e, Math.max(0, Math.min(1, u / Math.max(L, 1e-6)))));
}

/** The spec as plain JSON (numbers rounded to the centimetre), for the Blender stills. */
export function specJson(spec: HouseSpec): Record<string, unknown> {
  const out = JSON.parse(JSON.stringify({ ...spec, lonlat: [] }, (_k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v)));
  out.lonlat = spec.lonlat.map((p) => [Math.round(p[0] * 1e7) / 1e7, Math.round(p[1] * 1e7) / 1e7]);
  return out;
}
