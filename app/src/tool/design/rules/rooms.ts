// Rooms for the rules: each level's walls drawn onto a fine grid, the open floor split into the spaces the walls close
// off, and each room seed matched to its space. Robust to walls that cross, stop short or meet off their ends, and
// fast enough to run on every edit (a cottage level is about 100k cells; the grid is cached per walls array, so moving
// furniture does not redraw it). A rectangular space has its sides snapped to the exact wall faces, so a room drawn
// 7 ft 0 in reads 7 ft 0 in, not a grid step less.
//
// Labels: -3 outside the footprint, -2 wall, 0.. a space. Doors do not split walls here: a room is the space its walls
// enclose, door or not (the doors join rooms for the "can you get in" checks).
import type { DesignDoc, Footprint, Id, Opening, Room, Vec2, Wall } from '../model';
import { segDist, wallAt, wallDir, wallLeft, wallLen } from './geom';

export const OUTSIDE = -3;
export const WALL = -2;

export interface Space {
  index: number;
  cells: number;
  areaM2: number;
  /** Bounding box, metres; sides snapped to wall faces when the space is a rectangle. */
  box: { x0: number; y0: number; x1: number; y1: number };
  /** The space fills its bounding box (an ordinary rectangular room). */
  rect: boolean;
  /** Least horizontal dimension: the short side of the largest rectangle that fits inside, metres. */
  minDimM: number;
  /** A point inside, for check markers. */
  at: Vec2;
}

export interface LevelPlan {
  level: number;
  cell: number;
  nx: number;
  ny: number;
  label: Int32Array;
  spaces: Space[];
  walls: Wall[];
  /** Space index of each room on the level (missing when its seed is in a wall or outside). */
  roomSpace: Map<Id, number>;
  /** Rooms in each space. */
  spaceRooms: Room[][];
}

const TARGET_CELLS = 120_000;
const MIN_CELL = 0.025;
const MAX_CELL = 0.08;

interface Raster {
  cell: number;
  nx: number;
  ny: number;
  label: Int32Array;
  spaces: Space[];
  walls: Wall[];
}

const cache = new WeakMap<Wall[], Map<string, Raster>>();

function cellSize(fp: Pick<Footprint, 'w' | 'd'>): number {
  return Math.min(MAX_CELL, Math.max(MIN_CELL, Math.sqrt((fp.w * fp.d) / TARGET_CELLS)));
}

