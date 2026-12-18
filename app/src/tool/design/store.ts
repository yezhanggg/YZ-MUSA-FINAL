// Design Studio state. One zustand store; every view reads `doc` and edits only through `edit()`.
// Undo is snapshot based (docs are small JSON). Drags call edit(fn, { transient: true }) on every move and
// commit() once on release, so one drag = one undo step.
//
// Guarantees (store.test.ts):
// - An edit that changes nothing (same object, or equal apart from meta.updatedAt) makes no undo step and does not
//   touch `doc`. A drag that ends where it started makes no undo step either.
// - Selection and hover drop ids that vanish from the doc (delete, undo of an add, cancel of a transient add).
// - `level` always names a level the doc has (0, or 0..1 for 1.5 and 2 stories).
// - History keeps the last HISTORY_LIMIT steps each way.
// - undo()/redo() during a drag first commit the drag (it becomes its own step).
import { create } from 'zustand';
import { EXT_WALL, INT_WALL, blankDoc, type DesignDoc, type Id, type Item, type Opening, type Room, type Wall } from './model';
import type { Picker, StyleMode } from './contracts';

export type DesignView = 'plan' | '3d' | 'split';
export type CameraMode = 'axon' | 'orbit' | 'top' | 'walk';
export type Tool = 'select' | 'wall' | 'door' | 'window' | 'measure' | 'room' | 'pan';

const LIMIT = 200;
/** Undo/redo depth. */
export const HISTORY_LIMIT = LIMIT;

export interface DesignState {
  doc: DesignDoc;
  past: DesignDoc[];
  future: DesignDoc[];
  /** Doc before the current transient run (drag), if one is in progress. */
  pending: DesignDoc | null;
  selection: Id[];
  hover: Id | null;
  tool: Tool;
  /** Catalog id armed for placing (click-to-place); null when not placing. */
  placing: string | null;
  view: DesignView;
  style: StyleMode;
  camera: CameraMode;
  level: number;
  /** Blueprint: show lifted callouts. */
  explode: boolean;
  /** Cut-away height for walls in 3D (metres above floor), null = full walls. */
  cutaway: number | null;
  pickers: Partial<Record<'plan' | '3d' | 'walk', Picker>>;

  /** Open a doc (no undo history). The doc is repaired first (repairDoc); false = refused (unusable footprint), nothing changes. */
  load(doc: DesignDoc): boolean;
  /** Apply a change. `fn` returns the next doc (never mutate the input). Return the input unchanged for "no change". */
  edit(fn: (d: DesignDoc) => DesignDoc, opts?: { transient?: boolean }): void;
  /** End a transient run: one undo step for the whole drag. */
  commit(): void;
  /** Throw away a transient run (Esc during drag). */
  cancel(): void;
  undo(): void;
  redo(): void;
  select(ids: Id[], additive?: boolean): void;
  /** Add or remove one id (shift-click). */
  toggleSelect(id: Id): void;
  setHover(id: Id | null): void;
  setTool(t: Tool): void;
  setPlacing(id: string | null): void;
  setView(v: DesignView): void;
  setStyle(s: StyleMode): void;
  setCamera(c: CameraMode): void;
  setLevel(l: number): void;
  setExplode(e: boolean): void;
  setCutaway(h: number | null): void;
  registerPicker(view: 'plan' | '3d' | 'walk', p: Picker | null): void;
}

/** Cut-away height the 3D view starts with (metres above the floor): low walls, the reference look. */
export const DEFAULT_CUTAWAY = 1.2;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const finPt = (p: unknown): boolean => !!p && typeof p === 'object' && fin((p as { x?: unknown }).x) && fin((p as { y?: unknown }).y);

/**
 * A doc the views can draw, or null when it has no usable footprint. Repairs what a bad edit, an old save or a
 * NaN bug can leave behind: footprint w/d not finite or <= 0 (rebuilt from the exterior walls when they are sound,
 * else refused), ceiling/floor depth/roof numbers (defaults), walls with non-finite ends (dropped), openings on
 * missing walls or with non-finite t/width (dropped), items with a non-finite size (dropped) or position (moved to
 * the middle of the footprint), non-finite rot/elev (0), rooms with a non-finite seed (dropped). Returns the same
 * object when nothing needed fixing.
 */
