// Design Studio persistence:
// - Browser saves in localStorage, one slot per lot ('lot:<lotId>') or 'standalone', plus an index for lists.
// - Autosave: debounced, waits for drags to end, flushes when the tab hides or the studio closes.
// - JSON export/import: a versioned envelope; import validates and repairs (unknown fields dropped, broken
//   references removed with a warning) and rejects anything malformed or from a newer version.
// - Share links: `#/design?d=<code>`, the doc compacted (mm rounding, short ids) and deflated with
//   CompressionStream when the browser has it ('z' codes), plain base64url JSON otherwise ('j' codes).
import { EXT_WALL, INT_WALL, newId, type DesignDoc, type Footprint, type Id, type Item, type Opening, type Room, type RoomKind, type Vec2, type Wall } from './model';
import { useDesign } from './store';

export const FORMAT = 'bh-design';
export const DOC_VERSION = 1;
export const KEY_PREFIX = 'bh.design.v1:';
export const INDEX_KEY = 'bh.design.v1.index';
export const STANDALONE = 'standalone';
/** Largest JSON import / decoded share accepted (bytes). */
export const MAX_IMPORT_BYTES = 5_000_000;
/** Most walls + openings + items + rooms in one doc. */
export const MAX_ENTITIES = 20_000;

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type LoadResult = { ok: true; doc: DesignDoc; warnings: string[] } | { ok: false; error: string };

export interface SavedMeta {
  slot: string;
  id: Id;
  name: string;
  lotId?: string;
  place?: string;
  updatedAt: string;
  w: number;
  d: number;
  items: number;
  rooms: number;
}

// ------------------------------------------------------------------ storage
/** A Map-backed Storage (tests, private mode, no window). */
export function memoryStorage(): StorageLike & { clear(): void; keys(): string[] } {
  const m = new Map<string, string>();
  return {
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    keys: () => [...m.keys()],
  };
}
let fallback: StorageLike | null = null;
function storageOf(s?: StorageLike): StorageLike {
  if (s) return s;
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (ls) {
      ls.getItem(INDEX_KEY);
      return ls;
    }
  } catch {
    // Blocked storage (privacy settings): fall through to memory.
  }
  return (fallback ??= memoryStorage());
}

/** The save slot for a doc or lot id: 'lot:<lotId>' or 'standalone'. */
export function slotOf(x?: DesignDoc | string | null): string {
  const lot = typeof x === 'string' ? x : x?.meta.lotId;
  return lot ? `lot:${lot}` : STANDALONE;
}
const keyOf = (slot: string) => KEY_PREFIX + slot;

