// Design Studio ops: pure doc → doc edits. Use them through the store: edit((d) => moveItems(d, ids, delta)).
//
// Rules every op keeps (ops.test.ts):
// - Never mutates its input. Returns the SAME doc object when nothing changes, so the store makes no undo step.
// - Arrays an op does not touch keep their identity (geometry caches and React memo rely on that).
// - Locked items are not moved, rotated, resized or deleted by these ops (patchItem can still change them).
// - Openings always reference an existing wall and fit on it (clear of ends, joins and each other) after any wall
//   op; walls ops keep joins (L corners follow, T stems stay on the wall they meet); room seeds follow their room.
// - New ids: pass `id` (or `out` for several) when the caller needs to select what it made.
// - An opening that no longer fits after a wall op slides to the nearest free spot; if no spot is wide enough it
//   narrows to the widest free gap (≥ MIN_OPENING), else it is removed.
// - Drags: apply the op to the doc at drag START each move, not to the running doc, so clamps do not pile up:
//     const start = useDesign.getState().doc;            // on pointerdown
//     edit(() => moveWallEndpoint(start, id, 'b', p), { transient: true });   // on pointermove
//     commit();                                          // on pointerup
import type { CatalogItem } from './contracts';
import {
  EXT_WALL, INT_WALL, newId,
  type CatalogId, type DesignDoc, type Footprint, type Id, type Item, type Opening, type OpeningKind, type Room,
  type RoomKind, type Size3, type Vec2, type Wall,
} from './model';
import {
  JOIN_TOL, MIN_WALL, OPENING_GAP, clampOpeningHeight, closestOnSeg, faceAt, fitOpening, itemBounds, levelFaces, maxOpeningWidth,
  lineIntersect, nearestWall, normAngle, openingSpan, openingTarget, polyBounds, polyCentroid, rotFacing, snapItem, snapPoint, clearOfWalls,
  vAdd, vDist, vDot, vEq, vNorm, vRot, vScale, vSub, wallDir, wallHeight, wallJoins, wallLength, wallNormal, wallParam,
  wallPoint, wallSide, itemCorners, type Bounds, type PlanFace, type SnapOpts,
} from './geometry';

/** What ops need from a catalog entry (a full CatalogItem fits). */
export type CatalogDefaults = Pick<CatalogItem, 'size'> &
  Partial<Pick<CatalogItem, 'mount' | 'defaultElev' | 'opening' | 'min' | 'max' | 'name'>>;
export interface OpeningDefaults { kind: OpeningKind; width: number; height: number; sill?: number }

export const ROOM_NAMES: Record<RoomKind, string> = {
  living: 'Living', kitchen: 'Kitchen', dining: 'Dining', bedroom: 'Bedroom', bath: 'Bath', laundry: 'Laundry',
  closet: 'Closet', hall: 'Hall', office: 'Office', studio: 'Studio', other: 'Room',
};
/** Footprint sides are kept within these (metres). */
export const MIN_SIDE = 2.4;
export const MAX_SIDE = 40;
const MIN_SIZE = 0.02;
/** Narrowest opening kept when a wall op squeezes one (metres). */
export const MIN_OPENING = 0.3;
const MAX_SIZE = 30;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const finV = (p: Vec2 | null | undefined): p is Vec2 => !!p && fin(p.x) && fin(p.y);
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const r9 = (v: number) => Math.round(v * 1e9) / 1e9;
const r9v = (p: Vec2): Vec2 => ({ x: r9(p.x), y: r9(p.y) });

// ------------------------------------------------------------------ internal plumbing
function withWalls(doc: DesignDoc, walls: Wall[]): DesignDoc {
  return { ...doc, walls };
}
function replaceWalls(doc: DesignDoc, next: Map<Id, Wall>): DesignDoc {
  if (!next.size) return doc;
  return withWalls(doc, doc.walls.map((w) => next.get(w.id) ?? w));
}
const setEnd = (w: Wall, end: 'a' | 'b', p: Vec2): Wall => (end === 'a' ? { ...w, a: r9v(p) } : { ...w, b: r9v(p) });

/**
 * After walls change: T stems that ended on a changed wall follow it (along their own line), openings on changed
 * walls keep their place in plan and re-fit, room seeds follow their rooms. `changed` = ids of walls whose geometry
 * changed between before and after.
 */
function settleWalls(
  before: DesignDoc,
  after: DesignDoc,
  changed: Set<Id>,
  opts: { stems?: boolean; mapOpening?: (p: Vec2) => Vec2; allowShort?: boolean } = {},
): DesignDoc {
  let doc = after;
  if (opts.stems !== false) doc = reanchorStems(before, doc, changed);
  // A stem squeezed to nothing (or a wall collapsed): refuse the whole op.
  if (!opts.allowShort && doc.walls.some((w) => changed.has(w.id) && wallLength(w) < MIN_WALL)) return before;
  doc = reprojectOpenings(before, doc, changed, opts.mapOpening);
  doc = refitOpenings(doc);
  return fixRoomSeeds(before, doc);
}

/**
 * Make every opening fit its wall again (after joins or lengths changed): slide to the nearest free spot, else
 * narrow to the widest free gap (≥ MIN_OPENING), else remove. Sill/height re-clamped. Same doc when all fit.
 */
export function refitOpenings(doc: DesignDoc): DesignDoc {
  if (!doc.openings.length) return doc;
  const walls = new Map(doc.walls.map((w) => [w.id, w] as const));
  let list = doc.openings;
  let touched = false;
  for (const o0 of doc.openings) {
    const w = walls.get(o0.wallId);
    const cur = list.find((x) => x.id === o0.id)!;
    const ctx = { walls: doc.walls, openings: list };
    let next: Opening | null = cur;
    if (!w) next = null;
    else {
      let t = fitOpening(ctx, w, cur.t, cur.width, { ignore: cur.id });
      let width = cur.width;
      if (t === null) {
        const room = Math.floor(maxOpeningWidth(ctx, w, { ignore: cur.id }) * 1000) / 1000;
        if (room >= MIN_OPENING) {
          width = Math.min(width, room);
          t = fitOpening(ctx, w, cur.t, width, { ignore: cur.id });
        }
      }
      if (t === null) next = null;
      else {
        const hs = clampOpeningHeight(cur, wallHeight(doc, w));
        if (Math.abs(t - cur.t) > 1e-9 || width !== cur.width || hs.sill !== cur.sill || hs.height !== cur.height) {
          next = { ...cur, t: r9(t), width, ...hs };
        }
      }
    }
    if (next === cur) continue;
    touched = true;
    list = next ? list.map((x) => (x.id === cur.id ? next! : x)) : list.filter((x) => x.id !== cur.id);
  }
  return touched ? { ...doc, openings: list } : doc;
}

