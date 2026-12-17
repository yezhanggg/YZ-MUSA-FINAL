// Starter layouts for any footprint: studio, 1-bed, 2-bed, accessible 1-bed and a 1.5-story loft. Deterministic (the
// same footprint gives the same doc), plain JSON, and built to pass runChecks with no errors on ordinary cottage sizes
// (the tests sweep many). Each layout is drawn in a "canonical" frame first and then turned onto the plan:
//
//   canonical x' runs along the long side, from the public end (living, kitchen) to the private end (bedrooms);
//   y' runs across. A wide cottage (w >= d) keeps the plan axes and has its front door on the bottom wall (y' = Y);
//   a narrow one is turned so x' runs from the front wall (plan y = d) to the back, with the door on the left end.
//
// Rooms are rectangles ("cells") whose sides become interior walls (merged, centre lines meeting at the joins); what
// is left of the level is the open living space. Each room is furnished by a small placer that knows its doors (swing
// and approach space), its outside walls (the escape window's spot is kept before furniture goes in) and the
// clearances the checks ask for (R307 bath, 42 in kitchen aisle, walk space round beds). Windows go last, on outside
// walls, away from doors and tall furniture.
//
// Catalog ids: TEMPLATE_IDS maps each piece to candidate ids, first match wins against the catalog passed in. With no
// catalog the first candidate is used; a piece none of whose ids is in a given catalog is left out (doors, windows,
// stairs and the loft ladder always stay: the plan needs them).
import type { CatalogId, DesignDoc, Footprint, Id, Item, Opening, Room, RoomKind, Size3, Vec2, Wall } from '../model';
import { EXT_WALL, INT_WALL, blankDoc, newId } from '../model';
import { runChecks } from './checks';
import { normAngle, wallDir, wallLeft } from './geom';
import { lookupOf, type CatalogLike } from './roles';
import { KNEE_M, levelCount } from './shell';

export type TemplateId = 'studio' | 'one-bed' | 'two-bed' | 'accessible-one-bed' | 'loft';

export interface TemplateInfo {
  id: TemplateId;
  name: string;
  blurb: string;
  /** Run the checks with { accessible: true } for this one. */
  accessible?: boolean;
}

export const TEMPLATES: readonly TemplateInfo[] = [
  { id: 'studio', name: 'Studio', blurb: 'One open room with a sleeping corner, kitchen and bath.' },
  { id: 'one-bed', name: '1 bedroom', blurb: 'Bedroom at the quiet end, bath and kitchen back to back. Upstairs on a two-story cottage.' },
  { id: 'two-bed', name: '2 bedrooms', blurb: 'Two bedrooms and a shared bath. Upstairs on a two-story cottage.' },
  { id: 'accessible-one-bed', name: 'Accessible 1 bedroom', blurb: 'One level, 36 in doors, 60 in turning circles, roll-in shower.', accessible: true },
  { id: 'loft', name: 'Loft (1.5 stories)', blurb: 'Open plan below, a sleeping loft under the roof up a ship ladder.' },
];

// ------------------------------------------------------------------ catalog ids
export const TEMPLATE_IDS = {
  bedQueen: ['bed.queen'],
  bedFull: ['bed.full'],
  bedTwin: ['bed.twin'],
  nightstand: ['nightstand', 'table.nightstand'],
  wardrobe: ['wardrobe'],
  dresser: ['dresser', 'chest.tall'],
  sofa: ['sofa.3', 'sofa'],
  loveseat: ['sofa.loveseat', 'sofa.3'],
  armchair: ['chair.arm', 'chair.lounge'],
  coffeeTable: ['table.coffee'],
  media: ['media.console'],
  rug: ['rug.rect'],
  floorLamp: ['light.floor', 'lamp.floor', 'light.arc'],
  pendant: ['light.lantern', 'light.pendant', 'lamp.pendant'],
  plant: ['plant.tree', 'plant.fiddle', 'plant.pot'],
  art: ['art.frame', 'art.canvas', 'decor.art'],
  ac: ['ac.minisplit', 'hvac.minisplit'],
  diningTable: ['table.dining'],
  bistroTable: ['table.bistro', 'table.round'],
  diningChair: ['chair.dining'],
  fridge: ['kitchen.fridge'],
  fridgeSmall: ['kitchen.fridge24', 'kitchen.fridge'],
  range: ['kitchen.range'],
  hood: ['kitchen.hood'],
  sink: ['kitchen.sink'],
  dishwasher: ['kitchen.dishwasher'],
  counter: ['kitchen.base', 'kitchen.counter'],
  wallCab: ['kitchen.wall'],
  toilet: ['bath.toilet'],
  vanity: ['bath.vanity', 'bath.pedestal'],
  lavWall: ['bath.sink.wall', 'bath.wallhung', 'bath.pedestal', 'bath.vanity'],
  mirror: ['bath.mirror'],
  shower: ['bath.shower'],
  showerRollIn: ['bath.shower.rollin', 'bath.shower.roll', 'bath.shower'],
  tub: ['bath.tub'],
  stair: ['stair.straight', 'stair'],
  ladder: ['stair.ship', 'stair.ladder'],
  // Doors and windows (kept even when the catalog lacks them).
  doorFront: ['door.entry', 'door.single'],
  doorSwing: ['door.single'],
  doorPocket: ['door.pocket'],
  doorOpening: ['opening.arch', 'door.opening'],
  windowCasement: ['window.casement'],
  windowSmall: ['window.awning', 'window.casement'],
} as const satisfies Record<string, readonly CatalogId[]>;
export type PieceKey = keyof typeof TEMPLATE_IDS;

/** Pieces the plan cannot do without: kept under their first id even when the catalog lacks it. */
const OPENING_KEYS: ReadonlySet<PieceKey> = new Set(['doorFront', 'doorSwing', 'doorPocket', 'doorOpening', 'windowCasement', 'windowSmall', 'stair', 'ladder']);

// ------------------------------------------------------------------ sizes (metres; the catalog's defaults where it has them)
const IN = 0.0254;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const sz = (w: number, d: number, h: number): Size3 => ({ w: r3(w * IN), d: r3(d * IN), h: r3(h * IN) });
const SIZE = {
  bedQueen: sz(63, 86, 46),
  bedFull: sz(56, 81, 44),
  bedTwin: sz(41, 81, 40),
  nightstand: sz(20, 16, 24),
  wardrobe: sz(48, 24, 84),
  dresser: sz(48, 19, 32),
  sofa: sz(84, 37, 33),
  loveseat: sz(62, 36, 33),
  armchair: sz(32, 33, 32),
  coffeeTable: sz(44, 22, 17),
  media: sz(60, 18, 22),
  rug: sz(96, 66, 0.4),
  floorLamp: sz(14, 14, 62),
  pendant: sz(18, 18, 18),
  plant: sz(20, 20, 54),
  art: { w: 0.9, d: 0.04, h: 0.62 },
  ac: { w: 0.82, d: 0.22, h: 0.29 },
  diningTable: sz(48, 32, 30),
  bistroTable: sz(30, 30, 30),
  diningChair: sz(18, 21, 33),
  toilet: sz(19, 28, 31),
  vanity: { w: r3(30 * IN), d: r3(21 * IN), h: 0.86 },
  vanitySmall: { w: r3(24 * IN), d: r3(19 * IN), h: 0.86 },
  lavWall: { w: r3(22 * IN), d: r3(18 * IN), h: 0.2 },
  mirror: { w: 0.6, d: 0.03, h: 0.8 },
  tub: sz(60, 30, 20),
} as const;

/** Kitchen depths and heights. */
const K = { d: r3(25 * IN), h: r3(36 * IN), fridgeD: r3(30 * IN), fridgeH: 1.78, rangeD: r3(26 * IN), wallD: r3(13 * IN), wallH: r3(30 * IN), wallElev: r3(54 * IN) };

const DOOR_H = 2.03;
const FRONT_W = 0.914; // 36 in, 34 in clear
const DOOR_W = 0.813; // 32 in
const POCKET_W = 0.762; // 30 in
const ACC_DOOR_W = 0.914;
type WinSize = { w: number; h: number; sill: number };
const WIN = {
  bed: { w: 1.067, h: 1.22, sill: 0.61 },
  living: { w: 1.22, h: 1.37, sill: 0.91 },
  kitchen: { w: 0.914, h: 0.91, sill: 1.07 },
  bath: { w: 0.61, h: 0.61, sill: 1.37 },
  loft: { w: 1.067, h: 1.07, sill: 0.61 },
} as const satisfies Record<string, WinSize>;

const e = EXT_WALL;
const t = INT_WALL;
const EPS = 1e-6;
const CEIL7 = 7 * 0.3048;
const FIVE = 5 * 0.3048;

// ------------------------------------------------------------------ canonical frame
type Side = 'top' | 'bottom' | 'left' | 'right';
const SIDES: Side[] = ['top', 'bottom', 'left', 'right'];
interface Box { x0: number; y0: number; x1: number; y1: number }
interface Frame { X: number; Y: number; wide: boolean; fp: Footprint }

const frameOf = (fp: Footprint): Frame => (fp.w >= fp.d ? { X: fp.w, Y: fp.d, wide: true, fp } : { X: fp.d, Y: fp.w, wide: false, fp });
const toPlan = (f: Frame, p: Vec2): Vec2 => (f.wide ? { x: p.x, y: p.y } : { x: p.y, y: f.fp.d - p.x });
const rotToPlan = (f: Frame, r: number) => normAngle(f.wide ? r : r - Math.PI / 2);
/** The plan side a canonical side lands on (narrow frame). */
const PLAN_SIDE: Record<Side, Side> = { top: 'left', bottom: 'right', left: 'bottom', right: 'top' };
const planSide = (f: Frame, s: Side): Side => (f.wide ? s : PLAN_SIDE[s]);

/** Item rotation that turns its front away from a wall on that side (into the room). */
const FACE_IN: Record<Side, number> = { top: 0, bottom: Math.PI, left: -Math.PI / 2, right: Math.PI / 2 };
const horizontal = (s: Side) => s === 'top' || s === 'bottom';
const opposite: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

const boxW = (b: Box) => b.x1 - b.x0;
const boxD = (b: Box) => b.y1 - b.y0;
const sideLo = (b: Box, s: Side) => (horizontal(s) ? b.x0 : b.y0);
const sideHi = (b: Box, s: Side) => (horizontal(s) ? b.x1 : b.y1);
const sideLen = (b: Box, s: Side) => sideHi(b, s) - sideLo(b, s);
const depthFrom = (b: Box, s: Side) => (horizontal(s) ? boxD(b) : boxW(b));
const sideCoord = (b: Box, s: Side) => (s === 'top' ? b.y0 : s === 'bottom' ? b.y1 : s === 'left' ? b.x0 : b.x1);
/** Inward direction from a side (+1 means increasing coordinate). */
const inward = (s: Side) => (s === 'top' || s === 'left' ? 1 : -1);
const centre = (b: Box): Vec2 => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });

/** AABB of a piece w (along side s) x d (out from it) set against s at `along`, `gap` off the wall. */
function against(room: Box, s: Side, along: number, w: number, d: number, gap = 0): Box {
  const c = sideCoord(room, s) + inward(s) * gap;
  const far = c + inward(s) * d;
  if (horizontal(s)) return { x0: along - w / 2, x1: along + w / 2, y0: Math.min(c, far), y1: Math.max(c, far) };
  return { y0: along - w / 2, y1: along + w / 2, x0: Math.min(c, far), x1: Math.max(c, far) };
}
/** A strip on wall s between a0 and a1 along it, from `from` to `to` out from the wall. */
function strip(room: Box, s: Side, a0: number, a1: number, from: number, to: number): Box {
  const c = sideCoord(room, s);
  const p = c + inward(s) * from, q = c + inward(s) * to;
  if (horizontal(s)) return { x0: Math.min(a0, a1), x1: Math.max(a0, a1), y0: Math.min(p, q), y1: Math.max(p, q) };
  return { y0: Math.min(a0, a1), y1: Math.max(a0, a1), x0: Math.min(p, q), x1: Math.max(p, q) };
}

