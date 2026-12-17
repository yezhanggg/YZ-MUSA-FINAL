// Live checks for a design: the IRC 2021 rules a backyard cottage plan can break, the furniture fitting the rooms, and
// the lot's own size limits. `runChecks(doc, catalog)` returns plain Check rows (contracts.ts) for the status bar and
// the plan markers: errors are code or lot rules the plan breaks, warnings are things that will not work in the room
// (a bed in a door's swing), info rows are reminders. Pure and fast (a few ms for a furnished cottage; the wall grid is
// cached, so moving furniture only re-runs the item checks).
//
// Rules covered (IRC 2021 unless named):
//   R304.1 habitable room >= 70 sq ft · R304.2 >= 7 ft in any horizontal dimension (kitchens exempt)
//   R305.1 ceiling >= 7 ft; a loft room needs half its counted floor (>= 5 ft headroom) at 7 ft
//   R310.1/R310.2 an escape opening in every bedroom: net clear >= 5.7 sq ft (5.0 on the ground floor), >= 20 in wide,
//     >= 24 in high, sill <= 44 in; an outside door also counts
//   R311.2 an egress door to the outside >= 32 in clear, >= 78 in high · R311.6 hallways >= 36 in
//   R311.7 a stair to an upper level, >= 36 in wide · R311.7.12 a ship ladder only for a loft <= 200 sq ft, >= 20 in
//   R307.1 toilet centre >= 15 in from walls and fixtures each side, 21 in clear in front; 21 in in front of a lavatory
//     and a tub; 24 in in front of a shower · P2708.1 shower >= 30 x 30 in
//   R306 a toilet, a lavatory, a tub or shower and a kitchen sink · R303.1 glass >= 8% and opening >= 4% of the floor
//     (info: electric light and a fan are allowed instead) · R303.3 bath fan · R314/R315 smoke and CO alarms (info)
//   Kitchen work aisles: 42 in (NKBA guideline), 36 in the least
//   Geometry: items over each other or in walls, items outside the walls, door swings that hit furniture or walls,
//   windows behind tall furniture, openings off their wall or over each other, pieces on a level that is not there
//   Lot: floor area, footprint and height against footprint.limits (rules/lotLink.ts fills them)
//   Accessible option: every door >= 32 in clear, a 60 in turning circle in the bath and the kitchen, a roll-in shower
import type { CatalogItem, Check, Severity } from '../contracts';
import type { DesignDoc, Id, Item, Opening, Room, RoomKind, Vec2, Wall } from '../model';
import { EXT_WALL } from '../model';
import { add, gapAlong, itemPoly, mul, overlaps, sectorPoly, sub, v, wallAt, wallDir, wallLeft, wallLen, wallPoly } from './geom';
import { OUTSIDE, clearestPoint, labelAt, levelPlan, openingSides, wideArea, type LevelPlan, type OpeningSides } from './rooms';
import { KITCHEN_WORK, doorClear, doorOp, isFlat, itemRole, lookupOf, mayOverlap, swings, windowClear, type CatalogLike, type DoorOp, type Lookup, type Role } from './roles';
import { CEILING_MIN_M, COUNTS_ABOVE_M, floorAreaM2, headroomAt, isLoft, levelCount, ridgeM } from './shell';

export interface CheckOptions {
  /** Also check the accessible-unit rules (wider doors, turning circles, roll-in shower). */
  accessible?: boolean;
}

// ------------------------------------------------------------------ numbers (metres)
const IN = 0.0254;
const SQFT = 0.09290304;
export const LIMITS = {
  roomArea: 70 * SQFT,
  roomDim: 84 * IN,
  ceiling: CEILING_MIN_M,
  egressArea: 5.7 * SQFT,
  egressAreaGrade: 5.0 * SQFT,
  egressW: 20 * IN,
  egressH: 24 * IN,
  egressSill: 44 * IN,
  egressDoor: 32 * IN,
  egressDoorH: 78 * IN,
  hall: 36 * IN,
  stair: 36 * IN,
  ladder: 20 * IN,
  ladderLoft: 200 * SQFT,
  toiletSide: 15 * IN,
  toiletFront: 21 * IN,
  lavFront: 21 * IN,
  tubFront: 21 * IN,
  showerFront: 24 * IN,
  showerMin: 30 * IN,
  aisle: 42 * IN,
  aisleMin: 36 * IN,
  turning: 60 * IN,
  rollIn: { w: 60 * IN, d: 30 * IN },
  glass: 0.08,
  vent: 0.04,
} as const;

const HABITABLE: ReadonlySet<RoomKind> = new Set(['living', 'dining', 'bedroom', 'office', 'studio']);
/** Rooms R305.1 sets a ceiling for. */
const CEILINGED: ReadonlySet<RoomKind> = new Set(['living', 'dining', 'bedroom', 'office', 'studio', 'kitchen', 'bath', 'hall', 'laundry']);
const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warn: 1, info: 2 };

// ------------------------------------------------------------------ words
const inchText = (m: number) => `${Math.round(m / IN)} in`;
export function ftInText(m: number): string {
  const total = Math.round(m / IN);
  const ft = Math.floor(total / 12), inch = total % 12;
  return inch ? `${ft} ft ${inch} in` : `${ft} ft`;
}
const sqftText = (m2: number) => `${Math.round(m2 / SQFT).toLocaleString('en-US')} sq ft`;
const pctText = (x: number) => `${Math.round(x * 100)}%`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const KIND_WORD: Record<RoomKind, string> = {
  living: 'living room', kitchen: 'kitchen', dining: 'dining room', bedroom: 'bedroom', bath: 'bathroom', laundry: 'laundry',
  closet: 'closet', hall: 'hall', office: 'office', studio: 'studio', other: 'room',
};
const KIND_ART: Record<Opening['kind'], string> = { door: 'A door', window: 'A window', opening: 'An opening' };
const roomWord = (r: Room) => (r.name?.trim() ? r.name.trim() : cap(KIND_WORD[r.kind]));
function itemWord(it: Item, cat: CatalogItem | undefined): string {
  if (it.label?.trim()) return cap(it.label.trim().toLowerCase());
  if (cat?.name) return cat.name;
  const parts = it.type.split(/[._-]/).filter(Boolean);
  return cap(parts.length > 1 ? `${parts.slice(1).join(' ')} ${parts[0]}` : parts.join(' '));
}

