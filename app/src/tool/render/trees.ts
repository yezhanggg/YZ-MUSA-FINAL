// The trees of the full-screen 3D view: the same leaf-off trees as the Blender stills. Two sources:
//   - the place's tree tiles (<lot data>/<place>/trees/index.json and trees/{z}/{x}/{y}.bin, tools/blender/lot_trees.py
//     --place): every tree of the place from the land cover model, already off buildings and streets; read for the
//     tiles under the scene's ground, out to its far edge;
//   - a lot's own list beside its still (<lot data>/<place>/renders/<lot>.trees.json, listed in the place's
//     renders/index.json under "trees"); where it exists it replaces the tiles inside its square.
// The browser then applies the open lot's own rules (lotRules: off the tested cottage and a band round it, off the
// buildable area) and the camera rule of the stills: a tree whose crown stands in the line of sight from the default
// camera to the cottage or the main house is dropped. No index and no list: no trees, and no failed requests.
// The tiles only keep trunks 3 m off a street's centreline, which leaves some on the far half of the roadway and on
// the sidewalk: loadTrees also drops a trunk that stands outside every loaded parcel on the street side of a front lot
// line, within STREET_BAND of it (offStreet).
// Free of three.js (the geometry is in treeMesh.ts).
import { findTreeList } from './still';
import { loadedLots, placeDataUrl } from '../../lib/lot/load';
import type { AreaGeom, LotRecord } from '../../lib/lot/types';
import type { Frame, P2 } from './ground';

export interface TreeRec {
  lon: number;
  lat: number;
  /** Metres, trunk base to the top. */
  height: number;
  /** Metres. */
  crownR: number;
  /** Which of the leaf-off variants (treeMesh.ts), any integer. */
  variant: number;
  /** Turn about the trunk, radians. */
  rot: number;
}

/** A tree in plan metres, its trunk base on the ground (z). */
export interface PlacedTree extends Omit<TreeRec, 'lon' | 'lat'> {
  x: number;
  y: number;
  z: number;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Trees from a parsed <lot>.trees.json. Bad rows are left out; bad input gives none. Sizes are clamped to sane. */
export function readTreeList(raw: unknown): TreeRec[] {
  const rows = (raw as { trees?: unknown } | null)?.trees;
  if (!Array.isArray(rows)) return [];
  const out: TreeRec[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    if (!r || !num(r.lon) || !num(r.lat) || !num(r.height) || !num(r.crown_r)) continue;
    if (Math.abs(r.lat) > 90 || Math.abs(r.lon) > 180) continue;
    out.push({
      lon: r.lon,
      lat: r.lat,
      height: Math.min(30, Math.max(2, r.height)),
      crownR: Math.min(12, Math.max(1, r.crown_r)),
      variant: num(r.variant) ? Math.abs(Math.round(r.variant)) : out.length,
      rot: num(r.rot) ? r.rot : 0,
    });
  }
  return out;
}

// ------------------------------------------------------------------ the place's tiles

/** The tiles' index (trees/index.json): their zoom and the tiles that exist (empty tiles are not written). */
export interface TreeTileIndex {
  z: number;
  tiles: Set<string>;
}

/** The tile index from a parsed trees/index.json; null for anything else. */
export function readTreeTileIndex(raw: unknown): TreeTileIndex | null {
  const r = raw as { version?: unknown; format?: unknown; z?: unknown; tiles?: unknown } | null;
  if (!r || r.format !== 'BHT1' || !num(r.z) || r.z < 0 || r.z > 22 || !r.tiles || typeof r.tiles !== 'object') return null;
  const tiles = new Set(Object.keys(r.tiles as object).filter((k) => /^\d+\/\d+$/.test(k)));
  return { z: r.z, tiles };
}

/** Fractional web-mercator tile coordinates of a lon/lat at zoom z (x east, y south). */
export function tileXY(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const la = (lat * Math.PI) / 180;
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2) * n];
}

/** The tiles ("x/y") at zoom z that a lon/lat box [west, south, east, north] touches. */
export function tilesInBox(box: readonly number[], z: number): string[] {
  const [x0, y0] = tileXY(box[0], box[3], z);
  const [x1, y1] = tileXY(box[2], box[1], z);
  const out: string[] = [];
  for (let x = Math.floor(x0); x <= Math.floor(x1); x++) for (let y = Math.floor(y0); y <= Math.floor(y1); y++) out.push(`${x}/${y}`);
  return out;
}