export function repairDoc(doc: DesignDoc | null | undefined): DesignDoc | null {
  if (!doc || typeof doc !== 'object' || !doc.footprint || typeof doc.footprint !== 'object') return null;
  let changed = false;
  const arr = <T,>(x: T[] | undefined): T[] => (Array.isArray(x) ? x : ((changed = true), []));
  const walls0 = arr(doc.walls), openings0 = arr(doc.openings), items0 = arr(doc.items), rooms0 = arr(doc.rooms);

  const walls: Wall[] = [];
  for (const w of walls0) {
    if (!w || !finPt(w.a) || !finPt(w.b) || (w.a.x === w.b.x && w.a.y === w.b.y)) { changed = true; continue; }
    if (!fin(w.thickness) || w.thickness <= 0 || (w.height !== undefined && (!fin(w.height) || w.height <= 0))) {
      changed = true;
      const { height: _h, ...rest } = w;
      walls.push({ ...rest, thickness: fin(w.thickness) && w.thickness > 0 ? w.thickness : w.kind === 'exterior' ? EXT_WALL : INT_WALL, ...(fin(w.height) && w.height > 0 ? { height: w.height } : {}) });
    } else walls.push(w);
  }

  const fp0 = doc.footprint;
  let { w, d } = fp0;
  if (!fin(w) || !fin(d) || w <= 0 || d <= 0) {
    // Rebuild the outer size from the exterior walls (centre lines sit half a thickness inside).
    const ext = walls.filter((x) => x.kind === 'exterior');
    if (!ext.length) return null;
    let x1 = Infinity, y1 = Infinity;
    for (const e of ext) for (const p of [e.a, e.b]) { x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); }
    let x2 = -Infinity, y2 = -Infinity;
    for (const e of ext) for (const p of [e.a, e.b]) { x2 = Math.max(x2, p.x + e.thickness / 2); y2 = Math.max(y2, p.y + e.thickness / 2); }
    w = x2; d = y2;
    if (!(x1 > -1 && y1 > -1 && w >= 1 && d >= 1 && w <= 100 && d <= 100)) return null;
    changed = true;
  }
  const r0 = fp0.roof && typeof fp0.roof === 'object' ? fp0.roof : ({} as Partial<DesignDoc['footprint']['roof']>);
  const roof = {
    form: r0.form ?? 'gable',
    pitchDeg: fin(r0.pitchDeg) && r0.pitchDeg >= 0 ? r0.pitchDeg : 30,
    ridgeAxis: r0.ridgeAxis === 'x' || r0.ridgeAxis === 'y' ? r0.ridgeAxis : w >= d ? 'x' as const : 'y' as const,
    overhang: fin(r0.overhang) && r0.overhang >= 0 ? r0.overhang : 0.3,
  };
  const roofOk = roof.form === r0.form && roof.pitchDeg === r0.pitchDeg && roof.ridgeAxis === r0.ridgeAxis && roof.overhang === r0.overhang;
  const ceiling = fin(fp0.ceiling) && fp0.ceiling > 0 ? fp0.ceiling : 2.74;
  const floorDepth = fin(fp0.floorDepth) && fp0.floorDepth >= 0 ? fp0.floorDepth : 0.3;
  const stories = fp0.stories === 1 || fp0.stories === 1.5 || fp0.stories === 2 ? fp0.stories : 1;
  const fpOk = w === fp0.w && d === fp0.d && ceiling === fp0.ceiling && floorDepth === fp0.floorDepth && stories === fp0.stories && roofOk;
  if (!fpOk) changed = true;
  const footprint = fpOk ? fp0 : { ...fp0, w, d, ceiling, floorDepth, stories, roof };

  const wallIds = new Set(walls.map((x) => x.id));
  const openings: Opening[] = [];
  for (const o of openings0) {
    if (!o || !wallIds.has(o.wallId) || !fin(o.t) || !fin(o.width) || o.width <= 0) { changed = true; continue; }
    if (!fin(o.height) || o.height <= 0 || !fin(o.sill) || o.sill < 0) {
      changed = true;
      openings.push({ ...o, height: fin(o.height) && o.height > 0 ? o.height : o.kind === 'window' ? 1.2 : 2.03, sill: fin(o.sill) && o.sill >= 0 ? o.sill : o.kind === 'window' ? 0.9 : 0 });
    } else openings.push(o);
  }

  const items: Item[] = [];
  for (const it of items0) {
    if (!it || !it.size || ![it.size.w, it.size.d, it.size.h].every((v) => fin(v) && v > 0)) { changed = true; continue; }
    const posOk = finPt(it.pos), rotOk = fin(it.rot), elevOk = fin(it.elev) && it.elev >= 0, lvOk = fin(it.level);
    if (posOk && rotOk && elevOk && lvOk) { items.push(it); continue; }
    changed = true;
    items.push({ ...it, pos: posOk ? it.pos : { x: w / 2, y: d / 2 }, rot: rotOk ? it.rot : 0, elev: elevOk ? it.elev : 0, level: lvOk ? it.level : 0 });
  }

  const rooms: Room[] = [];
  for (const r of rooms0) {
    if (!r || !finPt(r.seed)) { changed = true; continue; }
    rooms.push(r);
  }

  if (!changed) return doc;
  return { ...doc, footprint, walls, openings, items, rooms };
}

