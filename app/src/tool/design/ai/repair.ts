// Check and repair what the AI (or a plan import) hands back before it touches the doc:
// - drop ids the catalog does not know; never reuse ids from the answer (fresh newId for everything)
// - walls: square up (within 5 degrees), line up, weld corners, close gaps, merge collinear runs, Douglas-Peucker
// - openings: put each on its nearest wall, inside the wall's length, not overlapping the next one
// - items: real catalog sizes, inside the shell, overlaps nudged apart; pieces that belong on a wall (beds, cabinets,
//   fixtures; or any piece the model names a wall for in `against`) backed flush onto a face and turned into the room;
//   fixtures' clear floor (toilet sides/front, kitchen aisle), door swings, doorways and stair holes kept clear when
//   there is a clean way to do it
// Then the core's own checks run on the result (finalize): geometry.snapWalls for joins, persist.validateDoc for
// structure, ops.refitOpenings so every door/window meets the core's clearance rules.
// Everything here is pure (doc in, doc out) and unit tested with messy synthetic input.
import { EXT_WALL, INT_WALL, newId, type DesignDoc, type Item, type Opening, type Room, type RoomKind, type Vec2, type Wall } from '../model';
import type { CatalogItem } from '../contracts';
import { snapWalls } from '../geometry';
import { doorOp, roleOf, swings, type Role } from '../rules/roles';
import { swingSectors } from '../rules/checks';
import { refitOpenings } from '../ops';
import { validateDoc } from '../persist';
import { DEFAULT_OPENING_IDS, FINISH_SLOTS, type FurnishMode, type FurnishOption, type ImportRaw, type OpeningStyle, type ScaleSource } from './schema';
import { alignLines, axisOf, bridgeGaps, boxOf, chains, closeGaps, dist, douglasPeucker, len, mergeCollinear, overlap, project, rotatedHalf, snapOrthogonal, snapQuarter, weldEndpoints, type Box, type Seg } from './geom';

/** The catalog fields repair needs (a full CatalogItem fits). */
export type CatalogLite = Pick<CatalogItem, 'id' | 'name' | 'category' | 'size' | 'mount'> &
  Partial<Pick<CatalogItem, 'min' | 'max' | 'defaultElev' | 'rooms' | 'opening' | 'tags'>>;

export interface RepairReport {
  /** Human sentences: what was dropped or changed. */
  notes: string[];
  droppedItems: number;
  droppedOpenings: number;
  droppedWalls: number;
  movedItems: number;
  /** Items still overlapping after nudging. */
  overlaps: number;
  /** Items that still straddle an interior wall (too big for either side). */
  crossing: number;
}

const blankReport = (): RepairReport => ({ notes: [], droppedItems: 0, droppedOpenings: 0, droppedWalls: 0, movedItems: 0, overlaps: 0, crossing: 0 });
const DEG = Math.PI / 180;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ------------------------------------------------------------------ shell
/** Inside faces of the exterior walls on a level (bounding box), or the footprint inset by a wall. */
export function shellBox(doc: DesignDoc, level = 0): Box {
  const ext = doc.walls.filter((w) => w.level === level && w.kind === 'exterior');
  if (!ext.length) return { x0: EXT_WALL, y0: EXT_WALL, x1: doc.footprint.w - EXT_WALL, y1: doc.footprint.d - EXT_WALL };
  const xs = ext.flatMap((w) => [w.a.x, w.b.x]);
  const ys = ext.flatMap((w) => [w.a.y, w.b.y]);
  const t = Math.max(...ext.map((w) => w.thickness)) / 2;
  return { x0: Math.min(...xs) + t, y0: Math.min(...ys) + t, x1: Math.max(...xs) - t, y1: Math.max(...ys) - t };
}

// ------------------------------------------------------------------ items
interface Solid {
  item: Item;
  cat?: CatalogLite;
}

const isRug = (s: Solid) => /rug|mat\b|carpet/i.test(`${s.item.type} ${s.cat?.name ?? ''} ${(s.cat?.tags ?? []).join(' ')}`) || s.item.size.h <= 0.03;
const isOpeningCat = (c?: CatalogLite) => !!c && (!!c.opening || c.category === 'door' || c.category === 'window');
/** Items that take up floor/wall space and so must not overlap: not rugs, ceiling lights or things on counters. */
const collides = (s: Solid) => !isRug(s) && s.cat?.mount !== 'ceiling' && s.cat?.mount !== 'counter';

function halfOf(it: Item) {
  return rotatedHalf(it.size.w, it.size.d, it.rot);
}

/** Move an item so its footprint is inside `box` (centred if it is bigger than the box). */
export function clampInside(it: Item, box: Box): Item {
  const { hx, hy } = halfOf(it);
  const cx = box.x1 - box.x0 < 2 * hx ? (box.x0 + box.x1) / 2 : Math.min(box.x1 - hx, Math.max(box.x0 + hx, it.pos.x));
  const cy = box.y1 - box.y0 < 2 * hy ? (box.y0 + box.y1) / 2 : Math.min(box.y1 - hy, Math.max(box.y0 + hy, it.pos.y));
  return cx === it.pos.x && cy === it.pos.y ? it : { ...it, pos: { x: cx, y: cy } };
}

/** The thick rectangle of a squared wall, or null for a diagonal. */
function wallBox(w: Wall): Box | null {
  const ax = axisOf(w);
  if (!ax) return null;
  const t = w.thickness / 2;
  return { x0: Math.min(w.a.x, w.b.x) - (ax === 'v' ? t : 0), x1: Math.max(w.a.x, w.b.x) + (ax === 'v' ? t : 0), y0: Math.min(w.a.y, w.b.y) - (ax === 'h' ? t : 0), y1: Math.max(w.a.y, w.b.y) + (ax === 'h' ? t : 0) };
}

/** Push an item off any interior wall it straddles, across the wall toward the side its centre is on. */
function pushOffWalls(it: Item, walls: Wall[]): Item {
  let cur = it;
  for (const w of walls) {
    const wb = wallBox(w);
    if (!wb) continue;
    const { hx, hy } = halfOf(cur);
    const { ox, oy } = overlap(boxOf(cur.pos, hx, hy), wb);
    if (ox <= 0.005 || oy <= 0.005) continue;
    const ax = axisOf(w)!;
    if (ax === 'h') {
      const y = w.a.y;
      const ny = cur.pos.y >= y ? y + w.thickness / 2 + hy : y - w.thickness / 2 - hy;
      cur = { ...cur, pos: { x: cur.pos.x, y: ny } };
    } else {
      const x = w.a.x;
      const nx = cur.pos.x >= x ? x + w.thickness / 2 + hx : x - w.thickness / 2 - hx;
      cur = { ...cur, pos: { x: nx, y: cur.pos.y } };
    }
  }
  return cur;
}

/**
 * Back a wall-mounted item onto the nearest squared wall face (within reach), front facing into the room.
 * rot: 0 front +y, 90 front -x, 180 front -y, 270 front +x (clockwise on the plan).
 */