// ------------------------------------------------------------------ the doc, read once
interface PItem {
  it: Item;
  cat: CatalogItem | undefined;
  role: Role;
  poly: Vec2[];
  /** Footprint grown by nothing, for clearance obstacles. */
  top: number;
  flat: boolean;
  name: string;
}
interface POpening {
  o: Opening;
  cat: CatalogItem | undefined;
  wall: Wall;
  sides: OpeningSides | null;
  exterior: boolean;
  op: DoorOp | null;
}
interface Ctx {
  doc: DesignDoc;
  look: Lookup;
  levels: number;
  plans: LevelPlan[];
  items: PItem[][];
  openings: POpening[][];
  /** Solid wall pieces per level (doorways cut out), as polygons. */
  solids: { wall: Wall; poly: Vec2[] }[][];
  out: Check[];
}

function push(ctx: Ctx, severity: Severity, code: string, text: string, ref: string | undefined, ids: Id[], at?: Vec2) {
  const id = `${code}:${ids.join('+') || 'doc'}`;
  // One row per rule and piece set.
  if (ctx.out.some((c) => c.id === id)) return;
  ctx.out.push({ id, severity, text, ...(ref ? { ref } : {}), ids, ...(at ? { at: { x: round(at.x), y: round(at.y) } } : {}) });
}
const round = (x: number) => Math.round(x * 1000) / 1000;

function readDoc(doc: DesignDoc, catalog: CatalogLike): Ctx {
  const look = lookupOf(catalog);
  const levels = levelCount(doc.footprint);
  const plans: LevelPlan[] = [];
  const items: PItem[][] = [];
  const openings: POpening[][] = [];
  const solids: { wall: Wall; poly: Vec2[] }[][] = [];
  const wallById = new Map(doc.walls.map((w) => [w.id, w]));
  for (let l = 0; l < levels; l++) {
    plans.push(levelPlan(doc, l));
    items.push([]);
    openings.push([]);
    solids.push([]);
  }
  for (const it of doc.items) {
    if (it.level < 0 || it.level >= levels) continue;
    const cat = look(it.type);
    const role = itemRole(it, look);
    items[it.level].push({ it, cat, role, poly: itemPoly(it), top: it.elev + it.size.h, flat: isFlat(it, role), name: itemWord(it, cat) });
  }
  for (const o of doc.openings) {
    const wall = wallById.get(o.wallId);
    if (!wall || wall.level < 0 || wall.level >= levels) continue;
    const cat = look(o.type);
    const sides = openingSides(doc, plans[wall.level], o);
    const exterior = wall.kind === 'exterior' || (!!sides && (sides.left === OUTSIDE || sides.right === OUTSIDE));
    openings[wall.level].push({ o, cat, wall, sides, exterior, op: o.kind === 'window' ? null : doorOp(o, exterior, cat) });
  }
  // Solid wall: the wall less its doorways (windows keep the wall below them).
  for (let l = 0; l < levels; l++) {
    for (const w of plans[l].walls) {
      const L = wallLen(w);
      const cuts = openings[l]
        .filter((p) => p.wall.id === w.id && p.o.kind !== 'window')
        .map((p) => [Math.max(0, p.o.t - p.o.width / 2), Math.min(L, p.o.t + p.o.width / 2)] as [number, number])
        .sort((a, b) => a[0] - b[0]);
      let s = 0;
      for (const [c0, c1] of cuts) {
        if (c0 - s > 0.02) solids[l].push({ wall: w, poly: wallPoly(w, s, c0) });
        s = Math.max(s, c1);
      }
      if (L - s > 0.02) solids[l].push({ wall: w, poly: wallPoly(w, s, L) });
    }
  }
  return { doc, look, levels, plans, items, openings, solids, out: [] };
}

// ------------------------------------------------------------------ the lot
function lotChecks(ctx: Ctx) {
  const fp = ctx.doc.footprint;
  const lim = fp.limits;
  if (!lim) return;
  const mid = v(fp.w / 2, fp.d / 2);
  const area = floorAreaM2(fp);
  if (lim.maxAreaM2 && area > lim.maxAreaM2 + 0.05) {
    push(ctx, 'error', 'lot.area', `Floor area is ${sqftText(area)}. The lot allows ${sqftText(lim.maxAreaM2)}.`, 'Lot rules: size cap', [], mid);
  }
  if (lim.minAreaM2 && area < lim.minAreaM2 - 0.05) {
    push(ctx, 'error', 'lot.minArea', `Floor area is ${sqftText(area)}. The town asks for at least ${sqftText(lim.minAreaM2)}.`, 'Lot rules: smallest size', [], mid);
  }
  const foot = fp.w * fp.d;
  if (lim.maxFootprintM2 && foot > lim.maxFootprintM2 + 0.05) {
    push(ctx, 'error', 'lot.footprint', `The cottage covers ${sqftText(foot)} of ground. The lot allows ${sqftText(lim.maxFootprintM2)}.`, 'Lot rules: footprint and coverage', [], mid);
  }
  if (lim.maxHeightM) {
    const h = ridgeM(fp);
    if (h > lim.maxHeightM + 0.01) push(ctx, 'error', 'lot.height', `The roof peak is ${ftInText(h)} high. The lot allows ${ftInText(lim.maxHeightM)}.`, 'Lot rules: height', [], mid);
  }
  if (lim.maxW && fp.w > lim.maxW + 0.01) {
    push(ctx, 'warn', 'lot.width', `${ftInText(fp.w)} wide is more than the yard holds at this depth (about ${ftInText(lim.maxW)}).`, 'Lot rules: room in the yard', [], v(fp.w, fp.d / 2));
  }
  if (lim.maxD && fp.d > lim.maxD + 0.01) {
    push(ctx, 'warn', 'lot.depth', `${ftInText(fp.d)} deep is more than the yard holds at this width (about ${ftInText(lim.maxD)}).`, 'Lot rules: room in the yard', [], v(fp.w / 2, fp.d));
  }
}

