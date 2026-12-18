// Auto fly-through: a camera path from outside the front door through every room of a level.
// Pure functions (no THREE, no React) so the path can be tested: it only ever goes through door gaps, never walls.
//
// 1. Rasterise the level on a 10 cm grid twice: rooms (doors shut, no furniture) and walkable floor (doors open,
//    a clearance round walls and furniture).
// 2. Flood-fill each room from its seed; its stop is the walkable cell nearest the room's centre of area.
// 3. Order the rooms (nearest next by walking distance), A* between stops, pin two points straight through each
//    door crossed, pull the string tight, then a centripetal Catmull-Rom through the result. Any stretch of curve
//    that comes too close to a wall gets more of the A* path as control points until it is clear.
// 4. Time: ~4–6 s per room, eased, with an aerial establishing shot first. Look-ahead targets, smoothed.
import { levelZ, type DesignDoc, type Id, type Room, type Vec2 } from '../model';
import {
  BODY_R,
  EYE,
  add,
  dist,
  doorCapsules,
  doorsOf,
  frontDoor,
  itemPolys,
  len,
  mul,
  norm,
  outward,
  overlaps,
  segsCross,
  spawnPose,
  sub,
  v,
  wallCapsules,
  type DoorInfo,
  type LeafOverride,
  type World,
} from './space';

// ------------------------------------------------------------------ grid
export interface Grid {
  x0: number;
  y0: number;
  cell: number;
  nx: number;
  ny: number;
  /** 1 = free. */
  free: Uint8Array;
  /** Metres from each free cell to the nearest blocked one (filled in lazily by `distanceField`). */
  df?: Float32Array;
}

/** Chamfer distance (metres) from every free cell to the nearest blocked cell. */
export function distanceField(g: Grid): Float32Array {
  if (g.df) return g.df;
  const { nx, ny, cell } = g;
  const INF = 1e9;
  const d = new Float32Array(nx * ny);
  for (let k = 0; k < d.length; k++) d[k] = g.free[k] ? INF : 0;
  const a = cell;
  const b = cell * Math.SQRT2;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (!d[k]) continue;
      let m = d[k];
      if (i > 0) m = Math.min(m, d[k - 1] + a);
      if (j > 0) {
        m = Math.min(m, d[k - nx] + a);
        if (i > 0) m = Math.min(m, d[k - nx - 1] + b);
        if (i < nx - 1) m = Math.min(m, d[k - nx + 1] + b);
      }
      d[k] = m;
    }
  for (let j = ny - 1; j >= 0; j--)
    for (let i = nx - 1; i >= 0; i--) {
      const k = j * nx + i;
      if (!d[k]) continue;
      let m = d[k];
      if (i < nx - 1) m = Math.min(m, d[k + 1] + a);
      if (j < ny - 1) {
        m = Math.min(m, d[k + nx] + a);
        if (i < nx - 1) m = Math.min(m, d[k + nx + 1] + b);
        if (i > 0) m = Math.min(m, d[k + nx - 1] + b);
      }
      d[k] = m;
    }
  g.df = d;
  return d;
}

/** Extra cost of walking close to things: 0 in open floor, up to `CENTRE_K` × the step right at the clearance. */
const CENTRE_K = 2.2;
const CENTRE_D = 0.55;

export const CELL = 0.1;
const MARGIN = 3.2;

function gridFrame(doc: DesignDoc, cell = CELL) {
  const x0 = -MARGIN;
  const y0 = -MARGIN;
  const nx = Math.ceil((doc.footprint.w + 2 * MARGIN) / cell);
  const ny = Math.ceil((doc.footprint.d + 2 * MARGIN) / cell);
  return { x0, y0, cell, nx, ny };
}

export const cellCentre = (g: Pick<Grid, 'x0' | 'y0' | 'cell'>, i: number, j: number): Vec2 => v(g.x0 + (i + 0.5) * g.cell, g.y0 + (j + 0.5) * g.cell);
export const cellOf = (g: Grid, p: Vec2): [number, number] => [Math.floor((p.x - g.x0) / g.cell), Math.floor((p.y - g.y0) / g.cell)];
const inGrid = (g: Grid, i: number, j: number) => i >= 0 && j >= 0 && i < g.nx && j < g.ny;
export const isFree = (g: Grid, i: number, j: number) => inGrid(g, i, j) && g.free[j * g.nx + i] === 1;
export const freeAt = (g: Grid, p: Vec2) => {
  const [i, j] = cellOf(g, p);
  return isFree(g, i, j);
};

export function rasterise(doc: DesignDoc, world: World, clearance: number, cell = CELL): Grid {
  const f = gridFrame(doc, cell);
  const free = new Uint8Array(f.nx * f.ny);
  for (let j = 0; j < f.ny; j++)
    for (let i = 0; i < f.nx; i++) free[j * f.nx + i] = overlaps(cellCentre(f, i, j), clearance, world) ? 0 : 1;
  return { ...f, free };
}

/** Walls with every door and opening fully open (their leaves swung back, in the way like any other obstacle),
 * plus furniture. `leaves`: where the drawn leaves really are (see space.ts LeafOverride). */
export function walkWorld(doc: DesignDoc, level: number, withItems = true, leaves?: LeafOverride): World {
  return { caps: [...wallCapsules(doc, level), ...doorCapsules(doorsOf(doc, level), () => 1, leaves)], polys: withItems ? itemPolys(doc, level) : [] };
}

// ------------------------------------------------------------------ rooms
export interface RoomStop {
  room: Room;
  /** Cell indices (j * nx + i) of the room on the region grid. */
  cells: number[];
  areaM2: number;
  centroid: Vec2;
  /** Where the camera passes through the room. */
  stop: Vec2;
  /** Where the camera pans to at the stop: the room's main furniture (or its middle if it has none); the deepest
   * view when that is right at the stop. */
  look: Vec2;
}