export function backToWall(it: Item, walls: Wall[], reach = 0.6): Item {
  let best: { d: number; w: Wall; ax: 'h' | 'v' } | null = null;
  for (const w of walls) {
    const ax = axisOf(w);
    if (!ax) continue;
    const p = project(it.pos, w);
    // only walls the item is beside (its centre projects inside the wall's run)
    if (p.t <= 0 || p.t >= 1) continue;
    const d = p.d - w.thickness / 2 - Math.min(it.size.d, it.size.w) / 2;
    if (d > reach) continue;
    if (!best || p.d < best.d) best = { d: p.d, w, ax };
  }
  if (!best) return it;
  const { w, ax } = best;
  const t = w.thickness / 2;
  const half = it.size.d / 2;
  if (ax === 'h') {
    const below = it.pos.y >= w.a.y;
    return { ...it, rot: below ? 0 : Math.PI, pos: { x: it.pos.x, y: below ? w.a.y + t + half : w.a.y - t - half } };
  }
  const right = it.pos.x >= w.a.x;
  return { ...it, rot: right ? (3 * Math.PI) / 2 : Math.PI / 2, pos: { x: right ? w.a.x + t + half : w.a.x - t - half, y: it.pos.y } };
}

// ------------------------------------------------------------------ wall backing + clearances
/** What a piece is (rules lane's word list: toilet, counter, bed...). */
export const roleFor = (it: Pick<Item, 'type'>, cat?: CatalogLite): Role => roleOf(it.type, cat as CatalogItem | undefined);
/** Pieces whose back belongs on a wall face. */
export const BACKED_ROLES: ReadonlySet<Role> = new Set(['bed', 'sofa', 'storage', 'counter', 'sink', 'range', 'fridge', 'dishwasher', 'toilet', 'lav', 'tub', 'shower', 'desk', 'media', 'laundry', 'wallcab', 'hood', 'ac', 'art']);
/** Of those, the ones that may also be turned a quarter to reach a wall (never beds or sofas: that changes the room). */
const TURNABLE: ReadonlySet<Role> = new Set(['storage', 'counter', 'sink', 'range', 'fridge', 'dishwasher', 'toilet', 'lav', 'tub', 'shower', 'desk', 'media', 'laundry', 'wallcab', 'hood', 'ac', 'art']);

/** The direction the item's front faces (rot 0 = +y, clockwise on the plan). */
const frontDir = (rot: number): Vec2 => ({ x: -Math.sin(rot), y: Math.cos(rot) });
/** rot (radians) that makes the front face `n` (a unit axis vector). */
const rotFacing = (n: Vec2) => (n.y > 0.5 ? 0 : n.y < -0.5 ? Math.PI : n.x < -0.5 ? Math.PI / 2 : (3 * Math.PI) / 2);
const quarter = (rot: number) => ((Math.round(rot / (Math.PI / 2)) % 4) + 4) % 4;

export interface BackOpts {
  /** Furthest the back may be from a wall face and still snap (metres). */
  reach?: number;
  /** Allow a quarter turn to reach a wall. */
  turn?: boolean;
  /** Only these walls (e.g. the one the model named). */
  only?: Wall[];
}

/**
 * Put an item's back flush on the nearest squared wall face it is beside: the wall behind it (no turn), the wall it
 * faces (half turn: a fridge facing the wall is always a mistake) or, with `turn`, a wall at its side. The item keeps
 * its place along the wall; returns it unchanged when no wall face is within reach.
 */
export function snapBack(it: Item, walls: Wall[], opts: BackOpts = {}): Item {
  const reach = opts.reach ?? 0.45;
  const pool = opts.only ?? walls;
  const q = quarter(it.rot);
  let best: { cost: number; rot: number; pos: Vec2 } | null = null;
  for (const w of pool) {
    const ax = axisOf(w);
    if (!ax) continue;
    const p = project(it.pos, w);
    if (p.t <= 0.001 || p.t >= 0.999) continue;
    const th = w.thickness / 2;
    // inward normal on the item's side of the wall
    const n: Vec2 = ax === 'h' ? { x: 0, y: it.pos.y >= w.a.y ? 1 : -1 } : { x: it.pos.x >= w.a.x ? 1 : -1, y: 0 };
    const rot = rotFacing(n);
    const dq = (quarter(rot) - q + 4) % 4;
    if ((dq === 1 || dq === 3) && !opts.turn) continue;
    const penalty = dq === 0 ? 0 : dq === 2 ? 0.05 : 0.25;
    const line = ax === 'h' ? w.a.y : w.a.x;
    const c = ax === 'h' ? it.pos.y : it.pos.x;
    const target = line + (ax === 'h' ? n.y : n.x) * (th + it.size.d / 2 + 0.005);
    const gap = Math.abs(c - line) - th - it.size.d / 2;
    if (gap > reach || gap < -Math.max(0.3, it.size.d)) continue;
    const cost = Math.abs(target - c) + penalty;
    // the piece must fit along the wall's run (its width lies along the wall once backed)
    const along = it.size.w / 2;
    const lo = Math.min(ax === 'h' ? w.a.x : w.a.y, ax === 'h' ? w.b.x : w.b.y);
    const hi = Math.max(ax === 'h' ? w.a.x : w.a.y, ax === 'h' ? w.b.x : w.b.y);
    const a0 = ax === 'h' ? it.pos.x : it.pos.y;
    if (hi - lo < 2 * along - 0.3) continue;
    const a1 = Math.min(hi - along - 0.05, Math.max(lo + along + 0.05, a0));
    if (!best || cost < best.cost) best = { cost, rot, pos: ax === 'h' ? { x: a1, y: target } : { x: target, y: a1 } };
  }
  return best ? { ...it, rot: best.rot, pos: best.pos } : it;
}

const bboxOf = (pts: Vec2[]): Box => ({ x0: Math.min(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), x1: Math.max(...pts.map((p) => p.x)), y1: Math.max(...pts.map((p) => p.y)) });

/** Distance from the middle of an item's back edge to the nearest wall face (metres). */
export function backGapOf(it: Item, walls: Wall[]) {
  const f = frontDir(it.rot);
  const back = { x: it.pos.x - (f.x * it.size.d) / 2, y: it.pos.y - (f.y * it.size.d) / 2 };
  let best = Infinity;
  for (const w of walls) best = Math.min(best, project(back, w).d - w.thickness / 2);
  return best;
}

/** The wall on the level that stands for `seg` (a shell wall or a model's new wall after cleaning), beside point p. */
export function wallFor(seg: Seg, walls: Wall[], p: Vec2): Wall[] {
  const ax = axisOf(seg) ?? (Math.abs(seg.b.x - seg.a.x) >= Math.abs(seg.b.y - seg.a.y) ? 'h' : 'v');
  const line = ax === 'h' ? (seg.a.y + seg.b.y) / 2 : (seg.a.x + seg.b.x) / 2;
  return walls
    .filter((w) => axisOf(w) === ax && Math.abs((ax === 'h' ? w.a.y : w.a.x) - line) < 0.25)
    .sort((u, v) => project(p, u).d - project(p, v).d);
}

/** Clear floor a fixture needs in front (and, for a toilet, to each side), in metres. */
const FRONT_CLEAR: Partial<Record<Role, number>> = { toilet: 0.54, lav: 0.54, tub: 0.54, shower: 0.61, counter: 0.95, sink: 0.95, range: 0.95, fridge: 0.95, dishwasher: 0.95, laundry: 0.9 };

/** The clear-floor box of a fixture (body plus the clearance in front), or null for pieces without one. */
export function haloOf(it: Item, role: Role): Box | null {
  const f = FRONT_CLEAR[role];
  if (!f || it.elev > 0.3) return null;
  const hw = role === 'toilet' ? Math.max(it.size.w / 2, 0.39) : it.size.w / 2;
  const n = frontDir(snapQuarter(it.rot, 45));
  const c = { x: it.pos.x + (n.x * f) / 2, y: it.pos.y + (n.y * f) / 2 };
  const hd = (it.size.d + f) / 2;
  return Math.abs(n.y) > 0.5 ? boxOf(c, hw, hd) : boxOf(c, hd, hw);
}