function reanchorStems(before: DesignDoc, after: DesignDoc, changed: Set<Id>): DesignDoc {
  const bWalls = new Map(before.walls.map((w) => [w.id, w] as const));
  const aWalls = new Map(after.walls.map((w) => [w.id, w] as const));
  const moves = new Map<Id, Wall>();
  for (const j of wallJoins(before.walls)) {
    const th = j.through.find((x) => changed.has(x.wallId));
    if (!th) continue;
    const T1 = aWalls.get(th.wallId);
    if (!T1) continue;
    for (const e of j.ends) {
      if (changed.has(e.wallId)) continue;
      const S0 = bWalls.get(e.wallId);
      const S1 = moves.get(e.wallId) ?? aWalls.get(e.wallId);
      if (!S0 || !S1) continue;
      const old = e.end === 'a' ? S0.a : S0.b;
      const hit = lineIntersect(old, wallDir(S0), T1.a, vSub(T1.b, T1.a));
      const p = hit && vDist(hit.point, old) < 10 ? hit.point : closestOnSeg(old, T1.a, T1.b).point;
      if (vEq(p, old, 1e-12)) continue;
      moves.set(e.wallId, setEnd(S1, e.end, p));
    }
  }
  if (!moves.size) return after;
  for (const id of moves.keys()) changed.add(id);
  return replaceWalls(after, moves);
}

function reprojectOpenings(before: DesignDoc, after: DesignDoc, changed: Set<Id>, mapP?: (p: Vec2) => Vec2): DesignDoc {
  if (!after.openings.some((o) => changed.has(o.wallId))) return after;
  const bWalls = new Map(before.walls.map((w) => [w.id, w] as const));
  const aWalls = new Map(after.walls.map((w) => [w.id, w] as const));
  const openings = after.openings.slice();
  let touched = false;
  for (let i = 0; i < openings.length; i++) {
    const o = openings[i];
    if (!changed.has(o.wallId)) continue;
    const Wb = bWalls.get(o.wallId), Wa = aWalls.get(o.wallId);
    if (!Wb || !Wa) continue;
    let p = wallPoint(Wb, o.t);
    if (mapP) p = mapP(p);
    const want = wallParam(Wa, p);
    // Fitting happens in refitOpenings once every opening has its new place.
    if (Math.abs(want - o.t) > 1e-12) {
      openings[i] = { ...o, t: r9(want) };
      touched = true;
    }
  }
  return touched ? { ...after, openings } : after;
}

/** Room seeds that left every closed loop go to the loop that best matches their old one. */
function fixRoomSeeds(before: DesignDoc, after: DesignDoc): DesignDoc {
  if (before.walls === after.walls || !after.rooms.length) return after;
  let moved = false;
  const rooms = after.rooms.map((r) => {
    if (faceAt(after, r.seed, r.level)) return r;
    const old = faceAt(before, r.seed, r.level);
    const all = levelFaces(after, r.level);
    if (!all.length) return r;
    // Prefer real rooms over slivers left by odd wall moves.
    const real = all.filter((f) => f.area >= 0.25);
    const faces = real.length ? real : all;
    const c0 = old ? polyCentroid(old.poly) : r.seed;
    const a0 = old?.grossArea ?? 0;
    let best: PlanFace | null = null, score = Infinity;
    for (const f of faces) {
      const s = vDist(polyCentroid(f.poly), c0) + Math.abs(f.grossArea - a0) / 10;
      if (s < score) { score = s; best = f; }
    }
    if (!best) return r;
    moved = true;
    return { ...r, seed: r9v(best.label) };
  });
  return moved ? { ...after, rooms } : after;
}

// ------------------------------------------------------------------ items
export interface AddItemOpts {
  id?: Id;
  level?: number;
  rot?: number;
  label?: string;
  finish?: string;
  /** Back the piece onto the nearest wall within `reach` (default: when the catalog mount is 'wall'). */
  toWall?: boolean;
  /** How far to look for a wall (wall pieces, doors, windows), metres. Default 1. */
  reach?: number;
  /** Doors only. */
  swingLeft?: boolean;
  hinge?: 'a' | 'b';
}

/** Default elevation for a mount type. */
export function defaultElev(defaults: CatalogDefaults, ceiling: number): number {
  if (fin(defaults.defaultElev)) return Math.max(0, defaults.defaultElev);
  const h = defaults.size.h;
  switch (defaults.mount) {
    case 'ceiling': return Math.max(0, ceiling - h);
    case 'counter': return 0.91;
    case 'wall': return Math.max(0, 1.5 - h / 2);
    default: return 0;
  }
}

function cleanSize(s: Partial<Size3>, base: Size3, min?: Partial<Size3>, max?: Partial<Size3>): Size3 {
  const one = (k: keyof Size3) => {
    const v = fin(s[k]) ? s[k]! : base[k];
    return r9(clamp(v, Math.max(MIN_SIZE, min?.[k] ?? 0), Math.min(MAX_SIZE, max?.[k] ?? Infinity)));
  };
  return { w: one('w'), d: one('d'), h: one('h') };
}

/** Is the item's back already flush on a wall face (turned to face away from it), within 1 cm? */
function flushOnWall(doc: DesignDoc, it: Item): boolean {
  for (const w of doc.walls) {
    if (w.level !== it.level) continue;
    const L = wallLength(w);
    if (L < 1e-9) continue;
    const u = wallParam(w, it.pos);
    if (u < -1e-3 || u > L + 1e-3) continue;
    const n0 = wallNormal(w);
    const s = vDot(vSub(it.pos, w.a), n0);
    const n = s >= 0 ? n0 : vScale(n0, -1);
    if (Math.abs(Math.abs(s) - (w.thickness / 2 + it.size.d / 2)) > 0.01) continue;
    if (Math.abs(normAngle(rotFacing(n) - it.rot)) < 1e-3) return true;
  }
  return false;
}

/**
 * Drop a catalog piece at `pos`. Doors and windows (catalog `opening`) go onto the nearest wall where they fit
 * (no-op when there is none within reach); wall pieces back onto the nearest wall; ceiling pieces hang from the
 * ceiling.
 */