// ------------------------------------------------------------------ the draft
interface ItemSpec { level: number; key: PieceKey; c: Vec2; rot: number; size: Size3; elev: number; label?: string; lift?: boolean; accent?: boolean }
interface DoorSpec { level: number; key: PieceKey; at: Vec2; width: number; height: number; into: Vec2; hinge?: Vec2; kind: Opening['kind'] }
interface WinSpec { level: number; key: PieceKey; side: Side; along: number; width: number; height: number; sill: number }
interface WallSpec { level: number; a: Vec2; b: Vec2; th: number; height?: number }
interface RoomSpec { level: number; name: string; kind: RoomKind; seed: Vec2 }

interface Occ extends Box {
  z0: number;
  z1: number;
  /** Walk or reach space: other clear zones may share it, pieces may not. */
  clear: boolean;
  /** Keeps windows off this stretch of wall (doors, window spots, wall units). */
  win: boolean;
}

/** One room (or the open space) being furnished: its box, what is taken, and its outside sides. */
class Space {
  occ: Occ[] = [];
  /** Spots kept for windows, placed after the furniture. */
  winSpots: { side: Side; along: number; w: WinSize; key: PieceKey }[] = [];
  /** Along-ranges of a side the space does not own (a room sits there). */
  notMine: Partial<Record<Side, [number, number][]>> = {};
  constructor(
    public level: number,
    public box: Box,
    public ext: Record<Side, boolean>,
    /** Wall height per side (knee walls on a loft). */
    public wallH: Record<Side, number>,
  ) {}

  fits(b: Box, z0: number, z1: number, clear = false): boolean {
    const B = this.box;
    if (b.x0 < B.x0 - EPS || b.y0 < B.y0 - EPS || b.x1 > B.x1 + EPS || b.y1 > B.y1 + EPS) return false;
    for (const o of this.occ) {
      if (clear && o.clear) continue;
      if (o.x1 <= b.x0 + EPS || b.x1 <= o.x0 + EPS || o.y1 <= b.y0 + EPS || b.y1 <= o.y0 + EPS) continue;
      if (o.z1 <= z0 + EPS || z1 <= o.z0 + EPS) continue;
      return false;
    }
    return true;
  }
  take(b: Box, z0: number, z1: number, clear = false, win = false) {
    this.occ.push({ ...b, z0, z1, clear, win });
  }
  fork(): Space {
    const s = new Space(this.level, this.box, this.ext, this.wallH);
    s.occ = [...this.occ];
    s.winSpots = [...this.winSpots];
    s.notMine = { ...this.notMine };
    return s;
  }
  adopt(s: Space) {
    this.occ = s.occ;
    this.winSpots = s.winSpots;
  }
}

class Draft {
  items: ItemSpec[] = [];
  doors: DoorSpec[] = [];
  windows: WinSpec[] = [];
  walls: WallSpec[] = [];
  rooms: RoomSpec[] = [];
  constructor(public f: Frame) {}

  get Xi() { return this.f.X - e; }
  get Yi() { return this.f.Y - e; }
  inside(): Box { return { x0: e, y0: e, x1: this.Xi, y1: this.Yi }; }
  extSides(b: Box): Record<Side, boolean> {
    return { top: Math.abs(b.y0 - e) < 1e-4, bottom: Math.abs(b.y1 - this.Yi) < 1e-4, left: Math.abs(b.x0 - e) < 1e-4, right: Math.abs(b.x1 - this.Xi) < 1e-4 };
  }

  /** Walls round a room box on every side that is not an outside wall; ends meet the neighbour's centre line. */
  cellWalls(level: number, b: Box, height?: number) {
    const ext = this.extSides(b);
    const h = t / 2;
    const lo = (v: number, isExt: boolean) => (isExt ? e / 2 : v - h);
    const hi = (v: number, isExt: boolean, max: number) => (isExt ? max - e / 2 : v + h);
    const X = this.f.X, Y = this.f.Y;
    if (!ext.top) this.walls.push({ level, a: { x: lo(b.x0, ext.left), y: b.y0 - h }, b: { x: hi(b.x1, ext.right, X), y: b.y0 - h }, th: t, height });
    if (!ext.bottom) this.walls.push({ level, a: { x: lo(b.x0, ext.left), y: b.y1 + h }, b: { x: hi(b.x1, ext.right, X), y: b.y1 + h }, th: t, height });
    if (!ext.left) this.walls.push({ level, a: { x: b.x0 - h, y: lo(b.y0, ext.top) }, b: { x: b.x0 - h, y: hi(b.y1, ext.bottom, Y) }, th: t, height });
    if (!ext.right) this.walls.push({ level, a: { x: b.x1 + h, y: lo(b.y0, ext.top) }, b: { x: b.x1 + h, y: hi(b.y1, ext.bottom, Y) }, th: t, height });
  }

  /** A door in the wall on side s of box b (on the wall's centre line), opening into b. */
  door(level: number, b: Box, s: Side, along: number, width: number, key: PieceKey, hingeToward?: 'lo' | 'hi', kind: Opening['kind'] = 'door', height = DOOR_H) {
    const ext = this.extSides(b)[s];
    const c = sideCoord(b, s) - inward(s) * ((ext ? e : t) / 2);
    const at = horizontal(s) ? { x: along, y: c } : { x: c, y: along };
    const into = horizontal(s) ? { x: along, y: c + inward(s) * 0.5 } : { x: c + inward(s) * 0.5, y: along };
    let hinge: Vec2 | undefined;
    if (hingeToward) {
      const ha = hingeToward === 'lo' ? along - width : along + width;
      hinge = horizontal(s) ? { x: ha, y: c } : { x: c, y: ha };
    }
    this.doors.push({ level, key, at, width, height, into, hinge, kind });
  }

  item(level: number, key: PieceKey, b: Box, rot: number, size: Size3, elev = 0, extra: Partial<ItemSpec> = {}) {
    this.items.push({ level, key, c: centre(b), rot, size, elev, ...extra });
  }
  room(level: number, name: string, kind: RoomKind, seed: Vec2) {
    this.rooms.push({ level, name, kind, seed });
  }
}

const fullH = (fp: Footprint): Record<Side, number> => ({ top: fp.ceiling, bottom: fp.ceiling, left: fp.ceiling, right: fp.ceiling });

// ------------------------------------------------------------------ doors and windows in a space
/** Keep pieces out of a door's swing and the space to walk through it, on the side facing this space. */
function keepDoor(sp: Space, s: Side, along: number, width: number, swingHere: boolean, wall: Box = sp.box, step = 0.95) {
  const depth = Math.max(swingHere ? width + 0.08 : 0, step);
  sp.take(against(wall, s, along, width + 0.24, depth), 0, 2.2, true, true);
}

/** Free stretches of an outside wall for a window: away from corners, doors, other windows and tall pieces. */
function windowSpans(sp: Space, s: Side, w: WinSize): [number, number][] {
  if (!sp.ext[s] || sp.wallH[s] < w.sill + w.h + 0.05) return [];
  let spans: [number, number][] = [[sideLo(sp.box, s) + 0.3, sideHi(sp.box, s) - 0.3]];
  const cut = (a: number, b: number) => {
    const out: [number, number][] = [];
    for (const [p, q] of spans) {
      if (b <= p || a >= q) out.push([p, q]);
      else {
        if (a > p) out.push([p, a]);
        if (b < q) out.push([b, q]);
      }
    }
    spans = out;
  };
  for (const [a, b] of sp.notMine[s] ?? []) cut(a - 0.3, b + 0.3);
  const band = strip(sp.box, s, sideLo(sp.box, s), sideHi(sp.box, s), 0, 0.45);
  for (const o of sp.occ) {
    if (o.clear && !o.win) continue;
    if (o.x1 <= band.x0 + EPS || band.x1 <= o.x0 + EPS || o.y1 <= band.y0 + EPS || band.y1 <= o.y0 + EPS) continue;
    if (!o.win && (o.z1 <= w.sill + 0.05 || o.z0 >= w.sill + w.h)) continue;
    cut(horizontal(s) ? o.x0 - 0.08 : o.y0 - 0.08, horizontal(s) ? o.x1 + 0.08 : o.y1 + 0.08);
  }
  return spans.filter(([a, b]) => b - a > 0);
}

function keepWindow(sp: Space, s: Side, along: number, w: WinSize, key: PieceKey) {
  sp.winSpots.push({ side: s, along, w, key });
  sp.take(against(sp.box, s, along, w.w + 0.1, 0.5), w.sill, w.sill + w.h, true, true);
}

/**
 * Keep the best spot for a window on the room's outside walls (before furniture): the longest free stretch. `want`
 * widens it (up to what the stretch holds), so one window can light the room.
 */
function reserveWindow(sp: Space, w: WinSize, key: PieceKey, want = w.w): boolean {
  let best: { s: Side; a: number; b: number } | null = null;
  for (const s of SIDES) {
    for (const [a, b] of windowSpans(sp, s, w)) {
      if (b - a < w.w + 0.02) continue;
      if (!best || b - a > best.b - best.a + 1e-6) best = { s, a, b };
    }
  }
  if (!best) return false;
  keepWindow(sp, best.s, (best.a + best.b) / 2, { ...w, w: r3(Math.max(w.w, Math.min(want, best.b - best.a - 0.02))) }, key);
  return true;
}

/** Glass counted for daylight (frames take the rest), as the checks count it. */
const GLASS = 0.8;
/** Daylight to aim for: a little over the code's 8% of the floor. */
const LIGHT = 0.09;
const glassOf = (sp: Space) => sp.winSpots.reduce((g, x) => g + x.w.w * x.w.h * GLASS, 0);
/** Floor of a space for its daylight: its box less the rooms set into it. */
function floorOf(sp: Space): number {
  const B = sp.box;
  let a = boxW(B) * boxD(B);
  for (const o of sp.occ) {
    if (o.clear || o.z1 < 9) continue;
    a -= Math.max(0, Math.min(o.x1, B.x1) - Math.max(o.x0, B.x0)) * Math.max(0, Math.min(o.y1, B.y1) - Math.max(o.y0, B.y0));
  }
  return Math.max(0, a);
}

/**
 * Windows: the kept spots, a few more along the free outside wall (about one per 2.4 m, up to `maxPerSide` a wall),
 * then more or wider ones until the glass reaches `target` m² where the walls allow.
 */
function placeWindows(d: Draft, sp: Space, w: WinSize, key: PieceKey, maxPerSide: number, target = 0) {
  if (maxPerSide > 0) {
    for (const s of SIDES) {
      if (!sp.ext[s]) continue;
      let have = sp.winSpots.filter((x) => x.side === s).length;
      for (const [a, b] of windowSpans(sp, s, w)) {
        const n = Math.min(maxPerSide - have, Math.max(b - a >= w.w + 0.1 ? 1 : 0, Math.floor((b - a + 0.6) / 2.4)));
        if (n <= 0 || b - a < w.w + 0.1) continue;
        const spots = Array.from({ length: n }, (_, i) => a + ((i + 0.5) * (b - a)) / n);
        for (const along of spots) keepWindow(sp, s, along, w, key);
        have += n;
      }
    }
  }
  for (let guard = 0; target > 0 && glassOf(sp) < target - 1e-6 && guard < 8; guard++) {
    let best: { s: Side; a: number; b: number } | null = null;
    for (const s of SIDES) {
      for (const [a, b] of windowSpans(sp, s, w)) if (b - a >= 0.63 && (!best || b - a > best.b - best.a)) best = { s, a, b };
    }
    if (!best) break;
    // As wide as the glass still needs (a narrower one where the wall is short).
    const need = (target - glassOf(sp)) / (GLASS * w.h);
    const width = Math.max(0.61, Math.min(best.b - best.a - 0.02, 1.83, Math.max(w.w, need + 0.02)));
    keepWindow(sp, best.s, (best.a + best.b) / 2, { ...w, w: r3(width) }, key);
  }
  for (const x of sp.winSpots) d.windows.push({ level: sp.level, key: x.key, side: x.side, along: x.along, width: x.w.w, height: x.w.h, sill: x.w.sill });
}

