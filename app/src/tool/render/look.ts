// What a lot's house looks like on the county assessor's card: wall and roof material, style, stories, year built,
// basement, grade and condition. One file per tract, <lot data>/<place>/look/<tract>.json = { "<lot id>": record },
// written by tools/look/build_look.py from the Allegheny County property assessments (WPRDC); only Allegheny County
// places (pittsburgh, allegheny_county) have them. The record describes the lot's main dwelling.
// The 3D view's buildings carry their lot in their key (buildings.ts footprintsOf: `<lot id>/...`), so the look of
// any building drawn, the lot's own or a neighbour's, is lookOfKey(looks, footprint.key).
// Quiet: an empty map when the place or tract has no file or anything fails. Free of three.js.
import { placeDataUrl } from '../../lib/lot/load';

export type Wall = 'brick' | 'frame' | 'stucco' | 'stone' | 'masonry_frame' | 'concrete' | 'log' | 'other';
export type RoofMat = 'shingle' | 'slate' | 'metal' | 'roll' | 'tile' | 'other';
export type StyleClass =
  | 'rowhouse' | 'end_row' | 'colonial' | 'cape_cod' | 'bungalow' | 'old_style' | 'victorian' | 'ranch' | 'split_level'
  | 'contemporary' | 'townhouse' | 'multi_family' | 'commercial' | 'other';
export type BasementKind = 'full' | 'part' | 'crawl' | 'slab';

const WALLS: readonly Wall[] = ['brick', 'frame', 'stucco', 'stone', 'masonry_frame', 'concrete', 'log', 'other'];
const ROOFS: readonly RoofMat[] = ['shingle', 'slate', 'metal', 'roll', 'tile', 'other'];
const STYLES: readonly StyleClass[] = [
  'rowhouse', 'end_row', 'colonial', 'cape_cod', 'bungalow', 'old_style', 'victorian', 'ranch', 'split_level', 'contemporary',
  'townhouse', 'multi_family', 'commercial', 'other',
];
const BASEMENTS: readonly BasementKind[] = ['full', 'part', 'crawl', 'slab'];

/** A lot's look. Every field may be missing (no value on the card). */
export interface Look {
  wall?: Wall;
  roofMat?: RoofMat;
  /** Roofing as on the card when roofMat is 'other' (e.g. 'rubber', a flat membrane). */
  roofRaw?: string;
  /** The card's style, lower case ('old style', 'row interior', 'semi detached', 'tudor', ...). */
  style?: string;
  styleClass?: StyleClass;
  /** Walls shared with the next house when the style says so: row interior 2, row end and semi detached 1. */
  partyWalls?: 0 | 1 | 2;
  /** Storeys of the main dwelling, attic not counted; 1.5 and 2.5 mean a part storey under the roof. */
  stories?: number;
  year?: number;
  basement?: boolean;
  basementKind?: BasementKind;
  /** Construction quality, lower case ('average +', 'good -', 'excellent', ...). */
  grade?: string;
  /** 'excellent' | 'very good' | 'good' | 'average' | 'fair' | 'poor' | 'very poor' | 'unsound'. */
  condition?: string;
  livingSqft?: number;
  bedrooms?: number;
  /** Land use and class as on the card, lower case ('single family', 'residential'). */
  use?: string;
  landClass?: string;
  /** 'wprdc-assessments <as-of date>'. */
  source?: string;
}

const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => (list.includes(v as T) ? (v as T) : undefined);