/** Flood-fill every room of a level from its seed (doors shut). Rooms sharing one open space split it by nearest seed. */
export function roomRegions(doc: DesignDoc, level: number, walk: Grid): RoomStop[] {
  const levelDoors = doorsOf(doc, level);
  const taken: Vec2[] = [];
  const rg = rasterise(doc, { caps: wallCapsules(doc, level, { closeDoors: true }), polys: [] }, 0.02, walk.cell);
  const label = new Int32Array(rg.nx * rg.ny).fill(-1);
  const rooms = doc.rooms.filter((r) => r.level === level);
  const regionOf: number[] = [];
  const regions: number[][] = [];
  const { w, d } = doc.footprint;
  for (const room of rooms) {
    let [si, sj] = cellOf(rg, room.seed);
    if (!isFree(rg, si, sj)) {
      const near = nearestFree(rg, room.seed, 8);
      if (!near) {
        regionOf.push(-1);
        continue;
      }
      [si, sj] = near;
    }
    const existing = label[sj * rg.nx + si];
    if (existing >= 0) {
      regionOf.push(existing);
      continue;
    }
    const id = regions.length;
    const cells: number[] = [];
    const stack = [sj * rg.nx + si];
    label[stack[0]] = id;
    let leaked = false;
    while (stack.length) {
      const k = stack.pop()!;
      cells.push(k);
      const i = k % rg.nx;
      const j = (k - i) / rg.nx;
      if (i === 0 || j === 0 || i === rg.nx - 1 || j === rg.ny - 1) leaked = true;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = i + di;
        const nj = j + dj;
        if (!isFree(rg, ni, nj)) continue;
        const nk = nj * rg.nx + ni;
        if (label[nk] !== -1) continue;
        label[nk] = id;
        stack.push(nk);
      }
    }
    // A room whose walls do not close leaks to the outside: keep only the part inside the footprint.
    regions.push(
      leaked
        ? cells.filter((k) => {
            const p = cellCentre(rg, k % rg.nx, Math.floor(k / rg.nx));
            return p.x > 0 && p.y > 0 && p.x < w && p.y < d;
          })
        : cells,
    );
    regionOf.push(id);
  }
  const out: RoomStop[] = [];
  rooms.forEach((room, ri) => {
    const reg = regionOf[ri];
    if (reg < 0) return;
    const sharing = rooms.filter((_, k) => regionOf[k] === reg);
    const cells =
      sharing.length > 1
        ? regions[reg].filter((k) => {
            const p = cellCentre(rg, k % rg.nx, Math.floor(k / rg.nx));
            let best = sharing[0];
            for (const r of sharing) if (dist(p, r.seed) < dist(p, best.seed)) best = r;
            return best === room;
          })
        : regions[reg];
    if (!cells.length) return;
    let cx = 0;
    let cy = 0;
    for (const k of cells) {
      const p = cellCentre(rg, k % rg.nx, Math.floor(k / rg.nx));
      cx += p.x;
      cy += p.y;
    }
    const centroid = v(cx / cells.length, cy / cells.length);
    const at = (k: number) => cellCentre(rg, k % rg.nx, Math.floor(k / rg.nx));
    const inRoom = new Set(cells);

    // What the room is about: its furniture, weighted by footprint squared so the bed / sofa / island leads. Tall
    // storage against a wall (wardrobes, fridges, shelving) and rugs are left out; art on the wall counts.
    let fx = 0;
    let fy = 0;
    let fw = 0;
    for (const it of doc.items) {
      if (it.level !== level || /^rug|\.rug|rug\./i.test(it.type)) continue;
      if (it.size.h > 1.7 && it.elev < 0.2) continue;
      const [i, j] = cellOf(rg, it.pos);
      if (!inRoom.has(j * rg.nx + i)) continue;
      const a = Math.max(0.12, it.size.w * it.size.d);
      const wgt = a * a * (it.lift || /art/.test(it.type) ? 2 : 1);
      fx += it.pos.x * wgt;
      fy += it.pos.y * wgt;
      fw += wgt;
    }
    const focus = fw > 0 ? v(fx / fw, fy / fw) : centroid;

    // Where to stand: like a photographer, a clear spot a couple of metres back from the focus with a line of sight
    // to it, near a door of the room (a short detour), with room to turn. Falls back to the spot nearest the centre.
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const k of cells) {
      const p = at(k);
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    const diag = Math.hypot(maxX - minX, maxY - minY);
    const want = Math.max(1.8, Math.min(3.2, 0.6 * diag));
    // a room with one way in (a bedroom, a bath): stand near that door, so the visit is a short step in and out
    const roomDoors = levelDoors.filter((d) => cells.some((k) => dist(at(k), d.c) < 0.45));
    const deadEnd = roomDoors.length === 1 ? roomDoors[0] : null;
    let stop: Vec2 | null = null;
    let best = -Infinity;
    for (const k of cells) {
      if (walk.free[k] !== 1) continue;
      const p = at(k);
      const d = dist(p, focus);
      if (d < 1.0 || !clearLine(rg, p, focus)) continue;
      if (roomDoors.some((dr) => dist(p, dr.c) < 0.95)) continue; // fully inside the room, not in a doorway
      const crowd = taken.reduce((m, q) => m + Math.max(0, 1.8 - dist(p, q)), 0); // keep away from other rooms' stops
      const sc = -Math.abs(d - want) - (deadEnd ? 0.18 * dist(p, deadEnd.c) : 0) + 0.25 * Math.min(1, roomToTurn(walk, k)) - 0.8 * crowd;
      if (sc > best) {
        best = sc;
        stop = p;
      }
    }
    if (!stop) {
      let bestD = Infinity;
      for (const k of cells) {
        if (walk.free[k] !== 1) continue;
        const dd = dist(at(k), centroid);
        if (dd < bestD) {
          bestD = dd;
          stop = at(k);
        }
      }
    }
    if (!stop) return;
    taken.push(stop);
    // look at the focus; if that is right at the stop, at the deepest view instead
    let look = focus;
    if (dist(focus, stop) < 1.0) {
      let far = -1;
      for (let q = 0; q < cells.length; q += 3) {
        const p = at(cells[q]);
        const dd = dist(p, stop);
        if (dd > far && clearLine(rg, stop, p)) {
          far = dd;
          look = p;
        }
      }
    }
    out.push({ room, cells, areaM2: cells.length * rg.cell * rg.cell, centroid, stop, look });
  });
  return out;
}

