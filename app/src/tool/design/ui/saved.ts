// Saving designs in the browser, JSON files and share links. The browser library is core's persist.ts (D1): its
// slots ('lot:<lotId>' per lot, 'doc:<id>' per standalone design), its index, and its load validation. This file is
// the shell's thin adapter over it (the start screen lists several standalone designs, so each gets its own slot),
// plus the shell's extra guard (soundDoc) and store.repairDoc on every write and read. Designs saved by the shell's
// older key space ('bh-design:<id>') are moved over once, repaired or dropped.
import type { DesignDoc } from '../model';
import { KEY_PREFIX, deleteDesign, listDesigns, loadDesign, saveDesign, slotOf, type SavedMeta } from '../persist';
import { repairDoc } from '../store';

const OLD_PREFIX = 'bh-design:';
const OLD_INDEX = `${OLD_PREFIX}index`;
const MAX_KEPT = 24;

export interface SavedEntry {
  id: string;
  name: string;
  updatedAt: string;
  lotId?: string;
  /** Outer size, metres (for the start screen card). */
  w: number;
  d: number;
  items: number;
}

const store = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** The slot a design lives in: its lot's slot, else its own. */
export const slotFor = (doc: DesignDoc) => (doc.meta?.lotId ? slotOf(doc) : `doc:${doc.id}`);

/** A design that is safe to draw: repaired by the store's rules, then the shell's own all-numbers check. */
function fixed(doc: DesignDoc | null | undefined): DesignDoc | null {
  if (!doc) return null;
  try {
    const r = repairDoc(doc);
    return r && soundDoc(r) ? r : null;
  } catch {
    return null;
  }
}

/** One-time move of the shell's older saves into persist's slots (repaired; broken ones dropped). */
function migrate() {
  const s = store();
  if (!s) return;
  let old: { id?: string }[];
  try {
    const raw = s.getItem(OLD_INDEX);
    if (raw === null) return;
    old = JSON.parse(raw);
  } catch {
    old = [];
  }
  for (const e of Array.isArray(old) ? old : []) {
    if (!e || typeof e.id !== 'string') continue;
    try {
      const doc = fixed(asDoc(JSON.parse(s.getItem(OLD_PREFIX + e.id) ?? 'null')));
      if (doc) saveDesign(doc, { slot: slotFor(doc) });
    } catch {
      /* unreadable: dropped */
    }
    s.removeItem(OLD_PREFIX + e.id);
  }
  s.removeItem(OLD_INDEX);
}

const entryOf = (m: SavedMeta): SavedEntry => ({ id: m.id, name: m.name, updatedAt: m.updatedAt, lotId: m.lotId, w: m.w, d: m.d, items: m.items });
const finite = (m: SavedMeta) => Number.isFinite(m.w) && Number.isFinite(m.d) && m.w > 0 && m.d > 0;

/** Saved designs, newest first, one per design (a design saved under two slots shows once, its newest). */
export function listSaved(): SavedEntry[] {
  migrate();
  const seen = new Set<string>();
  const out: SavedEntry[] = [];
  for (const m of listDesigns()) {
    if (!m || typeof m.id !== 'string' || seen.has(m.id)) continue;
    if (!finite(m)) {
      deleteDesign(m.slot);
      continue;
    }
    seen.add(m.id);
    out.push(entryOf(m));
  }
  return out;
}

/** Save (or overwrite) a design. Returns false if the browser refused (full, private mode) or the design is broken. */
export function saveDoc(doc: DesignDoc): boolean {
  const good = fixed(doc);
  if (!good) return false;
  const ok = saveDesign(good, { slot: slotFor(good) });
  if (ok) {
    // Keep the library small: the oldest designs past MAX_KEPT go.
    const all = listDesigns();
    for (const old of all.slice(MAX_KEPT)) deleteDesign(old.slot);
  }
  return ok;
}

const slotsOf = (id: string) => listDesigns().filter((m) => m.id === id).map((m) => m.slot);

export function loadSaved(id: string): DesignDoc | null {
  migrate();
  for (const slot of slotsOf(id)) {
    const doc = fixed(loadDesign(slot));
    if (doc) return doc;
    deleteDesign(slot);
  }
  return null;
}

export function removeSaved(id: string) {
  for (const slot of slotsOf(id)) deleteDesign(slot);
}