/** One record of a look file -> Look; unknown values are left out. null for anything that is not an object. */
export function readLook(raw: unknown): Look | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const out: Look = {};
  const set = <K extends keyof Look>(k: K, v: Look[K] | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  set('wall', oneOf(WALLS, r.wall));
  set('roofMat', oneOf(ROOFS, r.roof_mat));
  set('roofRaw', str(r.roof_raw) ? r.roof_raw : undefined);
  set('style', str(r.style) ? r.style : undefined);
  set('styleClass', oneOf(STYLES, r.style_class));
  set('partyWalls', r.party_walls === 0 || r.party_walls === 1 || r.party_walls === 2 ? r.party_walls : undefined);
  set('stories', num(r.stories) && r.stories > 0 && r.stories < 60 ? r.stories : undefined);
  set('year', num(r.year) && r.year >= 1700 && r.year <= 2100 ? Math.round(r.year) : undefined);
  set('basement', typeof r.basement === 'boolean' ? r.basement : undefined);
  set('basementKind', oneOf(BASEMENTS, r.basement_kind));
  set('grade', str(r.grade) ? r.grade : undefined);
  set('condition', str(r.condition) ? r.condition : undefined);
  set('livingSqft', num(r.living_sqft) && r.living_sqft > 0 ? r.living_sqft : undefined);
  set('bedrooms', num(r.bedrooms) && r.bedrooms >= 0 ? r.bedrooms : undefined);
  set('use', str(r.use) ? r.use : undefined);
  set('landClass', str(r.class) ? r.class : undefined);
  set('source', str(r.source) ? r.source : undefined);
  return out;
}

/** A parsed look file -> lot id -> Look. Bad records are left out; bad input gives an empty map. */
export function readLookFile(raw: unknown): Map<string, Look> {
  const out = new Map<string, Look>();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, rec] of Object.entries(raw as Record<string, unknown>)) {
    const l = readLook(rec);
    if (l) out.set(id, l);
  }
  return out;
}

/** The lot id in a footprint key (buildings.ts: `<lot id>/<building>:<part>:<x>,<y>`); null when it has none. */
export function lotOfKey(key: string): string | null {
  const i = key.indexOf('/');
  return i > 0 ? key.slice(0, i) : null;
}

/** The look of a drawn building, by its footprint key; undefined when its lot has none. */
export function lookOfKey(looks: ReadonlyMap<string, Look>, key: string): Look | undefined {
  const id = lotOfKey(key);
  return id ? looks.get(id) : undefined;
}

const files = new Map<string, Promise<Map<string, Look>>>();
const indexes = new Map<string, Promise<boolean>>();

/** Places with assessor look records (the Allegheny County assessment); elsewhere nothing is asked for. */
export const LOOK_PLACES: ReadonlySet<string> = new Set(['pittsburgh', 'allegheny_county']);

/** Whether the place has look records (its look/index.json is there), once per place. */
export function hasLooks(place: string, fetchFn: typeof fetch = fetch): Promise<boolean> {
  if (!LOOK_PLACES.has(place)) return Promise.resolve(false);
  let p = indexes.get(place);
  if (!p) {
    p = fetchFn(`${placeDataUrl(place)}look/index.json`)
      .then((r) => r.ok && (r.headers.get('content-type') ?? '').includes('json'))
      .catch(() => false);
    indexes.set(place, p);
  }
  return p;
}

/** The looks of one tract's lots, once per tract; an empty map when there is no file (quietly). */
export function loadLook(place: string, tract: string, fetchFn: typeof fetch = fetch): Promise<Map<string, Look>> {
  const url = `${placeDataUrl(place)}look/${tract}.json`;
  let p = files.get(url);
  if (!p) {
    p = fetchFn(url)
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null))
      .then(readLookFile)
      .catch(() => new Map<string, Look>());
    files.set(url, p);
  }
  return p;
}

/**
 * The looks of several tracts in one map (a scene's neighbours can sit in the next tract). Places without look
 * records (no index) ask for no tract files, so there are no 404s in the console.
 */
export async function loadLooks(place: string, tracts: Iterable<string>, fetchFn: typeof fetch = fetch): Promise<Map<string, Look>> {
  const out = new Map<string, Look>();
  if (!(await hasLooks(place, fetchFn))) return out;
  const maps = await Promise.all([...new Set(tracts)].map((t) => loadLook(place, t, fetchFn)));
  for (const m of maps) for (const [k, v] of m) out.set(k, v);
  return out;
}
