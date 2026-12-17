// A building's roof as the USGS 3DEP airborne LiDAR saw it: form, ridge direction, eave and ridge height above the
// ground, and the roof planes. One file per tract, <lot data>/<place>/roofs/<tract>.json = { "<building id>": record },
// written by tools/lidar/roofs.py; a further polygon of a MultiPolygon building is keyed "<building id>:<part>".
// Only places with a LiDAR run (pittsburgh) have them.
// The 3D view's buildings carry their building id in their key (buildings.ts footprintsOf:
// `<lot id>/<building id>:<part>:<x>,<y>`), so the roof of any building drawn, the lot's own or a neighbour's, is
// roofOfKey(roofs, footprint.key).
// Planes and the ridge are in metres, x east and y north from the record's origin (lon/lat of the footprint centroid,
// the same equirectangular plan metres as ground.ts mPerDeg), z above groundM: a x + b y + c z + d = 0, (a, b, c) a
// unit normal pointing up. To use them in a scene frame, shift by f.toLocal(origin).
// Quiet: an empty map when the place or tract has no file or anything fails. Free of three.js.
import { placeDataUrl } from '../../lib/lot/load';
import type { P2 } from './ground';

export type RoofForm = 'gable' | 'hip' | 'flat' | 'gambrel' | 'mansard' | 'shed' | 'complex';
const FORMS: readonly RoofForm[] = ['gable', 'hip', 'flat', 'gambrel', 'mansard', 'shed', 'complex'];

export interface RoofPlane {
  a: number;
  b: number;
  c: number;
  d: number;
  /** Sloped area of the plane's patch, m2. */
  areaM2: number;
}

export interface Roof {
  form: RoofForm;
  /** Direction of the ridge (or of the long side when there is none), degrees clockwise from north, 0..180. */
  ridgeAzDeg: number;
  /** Eave and ridge (flat: roof surface low and high) in metres above groundM. */
  eaveM: number;
  ridgeM: number;
  /** Ground round the footprint, metres above NAVD88 (median of the ground points). */
  groundM: number;
  /** Largest first. */
  planes: RoofPlane[];
  /** LiDAR points on the roof. */
  pts: number;
  /** 'usgs-3dep <project>'. */
  source: string;
  /** Lon/lat the planes and the ridge are measured from. */
  origin?: P2;
  /** Ridge ends, plan metres from origin (gable, hip, gambrel and roofs with a clear main ridge). */
  ridge?: [P2, P2];
  /** Pitch of the sloped planes, area-weighted, degrees. */
  slopeDeg?: number;
  /** Share of the roof points on a plane, 0..1. */
  fit?: number;
  /** Highest roof point (99th percentile) above groundM: chimneys and parapets included. */
  topM?: number;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pt = (v: unknown): P2 | undefined => (Array.isArray(v) && v.length === 2 && num(v[0]) && num(v[1]) ? [v[0], v[1]] : undefined);

/** One record of a roofs file -> Roof; null when the form, heights or planes are missing or bad. */
export function readRoof(raw: unknown): Roof | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const form = FORMS.includes(r.form as RoofForm) ? (r.form as RoofForm) : null;
  if (!form || !num(r.eave_m) || !num(r.ridge_m) || !num(r.ground_m) || !num(r.ridge_az_deg)) return null;
  if (r.ridge_m < 0 || r.ridge_m > 400 || r.eave_m < 0 || r.eave_m > r.ridge_m + 0.01) return null;
  const planes: RoofPlane[] = [];
  for (const p of Array.isArray(r.planes) ? r.planes : []) {
    if (!Array.isArray(p) || p.length < 5 || !p.slice(0, 5).every(num)) continue;
    const [a, b, c, d, areaM2] = p as number[];
    if (c <= 0) continue;
    planes.push({ a, b, c, d, areaM2 });
  }
  const out: Roof = {
    form, ridgeAzDeg: ((r.ridge_az_deg % 180) + 180) % 180, eaveM: r.eave_m, ridgeM: r.ridge_m, groundM: r.ground_m, planes,
    pts: num(r.pts) ? r.pts : 0, source: typeof r.source === 'string' ? r.source : '',
  };
  const origin = pt(r.origin);
  if (origin) out.origin = origin;
  if (Array.isArray(r.ridge) && r.ridge.length === 2) {
    const e0 = pt(r.ridge[0]), e1 = pt(r.ridge[1]);
    if (e0 && e1) out.ridge = [e0, e1];
  }
  if (num(r.slope_deg) && r.slope_deg >= 0 && r.slope_deg <= 90) out.slopeDeg = r.slope_deg;
  if (num(r.fit) && r.fit >= 0 && r.fit <= 1) out.fit = r.fit;
  if (num(r.top_m) && r.top_m >= 0) out.topM = r.top_m;
  return out;
}

