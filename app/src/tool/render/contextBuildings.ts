// Context buildings of the full-screen 3D view: the footprints that stand on no lot record (churches, shops,
// schools, apartment blocks on parcels that are not homes), so the scene builds them instead of leaving flat photo.
// tools/blender/context_buildings.py writes them per place, in web-mercator tiles by centre:
//   <lot data>/<place>/context/index.json  {"version": 1, "z": 16, "tiles": ["<x>/<y>", ...], ...}
//   <lot data>/<place>/context/<z>/<x>/<y>.json  {"b": [{"id": "<PIN>:<n>", "cls": "C", "h": <ft, 0 = none>, "r": [[lon, lat], ...]}]}
// The stills read the same files (lot_data.neighbour_buildings). Quiet: a place without them gives none.
import { placeDataUrl } from '../../lib/lot/load';
import { FT, type Footprint } from './buildings';
import type { Frame, P2 } from './ground';
import { tilesInBox } from './trees';

/** Height when a context footprint has none on file (ft), by county class (as context_buildings.py). */
export const CONTEXT_DEFAULT_FT: Record<string, number> = { R: 26, C: 22, I: 24, G: 22, U: 18, O: 20 };
const OTHER_FT = 20;

export interface ContextRec {
  id: string;
  cls: string;
  /** Height on file, ft (0 = none). */
  h: number;
  /** Open outer ring, lon/lat. */
  r: P2[];
}

export interface ContextIndex {
  z: number;
  tiles: Set<string>;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The index from a parsed context/index.json; null for anything else. */
export function readContextIndex(raw: unknown): ContextIndex | null {
  const r = raw as { version?: unknown; z?: unknown; tiles?: unknown } | null;
  if (!r || r.version !== 1 || !num(r.z) || r.z < 0 || r.z > 22 || !Array.isArray(r.tiles)) return null;
  return { z: r.z, tiles: new Set(r.tiles.filter((k): k is string => typeof k === 'string' && /^\d+\/\d+$/.test(k))) };
}

/** The footprints of a parsed tile; bad rows are left out, a closed ring is opened. */
export function readContextTile(raw: unknown): ContextRec[] {
  const b = (raw as { b?: unknown } | null)?.b;
  if (!Array.isArray(b)) return [];
  const out: ContextRec[] = [];
  for (const x of b as { id?: unknown; cls?: unknown; h?: unknown; r?: unknown }[]) {
    if (!x || typeof x.id !== 'string' || !Array.isArray(x.r)) continue;
    let r = (x.r as unknown[]).filter((p): p is P2 => Array.isArray(p) && p.length >= 2 && num(p[0]) && num(p[1]) && Math.abs(p[1]) <= 90).map((p) => [p[0], p[1]] as P2);
    if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r = r.slice(0, -1);
    if (r.length < 3) continue;
    out.push({ id: x.id, cls: typeof x.cls === 'string' ? x.cls : '', h: num(x.h) ? x.h : 0, r });
  }
  return out;
}

/** Height of a context footprint, ft: its own when plausible, else the class default. */
export const contextHeightFt = (c: Pick<ContextRec, 'h' | 'cls'>) => (c.h >= 6 && c.h <= 400 ? c.h : CONTEXT_DEFAULT_FT[c.cls] ?? OTHER_FT);

const centreOf = (r: P2[]): P2 => r.reduce<P2>((s, p) => [s[0] + p[0] / r.length, s[1] + p[1] / r.length], [0, 0]);

/**
 * Context footprints as scene footprints: those whose centre lies within `reach` m of the frame's origin, without
 * repeats, and without one whose centre is within 1.5 m of a lot building already drawn
 * (`drawn`). Residential class "R" is a house ('main'); the rest 'other' (a flat roof when large).
 */
export function contextFootprints(recs: ContextRec[], f: Frame, reach: number, drawn: Footprint[] = []): Footprint[] {
  const cents = drawn.map((d) => centreOf(d.rings[0]));
  const seen = new Set<string>();
  const out: Footprint[] = [];
  for (const c of recs) {
    if (seen.has(c.id)) continue;
    const ring = c.r.map((p) => f.toLocal(p));
    const [cx, cy] = centreOf(ring);
    if (Math.hypot(cx, cy) > reach) continue;
    if (cents.some(([x, y]) => Math.hypot(x - cx, y - cy) < 1.5)) continue;
    seen.add(c.id);
    const hFt = contextHeightFt(c);
    out.push({
      rings: [ring],
      lonlat: [c.r],
      heightM: hFt * FT,
      heightKnown: c.h >= 6 && c.h <= 400,
      role: c.cls === 'R' ? 'main' : 'other',
      key: `ctx:${c.id}/0:${cx.toFixed(1)},${cy.toFixed(1)}`,
    });
  }
  return out;
}

const contextUrl = (place: string) => `${placeDataUrl(place)}context/`;
const indexes = new Map<string, Promise<ContextIndex | null>>();
const tiles = new Map<string, Promise<ContextRec[]>>();

const getJson = (url: string): Promise<unknown> =>
  fetch(url)
    .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null))
    .catch(() => null);

/** The place's context footprints inside a lon/lat box [west, south, east, north] (only the tiles the index lists). */
export async function loadContext(place: string | null | undefined, box: readonly number[]): Promise<ContextRec[]> {
  if (!place) return [];
  let ip = indexes.get(place);
  if (!ip) {
    ip = getJson(`${contextUrl(place)}index.json`).then(readContextIndex);
    indexes.set(place, ip);
  }
  const ix = await ip;
  if (!ix) return [];
  const parts = await Promise.all(
    tilesInBox(box, ix.z)
      .filter((k) => ix.tiles.has(k))
      .map((k) => {
        const url = `${contextUrl(place)}${ix.z}/${k}.json`;
        let p = tiles.get(url);
        if (!p) {
          p = getJson(url).then(readContextTile);
          tiles.set(url, p);
        }
        return p;
      }),
  );
  return parts.flat();
}