export function addItem(doc: DesignDoc, catalogId: CatalogId, pos: Vec2, defaults: CatalogDefaults, opts: AddItemOpts = {}): DesignDoc {
  if (!finV(pos) || !defaults?.size) return doc;
  const level = opts.level ?? 0;
  if (defaults.opening) {
    const hit = openingTarget(doc, pos, defaults.size.w, { level, maxDist: opts.reach ?? 1 });
    if (!hit) return doc;
    return addOpening(doc, hit.wall.id, catalogId, hit.t, defaults, { id: opts.id, swingLeft: opts.swingLeft, hinge: opts.hinge });
  }
  const size = cleanSize(defaults.size, { w: 1, d: 1, h: 1 }, defaults.min, defaults.max);
  let item: Item = {
    id: opts.id ?? newId('i'),
    type: catalogId,
    level,
    pos: r9v(pos),
    rot: normAngle(opts.rot ?? 0),
    size,
    elev: r9(defaultElev({ ...defaults, size }, doc.footprint.ceiling)),
  };
  if (opts.label) item.label = opts.label;
  if (opts.finish) item.finish = opts.finish;
  const wallMount = defaults.mount === 'wall';
  // Wall pieces (art, wall cabinets, shelves, mirrors, sconces, mini-splits) never float: they back onto the
  // nearest wall face on their level, front into the room, whatever the caller asked (QA #6). One the caller has
  // already backed onto a wall (the plan's ghost) stays on that wall.
  if (wallMount && !flushOnWall(doc, item)) {
    // Clicked outside the cottage: hang it on the inside of the nearest outside wall, not on the siding.
    const { w, d } = doc.footprint, m = 0.3;
    const inside = { x: clamp(item.pos.x, Math.min(m, w / 2), Math.max(w - m, w / 2)), y: clamp(item.pos.y, Math.min(m, d / 2), Math.max(d - m, d / 2)) };
    if (inside.x !== item.pos.x || inside.y !== item.pos.y) item = { ...item, pos: r9v(inside) };
  }
  if (wallMount ? !flushOnWall(doc, item) : opts.toWall) {
    const r = snapItem(doc, item, item.pos, { orient: true, tol: wallMount ? opts.reach ?? Infinity : opts.reach ?? 1, grid: 0, items: false });
    if (r.rot !== undefined) item = { ...item, pos: r9v(r.p), rot: r.rot };
  }
  // No body inside a wall (QA #15): push the footprint clear of wall bodies, toward the room.
  const clear = clearOfWalls(doc.walls, item, level, { inside: { x: doc.footprint.w / 2, y: doc.footprint.d / 2 } });
  if (clear !== item.pos) item = { ...item, pos: r9v(clear) };
  return { ...doc, items: [...doc.items, item] };
}

/**
 * Move by `delta`: items translate (locked ones stay), openings slide along their wall, walls translate keeping
 * their joins (neighbours stretch, T stems stay on), rooms' seeds move.
 */
export function moveItems(doc: DesignDoc, ids: readonly Id[], delta: Vec2, opts: { free?: boolean } = {}): DesignDoc {
  if (!finV(delta) || (delta.x === 0 && delta.y === 0) || !ids.length) return doc;
  const set = new Set(ids);
  if (!opts.free) delta = keepInside(doc, set, delta);
  if (delta.x === 0 && delta.y === 0) return doc;
  let next = doc;
  if (doc.items.some((it) => set.has(it.id) && !it.locked)) {
    next = { ...next, items: doc.items.map((it) => (set.has(it.id) && !it.locked ? { ...it, pos: r9v(vAdd(it.pos, delta)) } : it)) };
  }
  if (doc.rooms.some((r) => set.has(r.id))) {
    next = { ...next, rooms: doc.rooms.map((r) => (set.has(r.id) ? { ...r, seed: r9v(vAdd(r.seed, delta)) } : r)) };
  }
  const wallIds = doc.walls.filter((w) => set.has(w.id)).map((w) => w.id);
  for (const o of doc.openings) {
    if (!set.has(o.id) || set.has(o.wallId)) continue;
    const w = next.walls.find((x) => x.id === o.wallId);
    if (!w) continue;
    const cur = next.openings.find((x) => x.id === o.id)!;
    next = slideOpening(next, o.id, cur.t + vDot(delta, wallDir(w)));
  }
  if (wallIds.length) next = translateWalls(next, wallIds, delta);
  return next;
}
/**
 * Pieces that sit inside the cottage stay inside it (QA #19: a drag went straight through the outer wall): the move
 * is shortened, for the whole group at once, so every moved piece that was inside the exterior walls' inner faces
 * stays inside them. Pieces already outside (a patio set) move freely. `free` in moveItems skips this (Alt-drag).
 */
function keepInside(doc: DesignDoc, ids: Set<Id>, delta: Vec2): Vec2 {
  const { w, d } = doc.footprint;
  let lx = -Infinity, hx = Infinity, ly = -Infinity, hy = Infinity, any = false;
  for (const it of doc.items) {
    if (!ids.has(it.id) || it.locked) continue;
    const ext = doc.walls.filter((x) => x.kind === 'exterior' && x.level === it.level);
    if (!ext.length) continue;
    const t = Math.max(...ext.map((x) => x.thickness));
    const b = itemBounds(it);
    const tol = 0.01;
    if (b.minX < t - tol || b.maxX > w - t + tol || b.minY < t - tol || b.maxY > d - t + tol) continue;
    any = true;
    lx = Math.max(lx, Math.min(0, t - b.minX));
    hx = Math.min(hx, Math.max(0, w - t - b.maxX));
    ly = Math.max(ly, Math.min(0, t - b.minY));
    hy = Math.min(hy, Math.max(0, d - t - b.maxY));
  }
  if (!any) return delta;
  return { x: r9(clamp(delta.x, lx, hx)), y: r9(clamp(delta.y, ly, hy)) };
}

/** Alias of moveItems for arrow-key nudges. */
export const nudge = moveItems;

function slideOpening(doc: DesignDoc, id: Id, t: number): DesignDoc {
  const o = doc.openings.find((x) => x.id === id);
  const w = o && doc.walls.find((x) => x.id === o.wallId);
  if (!o || !w) return doc;
  const tt = fitOpening(doc, w, t, o.width, { ignore: id });
  if (tt === null || Math.abs(tt - o.t) < 1e-12) return doc;
  return { ...doc, openings: doc.openings.map((x) => (x.id === id ? { ...x, t: tt } : x)) };
}

function translateWalls(doc: DesignDoc, wallIds: readonly Id[], delta: Vec2): DesignDoc {
  const sel = new Set(wallIds);
  const next = new Map<Id, Wall>();
  const oldEnds: { p: Vec2; level: number }[] = [];
  for (const w of doc.walls) {
    if (!sel.has(w.id)) continue;
    next.set(w.id, { ...w, a: r9v(vAdd(w.a, delta)), b: r9v(vAdd(w.b, delta)) });
    oldEnds.push({ p: w.a, level: w.level }, { p: w.b, level: w.level });
  }
  // Neighbours whose end sat on a moved end follow it (L joins stay closed).
  for (const w of doc.walls) {
    if (sel.has(w.id)) continue;
    let cur = w;
    for (const end of ['a', 'b'] as const) {
      const p = cur[end];
      if (oldEnds.some((q) => q.level === w.level && vDist(p, q.p) <= JOIN_TOL)) cur = setEnd(cur, end, vAdd(p, delta));
    }
    if (cur !== w) {
      if (wallLength(cur) < MIN_WALL) return doc;
      next.set(w.id, cur);
    }
  }
  const changed = new Set(next.keys());
  const after = replaceWalls(doc, next);
  return settleWalls(doc, after, changed);
}

/** Rotate items by `angle` (radians, clockwise on screen): one item about its centre, several about their common
 *  centre (or each about its own with `each`). */
