// Design Studio: the one document every view edits (plan, 3D, walkthrough, AI, import).
//
// UNITS AND AXES (everyone uses these, no exceptions)
// - Metres everywhere in the document. Feet only at the UI edge (labels, inputs) via ftOf/mOf.
// - Plan space: x to the right, y DOWN the screen (SVG convention). Origin = the outer face of the
//   footprint's top-left corner. The footprint spans x 0..footprint.w, y 0..footprint.d.
// - The "front" of the cottage (main door, the side the lot's camera looks at) is the bottom edge, y = d.
// - three.js: X = plan x, Z = plan y, Y = up. Floor of level 0 at Y = 0. So a plan point (x, y) on level L
//   sits at THREE.Vector3(x, levelZ(L), y). Plan rotation `rot` (radians, clockwise on screen because y is
//   down) maps to object.rotation.y = -rot.
// - Wall lines (a→b) are the wall CENTRE lines. Exterior wall centre lines sit thickness/2 inside the footprint.
//
// Everything is plain JSON (no classes, no THREE objects) so it can be saved, sent to the AI and undone.
import type { SiteDoc } from './site/model';

export type Id = string;
export interface Vec2 { x: number; y: number }
export interface Size3 { w: number; d: number; h: number } // w along local x, d along local y, h up

export const M_PER_FT = 0.3048;
export const ftOf = (m: number) => m / M_PER_FT;
export const mOf = (ft: number) => ft * M_PER_FT;

/** Finish ids come from finishes/ (e.g. 'floor.oak', 'wall.paint.white', 'counter.quartz'). */
export type FinishId = string;
/** Catalog ids come from catalog/ (e.g. 'bed.queen', 'door.single', 'window.casement'). */
export type CatalogId = string;

export type RoofForm = 'gable' | 'hip' | 'shed' | 'flat';

export interface Footprint {
  /** Outer width (plan x) and depth (plan y), metres. */
  w: number;
  d: number;
  /** 1 or 2 levels (1.5 = loft on level 1 under the roof). */
  stories: 1 | 1.5 | 2;
  /** Floor-to-ceiling height per level, metres (default 2.74 = 9 ft). */
  ceiling: number;
  /** Floor structure between levels, metres. */
  floorDepth: number;
  roof: { form: RoofForm; pitchDeg: number; ridgeAxis: 'x' | 'y'; overhang: number };
  /** Size limits from the lot, if the design came from a lot (rules/lotLink.ts fills these). */
  limits?: {
    maxW?: number;
    maxD?: number;
    /** Total floor area, all levels (a loft counts where the roof is 5 ft or higher). */
    maxAreaM2?: number;
    /** Roof peak above the ground floor. */
    maxHeightM?: number;
    minAreaM2?: number;
    /** Ground the cottage covers (w x d): the town's footprint cap and what lot coverage leaves. Added by D7. */
    maxFootprintM2?: number;
  };
}

export interface Wall {
  id: Id;
  level: number;
  a: Vec2;
  b: Vec2;
  thickness: number; // metres; exterior default 0.15, interior 0.1
  kind: 'exterior' | 'interior';
  /** Optional height override; default = footprint.ceiling. */
  height?: number;
  finish?: { left?: FinishId; right?: FinishId }; // left/right of the a→b direction
}

export type OpeningKind = 'door' | 'window' | 'opening';
export interface Opening {
  id: Id;
  wallId: Id;
  kind: OpeningKind;
  type: CatalogId; // 'door.single', 'door.pocket', 'door.slider', 'door.double', 'window.casement', ...
  /** Distance of the opening CENTRE from wall.a along the wall, metres. */
  t: number;
  width: number;
  height: number;
  /** Bottom of the opening above the floor (0 for doors). */
  sill: number;
  /** Door swing: which wall side it opens to (true = left of a→b) and hinge end. */
  swingLeft?: boolean;
  hinge?: 'a' | 'b';
}