function raster(doc: DesignDoc, level: number): Raster {
  const fp = doc.footprint;
  const key = `${level}|${fp.w}|${fp.d}`;
  let byKey = cache.get(doc.walls);
  if (!byKey) cache.set(doc.walls, (byKey = new Map()));
  const hit = byKey.get(key);
  if (hit) return hit;

  const cell = cellSize(fp);
  const nx = Math.max(1, Math.ceil(fp.w / cell));
  const ny = Math.max(1, Math.ceil(fp.d / cell));
  const label = new Int32Array(nx * ny).fill(-1);
  const walls = doc.walls.filter((w) => w.level === level && wallLen(w) > 1e-6);
  for (const w of walls) {
    const h = w.thickness / 2 + 1e-9;
    const i0 = Math.max(0, Math.floor((Math.min(w.a.x, w.b.x) - h) / cell));
    const i1 = Math.min(nx - 1, Math.ceil((Math.max(w.a.x, w.b.x) + h) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(w.a.y, w.b.y) - h) / cell));
    const j1 = Math.min(ny - 1, Math.ceil((Math.max(w.a.y, w.b.y) + h) / cell));
    for (let j = j0; j <= j1; j++) {
      const y = (j + 0.5) * cell;
      for (let i = i0; i <= i1; i++) {
        const k = i + j * nx;
        if (label[k] === WALL) continue;
        if (segDist({ x: (i + 0.5) * cell, y }, w.a, w.b) <= h) label[k] = WALL;
      }
    }
  }
  const stack = new Int32Array(nx * ny);
  // Open floor that reaches the footprint's edge is outside the walls (round wall ends leave specks at the corners).
  {
    let top = 0;
    const seed = (k: number) => {
      if (label[k] === -1) {
        label[k] = OUTSIDE;
        stack[top++] = k;
      }
    };
    for (let i = 0; i < nx; i++) seed(i), seed(i + (ny - 1) * nx);
    for (let j = 0; j < ny; j++) seed(j * nx), seed(nx - 1 + j * nx);
    while (top) {
      const k = stack[--top];
      const i = k % nx, j = (k - i) / nx;
      if (i > 0) seed(k - 1);
      if (i < nx - 1) seed(k + 1);
      if (j > 0) seed(k - nx);
      if (j < ny - 1) seed(k + nx);
    }
  }
  // Open floor into spaces (4-connected).
  const spaces: Space[] = [];
  for (let s = 0; s < label.length; s++) {
    if (label[s] !== -1) continue;
    const idx = spaces.length;
    let top = 0, cells = 0;
    let i0 = nx, i1 = -1, j0 = ny, j1 = -1;
    label[s] = idx;
    stack[top++] = s;
    while (top) {
      const k = stack[--top];
      cells++;
      const i = k % nx, j = (k - i) / nx;
      if (i < i0) i0 = i;
      if (i > i1) i1 = i;
      if (j < j0) j0 = j;
      if (j > j1) j1 = j;
      if (i > 0 && label[k - 1] === -1) (label[k - 1] = idx), (stack[top++] = k - 1);
      if (i < nx - 1 && label[k + 1] === -1) (label[k + 1] = idx), (stack[top++] = k + 1);
      if (j > 0 && label[k - nx] === -1) (label[k - nx] = idx), (stack[top++] = k - nx);
      if (j < ny - 1 && label[k + nx] === -1) (label[k + nx] = idx), (stack[top++] = k + nx);
    }
    spaces.push(measure(idx, cells, i0, i1, j0, j1, cell, nx, label, walls, fp));
  }
  const r: Raster = { cell, nx, ny, label, spaces, walls };
  byKey.set(key, r);
  return r;
}

/** Snap a grid side of a space to the nearest wall face that runs along it. */
function snapSide(grid: number, axis: 'x' | 'y', sign: 1 | -1, span: [number, number], walls: Wall[], tol: number, fp: Pick<Footprint, 'w' | 'd'>): number {
  let best = grid, bestD = tol;
  for (const w of walls) {
    const along = axis === 'x' ? Math.abs(w.a.x - w.b.x) < 1e-6 : Math.abs(w.a.y - w.b.y) < 1e-6;
    if (!along) continue;
    const c = axis === 'x' ? w.a.x : w.a.y;
    // The face toward the space: a left side (sign -1) of the space meets the wall's far face.
    const face = c - sign * (w.thickness / 2);
    const lo = (axis === 'x' ? Math.min(w.a.y, w.b.y) : Math.min(w.a.x, w.b.x)) - w.thickness / 2;
    const hi = (axis === 'x' ? Math.max(w.a.y, w.b.y) : Math.max(w.a.x, w.b.x)) + w.thickness / 2;
    if (hi < span[0] || lo > span[1]) continue;
    const d = Math.abs(face - grid);
    if (d <= bestD) {
      best = face;
      bestD = d;
    }
  }
  // The footprint edge itself bounds a space with no wall there.
  const edge = sign === -1 ? 0 : axis === 'x' ? fp.w : fp.d;
  if (Math.abs(edge - grid) <= Math.min(bestD, tol)) best = edge;
  return best;
}

