// The trees of the full-screen 3D view: the same leaf-off trees as the Blender stills, from the tree list
// render_lot.py / lot_trees.py write beside the still (<lot data>/<place>/renders/<lot>.trees.json, listed in the
// place's renders/index.json under "trees"). The list already keeps trees off buildings, the cottage, the buildable
// area and the streets; what it leaves to the browser is the camera rule of the stills: a tree whose crown stands in
// the line of sight from the default camera to the cottage or the main house is dropped. No list: no trees.
// Free of three.js (the geometry is in treeMesh.ts).
import { findTreeList } from './still';
import type { P2 } from './ground';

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