/** Best spot for a bw x bd box nearest the target, on a 5 cm grid. */
function search(sp: Space, bw: number, bd: number, target: Vec2, ok: (b: Box) => boolean, step = 0.05): Box | null {
  const B = sp.box;
  let best: Box | null = null, bestD = Infinity;
  const nx = Math.floor((B.x1 - B.x0 - bw) / step + 1e-6), ny = Math.floor((B.y1 - B.y0 - bd) / step + 1e-6);
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= ny; j++) {
      const b = { x0: B.x0 + i * step, y0: B.y0 + j * step, x1: B.x0 + i * step + bw, y1: B.y0 + j * step + bd };
      const c = centre(b);
      const dd = (c.x - target.x) ** 2 + (c.y - target.y) ** 2;
      if (dd >= bestD - 1e-12 || !ok(b)) continue;
      best = b;
      bestD = dd;
    }
  }
  return best;
}

// ------------------------------------------------------------------ bathroom
/**
 * A bathroom: a tub (or shower) across one end, the toilet beside it on a long wall, then the basin. Tries each wall
 * and end (the wall facing the door first) and keeps the first arrangement whose pieces and clear spaces all fit.
 */
function furnishBath(d: Draft, sp: Space, door: Side, accessible: boolean): boolean {
  const walls: Side[] = [opposite[door], ...(horizontal(door) ? (['left', 'right'] as Side[]) : (['top', 'bottom'] as Side[])), door];
  for (const F of walls) {
    for (const end of ['hi', 'lo'] as const) {
      const trial = sp.fork();
      const items: ItemSpec[] = [];
      if (bathAlong(trial, items, F, end, accessible)) {
        d.items.push(...items);
        sp.adopt(trial);
        return true;
      }
    }
  }
  return false;
}

function bathAlong(sp: Space, out: ItemSpec[], F: Side, end: 'lo' | 'hi', accessible: boolean): boolean {
  const b = sp.box;
  const Lf = sideLen(b, F), Df = depthFrom(b, F);
  const lo = sideLo(b, F), hi = sideHi(b, F);
  const E: Side = horizontal(F) ? (end === 'lo' ? 'left' : 'right') : end === 'lo' ? 'top' : 'bottom';
  const dir = end === 'lo' ? 1 : -1;
  const start = end === 'lo' ? lo : hi;
  const fC = sideCoord(b, F), fIn = inward(F);
  const put = (key: PieceKey, box: Box, rot: number, size: Size3, elev = 0) => {
    if (!sp.fits(box, elev, elev + size.h)) return false;
    out.push({ level: sp.level, key, c: centre(box), rot, size, elev });
    sp.take(box, elev, elev + size.h);
    return true;
  };
  const clear = (box: Box, z1 = 1.2) => {
    if (!sp.fits(box, 0, z1, true)) return false;
    sp.take(box, 0, z1, true);
    return true;
  };
  // Wet fixture against E, from F out across the room.
  let wetLen: number, wetDepth: number, key: PieceKey, front: number;
  if (accessible) {
    if (Df < 1.524) return false;
    [wetLen, wetDepth, key, front] = [1.524, 0.915, 'showerRollIn', 0.62];
  } else if (Df >= 1.524) {
    [wetLen, wetDepth, key, front] = [1.524, SIZE.tub.d, 'tub', 0.54];
  } else if (Df >= 1.3) {
    [wetLen, wetDepth, key, front] = [Df, 0.915, 'shower', 0.62];
  } else return false;
  const wet = against(b, E, fC + fIn * (wetLen / 2), wetLen, wetDepth);
  const wetSize = key === 'tub' ? SIZE.tub : { w: r3(wetLen), d: wetDepth, h: 2.03 };
  if (!put(key, wet, FACE_IN[E], wetSize)) return false;
  // Its clear space in front, past the toilet's depth (21 in for a tub, 24 in for a shower).
  if (!clear(strip(b, E, fC + fIn * (SIZE.toilet.d + 0.01), fC + fIn * wetLen, wetDepth, wetDepth + front))) return false;
  const toiletAt = (c: number) => {
    if (!put('toilet', against(b, F, c, SIZE.toilet.w, SIZE.toilet.d), FACE_IN[F], SIZE.toilet)) return false;
    // 15 in each side of its centre, 21 in in front (30 in wide).
    if (!clear(strip(b, F, c - 0.39, c - SIZE.toilet.w / 2, 0, SIZE.toilet.d), 0.8)) return false;
    if (!clear(strip(b, F, c + SIZE.toilet.w / 2, c + 0.39, 0, SIZE.toilet.d), 0.8)) return false;
    return clear(against(b, F, c, 0.78, 0.55, SIZE.toilet.d));
  };
  const basinAt = (c: number, size: Size3, k: PieceKey, elev: number) => {
    if (!put(k, against(b, F, c, size.w, size.d), FACE_IN[F], size, elev)) return false;
    if (!clear(against(b, F, c, size.w, 0.55, size.d))) return false;
    put('mirror', against(b, F, c, SIZE.mirror.w, SIZE.mirror.d), FACE_IN[F], SIZE.mirror, 1.07);
    return true;
  };
  if (accessible) {
    // Basin (wall-hung, knee space under it) by the shower; the toilet in the far corner 18 in off its side wall.
    const lav = SIZE.lavWall;
    const tC = (end === 'lo' ? hi : lo) - dir * 0.46;
    const lC = start + dir * (wetDepth + 0.08 + lav.w / 2);
    if (Math.abs(tC - lC) < 0.4 + lav.w / 2) return false;
    if (!toiletAt(tC) || !basinAt(lC, lav, 'lavWall', 0.71)) return false;
    // A 60 in turning circle, kept as a square of floor (knee space under the basin may share it).
    const turn = search(sp, 1.56, 1.56, centre(b), (bb) => sp.fits(bb, 0, 0.65, true));
    if (!turn) return false;
    sp.take(turn, 0, 0.65, true);
    return true;
  }
  const lav = Lf - wetDepth >= 2.05 ? SIZE.vanity : SIZE.vanitySmall;
  const tC = start + dir * (wetDepth + 0.43);
  const lC = tC + dir * (0.4 + lav.w / 2 + 0.02);
  if (Math.abs(lC - start) + lav.w / 2 > Lf - 0.02) return false;
  if (Df < SIZE.toilet.d + 0.56) return false;
  return toiletAt(tC) && basinAt(lC, lav, 'vanity', 0);
}

// ------------------------------------------------------------------ bedroom
const BEDS: { key: PieceKey; size: Size3 }[] = [
  { key: 'bedQueen', size: SIZE.bedQueen },
  { key: 'bedFull', size: SIZE.bedFull },
  { key: 'bedTwin', size: SIZE.bedTwin },
];

/** Bed with its headboard on a solid wall, walk space round it, nightstands, a wardrobe or dresser. */
function furnishBedroom(d: Draft, sp: Space, doorSides: Side[], opts: { accessible?: boolean; loft?: boolean; egress?: boolean } = {}): boolean {
  const b = sp.box;
  const win = opts.loft ? WIN.loft : WIN.bed;
  // The escape window's spot first, on the longest free outside wall.
  const light = LIGHT * boxW(b) * boxD(b);
  if (!reserveWindow(sp, win, 'windowCasement', Math.min(1.52, light / (GLASS * win.h))) && opts.egress !== false) return false;
  const sideGap = opts.accessible ? 0.92 : 0.6;
  const extCount = SIDES.filter((s) => sp.ext[s]).length;
  const score = (s: Side) => (doorSides.includes(s) ? 3 : 0) + (sp.ext[s] ? (extCount >= 2 ? 2 : 10) : 0) + (sp.winSpots.some((w) => w.side === s) ? 6 : 0);
  let placed = false;
  outer: for (const bed of BEDS) {
    for (const s of [...SIDES].sort((p, q) => score(p) - score(q))) {
      const len = sideLen(b, s);
      if (depthFrom(b, s) < bed.size.d + 0.6 || len < bed.size.w + sideGap) continue;
      const lo = sideLo(b, s), hi = sideHi(b, s), mid = (lo + hi) / 2;
      const cands = [mid];
      for (let k = 0.05; k < len / 2; k += 0.05) cands.push(mid - k, mid + k);
      for (const along of cands) {
        const bb = against(b, s, along, bed.size.w, bed.size.d);
        if (!sp.fits(bb, 0, bed.size.h)) continue;
        const foot = against(b, s, along, bed.size.w, 0.6, bed.size.d);
        if (!sp.fits(foot, 0, 1.2, true)) continue;
        const sA = strip(b, s, along - bed.size.w / 2 - sideGap, along - bed.size.w / 2, 0.45, bed.size.d);
        const sB = strip(b, s, along + bed.size.w / 2, along + bed.size.w / 2 + sideGap, 0.45, bed.size.d);
        const okA = sp.fits(sA, 0, 1.2, true), okB = sp.fits(sB, 0, 1.2, true);
        if (!okA && !okB) continue;
        d.item(sp.level, bed.key, bb, FACE_IN[s], bed.size);
        sp.take(bb, 0, bed.size.h);
        sp.take(foot, 0, 1.2, true);
        if (okA) sp.take(sA, 0, 1.2, true);
        if (okB) sp.take(sB, 0, 1.2, true);
        for (const sgn of [-1, 1]) {
          const nb = against(b, s, along + sgn * (bed.size.w / 2 + 0.03 + SIZE.nightstand.w / 2), SIZE.nightstand.w, SIZE.nightstand.d);
          if (!sp.fits(nb, 0, SIZE.nightstand.h)) continue;
          d.item(sp.level, 'nightstand', nb, FACE_IN[s], SIZE.nightstand);
          sp.take(nb, 0, SIZE.nightstand.h);
        }
        placed = true;
        break outer;
      }
    }
  }
  if (!placed) return false;
  // Storage: a wardrobe where it fits with room to open it, else a dresser.
  storage: for (const [key, size] of [['wardrobe', SIZE.wardrobe], ['dresser', SIZE.dresser]] as const) {
    for (const s of SIDES) {
      const lo = sideLo(b, s), hi = sideHi(b, s);
      for (let along = lo + size.w / 2 + 0.05; along <= hi - size.w / 2 - 0.05 + EPS; along += 0.05) {
        const bb = against(b, s, along, size.w, size.d);
        const front = against(b, s, along, size.w, 0.75, size.d);
        if (!sp.fits(bb, 0, size.h) || !sp.fits(front, 0, 1.2, true)) continue;
        d.item(sp.level, key, bb, FACE_IN[s], size);
        sp.take(bb, 0, size.h);
        sp.take(front, 0, 1.2, true);
        break storage;
      }
    }
  }
  placeWindows(d, sp, win, 'windowCasement', opts.loft ? 2 : 1, light);
  return true;
}