export interface Item {
  id: Id;
  type: CatalogId;
  level: number;
  /** Centre of the item's footprint in plan space. */
  pos: Vec2;
  /** Radians, clockwise on screen (plan y is down). 0 = the item's front faces +y (toward the cottage front). */
  rot: number;
  size: Size3;
  /** Bottom above the floor (wall cabinets, shelves, art). */
  elev: number;
  finish?: FinishId;
  /** Free text shown in blueprint callouts ("KEY VISUAL ARTWORK"). */
  label?: string;
  /** Blueprint style: lift this item above the drawing with a dashed leader and its label. */
  lift?: boolean;
  /** Blueprint style: draw this item solid blue instead of white. */
  accent?: boolean;
  locked?: boolean;
}

export type RoomKind =
  | 'living' | 'kitchen' | 'dining' | 'bedroom' | 'bath' | 'laundry' | 'closet' | 'hall' | 'office' | 'studio' | 'other';
export interface Room {
  id: Id;
  level: number;
  name: string;
  kind: RoomKind;
  /** A point inside the room; geometry.ts finds the enclosing wall loop from it. */
  seed: Vec2;
  floor?: FinishId;
  /** The user dragged the room's label: draw it at the seed. Otherwise the plan puts it at the room's visual centre. */
  labelPinned?: boolean;
}

export interface DesignDoc {
  version: 1;
  id: Id;
  name: string;
  footprint: Footprint;
  walls: Wall[];
  openings: Opening[];
  items: Item[];
  rooms: Room[];
  finishes: {
    exterior?: FinishId; roof?: FinishId; trim?: FinishId; defaultFloor?: FinishId; defaultWall?: FinishId;
    /** House-wide picks for fitted work (finishes/ D8): shower/tub surrounds, kitchen backsplash, cabinet fronts, worktops. */
    bathTile?: FinishId; backsplash?: FinishId; cabinets?: FinishId; counters?: FinishId;
  };
  /** The yard around the cottage (site/ D15): lot context + decks, patios, paths, fences, plants. Optional, additive. */
  site?: SiteDoc;
  meta: {
    source: 'blank' | 'template' | 'ai' | 'import' | 'lot';
    lotId?: string;
    place?: string;
    tract?: string;
    createdAt: string;
    updatedAt: string;
  };
}

export const EXT_WALL = 0.15;
export const INT_WALL = 0.1;

let n = 0;
export const newId = (p = 'x'): Id => `${p}${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export const levelZ = (doc: DesignDoc, level: number) => level * (doc.footprint.ceiling + doc.footprint.floorDepth);

/** A footprint with the four exterior walls (centre lines inset by half the wall thickness). */
export function blankDoc(fp: Partial<Footprint> & { w: number; d: number }, name = 'My cottage'): DesignDoc {
  const footprint: Footprint = {
    stories: 1,
    ceiling: 2.74,
    floorDepth: 0.3,
    roof: { form: 'gable', pitchDeg: 30, ridgeAxis: fp.w >= fp.d ? 'x' : 'y', overhang: 0.3 },
    ...fp,
  };
  const h = EXT_WALL / 2;
  const { w, d } = footprint;
  const c = [{ x: h, y: h }, { x: w - h, y: h }, { x: w - h, y: d - h }, { x: h, y: d - h }];
  const levels = footprint.stories === 2 ? [0, 1] : [0];
  const walls: Wall[] = levels.flatMap((level) =>
    c.map((a, i) => ({ id: newId('w'), level, a, b: c[(i + 1) % 4], thickness: EXT_WALL, kind: 'exterior' as const })),
  );
  const now = new Date().toISOString();
  return {
    version: 1,
    id: newId('d'),
    name,
    footprint,
    walls,
    openings: [],
    items: [],
    rooms: levels.map((level) => ({ id: newId('r'), level, name: 'Studio', kind: 'studio', seed: { x: w / 2, y: d / 2 } })),
    finishes: {},
    meta: { source: 'blank', createdAt: now, updatedAt: now },
  };
}