const REC = 8;
const MAGIC = [0x42, 0x48, 0x54, 0x31]; // "BHT1"

/**
 * The trees of one tile: an 8-byte header ("BHT1", uint32 count) then 8 bytes a tree, little-endian: uint16 x and y in
 * the tile (1/65536 of its width, from the west and the north edge), uint8 height (0.1 m), crown radius (0.05 m),
 * variant and turn (1/256 of a full turn). A wrong header or a short file gives none.
 */
export function decodeTreeTile(buf: ArrayBuffer, z: number, x: number, y: number): TreeRec[] {
  if (buf.byteLength < 8) return [];
  const v = new DataView(buf);
  if (MAGIC.some((m, i) => v.getUint8(i) !== m)) return [];
  const n = v.getUint32(4, true);
  if (buf.byteLength < 8 + n * REC) return [];
  const size = 2 ** z;
  const out: TreeRec[] = [];
  for (let i = 0, o = 8; i < n; i++, o += REC) {
    const fx = (x + (v.getUint16(o, true) + 0.5) / 65536) / size;
    const fy = (y + (v.getUint16(o + 2, true) + 0.5) / 65536) / size;
    const h = v.getUint8(o + 4) / 10, r = v.getUint8(o + 5) / 20;
    out.push({
      lon: fx * 360 - 180,
      lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * fy))) * 180) / Math.PI,
      height: Math.min(30, Math.max(2, h)),
      crownR: Math.min(12, Math.max(1, r)),
      variant: v.getUint8(o + 6),
      rot: (v.getUint8(o + 7) / 256) * Math.PI * 2,
    });
  }
  return out;
}

const treesUrl = (place: string) => `${placeDataUrl(place)}trees/`;
const tileIndexes = new Map<string, Promise<TreeTileIndex | null>>();
const tileCache = new Map<string, Promise<TreeRec[]>>();

/** The place's tile index, once per place; null when there is none (quietly). */
export function placeTreeIndex(place: string): Promise<TreeTileIndex | null> {
  let p = tileIndexes.get(place);
  if (!p) {
    p = fetch(`${treesUrl(place)}index.json`)
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null))
      .then(readTreeTileIndex)
      .catch(() => null);
    tileIndexes.set(place, p);
  }
  return p;
}

/** The place's trees inside a lon/lat box [west, south, east, north]: only the tiles the index lists are asked for. */
export async function loadPlaceTrees(place: string, box: readonly number[]): Promise<TreeRec[]> {
  const ix = await placeTreeIndex(place);
  if (!ix) return [];
  const keys = tilesInBox(box, ix.z).filter((k) => ix.tiles.has(k));
  const parts = await Promise.all(
    keys.map((k) => {
      const url = `${treesUrl(place)}${ix.z}/${k}.bin`;
      let p = tileCache.get(url);
      if (!p) {
        const [x, y] = k.split('/').map(Number);
        p = fetch(url)
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .then((b) => (b ? decodeTreeTile(b, ix.z, x, y) : []))
          .catch(() => []);
        tileCache.set(url, p);
      }
      return p;
    }),
  );
  return parts.flat().filter((t) => t.lon >= box[0] && t.lon <= box[2] && t.lat >= box[1] && t.lat <= box[3]);
}

const lists = new Map<string, Promise<TreeRec[]>>();

/** The lot's tree list, quietly: [] when the index does not list one or anything fails. Cached per lot. */
export function loadTreeList(lotId: string, place?: string | null): Promise<TreeRec[]> {
  let p = lists.get(lotId);
  if (!p) {
    p = findTreeList(lotId, place)
      .then((url) => (url ? fetch(url) : null))
      .then((r) => (r && r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null))
      .then(readTreeList)
      .catch(() => []);
    lists.set(lotId, p);
  }
  return p;
}

/**
 * The scene's trees: the place's tiles over the box, with the lot's own list (when there is one) in place of the
 * tiles inside the list's square (`half` metres either side of the frame's origin; a tile tree that would crowd a
 * list tree is left out too). Quiet: [] when neither exists.
 */
