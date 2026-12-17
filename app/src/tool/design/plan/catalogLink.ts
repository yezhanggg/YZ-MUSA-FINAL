// Plan view → catalog (lane D5) without a hard import: the folder may not exist yet while the lanes build in parallel.
// Vite's glob returns {} for a missing file, and picks the file up when it appears.
// The lookup duck-types whatever the index exports (a getter function, an array, a Map or a record of items).
import type { CatalogItem, PlanShape } from '../contracts';
import type { Item } from '../model';

type Mod = Record<string, unknown>;
const catalogMods = import.meta.glob(['../catalog/index.ts', '../catalog/catalog.ts'], { eager: true }) as Record<string, Mod>;
// The shell's starter pieces (lane D6), used for ids the catalog lane does not have (or before it lands).
const starterMods = import.meta.glob('../ui/catalog.ts', { eager: true }) as Record<string, Mod>;

const isCatalogItem = (x: unknown): x is CatalogItem =>
  !!x && typeof x === 'object' && typeof (x as CatalogItem).id === 'string' && typeof (x as CatalogItem).plan === 'function' && !!(x as CatalogItem).size;

function collect<T>(mods: Record<string, Mod>, ok: (x: unknown) => x is T): Map<string, T> {
  const out = new Map<string, T>();
  const take = (x: unknown, depth: number) => {
    if (depth > 2 || !x) return;
    if (ok(x)) {
      out.set((x as unknown as { id: string }).id, x);
      return;
    }
    if (Array.isArray(x)) x.forEach((y) => take(y, depth + 1));
    else if (x instanceof Map) x.forEach((y) => take(y, depth + 1));
    else if (typeof x === 'object') Object.values(x as Record<string, unknown>).forEach((y) => take(y, depth + 1));
  };
  for (const m of Object.values(mods)) for (const [k, val] of Object.entries(m)) if (typeof val !== 'function' || k === 'default') take(val, 0);
  return out;
}

const getterOf = <T>(mods: Record<string, Mod>, names: string[], ok: (x: unknown) => x is T) => {
  for (const m of Object.values(mods))
    for (const n of names) {
      const f = m[n];
      if (typeof f === 'function')
        return (id: string) => {
          try {
            const r = (f as (id: string) => unknown)(id);
            return ok(r) ? r : undefined;
          } catch {
            return undefined;
          }
        };
    }
  return null;
};

let catalog: Map<string, CatalogItem> | null = null;
let catalogGet: ((id: string) => CatalogItem | undefined) | null | undefined;
/** Test/harness override: a lookup used before the real catalog. */
let override: ((id: string) => CatalogItem | undefined) | null = null;
export const setPlanCatalog = (fn: ((id: string) => CatalogItem | undefined) | null) => {
  override = fn;
  shapeCache = new WeakMap();
};

export function catalogItem(id: string): CatalogItem | undefined {
  const o = override?.(id);
  if (o) return o;
  if (catalogGet === undefined) catalogGet = getterOf(catalogMods, ['getItem', 'getCatalogItem', 'catalogItem', 'itemById', 'byId', 'lookup', 'find'], isCatalogItem);
  const viaGet = catalogGet?.(id);
  if (viaGet) return viaGet;
  if (!catalog) catalog = collect(catalogMods, isCatalogItem);
  const hit = catalog.get(id);
  if (hit) return hit;
  if (!starter) starter = collect(Object.fromEntries(Object.entries(starterMods).map(([k, m]) => [k, { STARTER: m.STARTER }])), isCatalogItem);
  return starter.get(id);
}
let starter: Map<string, CatalogItem> | null = null;

export const hasCatalog = () => Object.keys(catalogMods).length > 0 || !!override;

/** "Queen bed" from the catalog, else a readable id: "bed.queen" → "Bed queen". */
export function itemName(type: string): string {
  const c = catalogItem(type);
  if (c?.name) return c.name;
  const s = type.replace(/[._-]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

let shapeCache = new WeakMap<Item, PlanShape[] | null>();
/** Catalog plan symbol for an item (cached per item object), or null to draw the fallback box. */
export function planShapes(item: Item): PlanShape[] | null {
  if (shapeCache.has(item)) return shapeCache.get(item)!;
  let out: PlanShape[] | null = null;
  const c = catalogItem(item.type);
  if (c) {
    try {
      const s = c.plan(item);
      out = Array.isArray(s) && s.length ? s : null;
    } catch {
      out = null;
    }
  }
  shapeCache.set(item, out);
  return out;
}