// ------------------------------------------------------------------ kitchen
type KPiece = { key: PieceKey; w: number; d: number; h: number; cab: boolean };
const kp = (key: PieceKey, wIn: number, d: number, h: number, cab = true): KPiece => ({ key, w: r3(wIn * IN), d, h, cab });
/** Straight runs, from the plumbing end. */
const TIERS: KPiece[][] = [
  [kp('counter', 12, K.d, K.h), kp('sink', 33, K.d, K.h), kp('dishwasher', 24, K.d, K.h, false), kp('counter', 24, K.d, K.h), kp('range', 30, K.rangeD, K.h, false), kp('counter', 18, K.d, K.h), kp('fridge', 30, K.fridgeD, K.fridgeH, false)],
  [kp('counter', 12, K.d, K.h), kp('sink', 33, K.d, K.h), kp('counter', 24, K.d, K.h), kp('range', 30, K.rangeD, K.h, false), kp('counter', 15, K.d, K.h), kp('fridge', 30, K.fridgeD, K.fridgeH, false)],
  [kp('sink', 24, K.d, K.h), kp('counter', 15, K.d, K.h), kp('range', 24, K.rangeD, K.h, false), kp('counter', 12, K.d, K.h), kp('fridgeSmall', 24, r3(28 * IN), 1.73, false)],
  [kp('sink', 24, K.d, K.h), kp('counter', 12, K.d, K.h), kp('range', 24, K.rangeD, K.h, false), kp('fridgeSmall', 24, r3(28 * IN), 1.73, false)],
];
const tierLen = (tier: KPiece[]) => tier.reduce((s, p) => s + p.w, 0);
const SHORTEST_KITCHEN = tierLen(TIERS[TIERS.length - 1]);

/** A straight run on wall s from `start` going `dir`, at most `room` long, with its 42 in aisle kept clear. */
function kitchenRun(d: Draft, sp0: Space, s: Side, start: number, dir: 1 | -1, room: number): boolean {
  for (const tier of TIERS) {
    const len = tierLen(tier);
    if (len > room + EPS) continue;
    const sp = sp0.fork();
    const mid = start + (dir * len) / 2;
    if (!sp.fits(against(sp.box, s, mid, len, K.fridgeD), 0, K.fridgeH)) continue;
    const aisle = against(sp.box, s, mid, len, 1.07, K.fridgeD);
    if (!sp.fits(aisle, 0, 1.2, true)) continue;
    const placed: { p: KPiece; along: number }[] = [];
    let pos = start;
    for (const p of tier) {
      placed.push({ p, along: pos + (dir * p.w) / 2 });
      pos += dir * p.w;
    }
    // A window over the sink on an outside wall (no wider than the sink, so it clears the hood).
    const sink = placed.find((x) => x.p.key === 'sink')!;
    const kw = { ...WIN.kitchen, w: Math.min(WIN.kitchen.w, sink.p.w) };
    let span: [number, number] | null = null;
    if (windowSpans(sp, s, kw).some(([a, b]) => a <= sink.along - kw.w / 2 && b >= sink.along + kw.w / 2)) {
      keepWindow(sp, s, sink.along, kw, 'windowCasement');
      span = [sink.along - kw.w / 2 - 0.05, sink.along + kw.w / 2 + 0.05];
    }
    const items: ItemSpec[] = [];
    const add = (key: PieceKey, bb: Box, size: Size3, elev = 0, win = false) => {
      items.push({ level: sp.level, key, c: centre(bb), rot: FACE_IN[s], size, elev });
      sp.take(bb, elev, elev + size.h, false, win);
    };
    for (const { p, along } of placed) {
      add(p.key, against(sp.box, s, along, p.w, p.d), { w: p.w, d: p.d, h: p.h }, 0, p.h > 1.2);
      if (p.key === 'range') add('hood', against(sp.box, s, along, p.w, r3(20 * IN)), { w: p.w, d: r3(20 * IN), h: 0.46 }, 1.6, true);
      else if (p.cab && !(span && along + p.w / 2 > span[0] && along - p.w / 2 < span[1])) {
        add('wallCab', against(sp.box, s, along, p.w, K.wallD), { w: p.w, d: K.wallD, h: K.wallH }, K.wallElev, true);
      }
    }
    sp.take(aisle, 0, 1.2, true);
    d.items.push(...items);
    sp0.adopt(sp);
    return true;
  }
  return false;
}

function placeKitchen(d: Draft, sp: Space, cands: [Side, number, 1 | -1, number][]): boolean {
  return cands.some(([s, start, dir, room]) => room >= SHORTEST_KITCHEN && kitchenRun(d, sp, s, start, dir, room));
}

// ------------------------------------------------------------------ living and dining
/** Sofa against a wall, coffee table and rug before it, an armchair and a lamp beside, art over it, media across. */
function placeLiving(d: Draft, sp: Space, target: Vec2): boolean {
  const b = sp.box;
  for (const [key, sofa] of [['sofa', SIZE.sofa], ['loveseat', SIZE.loveseat]] as const) {
    let best: { s: Side; along: number; dd: number } | null = null;
    for (const s of SIDES) {
      const lo = sideLo(b, s), hi = sideHi(b, s);
      for (let along = lo + sofa.w / 2 + 0.15; along <= hi - sofa.w / 2 - 0.15 + EPS; along += 0.05) {
        if (!sp.fits(against(b, s, along, sofa.w, sofa.d), 0, sofa.h)) continue;
        const tb = against(b, s, along, SIZE.coffeeTable.w, SIZE.coffeeTable.d, sofa.d + 0.42);
        if (!sp.fits(tb, 0, 0.5)) continue;
        if (!sp.fits(against(b, s, along, sofa.w, 0.42, sofa.d), 0, 1.2, true)) continue;
        if (!sp.fits(against(b, s, along, sofa.w, 0.75, sofa.d + 0.42 + SIZE.coffeeTable.d), 0, 1.2, true)) continue;
        const c = centre(tb);
        const dd = (c.x - target.x) ** 2 + (c.y - target.y) ** 2 + (sp.ext[s] ? 0 : 0.5);
        if (!best || dd < best.dd - 1e-9) best = { s, along, dd };
      }
    }
    if (!best) continue;
    const { s, along } = best;
    const sb = against(b, s, along, sofa.w, sofa.d);
    const tb = against(b, s, along, SIZE.coffeeTable.w, SIZE.coffeeTable.d, sofa.d + 0.42);
    const rw = Math.min(SIZE.rug.w, sofa.w + 0.4), rd = Math.min(SIZE.rug.d, sofa.d + 0.42 + SIZE.coffeeTable.d + 0.25);
    d.item(sp.level, 'rug', against(b, s, along, rw, rd, 0.3), FACE_IN[s], { w: r3(rw), d: r3(rd), h: SIZE.rug.h });
    d.item(sp.level, key, sb, FACE_IN[s], sofa);
    d.item(sp.level, 'coffeeTable', tb, FACE_IN[s], SIZE.coffeeTable);
    sp.take(sb, 0, sofa.h);
    sp.take(tb, 0, SIZE.coffeeTable.h);
    sp.take(against(b, s, along, sofa.w, 0.42, sofa.d), 0, 1.2, true);
    sp.take(against(b, s, along, sofa.w, 0.75, sofa.d + 0.42 + SIZE.coffeeTable.d), 0, 1.2, true);
    // Art over the sofa, lifted with a label in the blueprint.
    const ab = against(b, s, along, SIZE.art.w, SIZE.art.d);
    if (sp.fits(ab, 1.15, 1.15 + SIZE.art.h)) {
      d.item(sp.level, 'art', ab, FACE_IN[s], SIZE.art, 1.15, { label: 'KEY VISUAL ARTWORK', lift: true });
      sp.take(ab, 1.15, 1.15 + SIZE.art.h, false, true);
    }
    // An armchair at an end of the coffee table, turned to it.
    const tc = centre(tb);
    for (const sgn of [1, -1]) {
      const off = SIZE.coffeeTable.w / 2 + 0.3 + SIZE.armchair.d / 2;
      const cc = horizontal(s) ? { x: tc.x + sgn * off, y: tc.y } : { x: tc.x, y: tc.y + sgn * off };
      const hx = horizontal(s) ? SIZE.armchair.d / 2 : SIZE.armchair.w / 2;
      const hy = horizontal(s) ? SIZE.armchair.w / 2 : SIZE.armchair.d / 2;
      const cb = { x0: cc.x - hx, x1: cc.x + hx, y0: cc.y - hy, y1: cc.y + hy };
      if (!sp.fits(cb, 0, SIZE.armchair.h)) continue;
      const rot = horizontal(s) ? (sgn > 0 ? Math.PI / 2 : -Math.PI / 2) : sgn > 0 ? Math.PI : 0;
      d.item(sp.level, 'armchair', cb, rot, SIZE.armchair, 0, { accent: true });
      sp.take(cb, 0, SIZE.armchair.h);
      break;
    }
    for (const sgn of [-1, 1]) {
      const lb = against(b, s, along + sgn * (sofa.w / 2 + 0.06 + SIZE.floorLamp.w / 2), SIZE.floorLamp.w, SIZE.floorLamp.d, 0.05);
      if (!sp.fits(lb, 0, SIZE.floorLamp.h)) continue;
      d.item(sp.level, 'floorLamp', lb, FACE_IN[s], SIZE.floorLamp);
      sp.take(lb, 0, SIZE.floorLamp.h);
      break;
    }
    const os = opposite[s];
    const gap = Math.abs(sideCoord(b, os) - sideCoord(b, s));
    if (gap > 2.6 && gap < 5.5) {
      const mb = against(b, os, along, SIZE.media.w, SIZE.media.d);
      const mf = against(b, os, along, SIZE.media.w, 0.6, SIZE.media.d);
      if (sp.fits(mb, 0, SIZE.media.h) && sp.fits(mf, 0, 1.2, true)) {
        d.item(sp.level, 'media', mb, FACE_IN[os], SIZE.media);
        sp.take(mb, 0, SIZE.media.h);
        sp.take(mf, 0, 1.2, true);
      }
    }
    return true;
  }
  // Tight rooms: a loveseat and the space to walk past it.
  const sofa = SIZE.loveseat;
  let best: { s: Side; along: number; dd: number } | null = null;
  for (const s of SIDES) {
    const lo = sideLo(b, s), hi = sideHi(b, s);
    for (let along = lo + sofa.w / 2 + 0.1; along <= hi - sofa.w / 2 - 0.1 + EPS; along += 0.05) {
      const sb = against(b, s, along, sofa.w, sofa.d);
      if (!sp.fits(sb, 0, sofa.h) || !sp.fits(against(b, s, along, sofa.w, 0.75, sofa.d), 0, 1.2, true)) continue;
      const c = centre(sb);
      const dd = (c.x - target.x) ** 2 + (c.y - target.y) ** 2;
      if (!best || dd < best.dd - 1e-9) best = { s, along, dd };
    }
  }
  if (!best) return false;
  const sb = against(b, best.s, best.along, sofa.w, sofa.d);
  d.item(sp.level, 'loveseat', sb, FACE_IN[best.s], sofa);
  sp.take(sb, 0, sofa.h);
  sp.take(against(b, best.s, best.along, sofa.w, 0.75, sofa.d), 0, 1.2, true);
  return true;
}

