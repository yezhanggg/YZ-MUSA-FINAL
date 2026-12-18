// The outside of a design, for the lot's 3D views (render/cottageMesh.ts, the panel layer and the full-screen
// scene) and the Blender stills (tools/blender/adu_box.mts). Pure: plain numbers and colours, no THREE, no DOM.
//
// What comes out: the footprint size, stories and roof (form, pitch, ridge axis, overhang), the wall height to the
// eave, every door and window on an outside wall (which side, where along it, size, sill, catalog type) and the
// outside colours from the finishes (siding, roof, trim).
//
// Sides follow model.ts: the front is the plan's bottom edge (y = d), the back y = 0, left x = 0, right x = w (as
// seen on the plan, which is also as seen from the front). `t` on each side is the opening CENTRE in metres from
// that wall's LEFT end as seen from OUTSIDE, standing in front of it:
//   front: t = x        back: t = w - x        left: t = y        right: t = d - y
// Heights (`sill`, `eave`, `ridge`) are metres above the ground floor's finished floor.
import type { DesignDoc, FinishId, Opening, RoofForm, Wall } from './model';
import { levelZ } from './model';
import { exteriorOf, roofOf, trimOf } from './finishes/finishes';

export type ExteriorSide = 'front' | 'back' | 'left' | 'right';

export interface ExteriorOpening {
  wall: ExteriorSide;
  /** Centre, metres from the wall's left end as seen from outside. */
  t: number;
  width: number;
  height: number;
  /** Bottom above the ground floor (level 0) finished floor, metres. */
  sill: number;
  /** Catalog type ('door.single', 'door.slider', 'window.casement', ...). */
  type: string;
  kind: 'door' | 'window' | 'opening';
  level: number;
}

export interface ExteriorColors {
  siding: string;
  roof: string;
  trim: string;
  /** Texture family of the siding / roof finish ('board', 'lap', 'shingle', 'brick', 'stucco', 'seam', 'membrane', ...). */
  sidingTex: string;
  roofTex: string;
  /** The finish ids the colours came from (resolved: an unknown id falls back to the standard one). */
  ids: { exterior: FinishId; roof: FinishId; trim: FinishId };
}

export interface ExteriorSpec {
  /** Outer width along the front (plan x) and depth front to back (plan y), metres. */
  w: number;
  d: number;
  stories: 1 | 1.5 | 2;
  roof: { form: RoofForm; pitchDeg: number; ridgeAxis: 'x' | 'y'; overhang: number };
  /** Top of the outside walls (the eave line) above the ground floor, metres. */
  eave: number;
  /** Roof peak above the ground floor (the eave for a flat roof), metres; without the roof slab's thickness. */
  ridge: number;
  openings: ExteriorOpening[];
  colors: ExteriorColors;
}

/** An opening's centre this close (metres) to the outer face of a side counts as on that side. */
const SIDE_TOL = 0.45;
/** A 1.5 storey's knee wall above the loft floor (as the studio's 3D view builds it). */
export const KNEE_WALL = 1.0;

/** Top of the outside walls above the ground floor (the studio's eave rule: three/sceneView eaveOf). */
export function eaveOf(doc: Pick<DesignDoc, 'footprint' | 'walls'>): number {
  const fp = doc.footprint;
  const levels = doc.walls.map((w) => w.level);
  const lv = Math.max(0, ...levels);
  const top = Math.max(fp.ceiling, ...doc.walls.filter((w) => w.level === lv).map((w) => w.height ?? fp.ceiling));
  const eave = levelZ(doc as DesignDoc, lv) + top;
  return fp.stories === 1.5 && lv === 0 ? eave + fp.floorDepth + KNEE_WALL : eave;
}

/** Peak of the roof above the ground floor, from the eave, the pitch and the span across the ridge. */
export function ridgeOf(fp: DesignDoc['footprint'], eave: number): number {
  const { form, pitchDeg, ridgeAxis } = fp.roof;
  if (form === 'flat') return eave;
  const k = Math.tan((Math.min(60, Math.max(0, pitchDeg)) * Math.PI) / 180);
  if (form === 'hip') return eave + (k * Math.min(fp.w, fp.d)) / 2;
  const across = ridgeAxis === 'x' ? fp.d : fp.w;
  return eave + k * (form === 'shed' ? across : across / 2);
}