export interface ResolveOpts {
  /** Clear floor in front of a fixture (see haloOf). Other pieces are moved out of it when there is room. */
  halo?: (i: Item) => Box | null;
  /** Pairs whose clear floors may overlap each other's bodies (a kitchen run's corner). */
  shareHalo?: (p: Item, q: Item) => boolean;
  /** Pieces backed onto a wall: moving them away from it costs extra, so they slide along their wall first. */
  backed?: (i: Item) => boolean;
  /** Floor that must stay clear (door swings, doorways): pieces standing in it move out when there is room. */
  zones?: Box[];
}

/**
 * Nudge overlapping items apart. For each overlapping pair the smaller piece (or the unlocked one) moves: it tries
 * the four ways out (left, right, up, down) shortest first and takes the first that keeps it inside the shell and
 * off interior walls. Repeats until nothing overlaps or `passes` run out. Returns how many pairs still overlap.
 * With `opts.halo`, fixtures' clear floor (toilet sides and front, kitchen aisle) also pushes other floor pieces
 * away when there is a clean way out (soft: never forced).
 */
export function resolveOverlaps(items: Item[], cat: Map<string, CatalogLite>, box: Box, walls: Wall[] = [], passes = 40, opts: ResolveOpts = {}): { items: Item[]; overlaps: number; moved: Set<string> } {
  const out = items.map((i) => ({ ...i, pos: { ...i.pos } }));
  const moved = new Set<string>();
  const solid = (i: Item) => collides({ item: i, cat: cat.get(i.type) });
  const vertical = (p: Item, q: Item) => Math.min(p.elev + p.size.h, q.elev + q.size.h) - Math.max(p.elev, q.elev) > 0.02;
  const interior = walls.filter((w) => w.kind === 'interior').map(wallBox).filter((b): b is Box => !!b);
  const haloAt = (i: Item, pos = i.pos) => {
    const h = opts.halo?.(i);
    return h ? { x0: h.x0 + pos.x - i.pos.x, y0: h.y0 + pos.y - i.pos.y, x1: h.x1 + pos.x - i.pos.x, y1: h.y1 + pos.y - i.pos.y } : null;
  };
  const boxFor = (i: Item, pos = i.pos) => {
    const h = halfOf(i);
    return boxOf(pos, h.hx, h.hy);
  };
  const hits = (p: Box, q: Box) => {
    const { ox, oy } = overlap(p, q);
    return ox > 0.01 && oy > 0.01;
  };
  const inShell = (b: Box) => b.x0 >= box.x0 - 1e-9 && b.x1 <= box.x1 + 1e-9 && b.y0 >= box.y0 - 1e-9 && b.y1 <= box.y1 + 1e-9;
  const fits = (b: Box) => inShell(b) && !interior.some((w) => hits(b, w));
  const pairs = () => {
    const list: [number, number][] = [];
    for (let i = 0; i < out.length; i++) {
      if (!solid(out[i])) continue;
      for (let j = i + 1; j < out.length; j++) {
        if (!solid(out[j]) || out[i].level !== out[j].level || !vertical(out[i], out[j])) continue;
        if (hits(boxFor(out[i]), boxFor(out[j]))) list.push([i, j]);
      }
    }
    return list;
  };
  /** Soft pairs: a fixture's clear floor (i) over another floor piece's body (j). */
  const softPairs = () => {
    const list: [number, number][] = [];
    if (!opts.halo) return list;
    for (let i = 0; i < out.length; i++) {
      const h = haloAt(out[i]);
      if (!h) continue;
      for (let j = 0; j < out.length; j++) {
        const q = out[j];
        if (i === j || !solid(q) || q.level !== out[i].level || q.elev > 0.5) continue;
        if (opts.shareHalo?.(out[i], q)) continue;
        if (hits(h, boxFor(q)) && !hits(boxFor(out[i]), boxFor(q))) list.push([i, j]);
      }
    }
    return list;
  };
  const area = (x: Item) => x.size.w * x.size.d;
  // Either piece may move (not a locked one). Each has four ways out of the other's box. Leaving the shell or
  // crossing a wall rules a way out; otherwise the cost is the distance (the bigger piece pays half again) plus ten
  // times the overlap it would make with the rest, so a cabinet run shuffles along its wall instead of ping-ponging
  // or a piece jumping off the wall. Soft pairs (clear floor) only move when a way out is clean.
  const crowd = (go: Item, stay: Item, pos: Vec2) => {
    const b = boxFor(go, pos);
    let a = 0;
    for (const o of out) {
      if (o === go || o === stay || o.level !== go.level || !solid(o) || !vertical(o, go)) continue;
      const { ox, oy } = overlap(b, boxFor(o));
      if (ox > 0.01 && oy > 0.01) a += ox * oy;
    }
    return a;
  };
  const separate = (p: Item, q: Item, soft: boolean) => {
    // p's clear floor (soft) or body against q's body
    const P = soft ? haloAt(p)! : boxFor(p);
    const Q = boxFor(q);
    if (!hits(P, Q)) return;
    if (p.locked && q.locked) return;
    const options: { go: Item; t: Vec2; ok: boolean; cost: number }[] = [];
    for (const [go, stay, E, S] of [
      [q, p, Q, P],
      [p, q, P, Q],
    ] as const) {
      if (go.locked) continue;
      const gap = 0.01;
      const bigger = area(go) > area(stay) ? 1.5 : 1;
      // a fixture with its own clear floor pays more to move (the counter run stays, the table goes)
      const sticky = soft && go === p ? 2 : 1;
      for (const sh of [
        { x: S.x1 + gap - E.x0, y: 0 },
        { x: S.x0 - gap - E.x1, y: 0 },
        { x: 0, y: S.y1 + gap - E.y0 },
        { x: 0, y: S.y0 - gap - E.y1 },
      ]) {
        const t = { x: go.pos.x + sh.x, y: go.pos.y + sh.y };
        const h = haloAt(go, t);
        // soft moves stay in the room: the path from here to there may not pass through an interior wall
        const sweep = (() => {
          const a = boxFor(go);
          const b = boxFor(go, t);
          return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
        })();
        const ok = fits(boxFor(go, t)) && (!h || inShell(h)) && (!soft || !interior.some((w) => hits(sweep, w)));
        const extra = soft ? 10 * crowd(go, stay, t) + (crowd(go, stay, t) > 0 ? 100 : 0) : 10 * crowd(go, stay, t);
        const f = frontDir(go.rot);
        const offWall = opts.backed?.(go) && Math.abs(sh.x * f.x + sh.y * f.y) > 0.01 ? 5 : 0;
        options.push({ go, t, ok, cost: dist(t, go.pos) * bigger * sticky + extra + offWall });
      }
    }
    options.sort((a, b) => Number(b.ok) - Number(a.ok) || a.cost - b.cost);
    const best = options[0];
    if (!best || (soft && (!best.ok || best.cost >= 100))) return;
    best.go.pos = { ...best.t };
    moved.add(best.go.id);
  };
  const zones = opts.zones ?? [];
  /** Step out of a keep-clear zone, cleanly (inside the shell, off walls, onto nothing) or not at all. */
  const leaveZone = (go: Item, z: Box) => {
    if (go.locked || !hits(boxFor(go), z)) return false;
    const E = boxFor(go);
    let best: { t: Vec2; cost: number } | null = null;
    for (const sh of [
      { x: z.x1 + 0.01 - E.x0, y: 0 },
      { x: z.x0 - 0.01 - E.x1, y: 0 },
      { x: 0, y: z.y1 + 0.01 - E.y0 },
      { x: 0, y: z.y0 - 0.01 - E.y1 },
    ]) {
      const t = { x: go.pos.x + sh.x, y: go.pos.y + sh.y };
      const b = boxFor(go, t);
      if (!fits(b) || crowd(go, go, t) > 0 || zones.some((o) => hits(b, o))) continue;
      const f = frontDir(go.rot);
      const cost = Math.hypot(sh.x, sh.y) + (opts.backed?.(go) && Math.abs(sh.x * f.x + sh.y * f.y) > 0.01 ? 5 : 0);
      if (!best || cost < best.cost) best = { t, cost };
    }
    if (!best) return false;
    go.pos = best.t;
    moved.add(go.id);
    return true;
  };
  for (let pass = 0; pass < passes; pass++) {
    const list = pairs();
    const soft = pass < passes / 2 ? softPairs() : [];
    let zoneMoves = 0;
    if (pass < passes / 2) for (const o of out) if (solid(o) && o.elev < 1.9) for (const z of zones) zoneMoves += Number(leaveZone(o, z));
    if (!list.length && !soft.length && !zoneMoves) break;
    for (const [i, j] of list) separate(out[i], out[j], false);
    for (const [i, j] of soft) separate(out[i], out[j], true);
    for (let k = 0; k < out.length; k++) {
      if (out[k].locked) continue;
      out[k] = clampInside(pushOffWalls(out[k], walls.filter((w) => w.kind === 'interior')), box);
    }
  }
  return { items: out, overlaps: pairs().length, moved };
}