/** Number of floor levels the doc has (1.5 stories = a loft on level 1). */
export const levelCount = (d: DesignDoc) => (d.footprint.stories === 1 ? 1 : 2);
/** Clamp a level to the doc's levels (NaN → 0). */
export function clampLevel(l: number, d: DesignDoc): number {
  if (!Number.isFinite(l)) return 0;
  return Math.max(0, Math.min(levelCount(d) - 1, Math.round(l)));
}
export const canUndo = (s: Pick<DesignState, 'past' | 'pending'>) => s.past.length > 0 || s.pending !== null;
export const canRedo = (s: Pick<DesignState, 'future'>) => s.future.length > 0;

/** Deep equality of plain JSON values, short-circuiting on shared references (ops keep untouched arrays). */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  return true;
}

/** Same design, ignoring meta.updatedAt (the edit stamp). */
export function sameDoc(a: DesignDoc, b: DesignDoc): boolean {
  if (a === b) return true;
  const { meta: ma, ...ra } = a;
  const { meta: mb, ...rb } = b;
  const { updatedAt: _ua, ...xa } = ma;
  const { updatedAt: _ub, ...xb } = mb;
  return same(ra, rb) && same(xa, xb);
}

const stamp = (d: DesignDoc): DesignDoc => ({ ...d, meta: { ...d.meta, updatedAt: new Date().toISOString() } });

/** Every id in the doc (walls, openings, items, rooms). */
export function docIds(d: DesignDoc): Set<Id> {
  const s = new Set<Id>();
  for (const x of d.walls) s.add(x.id);
  for (const x of d.openings) s.add(x.id);
  for (const x of d.items) s.add(x.id);
  for (const x of d.rooms) s.add(x.id);
  return s;
}

/** Drop ids that existed in `prev` and are gone from `next` (ids the views made up themselves are kept). */
function vanished(prev: DesignDoc, next: DesignDoc): Set<Id> | null {
  if (prev.walls === next.walls && prev.openings === next.openings && prev.items === next.items && prev.rooms === next.rooms) return null;
  const now = docIds(next);
  const gone = new Set<Id>();
  for (const id of docIds(prev)) if (!now.has(id)) gone.add(id);
  return gone.size ? gone : null;
}

/** Selection, hover and level that stay valid when the doc goes from prev to next. */
function follow(s: Pick<DesignState, 'selection' | 'hover' | 'level'>, prev: DesignDoc, next: DesignDoc) {
  const gone = vanished(prev, next);
  const selection = gone && s.selection.some((id) => gone.has(id)) ? s.selection.filter((id) => !gone.has(id)) : s.selection;
  const hover = gone && s.hover && gone.has(s.hover) ? null : s.hover;
  return { selection, hover, level: clampLevel(s.level, next) };
}