export function rotateItems(doc: DesignDoc, ids: readonly Id[], angle: number, opts: { pivot?: Vec2; each?: boolean } = {}): DesignDoc {
  if (!fin(angle) || Math.abs(normAngle(angle)) < 1e-12) return doc;
  const set = new Set(ids);
  const its = doc.items.filter((it) => set.has(it.id) && !it.locked);
  if (!its.length) return doc;
  let pivot = opts.pivot;
  if (!pivot && its.length > 1 && !opts.each) {
    const b = its.map((i) => itemBounds(i)).reduce((m, x) => ({
      minX: Math.min(m.minX, x.minX), minY: Math.min(m.minY, x.minY), maxX: Math.max(m.maxX, x.maxX), maxY: Math.max(m.maxY, x.maxY),
    }));
    pivot = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  }
  return {
    ...doc,
    items: doc.items.map((it) => {
      if (!set.has(it.id) || it.locked) return it;
      const pos = pivot && !opts.each ? r9v(vAdd(pivot, vRot(vSub(it.pos, pivot), angle))) : it.pos;
      return { ...it, pos, rot: normAngle(it.rot + angle) };
    }),
  };
}

/** Set an item's rotation (radians). */
export function setRotation(doc: DesignDoc, id: Id, rot: number): DesignDoc {
  const it = doc.items.find((x) => x.id === id);
  if (!it || it.locked || !fin(rot)) return doc;
  return rotateItems(doc, [id], normAngle(rot - it.rot));
}

/**
 * Resize an item. With `handle` (the corner/edge being dragged, in item-local signs: x -1 left / +1 right,
 * y -1 back / +1 front) the opposite side stays put; without it the item grows about its centre.
 * Sizes are clamped to `min`/`max` (catalog limits).
 */
export function resizeItem(
  doc: DesignDoc,
  id: Id,
  size: Partial<Size3>,
  opts: { handle?: { x: -1 | 0 | 1; y: -1 | 0 | 1 }; min?: Partial<Size3>; max?: Partial<Size3> } = {},
): DesignDoc {
  const it = doc.items.find((x) => x.id === id);
  if (!it || it.locked) return doc;
  const s = cleanSize(size, it.size, opts.min, opts.max);
  if (s.w === it.size.w && s.d === it.size.d && s.h === it.size.h) return doc;
  let pos = it.pos;
  if (opts.handle) {
    const local = { x: ((s.w - it.size.w) / 2) * opts.handle.x, y: ((s.d - it.size.d) / 2) * opts.handle.y };
    pos = r9v(vAdd(it.pos, vRot(local, it.rot)));
  }
  return { ...doc, items: doc.items.map((x) => (x.id === id ? { ...x, size: s, pos } : x)) };
}

/** Merge fields into an item (inspector). Size/rot are cleaned; works on locked items too. */
export function patchItem(doc: DesignDoc, id: Id, patch: Partial<Omit<Item, 'id'>>): DesignDoc {
  const it = doc.items.find((x) => x.id === id);
  if (!it) return doc;
  const next: Item = { ...it, ...patch, id };
  if (patch.size) next.size = cleanSize(patch.size, it.size);
  if (patch.rot !== undefined) next.rot = fin(patch.rot) ? normAngle(patch.rot) : it.rot;
  if (patch.pos !== undefined) next.pos = finV(patch.pos) ? r9v(patch.pos) : it.pos;
  if (patch.elev !== undefined) next.elev = fin(patch.elev) ? Math.max(0, patch.elev) : it.elev;
  for (const k of Object.keys(next) as (keyof Item)[]) if (next[k] === undefined) delete next[k];
  if (JSON.stringify(next) === JSON.stringify(it)) return doc;
  return { ...doc, items: doc.items.map((x) => (x.id === id ? next : x)) };
}

/**
 * Copy items (and walls with their openings, openings alone on their wall, rooms) shifted by `offset`
 * (default 0.3 m right and down). New ids are pushed to `out` in order.
 */
export function duplicate(doc: DesignDoc, ids: readonly Id[], opts: { offset?: Vec2; out?: Id[] } = {}): DesignDoc {
  const off = finV(opts.offset) ? opts.offset : { x: 0.3, y: 0.3 };
  const set = new Set(ids);
  const out = opts.out ?? [];
  const items: Item[] = [];
  for (const it of doc.items) {
    if (!set.has(it.id)) continue;
    const { locked: _l, ...rest } = it;
    const id = newId('i');
    items.push({ ...rest, id, pos: r9v(vAdd(it.pos, off)) });
    out.push(id);
  }
  const walls: Wall[] = [];
  const wallMap = new Map<Id, Id>();
  for (const w of doc.walls) {
    if (!set.has(w.id)) continue;
    const id = newId('w');
    wallMap.set(w.id, id);
    walls.push({ ...w, id, a: r9v(vAdd(w.a, off)), b: r9v(vAdd(w.b, off)) });
    out.push(id);
  }
  const openings: Opening[] = [];
  for (const o of doc.openings) {
    const nw = wallMap.get(o.wallId);
    if (nw) {
      const id = newId('o');
      openings.push({ ...o, id, wallId: nw });
      if (set.has(o.id)) out.push(id);
    }
  }
  const rooms: Room[] = [];
  for (const r of doc.rooms) {
    if (!set.has(r.id)) continue;
    const id = newId('r');
    rooms.push({ ...r, id, seed: r9v(vAdd(r.seed, off)) });
    out.push(id);
  }
  let next: DesignDoc = doc;
  if (items.length) next = { ...next, items: [...next.items, ...items] };
  // Copied walls may cross existing ones: openings make room.
  if (walls.length) next = refitOpenings({ ...next, walls: [...next.walls, ...walls], openings: [...next.openings, ...openings] });
  if (rooms.length) next = { ...next, rooms: [...next.rooms, ...rooms] };
  // Openings copied alone stay on their wall, next to the original.
  for (const o of doc.openings) {
    if (!set.has(o.id) || wallMap.has(o.wallId)) continue;
    const w = next.walls.find((x) => x.id === o.wallId);
    if (!w) continue;
    const step = o.width + OPENING_GAP * 2;
    const t = fitOpening(next, w, o.t + step, o.width) ?? fitOpening(next, w, o.t - step, o.width);
    if (t === null) continue;
    const id = newId('o');
    next = { ...next, openings: [...next.openings, { ...o, id, t }] };
    out.push(id);
  }
  // Report only what made it (a copied opening can be squeezed out by the refit).
  if (out.length) {
    const have = new Set([...next.walls, ...next.openings, ...next.items, ...next.rooms].map((x) => x.id));
    const keep = out.filter((id) => have.has(id));
    out.length = 0;
    out.push(...keep);
  }
  return next;
}