// ------------------------------------------------------------------ openings
const OPENING_DEFAULTS = {
  door: { height: 2.03, sill: 0, min: 0.6, max: 2.5, width: 0.86 },
  window: { height: 1.22, sill: 0.91, min: 0.4, max: 3.0, width: 0.91 },
  opening: { height: 2.13, sill: 0, min: 0.6, max: 3.0, width: 0.91 },
} as const;

const STYLE_WORDS: Record<OpeningStyle, string[]> = {
  single: ['single', 'swing', 'interior', 'hinged'],
  double: ['double', 'french'],
  pocket: ['pocket'],
  slider: ['slider', 'sliding', 'barn'],
  casement: ['casement'],
  double_hung: ['double-hung', 'double_hung', 'doublehung', 'hung'],
  picture: ['picture', 'fixed'],
  cased: ['arch', 'cased', 'opening', 'open'],
};

/** A catalog door/window id for an opening kind + style; the plain conventional id when the catalog has none. */
export function openingType(kind: Opening['kind'], style: OpeningStyle | undefined, catalog: CatalogLite[]): string {
  const pool = catalog.filter((c) => (c.opening?.kind ?? (c.category === 'door' ? 'door' : c.category === 'window' ? 'window' : null)) === kind || (kind === 'opening' && c.category === 'door' && /arch|cased|open/i.test(`${c.id} ${c.name}`)));
  const words = style ? STYLE_WORDS[style] : [];
  const hay = (c: CatalogLite) => `${c.id} ${c.name} ${(c.tags ?? []).join(' ')}`.toLowerCase();
  const hit = pool.find((c) => words.some((w) => hay(c).includes(w))) ?? (kind !== 'opening' ? pool[0] : undefined);
  if (hit) return hit.id;
  if (kind === 'door') return style === 'double' ? 'door.double' : style === 'pocket' ? 'door.pocket' : style === 'slider' ? 'door.slider' : 'door.single';
  if (kind === 'window') return style === 'picture' ? 'window.picture' : style === 'slider' ? 'window.slider' : style === 'double_hung' ? 'window.double-hung' : 'window.casement';
  return 'door.opening';
}

interface LooseOpening {
  kind: Opening['kind'];
  type: string;
  at: Vec2;
  width: number;
  swingLeft?: boolean;
  hinge?: 'a' | 'b';
  /** Prefer this wall when it is still there and close enough. */
  wallId?: string;
}

/**
 * Put openings on walls: nearest wall within `reach` (windows only on exterior walls), t from the projection,
 * width clamped to the kind's range and the wall's length, then spread apart along each wall so none overlap.
 */
export function attachOpenings(loose: LooseOpening[], walls: Wall[], catalog: Map<string, CatalogLite>, reach = 0.5): { openings: Opening[]; dropped: number } {
  let dropped = 0;
  const placed: Opening[] = [];
  for (const o of loose) {
    const pool = o.kind === 'window' ? walls.filter((w) => w.kind === 'exterior') : walls;
    let best: { w: Wall; t: number; d: number } | null = null;
    for (const w of pool) {
      const p = project(o.at, w);
      const bonus = w.id === o.wallId ? 0.15 : 0; // the wall it was meant for wins a close call
      if (p.d - bonus <= reach && (!best || p.d - bonus < best.d)) best = { w, t: p.t * len(w), d: p.d - bonus };
    }
    if (!best) {
      dropped++;
      continue;
    }
    const L = len(best.w);
    const def = OPENING_DEFAULTS[o.kind];
    const cat = catalog.get(o.type);
    let width = Math.min(def.max, Math.max(def.min, o.width || def.width));
    if (width > L - 0.1) width = L - 0.1;
    if (width < def.min) {
      dropped++;
      continue;
    }
    const t = Math.min(L - width / 2 - 0.05, Math.max(width / 2 + 0.05, best.t));
    placed.push({
      id: newId('o'),
      wallId: best.w.id,
      kind: o.kind,
      type: o.type,
      t,
      width,
      height: cat?.size.h && cat.size.h > 0.3 && cat.size.h < 3 ? cat.size.h : def.height,
      sill: cat?.opening?.defaultSill ?? def.sill,
      ...(o.kind === 'door' ? { swingLeft: !!o.swingLeft, hinge: o.hinge ?? 'a' } : {}),
    });
  }
  // Spread along each wall; drop what still cannot fit.
  const out: Opening[] = [];
  const byWall = new Map<string, Opening[]>();
  for (const o of placed) byWall.set(o.wallId, [...(byWall.get(o.wallId) ?? []), o]);
  for (const [wid, list] of byWall) {
    const L = len(walls.find((w) => w.id === wid)!);
    list.sort((p, q) => p.t - q.t);
    const kept: Opening[] = [];
    for (const o of list) {
      const prev = kept[kept.length - 1];
      let t = o.t;
      if (prev) t = Math.max(t, prev.t + prev.width / 2 + 0.1 + o.width / 2);
      if (t + o.width / 2 > L - 0.05) {
        dropped++;
        continue;
      }
      kept.push({ ...o, t });
    }
    out.push(...kept);
  }
  return { openings: out, dropped };
}