/** A table with chairs on its long sides (four, or two at a bistro table) nearest the target, a lantern over it. */
function placeDining(d: Draft, sp: Space, target: Vec2, ceiling: number): boolean {
  const ch = SIZE.diningChair;
  for (const [key, table, perSide] of [['diningTable', SIZE.diningTable, 2], ['bistroTable', SIZE.bistroTable, 1]] as const) {
    for (const along of [true, false]) {
      const tw = along ? table.w : table.d, td = along ? table.d : table.w;
      // Chairs pulled out stand ~0.6 off the long sides; 0.3 of walk space round it all.
      const zW = along ? tw + 0.6 : td + 2 * 0.62 + 0.6, zD = along ? td + 2 * 0.62 + 0.6 : tw + 0.6;
      const chairsAt = (c: Vec2) => {
        const out: { b: Box; rot: number }[] = [];
        for (const sgn of [-1, 1]) {
          for (let i = 0; i < perSide; i++) {
            const offA = perSide === 1 ? 0 : (i === 0 ? -1 : 1) * (table.w / 4);
            const off = table.d / 2 + ch.d / 2 - 0.12;
            const cc = along ? { x: c.x + offA, y: c.y + sgn * off } : { x: c.x + sgn * off, y: c.y + offA };
            const b = along ? { x0: cc.x - ch.w / 2, x1: cc.x + ch.w / 2, y0: cc.y - ch.d / 2, y1: cc.y + ch.d / 2 } : { x0: cc.x - ch.d / 2, x1: cc.x + ch.d / 2, y0: cc.y - ch.w / 2, y1: cc.y + ch.w / 2 };
            out.push({ b, rot: along ? (sgn > 0 ? Math.PI : 0) : sgn > 0 ? Math.PI / 2 : -Math.PI / 2 });
          }
        }
        return out;
      };
      const tableAt = (c: Vec2): Box => ({ x0: c.x - (along ? tw : td) / 2, x1: c.x + (along ? tw : td) / 2, y0: c.y - (along ? td : tw) / 2, y1: c.y + (along ? td : tw) / 2 });
      const found = search(sp, zW, zD, target, (bb) => {
        if (!sp.fits(bb, 0, 1.2, true)) return false;
        const c = centre(bb);
        return sp.fits(tableAt(c), 0, table.h) && chairsAt(c).every((x) => sp.fits(x.b, 0, ch.h));
      });
      if (!found) continue;
      const c = centre(found);
      d.item(sp.level, key, tableAt(c), along ? 0 : Math.PI / 2, table);
      sp.take(found, 0, 1.2, true);
      sp.take(tableAt(c), 0, table.h);
      for (const x of chairsAt(c)) {
        d.item(sp.level, 'diningChair', x.b, x.rot, ch);
        sp.take(x.b, 0, ch.h);
      }
      const ph = SIZE.pendant.h;
      const elev = r3(Math.min(Math.max(table.h + 0.75, ceiling - 0.9), ceiling - ph - 0.05));
      const pb = { x0: c.x - SIZE.pendant.w / 2, x1: c.x + SIZE.pendant.w / 2, y0: c.y - SIZE.pendant.d / 2, y1: c.y + SIZE.pendant.d / 2 };
      d.item(sp.level, 'pendant', pb, 0, SIZE.pendant, elev, { label: 'PAPER LANTERN', lift: true });
      sp.take(pb, elev, elev + ph);
      return true;
    }
  }
  return false;
}

/** A potted tree in a free corner and the mini-split high on a wall. */
function placeExtras(d: Draft, sp: Space, ceiling: number, acSides: Side[]) {
  const b = sp.box;
  const p = SIZE.plant;
  for (const [cx, cy] of [[0, 1], [0, 0], [1, 1], [1, 0]]) {
    const x0 = cx === 0 ? b.x0 + 0.05 : b.x1 - 0.05 - p.w;
    const y0 = cy === 0 ? b.y0 + 0.05 : b.y1 - 0.05 - p.d;
    const pb = { x0, y0, x1: x0 + p.w, y1: y0 + p.d };
    if (!sp.fits(pb, 0, p.h)) continue;
    d.item(sp.level, 'plant', pb, 0, p, 0, { label: 'POTTED TREE', lift: true });
    sp.take(pb, 0, p.h);
    break;
  }
  const z0 = r3(Math.min(2.1, ceiling - SIZE.ac.h - 0.1));
  for (const s of acSides) {
    const lo = sideLo(b, s), hi = sideHi(b, s), mid = (lo + hi) / 2;
    for (let k = 0; k < (hi - lo) / 2; k += 0.1) {
      for (const along of [mid - k, mid + k]) {
        const ab = against(b, s, along, SIZE.ac.w, SIZE.ac.d);
        // Clear wall from head height up (never over a hood, wall cabinets or art) and not over a kept window.
        if (!sp.fits(ab, 1.2, z0 + SIZE.ac.h) || !sp.fits(against(b, s, along, SIZE.ac.w + 0.3, 0.8), 1.2, z0 + SIZE.ac.h)) continue;
        d.item(sp.level, 'ac', ab, FACE_IN[s], SIZE.ac, z0, { label: 'MINI-SPLIT', lift: true });
        sp.take(ab, z0, z0 + SIZE.ac.h, false, true);
        return;
      }
    }
  }
}

// ------------------------------------------------------------------ layouts
type Layout = { draft: Draft; footprint: Footprint } | { why: string };
const fail = (why: string): Layout => ({ why });

/** The front door: centred on the front wall, inside the open space's own stretch of it. */
function frontDoor(d: Draft, pub: Space, accessible: boolean, prefer?: number): boolean {
  const f = d.f;
  const side: Side = f.wide ? 'bottom' : 'left';
  const lo = sideLo(pub.box, side), hi = sideHi(pub.box, side);
  const blocked = pub.notMine[side] ?? [];
  const w = accessible ? ACC_DOOR_W : FRONT_W;
  const want = prefer ?? (f.wide ? f.X / 2 : f.Y / 2);
  const ok = (a: number) => a - w / 2 - 0.3 >= lo && a + w / 2 + 0.3 <= hi && !blocked.some(([p, q]) => a + w / 2 + 0.3 > p && a - w / 2 - 0.3 < q);
  let along: number | null = null;
  for (let k = 0; k <= hi - lo; k += 0.05) {
    if (ok(want - k)) {
      along = want - k;
      break;
    }
    if (ok(want + k)) {
      along = want + k;
      break;
    }
  }
  if (along === null) return false;
  // Hinged on the side with more wall, so it folds back against it.
  d.door(0, pub.box, side, along, w, 'doorFront', along - lo > hi - along ? 'hi' : 'lo');
  keepDoor(pub, side, along, w, true);
  return true;
}

interface SingleOpts {
  beds: 0 | 1 | 2;
  accessible?: boolean;
  /** Studio: a sleeping corner below the bath. */
  nook?: boolean;
  /** Two bedrooms: one at each end (the front one beside the entry on a narrow cottage). */
  ends?: boolean;
  /** The bath at the back of the bedroom wing (door onto the living space), not beside it. */
  wing?: boolean;
  /** Runs once the kitchen is in, before the sofa and table (the loft puts its ladder here). */
  hook?: (d: Draft, pub: Space) => boolean;
}

/** One level: bedrooms against the far end, the bath on the back wall beside them, the rest open living space. */
function layoutSingle(fp: Footprint, o: SingleOpts): Layout {
  const f = frameOf(fp);
  const d = new Draft(f);
  const acc = !!o.accessible;
  const Xc = f.X - 2 * e, Yc = f.Y - 2 * e;
  const bathX = acc ? 2.6 : 2.3; // along the back wall
  const bathY = acc ? 2.45 : 1.6; // out from it
  const doorW = acc ? ACC_DOOR_W : DOOR_W;
  const P = o.beds === 0 ? 0 : acc ? Math.min(3.8, Math.max(3.4, 0.4 * Xc)) : o.ends ? Math.min(3.4, Math.max(2.8, 0.32 * Xc)) : Math.min(3.6, Math.max(2.8, 0.38 * Xc));
  const pubX1 = o.beds === 0 ? d.Xi : d.Xi - P - t;
  const wing = !!o.wing && (o.beds === 1 || !!o.ends);
  if (pubX1 - e < (wing ? 3.2 : Math.max(bathX + 1.3, 3.2))) return fail('Not long enough for the living space beside the bedrooms.');
  if (Yc < bathY + 1.9) return fail('Not deep enough for a bathroom and a way past it.');
  const beds: Box[] = [];
  // A front bedroom (ends plan): the whole left end on a wide cottage, its back corner on a narrow one.
  let front: Box | null = null;
  const wingY = wing ? e + bathY + t : e;
  if (wing && d.Yi - wingY < 2.75) return fail('Not deep enough for the bath and a bedroom in the wing.');
  if (o.beds === 1) beds.push({ x0: d.Xi - P, y0: wingY, x1: d.Xi, y1: d.Yi });
  if (o.beds === 2 && o.ends) {
    const PA = Math.min(3.2, Math.max(f.wide ? 2.6 : 2.8, 0.28 * Xc));
    front = { x0: e, y0: e, x1: e + PA, y1: f.wide ? d.Yi : e + Math.min(3.2, Math.max(2.75, Yc - 1.75)) };
    if (!f.wide && d.Yi - front.y1 - t < 1.55) return fail('Not deep enough for a front bedroom beside the entry.');
    beds.push({ x0: d.Xi - P, y0: wingY, x1: d.Xi, y1: d.Yi });
  } else if (o.beds === 2) {
    const hA = (Yc - t) / 2;
    if (hA < 2.75) return fail('Not deep enough for two bedrooms side by side.');
    beds.push({ x0: d.Xi - P, y0: e, x1: d.Xi, y1: e + hA }, { x0: d.Xi - P, y0: e + hA + t, x1: d.Xi, y1: d.Yi });
  }
  const bath: Box = wing ? { x0: d.Xi - P, y0: e, x1: d.Xi, y1: e + bathY } : { x0: pubX1 - bathX, y0: e, x1: pubX1, y1: e + bathY };
  const kEnd = wing ? pubX1 : bath.x0 - t; // the back wall's free end, by the plumbing
  if (front && kEnd - front.x1 < (f.wide ? 0.5 : 0.4)) return fail('Not long enough for both bedrooms and the living space.');
  for (const bb of beds) d.cellWalls(0, bb);
  if (front) d.cellWalls(0, front);
  d.cellWalls(0, bath);
  const pubBox: Box = { x0: front && f.wide ? front.x1 + t : e, y0: e, x1: pubX1, y1: d.Yi };
  const pub = new Space(0, pubBox, d.extSides(pubBox), fullH(fp));
  if (!wing) pub.take({ x0: bath.x0 - t, y0: bath.y0, x1: bath.x1, y1: bath.y1 + t }, 0, 9, false, true);
  pub.notMine.top = wing ? [] : [[bath.x0 - t, bath.x1]];
  if (front && !f.wide) {
    pub.take({ x0: front.x0, y0: front.y0, x1: front.x1 + t, y1: front.y1 + t }, 0, 9, false, true);
    pub.notMine.top.push([front.x0, front.x1 + t]);
    pub.notMine.left = [[front.y0, front.y1 + t]];
  }
  // Studio: a sleeping corner below the bath, against the far end.
  const nook: Box | null = o.beds === 0 && o.nook ? { x0: Math.max(e + 2.0, pubX1 - 3.0), y0: bath.y1 + t, x1: pubX1, y1: d.Yi } : null;
  if (o.beds === 0) pub.notMine.right = [[bath.y0, bath.y1 + t], ...(nook ? ([[nook.y0, nook.y1]] as [number, number][]) : [])];
  if (nook) pub.notMine.bottom = [[nook.x0, nook.x1]];
  // Bath door: a pocket door on its open side, toward the living end.
  const bathDoorW = acc ? ACC_DOOR_W : POCKET_W;
  const bathSide: Side = wing ? 'left' : 'bottom';
  const bathDoorAt = wing ? bath.y1 - 0.12 - bathDoorW / 2 : bath.x0 + 0.12 + bathDoorW / 2;
  d.door(0, bath, bathSide, bathDoorAt, bathDoorW, 'doorPocket');
  if (wing) keepDoor(pub, 'right', bathDoorAt, bathDoorW, false);
  else keepDoor(pub, 'top', bathDoorAt, bathDoorW, false, { ...pubBox, y0: bath.y1 + t });
  // Bedroom doors on the partition, near the middle of the plan, hinged toward the corner.
  const bedDoors: number[] = [];
  for (const [i, bb] of beds.entries()) {
    const lo = (i === 0 ? Math.max(bb.y0, bath.y1 + t) : bb.y0) + 0.1;
    if (bb.y1 - 0.1 - lo < doorW) return fail('No room for the bedroom door beside the bathroom.');
    const at = lo + doorW / 2;
    bedDoors.push(at);
    d.door(0, bb, 'left', at, doorW, 'doorSwing', 'lo');
    keepDoor(pub, 'right', at, doorW, false);
  }
  // The front bedroom's door opens off the living space (on a narrow cottage, by the entry).
  let frontDoorAt = 0;
  const frontSide: Side = f.wide ? 'right' : 'bottom';
  if (front) {
    frontDoorAt = f.wide ? (front.y0 + front.y1) / 2 : front.x1 - 0.1 - doorW / 2;
    d.door(0, front, frontSide, frontDoorAt, doorW, 'doorSwing', f.wide ? 'lo' : 'hi');
    keepDoor(pub, opposite[frontSide], frontDoorAt, doorW, false, f.wide ? pubBox : { ...pubBox, y0: front.y1 + t });
  }
  // Two-ends plan on a wide cottage: the entry by the front bedroom, leaving the front wall's far part for the kitchen.
  if (!frontDoor(d, pub, acc, front && f.wide ? pubBox.x0 + 0.8 : undefined)) return fail('No room for the front door.');
  // Bath fixtures and its small window.
  const bsp = new Space(0, bath, d.extSides(bath), fullH(fp));
  keepDoor(bsp, bathSide, bathDoorAt, bathDoorW, false, bsp.box, 0.55);
  if (!furnishBath(d, bsp, bathSide, acc)) return fail('The bathroom is too small for its fixtures.');
  reserveWindow(bsp, WIN.bath, 'windowSmall');
  placeWindows(d, bsp, WIN.bath, 'windowSmall', 0);
  d.room(0, 'Bath', 'bath', centre(bath));
  for (const [i, bb] of beds.entries()) {
    const sp = new Space(0, bb, d.extSides(bb), fullH(fp));
    keepDoor(sp, 'left', bedDoors[i], doorW, true);
    if (!furnishBedroom(d, sp, ['left'], { accessible: acc })) return fail('A bedroom is too small for a bed.');
    d.room(0, beds.length > 1 || front ? `Bedroom ${i + 1}` : 'Bedroom', 'bedroom', centre(bb));
  }
  if (front) {
    const sp = new Space(0, front, d.extSides(front), fullH(fp));
    keepDoor(sp, frontSide, frontDoorAt, doorW, true);
    if (!furnishBedroom(d, sp, [frontSide], { accessible: acc })) return fail('The front bedroom is too small for a bed.');
    d.room(0, 'Bedroom 2', 'bedroom', centre(front));
  }
  const kx0 = front ? front.x1 + t : e;
  // Kitchen on the back wall beside the bath (plumbing shared), else the end wall, else the back wall to the corner.
  const kitchen: [Side, number, 1 | -1, number][] = [
    ['top', kEnd, -1, kEnd - kx0 - 0.9],
    ['left', e, 1, Yc - 1.3],
    ['top', kEnd, -1, kEnd - kx0],
    ['top', kx0, 1, kEnd - kx0 - 1.05],
    ['bottom', pubX1, -1, pubX1 - pubBox.x0 - 0.9],
    ['bottom', pubBox.x0, 1, pubX1 - pubBox.x0 - 0.9],
    ['right', bath.y1 + t + 0.05, 1, d.Yi - bath.y1 - t - 0.05],
  ];
  if (!placeKitchen(d, pub, kitchen)) return fail('No wall long enough for a kitchen.');
  if (o.hook && !o.hook(d, pub)) return fail('No clear spot for the loft ladder.');
  if (nook) {
    const nsp = new Space(0, nook, d.extSides(nook), fullH(fp));
    nsp.occ = pub.occ.filter((x) => x.x1 > nook.x0 && x.y1 > nook.y0);
    const n0 = d.items.length;
    if (!furnishBedroom(d, nsp, [], { egress: false })) return fail('No corner for the bed.');
    for (const it of d.items.slice(n0)) pub.take(itemBox(it), it.elev, it.elev + it.size.h);
    for (const x of nsp.occ) if (x.clear) pub.occ.push(x);
  }
  const target = f.wide ? { x: e + (pubX1 - e) * 0.3, y: d.Yi - 1.6 } : { x: e + 1.8, y: d.Yi - 1.6 };
  placeLiving(d, pub, target);
  placeDining(d, pub, { x: (kEnd + e) / 2, y: e + 2.3 }, fp.ceiling);
  placeExtras(d, pub, fp.ceiling, o.beds ? ['right', 'top', 'left'] : ['left', 'top', 'bottom']);
  placeWindows(d, pub, WIN.living, 'windowCasement', 2, LIGHT * floorOf(pub));
  const seed = { x: (pubBox.x0 + (nook ? nook.x0 : pubBox.x1)) / 2, y: d.Yi - 0.9 };
  d.room(0, o.beds === 0 ? 'Studio' : 'Living', o.beds === 0 ? 'studio' : 'living', seed);
  return { draft: d, footprint: fp };
}

