// What a doc piece is, for the rules: the role of an item (toilet, bed, counter...) and the clear opening of a door or
// window. Read from the catalog entry when there is one (name, category, tags), else from the catalog id itself, so
// the checks work before the catalog lane lands and with ids it does not know.
import type { CatalogItem } from '../contracts';
import type { CatalogId, Item, Opening } from '../model';

/** Anything the shell can hand over as the catalog: a list, a map, an id → item record, or a lookup function. */
export type CatalogLike =
  | readonly CatalogItem[]
  | ReadonlyMap<CatalogId, CatalogItem>
  | Readonly<Record<CatalogId, CatalogItem>>
  | ((id: CatalogId) => CatalogItem | undefined)
  | null
  | undefined;

export type Lookup = (id: CatalogId) => CatalogItem | undefined;

const lists = new WeakMap<object, Map<CatalogId, CatalogItem>>();

/** One lookup function for any catalog shape. */
export function lookupOf(c: CatalogLike): Lookup {
  if (!c) return () => undefined;
  if (typeof c === 'function') return c;
  if (Array.isArray(c)) {
    let m = lists.get(c);
    if (!m) {
      m = new Map((c as readonly CatalogItem[]).map((x) => [x.id, x]));
      lists.set(c, m);
    }
    const map = m;
    return (id) => map.get(id);
  }
  if (c instanceof Map) return (id) => (c as ReadonlyMap<CatalogId, CatalogItem>).get(id);
  const rec = c as Readonly<Record<CatalogId, CatalogItem>>;
  return (id) => (Object.prototype.hasOwnProperty.call(rec, id) ? rec[id] : undefined);
}

export type Role =
  | 'toilet' | 'lav' | 'shower' | 'tub' | 'sink' | 'range' | 'fridge' | 'dishwasher' | 'counter' | 'wallcab' | 'island' | 'hood'
  | 'laundry' | 'bed' | 'nightstand' | 'sofa' | 'chair' | 'stool' | 'table' | 'desk' | 'rug' | 'storage' | 'stair' | 'ladder'
  | 'light' | 'plant' | 'art' | 'media' | 'ac' | 'other';

const RULES: [RegExp, Role][] = [
  [/\b(toilet|water ?closet|wc)\b/, 'toilet'],
  [/\b(vanity|lavatory|washbasin|basin|lav)\b|bath\.sink|sink\.bath|sink\.(pedestal|wall)/, 'lav'],
  [/\b(tub|bathtub)\b|bath\.tub|tub\./, 'tub'],
  [/\bshower/, 'shower'],
  [/\bdishwasher|\bdw\b/, 'dishwasher'],
  [/\b(washer|dryer|laundry)/, 'laundry'],
  [/\b(fridge|refrigerator)/, 'fridge'],
  [/\bhood\b|range\.hood|hood\./, 'hood'],
  [/\b(range|stove|cooktop|oven)\b/, 'range'],
  [/\bstool/, 'stool'],
  [/\b(chair|armchair|recliner|bench)/, 'chair'],
  [/\bisland\b/, 'island'],
  [/\bsink\b/, 'sink'],
  [/wall[ ._-]?cab|cabinet\.wall|upper[ ._-]?cab|kitchen\.wall/, 'wallcab'],
  [/\bcounter|base[ ._-]?cab|cabinet\.base|kitchen\.(base|run|drawers)/, 'counter'],
  [/\bship\b|\bladder\b|alternating/, 'ladder'],
  [/\bstair/, 'stair'],
  [/\b(nightstand|bedside)/, 'nightstand'],
  [/\b(sofa|sectional|couch|loveseat|settee)/, 'sofa'],
  [/\b(bed|bunk|daybed|crib)\b|^bed\./, 'bed'],
  [/\b(lamp|pendant|light|chandelier|sconce|lantern)/, 'light'],
  [/\bdesk\b/, 'desk'],
  [/\btable\b|^table\./, 'table'],
  [/\b(rug|carpet|runner|mat)\b/, 'rug'],
  [/\b(wardrobe|armoire|dresser|chest|bookshelf|bookcase|shelving|shelf|cabinet|cupboard|closet|storage|console)/, 'storage'],
  [/\b(mini[ ._-]?split|ac\b|air[ ._-]?con)/, 'ac'],
  [/\b(plant|tree|fern|palm|pot)\b/, 'plant'],
  [/\b(art|frame|picture|poster|mirror|painting)\b/, 'art'],
  [/\b(tv|television|media)\b/, 'media'],
];

const roleCache = new Map<string, Role>();

/** The role of an item: its id first, then its catalog name, then its tags; the category settles sink vs basin. */
export function roleOf(type: CatalogId, cat?: CatalogItem): Role {
  const key = cat ? `${type}|${cat.category}|${cat.name}|${(cat.tags ?? []).join(',')}` : type;
  const hit = roleCache.get(key);
  if (hit) return hit;
  const match = (words: string): Role => {
    const w = words.toLowerCase();
    for (const [re, r] of RULES) if (re.test(w)) return r;
    return 'other';
  };
  let role = match(`${type.replace(/[._-]/g, ' ')} ${type}`);
  if (role === 'other' && cat?.name) role = match(cat.name);
  if (role === 'other' && cat?.tags?.length) role = match(cat.tags.join(' '));
  if (role === 'sink' && cat?.category === 'bath') role = 'lav';
  if (role === 'lav' && cat?.category === 'kitchen') role = 'sink';
  roleCache.set(key, role);
  return role;
}