// ------------------------------------------------------------------ walls
/** Clean a set of wall segments (metres). `fixed` walls (the shell) are never moved; new ends snap onto them. */
export function cleanWalls<T extends Seg>(segs: T[], opts: { fixed?: Seg[]; snapDeg?: number; weld?: number; gap?: number; minLen?: number; dp?: number } = {}): T[] {
  const { fixed = [], snapDeg = 5, weld = 0.15, gap = 0.3, minLen = 0.25, dp = 0 } = opts;
  let s = segs.filter((x) => len(x) > 1e-6);
  if (dp > 0) {
    // Chain wobbly traces into polylines, simplify, split back into segments.
    const pre = weldEndpoints(s, Math.min(weld, dp * 2));
    s = chains(pre, 1e-6).flatMap(({ pts, src }) => {
      const simple = douglasPeucker(pts, dp);
      return simple.slice(1).map((b, i) => ({ ...src[0], a: simple[i], b }));
    });
  }
  s = s.map((x) => snapOrthogonal(x, snapDeg));
  s = alignLines(s, weld / 2);
  // Ends close to a fixed wall's line land on it.
  const fixedSq = fixed.map((f) => snapOrthogonal(f, snapDeg));
  if (fixedSq.length) {
    const all = [...fixedSq, ...s];
    const snapped = closeGaps(all, gap, (i) => i >= fixedSq.length);
    s = snapped.slice(fixedSq.length) as T[];
    s = s.map((x) => {
      // and a wall that runs along a fixed wall's line takes that line exactly
      const ax = axisOf(x);
      for (const f of fixedSq) {
        if (axisOf(f) !== ax) continue;
        if (ax === 'h' && Math.abs(f.a.y - x.a.y) <= weld / 2) return { ...x, a: { ...x.a, y: f.a.y }, b: { ...x.b, y: f.a.y } };
        if (ax === 'v' && Math.abs(f.a.x - x.a.x) <= weld / 2) return { ...x, a: { ...x.a, x: f.a.x }, b: { ...x.b, x: f.a.x } };
      }
      return x;
    });
  }
  s = weldEndpoints(s, weld);
  s = closeGaps(s, gap);
  s = mergeCollinear(s, 0.02, 0.05);
  s = s.filter((x) => len(x) >= minLen);
  // Drop walls lying on top of a fixed wall (the AI redrew the shell).
  return s.filter((x) => !fixedSq.some((f) => onTop(x, f)));
}

function onTop(x: Seg, f: Seg) {
  const ax = axisOf(x);
  if (!ax || ax !== axisOf(f)) return false;
  if (ax === 'h' ? Math.abs(x.a.y - f.a.y) > 0.1 : Math.abs(x.a.x - f.a.x) > 0.1) return false;
  const [lo, hi] = ax === 'h' ? [Math.min(x.a.x, x.b.x), Math.max(x.a.x, x.b.x)] : [Math.min(x.a.y, x.b.y), Math.max(x.a.y, x.b.y)];
  const [flo, fhi] = ax === 'h' ? [Math.min(f.a.x, f.b.x), Math.max(f.a.x, f.b.x)] : [Math.min(f.a.y, f.b.y), Math.max(f.a.y, f.b.y)];
  return Math.min(hi, fhi) - Math.max(lo, flo) >= 0.8 * (hi - lo);
}

// ------------------------------------------------------------------ rooms
const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s/-])\p{L}/gu, (m) => m.toUpperCase());

/** Keep a room seed inside the shell and off wall lines (a seed on a wall finds no room). */
export function fixSeed(p: Vec2, box: Box, walls: Wall[]): Vec2 {
  let q = { x: Math.min(box.x1 - 0.2, Math.max(box.x0 + 0.2, p.x)), y: Math.min(box.y1 - 0.2, Math.max(box.y0 + 0.2, p.y)) };
  for (const w of walls) {
    const pr = project(q, w);
    const min = w.thickness / 2 + 0.15;
    if (pr.d < min) {
      const ax = axisOf(w);
      if (ax === 'h') q = { x: q.x, y: q.y >= w.a.y ? w.a.y + min : w.a.y - min };
      else if (ax === 'v') q = { x: q.x >= w.a.x ? w.a.x + min : w.a.x - min, y: q.y };
    }
  }
  return q;
}

// ------------------------------------------------------------------ hand-off to the core (D1)
/**
 * geometry.snapWalls (the core's join pass), minus its float noise: a T-join end is projected onto the other wall,
 * which can shift the untouched coordinate by 1e-16 and leave a squared wall a hair off square. Coordinates that
 * moved by less than a micron keep their old value; real moves stay.
 */
export function coreSnap(walls: Wall[]): Wall[] {
  const out = snapWalls(walls);
  const keep = (n: number, o: number) => (Math.abs(n - o) < 1e-6 ? o : n);
  return out.map((w, i) => {
    const o = walls[i];
    if (w === o) return w;
    return { ...w, a: { x: keep(w.a.x, o.a.x), y: keep(w.a.y, o.a.y) }, b: { x: keep(w.b.x, o.b.x), y: keep(w.b.y, o.b.y) } };
  });
}

/**
 * The core's checks on an AI/import result: structure repair (persist.validateDoc: bad entries dropped, ids made
 * unique, numbers clamped), then openings refitted to their walls with the core's clearance rules
 * (ops.refitOpenings: slide, narrow, or remove). Returns the doc, the core's warnings and how many openings it removed.
 */
export function finalize(doc: DesignDoc): { doc: DesignDoc; warnings: string[]; removedOpenings: number } {
  const v = validateDoc(doc);
  const base = v.ok ? v.doc : doc;
  const warnings = v.ok ? v.warnings : [`Design check: ${v.error}`];
  const fitted = refitOpenings(base);
  return { doc: fitted, warnings, removedOpenings: base.openings.length - fitted.openings.length };
}

// ------------------------------------------------------------------ furnish -> doc
export interface FurnishApplyOpts {
  level?: number;
  mode: FurnishMode;
}

/**
 * Turn one AI option into the next doc. Layout mode replaces the interior walls, their openings, the rooms and the
 * unlocked items on the level; furnish mode replaces only the unlocked items. Exterior walls never change.
 */