/** Delete ids: items (not locked), openings, rooms, and walls with their openings. */
export function deleteIds(doc: DesignDoc, ids: readonly Id[]): DesignDoc {
  if (!ids.length) return doc;
  const set = new Set(ids);
  const goneWalls = new Set(doc.walls.filter((w) => set.has(w.id)).map((w) => w.id));
  const items = doc.items.filter((x) => !set.has(x.id) || x.locked);
  const walls = goneWalls.size ? doc.walls.filter((w) => !goneWalls.has(w.id)) : doc.walls;
  const openings = doc.openings.filter((o) => !set.has(o.id) && !goneWalls.has(o.wallId));
  const rooms = doc.rooms.filter((r) => !set.has(r.id));
  const ch = items.length !== doc.items.length || walls !== doc.walls || openings.length !== doc.openings.length || rooms.length !== doc.rooms.length;
  if (!ch) return doc;
  return {
    ...doc,
    items: items.length === doc.items.length ? doc.items : items,
    walls,
    openings: openings.length === doc.openings.length ? doc.openings : openings,
    rooms: rooms.length === doc.rooms.length ? doc.rooms : rooms,
  };
}

// ------------------------------------------------------------------ walls
export interface AddWallOpts {
  id?: Id;
  level?: number;
  /** Default: 0.15 exterior, 0.1 interior. */
  thickness?: number;
  kind?: Wall['kind'];
  height?: number;
  /** Join the ends to nearby wall ends / wall centre lines (default true). */
  snap?: boolean;
  /** Join distance (default 0.05 m). */
  tol?: number;
}

/** Attach p to the nearest wall end (L join) or wall centre line (T join) on the level within tol. */
function attach(doc: DesignDoc, p: Vec2, level: number, tol: number, exclude: Set<Id> = new Set()): Vec2 {
  let best: { q: Vec2; d: number } | null = null;
  for (const w of doc.walls) {
    if (w.level !== level || exclude.has(w.id)) continue;
    for (const q of [w.a, w.b]) {
      const d = vDist(p, q);
      if (d <= tol && (!best || d < best.d)) best = { q, d };
    }
  }
  if (best) return best.q;
  const hit = nearestWall(doc.walls, p, { level, maxDist: tol, exclude });
  return hit ? r9v(hit.point) : p;
}

/** Add a wall from a to b (centre line). Ends snap onto nearby joints / walls; too-short and duplicate walls are refused. */
export function addWall(doc: DesignDoc, a: Vec2, b: Vec2, opts: AddWallOpts = {}): DesignDoc {
  if (!finV(a) || !finV(b)) return doc;
  const level = opts.level ?? 0;
  const tol = opts.tol ?? 0.05;
  if (opts.snap !== false) {
    a = attach(doc, a, level, tol);
    b = attach(doc, b, level, tol);
  }
  a = r9v(a);
  b = r9v(b);
  if (vDist(a, b) < MIN_WALL) return doc;
  const dup = doc.walls.some((w) => w.level === level && ((vEq(w.a, a, 1e-6) && vEq(w.b, b, 1e-6)) || (vEq(w.a, b, 1e-6) && vEq(w.b, a, 1e-6))));
  if (dup) return doc;
  const kind = opts.kind ?? 'interior';
  const thickness = fin(opts.thickness) ? clamp(opts.thickness, 0.05, 1) : kind === 'exterior' ? EXT_WALL : INT_WALL;
  const w: Wall = { id: opts.id ?? newId('w'), level, a, b, thickness, kind };
  if (fin(opts.height)) w.height = Math.max(0.5, opts.height);
  // A new join can land on an opening or shorten a face: openings make room.
  return refitOpenings({ ...doc, walls: [...doc.walls, w] });
}

/** Add a chain of walls through points (wall tool double-click). `closed` joins the last point to the first. */
export function addWallChain(doc: DesignDoc, pts: readonly Vec2[], opts: AddWallOpts & { closed?: boolean; out?: Id[] } = {}): DesignDoc {
  let next = doc;
  const n = pts.length;
  const segs = opts.closed && n > 2 ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const id = newId('w');
    const after = addWall(next, pts[i], pts[(i + 1) % n], { ...opts, id });
    if (after !== next) opts.out?.push(id);
    next = after;
  }
  return next;
}

/**
 * Split a wall at distance `at` from a (or at the projection of a point). The first piece keeps the id; openings go
 * to the piece holding their centre. A split inside an opening moves to the opening's nearer edge.
 */
export function splitWall(doc: DesignDoc, wallId: Id, at: number | Vec2, opts: { id?: Id } = {}): DesignDoc {
  const w = doc.walls.find((x) => x.id === wallId);
  if (!w) return doc;
  const L = wallLength(w);
  let t = typeof at === 'number' ? at : finV(at) ? wallParam(w, at) : NaN;
  if (!fin(t)) return doc;
  for (const o of doc.openings) {
    if (o.wallId !== w.id) continue;
    const [t0, t1] = openingSpan(o);
    const g = OPENING_GAP;
    if (t > t0 - g && t < t1 + g) t = t - t0 < t1 - t ? t0 - g : t1 + g;
  }
  if (t < MIN_WALL / 2 || t > L - MIN_WALL / 2) return doc;
  const P = r9v(wallPoint(w, t));
  const id2 = opts.id ?? newId('w');
  const w1: Wall = { ...w, b: P };
  const w2: Wall = { ...w, id: id2, a: P };
  const walls: Wall[] = [];
  for (const x of doc.walls) {
    if (x.id === w.id) walls.push(w1, w2);
    else walls.push(x);
  }
  const openings = doc.openings.map((o) => (o.wallId === w.id && o.t >= t ? { ...o, wallId: id2, t: r9(o.t - t) } : o));
  return refitOpenings({ ...doc, walls, openings });
}

/** Walls (other than `wallId`) whose end sits on point p (within tol), on a level. */
function endsAt(doc: DesignDoc, p: Vec2, level: number, wallId: Id, tol = JOIN_TOL): { w: Wall; end: 'a' | 'b' }[] {
  const out: { w: Wall; end: 'a' | 'b' }[] = [];
  for (const w of doc.walls) {
    if (w.id === wallId || w.level !== level) continue;
    if (vDist(w.a, p) <= tol) out.push({ w, end: 'a' });
    else if (vDist(w.b, p) <= tol) out.push({ w, end: 'b' });
  }
  return out;
}

/**
 * Drag one wall end to p. Walls joined at that end follow (keepJoins, default true), T stems on the wall stay on it,
 * openings keep their place. `snap` snaps p like the wall tool (ends, walls, 15° from the other end, grid).
 * Refused when a wall would get shorter than MIN_WALL.
 */
