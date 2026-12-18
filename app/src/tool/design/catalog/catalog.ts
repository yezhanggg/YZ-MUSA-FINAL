// The Design Studio catalog: every furniture piece, fixture, door and window, with lookups, search and safe
// build / plan wrappers the views use (they never throw: an unknown id or a model bug gives a plain box).
import * as THREE from 'three';
import type { BuildCtx, Category, PlanShape } from '../contracts';
import { newId, type CatalogId, type Item, type Vec2 } from '../model';
import { bath } from './bath';
import { bedroom } from './bedroom';
import type { CatalogEntry } from './define';
import { decor } from './decor';
import { dining } from './dining';
import { doors } from './doors';
import { kitchen } from './kitchen';
import { laundry } from './laundry';
import { lighting } from './lighting';
import { living } from './living';
import { office } from './office';
import { outdoor } from './outdoor';
import { plants } from './plants';
import { rectD } from './plan2d';
import { stairs } from './stairs';
import { storage } from './storage';
import { windows } from './windows';

export type { CatalogEntry } from './define';
export { openingItem, setOpen, swingOf, type OpeningItem } from './opening';

export const CATALOG: CatalogEntry[] = [
  ...living, ...bedroom, ...kitchen, ...dining, ...bath, ...office, ...storage, ...laundry, ...lighting, ...decor, ...plants, ...outdoor, ...doors, ...windows, ...stairs,
];

/** Categories in catalog order, with labels for the shell. */
export const CATEGORIES: { id: Category; label: string }[] = [
  { id: 'living', label: 'Living' }, { id: 'bedroom', label: 'Bedroom' }, { id: 'kitchen', label: 'Kitchen' }, { id: 'dining', label: 'Dining' },
  { id: 'bath', label: 'Bath' }, { id: 'office', label: 'Office' }, { id: 'storage', label: 'Storage' }, { id: 'laundry', label: 'Laundry' },
  { id: 'lighting', label: 'Lighting + climate' }, { id: 'decor', label: 'Decor' }, { id: 'plants', label: 'Plants' }, { id: 'outdoor', label: 'Outdoor' },
  { id: 'door', label: 'Doors' }, { id: 'window', label: 'Windows' },
];

const BY_ID = new Map<CatalogId, CatalogEntry>(CATALOG.map((c) => [c.id, c]));

/** Other names for catalog pieces (ids other lanes' sample docs, templates and older saves use). */
export const ALIASES: Record<string, CatalogId> = {
  'sofa.3seat': 'sofa.3', 'chair.armchair': 'chair.arm', 'lamp.floor': 'light.floor', 'lamp.pendant': 'light.lantern', 'light.pendant': 'light.lantern',
  'plant.potted': 'plant.tree', 'plant.pot': 'plant.tree', 'plant.fig': 'plant.fiddle', 'storage.wardrobe': 'wardrobe', 'kitchen.upper': 'kitchen.wall',
  'kitchen.pantry': 'kitchen.tall', 'table.dining4': 'table.dining', 'table.nightstand': 'nightstand', 'decor.art': 'art.frame', 'decor.rug': 'rug.rect',
  'rug.8x10': 'rug.rect', 'decor.minisplit': 'ac.minisplit', 'door.french': 'door.double', 'door.swing': 'door.single', 'door.opening': 'opening.arch',
  'opening.cased': 'opening.arch', 'bath.wallhung': 'bath.pedestal', 'bath.sink.wall': 'bath.pedestal', 'bath.shower.rollin': 'bath.shower',
  'bath.shower.roll': 'bath.shower',
};

/** The piece for an id (or one of its ALIASES). */
export const byId = (id: CatalogId): CatalogEntry | undefined => BY_ID.get(id) ?? BY_ID.get(ALIASES[id] ?? '');

/** The pieces of one category (catalog order). */
export const byCategory = (cat: Category): CatalogEntry[] => CATALOG.filter((c) => c.category === cat);

/** Is this piece a door / window / cased opening that goes into a wall gap? */
export const isOpening = (c: Pick<CatalogEntry, 'opening'>) => !!c.opening;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Search by words: every word must hit the id, name, tags, category or rooms (prefix match). Best first: name
 * starts with the query, then whole-word name hits, then tag / room hits. Empty query = the whole catalog.
 */
