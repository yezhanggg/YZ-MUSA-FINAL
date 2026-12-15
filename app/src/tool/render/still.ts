// The Blender still of a lot, when one has been rendered (tools/blender/render_lot.py):
//   <lot data>/<place>/renders/<lot id>.webp
// Asked for with a HEAD request; a 404, a page instead of an image or a network error means no still. Small and
// free of three.js, so the site view can ask without loading the 3D chunk.
import { useEffect, useState } from 'react';
import { placeDataUrl, placeOfLotId } from '../../lib/lot/load';

export function stillUrl(lotId: string, place: string | null = placeOfLotId(lotId)): string | null {
  return place ? `${placeDataUrl(place)}renders/${encodeURIComponent(lotId)}.webp` : null;
}

const known = new Map<string, Promise<string | null>>();

/** The still's URL when the file is there, else null. Asked once per lot per page. */
export function findStill(lotId: string, place?: string | null): Promise<string | null> {
  const url = stillUrl(lotId, place ?? placeOfLotId(lotId));
  if (!url) return Promise.resolve(null);
  let p = known.get(url);
  if (!p) {
    p = fetch(url, { method: 'HEAD' })
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').startsWith('image/') ? url : null))
      .catch(() => null);
    known.set(url, p);
  }
  return p;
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
