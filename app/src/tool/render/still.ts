// The Blender still of a lot, when one has been rendered (tools/blender/render_lot.py):
//   <lot data>/<place>/renders/<lot id>.webp
// render_lot.py also keeps <lot data>/<place>/renders/index.json, { "version": 1, "stills": { "<lot id>": "<file>" },
// "trees": { "<lot id>": "<lot id>.trees.json" } } (the trees: the live view's tree list, tools/blender/lot_trees.py),
// which is read once per place: one quiet request per place instead of probing every lot (a missing index, a page
// instead of JSON or a network error means no stills there). Small and free of three.js, so the site view can ask
// without loading the 3D chunk.
import { useEffect, useState } from 'react';
import { placeDataUrl, placeOfLotId } from '../../lib/lot/load';

const rendersUrl = (place: string) => `${placeDataUrl(place)}renders/`;

/** The still's URL by its usual name (whether or not it exists). */
export function stillUrl(lotId: string, place: string | null = placeOfLotId(lotId)): string | null {
  return place ? `${rendersUrl(place)}${encodeURIComponent(lotId)}.webp` : null;
}

/** Lot id -> file name of one section of a parsed index.json whose names match `ext`. Bad input gives an empty map. */
function readSection(raw: unknown, key: string, ext: RegExp): Map<string, string> {
  const out = new Map<string, string>();
  const st = (raw as Record<string, unknown> | null)?.[key];
  if (st && typeof st === 'object' && !Array.isArray(st))
    for (const [k, v] of Object.entries(st as Record<string, unknown>)) if (typeof v === 'string' && ext.test(v) && !v.includes('/')) out.set(k, v);
  return out;
}

/** Lot id -> file name, from a parsed index.json. Bad input gives an empty map. */
export const readStillIndex = (raw: unknown) => readSection(raw, 'stills', /\.(webp|png|jpe?g)$/i);

/** Lot id -> tree list file name (the live view's trees), from a parsed index.json. */
export const readTreeIndex = (raw: unknown) => readSection(raw, 'trees', /\.trees\.json$/i);

interface PlaceIndex {
  stills: Map<string, string>;
  trees: Map<string, string>;
}

const indexes = new Map<string, Promise<PlaceIndex>>();

function placeIndex(place: string): Promise<PlaceIndex> {
  let p = indexes.get(place);
  if (!p) {
    p = fetch(`${rendersUrl(place)}index.json`)
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null))
      .then((raw) => ({ stills: readStillIndex(raw), trees: readTreeIndex(raw) }))
      .catch(() => ({ stills: new Map<string, string>(), trees: new Map<string, string>() }));
    indexes.set(place, p);
  }
  return p;
}

/** The URL of the lot's tree list (the live view's trees) when the place's index lists one, else null. */
export function findTreeList(lotId: string, place?: string | null): Promise<string | null> {
  const pl = place ?? placeOfLotId(lotId);
  if (!pl) return Promise.resolve(null);
  return placeIndex(pl).then((ix) => {
    const f = ix.trees.get(lotId);
    return f ? `${rendersUrl(pl)}${encodeURIComponent(f)}` : null;
  });
}

/** The still's URL when the place's index lists it, else null. */
export function findStill(lotId: string, place?: string | null): Promise<string | null> {
  const pl = place ?? placeOfLotId(lotId);
  if (!pl) return Promise.resolve(null);
  return placeIndex(pl).then((ix) => {
    const f = ix.stills.get(lotId);
    return f ? `${rendersUrl(pl)}${encodeURIComponent(f)}` : null;
  });
}

/** The still for a lot (undefined while asking, null when there is none). */
export function useStill(lotId: string | null | undefined, place?: string | null): string | null | undefined {
  const [s, setS] = useState<{ id: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!lotId) return;
    let alive = true;
    void findStill(lotId, place).then((url) => alive && setS({ id: lotId, url }));
    return () => void (alive = false);
  }, [lotId, place]);
  if (!lotId) return null;
  return s?.id === lotId ? s.url : undefined;
}
