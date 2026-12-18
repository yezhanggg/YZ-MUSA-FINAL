// The catalog as the shell sees it: the catalog lane's pieces (D5) when its module is there, else a small starter
// set so the studio can still be tried (plain boxes with plan outlines). Thumbnails: the lane's own when it has a
// thumbnail function, else the piece's plan symbol drawn as SVG (PlanGlyph).
// three is loaded on the side (the starter pieces only build meshes for the 3D view, which loads three itself), so
// the catalog panel and the plan do not wait for it.
let THREE: typeof import('three') | null = null;
const threeReady = import('three').then((m) => (THREE = m));
export const whenThree = () => threeReady;
import type { BuildCtx, CatalogItem, Category, PlanShape } from '../contracts';
import type { Item } from '../model';

export const CATEGORY_LABEL: Record<Category, string> = {
  living: 'Living',
  bedroom: 'Bedroom',
  kitchen: 'Kitchen',
  dining: 'Dining',
  bath: 'Bath',
  office: 'Office',
  storage: 'Storage',
  laundry: 'Laundry',
  lighting: 'Lighting',
  decor: 'Decor',
  plants: 'Plants',
  outdoor: 'Outdoor',
  door: 'Doors',
  window: 'Windows',
};
export const CATEGORY_ORDER = Object.keys(CATEGORY_LABEL) as Category[];

type Mod = Record<string, unknown> | null;

const isItem = (v: unknown): v is CatalogItem => {
  const c = v as CatalogItem;
  return !!c && typeof c.id === 'string' && typeof c.name === 'string' && !!c.size && typeof c.plan === 'function';
};

/** The lane's list of pieces, whatever it calls it (an array, a map by id, or a function that returns one). */
export function itemsOf(mod: Mod): CatalogItem[] | null {
  if (!mod) return null;
  for (const k of ['CATALOG', 'catalog', 'ITEMS', 'items', 'CATALOG_ITEMS', 'default', 'all', 'list', 'getCatalog', 'catalogItems']) {
    let v = mod[k];
    if (typeof v === 'function' && !isItem(v)) {
      try {
        v = (v as () => unknown)();
      } catch {
        continue;
      }
    }
    if (Array.isArray(v)) {
      const xs = v.filter(isItem);
      if (xs.length) return xs;
    } else if (v && typeof v === 'object') {
      const xs = Object.values(v as Record<string, unknown>).filter(isItem);
      if (xs.length) return xs;
    }
  }
  return null;
}

/** The lane's thumbnail function (id or item -> image URL, maybe async), if it has one. */
export function thumbOf(mod: Mod): ((c: CatalogItem) => Promise<string | null>) | null {
  if (!mod) return null;
  for (const k of ['thumbnailUrl', 'thumbUrl', 'thumbnail', 'thumb', 'renderThumb', 'getThumb']) {
    const f = mod[k];
    if (typeof f !== 'function') continue;
    return async (c) => {
      try {
        // Try the item first, then the id (lanes differ).
        let out = await (f as (x: unknown) => unknown)(c);
        if (typeof out !== 'string') out = await (f as (x: unknown) => unknown)(c.id);
        return typeof out === 'string' && out ? out : null;
      } catch {
        return null;
      }
    };
  }
  return null;
}

/** An item standing in for the catalog piece at its default size (for thumbnails and plan symbols). */
export const sampleItem = (c: CatalogItem): Item => ({ id: `sample-${c.id}`, type: c.id, level: 0, pos: { x: 0, y: 0 }, rot: 0, size: { ...c.size }, elev: c.defaultElev ?? 0 });

/** Plan symbol paths for a piece; a plain outline if the piece's own plan() fails. */
export function planShapes(c: CatalogItem, item: Item = sampleItem(c)): PlanShape[] {
  try {
    const xs = c.plan(item);
    if (Array.isArray(xs) && xs.length) return xs;
  } catch {
    /* fall through */
  }
  return [rect(item.size.w, item.size.d)];
}

// ------------------------------------------------------------------------------------------- starter set
const rect = (w: number, d: number, x = 0, y = 0, fill: PlanShape['fill'] = 'body', stroke: PlanShape['stroke'] = 'line'): PlanShape => ({
  d: `M${x - w / 2} ${y - d / 2}H${x + w / 2}V${y + d / 2}H${x - w / 2}Z`,
  fill,
  stroke,
});
const line = (x1: number, y1: number, x2: number, y2: number, stroke: PlanShape['stroke'] = 'thin'): PlanShape => ({ d: `M${x1} ${y1}L${x2} ${y2}`, fill: 'none', stroke });
const circle = (r: number, x = 0, y = 0, fill: PlanShape['fill'] = 'body'): PlanShape => ({ d: `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`, fill, stroke: 'line' });

/** A box the size of the item, sitting on its elevation, in the item's own frame (centre at 0, bottom at 0). */
function box(item: Item, ctx: BuildCtx, part: Parameters<BuildCtx['mat']>[0] = 'body') {
  if (!THREE) throw new Error('three is still loading');
  const g = new THREE.Group();
  const { w, d, h } = item.size;
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), ctx.mat(part, item.finish));
  m.position.y = h / 2;
  m.userData.tag = { kind: 'item', id: item.id, part };
  g.add(m);
  return g;
}