function readIndex(st: StorageLike): SavedMeta[] {
  try {
    const v = JSON.parse(st.getItem(INDEX_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.slot === 'string') : [];
  } catch {
    return [];
  }
}
function writeIndex(st: StorageLike, list: SavedMeta[]) {
  st.setItem(INDEX_KEY, JSON.stringify(list));
}
const metaOf = (slot: string, d: DesignDoc): SavedMeta => ({
  slot, id: d.id, name: d.name, ...(d.meta.lotId ? { lotId: d.meta.lotId } : {}), ...(d.meta.place ? { place: d.meta.place } : {}),
  updatedAt: d.meta.updatedAt, w: d.footprint.w, d: d.footprint.d, items: d.items.length, rooms: d.rooms.length,
});

/** Save a doc to its slot (or `slot`). False when the browser refuses (quota, blocked). */
export function saveDesign(doc: DesignDoc, opts: { slot?: string; storage?: StorageLike } = {}): boolean {
  // A doc with no usable footprint (a NaN bug upstream) is never written: it would come back on every open.
  const fp = doc?.footprint;
  if (!fp || !isNum(fp.w) || !isNum(fp.d) || fp.w <= 0 || fp.d <= 0) return false;
  const st = storageOf(opts.storage);
  const slot = opts.slot ?? slotOf(doc);
  try {
    st.setItem(keyOf(slot), JSON.stringify(doc));
    const list = readIndex(st).filter((m) => m.slot !== slot);
    list.unshift(metaOf(slot, doc));
    writeIndex(st, list);
    return true;
  } catch {
    return false;
  }
}
/** Save to the doc's own slot (the shell's autosave looks for this name). */
export const saveDoc = (doc: DesignDoc) => saveDesign(doc);
export const saveLocal = saveDoc;

/** Load and validate a saved design; null when missing or unreadable. */
export function loadDesign(slot: string, storage?: StorageLike): DesignDoc | null {
  const raw = storageOf(storage).getItem(keyOf(slot));
  if (!raw) return null;
  const r = importJSON(raw);
  return r.ok ? r.doc : null;
}
/** Saved designs, newest first (the index heals itself when a slot went missing). */
export function listDesigns(storage?: StorageLike): SavedMeta[] {
  const st = storageOf(storage);
  const list = readIndex(st);
  const live = list.filter((m) => st.getItem(keyOf(m.slot)) !== null);
  if (live.length !== list.length) {
    try { writeIndex(st, live); } catch { /* read-only storage */ }
  }
  return live.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}
export function deleteDesign(slot: string, storage?: StorageLike): void {
  const st = storageOf(storage);
  try {
    st.removeItem(keyOf(slot));
    writeIndex(st, readIndex(st).filter((m) => m.slot !== slot));
  } catch {
    // ignore
  }
}

// ------------------------------------------------------------------ autosave
export interface AutosaveOpts {
  /** Debounce, ms (default 800). */
  delayMs?: number;
  storage?: StorageLike;
  /** Slot for a doc (default slotOf(doc)). */
  slot?: (doc: DesignDoc) => string;
  /** Store to watch (default useDesign). */
  store?: Pick<typeof useDesign, 'subscribe' | 'getState'>;
  onSave?: (ok: boolean, doc: DesignDoc) => void;
}

/**
 * Save the design after every settled change (debounced). Drags save once, on release. A freshly loaded doc is
 * not saved until it changes. Returns stop(): unsubscribes and writes anything still waiting.
 */
export function startAutosave(opts: AutosaveOpts = {}): () => void {
  const st = opts.store ?? useDesign;
  const delay = opts.delayMs ?? 800;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty: DesignDoc | null = null;
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (!dirty) return;
    const d = dirty;
    dirty = null;
    const ok = saveDesign(d, { slot: opts.slot?.(d), storage: opts.storage });
    opts.onSave?.(ok, d);
  };
  const unsub = st.subscribe((s, prev) => {
    const dragEnded = !!prev.pending && !s.pending;
    if (s.doc === prev.doc && !dragEnded) return;
    if (s.pending) return; // mid-drag: wait for the release
    if (s.doc.id !== prev.doc.id && !s.past.length && !s.future.length) return; // load(): not a change
    dirty = s.doc;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(flush, delay);
  });
  const w = (globalThis as { window?: Window }).window;
  const doc = (globalThis as { document?: Document }).document;
  const onHide = () => {
    if (!doc || doc.visibilityState === 'hidden') flush();
  };
  w?.addEventListener('pagehide', flush);
  doc?.addEventListener('visibilitychange', onHide);
  return () => {
    unsub();
    w?.removeEventListener('pagehide', flush);
    doc?.removeEventListener('visibilitychange', onHide);
    flush();
  };
}

// ------------------------------------------------------------------ validation
const ROOM_KINDS: readonly RoomKind[] = ['living', 'kitchen', 'dining', 'bedroom', 'bath', 'laundry', 'closet', 'hall', 'office', 'studio', 'other'];
const SOURCES: readonly DesignDoc['meta']['source'][] = ['blank', 'template', 'ai', 'import', 'lot'];
const ROOFS: readonly Footprint['roof']['form'][] = ['gable', 'hip', 'shed', 'flat'];
const COORD = 1000;

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const num = (x: unknown, lo: number, hi: number, dflt: number) => (isNum(x) ? clamp(x, lo, hi) : dflt);
const str = (x: unknown, max = 200): string | undefined => (typeof x === 'string' ? x.slice(0, max) : undefined);
const vec2 = (x: unknown): Vec2 | null =>
  isObj(x) && isNum(x.x) && isNum(x.y) && Math.abs(x.x) <= COORD && Math.abs(x.y) <= COORD ? { x: x.x, y: x.y } : null;