/** AABB of a draft item (rotations are quarter turns). */
function itemBox(it: ItemSpec): Box {
  const a = Math.abs(normAngle(it.rot));
  const along = a < 0.1 || Math.abs(a - Math.PI) < 0.1;
  const hx = along ? it.size.w / 2 : it.size.d / 2, hy = along ? it.size.d / 2 : it.size.w / 2;
  return { x0: it.c.x - hx, x1: it.c.x + hx, y0: it.c.y - hy, y1: it.c.y + hy };
}

/**
 * Two stories: the open plan and a straight stair below; bedrooms (and the bath) along a hall upstairs. `bathDown`
 * puts the bath on the ground floor under the stair's top, so a narrow upper floor holds two bedrooms.
 */
function layoutTwoStory(fp: Footprint, beds: 1 | 2, bathDown = false): Layout {
  const f = frameOf(fp);
  const d = new Draft(f);
  const Xc = f.X - 2 * e;
  const f2f = fp.ceiling + fp.floorDepth;
  const risers = Math.ceil(f2f / 0.196 - 1e-9);
  const run = r3((risers - 1) * 0.254);
  const SW = 0.914; // stair width
  const sx0 = e + 0.95; // bottom landing before it
  const sx1 = sx0 + run;
  if (sx1 + 0.95 > d.Xi + EPS) return fail('Not long enough for a straight stair with landings.');
  const hallW = 1.0;
  const hall0 = e + SW + t; // past the guard rail
  const yb = hall0 + hallW + t;
  if (d.Yi - yb < 2.75) return fail('Not deep enough for rooms beside the upstairs hall.');
  const bathX = 1.75;
  const bedW = bathDown ? (Xc - (beds - 1) * t) / beds : (Xc - bathX - beds * t) / beds;
  const widths = [...Array(beds).fill(bedW), ...(bathDown ? [] : [bathX])];
  if (bedW < 2.3) return fail('Not long enough for the upstairs rooms.');
  const cells: Box[] = [];
  let x = e;
  for (const w of widths) {
    cells.push({ x0: x, y0: yb, x1: x + w, y1: d.Yi });
    x += w + t;
  }
  cells[cells.length - 1].x1 = d.Xi;
  for (const c of cells) d.cellWalls(1, c);
  // Guard rails round the stair opening upstairs (36 in).
  d.walls.push({ level: 1, a: { x: sx0 - t / 2, y: e + SW + t / 2 }, b: { x: sx1, y: e + SW + t / 2 }, th: t, height: 0.91 });
  d.walls.push({ level: 1, a: { x: sx0 - t / 2, y: e / 2 }, b: { x: sx0 - t / 2, y: e + SW + t / 2 }, th: t, height: 0.91 });
  // The stair; its front is the bottom step, facing the landing.
  const stairBox: Box = { x0: sx0, y0: e, x1: sx1, y1: e + SW };
  d.item(0, 'stair', stairBox, Math.PI / 2, { w: SW, d: run, h: r3(f2f) });
  const pubBox = d.inside();
  const pub = new Space(0, pubBox, d.extSides(pubBox), fullH(fp));
  pub.take(stairBox, 0, 9, false, true);
  pub.take({ x0: e, y0: e, x1: sx0, y1: e + SW + 0.3 }, 0, 2.2, true);
  pub.take({ x0: sx1, y0: e, x1: Math.min(d.Xi, sx1 + 0.6), y1: e + SW }, 0, 2.2, true);
  // Ground-floor bath at the far end, just below the stair.
  let bath: Box | null = null;
  if (bathDown) {
    bath = { x0: d.Xi - 1.7, y0: e + SW + t, x1: d.Xi, y1: e + SW + t + 2.5 };
    if (bath.y1 > d.Yi - 1.2 || bath.x0 - t < sx0 + 1.0) return fail('No room for a bath downstairs.');
    d.cellWalls(0, bath);
    pub.take({ x0: bath.x0 - t, y0: bath.y0 - t, x1: bath.x1, y1: bath.y1 + t }, 0, 9, false, true);
    pub.notMine.right = [[bath.y0 - t, bath.y1 + t]];
    const at = bath.y1 - 0.12 - POCKET_W / 2;
    d.door(0, bath, 'left', at, POCKET_W, 'doorPocket');
    keepDoor(pub, 'right', at, POCKET_W, false, { ...pubBox, x1: bath.x0 - t });
    const bsp = new Space(0, bath, d.extSides(bath), fullH(fp));
    keepDoor(bsp, 'left', at, POCKET_W, false, bsp.box, 0.55);
    if (!furnishBath(d, bsp, 'left', false)) return fail('The bath downstairs is too small for its fixtures.');
    reserveWindow(bsp, WIN.bath, 'windowSmall');
    placeWindows(d, bsp, WIN.bath, 'windowSmall', 0);
    d.room(0, 'Bath', 'bath', centre(bath));
  }
  if (!frontDoor(d, pub, false)) return fail('No room for the front door.');
  const below = e + SW + 0.35;
  const kitchen: [Side, number, 1 | -1, number][] = [
    ['right', below, 1, d.Yi - below - 0.95],
    ['left', below, 1, d.Yi - below - 0.95],
    ['right', below, 1, d.Yi - below],
    ['left', below, 1, d.Yi - below],
    ['bottom', bath ? bath.x0 - t : d.Xi, -1, (bath ? bath.x0 - t : d.Xi) - e - 0.9],
  ];
  if (!placeKitchen(d, pub, kitchen)) return fail('No wall long enough for a kitchen.');
  const target = f.wide ? { x: e + 2.0, y: d.Yi - 1.6 } : { x: e + 1.8, y: d.Yi - 1.6 };
  placeLiving(d, pub, target);
  placeDining(d, pub, { x: d.Xi - 2.0, y: f.Y / 2 }, fp.ceiling);
  placeExtras(d, pub, fp.ceiling, ['left', 'right', 'bottom']);
  placeWindows(d, pub, WIN.living, 'windowCasement', 2, LIGHT * floorOf(pub));
  d.room(0, 'Living', 'living', { x: (e + (bath ? bath.x0 : d.Xi)) / 2, y: d.Yi - 0.9 });
  for (const [i, c] of cells.entries()) {
    const sp = new Space(1, c, d.extSides(c), fullH(fp));
    if (!bathDown && i === cells.length - 1) {
      const at = c.x0 + 0.12 + POCKET_W / 2;
      d.door(1, c, 'top', at, POCKET_W, 'doorPocket');
      keepDoor(sp, 'top', at, POCKET_W, false, sp.box, 0.55);
      if (!furnishBath(d, sp, 'top', false)) return fail('The upstairs bath is too small for its fixtures.');
      reserveWindow(sp, WIN.bath, 'windowSmall');
      placeWindows(d, sp, WIN.bath, 'windowSmall', 0);
      d.room(1, 'Bath', 'bath', centre(c));
    } else {
      const last = i === cells.length - 1;
      const at = i === 0 && !last ? c.x1 - 0.1 - DOOR_W / 2 : c.x0 + 0.1 + DOOR_W / 2;
      d.door(1, c, 'top', at, DOOR_W, 'doorSwing', i === 0 && !last ? 'hi' : 'lo');
      keepDoor(sp, 'top', at, DOOR_W, true);
      if (!furnishBedroom(d, sp, ['top'])) return fail('An upstairs bedroom is too small for a bed.');
      d.room(1, beds > 1 ? `Bedroom ${i + 1}` : 'Bedroom', 'bedroom', centre(c));
    }
  }
  d.room(1, 'Hall', 'hall', { x: (e + sx1) / 2, y: hall0 + hallW / 2 });
  return { draft: d, footprint: fp };
}