export const itemRole = (it: Pick<Item, 'type'>, look: Lookup): Role => roleOf(it.type, look(it.type));

/** Floor coverings and paper-thin things never block anything. */
export const isFlat = (it: Pick<Item, 'size' | 'elev'>, role: Role) => role === 'rug' || (it.size.h < 0.03 && it.elev < 0.05);

/** Kitchen work pieces whose front is a work aisle. */
export const KITCHEN_WORK: ReadonlySet<Role> = new Set(['counter', 'sink', 'range', 'fridge', 'dishwasher', 'island']);
/** Pieces a chair or stool may tuck under. */
const TUCK_UNDER: ReadonlySet<Role> = new Set(['table', 'desk', 'island', 'counter']);
/** Built-in pieces that may sit inside a counter run. */
const BUILT_IN: ReadonlySet<Role> = new Set(['sink', 'range', 'dishwasher', 'lav']);

/** Two pieces that may share floor: a chair under a table, a sink in a counter, a lamp over a table. */
export function mayOverlap(a: Role, b: Role): boolean {
  if (a === 'rug' || b === 'rug') return true;
  if ((a === 'chair' || a === 'stool') && TUCK_UNDER.has(b)) return true;
  if ((b === 'chair' || b === 'stool') && TUCK_UNDER.has(a)) return true;
  if ((a === 'counter' || a === 'island') && BUILT_IN.has(b)) return true;
  if ((b === 'counter' || b === 'island') && BUILT_IN.has(a)) return true;
  return false;
}

// ------------------------------------------------------------------ doors and windows
/** Kind of window by how it opens. */
export type WindowOp = 'casement' | 'hung' | 'slider' | 'fixed';

export function windowOp(type: CatalogId, cat?: CatalogItem): WindowOp {
  // The id says what it is; the catalog's name and tags only when the id does not.
  for (const words of [type, cat?.name ?? '', (cat?.tags ?? []).join(' ')]) {
    const s = words.toLowerCase();
    if (/picture|fixed|skylight|transom|clerestory|glass[ ._-]?block/.test(s)) return 'fixed';
    if (/hung|\bdh\b/.test(s)) return 'hung';
    if (/slid|glider/.test(s)) return 'slider';
    if (/casement|awning|hopper|crank/.test(s)) return 'casement';
  }
  // Anything else opens as a casement.
  return 'casement';
}

/**
 * Net clear opening of a window (IRC R310.2.1 measures it), metres. Opening.width/height are the unit's size: a
 * casement loses its frame, a hung window opens half its height, a slider half its width, a fixed pane nothing.
 */
export function windowClear(o: Pick<Opening, 'type' | 'width' | 'height'>, cat?: CatalogItem): { w: number; h: number; area: number; op: WindowOp } {
  const op = windowOp(o.type, cat);
  let w = 0, h = 0;
  if (op === 'casement') {
    w = o.width - 0.09;
    h = o.height - 0.12;
  } else if (op === 'hung') {
    w = o.width - 0.08;
    h = o.height / 2 - 0.08;
  } else if (op === 'slider') {
    w = o.width / 2 - 0.08;
    h = o.height - 0.08;
  }
  w = Math.max(0, w);
  h = Math.max(0, h);
  return { w, h, area: w * h, op };
}

export type DoorOp = 'swing' | 'double' | 'pocket' | 'barn' | 'patio' | 'opening';

export function doorOp(o: Pick<Opening, 'type' | 'kind'>, exterior: boolean, cat?: CatalogItem): DoorOp {
  if (o.kind === 'opening' || cat?.opening?.kind === 'opening') return 'opening';
  for (const words of [o.type, cat?.name ?? '', (cat?.tags ?? []).join(' ')]) {
    const s = words.toLowerCase();
    if (/pocket/.test(s)) return 'pocket';
    if (/barn|bifold|folding/.test(s)) return 'barn';
    if (/slid|patio|glider/.test(s)) return exterior ? 'patio' : 'barn';
    if (/double|french|pair/.test(s)) return 'double';
    if (/\barch|cased|\bopening\b/.test(s)) return 'opening';
    if (/single|entry|swing|hinged/.test(s)) return 'swing';
  }
  if (cat?.opening && cat.opening.swing === false) return 'pocket';
  return 'swing';
}

/** Clear width of a doorway, metres: a swing door loses its leaf and stops (about 2 in), a patio slider half. */
export function doorClear(o: Pick<Opening, 'width'>, op: DoorOp): number {
  switch (op) {
    case 'opening':
      return o.width;
    case 'pocket':
    case 'barn':
      return Math.max(0, o.width - 0.03);
    case 'patio':
      return Math.max(0, o.width / 2 - 0.05);
    case 'double':
      return Math.max(0, o.width - 0.08);
    default:
      return Math.max(0, o.width - 0.05);
  }
}

export const swings = (op: DoorOp) => op === 'swing' || op === 'double';
