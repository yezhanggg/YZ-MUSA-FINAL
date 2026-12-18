// What the 3D view shows for a doc and the view state: which levels, which walls are cut and how low, whether the
// roof is on, and the scene's box (for fitting the camera). Pure.
//
// Cut-away (store.cutaway, metres above the active level's floor): the active level is cut and nothing above it is
// drawn; the roof is off. In axon and orbit the exterior walls that face the camera and every interior wall are cut,
// the exterior walls at the back stay full height (the reference drawing: low front, tall back). Seen from the top
// every wall is cut, which reads like a plan with doors as gaps. cutaway = null: full walls, every level, the roof.
import type { CameraMode } from '../store';
import { levelZ, type DesignDoc, type Vec2, type Wall } from '../model';
import { exteriorCentre, frameOf, outsideOf } from './wallMesh';
import { planToward } from './cameraMath';

/** The cut-away the 3D view turns on the first time it opens in a session (the axon drawing look). */
export const DEFAULT_CUTAWAY = 1.2;
/** Exterior walls whose outside faces the camera more than this (cosine) are cut. */
const FACING = 0.2;

export interface ViewSpec {
  levels: number[];
  /** The level that is cut and the cut height above its floor; null = full walls. */
  cut: { level: number; h: number } | null;
  /** Unit plan vector toward the camera (level); null = cut every wall on the cut level. */
  toward: Vec2 | null;
  showRoof: boolean;
}

/** Levels that have anything on them (at least 0; 2 storeys → 0 and 1). */
export function docLevels(doc: DesignDoc): number[] {
  const s = new Set<number>([0]);
  if (doc.footprint.stories === 2) s.add(1);
  for (const w of doc.walls) s.add(w.level);
  for (const i of doc.items) s.add(i.level);
  return [...s].sort((a, b) => a - b);
}

export function viewSpec(doc: DesignDoc, st: { cutaway: number | null; level: number; camera: CameraMode }, theta: number): ViewSpec {
  const all = docLevels(doc);
  // Walking: full walls everywhere (the roof overhead).
  if (st.camera === 'walk' || st.cutaway === null) return { levels: all, cut: null, toward: null, showRoof: true };
  const level = all.includes(st.level) ? st.level : all[all.length - 1];
  return {
    levels: all.filter((l) => l <= level),
    cut: { level, h: Math.max(0.2, st.cutaway) },
    toward: st.camera === 'top' ? null : planToward(theta),
    showRoof: false,
  };
}

/** Loft knee wall when no level-1 wall says (rules/shell.ts KNEE_M, 3.5 ft). */
export const LOFT_KNEE = 1.07;

/** Knee wall height of a 1.5 storey loft: the tallest level-1 exterior wall that gives a height, else LOFT_KNEE. */
export function kneeHeight(doc: DesignDoc): number {
  const hs = doc.walls.filter((w) => w.level >= 1 && w.kind === 'exterior' && w.height !== undefined && Number.isFinite(w.height)).map((w) => w.height!);
  return hs.length ? Math.max(...hs) : LOFT_KNEE;
}

/**
 * Height of a wall. On a 1.5 storey loft the level-1 exterior walls stand under the roof: the eave walls are knee
 * walls (their own height, 1.07 m from the templates) and the gable-end walls, which carry no height, stop at the
 * knee too: the roof's gable infill closes the triangle above them, so nothing pokes through the roof.
 */
export function wallHeight(doc: DesignDoc, w: Wall): number {
  if (w.height !== undefined) return w.height;
  if (doc.footprint.stories === 1.5 && w.level >= 1 && w.kind === 'exterior') return kneeHeight(doc);
  return doc.footprint.ceiling;
}

/** The top of a wall in this view (metres above its level's floor). */
export function wallTop(doc: DesignDoc, w: Wall, spec: ViewSpec, centre?: Vec2): number {
  const H = wallHeight(doc, w);
  if (!spec.cut || w.level !== spec.cut.level) return H;
  const cutH = Math.min(H, spec.cut.h);
  if (w.kind !== 'exterior' || !spec.toward) return cutH;
  const side = outsideOf(w, centre ?? exteriorCentre(doc, w.level));
  const f = frameOf(w);
  const facing = (f.n.x * spec.toward.x + f.n.y * spec.toward.y) * side;
  return facing > FACING ? cutH : H;
}

/** Ids of the exterior walls cut in this view, as one string (cheap to compare between frames). */
export function cutKey(doc: DesignDoc, spec: ViewSpec): string {
  if (!spec.cut) return '';
  const lv = spec.cut.level;
  const c = exteriorCentre(doc, lv);
  return doc.walls.filter((w) => w.level === lv && wallTop(doc, w, spec, c) < wallHeight(doc, w)).map((w) => w.id).join(',');
}