// ------------------------------------------------------------------ levels, ceilings, stairs
function levelChecks(ctx: Ctx) {
  const { doc } = ctx;
  const fp = doc.footprint;
  for (const it of doc.items) {
    if (it.level < 0 || it.level >= ctx.levels) {
      push(ctx, 'error', 'item.level', `${itemWord(it, ctx.look(it.type))} is on a level this cottage does not have.`, undefined, [it.id], it.pos);
    }
  }
  for (const w of doc.walls) {
    if (w.level < 0 || w.level >= ctx.levels) push(ctx, 'error', 'wall.level', 'A wall is on a level this cottage does not have.', undefined, [w.id], wallAt(w, wallLen(w) / 2));
  }
  for (const r of doc.rooms) {
    if (r.level < 0 || r.level >= ctx.levels) push(ctx, 'error', 'room.level', `${roomWord(r)} is on a level this cottage does not have.`, undefined, [r.id], r.seed);
  }
  if (fp.ceiling < LIMITS.ceiling - 0.005) {
    push(ctx, 'error', 'R305.ceiling', `Ceilings are ${ftInText(fp.ceiling)}. Rooms need 7 ft.`, 'IRC R305.1', [], v(fp.w / 2, fp.d / 2));
  }
  if (ctx.levels < 2) return;
  const lower = ctx.items.slice(0, ctx.levels - 1).flat();
  const stairs = lower.filter((p) => p.role === 'stair' || p.role === 'ladder');
  if (!stairs.length) {
    push(ctx, 'warn', 'R311.7.none', 'There is no stair up to the upper level yet.', 'IRC R311.7', [], v(fp.w / 2, fp.d / 2));
    return;
  }
  for (const s of stairs) {
    const w = Math.min(s.it.size.w, s.it.size.d);
    if (s.role === 'stair' && w < LIMITS.stair - 0.005) {
      push(ctx, 'error', 'R311.7.1', `The stair is ${inchText(w)} wide. Stairs need 36 in.`, 'IRC R311.7.1', [s.it.id], s.it.pos);
    }
    if (s.role === 'ladder') {
      if (w < LIMITS.ladder - 0.005) push(ctx, 'error', 'R311.7.12.width', `The ship ladder is ${inchText(w)} wide. It needs 20 in.`, 'IRC R311.7.12.1', [s.it.id], s.it.pos);
      const up = s.it.level + 1;
      const plan = ctx.plans[up];
      if (!plan) continue;
      let area = 0;
      let wet = false;
      plan.spaceRooms.forEach((rooms, i) => {
        if (!rooms.length) return;
        area += plan.spaces[i].areaM2;
        if (rooms.some((r) => r.kind === 'bath' || r.kind === 'kitchen')) wet = true;
      });
      if (area > LIMITS.ladderLoft + 0.05) {
        push(ctx, 'error', 'R311.7.12.loft', `A ship ladder can only serve a loft of 200 sq ft or less. This one is ${sqftText(area)}: use a stair.`, 'IRC R311.7.12', [s.it.id], s.it.pos);
      }
      if (wet) push(ctx, 'error', 'R311.7.12.wet', 'A ship ladder cannot be the only way to a kitchen or bathroom. Use a stair.', 'IRC R311.7.12', [s.it.id], s.it.pos);
    }
  }
}

// ------------------------------------------------------------------ openings
function openingChecks(ctx: Ctx) {
  const { doc } = ctx;
  const wallById = new Map(doc.walls.map((w) => [w.id, w]));
  for (const o of doc.openings) {
    const w = wallById.get(o.wallId);
    if (!w) {
      push(ctx, 'error', 'opening.wall', `${KIND_ART[o.kind]} is not on any wall.`, undefined, [o.id]);
      continue;
    }
    const L = wallLen(w);
    const at = wallAt(w, Math.min(L, Math.max(0, o.t)));
    if (o.t - o.width / 2 < -0.01 || o.t + o.width / 2 > L + 0.01) {
      push(ctx, 'error', 'opening.end', `${KIND_ART[o.kind]} runs past the end of its wall.`, undefined, [o.id, w.id], at);
    }
    const wh = w.height ?? doc.footprint.ceiling;
    if (o.sill + o.height > wh + 0.01) push(ctx, 'warn', 'opening.tall', `${KIND_ART[o.kind]} is taller than its wall (${ftInText(wh)}).`, undefined, [o.id, w.id], at);
  }
  // Openings over each other on one wall.
  const byWall = new Map<Id, Opening[]>();
  for (const o of doc.openings) byWall.set(o.wallId, [...(byWall.get(o.wallId) ?? []), o]);
  for (const [wid, list] of byWall) {
    const w = wallById.get(wid);
    if (!w || list.length < 2) continue;
    const s = [...list].sort((a, b) => a.t - b.t);
    for (let i = 0; i + 1 < s.length; i++) {
      for (let j = i + 1; j < s.length; j++) {
        const a = s[i], b = s[j];
        if (b.t - b.width / 2 >= a.t + a.width / 2 - 0.01) break;
        // A window over a door (a transom) is fine; two doors or two windows side by side are not.
        const vOverlap = Math.min(a.sill + a.height, b.sill + b.height) - Math.max(a.sill, b.sill);
        if (vOverlap > 0.01) push(ctx, 'error', 'opening.overlap', `Two openings overlap on one wall.`, undefined, [a.id, b.id], wallAt(w, (a.t + b.t) / 2));
      }
    }
  }
}