/** How open the floor is round a cell (metres to the nearest blocked cell along 8 directions, capped at 1.2 m). */
function roomToTurn(g: Grid, k: number): number {
  const i = k % g.nx;
  const j = (k - i) / g.nx;
  let m = Infinity;
  for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    let n = 0;
    const step = Math.hypot(di, dj) * g.cell;
    while (n * step < 1.2 && isFree(g, i + di * (n + 1), j + dj * (n + 1))) n++;
    m = Math.min(m, n * step);
  }
  return m;
}

function nearestFree(g: Grid, p: Vec2, maxRing: number): [number, number] | null {
  const [ci, cj] = cellOf(g, p);
  for (let r = 0; r <= maxRing; r++) {
    let best: [number, number] | null = null;
    let bd = Infinity;
    for (let j = cj - r; j <= cj + r; j++)
      for (let i = ci - r; i <= ci + r; i++) {
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || !isFree(g, i, j)) continue;
        const dd = dist(cellCentre(g, i, j), p);
        if (dd < bd) {
          bd = dd;
          best = [i, j];
        }
      }
    if (best) return best;
  }
  return null;
}

// ------------------------------------------------------------------ A*
class Heap {
  private k: number[] = [];
  private f: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, pri: number) {
    const { k, f } = this;
    k.push(key);
    f.push(pri);
    let i = k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (f[p] <= f[i]) break;
      [k[p], k[i]] = [k[i], k[p]];
      [f[p], f[i]] = [f[i], f[p]];
      i = p;
    }
  }
  pop(): number {
    const { k, f } = this;
    const top = k[0];
    const lk = k.pop()!;
    const lf = f.pop()!;
    if (k.length) {
      k[0] = lk;
      f[0] = lf;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < k.length && f[l] < f[m]) m = l;
        if (r < k.length && f[r] < f[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]];
        [f[m], f[i]] = [f[i], f[m]];
        i = m;
      }
    }
    return top;
  }
}

const NB: [number, number, number][] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/** Shortest 8-connected path of free cells (no corner cutting), kept toward the middle of open floor (a cost on cells
 * near walls and furniture). Returns plan points from a to b, or null. */
export function astar(g: Grid, a: Vec2, b: Vec2): Vec2[] | null {
  const df = distanceField(g);
  const s = nearestFree(g, a, 6);
  const t = nearestFree(g, b, 6);
  if (!s || !t) return null;
  const N = g.nx * g.ny;
  const gs = new Float64Array(N).fill(Infinity);
  const from = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const sk = s[1] * g.nx + s[0];
  const tk = t[1] * g.nx + t[0];
  const h = (i: number, j: number) => {
    const dx = Math.abs(i - t[0]);
    const dy = Math.abs(j - t[1]);
    return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
  };
  const heap = new Heap();
  gs[sk] = 0;
  heap.push(sk, h(s[0], s[1]));
  while (heap.size) {
    const k = heap.pop();
    if (closed[k]) continue;
    closed[k] = 1;
    if (k === tk) break;
    const i = k % g.nx;
    const j = (k - i) / g.nx;
    for (const [di, dj, c] of NB) {
      const ni = i + di;
      const nj = j + dj;
      if (!isFree(g, ni, nj)) continue;
      if (di && dj && (!isFree(g, i + di, j) || !isFree(g, i, j + dj))) continue;
      const nk = nj * g.nx + ni;
      const near = Math.max(0, CENTRE_D - df[nk]) / CENTRE_D;
      const ng = gs[k] + c * (1 + CENTRE_K * near);
      if (ng < gs[nk]) {
        gs[nk] = ng;
        from[nk] = k;
        heap.push(nk, ng + h(ni, nj));
      }
    }
  }
  if (!closed[tk]) return null;
  const cells: number[] = [];
  for (let k = tk; k !== -1; k = from[k]) cells.push(k);
  cells.reverse();
  const pts = cells.map((k) => cellCentre(g, k % g.nx, Math.floor(k / g.nx)));
  pts[0] = freeAt(g, a) ? a : pts[0];
  pts[pts.length - 1] = freeAt(g, b) ? b : pts[pts.length - 1];
  return pts;
}

export const pathLength = (p: Vec2[]) => p.reduce((s, q, i) => (i ? s + dist(p[i - 1], q) : 0), 0);

/** Line of sight on the grid: every sample along a→b is a free cell. */
export function clearLine(g: Grid, a: Vec2, b: Vec2): boolean {
  const L = dist(a, b);
  const n = Math.max(1, Math.ceil(L / (g.cell * 0.5)));
  for (let k = 0; k <= n; k++) {
    const p = add(a, mul(sub(b, a), k / n));
    if (!freeAt(g, p)) return false;
  }
  return true;
}

/** Greedy string pulling: keep the fewest points that still see each other. Returns indices into `pts`. */
export function pullString(g: Grid, pts: Vec2[]): number[] {
  if (pts.length <= 2) return pts.map((_, i) => i);
  const keep = [0];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !clearLine(g, pts[i], pts[j])) j--;
    keep.push(j);
    i = j;
  }
  return keep;
}

// ------------------------------------------------------------------ doors on a path
export interface Crossing {
  door: DoorInfo;
  /** Index of the dense point just before the crossing. */
  at: number;
  /** +1 if the path goes along the door normal, -1 against. */
  sense: number;
}