export function moveWallEndpoint(
  doc: DesignDoc,
  wallId: Id,
  end: 'a' | 'b',
  p: Vec2,
  opts: { keepJoins?: boolean; snap?: boolean | SnapOpts; tol?: number } = {},
): DesignDoc {
  const w = doc.walls.find((x) => x.id === wallId);
  if (!w || !finV(p)) return doc;
  const old = w[end];
  const followers = opts.keepJoins === false ? [] : endsAt(doc, old, w.level, w.id, opts.tol ?? JOIN_TOL);
  if (opts.snap) {
    const so = typeof opts.snap === 'object' ? opts.snap : {};
    const r = snapPoint(doc, p, {
      level: w.level, from: end === 'a' ? w.b : w.a, ...so,
      exclude: [w.id, ...followers.map((f) => f.w.id), ...(so.exclude ?? [])],
    });
    p = r.p;
  }
  p = r9v(p);
  if (vEq(p, old, 1e-12)) return doc;
  const next = new Map<Id, Wall>();
  const nw = setEnd(w, end, p);
  if (wallLength(nw) < MIN_WALL) return doc;
  next.set(w.id, nw);
  for (const f of followers) {
    const fw = setEnd(f.w, f.end, p);
    if (wallLength(fw) < MIN_WALL) return doc;
    next.set(f.w.id, fw);
  }
  return settleWalls(doc, replaceWalls(doc, next), new Set(next.keys()));
}

/**
 * Move a wall parallel to itself by `offset` metres along its left normal (or the normal part of a vector).
 * Walls joined at its ends stretch along their own lines, a wall it ends on (T) keeps it attached, T stems on it
 * follow, openings keep their place.
 */
export function moveWall(doc: DesignDoc, wallId: Id, offset: number | Vec2): DesignDoc {
  const w = doc.walls.find((x) => x.id === wallId);
  if (!w) return doc;
  const n = wallNormal(w);
  const dist = typeof offset === 'number' ? offset : finV(offset) ? vDot(offset, n) : NaN;
  if (!fin(dist) || Math.abs(dist) < 1e-9) return doc;
  const shift = vScale(n, dist);
  const dir = vSub(w.b, w.a);
  const byId = new Map(doc.walls.map((x) => [x.id, x] as const));
  const joins = wallJoins(doc.walls);
  const next = new Map<Id, Wall>();
  let moved = { ...w };
  for (const end of ['a', 'b'] as const) {
    const E = w[end];
    const lineP = vAdd(E, shift);
    const j = joins.find((x) => x.ends.some((e) => e.wallId === w.id && e.end === end));
    let newE = lineP;
    const through = j?.through.map((x) => byId.get(x.wallId)!).find((t) => Math.abs(vDot(vNorm(vSub(t.b, t.a)), wallNormal(w))) > 0.17);
    const others = (j?.ends ?? []).filter((e) => e.wallId !== w.id);
    if (through) {
      const hit = lineIntersect(lineP, dir, through.a, vSub(through.b, through.a));
      if (hit) newE = hit.point;
    } else if (others.length) {
      const N = others.map((e) => byId.get(e.wallId)!).find((x) => Math.abs(vDot(vNorm(vSub(x.b, x.a)), wallNormal(w))) > 0.17);
      if (N) {
        const hit = lineIntersect(lineP, dir, N.a, vSub(N.b, N.a));
        if (hit) newE = hit.point;
      }
      for (const e of others) {
        const cur = next.get(e.wallId) ?? byId.get(e.wallId)!;
        next.set(e.wallId, setEnd(cur, e.end, newE));
      }
    }
    moved = setEnd(moved, end, newE);
  }
  next.set(w.id, moved);
  for (const x of next.values()) if (wallLength(x) < MIN_WALL) return doc;
  return settleWalls(doc, replaceWalls(doc, next), new Set(next.keys()));
}

/** Merge fields into a wall (thickness clamped; endpoint edits do not drag neighbours — use moveWallEndpoint). */
export function patchWall(doc: DesignDoc, id: Id, patch: Partial<Omit<Wall, 'id'>>): DesignDoc {
  const w = doc.walls.find((x) => x.id === id);
  if (!w) return doc;
  const next: Wall = { ...w, ...patch, id };
  if (patch.thickness !== undefined) next.thickness = fin(patch.thickness) ? clamp(patch.thickness, 0.05, 1) : w.thickness;
  if (patch.a !== undefined) next.a = finV(patch.a) ? r9v(patch.a) : w.a;
  if (patch.b !== undefined) next.b = finV(patch.b) ? r9v(patch.b) : w.b;
  if (patch.height !== undefined && !fin(patch.height)) delete next.height;
  if (wallLength(next) < MIN_WALL) return doc;
  if (JSON.stringify(next) === JSON.stringify(w)) return doc;
  const after = replaceWalls(doc, new Map([[id, next]]));
  return settleWalls(doc, after, new Set([id]), { stems: false });
}

// ------------------------------------------------------------------ openings
function openingDefaults(catalogId: CatalogId, d: OpeningDefaults | CatalogDefaults): OpeningDefaults {
  if ('size' in d) {
    const kind: OpeningKind = d.opening?.kind ?? (catalogId.startsWith('door') ? 'door' : catalogId.startsWith('window') ? 'window' : 'opening');
    return { kind, width: d.size.w, height: d.size.h, sill: d.opening?.defaultSill };
  }
  return d;
}

/**
 * Put a door/window/opening on a wall near distance `t` from its a. It slides to the nearest spot where it fits
 * (no-op when the wall has no room). Doors swing into the cottage by default.
 */
export function addOpening(
  doc: DesignDoc,
  wallId: Id,
  catalogId: CatalogId,
  t: number,
  defaults: OpeningDefaults | CatalogDefaults,
  opts: { id?: Id; swingLeft?: boolean; hinge?: 'a' | 'b' } = {},
): DesignDoc {
  const w = doc.walls.find((x) => x.id === wallId);
  if (!w || !fin(t)) return doc;
  const def = openingDefaults(catalogId, defaults);
  const width = r9(clamp(fin(def.width) ? def.width : 0.9, 0.2, 10));
  const tt = fitOpening(doc, w, t, width);
  if (tt === null) return doc;
  const hs = clampOpeningHeight({ kind: def.kind, sill: def.sill ?? (def.kind === 'window' ? 0.9 : 0), height: def.height }, wallHeight(doc, w));
  const o: Opening = { id: opts.id ?? newId('o'), wallId, kind: def.kind, type: catalogId, t: tt, width, ...hs };
  if (def.kind === 'door') {
    const centre = { x: doc.footprint.w / 2, y: doc.footprint.d / 2 };
    o.swingLeft = opts.swingLeft ?? wallSide(w, centre) === 'left';
    o.hinge = opts.hinge ?? 'a';
  }
  return { ...doc, openings: [...doc.openings, o] };
}

/**
 * Drag an opening toward plan point p: it slides along its wall, or hops to another wall when p is nearer to one
 * that has room (`hop`, default true, within `reach` 0.6 m).
 */