function measure(idx: number, cells: number, i0: number, i1: number, j0: number, j1: number, cell: number, nx: number, label: Int32Array, walls: Wall[], fp: Pick<Footprint, 'w' | 'd'>): Space {
  const bw = i1 - i0 + 1, bh = j1 - j0 + 1;
  const rect = cells >= 0.985 * bw * bh;
  let box = { x0: i0 * cell, y0: j0 * cell, x1: (i1 + 1) * cell, y1: (j1 + 1) * cell };
  let minDim: number;
  let area = cells * cell * cell;
  if (rect) {
    const tol = 1.01 * cell;
    const ys: [number, number] = [box.y0, box.y1], xs: [number, number] = [box.x0, box.x1];
    box = {
      x0: snapSide(box.x0, 'x', -1, ys, walls, tol, fp),
      x1: snapSide(box.x1, 'x', 1, ys, walls, tol, fp),
      y0: snapSide(box.y0, 'y', -1, xs, walls, tol, fp),
      y1: snapSide(box.y1, 'y', 1, xs, walls, tol, fp),
    };
    minDim = Math.min(box.x1 - box.x0, box.y1 - box.y0);
    area = (box.x1 - box.x0) * (box.y1 - box.y0);
  } else {
    minDim = largestRectMin(idx, i0, i1, j0, j1, nx, label) * cell;
  }
  // A point inside: the middle of the box if it is in the space, else the first cell of the middle row.
  let at = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
  const ci = Math.min(i1, Math.max(i0, Math.floor(at.x / cell))), cj = Math.min(j1, Math.max(j0, Math.floor(at.y / cell)));
  if (label[ci + cj * nx] !== idx) {
    const j = Math.floor((j0 + j1) / 2);
    for (let i = i0; i <= i1; i++) {
      if (label[i + j * nx] === idx) {
        at = { x: (i + 0.5) * cell, y: (j + 0.5) * cell };
        break;
      }
    }
  }
  return { index: idx, cells, areaM2: area, box, rect, minDimM: minDim, at };
}

/** Short side (in cells) of the largest-area rectangle inside the space (histogram method). */
function largestRectMin(idx: number, i0: number, i1: number, j0: number, j1: number, nx: number, label: Int32Array): number {
  const w = i1 - i0 + 1;
  const hist = new Int32Array(w);
  let bestArea = 0, bestMin = 0;
  const st = new Int32Array(w + 1);
  for (let j = j0; j <= j1; j++) {
    for (let i = 0; i < w; i++) hist[i] = label[i0 + i + j * nx] === idx ? hist[i] + 1 : 0;
    let top = 0;
    for (let i = 0; i <= w; i++) {
      const h = i < w ? hist[i] : 0;
      while (top && hist[st[top - 1]] >= h) {
        const height = hist[st[--top]];
        const left = top ? st[top - 1] + 1 : 0;
        const width = i - left;
        const a = height * width;
        if (a > bestArea) {
          bestArea = a;
          bestMin = Math.min(height, width);
        }
      }
      st[top++] = i;
    }
  }
  return bestMin;
}

/** The plan of one level: spaces, and which room is in which. */
export function levelPlan(doc: DesignDoc, level: number): LevelPlan {
  const r = raster(doc, level);
  const roomSpace = new Map<Id, number>();
  const spaceRooms: Room[][] = r.spaces.map(() => []);
  for (const room of doc.rooms) {
    if (room.level !== level) continue;
    const s = spaceNear(r, room.seed, 0.3);
    if (s >= 0) {
      roomSpace.set(room.id, s);
      spaceRooms[s].push(room);
    }
  }
  return { level, ...r, roomSpace, spaceRooms };
}

/** Label under a plan point: a space index, WALL or OUTSIDE. */
export function labelAt(lp: Pick<LevelPlan, 'cell' | 'nx' | 'ny' | 'label'>, p: Vec2): number {
  const i = Math.floor(p.x / lp.cell), j = Math.floor(p.y / lp.cell);
  if (i < 0 || j < 0 || i >= lp.nx || j >= lp.ny) return OUTSIDE;
  return lp.label[i + j * lp.nx];
}

/** The space under p, or the nearest space within `reach` metres when p is in a wall. -1 when none. */
function spaceNear(r: Pick<LevelPlan, 'cell' | 'nx' | 'ny' | 'label'>, p: Vec2, reach: number): number {
  const here = labelAt(r, p);
  if (here >= 0) return here;
  if (here === OUTSIDE) return -1;
  const steps = Math.ceil(reach / r.cell);
  for (let s = 1; s <= steps; s++) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const l = labelAt(r, { x: p.x + dx * s * r.cell, y: p.y + dy * s * r.cell });
      if (l >= 0) return l;
    }
  }
  return -1;
}