/**
 * One level, bedrooms and the bath in a band along the back long wall (doors onto the living space below them).
 * Suits footprints too short for a bedroom wing at the end, and narrow ones.
 */
function layoutBand(fp: Footprint, beds: 1 | 2, accessible = false): Layout {
  const f = frameOf(fp);
  const d = new Draft(f);
  const acc = accessible;
  const Xc = f.X - 2 * e, Yc = f.Y - 2 * e;
  const Db = acc ? Math.min(3.6, Math.max(3.15, Yc * 0.5)) : Math.min(3.4, Math.max(2.9, Yc * 0.48));
  if (Yc - Db - t < (acc ? 2.4 : 2.4)) return fail('Not deep enough for rooms along the back and living space in front.');
  const bathW = acc ? 2.55 : 1.75;
  const doorW = acc ? ACC_DOOR_W : DOOR_W;
  const free = Xc - bathW - beds * t;
  const bedW = beds === 2 ? Math.min(3.6, free / 2) : Math.min(acc ? 3.9 : 3.6, free, Math.max(acc ? 3.3 : 2.8, 0.5 * free));
  if (bedW < (acc ? 2.95 : 2.45) || beds * bedW > free + EPS) return fail('Not long enough for the rooms along the back.');
  // From the far end: bedroom, bath, (bedroom).
  const cells: { box: Box; kind: 'bed' | 'bath' }[] = [];
  let x1 = d.Xi;
  const push = (w: number, kind: 'bed' | 'bath') => {
    cells.push({ box: { x0: x1 - w, y0: e, x1, y1: e + Db }, kind });
    x1 -= w + t;
  };
  push(bedW, 'bed');
  push(bathW, 'bath');
  if (beds === 2) push(bedW, 'bed');
  for (const c of cells) d.cellWalls(0, c.box);
  const pubBox = d.inside();
  const pub = new Space(0, pubBox, d.extSides(pubBox), fullH(fp));
  const band = { x0: Math.min(...cells.map((c) => c.box.x0)) - t, x1: d.Xi };
  pub.take({ x0: band.x0, y0: e, x1: band.x1, y1: e + Db + t }, 0, 9, false, true);
  pub.notMine.top = [[band.x0, band.x1]];
  pub.notMine.right = [[e, e + Db + t]];
  if (band.x0 <= e + 0.05) pub.notMine.left = [[e, e + Db + t]];
  const wall = { ...pubBox, y0: e + Db + t };
  // Doors on the band's front, next to the bath (bedrooms hinge toward their far corner).
  let bathSp: Space | null = null;
  const bedSpaces: { sp: Space; box: Box }[] = [];
  for (const c of cells) {
    const sp = new Space(0, c.box, d.extSides(c.box), fullH(fp));
    if (c.kind === 'bath') {
      const w = acc ? ACC_DOOR_W : POCKET_W;
      const at = c.box.x0 + 0.12 + w / 2;
      d.door(0, c.box, 'bottom', at, w, 'doorPocket');
      keepDoor(pub, 'top', at, w, false, wall);
      keepDoor(sp, 'bottom', at, w, false, sp.box, 0.55);
      bathSp = sp;
    } else {
      const nearBath = c.box.x0 > (cells.find((x) => x.kind === 'bath')!.box.x0) ? 'lo' : 'hi';
      const at = nearBath === 'lo' ? c.box.x0 + 0.1 + doorW / 2 : c.box.x1 - 0.1 - doorW / 2;
      d.door(0, c.box, 'bottom', at, doorW, 'doorSwing', nearBath);
      keepDoor(pub, 'top', at, doorW, false, wall);
      keepDoor(sp, 'bottom', at, doorW, true);
      bedSpaces.push({ sp, box: c.box });
    }
  }
  if (!frontDoor(d, pub, acc)) return fail('No room for the front door.');
  const bath = cells.find((c) => c.kind === 'bath')!.box;
  if (!bathSp || !furnishBath(d, bathSp, 'bottom', acc)) return fail('The bathroom is too small for its fixtures.');
  reserveWindow(bathSp, WIN.bath, 'windowSmall');
  placeWindows(d, bathSp, WIN.bath, 'windowSmall', 0);
  d.room(0, 'Bath', 'bath', centre(bath));
  for (const [i, b] of bedSpaces.entries()) {
    if (!furnishBedroom(d, b.sp, ['bottom'], { accessible: acc })) return fail('A bedroom is too small for a bed.');
    d.room(0, bedSpaces.length > 1 ? `Bedroom ${i + 1}` : 'Bedroom', 'bedroom', centre(b.box));
  }
  const y0 = e + Db + t + 0.05;
  const kitchen: [Side, number, 1 | -1, number][] = [
    ['top', band.x0, -1, band.x0 - e - 0.9],
    [f.wide ? 'left' : 'right', y0, 1, d.Yi - y0],
    [f.wide ? 'right' : 'left', y0, 1, d.Yi - y0],
    ['bottom', d.Xi, -1, Xc - 0.9],
    ['bottom', e, 1, Xc - 0.9],
    ['top', band.x0, -1, band.x0 - e],
  ];
  if (!placeKitchen(d, pub, kitchen)) return fail('No wall long enough for a kitchen.');
  const target = f.wide ? { x: e + Xc * 0.3, y: d.Yi - 1.5 } : { x: e + 1.8, y: d.Yi - 1.5 };
  placeLiving(d, pub, target);
  placeDining(d, pub, { x: (e + d.Xi) / 2, y: (y0 + d.Yi) / 2 }, fp.ceiling);
  placeExtras(d, pub, fp.ceiling, ['top', 'left', 'right']);
  placeWindows(d, pub, WIN.living, 'windowCasement', 2, LIGHT * floorOf(pub));
  d.room(0, 'Living', 'living', { x: f.X / 2, y: d.Yi - 0.9 });
  return { draft: d, footprint: fp };
}

/** 1.5 stories: open plan with the bath below, a sleeping loft at the far end up a ship ladder (loft <= 200 sq ft). */
function layoutLoft(fp0: Footprint): Layout {
  const f0 = frameOf(fp0);
  const span = f0.Y; // the ridge runs along the long side, so the slopes span the short one
  // Steep enough that at least half the loft's counted floor (5 ft up) has 7 ft (R305.1), and 40 degrees or more.
  const need = (Math.atan((2 * (CEIL7 - KNEE_M) - (FIVE - KNEE_M)) / Math.max(0.5, span / 2 - 0.3)) * 180) / Math.PI;
  const pitch = Math.min(55, Math.max(40, Math.ceil(need + 4)));
  const fp: Footprint = { ...fp0, stories: 1.5, ceiling: Math.min(fp0.ceiling, 2.44), roof: { ...fp0.roof, form: 'gable', ridgeAxis: f0.wide ? 'x' : 'y', pitchDeg: pitch } };
  const Xc = f0.X - 2 * e, Yc = f0.Y - 2 * e;
  if (Yc < 3.3) return fail('Too narrow for a sleeping loft under the roof.');
  const LP = Math.min(Math.max(2.6, 18.0 / Yc), 0.5 * Xc);
  if (LP < 2.4) return fail('Too short for a sleeping loft.');
  if (LP * Yc > 18.4) return fail('Too wide for a loft a ship ladder may serve (200 sq ft).');
  const f2f = fp.ceiling + fp.floorDepth;
  const lw = 0.61, lr = 1.6;
  let ladderY = 0;
  const loft: Box = { x0: f0.X - e - LP, y0: e, x1: f0.X - e, y1: f0.Y - e };
  const hook = (d: Draft, pub: Space): boolean => {
    const at = (y: number): Box => ({ x0: loft.x0 - t - lr, y0: y - lw / 2, x1: loft.x0 - t, y1: y + lw / 2 });
    for (let k = 0; k < Yc / 2; k += 0.05) {
      for (const y of [f0.Y / 2 + k, f0.Y / 2 - k]) {
        const lb = at(y);
        const approach: Box = { x0: lb.x0 - 0.9, y0: lb.y0 - 0.15, x1: lb.x0, y1: lb.y1 + 0.15 };
        if (!pub.fits(lb, 0, f2f) || !pub.fits(approach, 0, 2.0, true)) continue;
        d.item(0, 'ladder', lb, Math.PI / 2, { w: lw, d: lr, h: r3(f2f) });
        pub.take(lb, 0, f2f, false, true);
        pub.take(approach, 0, 2.0, true);
        ladderY = y;
        return true;
      }
    }
    return false;
  };
  const base = layoutSingle(fp, { beds: 0, nook: false, hook });
  if ('why' in base) return base;
  const d = base.draft;
  const main = d.rooms.find((r) => r.level === 0 && r.kind === 'studio');
  if (main) Object.assign(main, { name: 'Living', kind: 'living' as RoomKind });
  // The guard on the loft's open side, with the gap where the ladder lands.
  d.walls.push({ level: 1, a: { x: loft.x0 - t / 2, y: e / 2 }, b: { x: loft.x0 - t / 2, y: f0.Y - e / 2 }, th: t, height: 0.91 });
  d.door(1, loft, 'left', ladderY, 0.71, 'doorOpening', undefined, 'opening', 0.91);
  const sp = new Space(1, loft, d.extSides(loft), { top: KNEE_M, bottom: KNEE_M, left: 0.91, right: fp.ceiling });
  keepDoor(sp, 'left', ladderY, 0.71, false);
  if (!furnishBedroom(d, sp, ['left'], { loft: true })) return fail('The loft is too small for a bed.');
  d.room(1, 'Sleeping loft', 'bedroom', centre(loft));
  return { draft: d, footprint: fp };
}

// ------------------------------------------------------------------ draft → doc
function mergeWalls(specs: WallSpec[]): WallSpec[] {
  const keyOf = (w: WallSpec) => {
    const vert = Math.abs(w.a.x - w.b.x) < 1e-6;
    return `${w.level}|${vert ? 'v' : 'h'}|${(vert ? w.a.x : w.a.y).toFixed(4)}|${w.th}|${w.height ?? ''}`;
  };
  const groups = new Map<string, WallSpec[]>();
  for (const w of specs) groups.set(keyOf(w), [...(groups.get(keyOf(w)) ?? []), w]);
  const out: WallSpec[] = [];
  for (const list of groups.values()) {
    const vert = Math.abs(list[0].a.x - list[0].b.x) < 1e-6;
    const iv = list.map((w) => (vert ? [Math.min(w.a.y, w.b.y), Math.max(w.a.y, w.b.y)] : [Math.min(w.a.x, w.b.x), Math.max(w.a.x, w.b.x)]) as [number, number]).sort((p, q) => p[0] - q[0]);
    const merged: [number, number][] = [];
    for (const [p, q] of iv) {
      const last = merged[merged.length - 1];
      if (last && p <= last[1] + 1e-6) last[1] = Math.max(last[1], q);
      else merged.push([p, q]);
    }
    const c = vert ? list[0].a.x : list[0].a.y;
    for (const [p, q] of merged) out.push({ ...list[0], a: vert ? { x: c, y: p } : { x: p, y: c }, b: vert ? { x: c, y: q } : { x: q, y: c } });
  }
  return out;
}