export function applyFurnish(doc: DesignDoc, opt: FurnishOption, catalogList: CatalogLite[], opts: FurnishApplyOpts): { doc: DesignDoc; report: RepairReport } {
  const level = opts.level ?? 0;
  const report = blankReport();
  const catalog = new Map(catalogList.map((c) => [c.id, c]));
  const box = shellBox(doc, level);
  const onLevel = (x: { level: number }) => x.level === level;
  const layout = opts.mode === 'layout';

  // ---- walls
  const keepWalls = doc.walls.filter((w) => !onLevel(w) || w.kind === 'exterior' || !layout);
  const levelFixed = keepWalls.filter(onLevel);
  const refGeom = new Map<string, Seg>();
  for (const w of doc.walls) refGeom.set(w.id, w);
  let newWalls: Wall[] = [];
  if (layout) {
    const raw = opt.walls.map((w) => {
      const seg = { a: { x: w.x1, y: w.y1 }, b: { x: w.x2, y: w.y2 } };
      refGeom.set(w.ref, seg);
      return { id: newId('w'), level, ...seg, thickness: INT_WALL, kind: 'interior' as const };
    });
    // Ends that stray outside the shell come back to the exterior centre lines.
    const ext = { x0: box.x0 - EXT_WALL / 2, y0: box.y0 - EXT_WALL / 2, x1: box.x1 + EXT_WALL / 2, y1: box.y1 + EXT_WALL / 2 };
    const pin = (p: Vec2) => ({ x: Math.min(ext.x1, Math.max(ext.x0, p.x)), y: Math.min(ext.y1, Math.max(ext.y0, p.y)) });
    const pinned = raw.map((w) => ({ ...w, a: pin(w.a), b: pin(w.b) }));
    newWalls = cleanWalls(pinned, { fixed: levelFixed, weld: 0.15, gap: 0.35, minLen: 0.3 });
    report.droppedWalls = raw.length - newWalls.length > 0 ? raw.length - newWalls.length : 0;
  }
  // The core's join pass: new ends that stop within 2 cm of a joint or another wall's line land exactly on it.
  const walls = newWalls.length ? coreSnap([...keepWalls, ...newWalls]) : keepWalls;
  const levelWalls = walls.filter(onLevel);

  // ---- openings: keep those whose wall survived; place the new ones by their point on the (old) wall
  const wallIds = new Set(walls.map((w) => w.id));
  const keptOpenings = doc.openings.filter((o) => wallIds.has(o.wallId));
  const loose: LooseOpening[] = [];
  for (const o of opt.openings) {
    const g = refGeom.get(o.wall);
    const hasOpenings = catalogList.some((c) => isOpeningCat(c));
    const typeOk = hasOpenings ? isOpeningCat(catalog.get(o.type)) : DEFAULT_OPENING_IDS.includes(o.type);
    if (!g || !typeOk) {
      report.droppedOpenings++;
      continue;
    }
    const L = len(g);
    const at = L ? { x: g.a.x + ((g.b.x - g.a.x) * Math.min(L, Math.max(0, o.t))) / L, y: g.a.y + ((g.b.y - g.a.y) * Math.min(L, Math.max(0, o.t))) / L } : g.a;
    loose.push({ kind: o.kind, type: o.type, at, width: o.width, swingLeft: o.swingLeft, hinge: o.hinge, wallId: doc.walls.some((w) => w.id === o.wall) ? o.wall : undefined });
  }
  const placed = attachOpenings(loose, levelWalls, catalog, 0.45);
  report.droppedOpenings += placed.dropped;
  // New openings must not sit on top of kept ones on the same wall.
  const openings = [...keptOpenings];
  for (const o of placed.openings) {
    const clash = openings.some((k) => k.wallId === o.wallId && Math.abs(k.t - o.t) < (k.width + o.width) / 2 + 0.05);
    if (clash) report.droppedOpenings++;
    else openings.push(o);
  }

  // ---- rooms
  let rooms: Room[] = doc.rooms;
  if (layout) {
    const fresh = opt.rooms.map<Room>((r) => ({ id: newId('r'), level, name: r.name, kind: r.kind, seed: fixSeed({ x: r.x, y: r.y }, box, levelWalls), ...(r.floor ? { floor: r.floor } : {}) }));
    const seeds = fresh.length ? fresh : [{ id: newId('r'), level, name: 'Studio', kind: 'studio' as RoomKind, seed: { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 } }];
    rooms = [...doc.rooms.filter((r) => !onLevel(r)), ...seeds];
  }

  // ---- items
  const keptItems = doc.items.filter((i) => !onLevel(i) || i.locked);
  const fresh: Item[] = [];
  for (const it of opt.items) {
    const cat = catalog.get(it.type);
    if (!cat || isOpeningCat(cat)) {
      report.droppedItems++;
      continue;
    }
    const size = sizeFor(it, cat);
    const elev = it.elev >= 0 ? it.elev : cat.defaultElev ?? (cat.mount === 'ceiling' ? Math.max(0, doc.footprint.ceiling - size.h) : cat.mount === 'counter' ? 0.91 : cat.mount === 'wall' ? 1.2 : 0);
    let item: Item = {
      id: newId('i'),
      type: cat.id,
      level,
      pos: { x: it.x, y: it.y },
      rot: snapQuarter(it.rot * DEG),
      size,
      elev,
      ...(it.finish ? { finish: it.finish } : {}),
      ...(it.label ? { label: it.label } : {}),
      ...(it.lift ? { lift: true } : {}),
      ...(it.accent ? { accent: true } : {}),
    };
    // Wall-relative placement: the wall the model named (shell id or new wall ref) wins; else the nearest face.
    const role = roleFor(item, cat);
    const named = it.against ? refGeom.get(it.against) : undefined;
    const only = named ? wallFor(named, levelWalls, item.pos) : [];
    const backed = only.length ? snapBack(item, levelWalls, { only, reach: 1.5, turn: true }) : item;
    if (backed !== item) item = backed;
    else if (cat.mount === 'wall') item = backToWall(item, levelWalls);
    else if (BACKED_ROLES.has(role) && cat.mount !== 'ceiling') item = snapBack(item, levelWalls, { reach: 0.45, turn: TURNABLE.has(role) });
    fresh.push(clampInside(item, box));
  }
  const before = new Map(fresh.map((i) => [i.id, i.pos]));
  const roles = new Map([...keptItems, ...fresh].map((i) => [i.id, roleFor(i, catalog.get(i.type))]));
  const KITCHEN = new Set<Role>(['counter', 'sink', 'range', 'fridge', 'dishwasher']);
  const resolveOpts: ResolveOpts = {
    halo: (i) => haloOf(i, roles.get(i.id) ?? 'other'),
    shareHalo: (p, q) => KITCHEN.has(roles.get(p.id)!) && KITCHEN.has(roles.get(q.id)!),
    backed: (i) => (BACKED_ROLES.has(roles.get(i.id)!) || catalog.get(i.type)?.mount === 'wall') && backGapOf(i, levelWalls) < 0.03,
  };
  // Door swings and a walk-through strip each side of every door stay clear.
  const zones: Box[] = [];
  for (const o of openings) {
    if (o.kind === 'window') continue;
    const w = levelWalls.find((x) => x.id === o.wallId);
    if (!w) continue;
    const op = doorOp(o, w.kind === 'exterior', catalog.get(o.type) as CatalogItem | undefined);
    if (swings(op)) for (const sec of swingSectors(o, w, op)) zones.push(bboxOf(sec));
    const L = len(w);
    const u = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
    const c = { x: w.a.x + u.x * o.t, y: w.a.y + u.y * o.t };
    const half = { x: Math.abs(u.x) * (o.width / 2) + Math.abs(u.y) * (w.thickness / 2 + 0.45), y: Math.abs(u.y) * (o.width / 2) + Math.abs(u.x) * (w.thickness / 2 + 0.45) };
    zones.push(boxOf(c, half.x, half.y));
  }
  // Upstairs: the stair hole from the level below stays clear.
  if (level > 0)
    for (const st of doc.items.filter((i) => i.level === level - 1 && roleFor(i, catalog.get(i.type)) === 'stair')) {
      const h = halfOf(st);
      zones.push(boxOf(st.pos, h.hx, h.hy));
    }
  resolveOpts.zones = zones;
  let solved = resolveOverlaps([...keptItems.filter(onLevel), ...fresh], catalog, box, levelWalls, 40, resolveOpts);
  // Nudging can pull a backed piece off its wall: put it back (perpendicular only) and settle once more.
  const resnapped = solved.items.map((i) => {
    if (i.locked || !before.has(i.id)) return i;
    const r = roles.get(i.id)!;
    if (!BACKED_ROLES.has(r) || catalog.get(i.type)?.mount === 'ceiling') return i;
    const s2 = catalog.get(i.type)?.mount === 'wall' ? backToWall(i, levelWalls) : snapBack(i, levelWalls, { reach: 0.45 });
    return dist(s2.pos, i.pos) > 0.005 && quarter(s2.rot) === quarter(i.rot) ? s2 : i;
  });
  if (resnapped.some((x, k) => x !== solved.items[k])) solved = resolveOverlaps(resnapped, catalog, box, levelWalls, 20, resolveOpts);
  // Still overlapping: hard overlaps beat everything soft (wall backing, clear floor), so one plain pass.
  if (solved.overlaps) {
    const plain = resolveOverlaps(solved.items, catalog, box, levelWalls, 20);
    if (plain.overlaps < solved.overlaps) solved = plain;
  }
  report.overlaps = solved.overlaps;
  const freshIds = new Set(fresh.map((i) => i.id));
  const finalFresh = solved.items.filter((i) => freshIds.has(i.id));
  report.movedItems = finalFresh.filter((i) => dist(i.pos, before.get(i.id)!) > 0.05).length;
  const innerBoxes = levelWalls.filter((w) => w.kind === 'interior').map(wallBox).filter((b): b is Box => !!b);
  report.crossing = finalFresh.filter((i) => {
    if (!collides({ item: i, cat: catalog.get(i.type) })) return false;
    const h = halfOf(i);
    return innerBoxes.some((b) => {
      const o = overlap(boxOf(i.pos, h.hx, h.hy), b);
      return o.ox > 0.01 && o.oy > 0.01;
    });
  }).length;
  const items = [...keptItems, ...finalFresh];

  // ---- finishes
  const f = opt.finishes;
  const finishes = { ...doc.finishes };
  for (const k of FINISH_SLOTS) if (f?.[k]) finishes[k] = f[k];

  const core = finalize({ ...doc, walls, openings, rooms, items, finishes, meta: { ...doc.meta, source: 'ai' } });
  report.droppedOpenings += core.removedOpenings;

  if (report.droppedItems) report.notes.push(`${plural(report.droppedItems, 'piece')} not in the catalog ${report.droppedItems === 1 ? 'was' : 'were'} left out.`);
  if (report.droppedOpenings) report.notes.push(`${plural(report.droppedOpenings, 'door or window', 'doors or windows')} could not be placed on a wall.`);
  if (report.droppedWalls) report.notes.push(`${plural(report.droppedWalls, 'wall')} merged or removed while squaring the plan.`);
  if (report.overlaps) report.notes.push(`${plural(report.overlaps, 'pair')} of pieces still overlap; move them by hand.`);
  if (report.crossing) report.notes.push(`${plural(report.crossing, 'piece')} too big for ${report.crossing === 1 ? 'its' : 'their'} room ${report.crossing === 1 ? 'crosses' : 'cross'} a wall.`);
  report.notes.push(...core.warnings);

  return { doc: core.doc, report };
}