/** A parsed roofs file -> building key -> Roof. Bad records are left out; bad input gives an empty map. */
export function readRoofFile(raw: unknown): Map<string, Roof> {
  const out = new Map<string, Roof>();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, rec] of Object.entries(raw as Record<string, unknown>)) {
    const r = readRoof(rec);
    if (r) out.set(id, r);
  }
  return out;
}

/** The roofs-file key of a footprint key (`<lot id>/<building id>:<part>:<x>,<y>`): the building id for part 0,
 *  `<building id>:<part>` for the others; null when the key has no building id. */
export function buildingOfKey(key: string): string | null {
  const s = key.indexOf('/');
  const rest = key.slice(s + 1);
  const m = /^(.+):(\d+):-?[\d.]+,-?[\d.]+$/.exec(rest);
  if (!m) return null;
  return m[2] === '0' ? m[1] : `${m[1]}:${m[2]}`;
}

/** The roof of a drawn building, by its footprint key; undefined when there is none. */
export function roofOfKey(roofs: ReadonlyMap<string, Roof>, key: string): Roof | undefined {
  const id = buildingOfKey(key);
  return id ? roofs.get(id) : undefined;
}

/** Height above groundM of a roof plane at (x, y) metres from the origin. */
export const planeZ = (p: RoofPlane, x: number, y: number) => -(p.a * x + p.b * y + p.d) / p.c;

/** Pitch of a plane, degrees. */
export const planeSlopeDeg = (p: RoofPlane) => (Math.acos(Math.min(1, Math.abs(p.c) / Math.hypot(p.a, p.b, p.c))) * 180) / Math.PI;

const files = new Map<string, Promise<Map<string, Roof>>>();
const indexes = new Map<string, Promise<Set<string> | 'all' | null>>();

/** Places a LiDAR run can have covered (Allegheny County's 3DEP project); elsewhere nothing is asked for. */
export const ROOF_PLACES: ReadonlySet<string> = new Set(['pittsburgh', 'allegheny_county']);

/**
 * The tracts with a roof file, from roofs/index.json (tools/lidar/roofs.py): the set when the index lists them
 * (`tract_files: ["<tract>", ...]`), 'all' when it only counts them (ask per tract), null when there is no index
 * (no LiDAR run yet: ask for nothing). Bad input gives null.
 */
export function readRoofIndex(raw: unknown): Set<string> | 'all' | null {
  const r = raw as { tract_files?: unknown; tracts?: unknown } | null;
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  const list = Array.isArray(r.tract_files) ? r.tract_files : Array.isArray(r.tracts) ? r.tracts : null;
  if (list) return new Set(list.filter((t): t is string => typeof t === 'string').map((t) => t.replace(/\.json$/, '')));
  if (typeof r.tracts === 'number') return r.tracts > 0 ? 'all' : new Set();
  return 'all';
}

/** The place's roof index, once per place (one request; none for places without LiDAR). */
export function roofIndex(place: string, fetchFn: typeof fetch = fetch): Promise<Set<string> | 'all' | null> {
  if (!ROOF_PLACES.has(place)) return Promise.resolve(null);
  let p = indexes.get(place);
  if (!p) {
    p = fetchFn(`${placeDataUrl(place)}roofs/index.json`)
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null))
      .then((raw) => (raw == null ? null : readRoofIndex(raw)))
      .catch(() => null);
    indexes.set(place, p);
  }
  return p;
}

/** The roofs of one tract's buildings, once per tract; an empty map when there is no file (quietly). */
export function loadRoof(place: string, tract: string, fetchFn: typeof fetch = fetch): Promise<Map<string, Roof>> {
  const url = `${placeDataUrl(place)}roofs/${tract}.json`;
  let p = files.get(url);
  if (!p) {
    p = fetchFn(url)
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null))
      .then(readRoofFile)
      .catch(() => new Map<string, Roof>());
    files.set(url, p);
  }
  return p;
}

/**
 * The roofs of several tracts in one map (a scene's neighbours can sit in the next tract). Only the tracts the
 * place's index lists are asked for, so a tract without a file costs no request (no 404s in the console).
 */
export async function loadRoofs(place: string, tracts: Iterable<string>, fetchFn: typeof fetch = fetch): Promise<Map<string, Roof>> {
  const out = new Map<string, Roof>();
  const ix = await roofIndex(place, fetchFn);
  if (!ix) return out;
  const want = [...new Set(tracts)].filter((t) => ix === 'all' || ix.has(t));
  const maps = await Promise.all(want.map((t) => loadRoof(place, t, fetchFn)));
  for (const m of maps) for (const [k, v] of m) out.set(k, v);
  return out;
}