export interface OpeningSides {
  wall: Wall;
  /** Centre of the opening on the wall's centre line. */
  at: Vec2;
  /** Labels on the wall's left (see geom.wallLeft) and right side. */
  left: number;
  right: number;
}

/** What lies on either side of a door or window: a space, or OUTSIDE. */
export function openingSides(doc: DesignDoc, lp: LevelPlan, o: Opening): OpeningSides | null {
  const wall = lp.walls.find((w) => w.id === o.wallId) ?? doc.walls.find((w) => w.id === o.wallId);
  if (!wall || wall.level !== lp.level) return null;
  const at = wallAt(wall, o.t);
  const n = wallLeft(wall), u = wallDir(wall);
  const off = wall.thickness / 2 + 1.5 * lp.cell;
  const side = (sgn: 1 | -1) => {
    for (const slide of [0, -o.width / 4, o.width / 4, -o.width / 2.5, o.width / 2.5]) {
      const p = { x: at.x + n.x * off * sgn + u.x * slide, y: at.y + n.y * off * sgn + u.y * slide };
      const l = labelAt(lp, p);
      if (l !== WALL) return l;
      // Just past a crossing wall: step a little further out.
      const q = { x: p.x + n.x * lp.cell * 3 * sgn, y: p.y + n.y * lp.cell * 3 * sgn };
      const m = labelAt(lp, q);
      if (m !== WALL) return m;
    }
    return WALL;
  };
  return { wall, at, left: side(1), right: side(-1) };
}

/**
 * Exact Euclidean distance (metres) from each free cell of one space to the nearest blocked cell, over the space's
 * bounding box. `blocked(i, j)` adds blockers (furniture) on top of walls and other spaces. Felzenszwalb's two-pass
 * transform. Returns the largest distance and where it is.
 */
export function clearestPoint(lp: LevelPlan, space: number, blocked: (x: number, y: number) => boolean, stride = 1): { r: number; at: Vec2 } {
  const s = lp.spaces[space];
  // Work on every `stride`-th cell: a coarse grid is plenty for a 60 in circle.
  const st = Math.max(1, Math.floor(stride));
  const c = lp.cell * st;
  const i0 = Math.max(0, Math.floor(s.box.x0 / lp.cell) - st), i1 = Math.min(lp.nx - 1, Math.ceil(s.box.x1 / lp.cell) + st);
  const j0 = Math.max(0, Math.floor(s.box.y0 / lp.cell) - st), j1 = Math.min(lp.ny - 1, Math.ceil(s.box.y1 / lp.cell) + st);
  const W = Math.floor((i1 - i0) / st) + 1, H = Math.floor((j1 - j0) / st) + 1;
  const INF = 1e12;
  const f = new Float64Array(W * H);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const gi = i0 + i * st, gj = j0 + j * st;
      const free = lp.label[gi + gj * lp.nx] === space && !blocked((gi + 0.5) * lp.cell, (gj + 0.5) * lp.cell);
      f[i + j * W] = free ? INF : 0;
    }
  }
  const n = Math.max(W, H);
  const d = new Float64Array(n), z = new Float64Array(n + 1), vv = new Int32Array(n), tmp = new Float64Array(n);
  const pass = (get: (k: number) => number, set: (k: number, x: number) => void, m: number) => {
    for (let q = 0; q < m; q++) tmp[q] = get(q);
    let k = 0;
    vv[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < m; q++) {
      let sct = (tmp[q] + q * q - (tmp[vv[k]] + vv[k] * vv[k])) / (2 * q - 2 * vv[k]);
      while (sct <= z[k]) {
        k--;
        sct = (tmp[q] + q * q - (tmp[vv[k]] + vv[k] * vv[k])) / (2 * q - 2 * vv[k]);
      }
      k++;
      vv[k] = q;
      z[k] = sct;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < m; q++) {
      while (z[k + 1] < q) k++;
      d[q] = (q - vv[k]) * (q - vv[k]) + tmp[vv[k]];
      set(q, d[q]);
    }
  };
  for (let i = 0; i < W; i++) pass((k) => f[i + k * W], (k, x) => (f[i + k * W] = x), H);
  for (let j = 0; j < H; j++) pass((k) => f[k + j * W], (k, x) => (f[k + j * W] = x), W);
  let best = 0, bi = 0, bj = 0;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const x = f[i + j * W];
      if (x > best && x < INF / 2) {
        best = x;
        bi = i;
        bj = j;
      }
    }
  }
  // Distance from a sample to the nearest blocked sample, less half a step to reach its edge.
  const r = Math.max(0, Math.sqrt(best) * c - c / 2);
  return { r, at: { x: (i0 + bi * st + 0.5) * lp.cell, y: (j0 + bj * st + 0.5) * lp.cell } };
}