/** R311.2: a door to the outside from the ground floor, 32 in clear and 78 in tall. */
function egressDoorCheck(ctx: Ctx) {
  const fp = ctx.doc.footprint;
  const doors = (ctx.openings[0] ?? []).filter((p) => p.o.kind === 'door' && p.exterior);
  if (!doors.length) {
    push(ctx, 'error', 'R311.2.none', 'There is no door to the outside.', 'IRC R311.2', [], v(fp.w / 2, fp.d));
    return;
  }
  const best = doors
    .map((p) => ({ p, clear: doorClear(p.o, p.op ?? 'swing') }))
    .sort((a, b) => b.clear - a.clear || b.p.o.height - a.p.o.height)[0];
  const at = wallAt(best.p.wall, best.p.o.t);
  if (best.clear < LIMITS.egressDoor - 0.005) {
    push(ctx, 'error', 'R311.2.width', `The door to the outside opens ${inchText(best.clear)} clear. One needs 32 in clear (a 36 in door).`, 'IRC R311.2', [best.p.o.id], at);
  } else if (best.p.o.height < LIMITS.egressDoorH - 0.005) {
    push(ctx, 'error', 'R311.2.height', `The door to the outside is ${inchText(best.p.o.height)} tall. One needs 78 in.`, 'IRC R311.2', [best.p.o.id], at);
  }
}

// ------------------------------------------------------------------ rooms
interface SpaceInfo {
  level: number;
  index: number;
  rooms: Room[];
  /** Doors and windows on the space's walls, and which side faces it. */
  openings: { p: POpening; toOutside: boolean; other: number }[];
}

function spacesOf(ctx: Ctx): SpaceInfo[] {
  const out: SpaceInfo[] = [];
  ctx.plans.forEach((lp, level) => {
    lp.spaces.forEach((_, index) => {
      const info: SpaceInfo = { level, index, rooms: lp.spaceRooms[index], openings: [] };
      for (const p of ctx.openings[level]) {
        if (!p.sides) continue;
        if (p.sides.left === index) info.openings.push({ p, toOutside: p.sides.right === OUTSIDE, other: p.sides.right });
        else if (p.sides.right === index) info.openings.push({ p, toOutside: p.sides.left === OUTSIDE, other: p.sides.left });
      }
      out.push(info);
    });
  });
  return out;
}

/** Floor (m²) of a space with headroom over a height, on a loft; the whole space on a full level. */
const headroomMemo = new WeakMap<Int32Array, Map<string, number>>();

function areaWithHeadroom(ctx: Ctx, s: SpaceInfo, over: number): number {
  const lp = ctx.plans[s.level];
  const fp = ctx.doc.footprint;
  const sp = lp.spaces[s.index];
  if (!isLoft(fp, s.level)) return fp.ceiling >= over ? sp.areaM2 : 0;
  let m = headroomMemo.get(lp.label);
  if (!m) headroomMemo.set(lp.label, (m = new Map()));
  const key = `${s.index}|${over}|${fp.roof.form}|${fp.roof.pitchDeg}|${fp.roof.ridgeAxis}|${fp.ceiling}`;
  const hit = m.get(key);
  if (hit !== undefined) return hit;
  const v = headroomArea(lp, s, fp, over);
  m.set(key, v);
  return v;
}

function headroomArea(lp: LevelPlan, s: SpaceInfo, fp: DesignDoc['footprint'], over: number): number {
  let n = 0;
  const step = 2;
  for (let j = 0; j < lp.ny; j += step) {
    for (let i = 0; i < lp.nx; i += step) {
      if (lp.label[i + j * lp.nx] !== s.index) continue;
      if (headroomAt(fp, s.level, v((i + 0.5) * lp.cell, (j + 0.5) * lp.cell)) >= over) n++;
    }
  }
  return n * step * step * lp.cell * lp.cell;
}