export function moveOpening(doc: DesignDoc, openingId: Id, p: Vec2, opts: { hop?: boolean; reach?: number } = {}): DesignDoc {
  const o = doc.openings.find((x) => x.id === openingId);
  const w = o && doc.walls.find((x) => x.id === o.wallId);
  if (!o || !w || !finV(p)) return doc;
  if (opts.hop !== false) {
    const own = closestOnSeg(p, w.a, w.b).dist;
    const hit = openingTarget(doc, p, o.width, { level: w.level, maxDist: opts.reach ?? 0.6, ignore: o.id });
    if (hit && hit.wall.id !== w.id && hit.dist < own) {
      const hs = clampOpeningHeight(o, wallHeight(doc, hit.wall));
      return { ...doc, openings: doc.openings.map((x) => (x.id === o.id ? { ...x, wallId: hit.wall.id, t: hit.t, ...hs } : x)) };
    }
  }
  return slideOpening(doc, o.id, wallParam(w, p));
}

/** Merge fields into an opening; t/width re-fit on the wall, sill/height clamped. */
export function patchOpening(doc: DesignDoc, id: Id, patch: Partial<Omit<Opening, 'id'>>): DesignDoc {
  const o = doc.openings.find((x) => x.id === id);
  if (!o) return doc;
  const next: Opening = { ...o, ...patch, id };
  const w = doc.walls.find((x) => x.id === next.wallId);
  if (!w) return doc;
  if (!fin(next.width) || next.width <= 0) next.width = o.width;
  next.width = r9(clamp(next.width, 0.2, 10));
  if (!fin(next.t)) next.t = o.t;
  const t = fitOpening(doc, w, next.t, next.width, { ignore: id });
  if (t === null) return doc;
  next.t = t;
  Object.assign(next, clampOpeningHeight(next, wallHeight(doc, w)));
  if (JSON.stringify(next) === JSON.stringify(o)) return doc;
  return { ...doc, openings: doc.openings.map((x) => (x.id === id ? next : x)) };
}

// ------------------------------------------------------------------ footprint
/** Clamp a footprint size to MIN_SIDE..MAX_SIDE and the lot limits (area limits adjust the side being changed). */
export function clampFootprint(fp: Pick<Footprint, 'w' | 'd' | 'limits'>, w: number, d: number): { w: number; d: number } {
  const lim = fp.limits ?? {};
  const maxW = Math.min(MAX_SIDE, lim.maxW ?? Infinity), maxD = Math.min(MAX_SIDE, lim.maxD ?? Infinity);
  w = clamp(fin(w) ? w : fp.w, MIN_SIDE, Math.max(MIN_SIDE, maxW));
  d = clamp(fin(d) ? d : fp.d, MIN_SIDE, Math.max(MIN_SIDE, maxD));
  const dw = Math.abs(w - fp.w) > 1e-9, dd = Math.abs(d - fp.d) > 1e-9;
  // Area limits move the side that is being changed (both when both change).
  const fit = (target: number) => {
    if (dw && !dd) w = clamp(target / d, MIN_SIDE, maxW);
    else if (dd && !dw) d = clamp(target / w, MIN_SIDE, maxD);
    else {
      const k = Math.sqrt(target / (w * d));
      w = clamp(w * k, MIN_SIDE, maxW);
      d = clamp(d * k, MIN_SIDE, maxD);
    }
  };
  if (fin(lim.maxAreaM2) && w * d > lim.maxAreaM2 + 1e-9) fit(lim.maxAreaM2);
  if (fin(lim.minAreaM2) && w * d < lim.minAreaM2 - 1e-9) fit(lim.minAreaM2);
  return { w: r9(w), d: r9(d) };
}

/**
 * Resize the shell to w × d (outer, metres), clamped to the lot limits. Exterior walls move with the edges, interior
 * walls and items keep their relative places (pieces against a wall stay against it), openings keep their relative
 * place on their wall, rooms follow.
 */
export function setFootprint(doc: DesignDoc, size: { w?: number; d?: number }): DesignDoc {
  const fp = doc.footprint;
  const { w: W1, d: D1 } = clampFootprint(fp, size.w ?? fp.w, size.d ?? fp.d);
  if (Math.abs(W1 - fp.w) < 1e-9 && Math.abs(D1 - fp.d) < 1e-9) return doc;
  const ext = doc.walls.filter((w) => w.kind === 'exterior');
  const xs = ext.flatMap((w) => [w.a.x, w.b.x]), ys = ext.flatMap((w) => [w.a.y, w.b.y]);
  const x0 = xs.length ? Math.min(...xs) : 0, x1 = xs.length ? Math.max(...xs) : fp.w;
  const y0 = ys.length ? Math.min(...ys) : 0, y1 = ys.length ? Math.max(...ys) : fp.d;
  const axis = (lo: number, hi: number, grow: number) => (v: number) => {
    if (hi - lo < 1e-9 || v <= lo) return v;
    if (v >= hi) return v + grow;
    return lo + ((v - lo) * (hi + grow - lo)) / (hi - lo);
  };
  const mx = axis(x0, x1, W1 - fp.w), my = axis(y0, y1, D1 - fp.d);
  const map = (p: Vec2): Vec2 => r9v({ x: mx(p.x), y: my(p.y) });

  const walls = doc.walls.map((w) => ({ ...w, a: map(w.a), b: map(w.b) }));
  const after0: DesignDoc = { ...doc, footprint: { ...fp, w: W1, d: D1 }, walls, rooms: doc.rooms.map((r) => ({ ...r, seed: map(r.seed) })) };
  // Items: mapped centre; pieces that touched a wall face keep touching it.
  const items = doc.items.map((it) => {
    let pos = map(it.pos);
    const hit = nearestWall(doc.walls, it.pos, { level: it.level });
    if (hit) {
      const gap0 = faceGap(it, hit.wall, hit.normal);
      if (Math.abs(gap0) <= 0.05) {
        const w1 = walls.find((x) => x.id === hit.wall.id)!;
        const n1 = sideNormal(w1, hit.side);
        pos = r9v(vAdd(pos, vScale(n1, gap0 - faceGap({ ...it, pos }, w1, n1))));
      }
    }
    return pos.x === it.pos.x && pos.y === it.pos.y ? it : { ...it, pos };
  });
  const after = { ...after0, items };
  // Shrinking scales interior walls; short ones may get shorter than MIN_WALL but never vanish.
  return settleWalls(doc, after, new Set(doc.walls.map((w) => w.id)), { stems: false, mapOpening: map, allowShort: true });
}
const sideNormal = (w: Wall, side: 'left' | 'right') => (side === 'left' ? wallNormal(w) : vScale(wallNormal(w), -1));
/** Gap between an item and a wall face on the side of normal n (negative = into the wall). */
function faceGap(it: Pick<Item, 'pos' | 'rot' | 'size'>, w: Wall, n: Vec2): number {
  const face = vAdd(w.a, vScale(n, w.thickness / 2));
  const c = itemCorners(it);
  return Math.min(...c.map((p) => vDot(vSub(p, face), n)));
}

/** Change the number of stories. Going up copies level 0's exterior walls to level 1 (plus a room); going to 1 story
 *  removes level 1 and everything on it. */