/**
 * Floor of a space (m²) that lies in some side x side square fully inside it: the part of the room that is at least
 * `side` across both ways. A rectangle is exact; other shapes are measured on the grid (one cell of slack).
 */
const wideMemo = new WeakMap<Int32Array, Map<string, number>>();

export function wideArea(lp: LevelPlan, space: number, side: number): number {
  const s = lp.spaces[space];
  if (s.rect) return Math.min(s.box.x1 - s.box.x0, s.box.y1 - s.box.y0) >= side - 1e-6 ? s.areaM2 : 0;
  // Walls only: cached with the grid, so moving furniture does not recount it.
  let m = wideMemo.get(lp.label);
  if (!m) wideMemo.set(lp.label, (m = new Map()));
  const key = `${space}|${side}`;
  const hit = m.get(key);
  if (hit !== undefined) return hit;
  const v = wideAreaOf(lp, space, side);
  m.set(key, v);
  return v;
}

function wideAreaOf(lp: LevelPlan, space: number, side: number): number {
  const s = lp.spaces[space];
  const k = Math.max(1, Math.ceil(side / lp.cell - 1e-6) - 1);
  const i0 = Math.max(0, Math.floor(s.box.x0 / lp.cell) - 1), i1 = Math.min(lp.nx - 1, Math.ceil(s.box.x1 / lp.cell));
  const j0 = Math.max(0, Math.floor(s.box.y0 / lp.cell) - 1), j1 = Math.min(lp.ny - 1, Math.ceil(s.box.y1 / lp.cell));
  const W = i1 - i0 + 1, H = j1 - j0 + 1;
  if (W < k || H < k) return 0;
  // Summed-area table of the space's cells.
  const sat = new Int32Array((W + 1) * (H + 1));
  for (let j = 0; j < H; j++) {
    let row = 0;
    for (let i = 0; i < W; i++) {
      row += lp.label[i0 + i + (j0 + j) * lp.nx] === space ? 1 : 0;
      sat[i + 1 + (j + 1) * (W + 1)] = sat[i + 1 + j * (W + 1)] + row;
    }
  }
  // Every k x k window fully inside marks its cells (2D difference array).
  const diff = new Int32Array((W + 1) * (H + 1));
  const full = k * k;
  for (let j = 0; j + k <= H; j++) {
    for (let i = 0; i + k <= W; i++) {
      const n = sat[i + k + (j + k) * (W + 1)] - sat[i + (j + k) * (W + 1)] - sat[i + k + j * (W + 1)] + sat[i + j * (W + 1)];
      if (n !== full) continue;
      diff[i + j * (W + 1)]++;
      diff[i + k + j * (W + 1)]--;
      diff[i + (j + k) * (W + 1)]--;
      diff[i + k + (j + k) * (W + 1)]++;
    }
  }
  let covered = 0;
  const acc = new Int32Array(W + 1);
  for (let j = 0; j < H; j++) {
    let run = 0;
    for (let i = 0; i < W; i++) {
      run += diff[i + j * (W + 1)];
      acc[i] += run;
      if (acc[i] > 0) covered++;
    }
  }
  return covered * lp.cell * lp.cell;
}