export function doorCrossings(pts: Vec2[], doors: DoorInfo[]): Crossing[] {
  const out: Crossing[] = [];
  for (let k = 0; k < pts.length - 1; k++) {
    for (const d of doors) {
      const s0 = add(d.c, mul(d.u, -d.width / 2));
      const s1 = add(d.c, mul(d.u, d.width / 2));
      if (segsCross(pts[k], pts[k + 1], s0, s1)) {
        const step = sub(pts[k + 1], pts[k]);
        out.push({ door: d, at: k, sense: step.x * d.n.x + step.y * d.n.y >= 0 ? 1 : -1 });
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ Catmull-Rom (centripetal)
function crPoint(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const a = 0.5;
  const tj = (ti: number, pi: Vec2, pj: Vec2) => ti + Math.max(1e-4, Math.pow(dist(pi, pj), a));
  const t0 = 0;
  const t1 = tj(t0, p0, p1);
  const t2 = tj(t1, p1, p2);
  const t3 = tj(t2, p2, p3);
  const tt = t1 + (t2 - t1) * t;
  const A1 = add(mul(p0, (t1 - tt) / (t1 - t0)), mul(p1, (tt - t0) / (t1 - t0)));
  const A2 = add(mul(p1, (t2 - tt) / (t2 - t1)), mul(p2, (tt - t1) / (t2 - t1)));
  const A3 = add(mul(p2, (t3 - tt) / (t3 - t2)), mul(p3, (tt - t2) / (t3 - t2)));
  const B1 = add(mul(A1, (t2 - tt) / (t2 - t0)), mul(A2, (tt - t0) / (t2 - t0)));
  const B2 = add(mul(A2, (t3 - tt) / (t3 - t1)), mul(A3, (tt - t1) / (t3 - t1)));
  return add(mul(B1, (t2 - tt) / (t2 - t1)), mul(B2, (tt - t1) / (t2 - t1)));
}

/** Dense samples of a centripetal Catmull-Rom through `ctrl` (passes through every point). `segOf[k]` = control span. */
export function catmullRom(ctrl: Vec2[], perMetre = 20): { pts: Vec2[]; span: number[] } {
  if (ctrl.length < 2) return { pts: [...ctrl], span: ctrl.map(() => 0) };
  const ext = [sub(mul(ctrl[0], 2), ctrl[1]), ...ctrl, sub(mul(ctrl[ctrl.length - 1], 2), ctrl[ctrl.length - 2])];
  const pts: Vec2[] = [];
  const span: number[] = [];
  for (let k = 0; k < ctrl.length - 1; k++) {
    const [p0, p1, p2, p3] = [ext[k], ext[k + 1], ext[k + 2], ext[k + 3]];
    const n = Math.max(4, Math.ceil(dist(p1, p2) * perMetre));
    for (let s = 0; s < n; s++) {
      pts.push(dist(p1, p2) < 1e-6 ? p1 : crPoint(p0, p1, p2, p3, s / n));
      span.push(k);
    }
  }
  pts.push(ctrl[ctrl.length - 1]);
  span.push(ctrl.length - 2);
  return { pts, span };
}

// ------------------------------------------------------------------ the route (plan only)
export interface Route {
  /** Dense smooth path, plan space. */
  pts: Vec2[];
  /** Cumulative arc length at each point. */
  s: number[];
  /** Arc length where each stop is reached (index aligned with `stops`). */
  stopS: number[];
  stops: { id: Id; name: string; pos: Vec2; kind: 'outside' | 'entry' | 'room'; look?: Vec2 }[];
  /** Doors the route passes through. */
  doors: Id[];
  /** The curve's control points (debug/plan overlay). */
  ctrl: Vec2[];
}

export interface RouteOpts {
  level?: number;
  /** Clearance kept from walls/furniture when routing, metres. */
  clearance?: number;
  /** Minimum allowed clearance of the smoothed curve from walls, metres. */
  minClear?: number;
  /** Fully-open leaf positions as the 3D scene draws them (falls back to the doc's hinge/swing). */
  leaves?: LeafOverride;
}

/** Plan-space route: outside the front door → inside → each room. */
export function planRoute(doc: DesignDoc, opts: RouteOpts = {}): Route | null {
  const level = opts.level ?? 0;
  const clearance = opts.clearance ?? 0.3;
  const minClear = opts.minClear ?? 0.12;
  const walkG = rasterise(doc, walkWorld(doc, level, true, opts.leaves), clearance);
  // straight runs are pulled tight against a wider berth where there is room (the camera keeps off walls)
  const roomyG = rasterise(doc, walkWorld(doc, level, true, opts.leaves), clearance + 0.2);
  const looseG = rasterise(doc, walkWorld(doc, level, true, opts.leaves), Math.min(clearance, BODY_R)); // fallback grid, tighter
  // last resort: a room shut off only by a swung-open leaf (a door hinged into a tight corner) is still visited,
  // passing where the leaf would be
  const noLeafG = rasterise(doc, { caps: wallCapsules(doc, level), polys: itemPolys(doc, level) }, Math.min(clearance, BODY_R));
  const checkWorld = walkWorld(doc, level, false, opts.leaves);
  const doors = doorsOf(doc, level);
  const centre = v(doc.footprint.w / 2, doc.footprint.d / 2);
  const regions = roomRegions(doc, level, walkG);

  const stops: Route['stops'] = [];
  const fd = level === 0 ? frontDoor(doc, level) : null;
  const spawn = spawnPose(doc, level);
  if (fd) {
    const out = outward(fd, centre);
    stops.push({ id: `${fd.id}:out`, name: 'Front door', pos: add(fd.c, mul(out, 2.2)), kind: 'outside' });
  }
  stops.push({ id: `${fd?.id ?? 'start'}:in`, name: fd ? 'Entry' : 'Start', pos: spawn.pos, kind: 'entry' });

  // rooms worth stopping in (not closets, not tiny), ordered nearest-next by walking distance
  let todo = regions.filter((r) => r.room.kind !== 'closet' && r.areaM2 >= 2.5);
  let here = spawn.pos;
  const startRoom = todo.find((r) => r.cells.some((k) => dist(cellCentre(walkG, k % walkG.nx, Math.floor(k / walkG.nx)), here) < 0.15));
  if (startRoom) {
    // a start that is already standing at the room's stop (no front door) becomes that room's stop
    if (dist(startRoom.stop, here) < 0.6) stops.pop();
    stops.push({ id: startRoom.room.id, name: startRoom.room.name, pos: startRoom.stop, kind: 'room', look: startRoom.look });
    here = startRoom.stop;
    todo = todo.filter((r) => r !== startRoom);
  }
  while (todo.length) {
    let best: { r: RoomStop; L: number } | null = null;
    for (const r of todo) {
      const p = astar(walkG, here, r.stop) ?? astar(looseG, here, r.stop) ?? astar(noLeafG, here, r.stop);
      if (!p) continue;
      const L = pathLength(p);
      if (!best || L < best.L) best = { r, L };
    }
    if (!best) break; // the rest cannot be reached
    stops.push({ id: best.r.room.id, name: best.r.room.name, pos: best.r.stop, kind: 'room', look: best.r.look });
    here = best.r.stop;
    todo = todo.filter((r) => r !== best!.r);
  }
  if (!stops.length) return null;

  // dense A* path with door pins, and the control points pulled from it
  const dense: Vec2[] = [];
  const ctrlIdx: number[] = []; // indices into dense
  const stopDense: number[] = [];
  const crossed: Id[] = [];
  const pushPts = (pts: Vec2[], keep: number[]) => {
    const base = dense.length ? dense.length - 1 : 0;
    if (dense.length) dense.pop();
    dense.push(...pts);
    for (const k of keep) if (!ctrlIdx.length || ctrlIdx[ctrlIdx.length - 1] !== base + k) ctrlIdx.push(base + k);
  };
  const route = (a: Vec2, b: Vec2): Vec2[] | null => astar(walkG, a, b) ?? astar(looseG, a, b) ?? astar(noLeafG, a, b);
  const reached: Route['stops'] = [stops[0]];
  dense.push(stops[0].pos);
  ctrlIdx.push(0);
  stopDense.push(0);
  for (let k = 1; k < stops.length; k++) {
    const a = dense[dense.length - 1];
    const b = stops[k].pos;
    const raw = route(a, b);
    if (!raw) continue; // unreachable stop: leave it out
    // pins straight through each door crossed
    const pins: Vec2[] = [];
    for (const c of doorCrossings(raw, doors)) {
      const dn = mul(c.door.n, c.sense);
      const depth = c.door.thick / 2 + 0.5;
      const before = add(c.door.c, mul(dn, -depth));
      const after = add(c.door.c, mul(dn, depth));
      if (!crossed.includes(c.door.id)) crossed.push(c.door.id);
      const prev = pins[pins.length - 1] ?? a;
      if (dist(prev, before) > 0.25 && freeAt(looseG, before)) pins.push(before);
      pins.push(c.door.c);
      // straight on through, unless the stop is right inside: then it is the next point (no overshoot and back)
      if (freeAt(looseG, after) && dist(b, c.door.c) > depth + 0.35) pins.push(after);
    }
    pins.push(b);
    let ok = false;
    for (let q = 0; q < pins.length; q++) {
      const from = dense[dense.length - 1];
      const seg = route(from, pins[q]);
      if (!seg) continue; // skip a pin that cannot be reached; route from here to the next one
      seg[0] = from;
      seg[seg.length - 1] = pins[q];
      pushPts(seg, pullString(q === 0 || q === pins.length - 1 ? roomyG : looseG, seg));
      if (q === pins.length - 1) ok = true;
    }
    if (!ok) continue;
    stopDense.push(dense.length - 1);
    reached.push(stops[k]);
  }
  stops.length = 0;
  stops.push(...reached);
  if (dense.length < 2) return { pts: [dense[0]], s: [0], stopS: [0], stops: stops.slice(0, 1), doors: [], ctrl: [dense[0]] };
  if (ctrlIdx[0] !== 0) ctrlIdx.unshift(0);
  for (const sd of stopDense) if (!ctrlIdx.includes(sd)) ctrlIdx.push(sd);
  ctrlIdx.sort((p, q) => p - q);

  // smooth; refine where the curve comes too close to a wall
  let idx = [...new Set(ctrlIdx)];
  let curve = catmullRom(idx.map((i) => dense[i]));
  for (let iter = 0; iter < 12; iter++) {
    const bad = new Set<number>();
    for (let k = 0; k < curve.pts.length; k++) {
      if (overlaps(curve.pts[k], minClear, checkWorld) || (k > 0 && crossesWall(curve.pts[k - 1], curve.pts[k], checkWorld))) bad.add(curve.span[k]);
    }
    if (!bad.size) break;
    const add2: number[] = [];
    for (const sp of bad) {
      const i0 = idx[sp];
      const i1 = idx[sp + 1];
      if (i1 - i0 >= 2) add2.push(Math.round((i0 + i1) / 2));
    }
    if (!add2.length) break;
    idx = [...new Set([...idx, ...add2])].sort((p, q) => p - q);
    curve = catmullRom(idx.map((i) => dense[i]));
  }
  // still not clear: fall back to the dense path itself (every 3rd cell), which is clear by construction
  const stillBad = curve.pts.some((p, k) => overlaps(p, minClear * 0.5, checkWorld) || (k > 0 && crossesWall(curve.pts[k - 1], p, checkWorld)));
  if (stillBad) {
    const fine = dense.map((_, i) => i).filter((i) => i % 3 === 0 || stopDense.includes(i) || i === dense.length - 1);
    idx = [...new Set(fine)];
    curve = catmullRom(idx.map((i) => dense[i]));
  }

  // arc length + where each stop lands on the curve
  const s: number[] = [0];
  for (let k = 1; k < curve.pts.length; k++) s.push(s[k - 1] + dist(curve.pts[k - 1], curve.pts[k]));
  const stopS = stopDense.map((di) => {
    const ci = idx.indexOf(di);
    const k = ci <= 0 ? 0 : curve.span.indexOf(ci);
    return k < 0 ? s[s.length - 1] : s[k];
  });
  return { pts: curve.pts, s, stopS, stops: stops.slice(0, stopS.length), doors: crossed, ctrl: idx.map((i) => dense[i]) };
}

function crossesWall(a: Vec2, b: Vec2, world: World): boolean {
  for (const c of world.caps) if (segsCross(a, b, c.a, c.b)) return true;
  return false;
}

/** Point at arc length `x` along a route (clamped). */
export function routeAt(r: Pick<Route, 'pts' | 's'>, x: number): Vec2 {
  const { pts, s } = r;
  if (x <= 0) return pts[0];
  const L = s[s.length - 1];
  if (x >= L) return pts[pts.length - 1];
  let lo = 0;
  let hi = s.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (s[m] <= x) lo = m;
    else hi = m;
  }
  const t = (x - s[lo]) / Math.max(1e-9, s[hi] - s[lo]);
  return add(pts[lo], mul(sub(pts[hi], pts[lo]), t));
}

// ------------------------------------------------------------------ timeline (3D camera, three.js axes)
export type V3 = [number, number, number];
export interface TourFrame {
  t: number;
  pos: V3;
  target: V3;
}
export interface Tour {
  fps: number;
  duration: number;
  frames: TourFrame[];
  /** When each stop is reached (seconds) — chapter marks for the scrubber. */
  marks: { t: number; name: string; id: Id }[];
  route: Route;
  level: number;
  /** Times the camera backs out of a dead-end room still facing into it, and then turns (seconds, [from, to]). */
  pulls: [number, number][];
  /** Times the camera, coming up to a room's stop, turns from the way ahead to what the room is about. */
  arrivals: [number, number][];
}

export interface TourOpts extends RouteOpts {
  fps?: number;
  /** Aerial establishing shot before walking in (needs a front door). Default true. */
  intro?: boolean;
  /** Cruise speed between rooms, m/s (long legs go a little faster so no leg takes much over 5 s). */
  speed?: number;
  /** Seconds standing in each room while the camera pans. */
  dwell?: number;
}

const smooth = (u: number) => u * u * (3 - 2 * u);
const smoother = (u: number) => u * u * u * (u * (u * 6 - 15) + 10);
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const p3 = (p: Vec2, y: number): V3 => [p.x, y, p.y];
const wrapPi = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** A smooth trapezoid: ease up to `vmax` over `ta` seconds, cruise, ease down to rest. Distance covered by time τ. */
export interface Travel {
  L: number;
  vmax: number;
  ta: number;
  T: number;
}
export function travelFor(L: number, speed: number, ta = 1.0, maxT = 5.2): Travel {
  if (L <= 1e-6) return { L: 0, vmax: 0, ta, T: 0.6 };
  let vmax = Math.max(speed, L / Math.max(0.5, maxT - ta));
  vmax = Math.min(vmax, 1.45);
  if (L < vmax * ta) return { L, vmax: L / ta, ta, T: 2 * ta };
  return { L, vmax, ta, T: L / vmax + ta };
}
/** ∫ smoothstep from 0 to u. */
const S = (u: number) => u * u * u - (u * u * u * u) / 2;
export function travelAt(tr: Travel, tau: number): number {
  const { L, vmax, ta, T } = tr;
  if (L === 0) return 0;
  const t = clamp(tau, 0, T);
  if (t < ta) return vmax * ta * S(t / ta);
  if (t > T - ta) return L - vmax * ta * S((T - t) / ta);
  return vmax * ta * 0.5 + vmax * (t - ta);
}

type Seg =
  | { kind: 'travel'; t0: number; t1: number; s0: number; s1: number; tr: Travel; pull?: number; look?: Vec2 }
  | { kind: 'dwell'; t0: number; t1: number; s: number; look: Vec2 | null; last: boolean; stop: number; pull: boolean };

const PULL_TURN = 1.4; // seconds to turn round after backing out of a room
const ARRIVE = 1.8; // metres before a room's stop where the camera starts turning to the room's focus

/** Arc lengths where the route passes through a door opening. */
function doorCrossS(route: Route, doors: DoorInfo[]): number[] {
  const out: number[] = [];
  for (let k = 1; k < route.pts.length; k++)
    for (const d of doors) {
      const s0 = add(d.c, mul(d.u, -d.width / 2));
      const s1 = add(d.c, mul(d.u, d.width / 2));
      if (segsCross(route.pts[k - 1], route.pts[k], s0, s1)) out.push(route.s[k]);
    }
  return out.sort((a, b) => a - b);
}

/** The whole tour: sampled camera positions + look targets at `fps`. */
export function buildTour(doc: DesignDoc, opts: TourOpts = {}): Tour | null {
  const level = opts.level ?? 0;
  const route = planRoute(doc, opts);
  if (!route) return null;
  const fps = opts.fps ?? 30;
  const speed = opts.speed ?? 1.0;
  const dwell = opts.dwell ?? 1.7;
  const floorY = levelZ(doc, level);
  const eye = floorY + EYE;
  const L = route.s[route.s.length - 1];

  // Dead-end rooms (the way out is back the way in): instead of spinning round against the walls, the camera backs
  // out through the door still facing the room, and turns once it is through.
  const crossS = doorCrossS(route, doorsOf(doc, level));
  const pullAt = new Map<number, number>();
  route.stops.forEach((st, k) => {
    if (st.kind !== 'room' || k === route.stops.length - 1) return;
    const s0 = route.stopS[k];
    const p = routeAt(route, s0);
    const inDir = norm(sub(p, routeAt(route, Math.max(0, s0 - 0.7))));
    const outDir = norm(sub(routeAt(route, Math.min(L, s0 + 0.7)), p));
    if (len(inDir) < 0.5 || len(outDir) < 0.5 || inDir.x * outDir.x + inDir.y * outDir.y > -0.34) return;
    const next = route.stopS[k + 1];
    const sx = crossS.find((x) => x > s0 + 0.05 && x < Math.min(s0 + 5, next ?? 0));
    if (sx !== undefined && next !== undefined) pullAt.set(k, Math.min(sx + 1.1, Math.max(s0, next - 0.5)));
  });

  // Segments: travel between resting stops (outside, rooms), a dwell + pan at each room. The entry is passed through.
  const segs: Seg[] = [];
  const marks: Tour['marks'] = [];
  let t = 0;
  let restS = route.stopS[0];
  const stopTime: number[] = route.stops.map(() => 0);
  const rest = route.stops.map((st, k) => st.kind !== 'entry' || k === 0);
  for (let k = 1; k < route.stops.length; k++) {
    if (!rest[k]) continue;
    const s1 = route.stopS[k];
    const tr = travelFor(s1 - restS, speed);
    const from = route.stopS.indexOf(restS);
    const look = route.stops[k].kind === 'room' ? route.stops[k].look : undefined;
    segs.push({ kind: 'travel', t0: t, t1: t + tr.T, s0: restS, s1, tr, pull: pullAt.get(from), look });
    // the entry's time is where the travel passes it
    for (let q = k - 1; q > 0 && !rest[q]; q--) {
      const sq = route.stopS[q];
      let lo = t;
      let hi = t + tr.T;
      for (let it = 0; it < 30; it++) {
        const m = (lo + hi) / 2;
        if (restS + travelAt(tr, m - t) < sq) lo = m;
        else hi = m;
      }
      stopTime[q] = lo;
    }
    t += tr.T;
    stopTime[k] = t;
    const last = k === route.stops.length - 1;
    if (route.stops[k].kind === 'room') {
      const d = last ? dwell + 1.4 : dwell;
      segs.push({ kind: 'dwell', t0: t, t1: t + d, s: s1, look: route.stops[k].look ?? null, last, stop: k, pull: pullAt.has(k) });
      t += d;
    }
    restS = s1;
  }
  if (!segs.length) {
    // nowhere to walk to: stand at the start and look all the way round the room
    const st = route.stops[0];
    segs.push({ kind: 'dwell', t0: 0, t1: 9, s: 0, look: st.look ?? null, last: true, stop: 0, pull: false });
    t = 9;
  }
  const walkDur = t;

  // walking samples: position and yaw
  const n = Math.max(2, Math.ceil(walkDur * fps) + 1);
  const pos: Vec2[] = [];
  const yaw: number[] = [];
  const AHEAD = 1.5;
  let lastDir = norm(route.pts.length > 1 ? sub(routeAt(route, Math.min(L, 1)), route.pts[0]) : v(0, -1));
  if (len(lastDir) < 0.5) lastDir = v(0, -1);
  let si = 0;
  let dw: { y0: number; yl: number; y1: number } | null = null;
  let pull: { held: number; out: number | null } | null = null;
  const pulls: [number, number][] = [];
  const arrivals: [number, number][] = [];
  let arriving = false;
  for (let i = 0; i < n; i++) {
    const tt = Math.min(i / fps, walkDur);
    while (si < segs.length - 1 && tt > segs[si].t1) {
      si++;
      dw = null;
      pull = null;
    }
    const sg = segs[si];
    const prevYaw = yaw.length ? yaw[yaw.length - 1] : Math.atan2(lastDir.y, lastDir.x);
    if (sg.kind === 'travel') {
      const sNow = sg.s0 + travelAt(sg.tr, tt - sg.t0);
      const p = routeAt(route, sNow);
      // look ahead, but never past the stop this leg ends at (no turning round before arriving)
      const ahead = routeAt(route, Math.min(sNow + AHEAD, sg.s1));
      if (dist(ahead, p) > 0.35) lastDir = norm(sub(ahead, p));
      pos.push(p);
      let aheadA = Math.atan2(lastDir.y, lastDir.x);
      // coming up to a room's stop: turn toward what the room is about, so the camera arrives already looking at it
      const left = sg.s1 - sNow;
      if (sg.look && left < ARRIVE && dist(sg.look, p) > 0.6 && (sg.pull === undefined || (pull && pull.out !== null && tt - pull.out > PULL_TURN))) {
        const w = smooth(Math.min(1, (ARRIVE - left) / ARRIVE));
        const toLook = Math.atan2(sg.look.y - p.y, sg.look.x - p.x);
        aheadA = aheadA + wrapPi(toLook - aheadA) * w;
        if (!arriving) arrivals.push([tt, tt]);
        arriving = true;
        arrivals[arrivals.length - 1][1] = tt;
      } else arriving = false;
      const fwd = prevYaw + wrapPi(aheadA - prevYaw);
      if (sg.pull !== undefined) {
        if (!pull) {
          pull = { held: prevYaw, out: null };
          pulls.push([tt, tt]);
        }
        if (sNow < sg.pull && pull.out === null) {
          yaw.push(pull.held); // backing out, still facing the room
        } else {
          if (pull.out === null) pull.out = tt;
          const u = Math.min(1, (tt - pull.out) / PULL_TURN);
          const target = pull.held + wrapPi(aheadA - pull.held);
          yaw.push(pull.held + (target - pull.held) * smoother(u));
        }
        pulls[pulls.length - 1][1] = pull.out === null ? tt : Math.min(tt, pull.out + PULL_TURN);
      } else yaw.push(fwd);
    } else {
      arriving = false;
      const p = routeAt(route, sg.s);
      if (!dw) {
        // pan: from the way we came in, to the deepest view of the room, to the way out
        const y0 = prevYaw;
        let yl = sg.look && dist(sg.look, p) > 0.8 ? y0 + wrapPi(Math.atan2(sg.look.y - p.y, sg.look.x - p.x) - y0) : y0 + (sg.last ? 2 * Math.PI : 0.6);
        let y1 = yl;
        if (sg.pull) {
          y1 = yl; // backs out next: no turning to the way out
        } else if (!sg.last) {
          const out = routeAt(route, Math.min(L, sg.s + 1.2));
          const od = dist(out, p) > 0.3 ? sub(out, p) : v(Math.cos(y0), Math.sin(y0));
          y1 = yl + wrapPi(Math.atan2(od.y, od.x) - yl);
          // a look that sends the camera the long way round is not worth it: go straight to the way out
          if (Math.abs(yl - y0) + Math.abs(y1 - yl) > 1.6 * Math.PI) {
            yl = (y0 + (y0 + wrapPi(Math.atan2(od.y, od.x) - y0))) / 2;
            y1 = y0 + wrapPi(Math.atan2(od.y, od.x) - y0);
          }
        } else if (sg.look) {
          // last room: turn to just short of the view, then a slow pan that settles on it
          const side = Math.sign(yl - y0) || 1;
          y1 = yl;
          yl = yl - side * 0.22;
        }
        dw = { y0, yl, y1 };
      }
      const u = clamp((tt - sg.t0) / Math.max(1e-6, sg.t1 - sg.t0), 0, 1);
      const a = 0.55;
      const y = u < a ? dw.y0 + (dw.yl - dw.y0) * smoother(u / a) : dw.yl + (dw.y1 - dw.yl) * smoother((u - a) / (1 - a));
      pos.push(p);
      yaw.push(y);
      lastDir = v(Math.cos(y), Math.sin(y));
    }
  }
  const sm = gaussian(yaw, fps * 0.22);

  const frames: TourFrame[] = [];

  // aerial intro: from high in front of the cottage down to the outside-door stop, looking at the house then the door
  let t0 = 0;
  const introOn = (opts.intro ?? true) && route.stops[0].kind === 'outside';
  if (introOn) {
    const D = Math.max(doc.footprint.w, doc.footprint.d);
    const centre = v(doc.footprint.w / 2, doc.footprint.d / 2);
    const startP = pos[0];
    const out = norm(sub(startP, centre));
    const side = v(-out.y, out.x);
    const air: V3 = p3(add(add(centre, mul(out, D * 1.35)), mul(side, D * 0.55)), floorY + D * 0.95 + 2.5);
    const mid: V3 = p3(add(add(centre, mul(out, D * 0.95)), mul(side, D * 0.2)), floorY + D * 0.45 + 1.8);
    const end: V3 = p3(startP, eye);
    const near: V3 = p3(add(startP, mul(out, 1.2)), eye + 0.5);
    const lookHouse: V3 = [centre.x, floorY + 1.0, centre.y];
    const firstDir = v(Math.cos(sm[0]), Math.sin(sm[0]));
    const lookDoor: V3 = p3(add(startP, mul(firstDir, 3)), eye - 0.18);
    const T = 4.6;
    const m = Math.ceil(T * fps);
    for (let i = 0; i < m; i++) {
      const u = smoother(i / m);
      frames.push({ t: i / fps, pos: bezier3(air, mid, near, end, u), target: lerp3(lookHouse, lookDoor, smooth(clamp((u - 0.25) / 0.75, 0, 1))) });
    }
    t0 = m / fps;
    marks.push({ t: 0, name: 'Arrive', id: 'intro' });
  }
  for (let i = 0; i < n; i++) {
    const d = v(Math.cos(sm[i]), Math.sin(sm[i]));
    frames.push({ t: t0 + i / fps, pos: p3(pos[i], eye), target: p3(add(pos[i], mul(d, 3)), eye - 0.18) });
  }
  route.stops.forEach((st, k) => {
    if (st.kind === 'outside' && introOn) return;
    marks.push({ t: t0 + stopTime[k], name: st.name, id: st.id });
  });
  marks.sort((a, b) => a.t - b.t);
  const shift = (w: [number, number][]) => w.map(([a, b]) => [a + t0, b + t0] as [number, number]);
  return { fps, duration: frames[frames.length - 1].t, frames, marks, route, level, pulls: shift(pulls), arrivals: shift(arrivals) };
}

/** Camera pose at time `t` (seconds), linear between samples. */
export function tourAt(tour: Tour, t: number): { pos: V3; target: V3 } {
  const f = tour.frames;
  const x = clamp(t, 0, tour.duration) * tour.fps;
  const i = Math.min(f.length - 2, Math.floor(x));
  const u = clamp(x - i, 0, 1);
  return { pos: lerp3(f[i].pos, f[i + 1].pos, u), target: lerp3(f[i].target, f[i + 1].target, u) };
}

function gaussian(xs: number[], sigma: number): number[] {
  const r = Math.max(1, Math.ceil(sigma * 2.5));
  const w: number[] = [];
  for (let k = -r; k <= r; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  return xs.map((_, i) => {
    let s = 0;
    let ws = 0;
    for (let k = -r; k <= r; k++) {
      const j = clamp(i + k, 0, xs.length - 1);
      s += xs[j] * w[k + r];
      ws += w[k + r];
    }
    return s / ws;
  });
}

const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
function bezier3(a: V3, b: V3, c: V3, d: V3, t: number): V3 {
  const u = 1 - t;
  const k0 = u * u * u;
  const k1 = 3 * u * u * t;
  const k2 = 3 * u * t * t;
  const k3 = t * t * t;
  return [0, 1, 2].map((i) => a[i] * k0 + b[i] * k1 + c[i] * k2 + d[i] * k3) as V3;
}