/** Which outside side a wall's opening is on, and t from that side's left end; null for an inside wall. */
export function sideOf(doc: Pick<DesignDoc, 'footprint'>, wall: Wall, o: Pick<Opening, 't'>): { wall: ExteriorSide; t: number } | null {
  const { w, d } = doc.footprint;
  const dx = wall.b.x - wall.a.x, dy = wall.b.y - wall.a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return null;
  const p = { x: wall.a.x + (dx / len) * o.t, y: wall.a.y + (dy / len) * o.t };
  const horiz = Math.abs(dx) >= Math.abs(dy);
  const cands: { side: ExteriorSide; dist: number; t: number }[] = horiz
    ? [{ side: 'front', dist: Math.abs(p.y - d), t: p.x }, { side: 'back', dist: Math.abs(p.y), t: w - p.x }]
    : [{ side: 'left', dist: Math.abs(p.x), t: p.y }, { side: 'right', dist: Math.abs(p.x - w), t: d - p.y }];
  const best = cands.sort((a, b) => a.dist - b.dist)[0];
  // Outside walls by kind; an inside wall that happens to run along the edge counts too (imports mark kinds loosely).
  if (best.dist > (wall.kind === 'exterior' ? SIDE_TOL : 0.12)) return null;
  return { wall: best.side, t: best.t };
}

/** The outside of a design. */
export function exteriorSpec(doc: DesignDoc): ExteriorSpec {
  const fp = doc.footprint;
  const walls = new Map(doc.walls.map((w) => [w.id, w]));
  const openings: ExteriorOpening[] = [];
  for (const o of doc.openings) {
    const wall = walls.get(o.wallId);
    if (!wall) continue;
    const s = sideOf(doc, wall, o);
    if (!s) continue;
    const len = s.wall === 'front' || s.wall === 'back' ? fp.w : fp.d;
    if (!(o.width > 0.05 && o.height > 0.05)) continue;
    const width = Math.min(o.width, len);
    const t = Math.min(len - width / 2, Math.max(width / 2, s.t));
    openings.push({
      wall: s.wall, t: r3(t), width: r3(width), height: r3(o.height), sill: r3(levelZ(doc, wall.level) + Math.max(0, o.sill)),
      type: o.type, kind: o.kind, level: wall.level,
    });
  }
  // Stable order: front, right, back, left; on each by sill, then left to right.
  const order: Record<ExteriorSide, number> = { front: 0, right: 1, back: 2, left: 3 };
  openings.sort((a, b) => order[a.wall] - order[b.wall] || a.sill - b.sill || a.t - b.t);
  const eave = eaveOf(doc);
  const ext = exteriorOf(doc), roof = roofOf(doc), trim = trimOf(doc);
  return {
    w: fp.w,
    d: fp.d,
    stories: fp.stories,
    roof: { form: fp.roof.form, pitchDeg: fp.roof.form === 'flat' ? 0 : fp.roof.pitchDeg, ridgeAxis: fp.roof.ridgeAxis, overhang: fp.roof.overhang },
    eave: r3(eave),
    ridge: r3(ridgeOf(fp, eave)),
    openings,
    colors: {
      siding: ext.color, roof: roof.color, trim: trim.color, sidingTex: ext.tex.t, roofTex: roof.tex.t,
      ids: { exterior: ext.id, roof: roof.id, trim: trim.id },
    },
  };
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Outer side lengths (metres) of the lot's box and of the design agree within `tol` (either way round). */
export function sizeMatches(spec: Pick<ExteriorSpec, 'w' | 'd'>, sideA: number, sideB: number, tol = SIZE_TOL): boolean {
  const ok = (p: number, q: number) => Math.abs(spec.w - p) <= tol && Math.abs(spec.d - q) <= tol;
  return ok(sideA, sideB) || ok(sideB, sideA);
}
/** How far (metres, each side) the lot's box may be from the design's size and still wear the design. */
export const SIZE_TOL = 0.5;

/** Is a catalog type a glazed door (slider, french/double, bifold): drawn as glass, not as a solid leaf? */
export const glazedDoor = (type: string) => /^door\.(slider|double|bifold|french)/.test(type);