/** The top of the walls of the highest level with walls (the eave), and the knee wall start for a 1.5 storey loft. */
export function eaveOf(doc: DesignDoc): { eave: number; kneeFrom?: number } {
  const fp = doc.footprint;
  const lv = Math.max(0, ...doc.walls.map((w) => w.level));
  // A loft's level-1 walls are knee walls and rails: the eave is the knee, not a full ceiling.
  const top = fp.stories === 1.5 && lv >= 1
    ? kneeHeight(doc)
    : Math.max(fp.ceiling, ...doc.walls.filter((w) => w.level === lv).map((w) => wallHeight(doc, w)));
  const eave = levelZ(doc, lv) + top;
  if (fp.stories === 1.5 && lv === 0) return { eave: eave + fp.floorDepth + LOFT_KNEE, kneeFrom: eave };
  return { eave };
}

/**
 * Metres over the drawn top the camera fit leaves for lifted callout copies (0.9 m clearance, the tallest lifted
 * piece, 0.5 m for its label). Published on design-root userData.calloutRoom so the style lane never lifts a copy
 * past what the camera frames (it would cross the back wall line or leave the view).
 */
export function calloutRoomOf(doc: DesignDoc, spec: ViewSpec): number {
  const lv = new Set(spec.levels);
  let h = 0;
  for (const it of doc.items) if (it.lift && lv.has(it.level) && Number.isFinite(it.size.h)) h = Math.max(h, it.size.h);
  return 0.9 + h + 0.5;
}

/**
 * World points of the scene as drawn, for fitting the camera tightly: wall outlines at their (cut) tops and the slab
 * bottom, item boxes, the roof's own vertices when it is on, and room over lifted callouts. Plan-only footprint
 * corners when there are no walls.
 */
export function fitPointsOf(
  doc: DesignDoc,
  spec: ViewSpec,
  ends: Map<string, { aL: number; aR: number; bL: number; bR: number }>,
  opts: { roof?: ArrayLike<number> | null; lifted?: boolean } = {},
): [number, number, number][] {
  const pts: [number, number, number][] = [];
  const lv = new Set(spec.levels);
  for (const lvl of spec.levels) {
    const c = exteriorCentre(doc, lvl);
    const y0 = levelZ(doc, lvl) - (lvl === 0 ? 0.25 : doc.footprint.floorDepth);
    for (const w of doc.walls) {
      if (w.level !== lvl) continue;
      const e = ends.get(w.id);
      const f = frameOf(w);
      const top = levelZ(doc, lvl) + wallTop(doc, w, spec, c);
      const at = (u: number, v: number) => [w.a.x + f.d.x * u + f.n.x * v, w.a.y + f.d.y * u + f.n.y * v] as const;
      const corners = e ? [at(e.aL, f.h), at(e.bL, f.h), at(e.bR, -f.h), at(e.aR, -f.h)] : [at(0, 0), at(f.L, 0)];
      for (const [x, z] of corners) pts.push([x, y0, z], [x, top, z]);
    }
  }
  if (!pts.length) {
    const { w, d } = doc.footprint;
    for (const [x, z] of [[0, 0], [w, 0], [w, d], [0, d]]) pts.push([x, -0.25, z], [x, doc.footprint.ceiling, z]);
  }
  for (const it of doc.items) {
    if (!lv.has(it.level)) continue;
    const c = Math.cos(it.rot), s = Math.sin(it.rot);
    const y0 = levelZ(doc, it.level) + it.elev;
    for (const [lx, ly] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const px = (lx * it.size.w) / 2, py = (ly * it.size.d) / 2;
      const x = it.pos.x + c * px - s * py, z = it.pos.y + s * px + c * py;
      pts.push([x, y0, z], [x, y0 + it.size.h, z]);
    }
  }
  const r = opts.roof;
  if (spec.showRoof && r) for (let i = 0; i + 2 < r.length; i += 3) pts.push([r[i], r[i + 1], r[i + 2]]);
  if (opts.lifted) {
    // Callout copies float about a metre over the drawing, label beside them.
    const top = drawnTopOf(doc, spec);
    const room = calloutRoomOf(doc, spec);
    for (const it of doc.items) if (it.lift && lv.has(it.level)) pts.push([it.pos.x, top + room, it.pos.y]);
  }
  return pts;
}

/** The top of the building as drawn: the highest wall top shown (back walls stay full height in a cut-away). */
export function drawnTopOf(doc: DesignDoc, spec: ViewSpec): number {
  let top = 0;
  for (const lvl of spec.levels) {
    const c = exteriorCentre(doc, lvl);
    for (const w of doc.walls) if (w.level === lvl) top = Math.max(top, levelZ(doc, lvl) + wallTop(doc, w, spec, c));
  }
  return top || levelZ(doc, spec.levels[spec.levels.length - 1] ?? 0) + doc.footprint.ceiling;
}

/**
 * For the style's callouts (style/Callouts.tsx buildingTop): the world height of the top of the drawing the 3D view
 * shows for this store state. With the cut-away on, the walls at the back keep their full height (axon, orbit), so
 * lifted copies must clear the ceiling, not the cut height; seen from the top every wall is cut. Without the
 * cut-away the caller adds the roof as before.
 */
export function calloutTop(doc: DesignDoc, cutaway: number | null, level: number, camera: CameraMode = 'axon'): number {
  const spec = viewSpec(doc, { cutaway, level, camera }, AXON_THETA);
  return drawnTopOf(doc, spec);
}
const AXON_THETA = -Math.PI / 4;