function roomChecks(ctx: Ctx, spaces: SpaceInfo[]) {
  const { doc } = ctx;
  const fp = doc.footprint;
  for (const r of doc.rooms) {
    if (r.level < 0 || r.level >= ctx.levels) continue;
    if (!ctx.plans[r.level].roomSpace.has(r.id)) {
      push(ctx, 'warn', 'room.seed', `The ${roomWord(r).toLowerCase()} label sits in a wall or outside. Move it into the room.`, undefined, [r.id], r.seed);
    }
  }
  // Where a stair or ladder lands: those upper spaces are reached without a door.
  const landed = new Set<string>();
  for (let l = 0; l + 1 < ctx.levels; l++) {
    for (const p of ctx.items[l]) {
      if (p.role !== 'stair' && p.role !== 'ladder') continue;
      for (const q of [...p.poly, p.it.pos]) {
        const lab = labelAt(ctx.plans[l + 1], q);
        if (lab >= 0) landed.add(`${l + 1}:${lab}`);
        // Just past each end of the run.
        const c = add(p.it.pos, mul(sub(q, p.it.pos), 1.15));
        const lab2 = labelAt(ctx.plans[l + 1], c);
        if (lab2 >= 0) landed.add(`${l + 1}:${lab2}`);
      }
    }
  }

  for (const s of spaces) {
    if (!s.rooms.length) continue;
    const lp = ctx.plans[s.level];
    const sp = lp.spaces[s.index];
    const kinds = new Set(s.rooms.map((r) => r.kind));
    const main = [...s.rooms].sort((a, b) => rank(a.kind) - rank(b.kind))[0];
    const ids = s.rooms.map((r) => r.id);
    const at = s.rooms[0].seed;
    const name = roomWord(main);
    const loft = isLoft(fp, s.level);
    const habitable = s.rooms.some((r) => HABITABLE.has(r.kind)) && !kinds.has('kitchen');
    // R304: size of habitable rooms (an open plan with the kitchen in it is exempt, as kitchens are).
    if (habitable) {
      const counted = loft ? areaWithHeadroom(ctx, s, COUNTS_ABOVE_M) : sp.areaM2;
      if (counted < LIMITS.roomArea - 0.01) {
        push(ctx, 'error', 'R304.1', `${name} is ${sqftText(counted)}${loft ? ' where the roof is 5 ft or higher' : ''}. A room people live in needs 70 sq ft.`, 'IRC R304.1', ids, at);
      }
      // R304.2 read with R304.1 (as the code commentary does): the 70 sq ft must lie in a part 7 ft across both ways.
      if (sp.rect && sp.minDimM < LIMITS.roomDim - 0.006) {
        push(ctx, 'error', 'R304.2', `${name} is ${ftInText(sp.minDimM)} across at its narrowest. It needs 7 ft.`, 'IRC R304.2', ids, at);
      } else if (!sp.rect && wideArea(lp, s.index, LIMITS.roomDim) < LIMITS.roomArea - 0.01) {
        const wide = wideArea(lp, s.index, LIMITS.roomDim);
        push(ctx, 'error', 'R304.2', `${name} has ${sqftText(wide)} that is 7 ft across both ways. It needs 70 sq ft that is.`, 'IRC R304.2', ids, at);
      }
      if (loft) {
        const tall = areaWithHeadroom(ctx, s, LIMITS.ceiling);
        const counted2 = Math.max(counted, 1e-6);
        if (tall / counted2 < 0.5 - 1e-3) {
          push(ctx, 'error', 'R305.loft', `Only ${pctText(tall / counted2)} of ${name.toLowerCase()} has 7 ft of headroom. At least half must.`, 'IRC R305.1 exception 1', ids, at);
        }
      }
    }
    if (loft && [...kinds].some((k) => CEILINGED.has(k)) && !habitable) {
      const counted = areaWithHeadroom(ctx, s, COUNTS_ABOVE_M);
      const tall = areaWithHeadroom(ctx, s, LIMITS.ceiling);
      if (counted > 0 && tall / counted < 0.5 - 1e-3) {
        push(ctx, 'error', 'R305.loft', `Only ${pctText(tall / counted)} of ${name.toLowerCase()} has 7 ft of headroom. At least half must.`, 'IRC R305.1 exception 1', ids, at);
      }
    }
    // R311.6: halls.
    if (kinds.has('hall') && s.rooms.every((r) => r.kind === 'hall') && sp.minDimM < LIMITS.hall - 0.006) {
      push(ctx, 'error', 'R311.6', `The hall is ${inchText(sp.minDimM)} wide. Halls need 36 in.`, 'IRC R311.6', ids, at);
    }
    // R310: an escape opening in every bedroom.
    if (kinds.has('bedroom')) egressCheck(ctx, s, name, ids, at);
    // R303.1: daylight and fresh air (electric light and a fan are allowed instead, so only a note).
    if (habitable) lightCheck(ctx, s, name, ids, at);
    if (kinds.has('bath')) {
      const vent = s.openings.some(({ p, toOutside }) => toOutside && p.o.kind === 'window' && windowClear(p.o, p.cat).area >= 1.5 * SQFT);
      if (!vent) push(ctx, 'info', 'R303.3', `${name} has no opening window: it needs an exhaust fan to the outside.`, 'IRC R303.3', ids, at);
    }
    // A way in.
    const door = s.openings.some(({ p }) => p.o.kind !== 'window');
    if (!door && !landed.has(`${s.level}:${s.index}`)) {
      push(ctx, 'warn', 'room.door', `${name} has no door or opening into it.`, undefined, ids, at);
    }
  }
}

const RANK: RoomKind[] = ['bedroom', 'bath', 'kitchen', 'living', 'studio', 'dining', 'office', 'hall', 'laundry', 'closet', 'other'];
const rank = (k: RoomKind) => RANK.indexOf(k);

function egressCheck(ctx: Ctx, s: SpaceInfo, name: string, ids: Id[], at: Vec2) {
  const out = s.openings.filter((x) => x.toOutside);
  // An outside door is an escape opening.
  if (out.some((x) => x.p.o.kind === 'door' && x.p.op !== 'opening')) return;
  const windows = out.filter((x) => x.p.o.kind === 'window');
  if (!windows.length) {
    push(ctx, 'error', 'R310.none', `${name} has no window to escape through in a fire. Add one on an outside wall.`, 'IRC R310.1', ids, at);
    return;
  }
  const need = s.level === 0 ? LIMITS.egressAreaGrade : LIMITS.egressArea;
  const tried = windows.map(({ p }) => {
    const c = windowClear(p.o, p.cat);
    const fails: string[] = [];
    if (c.op === 'fixed') fails.push('is fixed glass that does not open');
    else {
      if (c.area < need - 1e-4) fails.push(`opens ${(c.area / SQFT).toFixed(1)} sq ft clear (needs ${(need / SQFT).toFixed(1)})`);
      if (c.w < LIMITS.egressW - 0.003) fails.push(`opens ${inchText(c.w)} wide (needs 20 in)`);
      if (c.h < LIMITS.egressH - 0.003) fails.push(`opens ${inchText(c.h)} high (needs 24 in)`);
    }
    if (p.o.sill > LIMITS.egressSill + 0.003) fails.push(`has its sill ${inchText(p.o.sill)} up (needs 44 in or lower)`);
    return { p, fails, area: c.area };
  });
  if (tried.some((t) => !t.fails.length)) return;
  const best = tried.sort((a, b) => a.fails.length - b.fails.length || b.area - a.area)[0];
  push(ctx, 'error', 'R310.size', `${name} needs an escape window: its best window ${best.fails.join(' and ')}.`, 'IRC R310.2', [...ids, best.p.o.id], wallAt(best.p.wall, best.p.o.t));
}

function lightCheck(ctx: Ctx, s: SpaceInfo, name: string, ids: Id[], at: Vec2) {
  const sp = ctx.plans[s.level].spaces[s.index];
  let glass = 0, open = 0;
  for (const { p, toOutside } of s.openings) {
    if (!toOutside) continue;
    if (p.o.kind === 'window') {
      glass += p.o.width * p.o.height * 0.8;
      open += windowClear(p.o, p.cat).area;
    } else if (p.op === 'patio' || p.op === 'double') {
      glass += p.o.width * p.o.height * 0.7;
      open += doorClear(p.o, p.op) * p.o.height;
    }
  }
  const floor = Math.max(sp.areaM2, 1e-6);
  if (glass / floor < LIMITS.glass - 1e-4) {
    push(ctx, 'info', 'R303.1.light', `${name} has glass for ${pctText(glass / floor)} of its floor. The code asks 8%, or electric light.`, 'IRC R303.1', ids, at);
  } else if (open / floor < LIMITS.vent - 1e-4) {
    push(ctx, 'info', 'R303.1.vent', `${name}'s windows open ${pctText(open / floor)} of its floor. The code asks 4%, or a fan.`, 'IRC R303.1', ids, at);
  }
}