export async function loadTrees(lotId: string, place: string | null | undefined, frame: Frame, box: readonly number[], half: number): Promise<TreeRec[]> {
  const [own, all] = await Promise.all([loadTreeList(lotId, place), place ? loadPlaceTrees(place, box) : Promise.resolve([])]);
  const [x0, y0] = frame.toLocal([box[0], box[1]]), [x1, y1] = frame.toLocal([box[2], box[3]]);
  const street = streetSideOf(loadedLots(), frame.toLocal, [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]);
  const off = (list: TreeRec[]) => offStreet(list, street, (t) => frame.toLocal([t.lon, t.lat]));
  return mergeOwn(off(own), off(all), frame, half);
}

function mergeOwn(own: TreeRec[], all: TreeRec[], frame: Frame, half: number): TreeRec[] {
  if (!own.length) return all;
  const mine = own.map((t) => ({ t, p: frame.toLocal([t.lon, t.lat]) }));
  const rest = all.filter((t) => {
    const [x, y] = frame.toLocal([t.lon, t.lat]);
    if (Math.abs(x) <= half && Math.abs(y) <= half) return false;
    return mine.every(({ t: o, p }) => Math.hypot(p[0] - x, p[1] - y) >= 0.75 * (o.crownR + t.crownR));
  });
  return [...own, ...rest];
}

/** Trees in plan metres on the ground. */
export function placeTrees(trees: TreeRec[], toLocal: (p: readonly number[]) => P2, ground: (x: number, y: number) => number): PlacedTree[] {
  return trees.map(({ lon, lat, ...t }) => {
    const [x, y] = toLocal([lon, lat]);
    return { ...t, x, y, z: ground(x, y) };
  });
}

type V3 = readonly [number, number, number];

/** Height of a tree's crown centre above its base, as a share of its height (render_lot.py: 0.62). */
export const CROWN_AT = 0.62;

/**
 * The stills' camera rule: drop a tree when the segment from the camera to any target passes closer than its crown
 * radius to its crown centre (the trunk base + CROWN_AT x height). Plan metres, z up.
 */
export function dropInSight<T extends PlacedTree>(trees: T[], eye: V3, targets: V3[]): T[] {
  if (!targets.length) return trees;
  return trees.filter((t) => {
    const c = [t.x, t.y, t.z + t.height * CROWN_AT];
    const r2 = t.crownR * t.crownR;
    for (const q of targets) {
      const d = [q[0] - eye[0], q[1] - eye[1], q[2] - eye[2]];
      const l2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1e-9;
      const s = Math.max(0, Math.min(1, ((c[0] - eye[0]) * d[0] + (c[1] - eye[1]) * d[1] + (c[2] - eye[2]) * d[2]) / l2));
      const dx = eye[0] + d[0] * s - c[0], dy = eye[1] + d[1] * s - c[1], dz = eye[2] + d[2] * s - c[2];
      if (dx * dx + dy * dy + dz * dz < r2) return false;
    }
    return true;
  });
}

/**
 * What the camera must see (render_lot.py's targets): the cottage box's corners, edge middles and centre at its eave
 * and ridge, and the main house's outline at half and 95 % of its height. `cottage`: the four corners, the ground at
 * its base, the eave and ridge heights above it.
 */