function resolver(catalog: CatalogLike): (key: PieceKey) => CatalogId | null {
  const look = lookupOf(catalog);
  const has = !!catalog && !(Array.isArray(catalog) && catalog.length === 0);
  return (key) => {
    const ids = TEMPLATE_IDS[key] as readonly CatalogId[];
    if (!has) return ids[0];
    return ids.find((id) => !!look(id)) ?? (OPENING_KEYS.has(key) ? ids[0] : null);
  };
}

const rp = (p: Vec2): Vec2 => ({ x: r3(p.x), y: r3(p.y) });

function emit(base: DesignDoc, draft: Draft, fp: Footprint, catalog: CatalogLike): DesignDoc {
  const f = draft.f;
  const idOf = resolver(catalog);
  const h = e / 2;
  const { w, d } = fp;
  const corners = [{ x: h, y: h }, { x: w - h, y: h }, { x: w - h, y: d - h }, { x: h, y: d - h }];
  const PLAN_SIDES: Side[] = ['top', 'right', 'bottom', 'left'];
  const walls: Wall[] = [];
  const extId = new Map<string, Id>();
  for (let level = 0; level < levelCount(fp); level++) {
    corners.forEach((a, i) => {
      const side = PLAN_SIDES[i];
      // A loft's outside walls under the eaves are knee walls; the gable ends rise to the roof.
      const eave = fp.roof.ridgeAxis === 'x' ? horizontal(side) : !horizontal(side);
      const height = fp.stories === 1.5 && level === 1 && eave ? KNEE_M : undefined;
      const wall: Wall = { id: newId('w'), level, a, b: corners[(i + 1) % 4], thickness: EXT_WALL, kind: 'exterior', ...(height ? { height } : {}) };
      walls.push(wall);
      extId.set(`${level}|${side}`, wall.id);
    });
  }
  for (const ws of mergeWalls(draft.walls)) {
    walls.push({ id: newId('w'), level: ws.level, a: rp(toPlan(f, ws.a)), b: rp(toPlan(f, ws.b)), thickness: ws.th, kind: 'interior', ...(ws.height ? { height: ws.height } : {}) });
  }
  const along = (wl: Wall, p: Vec2) => {
    const u = wallDir(wl);
    return (p.x - wl.a.x) * u.x + (p.y - wl.a.y) * u.y;
  };
  const wallThrough = (level: number, p: Vec2): Wall | undefined =>
    walls.find((wl) => {
      if (wl.level !== level) return false;
      const u = wallDir(wl);
      const L = Math.hypot(wl.b.x - wl.a.x, wl.b.y - wl.a.y);
      const tt = along(wl, p);
      return Math.abs((p.x - wl.a.x) * -u.y + (p.y - wl.a.y) * u.x) < 2e-3 && tt > -1e-3 && tt < L + 1e-3;
    });
  const openings: Opening[] = [];
  for (const ds of draft.doors) {
    const at = toPlan(f, ds.at);
    const wl = wallThrough(ds.level, at);
    if (!wl) continue;
    const tt = along(wl, at);
    const n = wallLeft(wl);
    const into = toPlan(f, ds.into);
    const o: Opening = { id: newId('o'), wallId: wl.id, kind: ds.kind, type: idOf(ds.key)!, t: r3(tt), width: ds.width, height: ds.height, sill: 0 };
    if (ds.kind === 'door') {
      o.swingLeft = (into.x - at.x) * n.x + (into.y - at.y) * n.y > 0;
      o.hinge = ds.hinge ? (along(wl, toPlan(f, ds.hinge)) < tt ? 'a' : 'b') : 'a';
    }
    openings.push(o);
  }
  for (const ws of draft.windows) {
    const wl = walls.find((x) => x.id === extId.get(`${ws.level}|${planSide(f, ws.side)}`));
    if (!wl) continue;
    const c = ws.side === 'top' ? { x: ws.along, y: h } : ws.side === 'bottom' ? { x: ws.along, y: f.Y - h } : ws.side === 'left' ? { x: h, y: ws.along } : { x: f.X - h, y: ws.along };
    openings.push({ id: newId('o'), wallId: wl.id, kind: 'window', type: idOf(ws.key)!, t: r3(along(wl, toPlan(f, c))), width: ws.width, height: ws.height, sill: ws.sill });
  }
  const items: Item[] = [];
  for (const s of draft.items) {
    const type = idOf(s.key);
    if (!type) continue;
    const it: Item = { id: newId('i'), type, level: s.level, pos: rp(toPlan(f, s.c)), rot: r3(rotToPlan(f, s.rot)), size: s.size, elev: r3(s.elev) };
    if (s.label) it.label = s.label;
    if (s.lift) it.lift = true;
    if (s.accent) it.accent = true;
    items.push(it);
  }
  const rooms: Room[] = draft.rooms.map((r) => ({ id: newId('r'), level: r.level, name: r.name, kind: r.kind, seed: rp(toPlan(f, r.seed)) }));
  return { ...base, footprint: fp, walls, openings, items, rooms };
}

// ------------------------------------------------------------------ entry points
/** The ways each template may be laid out, best first. */
function variants(id: TemplateId, fp: Footprint): (() => Layout)[] {
  const one: Footprint = { ...fp, stories: 1 };
  switch (id) {
    case 'studio':
      return [() => layoutSingle(one, { beds: 0, nook: true })];
    case 'one-bed':
      return fp.stories === 2
        ? [() => layoutTwoStory(fp, 1), () => layoutTwoStory(fp, 1, true)]
        : [() => layoutSingle(one, { beds: 1 }), () => layoutBand(one, 1), () => layoutSingle(one, { beds: 1, wing: true })];
    case 'two-bed':
      return fp.stories === 2
        ? [() => layoutTwoStory(fp, 2), () => layoutTwoStory(fp, 2, true)]
        : [
            () => layoutSingle(one, { beds: 2 }),
            () => layoutBand(one, 2),
            () => layoutSingle(one, { beds: 2, ends: true }),
            () => layoutSingle(one, { beds: 2, ends: true, wing: true }),
          ];
    case 'accessible-one-bed':
      return [() => layoutSingle(one, { beds: 1, accessible: true }), () => layoutBand(one, 1, true), () => layoutSingle(one, { beds: 1, accessible: true, wing: true })];
    case 'loft':
      return [() => layoutLoft(fp)];
  }
}

const memo = new Map<string, Layout>();

/**
 * The first variant that lays out and passes the checks with no errors (the fewest warnings if none is clean). Each
 * layout is checked as built, so a template never hands back a plan the checks would flag.
 */
function layoutFor(id: TemplateId, fp: Footprint): Layout {
  if (fp.w * fp.d < 18) return fail('Under about 200 sq ft: too small for a home with a bath and kitchen.');
  if (Math.min(fp.w, fp.d) < 3.5) return fail('Under about 11.5 ft wide: too narrow for rooms and a way past them.');
  const key = `${id}|${fp.w}|${fp.d}|${fp.stories}|${fp.ceiling}|${fp.floorDepth}|${fp.roof.form}|${fp.roof.pitchDeg}|${fp.roof.ridgeAxis}`;
  const hit = memo.get(key);
  if (hit) return hit;
  const accessible = !!TEMPLATES.find((x) => x.id === id)?.accessible;
  let why: string | null = null;
  let fallback: { l: Layout; warns: number } | null = null;
  let out: Layout | null = null;
  for (const v of variants(id, fp)) {
    let l: Layout;
    try {
      l = v();
    } catch {
      l = fail('The rooms do not fit this footprint.');
    }
    if ('why' in l) {
      why ??= l.why;
      continue;
    }
    // The layout is judged on its own: the lot's limits are about the shell, and the doc still shows them.
    const bare: Footprint = { ...l.footprint, limits: undefined };
    const checks = runChecks(emit(blankDoc(bare), l.draft, bare, null), null, { accessible });
    if (checks.some((c) => c.severity === 'error')) {
      why ??= 'The rooms do not fit this footprint.';
      continue;
    }
    const warns = checks.filter((c) => c.severity === 'warn').length;
    if (!warns) {
      out = l;
      break;
    }
    if (!fallback || warns < fallback.warns) fallback = { l, warns };
  }
  const res = out ?? fallback?.l ?? fail(why ?? 'The rooms do not fit this footprint.');
  if (memo.size > 200) memo.clear();
  memo.set(key, res);
  return res;
}

/** Each variant's outcome for a template (for tests and debugging): its failure, or its check counts. */
export function templateTrace(id: TemplateId, fp: Footprint): { why?: string; errors?: string[]; warns?: string[] }[] {
  const accessible = !!TEMPLATES.find((x) => x.id === id)?.accessible;
  return variants(id, fp).map((v) => {
    const l = v();
    if ('why' in l) return { why: l.why };
    const bare: Footprint = { ...l.footprint, limits: undefined };
    const checks = runChecks(emit(blankDoc(bare), l.draft, bare, null), null, { accessible });
    return { errors: checks.filter((c) => c.severity === 'error').map((c) => c.text), warns: checks.filter((c) => c.severity === 'warn').map((c) => c.text) };
  });
}

/** Does the template lay out on this footprint? With the reason when it does not. */
export function templateFits(id: TemplateId, fp: Footprint): { ok: true } | { ok: false; why: string } {
  const l = layoutFor(id, fp);
  return 'why' in l ? { ok: false, why: l.why } : { ok: true };
}

/** The templates that lay out on this footprint. */
export const templatesFor = (fp: Footprint): TemplateInfo[] => TEMPLATES.filter((x) => templateFits(x.id, fp).ok);

export interface TemplateOptions {
  catalog?: CatalogLike;
  name?: string;
}

/**
 * The doc laid out as the template: walls, doors, windows, rooms and furniture replaced; limits, finishes and meta
 * kept. The footprint keeps its size; the template may set its stories (studio and accessible: 1; loft: 1.5 with its
 * ceiling, ridge along the long side and a pitch for loft headroom). Null when it does not fit (templateFits says why).
 */
export function applyTemplate(doc: DesignDoc, id: TemplateId, opts: TemplateOptions = {}): DesignDoc | null {
  const l = layoutFor(id, doc.footprint);
  if ('why' in l) return null;
  const fp: Footprint = { ...l.footprint, ...(doc.footprint.limits ? { limits: doc.footprint.limits } : {}) };
  const out = emit(doc, l.draft, fp, opts.catalog);
  return { ...out, name: opts.name ?? doc.name, meta: { ...doc.meta, source: doc.meta.source === 'blank' ? 'template' : doc.meta.source, updatedAt: new Date().toISOString() } };
}

/** A new doc for a footprint (w x d metres; other footprint fields optional) laid out as the template. */
export function buildTemplate(id: TemplateId, fp: Partial<Footprint> & { w: number; d: number }, opts: TemplateOptions = {}): DesignDoc | null {
  const info = TEMPLATES.find((x) => x.id === id);
  const base = blankDoc(fp, opts.name ?? info?.name ?? 'My cottage');
  return applyTemplate({ ...base, meta: { ...base.meta, source: 'template' } }, id, opts);
}

/** The template a cottage of this size and story count starts as. */
export function pickTemplate(fp: Footprint): TemplateId {
  const area = fp.w * fp.d * (fp.stories === 2 ? 2 : 1);
  const order: TemplateId[] = area >= 60 ? ['two-bed', 'one-bed', 'studio'] : area >= 36 ? ['one-bed', 'studio'] : ['studio', 'one-bed'];
  return order.find((id) => templateFits(id, fp).ok) ?? 'studio';
}