// ------------------------------------------------------------------ fixtures and furniture
/** Obstacles near the floor on a level: solid walls and pieces lower than `under`, less the item itself. */
function obstacles(ctx: Ctx, level: number, self: PItem, under: number, skip?: (p: PItem) => boolean): Vec2[][] {
  const out = ctx.solids[level].map((s) => s.poly);
  for (const p of ctx.items[level]) {
    if (p === self || p.flat || p.it.elev >= under || mayOverlap(self.role, p.role)) continue;
    if (skip?.(p)) continue;
    out.push(p.poly);
  }
  return out;
}

const turned = (it: Item, by: number): Item => ({ ...it, rot: it.rot + by });

function bathChecks(ctx: Ctx) {
  for (let l = 0; l < ctx.levels; l++) {
    for (const p of ctx.items[l]) {
      const { it } = p;
      const hw = it.size.w / 2, hd = it.size.d / 2;
      if (p.role === 'toilet') {
        const obs = obstacles(ctx, l, p, 0.8);
        // Each side: a strip along the toilet's depth, from its centre line out to 15 in.
        for (const [by, side] of [[-Math.PI / 2, 'right'], [Math.PI / 2, 'left']] as const) {
          const g = gapAlong(turned(it, by), -hd, hd, 0, LIMITS.toiletSide, obs);
          if (g < LIMITS.toiletSide - 0.005) {
            push(ctx, 'error', `R307.toilet.${side}`, `The toilet is ${inchText(g)} from the wall or fixture on its ${side}. It needs 15 in from its centre.`, 'IRC R307.1', [it.id], it.pos);
          }
        }
        const f = gapAlong(it, -LIMITS.toiletSide, LIMITS.toiletSide, hd, LIMITS.toiletFront, obs);
        if (f < LIMITS.toiletFront - 0.005) {
          push(ctx, 'error', 'R307.toilet.front', `The toilet has ${inchText(f)} clear in front. It needs 21 in.`, 'IRC R307.1', [it.id], it.pos);
        }
      } else if (p.role === 'lav' || p.role === 'tub' || p.role === 'shower') {
        const need = p.role === 'shower' ? LIMITS.showerFront : p.role === 'tub' ? LIMITS.tubFront : LIMITS.lavFront;
        const obs = obstacles(ctx, l, p, 0.8);
        // A basin needs the space across its width; a tub 30 in and a shower 22 in (its way in) anywhere along it.
        const span = p.role === 'lav' ? Math.max(0.1, it.size.w - 0.04) : Math.min(it.size.w - 0.04, p.role === 'tub' ? 30 * IN : 22 * IN);
        let f = 0;
        for (let c = -hw + span / 2 + 0.02; c <= hw - span / 2 - 0.02 + 1e-9 && f < need; c += 0.05) {
          f = Math.max(f, gapAlong(it, c - span / 2, c + span / 2, hd, need, obs));
        }
        const word = p.role === 'lav' ? 'basin' : p.role;
        if (f < need - 0.005) {
          push(ctx, 'error', `R307.${p.role}.front`, `The ${word} has ${inchText(f)} clear in front. It needs ${inchText(need)}.`, 'IRC R307.1', [it.id], it.pos);
        }
        if (p.role === 'shower' && Math.min(it.size.w, it.size.d) < LIMITS.showerMin - 0.005) {
          push(ctx, 'error', 'P2708.1', `The shower is ${inchText(Math.min(it.size.w, it.size.d))} across. Showers need 30 x 30 in inside.`, 'IRC P2708.1', [it.id], it.pos);
        }
      }
    }
  }
}

function basicsCheck(ctx: Ctx) {
  const all = ctx.items.flat();
  const has = (r: Role) => all.some((p) => p.role === r);
  const fp = ctx.doc.footprint;
  const mid = v(fp.w / 2, fp.d / 2);
  if (!has('toilet')) push(ctx, 'warn', 'R306.toilet', 'There is no toilet yet.', 'IRC R306.1', [], mid);
  if (!has('lav')) push(ctx, 'warn', 'R306.lav', 'There is no bathroom basin yet.', 'IRC R306.1', [], mid);
  if (!has('tub') && !has('shower')) push(ctx, 'warn', 'R306.bathe', 'There is no tub or shower yet.', 'IRC R306.1', [], mid);
  if (!has('sink')) push(ctx, 'warn', 'R306.sink', 'There is no kitchen sink yet.', 'IRC R306.2', [], mid);
  const beds = ctx.doc.rooms.filter((r) => r.kind === 'bedroom').map((r) => r.id);
  push(ctx, 'info', 'R314', `Smoke alarms: one in each bedroom, one outside the bedrooms and one on each level${ctx.levels > 1 ? ' (both floors)' : ''}. Add a CO alarm if anything burns gas.`, 'IRC R314.3, R315.3', beds);
}

function kitchenChecks(ctx: Ctx) {
  for (let l = 0; l < ctx.levels; l++) {
    for (const p of ctx.items[l]) {
      if (!KITCHEN_WORK.has(p.role) || p.it.elev > 0.3) continue;
      const { it } = p;
      const hw = it.size.w / 2, hd = it.size.d / 2;
      // The aisle is what you stand in: counters, islands, tables and chairs across it count, wall units do not.
      const obs = obstacles(ctx, l, p, 0.9, (q) => q.top < 0.3 || (p.role === 'island' && (q.role === 'stool' || q.role === 'chair')));
      const fronts: [Item, string][] = [[it, 'in front of']];
      if (p.role === 'island') fronts.push([turned(it, Math.PI), 'behind']);
      for (const [face, word] of fronts) {
        const g = gapAlong(face, -hw + 0.05, hw - 0.05, hd, LIMITS.aisle, obs);
        if (g < LIMITS.aisleMin - 0.005) {
          push(ctx, 'warn', 'kitchen.aisle', `Only ${inchText(g)} to work ${word} the ${p.name.toLowerCase()}. Leave 42 in (36 in at the least).`, 'NKBA kitchen guideline 6', [it.id], it.pos);
        } else if (g < LIMITS.aisle - 0.005) {
          push(ctx, 'info', 'kitchen.aisle', `The work aisle ${word} the ${p.name.toLowerCase()} is ${inchText(g)}. 42 in is roomier.`, 'NKBA kitchen guideline 6', [it.id], it.pos);
        }
      }
    }
  }
}