export function sightTargets(
  cottage: { corners: P2[]; base: number; eave: number; ridge: number } | null,
  house: { ring: P2[]; base: number; height: number } | null,
): V3[] {
  const out: V3[] = [];
  if (cottage && cottage.corners.length >= 4) {
    const [a, b, , d] = cottage.corners;
    const c = cottage.corners;
    const cx = (c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4, cy = (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4;
    const u = [(b[0] - a[0]) / 2, (b[1] - a[1]) / 2], v = [(d[0] - a[0]) / 2, (d[1] - a[1]) / 2];
    for (const sa of [-1, 0, 1]) for (const sb of [-1, 0, 1]) for (const z of [cottage.eave, cottage.ridge])
      out.push([cx + u[0] * sa + v[0] * sb, cy + u[1] * sa + v[1] * sb, cottage.base + z]);
  }
  if (house) for (const p of house.ring) for (const f of [0.5, 0.95]) out.push([p[0], p[1], house.base + house.height * f]);
  return out;
}

// ------------------------------------------------------------------ the lot's own rules

/** Plan point inside a polygon (first ring the outline, the rest holes). */
function inPolygon(p: P2, rings: P2[][]): boolean {
  let inside = false;
  rings.forEach((ring) => {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
  });
  return inside;
}

/** A polygon geometry's rings in plan metres (each polygon: outline, then holes). */
export function planPolygons(g: AreaGeom | null | undefined, toLocal: (p: readonly number[]) => P2): P2[][][] {
  if (!g) return [];
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.map((rings) => rings.map((r) => r.map((p) => toLocal(p as number[]))));
}

/** Margin (m) between a crown and the cottage box (lot_trees.keep_off_cottage). */
export const COTTAGE_MARGIN = 2.5;
/** The band round the cottage kept clear of trunks: the box grown to this many times its size (render_lot.py). */
export const COTTAGE_BAND = 1.6;

/**
 * The open lot's rules, which the place's tiles leave to the reader (tools/blender/render_lot.py does the same):
 * drop a tree whose trunk stands in the cottage box grown 1.6 times, whose crown comes within 2.5 m of the box, or
 * whose trunk stands on the buildable area (outside its holes). `cottage`: the box's four corners in order; `keep`:
 * the buildable area's polygons, plan metres.
 */
export function lotRules<T extends { x: number; y: number; crownR: number }>(trees: T[], cottage: P2[], keep: P2[][][]): T[] {
  let box: { c: P2; a: P2; b: P2; hl: number; hw: number } | null = null;
  if (cottage.length >= 4) {
    const [p0, p1, p2] = cottage;
    const c: P2 = [(cottage[0][0] + cottage[1][0] + cottage[2][0] + cottage[3][0]) / 4, (cottage[0][1] + cottage[1][1] + cottage[2][1] + cottage[3][1]) / 4];
    const e1: P2 = [p1[0] - p0[0], p1[1] - p0[1]], e2: P2 = [p2[0] - p1[0], p2[1] - p1[1]];
    const l1 = Math.hypot(...e1), l2 = Math.hypot(...e2);
    const long = l1 >= l2 ? e1 : e2, ll = Math.max(l1, l2) || 1;
    const a: P2 = [long[0] / ll, long[1] / ll];
    box = { c, a, b: [-a[1], a[0]], hl: Math.max(l1, l2) / 2, hw: Math.min(l1, l2) / 2 };
  }
  return trees.filter((t) => {
    if (box) {
      const vx = t.x - box.c[0], vy = t.y - box.c[1];
      const u = Math.abs(vx * box.a[0] + vy * box.a[1]), w = Math.abs(vx * box.b[0] + vy * box.b[1]);
      if (u < box.hl * COTTAGE_BAND && w < box.hw * COTTAGE_BAND) return false;
      if (Math.hypot(Math.max(u - box.hl, 0), Math.max(w - box.hw, 0)) < t.crownR + COTTAGE_MARGIN) return false;
    }
    return !keep.some((rings) => rings.length && inPolygon([t.x, t.y], rings));
  });
}

// ------------------------------------------------------------------ off the street

/** How far past a front lot line (m) a trunk outside every parcel counts as in the street (sidewalk + roadway). */
export const STREET_BAND = 13;
/** A trunk outside every parcel with parcels this close (m) on two opposite sides stands in a street or an alley. */
export const BETWEEN_REACH = 25;
const CELL = 1; // parcel grid, metres

type Box = [number, number, number, number];
/** The loaded parcels as a 1 m grid (1 = on a parcel) and their front lot lines (with the normal out of the lot). */
export interface StreetSide {
  grid: { x0: number; y0: number; nx: number; ny: number; on: Uint8Array } | null;
  fronts: { a: P2; b: P2; n: P2 }[];
}

const boxOfRings = (rings: P2[][]): Box => {
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of rings[0] ?? []) {
    b[0] = Math.min(b[0], p[0]);
    b[1] = Math.min(b[1], p[1]);
    b[2] = Math.max(b[2], p[0]);
    b[3] = Math.max(b[3], p[1]);
  }
  return b;
};
const overlaps = (a: Box, b: Box, pad = 0) => a[0] <= b[2] + pad && a[2] >= b[0] - pad && a[1] <= b[3] + pad && a[3] >= b[1] - pad;

/** Fill a polygon (outline + holes, even-odd) into the grid, a scanline per row of cells. */
function fillRings(g: NonNullable<StreetSide['grid']>, rings: P2[][], box: Box) {
  const r0 = Math.max(0, Math.floor((box[1] - g.y0) / CELL)), r1 = Math.min(g.ny - 1, Math.floor((box[3] - g.y0) / CELL));
  const xs: number[] = [];
  for (let r = r0; r <= r1; r++) {
    const y = g.y0 + (r + 0.5) * CELL;
    xs.length = 0;
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if (yi > y !== yj > y) xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
      }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k] - g.x0) / CELL - 0.5)), c1 = Math.min(g.nx - 1, Math.floor((xs[k + 1] - g.x0) / CELL - 0.5));
      if (c1 >= c0) g.on.fill(1, r * g.nx + c0, r * g.nx + c1 + 1);
    }
  }
}