/** The last design saved for this lot, if any. A broken one (a size that is not a number) is dropped so it never
 *  opens again. */
export function latestForLot(lotId: string): DesignDoc | null {
  migrate();
  const slot = slotOf(lotId);
  const raw = loadDesign(slot);
  const doc = fixed(raw);
  if (doc) return doc;
  // Present but unusable (or unreadable): gone.
  if (raw || store()?.getItem(KEY_PREFIX + slot)) deleteDesign(slot);
  return null;
}

const fin = (n: unknown) => typeof n === 'number' && Number.isFinite(n);
const finPt = (p: unknown) => !!p && typeof p === 'object' && fin((p as { x: unknown }).x) && fin((p as { y: unknown }).y);

/** The numbers the views draw from are all real numbers (a NaN size draws nothing and breaks the 3D view). */
export function soundDoc(d: DesignDoc): boolean {
  const fp = d.footprint;
  if (!fp || !fin(fp.w) || !fin(fp.d) || !(fp.w > 0) || !(fp.d > 0)) return false;
  for (const k of ['ceiling', 'pitch', 'height'] as const) {
    const v = (fp as unknown as Record<string, unknown>)[k];
    if (v !== undefined && v !== null && !fin(v)) return false;
  }
  if (!d.walls.every((w) => w && finPt(w.a) && finPt(w.b))) return false;
  if (!d.items.every((i) => i && finPt(i.pos) && i.size && fin(i.size.w) && fin(i.size.d))) return false;
  if (!d.rooms.every((r) => r && finPt(r.seed))) return false;
  return true;
}

/** A design from parsed JSON, or null if it is not one (light check: the shape the views rely on). */
export function asDoc(v: unknown): DesignDoc | null {
  const d = v as DesignDoc | null;
  if (!d || typeof d !== 'object' || d.version !== 1) return null;
  const fp = d.footprint;
  if (!fp || !(fp.w > 0) || !(fp.d > 0)) return null;
  for (const k of ['walls', 'openings', 'items', 'rooms'] as const) if (!Array.isArray(d[k])) return null;
  if (!soundDoc(d)) return null;
  const now = new Date().toISOString();
  const meta = (d.meta ?? {}) as Partial<DesignDoc['meta']>;
  return {
    ...d,
    name: typeof d.name === 'string' && d.name ? d.name : 'My cottage',
    finishes: d.finishes ?? {},
    meta: { ...meta, source: meta.source ?? 'import', createdAt: meta.createdAt ?? now, updatedAt: meta.updatedAt ?? now },
  };
}

// ----------------------------------------------------------------------------------------------- share links
const b64u = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (t: string) => {
  const s = atob(t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};
async function pipe(bytes: Uint8Array, stream: GenericTransformStream): Promise<Uint8Array> {
  const buf = await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream as unknown as TransformStream<Uint8Array, Uint8Array>)).arrayBuffer();
  return new Uint8Array(buf);
}

/** The design packed into a URL-safe string: `z.` + deflate, or `j.` + plain JSON where compression is missing. */
export async function packDoc(doc: DesignDoc): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(doc));
  if (typeof CompressionStream !== 'undefined') return `z.${b64u(await pipe(raw, new CompressionStream('deflate-raw')))}`;
  return `j.${b64u(raw)}`;
}

export async function unpackDoc(s: string): Promise<DesignDoc | null> {
  try {
    const [kind, body] = [s.slice(0, 2), s.slice(2)];
    let bytes: Uint8Array = unb64u(body);
    if (kind === 'z.') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    else if (kind !== 'j.') return null;
    return asDoc(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

/** A link that opens the design on the standalone page. */
export async function shareLink(doc: DesignDoc): Promise<string> {
  const base = typeof window === 'undefined' ? '' : `${window.location.origin}${window.location.pathname}`;
  return `${base}#/design?doc=${await packDoc(doc)}`;
}

/** The design in a `#/design?doc=...` hash, if there is one. */
export async function docFromHash(hash: string): Promise<DesignDoc | null> {
  const q = new URLSearchParams(hash.split('?')[1] ?? '');
  const s = q.get('doc');
  return s ? unpackDoc(s) : null;
}

/** Download a blob under a file name. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** "5459 Beacon St cottage" -> "5459-beacon-st-cottage". */
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'cottage';