const level = (x: unknown) => (isNum(x) ? clamp(Math.round(x), 0, 3) : 0);
const strMap = (x: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (isObj(x)) for (const [k, v] of Object.entries(x)) if (typeof v === 'string' && k !== '__proto__') out[k] = v.slice(0, 120);
  return out;
};

/**
 * Check and repair an untrusted doc (import, share link, AI output, old saves). Rejects: not an object, wrong or
 * newer version, missing/invalid footprint, walls/items/openings/rooms that are not arrays, too many entities.
 * Repairs with a warning: bad entries dropped, openings on missing walls dropped, duplicate ids renamed, numbers
 * clamped, missing optional fields defaulted. Unknown fields are dropped.
 */
export function validateDoc(x: unknown): LoadResult {
  if (!isObj(x)) return { ok: false, error: 'Not a design (expected a JSON object).' };
  if (x.version === undefined) return { ok: false, error: 'Not a design file (no version).' };
  if (isNum(x.version) && x.version > DOC_VERSION) return { ok: false, error: `This design was made by a newer version of the studio (v${x.version}).` };
  if (x.version !== DOC_VERSION) return { ok: false, error: `Unsupported design version: ${String(x.version)}.` };
  const fp = x.footprint;
  if (!isObj(fp) || !isNum(fp.w) || !isNum(fp.d) || fp.w < 1 || fp.d < 1 || fp.w > 100 || fp.d > 100) {
    return { ok: false, error: 'The design has no valid footprint (width and depth in metres).' };
  }
  for (const k of ['walls', 'items'] as const) if (!Array.isArray(x[k])) return { ok: false, error: `The design's ${k} are missing or not a list.` };
  for (const k of ['openings', 'rooms'] as const) {
    if (x[k] !== undefined && !Array.isArray(x[k])) return { ok: false, error: `The design's ${k} are not a list.` };
  }
  const rawWalls = x.walls as unknown[], rawItems = x.items as unknown[];
  const rawOpenings = (x.openings as unknown[] | undefined) ?? [], rawRooms = (x.rooms as unknown[] | undefined) ?? [];
  if (rawWalls.length + rawItems.length + rawOpenings.length + rawRooms.length > MAX_ENTITIES) {
    return { ok: false, error: 'The design is too large to open.' };
  }
  const warnings: string[] = [];
  const dropped: Record<string, number> = {};
  const drop = (k: string) => (dropped[k] = (dropped[k] ?? 0) + 1);
  const seen = new Set<string>();
  let renamed = 0;
  const uid = (v: unknown, prefix: string) => {
    let id = typeof v === 'string' && v && v.length <= 64 ? v : '';
    if (!id || seen.has(id)) {
      if (id) renamed++;
      id = newId(prefix);
    }
    seen.add(id);
    return id;
  };

  const stories = fp.stories === 1 || fp.stories === 1.5 || fp.stories === 2 ? fp.stories : 1;
  if (fp.stories !== undefined && stories !== fp.stories) warnings.push('Unknown number of stories; set to 1.');
  const roof = isObj(fp.roof) ? fp.roof : {};
  const footprint: Footprint = {
    w: fp.w,
    d: fp.d,
    stories,
    ceiling: num(fp.ceiling, 2, 6, 2.74),
    floorDepth: num(fp.floorDepth, 0, 1, 0.3),
    roof: {
      form: ROOFS.includes(roof.form as Footprint['roof']['form']) ? (roof.form as Footprint['roof']['form']) : 'gable',
      pitchDeg: num(roof.pitchDeg, 0, 75, 30),
      ridgeAxis: roof.ridgeAxis === 'x' || roof.ridgeAxis === 'y' ? roof.ridgeAxis : fp.w >= fp.d ? 'x' : 'y',
      overhang: num(roof.overhang, 0, 2, 0.3),
    },
  };
  if (isObj(fp.limits)) {
    const lim: Record<string, number> = {};
    for (const [k, v] of Object.entries(fp.limits)) if (isNum(v) && v > 0 && k !== '__proto__') lim[k] = v;
    if (Object.keys(lim).length) footprint.limits = lim as NonNullable<Footprint['limits']>;
  }

  const walls: Wall[] = [];
  for (const r of rawWalls) {
    const a = isObj(r) ? vec2(r.a) : null, b = isObj(r) ? vec2(r.b) : null;
    if (!isObj(r) || !a || !b || Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) { drop('walls'); continue; }
    const kind = r.kind === 'exterior' ? 'exterior' : 'interior';
    const w: Wall = { id: uid(r.id, 'w'), level: level(r.level), a, b, thickness: num(r.thickness, 0.02, 1, kind === 'exterior' ? EXT_WALL : INT_WALL), kind };
    if (isNum(r.height)) w.height = clamp(r.height, 0.5, 10);
    if (isObj(r.finish)) {
      const f = strMap(r.finish);
      const fin: Wall['finish'] = {};
      if (f.left) fin.left = f.left;
      if (f.right) fin.right = f.right;
      if (fin.left || fin.right) w.finish = fin;
    }
    walls.push(w);
  }
  const wallIds = new Set(walls.map((w) => w.id));

  const openings: Opening[] = [];
  for (const r of rawOpenings) {
    if (!isObj(r) || typeof r.wallId !== 'string' || !wallIds.has(r.wallId) || !isNum(r.t) || !isNum(r.width) || r.width <= 0) { drop('openings'); continue; }
    const type = str(r.type, 80);
    const kind: Opening['kind'] | null =
      r.kind === 'door' || r.kind === 'window' || r.kind === 'opening' ? r.kind
        : type?.startsWith('door') ? 'door' : type?.startsWith('window') ? 'window' : null;
    if (!kind) { drop('openings'); continue; }
    const o: Opening = {
      id: uid(r.id, 'o'), wallId: r.wallId, kind, type: type || `${kind}.single`,
      t: clamp(r.t, -COORD, COORD), width: clamp(r.width, 0.1, 10),
      height: num(r.height, 0.1, 10, kind === 'window' ? 1.2 : 2.03),
      sill: kind === 'door' ? 0 : num(r.sill, 0, 10, kind === 'window' ? 0.9 : 0),
    };
    if (typeof r.swingLeft === 'boolean') o.swingLeft = r.swingLeft;
    if (r.hinge === 'a' || r.hinge === 'b') o.hinge = r.hinge;
    openings.push(o);
  }

  const items: Item[] = [];
  for (const r of rawItems) {
    const pos = isObj(r) ? vec2(r.pos) : null;
    const sz = isObj(r) && isObj(r.size) ? r.size : null;
    if (!isObj(r) || typeof r.type !== 'string' || !r.type || !pos || !sz || ![sz.w, sz.d, sz.h].every((v) => isNum(v) && v > 0)) { drop('items'); continue; }
    const it: Item = {
      id: uid(r.id, 'i'), type: r.type.slice(0, 80), level: level(r.level), pos,
      rot: isNum(r.rot) ? r.rot : 0,
      size: { w: clamp(sz.w as number, 0.01, 30), d: clamp(sz.d as number, 0.01, 30), h: clamp(sz.h as number, 0.01, 30) },
      elev: num(r.elev, 0, 20, 0),
    };
    const finish = str(r.finish, 120), label = str(r.label, 120);
    if (finish) it.finish = finish;
    if (label) it.label = label;
    for (const k of ['lift', 'accent', 'locked'] as const) if (r[k] === true) it[k] = true;
    items.push(it);
  }

  const rooms: Room[] = [];
  for (const r of rawRooms) {
    const seed = isObj(r) ? vec2(r.seed) : null;
    if (!isObj(r) || !seed) { drop('rooms'); continue; }
    const kind = ROOM_KINDS.includes(r.kind as RoomKind) ? (r.kind as RoomKind) : 'other';
    const room: Room = { id: uid(r.id, 'r'), level: level(r.level), name: str(r.name, 80) || 'Room', kind, seed };
    const floor = str(r.floor, 120);
    if (floor) room.floor = floor;
    if (r.labelPinned === true) room.labelPinned = true;
    rooms.push(room);
  }

  const m = isObj(x.meta) ? x.meta : {};
  const now = new Date().toISOString();
  const meta: DesignDoc['meta'] = {
    source: SOURCES.includes(m.source as DesignDoc['meta']['source']) ? (m.source as DesignDoc['meta']['source']) : 'import',
    createdAt: str(m.createdAt, 40) || now,
    updatedAt: str(m.updatedAt, 40) || now,
  };
  for (const k of ['lotId', 'place', 'tract'] as const) {
    const v = str(m[k], 120);
    if (v) meta[k] = v;
  }

  for (const [k, n] of Object.entries(dropped)) warnings.push(`Dropped ${n} unreadable ${n === 1 ? k.replace(/s$/, '') : k}.`);
  if (renamed) warnings.push(`Renamed ${renamed} duplicate id${renamed === 1 ? '' : 's'}.`);
  const docId = typeof x.id === 'string' && x.id && x.id.length <= 64 ? x.id : newId('d');
  return {
    ok: true,
    warnings,
    doc: {
      version: 1,
      id: docId,
      name: str(x.name, 120)?.trim() || 'Imported design',
      footprint,
      walls,
      openings,
      items,
      rooms,
      finishes: strMap(x.finishes) as DesignDoc['finishes'],
      meta,
    },
  };
}