/** The parcels and front lot lines of `lots` that reach into `area` (plan metres [x0, y0, x1, y1]). */
export function streetSideOf(lots: LotRecord[], toLocal: (p: readonly number[]) => P2, area: Box): StreetSide {
  const pad = BETWEEN_REACH + 2;
  const a: Box = [area[0] - pad, area[1] - pad, area[2] + pad, area[3] + pad];
  // At most 1600 x 1600 cells (the scene's box is ~600 m across).
  const nx = Math.min(1600, Math.max(1, Math.ceil((a[2] - a[0]) / CELL))), ny = Math.min(1600, Math.max(1, Math.ceil((a[3] - a[1]) / CELL)));
  const grid = { x0: a[0], y0: a[1], nx, ny, on: new Uint8Array(nx * ny) };
  const fronts: StreetSide['fronts'] = [];
  const seen = new Set<string>();
  let any = false;
  for (const l of lots) {
    if (!l?.lot || seen.has(l.lot.id)) continue;
    seen.add(l.lot.id);
    for (const rings of planPolygons(l.lot.polygon, toLocal)) {
      if (!rings[0]?.length) continue;
      const box = boxOfRings(rings);
      if (!overlaps(box, a)) continue;
      any = true;
      fillRings(grid, rings, box);
      const cx = rings[0].reduce((s, p) => s + p[0], 0) / rings[0].length, cy = rings[0].reduce((s, p) => s + p[1], 0) / rings[0].length;
      for (const e of l.lot.edges ?? []) {
        if (e.role !== 'front' || !e.line?.coordinates?.length) continue;
        const c = e.line.coordinates.map((p) => toLocal(p as number[]));
        for (let i = 0; i + 1 < c.length; i++) {
          const p0 = c[i], p1 = c[i + 1];
          const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
          if (len < 0.5) continue;
          let n: P2 = [(p1[1] - p0[1]) / len, -(p1[0] - p0[0]) / len];
          // Out of the lot: away from its middle.
          if ((cx - p0[0]) * n[0] + (cy - p0[1]) * n[1] > 0) n = [-n[0], -n[1]];
          fronts.push({ a: p0, b: p1, n });
        }
      }
    }
  }
  return { grid: any ? grid : null, fronts };
}

const DIRS: P2[] = [0, 1, 2, 3].map((k) => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)]);

/**
 * Drop the trees in the street: a trunk outside every loaded parcel that either stands on the street side of a front
 * lot line within `band` metres of it (beside the line, not past its ends), or has parcels within BETWEEN_REACH on two
 * opposite sides (a street or an alley between blocks). A trunk on a parcel (a yard) stays, and so does one past the
 * edge of the loaded parcels. `at`: the trunk in plan metres.
 */
export function offStreet<T>(trees: T[], s: StreetSide, at: (t: T) => P2, band = STREET_BAND): T[] {
  const g = s.grid;
  if (!g) return trees;
  const onParcel = (x: number, y: number) => {
    const c = Math.floor((x - g.x0) / CELL), r = Math.floor((y - g.y0) / CELL);
    return c >= 0 && r >= 0 && c < g.nx && r < g.ny && g.on[r * g.nx + c] === 1;
  };
  const hits = (p: P2, d: P2) => {
    for (let t = 1.5; t <= BETWEEN_REACH; t += 1) if (onParcel(p[0] + d[0] * t, p[1] + d[1] * t)) return true;
    return false;
  };
  return trees.filter((t) => {
    const p = at(t);
    if (onParcel(p[0], p[1])) return true;
    const front = s.fronts.some(({ a, b, n }) => {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const k = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
      if (k < -0.05 || k > 1.05) return false;
      const out = (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1];
      return out > -0.3 && out < band;
    });
    if (front) return false;
    return !DIRS.some((d) => hits(p, d) && hits(p, [-d[0], -d[1]]));
  });
}