function itemChecks(ctx: Ctx) {
  const fp = ctx.doc.footprint;
  const e = EXT_WALL;
  for (let l = 0; l < ctx.levels; l++) {
    const list = ctx.items[l];
    for (const p of list) {
      const { it } = p;
      const outdoor = p.cat?.category === 'outdoor' || p.role === 'plant';
      if (!outdoor && (it.pos.x < e - 0.01 || it.pos.x > fp.w - e + 0.01 || it.pos.y < e - 0.01 || it.pos.y > fp.d - e + 0.01)) {
        push(ctx, 'warn', 'item.outside', `${p.name} is outside the walls.`, undefined, [it.id], it.pos);
        continue;
      }
      if (p.flat) continue;
      for (const s of ctx.solids[l]) {
        const wh = s.wall.height ?? fp.ceiling;
        if (it.elev >= wh - 0.01) continue;
        if (overlaps(p.poly, s.poly, 0.015)) {
          push(ctx, 'warn', 'item.wall', `${p.name} runs into a wall.`, undefined, [it.id, s.wall.id], it.pos);
          break;
        }
      }
    }
    // Pieces over each other (bounding boxes first).
    const boxes = list.map((p) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const q of p.poly) {
        x0 = Math.min(x0, q.x);
        y0 = Math.min(y0, q.y);
        x1 = Math.max(x1, q.x);
        y1 = Math.max(y1, q.y);
      }
      return { x0, y0, x1, y1 };
    });
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.flat) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.flat) continue;
        const A = boxes[i], B = boxes[j];
        if (A.x1 <= B.x0 || B.x1 <= A.x0 || A.y1 <= B.y0 || B.y1 <= A.y0) continue;
        if (Math.min(a.top, b.top) - Math.max(a.it.elev, b.it.elev) <= 0.02) continue;
        if (mayOverlap(a.role, b.role)) continue;
        if (overlaps(a.poly, b.poly, 0.015)) {
          push(ctx, 'warn', 'item.overlap', `${a.name} and ${b.name.toLowerCase()} overlap.`, undefined, [a.it.id, b.it.id], v((a.it.pos.x + b.it.pos.x) / 2, (a.it.pos.y + b.it.pos.y) / 2));
        }
      }
    }
  }
}

/** The quarter circles a swing door sweeps (two for a pair), on the side it opens to. */
export function swingSectors(o: Opening, wall: Wall, op: DoorOp): Vec2[][] {
  const L = wallLen(wall);
  const u = wallDir(wall), n0 = wallLeft(wall);
  const n = o.swingLeft === false ? mul(n0, -1) : n0;
  const face = wall.thickness / 2;
  const t0 = Math.max(0, o.t - o.width / 2), t1 = Math.min(L, o.t + o.width / 2);
  const leaf = op === 'double' ? (t1 - t0) / 2 : t1 - t0;
  const atT = (t: number) => add(wallAt(wall, t), mul(n, face));
  const out: Vec2[][] = [];
  const hingeA = op === 'double' || (o.hinge ?? 'a') === 'a';
  const hingeB = op === 'double' || o.hinge === 'b';
  if (hingeA) out.push(sectorPoly(atT(t0), leaf, u, n));
  if (hingeB) out.push(sectorPoly(atT(t1), leaf, mul(u, -1), n));
  return out;
}

function swingChecks(ctx: Ctx) {
  for (let l = 0; l < ctx.levels; l++) {
    for (const p of ctx.openings[l]) {
      if (p.o.kind !== 'door' || !p.op || !swings(p.op)) continue;
      const sectors = swingSectors(p.o, p.wall, p.op);
      const at = wallAt(p.wall, p.o.t);
      const into = p.sides ? (p.o.swingLeft === false ? p.sides.right : p.sides.left) : -1;
      const room = into >= 0 ? ctx.plans[l].spaceRooms[into]?.[0] : undefined;
      const where = room ? ` to the ${roomWord(room).toLowerCase()}` : '';
      for (const sec of sectors) {
        for (const q of ctx.items[l]) {
          if (q.flat || q.it.elev > 1.9) continue;
          if (overlaps(sec, q.poly, 0.02)) push(ctx, 'warn', 'door.swing', `The door${where} hits the ${q.name.toLowerCase()} when it opens.`, undefined, [p.o.id, q.it.id], at);
        }
        for (const s of ctx.solids[l]) {
          if (s.wall.id === p.wall.id) continue;
          if (overlaps(sec, s.poly, 0.02)) {
            push(ctx, 'warn', 'door.wall', `The door${where} swings into a wall.`, undefined, [p.o.id, s.wall.id], at);
            break;
          }
        }
      }
    }
  }
}