export function search(q: string, opts: { category?: Category; room?: string; limit?: number } = {}): CatalogEntry[] {
  const words = norm(q).split(' ').filter(Boolean);
  const scored: { c: CatalogEntry; s: number }[] = [];
  for (const c of CATALOG) {
    if (opts.category && c.category !== opts.category) continue;
    if (opts.room && !(c.rooms ?? []).includes(opts.room as never)) continue;
    const name = norm(c.name), id = norm(c.id), tags = norm((c.tags ?? []).join(' ')), extra = norm(`${c.category} ${(c.rooms ?? []).join(' ')}`);
    const nameW = name.split(' '), idW = id.split(' '), tagW = tags.split(' '), extraW = extra.split(' ');
    let s = 0, ok = true;
    for (const w of words) {
      const hit = (xs: string[]) => xs.some((x) => x.startsWith(w));
      if (hit(nameW)) s += nameW.includes(w) ? 6 : 4;
      else if (hit(idW)) s += 3;
      else if (hit(tagW)) s += 2;
      else if (hit(extraW)) s += 1;
      else if (name.includes(w) || tags.includes(w)) s += 1;
      else {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    if (words.length && name.startsWith(words.join(' '))) s += 5;
    scored.push({ c, s });
  }
  if (words.length) scored.sort((a, b) => b.s - a.s);
  const out = scored.map((x) => x.c);
  return opts.limit ? out.slice(0, opts.limit) : out;
}

/** A new item of a catalog piece at its default size, centred at `pos`. */
export function newItem(c: CatalogEntry, pos: Vec2, level = 0): Item {
  return { id: newId('i'), type: c.id, level, pos: { ...pos }, rot: 0, size: { ...c.size }, elev: c.defaultElev ?? (c.mount === 'counter' ? 0.91 : 0) };
}

/** Clamp a size to the piece's min / max (pieces without them keep their default along that axis). */
export function clampSize(c: CatalogEntry, s: Item['size']): Item['size'] {
  const ax = (k: 'w' | 'd' | 'h') => {
    const lo = c.min?.[k], hi = c.max?.[k];
    if (lo === undefined && hi === undefined) return s[k];
    return Math.min(hi ?? Infinity, Math.max(lo ?? 0.01, s[k]));
  };
  return { w: ax('w'), d: ax('d'), h: ax('h') };
}

/** Tag every mesh with the doc id (MeshTag.id) so pickers and the style system know what they hit. */
function tagIds(o: THREE.Object3D, id: string) {
  o.traverse((m) => {
    if ((m as THREE.Mesh).isMesh) m.userData.tag = { ...(m.userData.tag ?? { kind: 'item' }), id };
  });
  o.userData.itemId = id;
}

/** Build any item; unknown ids and model errors give a plain box (logged once per id) instead of throwing. */
export function buildItem(item: Item, ctx: BuildCtx): THREE.Object3D {
  const c = byId(item.type);
  let o: THREE.Object3D | null = null;
  if (c) {
    try {
      o = c.build(item, ctx);
    } catch (e) {
      warnOnce(item.type, e);
    }
  }
  if (!o) {
    const g = new THREE.Group();
    const { w, d, h } = item.size;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), ctx.mat('body', item.finish));
    m.userData.tag = { kind: c?.opening ? 'opening' : 'item', part: 'body' };
    g.add(m);
    o = g;
  }
  tagIds(o, item.id);
  return o;
}

/** Plan symbol of any item; a plain outline for unknown ids or errors. */
export function planOf(item: Item): PlanShape[] {
  const c = byId(item.type);
  if (c) {
    try {
      const xs = c.plan(item);
      if (xs.length) return xs;
    } catch (e) {
      warnOnce(`${item.type}:plan`, e);
    }
  }
  return [{ d: rectD(0, 0, item.size.w, item.size.d), fill: 'body', stroke: 'line' }];
}

const warned = new Set<string>();
function warnOnce(key: string, e: unknown) {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[catalog] ${key} failed, drawing a box`, e);
}