const push = (stack: DesignDoc[], d: DesignDoc) => {
  const out = stack.length >= LIMIT ? stack.slice(stack.length - LIMIT + 1) : stack.slice();
  out.push(d);
  return out;
};

export const useDesign = create<DesignState>((set, get) => ({
  doc: blankDoc({ w: 7.3, d: 6.1 }),
  past: [],
  future: [],
  pending: null,
  selection: [],
  hover: null,
  tool: 'select',
  placing: null,
  view: 'split',
  style: 'blueprint',
  camera: 'axon',
  level: 0,
  explode: true,
  cutaway: DEFAULT_CUTAWAY,
  pickers: {},

  load: (doc) => {
    const fixed = repairDoc(doc);
    if (!fixed) {
      console.warn('[design] refused to open a design with no usable footprint');
      return false;
    }
    set({ doc: fixed, past: [], future: [], pending: null, selection: [], hover: null, level: 0 });
    return true;
  },

  edit: (fn, opts) => {
    const s = get();
    const out = fn(s.doc);
    if (!out || out === s.doc || sameDoc(out, s.doc)) {
      // Nothing changed. A final non-transient no-op still closes a drag in progress.
      if (!opts?.transient && s.pending) get().commit();
      return;
    }
    const next = stamp(out);
    const keep = follow(s, s.doc, next);
    if (opts?.transient) {
      set({ doc: next, pending: s.pending ?? s.doc, ...keep });
      return;
    }
    const base = s.pending ?? s.doc;
    if (s.pending && sameDoc(next, base)) {
      // The drag came back to where it started: no step.
      set({ doc: base, pending: null, ...follow(s, s.doc, base) });
      return;
    }
    set({ doc: next, past: push(s.past, base), future: [], pending: null, ...keep });
  },

  commit: () => {
    const s = get();
    if (!s.pending) return;
    if (sameDoc(s.doc, s.pending)) {
      set({ doc: s.pending, pending: null, ...follow(s, s.doc, s.pending) });
      return;
    }
    set({ past: push(s.past, s.pending), future: [], pending: null });
  },

  cancel: () => {
    const s = get();
    if (!s.pending) return;
    set({ doc: s.pending, pending: null, ...follow(s, s.doc, s.pending) });
  },

  undo: () => {
    if (get().pending) get().commit();
    const s = get();
    const prev = s.past[s.past.length - 1];
    if (!prev) return;
    set({ doc: prev, past: s.past.slice(0, -1), future: [s.doc, ...s.future].slice(0, LIMIT), ...follow(s, s.doc, prev) });
  },

  redo: () => {
    if (get().pending) get().commit();
    const s = get();
    const next = s.future[0];
    if (!next) return;
    set({ doc: next, past: push(s.past, s.doc), future: s.future.slice(1), ...follow(s, s.doc, next) });
  },

  select: (ids, additive) =>
    set((s) => ({ selection: additive ? [...new Set([...s.selection, ...ids])] : [...new Set(ids)] })),
  toggleSelect: (id) =>
    set((s) => ({ selection: s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id] })),
  setHover: (hover) => set((s) => (s.hover === hover ? s : { hover })),
  setTool: (tool) => set({ tool, placing: null }),
  setPlacing: (placing) => set({ placing, tool: 'select' }),
  setView: (view) => set({ view }),
  setStyle: (style) => set({ style }),
  setCamera: (camera) => set({ camera }),
  setLevel: (level) => set((s) => ({ level: clampLevel(level, s.doc) })),
  setExplode: (explode) => set({ explode }),
  setCutaway: (cutaway) => set({ cutaway: cutaway === null || !Number.isFinite(cutaway) ? null : Math.max(0, cutaway) }),
  registerPicker: (view, p) =>
    set((s) => {
      const pickers = { ...s.pickers };
      if (p) pickers[view] = p;
      else delete pickers[view];
      return { pickers };
    }),
}));