function windowChecks(ctx: Ctx) {
  for (let l = 0; l < ctx.levels; l++) {
    for (const p of ctx.openings[l]) {
      if (p.o.kind !== 'window' || !p.sides) continue;
      const { o, wall } = p;
      const L = wallLen(wall);
      const t0 = Math.max(0, o.t - o.width / 2), t1 = Math.min(L, o.t + o.width / 2);
      for (const sgn of [1, -1] as const) {
        const lab = sgn === 1 ? p.sides.left : p.sides.right;
        if (lab < 0) continue;
        const n = mul(wallLeft(wall), sgn);
        const face = wall.thickness / 2;
        const a = add(wallAt(wall, t0), mul(n, face)), b = add(wallAt(wall, t1), mul(n, face));
        const strip = [a, b, add(b, mul(n, 0.35)), add(a, mul(n, 0.35))];
        const room = ctx.plans[l].spaceRooms[lab]?.[0];
        for (const q of ctx.items[l]) {
          if (q.flat || q.top <= o.sill + 0.05 || q.it.elev >= o.sill + o.height) continue;
          if (!overlaps(strip, q.poly, 0.02)) continue;
          const egress = room?.kind === 'bedroom';
          push(ctx, 'warn', 'window.blocked', `The ${q.name.toLowerCase()} stands in front of a window${egress ? ' the bedroom needs for escape' : ''}.`, egress ? 'IRC R310.1' : undefined, [o.id, q.it.id], wallAt(wall, o.t));
        }
      }
    }
  }
}

// ------------------------------------------------------------------ accessible unit
function accessibleChecks(ctx: Ctx, spaces: SpaceInfo[]) {
  for (let l = 0; l < ctx.levels; l++) {
    for (const p of ctx.openings[l]) {
      if (p.o.kind === 'window' || !p.op) continue;
      const c = doorClear(p.o, p.op);
      if (c < LIMITS.egressDoor - 0.005) {
        push(ctx, 'error', 'A117.door', `A door opens ${inchText(c)} clear. Accessible doors need 32 in (a 36 in door).`, 'ICC A117.1 404.2.3', [p.o.id], wallAt(p.wall, p.o.t));
      }
    }
    for (const q of ctx.items[l]) {
      if (q.role === 'shower') {
        const w = Math.max(q.it.size.w, q.it.size.d), d = Math.min(q.it.size.w, q.it.size.d);
        if (w < LIMITS.rollIn.w - 0.005 || d < LIMITS.rollIn.d - 0.005) {
          push(ctx, 'warn', 'A117.shower', `An accessible shower is a roll-in at least 60 x 30 in. This one is ${inchText(w)} x ${inchText(d)}.`, 'ICC A117.1 608.2.2', [q.it.id], q.it.pos);
        }
      }
    }
  }
  for (const s of spaces) {
    if (!s.rooms.length) continue;
    const kinds = new Set(s.rooms.map((r) => r.kind));
    const lp = ctx.plans[s.level];
    const kitchenHere = ctx.items[s.level].some((p) => (p.role === 'sink' || p.role === 'range') && labelAt(lp, p.it.pos) === s.index);
    const needs = kinds.has('bath') ? 'bathroom' : kinds.has('kitchen') || kitchenHere ? 'kitchen' : null;
    if (!needs) continue;
    // Knee and toe room: pieces with their bottom 27 in up or more (a wall-hung basin) leave the floor free.
    const mask = blockMask(ctx, s.level);
    const { r } = clearestPoint(lp, s.index, mask, Math.round(0.05 / lp.cell));
    if (r < LIMITS.turning / 2 - 0.01) {
      push(ctx, 'error', 'A117.turn', `The ${needs} has no 60 in turning circle clear of fixtures (largest is ${inchText(2 * r)}).`, 'ICC A117.1 304.3', s.rooms.map((x) => x.id), s.rooms[0].seed);
    }
  }
}

function blockMask(ctx: Ctx, level: number): (x: number, y: number) => boolean {
  const lp = ctx.plans[level];
  const grid = new Uint8Array(lp.nx * lp.ny);
  for (const p of ctx.items[level]) {
    if (p.flat || p.it.elev >= 0.68) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of p.poly) {
      x0 = Math.min(x0, q.x);
      y0 = Math.min(y0, q.y);
      x1 = Math.max(x1, q.x);
      y1 = Math.max(y1, q.y);
    }
    const i0 = Math.max(0, Math.floor(x0 / lp.cell)), i1 = Math.min(lp.nx - 1, Math.floor(x1 / lp.cell));
    const j0 = Math.max(0, Math.floor(y0 / lp.cell)), j1 = Math.min(lp.ny - 1, Math.floor(y1 / lp.cell));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        if (inConvex(p.poly, (i + 0.5) * lp.cell, (j + 0.5) * lp.cell)) grid[i + j * lp.nx] = 1;
      }
    }
  }
  return (x, y) => {
    const i = Math.floor(x / lp.cell), j = Math.floor(y / lp.cell);
    return i < 0 || j < 0 || i >= lp.nx || j >= lp.ny || grid[i + j * lp.nx] === 1;
  };
}

function inConvex(poly: Vec2[], x: number, y: number): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const c = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    if (Math.abs(c) < 1e-12) continue;
    const s = c > 0 ? 1 : -1;
    if (!sign) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

// ------------------------------------------------------------------ entry
/** Every check for the design, errors first. `catalog` is optional: ids alone give the roles. */
export function runChecks(doc: DesignDoc, catalog?: CatalogLike, opts: CheckOptions = {}): Check[] {
  const ctx = readDoc(doc, catalog);
  const spaces = spacesOf(ctx);
  lotChecks(ctx);
  levelChecks(ctx);
  openingChecks(ctx);
  egressDoorCheck(ctx);
  roomChecks(ctx, spaces);
  bathChecks(ctx);
  kitchenChecks(ctx);
  itemChecks(ctx);
  swingChecks(ctx);
  windowChecks(ctx);
  basicsCheck(ctx);
  if (opts.accessible) accessibleChecks(ctx, spaces);
  return ctx.out.map((c, i) => ({ c, i })).sort((a, b) => SEVERITY_ORDER[a.c.severity] - SEVERITY_ORDER[b.c.severity] || a.i - b.i).map((x) => x.c);
}

/** Counts by severity, for the status bar. */
export function checkCounts(checks: readonly Check[]): Record<Severity, number> {
  const out: Record<Severity, number> = { error: 0, warn: 0, info: 0 };
  for (const c of checks) out[c.severity]++;
  return out;
}

/** The checks that name a doc id (for highlighting a selected piece). */
export const checksFor = (checks: readonly Check[], id: Id) => checks.filter((c) => c.ids?.includes(id));

