// The shell's edits, all through useDesign.edit() so each is one undo step. Core ops (D1, design/ops.ts) are used
// when that module has loaded (wall snapping, joins kept, lot-limit clamping); until then the shell's own
// (localOps.ts) do the same job more simply.
import type { CatalogItem } from '../contracts';
import { newId, type DesignDoc, type Footprint, type Id, type Vec2 } from '../model';
import { useDesign } from '../store';
import { loadLane, pick } from './lanes';
import { addItemAt, addOpeningAt, duplicateIds, isOpening, nudgeIds, removeIds, resizeFootprint, rotateIds, setStories as localStories } from './localOps';
import { useStudio } from './shell';

type Mod = Record<string, unknown> | null;
let core: Mod = null;
/** Load core ops once the studio opens (so the first drop does not wait). */
export function warmCore() {
  void loadLane('ops').then((m) => void (core = m));
}
/** A core op by name, or null while core is not there. */
const op = <T,>(name: string) => pick<T>(core, [name]);

const safe = <T,>(f: () => T): T | null => {
  try {
    return f();
  } catch (e) {
    console.warn('[design] core op failed, using the shell op', e);
    return null;
  }
};

type CoreAdd = (doc: DesignDoc, catalogId: string, pos: Vec2, defaults: CatalogItem, opts: { id?: Id; level?: number; reach?: number }) => DesignDoc;

/** Place a catalog piece at a plan point on the active level. Returns the new id (selected), or null. */
export function placeCatalog(cat: CatalogItem, pos: Vec2): Id | null {
  const s = useDesign.getState();
  const level = s.level;
  const opening = isOpening(cat);
  let out: { doc: DesignDoc; id: Id } | null = null;
  const add = op<CoreAdd>('addItem');
  if (add) {
    const id = newId(opening ? 'o' : 'i');
    // Doors and windows dropped in a room find the nearest wall up to 2 m away.
    const next = safe(() => add(s.doc, cat.id, pos, opening && !cat.opening ? { ...cat, opening: { kind: cat.category === 'door' ? 'door' : 'window', defaultSill: cat.category === 'door' ? 0 : 0.91 } } : cat, { id, level, reach: opening ? 2 : undefined }));
    if (next && next !== s.doc) out = { doc: next, id };
  }
  if (!out) out = opening ? addOpeningAt(s.doc, cat, pos, level) : addItemAt(s.doc, cat, pos, level);
  if (!out) {
    useStudio.getState().say(opening ? 'Put it near a wall: there is no wall there.' : 'It could not be placed there.');
    return null;
  }
  const next = out.doc;
  s.edit(() => next);
  s.select([out.id]);
  return out.id;
}

export function deleteSelection() {
  const s = useDesign.getState();
  if (!s.selection.length) return;
  const ids = s.selection;
  const del = op<(d: DesignDoc, ids: Id[]) => DesignDoc>('deleteIds');
  const next = (del && safe(() => del(s.doc, ids))) || removeIds(s.doc, ids);
  if (next === s.doc || count(next) === count(s.doc)) {
    useStudio.getState().say('Locked pieces stay. Unlock them first.');
    return;
  }
  s.edit(() => next);
  s.select([]);
}
const count = (d: DesignDoc) => d.items.length + d.openings.length + d.walls.length + d.rooms.length;

export function duplicateSelection() {
  const s = useDesign.getState();
  if (!s.selection.length) return;
  const dup = op<(d: DesignDoc, ids: Id[], o: { out: Id[] }) => DesignDoc>('duplicate');
  let res: { doc: DesignDoc; ids: Id[] } | null = null;
  if (dup) {
    const outIds: Id[] = [];
    const next = safe(() => dup(s.doc, s.selection, { out: outIds }));
    if (next && outIds.length) res = { doc: next, ids: outIds };
  }
  res ??= duplicateIds(s.doc, s.selection);
  if (!res.ids.length) return;
  const r = res;
  s.edit(() => r.doc);
  s.select(r.ids);
}

/** Nudge: arrows move 1 inch, Shift + arrows 1 foot. One undo step per burst of presses. */
let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
export function nudgeSelection(dx: number, dy: number) {
  const s = useDesign.getState();
  if (!s.selection.length) return;
  const move = op<(d: DesignDoc, ids: Id[], delta: Vec2) => DesignDoc>('moveItems');
  s.edit((d) => (move && safe(() => move(d, s.selection, { x: dx, y: dy }))) || nudgeIds(d, s.selection, dx, dy), { transient: true });
  clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(() => useDesign.getState().commit(), 450);
}

export function rotateSelection(d: number) {
  const s = useDesign.getState();
  if (!s.selection.length) return;
  const rot = op<(doc: DesignDoc, ids: Id[], a: number, o: { each: boolean }) => DesignDoc>('rotateItems');
  s.edit((doc) => (rot && safe(() => rot(doc, s.selection, d, { each: true }))) || rotateIds(doc, s.selection, d));
}

/** New outer size (clamped to the lot's limits by core). */
export function resize(size: { w?: number; d?: number }) {
  const set = op<(d: DesignDoc, s: { w?: number; d?: number }) => DesignDoc>('setFootprint');
  useDesign.getState().edit((d) => (set && safe(() => set(d, size))) || resizeFootprint(d, size.w ?? d.footprint.w, size.d ?? d.footprint.d));
}

export function setStories(stories: Footprint['stories']) {
  const set = op<(d: DesignDoc, s: Footprint['stories']) => DesignDoc>('setStories');
  useDesign.getState().edit((d) => (set && safe(() => set(d, stories))) || localStories(d, stories));
  if (stories === 1) useDesign.getState().setLevel(0);
}

/** Replace the whole design (template, AI, import) as one undo step, keeping the view state. */
export function replaceDoc(next: DesignDoc) {
  const s = useDesign.getState();
  s.edit(() => next);
  s.select([]);
  if (next.footprint.stories === 1) s.setLevel(0);
}

/** Check (and repair) a doc from outside (file, AI, share link) with core's validator when it is there. */
export async function validated(x: unknown, fallback: (x: unknown) => DesignDoc | null): Promise<{ doc: DesignDoc | null; error?: string }> {
  const mod = await loadLane('persist');
  const unwrap = x && typeof x === 'object' && 'format' in (x as object) && 'doc' in (x as object) ? (x as { doc: unknown }).doc : x;
  const check = pick<(x: unknown) => { ok: boolean; doc?: DesignDoc; error?: string }>(mod, ['validateDoc']);
  if (check) {
    const r = safe(() => check(unwrap));
    if (r) return r.ok && r.doc ? { doc: r.doc } : { doc: null, error: r.error };
  }
  return { doc: fallback(unwrap) };
}