function sizeFor(it: { w: number; d: number; h: number }, cat: CatalogLite) {
  const pick = (v: number, dflt: number, lo?: number, hi?: number) => {
    const x = v > 0 ? v : dflt;
    const min = lo ?? dflt * 0.5;
    const max = hi ?? dflt * 2;
    return Math.min(max, Math.max(min, x));
  };
  return { w: pick(it.w, cat.size.w, cat.min?.w, cat.max?.w), d: pick(it.d, cat.size.d, cat.min?.d, cat.max?.d), h: pick(it.h, cat.size.h, cat.min?.h, cat.max?.h) };
}

// ------------------------------------------------------------------ import -> doc
export interface ImportOpts {
  /** Scale from the user's "this wall is __ ft" step: wins over everything. */
  metresPerPixel?: number;
  /** Overall outside width (metres) if known. */
  knownWidthM?: number;
  name?: string;
  catalog?: CatalogLite[];
}

export interface PlanOutcome {
  doc: DesignDoc;
  confidence: number;
  notes: string[];
  scale: { metresPerPixel: number; source: ScaleSource | 'user' };
  /** The cleaned plan back in image pixels, for the preview overlay. */
  overlay: { walls: (Seg & { exterior: boolean; id: string })[]; openings: { x: number; y: number; kind: Opening['kind']; width: number }[]; rooms: { x: number; y: number; name: string }[] };
}

const median = (v: number[]) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Pick metres per pixel: the user's wall > known overall width > the model's reading > door widths > 9 m wide. */
export function chooseScale(raw: ImportRaw, opts: ImportOpts): { mpp: number; source: ScaleSource | 'user'; note: string } {
  const ext = raw.walls.filter((w) => w.exterior);
  const pool = ext.length >= 3 ? ext : raw.walls;
  const xs = pool.flatMap((w) => [w.x1, w.x2]);
  const ys = pool.flatMap((w) => [w.y1, w.y2]);
  const wPx = xs.length ? Math.max(...xs) - Math.min(...xs) : raw.imageWidth;
  const hPx = ys.length ? Math.max(...ys) - Math.min(...ys) : raw.imageHeight;
  const plausible = (mpp: number) => mpp > 0 && wPx * mpp >= 2.5 && wPx * mpp <= 40 && hPx * mpp >= 2 && hPx * mpp <= 40;
  if (opts.metresPerPixel && opts.metresPerPixel > 0) return { mpp: opts.metresPerPixel, source: 'user', note: 'Scale from the wall length you entered.' };
  if (opts.knownWidthM && opts.knownWidthM > 0 && wPx > 0) {
    // the known width is outside to outside; the traced lines are wall centres
    return { mpp: Math.max(0.1, opts.knownWidthM - EXT_WALL) / wPx, source: 'known_width', note: `Scale from the overall width you gave (${opts.knownWidthM.toFixed(2)} m).` };
  }
  // Dimension strings with their pixel spans: our own division, median over all of them.
  const fromDims = (raw.dims ?? []).map((d) => d.metres / Math.hypot(d.x2 - d.x1, d.y2 - d.y1)).filter((v) => Number.isFinite(v) && v > 0);
  if (fromDims.length) {
    const mpp = median(fromDims);
    const agree = fromDims.filter((v) => Math.abs(v / mpp - 1) < 0.08).length;
    if (plausible(mpp) && (agree >= 2 || fromDims.length === 1)) {
      const shown = (raw.dims ?? []).slice(0, 2).map((d) => d.text).filter(Boolean).join(', ');
      return { mpp, source: 'dimension', note: `Scale from ${fromDims.length === 1 ? 'the dimension' : `${agree} of ${fromDims.length} dimensions`} on the plan${shown ? ` (${shown})` : ''}.` };
    }
  }
  if (plausible(raw.metresPerPixel) && raw.scaleSource !== 'assumed') return { mpp: raw.metresPerPixel, source: raw.scaleSource, note: raw.scaleEvidence ? `Scale: ${raw.scaleEvidence}` : `Scale read from the plan (${raw.scaleSource}).` };
  const doors = raw.openings.filter((o) => o.kind === 'door' && o.widthPx > 0).map((o) => o.widthPx);
  if (doors.length >= 2) {
    const mpp = 0.84 / median(doors);
    if (plausible(mpp)) return { mpp, source: 'door', note: 'Scale guessed from door widths (about 33 in). Check it with a known wall.' };
  }
  if (plausible(raw.metresPerPixel)) return { mpp: raw.metresPerPixel, source: raw.scaleSource, note: 'Scale is a guess. Set it with a wall you know.' };
  return { mpp: wPx > 0 ? (9 - EXT_WALL) / wPx : 0.01, source: 'assumed', note: 'No scale found: assumed 9 m (30 ft) wide outside. Set it with a wall you know.' };
}

/**
 * The model's pixel trace -> a DesignDoc in metres: scale, clean (Douglas-Peucker, square up, line up, weld, close
 * gaps, merge), classify exterior walls, move the outline to the origin, attach openings, place room seeds.
 */