export function setStories(doc: DesignDoc, stories: Footprint['stories']): DesignDoc {
  if (stories !== 1 && stories !== 1.5 && stories !== 2) return doc;
  if (doc.footprint.stories === stories) return doc;
  const footprint = { ...doc.footprint, stories };
  if (stories === 1) {
    const gone = new Set(doc.walls.filter((w) => w.level > 0).map((w) => w.id));
    return {
      ...doc,
      footprint,
      walls: doc.walls.filter((w) => w.level === 0),
      openings: doc.openings.filter((o) => !gone.has(o.wallId)),
      items: doc.items.filter((i) => i.level === 0),
      rooms: doc.rooms.filter((r) => r.level === 0),
    };
  }
  if (doc.walls.some((w) => w.level === 1)) return { ...doc, footprint };
  const up = doc.walls.filter((w) => w.level === 0 && w.kind === 'exterior').map((w) => ({ ...w, id: newId('w'), level: 1 }));
  const room: Room = { id: newId('r'), level: 1, name: stories === 1.5 ? 'Loft' : 'Upstairs', kind: 'other', seed: { x: doc.footprint.w / 2, y: doc.footprint.d / 2 } };
  return { ...doc, footprint, walls: [...doc.walls, ...up], rooms: [...doc.rooms, room] };
}

// ------------------------------------------------------------------ rooms
/**
 * Create or update a room. With an existing `id` the fields merge. Without one a room is made at `seed` (required)
 * unless another room on that level already owns the same closed loop, which is updated instead.
 * The new/updated id is pushed to `out`.
 */
export function setRoom(doc: DesignDoc, patch: Partial<Room>, opts: { out?: Id[] } = {}): DesignDoc {
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<Room>;
  if (clean.seed && !finV(clean.seed)) delete clean.seed;
  if (clean.seed) clean.seed = r9v(clean.seed);
  const merge = (r: Room, p: Partial<Room>): DesignDoc => {
    const next: Room = { ...r, ...p, id: r.id };
    if (p.kind && !p.name && r.name === ROOM_NAMES[r.kind]) next.name = ROOM_NAMES[p.kind];
    opts.out?.push(r.id);
    if (JSON.stringify(next) === JSON.stringify(r)) return doc;
    return { ...doc, rooms: doc.rooms.map((x) => (x.id === r.id ? next : x)) };
  };
  const existing = clean.id ? doc.rooms.find((r) => r.id === clean.id) : undefined;
  if (existing) return merge(existing, clean);
  if (!clean.seed) return doc;
  const level = clean.level ?? 0;
  const face = faceAt(doc, clean.seed, level);
  if (face) {
    const owner = doc.rooms.find((r) => r.level === level && faceAt(doc, r.seed, level) === face);
    if (owner) {
      const { id: _id, seed: _seed, ...rest } = clean;
      return merge(owner, rest);
    }
  }
  const kind = clean.kind ?? 'other';
  const room: Room = { id: clean.id ?? newId('r'), level, name: clean.name ?? ROOM_NAMES[kind], kind, seed: clean.seed };
  if (clean.floor) room.floor = clean.floor;
  opts.out?.push(room.id);
  return { ...doc, rooms: [...doc.rooms, room] };
}

// ------------------------------------------------------------------ align / distribute
export type AlignEdge = 'left' | 'right' | 'top' | 'bottom' | 'centerX' | 'centerY';

/** Line up items' bounding boxes on the group's edge or centre (2+ unlocked items). */
export function align(doc: DesignDoc, ids: readonly Id[], edge: AlignEdge): DesignDoc {
  const set = new Set(ids);
  const its = doc.items.filter((i) => set.has(i.id) && !i.locked);
  if (its.length < 2) return doc;
  const bs = new Map(its.map((i) => [i.id, itemBounds(i)] as const));
  const all = [...bs.values()];
  const g: Bounds = polyBounds(all.flatMap((b) => [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.maxY }]));
  const target = (b: Bounds): Vec2 => {
    switch (edge) {
      case 'left': return { x: g.minX - b.minX, y: 0 };
      case 'right': return { x: g.maxX - b.maxX, y: 0 };
      case 'top': return { x: 0, y: g.minY - b.minY };
      case 'bottom': return { x: 0, y: g.maxY - b.maxY };
      case 'centerX': return { x: (g.minX + g.maxX) / 2 - (b.minX + b.maxX) / 2, y: 0 };
      case 'centerY': return { x: 0, y: (g.minY + g.maxY) / 2 - (b.minY + b.maxY) / 2 };
    }
  };
  let changed = false;
  const items = doc.items.map((it) => {
    const b = bs.get(it.id);
    if (!b) return it;
    const d = target(b);
    if (Math.abs(d.x) < 1e-9 && Math.abs(d.y) < 1e-9) return it;
    changed = true;
    return { ...it, pos: r9v(vAdd(it.pos, d)) };
  });
  return changed ? { ...doc, items } : doc;
}

/** Spread 3+ items evenly along an axis: equal gaps between their bounding boxes (first and last stay). Overlapping
 *  groups spread their centres evenly instead. */
export function distribute(doc: DesignDoc, ids: readonly Id[], axis: 'x' | 'y'): DesignDoc {
  const set = new Set(ids);
  const its = doc.items.filter((i) => set.has(i.id) && !i.locked);
  if (its.length < 3) return doc;
  const lo = axis === 'x' ? 'minX' : 'minY', hi = axis === 'x' ? 'maxX' : 'maxY';
  const rows = its.map((i) => ({ i, b: itemBounds(i) })).sort((p, q) => (p.b[lo] + p.b[hi]) - (q.b[lo] + q.b[hi]));
  const span = rows[rows.length - 1].b[hi] - rows[0].b[lo];
  const sizes = rows.reduce((s, r) => s + (r.b[hi] - r.b[lo]), 0);
  const gap = (span - sizes) / (rows.length - 1);
  const shift = new Map<Id, number>();
  if (gap >= 0) {
    let at = rows[0].b[lo];
    for (const r of rows) {
      shift.set(r.i.id, at - r.b[lo]);
      at += r.b[hi] - r.b[lo] + gap;
    }
  } else {
    const c0 = (rows[0].b[lo] + rows[0].b[hi]) / 2;
    const c1 = (rows[rows.length - 1].b[lo] + rows[rows.length - 1].b[hi]) / 2;
    rows.forEach((r, k) => shift.set(r.i.id, c0 + ((c1 - c0) * k) / (rows.length - 1) - (r.b[lo] + r.b[hi]) / 2));
  }
  let changed = false;
  const items = doc.items.map((it) => {
    const s = shift.get(it.id);
    if (s === undefined || Math.abs(s) < 1e-9) return it;
    changed = true;
    return { ...it, pos: r9v(axis === 'x' ? { x: it.pos.x + s, y: it.pos.y } : { x: it.pos.x, y: it.pos.y + s }) };
  });
  return changed ? { ...doc, items } : doc;
}