const starter = (c: Omit<CatalogItem, 'plan' | 'build'> & { plan?: CatalogItem['plan']; part?: Parameters<BuildCtx['mat']>[0] }): CatalogItem => ({
  plan: (it) => [rect(it.size.w, it.size.d)],
  build: (it, ctx) => box(it, ctx, c.part),
  ...c,
  tags: [...(c.tags ?? []), 'starter'],
});

/** Used only while the catalog lane is not there: enough to try placing, moving and checking. */
export const STARTER: CatalogItem[] = [
  starter({ id: 'door.single', name: 'Door', category: 'door', size: { w: 0.91, d: 0.1, h: 2.03 }, mount: 'wall', opening: { kind: 'door', defaultSill: 0, swing: true } }),
  starter({ id: 'window.casement', name: 'Casement window', category: 'window', size: { w: 0.91, d: 0.1, h: 1.22 }, mount: 'wall', opening: { kind: 'window', defaultSill: 0.91 }, part: 'glass' }),
  starter({
    id: 'bed.queen', name: 'Queen bed', category: 'bedroom', size: { w: 1.52, d: 2.03, h: 0.6 }, mount: 'floor', rooms: ['bedroom'], clearance: { side: 0.6, front: 0.6 },
    plan: (it) => [rect(it.size.w, it.size.d), rect(it.size.w * 0.38, 0.28, -it.size.w * 0.22, -it.size.d / 2 + 0.24, 'body', 'thin'), rect(it.size.w * 0.38, 0.28, it.size.w * 0.22, -it.size.d / 2 + 0.24, 'body', 'thin'), line(-it.size.w / 2, -it.size.d / 2 + 0.55, it.size.w / 2, -it.size.d / 2 + 0.55)],
  }),
  starter({
    id: 'sofa.3seat', name: 'Sofa', category: 'living', size: { w: 2.13, d: 0.91, h: 0.84 }, mount: 'floor', rooms: ['living'], clearance: { front: 0.45 }, part: 'fabric',
    plan: (it) => [rect(it.size.w, it.size.d), line(-it.size.w / 2, -it.size.d / 2 + 0.22, it.size.w / 2, -it.size.d / 2 + 0.22), line(-it.size.w / 2 + 0.22, -it.size.d / 2 + 0.22, -it.size.w / 2 + 0.22, it.size.d / 2), line(it.size.w / 2 - 0.22, -it.size.d / 2 + 0.22, it.size.w / 2 - 0.22, it.size.d / 2)],
  }),
  starter({ id: 'table.coffee', name: 'Coffee table', category: 'living', size: { w: 1.07, d: 0.56, h: 0.43 }, mount: 'floor', rooms: ['living'], part: 'wood' }),
  starter({ id: 'table.dining4', name: 'Dining table', category: 'dining', size: { w: 1.52, d: 0.91, h: 0.76 }, mount: 'floor', rooms: ['dining', 'kitchen'], clearance: { side: 0.9, front: 0.9 }, part: 'wood' }),
  starter({ id: 'chair.dining', name: 'Dining chair', category: 'dining', size: { w: 0.46, d: 0.51, h: 0.86 }, mount: 'floor', rooms: ['dining'], part: 'wood' }),
  starter({ id: 'desk', name: 'Desk', category: 'office', size: { w: 1.22, d: 0.61, h: 0.76 }, mount: 'floor', rooms: ['office', 'bedroom'], part: 'wood' }),
  starter({ id: 'kitchen.base', name: 'Base cabinets', category: 'kitchen', size: { w: 1.83, d: 0.61, h: 0.91 }, mount: 'floor', rooms: ['kitchen'], clearance: { front: 1.07 } }),
  starter({ id: 'kitchen.fridge', name: 'Fridge', category: 'kitchen', size: { w: 0.76, d: 0.76, h: 1.78 }, mount: 'floor', rooms: ['kitchen'], clearance: { front: 1.07 }, part: 'metal' }),
  starter({ id: 'bath.toilet', name: 'Toilet', category: 'bath', size: { w: 0.43, d: 0.71, h: 0.76 }, mount: 'floor', rooms: ['bath'], clearance: { front: 0.53, side: 0.38 }, part: 'ceramic', plan: (it) => [rect(it.size.w, 0.2, 0, -it.size.d / 2 + 0.1), { d: `M${-it.size.w / 2 + 0.03} ${-it.size.d / 2 + 0.22}h${it.size.w - 0.06}v0.15a${(it.size.w - 0.06) / 2} 0.3 0 0 1 ${-(it.size.w - 0.06)} 0Z`, fill: 'body', stroke: 'line' }] }),
  starter({ id: 'bath.vanity', name: 'Vanity', category: 'bath', size: { w: 0.76, d: 0.53, h: 0.86 }, mount: 'floor', rooms: ['bath'], clearance: { front: 0.53 } }),
  starter({ id: 'plant.tree', name: 'Potted tree', category: 'plants', size: { w: 0.6, d: 0.6, h: 1.5 }, mount: 'floor', part: 'plant', plan: (it) => [circle(it.size.w / 2), circle(it.size.w / 5, 0, 0, 'accent')] }),
  starter({ id: 'decor.art', name: 'Framed art', category: 'decor', size: { w: 0.91, d: 0.04, h: 0.61 }, mount: 'wall', defaultElev: 1.3 }),
];