export function planToDoc(raw: ImportRaw, opts: ImportOpts = {}): PlanOutcome {
  const catalogList = opts.catalog ?? [];
  const catalog = new Map(catalogList.map((c) => [c.id, c]));
  const notes: string[] = [];
  const first = chooseScale(raw, opts);
  const { source, note } = first;
  let mpp = first.mpp;
  notes.push(note);

  type W = Seg & { exterior: boolean };
  const trace = (k: number) => {
    const metric: W[] = raw.walls.map((w) => ({ a: { x: w.x1 * k, y: w.y1 * k }, b: { x: w.x2 * k, y: w.y2 * k }, exterior: w.exterior }));
    let c = cleanWalls(metric, { weld: 0.15, gap: 0.3, minLen: 0.25, dp: 0.06 });
    // A wall traced as two pieces, one each side of a door, is one wall with the door in it.
    const bridged = bridgeGaps(c, raw.openings.map((o) => ({ x: o.x * k, y: o.y * k })), 2.6);
    if (bridged.length !== c.length) c = cleanWalls(bridged, { weld: 0.15, gap: 0.3, minLen: 0.25 });
    return { metric, clean: c };
  };
  let { metric, clean } = trace(mpp);
  // A known or assumed overall width is outside to outside of the CLEANED outline (raw traces wobble): refit once.
  const target = source === 'known_width' ? opts.knownWidthM! - EXT_WALL : source === 'assumed' ? 9 - EXT_WALL : 0;
  if (target > 0 && clean.length) {
    const xs0 = clean.flatMap((w) => [w.a.x, w.b.x]);
    const widthPx = (Math.max(...xs0) - Math.min(...xs0)) / mpp;
    if (widthPx > 0) {
      mpp = target / widthPx;
      ({ metric, clean } = trace(mpp));
    }
  }
  const m = (v: number) => v * mpp;
  if (!clean.length) {
    const fallback = 6;
    notes.push('No walls were found, so this is an empty 6 m square to start from.');
    clean = [
      { a: { x: 0, y: 0 }, b: { x: fallback, y: 0 }, exterior: true },
      { a: { x: fallback, y: 0 }, b: { x: fallback, y: fallback }, exterior: true },
      { a: { x: fallback, y: fallback }, b: { x: 0, y: fallback }, exterior: true },
      { a: { x: 0, y: fallback }, b: { x: 0, y: 0 }, exterior: true },
    ];
  }

  // Exterior: on the outline box, or flagged by the model and mostly overlapping a flagged trace.
  const xs = clean.flatMap((w) => [w.a.x, w.b.x]);
  const ys = clean.flatMap((w) => [w.a.y, w.b.y]);
  const bb = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  const onOutline = (w: Seg) => {
    const ax = axisOf(w);
    return (ax === 'v' && (Math.abs(w.a.x - bb.x0) < 0.1 || Math.abs(w.a.x - bb.x1) < 0.1)) || (ax === 'h' && (Math.abs(w.a.y - bb.y0) < 0.1 || Math.abs(w.a.y - bb.y1) < 0.1));
  };
  const flagged = metric.filter((w) => w.exterior);
  const exteriorish = (w: Seg) => flagged.some((f) => project(w.a, f).d < 0.2 && project(w.b, f).d < 0.2) || flagged.some((f) => project(f.a, w).d < 0.2 && project(f.b, w).d < 0.2);
  clean = clean.map((w) => ({ ...w, exterior: onOutline(w) || (flagged.length > 0 && exteriorish(w)) }));

  // Move so the outline's outer top-left corner is the origin (centre lines sit half a wall inside).
  const dx = EXT_WALL / 2 - bb.x0;
  const dy = EXT_WALL / 2 - bb.y0;
  const shift = (p: Vec2) => ({ x: p.x + dx, y: p.y + dy });
  const w = bb.x1 - bb.x0 + EXT_WALL;
  const d = bb.y1 - bb.y0 + EXT_WALL;
  // Millimetre coordinates, then the core's join pass so T and L joints are exact in its own terms.
  const walls: Wall[] = coreSnap(clean.map((s) => ({ id: newId('w'), level: 0, a: rp(shift(s.a)), b: rp(shift(s.b)), thickness: s.exterior ? EXT_WALL : INT_WALL, kind: s.exterior ? 'exterior' : 'interior' })));

  const loose: LooseOpening[] = raw.openings.map((o) => ({ kind: o.kind, type: openingType(o.kind, o.style, catalogList), at: shift({ x: m(o.x), y: m(o.y) }), width: m(o.widthPx), hinge: 'a', swingLeft: false }));
  const att = attachOpenings(loose, walls, catalog, 0.5);
  if (att.dropped) notes.push(`${plural(att.dropped, 'door or window', 'doors or windows')} did not sit on a wall and ${att.dropped === 1 ? 'was' : 'were'} left out.`);

  const box: Box = { x0: EXT_WALL, y0: EXT_WALL, x1: w - EXT_WALL, y1: d - EXT_WALL };
  const rooms: Room[] = raw.rooms.map((r) => ({ id: newId('r'), level: 0, name: titleCase(r.name), kind: r.kind, seed: fixSeed(shift({ x: m(r.x), y: m(r.y) }), box, walls) }));
  if (!rooms.length) rooms.push({ id: newId('r'), level: 0, name: 'Studio', kind: 'studio', seed: { x: w / 2, y: d / 2 } });

  // Area check against written areas: a big mismatch means the scale is off.
  const written = raw.rooms.filter((r) => r.areaSqft > 0).reduce((s, r) => s + r.areaSqft, 0);
  const outline = (w * d) / (0.3048 * 0.3048);
  if (written > 0 && (written > outline * 1.15 || written < outline * 0.45)) notes.push(`Room areas written on the plan (${Math.round(written)} sq ft) do not match the traced size (${Math.round(outline)} sq ft). Check the scale.`);

  let confidence = raw.confidence;
  if (source === 'assumed') confidence *= 0.6;
  else if (source === 'door') confidence *= 0.85;
  if (raw.openings.length && att.dropped / raw.openings.length > 0.3) confidence *= 0.85;
  confidence = Math.round(Math.min(1, Math.max(0, confidence)) * 100) / 100;

  const now = new Date().toISOString();
  const draft: DesignDoc = {
    version: 1,
    id: newId('d'),
    name: opts.name ?? 'Imported plan',
    footprint: {
      w: round(w),
      d: round(d),
      stories: 1,
      ceiling: 2.74,
      floorDepth: 0.3,
      roof: { form: 'gable', pitchDeg: 30, ridgeAxis: w >= d ? 'x' : 'y', overhang: 0.3 },
    },
    walls,
    openings: att.openings.map((o) => ({ ...o, t: round(o.t), width: round(o.width) })),
    items: [],
    rooms,
    finishes: {},
    meta: { source: 'import', createdAt: now, updatedAt: now },
  };

  const core = finalize(draft);
  const doc = core.doc;
  if (core.removedOpenings) notes.push(`${plural(core.removedOpenings, 'door or window', 'doors or windows')} did not fit ${core.removedOpenings === 1 ? 'its' : 'their'} wall and ${core.removedOpenings === 1 ? 'was' : 'were'} left out.`);
  notes.push(...core.warnings);

  const px = (p: Vec2) => ({ x: (p.x - dx) / mpp, y: (p.y - dy) / mpp });
  return {
    doc,
    confidence,
    notes: [...notes, ...raw.notes],
    scale: { metresPerPixel: mpp, source },
    overlay: {
      walls: doc.walls.map((x) => ({ id: x.id, a: px(x.a), b: px(x.b), exterior: x.kind === 'exterior' })),
      openings: doc.openings.map((o) => {
        const wl = doc.walls.find((x) => x.id === o.wallId)!;
        const L = len(wl);
        return { ...px({ x: wl.a.x + ((wl.b.x - wl.a.x) * o.t) / L, y: wl.a.y + ((wl.b.y - wl.a.y) * o.t) / L }), kind: o.kind, width: o.width / mpp };
      }),
      rooms: doc.rooms.map((r) => ({ ...px(r.seed), name: r.name })),
    },
  };
}

const round = (v: number) => Math.round(v * 1000) / 1000;
const rp = (p: Vec2) => ({ x: round(p.x), y: round(p.y) });

/** Metres per pixel from a picked wall (pixels) and its real length in feet. */
export const scaleFromWall = (wallPx: Seg, feet: number) => (feet * 0.3048) / Math.max(1e-6, len(wallPx));