// ------------------------------------------------------------------ JSON export / import
export interface DesignFile { format: typeof FORMAT; version: number; exportedAt: string; doc: DesignDoc }

/** The doc as a versioned JSON file. */
export function exportJSON(doc: DesignDoc, opts: { pretty?: boolean } = {}): string {
  const file: DesignFile = { format: FORMAT, version: DOC_VERSION, exportedAt: new Date().toISOString(), doc };
  return JSON.stringify(file, null, opts.pretty === false ? undefined : 2);
}

/** A file name for the doc: "my-cottage-2026-12-15.design.json". */
export function exportFilename(doc: DesignDoc): string {
  const base = doc.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'design';
  return `${base}-${new Date().toISOString().slice(0, 10)}.design.json`;
}

/** Browser: download the doc as JSON. */
export function downloadJSON(doc: DesignDoc, filename = exportFilename(doc)): void {
  const blob = new Blob([exportJSON(doc)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Parse + validate a design file (the export envelope or a bare doc). */
export function importJSON(text: string): LoadResult {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'The file is empty.' };
  if (text.length > MAX_IMPORT_BYTES) return { ok: false, error: 'The file is too large to be a design.' };
  let x: unknown;
  try {
    x = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The file is not valid JSON.' };
  }
  if (isObj(x) && x.format !== undefined) {
    if (x.format !== FORMAT) return { ok: false, error: 'This JSON file is not a cottage design.' };
    if (isNum(x.version) && x.version > DOC_VERSION) return { ok: false, error: `This design was made by a newer version of the studio (v${x.version}).` };
    return validateDoc(x.doc);
  }
  return validateDoc(x);
}

/** Browser: read a File (input/drop) and import it. */
export async function importFile(file: Blob): Promise<LoadResult> {
  if (file.size > MAX_IMPORT_BYTES) return { ok: false, error: 'The file is too large to be a design.' };
  return importJSON(await file.text());
}

// ------------------------------------------------------------------ share links
export const SHARE_ROUTE = '#/design';

/** Shrink a doc for a link: numbers to mm (rotations to 1e-4 rad), short ids, no timestamps. */
export function compactDoc(doc: DesignDoc): unknown {
  const ids = new Map<Id, Id>();
  const counters: Record<string, number> = {};
  const short = (id: Id, p: string) => {
    let s = ids.get(id);
    if (!s) {
      counters[p] = (counters[p] ?? 0) + 1;
      s = p + counters[p].toString(36);
      ids.set(id, s);
    }
    return s;
  };
  doc.walls.forEach((w) => short(w.id, 'w'));
  doc.openings.forEach((o) => short(o.id, 'o'));
  doc.items.forEach((i) => short(i.id, 'i'));
  doc.rooms.forEach((r) => short(r.id, 'r'));
  const round = (v: unknown, key = ''): unknown => {
    if (typeof v === 'number') {
      const k = key === 'rot' ? 1e4 : 1e3;
      return Math.round(v * k) / k;
    }
    if (Array.isArray(v)) return v.map((x) => round(x));
    if (isObj(v)) {
      const o: Obj = {};
      for (const [k, x] of Object.entries(v)) if (x !== undefined) o[k] = round(x, k);
      return o;
    }
    return v;
  };
  const { createdAt: _c, updatedAt: _u, ...meta } = doc.meta;
  return round({
    ...doc,
    walls: doc.walls.map((w) => ({ ...w, id: ids.get(w.id) })),
    openings: doc.openings.map((o) => ({ ...o, id: ids.get(o.id), wallId: ids.get(o.wallId) ?? o.wallId })),
    items: doc.items.map((i) => ({ ...i, id: ids.get(i.id) })),
    rooms: doc.rooms.map((r) => ({ ...r, id: ids.get(r.id) })),
    meta,
  });
}

function toB64url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s: string): Uint8Array {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
/** Run bytes through a (de)compression stream, refusing output past `cap` bytes (zip bombs). */
async function pipeBytes(bytes: Uint8Array, stream: GenericTransformStream, cap: number): Promise<Uint8Array> {
  const src = new Blob([bytes as unknown as ArrayBuffer]).stream().pipeThrough(stream as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  const reader = src.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) {
      await reader.cancel();
      throw new Error('too large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
const hasStreams = () => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

/** The share code for a doc ('z…' deflated, or 'j…' plain when the browser has no CompressionStream). */
export async function encodeShare(doc: DesignDoc): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(compactDoc(doc)));
  if (hasStreams()) {
    try {
      return 'z' + toB64url(await pipeBytes(bytes, new CompressionStream('deflate-raw'), Infinity));
    } catch {
      // fall through to plain
    }
  }
  return 'j' + toB64url(bytes);
}

/** Decode + validate a share code. */
export async function decodeShare(code: string): Promise<LoadResult> {
  if (typeof code !== 'string' || code.length < 2 || code.length > 400_000 || !/^[zj][A-Za-z0-9_-]+$/.test(code)) {
    return { ok: false, error: 'This share link is broken.' };
  }
  let bytes: Uint8Array;
  try {
    bytes = fromB64url(code.slice(1));
    if (code[0] === 'z') {
      if (!hasStreams()) return { ok: false, error: 'This browser cannot open compressed share links.' };
      bytes = await pipeBytes(bytes, new DecompressionStream('deflate-raw'), MAX_IMPORT_BYTES);
    }
  } catch {
    return { ok: false, error: 'This share link is broken.' };
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: 'This share link is broken.' };
  }
  const r = importJSON(text);
  return r.ok ? { ...r, doc: { ...r.doc, meta: { ...r.doc.meta, source: r.doc.meta.source === 'blank' ? 'import' : r.doc.meta.source } } } : r;
}

/** Full share URL: `<page>#/design?d=<code>` (page = current location without its hash). */
export async function shareURL(doc: DesignDoc, base?: string): Promise<string> {
  const loc = (globalThis as { location?: Location }).location;
  const page = base ?? (loc ? `${loc.origin}${loc.pathname}${loc.search}` : '');
  return `${page}${SHARE_ROUTE}?d=${await encodeShare(doc)}`;
}

/** The share code in a `#/design?d=…` hash, or null. */
export function shareCodeFromHash(hash: string): string | null {
  const h = (hash ?? '').replace(/^#/, '');
  const [path, query] = h.split('?');
  if (!/^\/?design\/?$/.test(path)) return null;
  const d = new URLSearchParams(query ?? '').get('d');
  return d && /^[zj][A-Za-z0-9_-]+$/.test(d) ? d : null;
}

/** Decode the design in a share hash; null when the hash has none. */
export async function docFromHash(hash: string): Promise<LoadResult | null> {
  const code = shareCodeFromHash(hash);
  return code ? decodeShare(code) : null;
}
