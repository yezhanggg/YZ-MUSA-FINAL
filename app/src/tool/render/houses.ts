// The houses of a 3D lot view: the look records (assessor) and LiDAR roofs of the tracts on screen, the lots' street
// sides, and the generated house specs and geometry (houseGen.ts, houseMesh.ts) for a set of footprints.
import { useEffect, useMemo, useState } from 'react';
import type { LotRecord } from '../../lib/lot/types';
export { houseInputs, lotContext, lotContexts, NO_HOUSE_DATA, type HouseData } from './houseData';
import { loadedLots } from '../../lib/lot/load';
import { placeOfLot } from '../terrain';
import { footprintsOf, neighbourBuildings, type Footprint } from './buildings';
import { houseInputs, lotContexts, type HouseData } from './houseData';
import type { Frame } from './ground';
import { houseSpecs, specJson, type HouseSpec } from './houseGen';
import { houseGeometry, type HouseGeometry } from './houseMesh';
import { loadLooks, lotOfKey, type Look } from './look';
import { loadRoofs, type Roof } from './roofs';

/** Look records, LiDAR roofs and street sides for the lots of the footprints shown (loaded once per lot). */
export function useHouseData(record: LotRecord, fps: Footprint[], frame: Frame): HouseData {
  const place = record.lot.place ?? placeOfLot(record.lot.id) ?? 'pittsburgh';
  const ids = useMemo(() => new Set([record.lot.id, ...fps.map((f) => lotOfKey(f.key)).filter((x): x is string => !!x)]), [record, fps]);
  const lotsInView = useMemo(() => {
    const all = [record, ...loadedLots()];
    return all.filter((l) => ids.has(l.lot.id));
  }, [record, ids]);
  const tracts = useMemo(() => [...new Set(lotsInView.map((l) => l.lot.tract).filter((t): t is string => !!t))].sort().join(','), [lotsInView]);
  const lots = useMemo(() => lotContexts(lotsInView, frame, ids), [lotsInView, frame, ids]);
  const [data, setData] = useState<{ key: string; looks: Map<string, Look>; roofs: Map<string, Roof> } | null>(null);
  useEffect(() => {
    let alive = true;
    const ts = tracts ? tracts.split(',') : [];
    void Promise.all([loadLooks(place, ts), loadRoofs(place, ts)]).then(([looks, roofs]) => alive && setData({ key: `${place}|${tracts}`, looks, roofs }));
    return () => void (alive = false);
  }, [place, tracts]);
  return useMemo(() => {
    const ok = data?.key === `${place}|${tracts}`;
    return { looks: ok ? data!.looks : new Map(), roofs: ok ? data!.roofs : new Map(), lots };
  }, [data, place, tracts, lots]);
}

export interface Houses {
  specs: HouseSpec[];
  geo: HouseGeometry;
}

/** Specs and geometry of a set of footprints drawn together. */
export function buildHouses(fps: Footprint[], data: HouseData, groundAt: (x: number, y: number) => number, sample?: ((x: number, y: number) => [number, number, number] | null) | null, lodFar?: number): Houses {
  const specs = houseSpecs(houseInputs(fps, data, sample), { groundAt });
  const geo = houseGeometry(specs, groundAt, { lodFar });
  if (typeof window !== 'undefined') {
    const w = window as { __bhHouseSpecs?: unknown; __bhHouseBuilds?: number };
    w.__bhHouseSpecs = specs.map(specJson);
    w.__bhHouseBuilds = (w.__bhHouseBuilds ?? 0) + 1;
  }
  return { specs, geo };
}

export function disposeHouses(h: Houses | null) {
  if (!h) return;
  for (const g of [h.geo.walls, h.geo.roofs, h.geo.trim, h.geo.glass]) g.dispose();
}

const tractData = new Map<string, { looks: Map<string, Look>; roofs: Map<string, Roof> } | 'loading'>();

/**
 * The houses of one lot alone (the site view panel): its own buildings, with the neighbours' outlines only to find
 * party walls. Full detail (there are only a few). The tract's look and roof records load on the first call;
 * `onData` runs once they are in (build again then).
 */
export function lotHouses(record: LotRecord, f: Frame, groundAt: (x: number, y: number) => number, onData: () => void): Houses {
  const id = record.lot.id;
  const place = record.lot.place ?? placeOfLot(id) ?? 'pittsburgh';
  const tract = record.lot.tract ?? '';
  const key = `${place}|${tract}`;
  const d = tractData.get(key);
  if (!d && tract) {
    tractData.set(key, 'loading');
    void Promise.all([loadLooks(place, [tract]), loadRoofs(place, [tract])]).then(([looks, roofs]) => {
      tractData.set(key, { looks, roofs });
      onData();
    });
  }
  const own = footprintsOf(record.buildings ?? [], f, Infinity, `${id}/`);
  const near = neighbourBuildings(loadedLots(), id, f, 45);
  const data: HouseData = { looks: d && d !== 'loading' ? d.looks : new Map(), roofs: d && d !== 'loading' ? d.roofs : new Map(), lots: lotContexts([record], f, new Set([id])) };
  const specs = houseSpecs(houseInputs([...own, ...near], data, null), { groundAt }).slice(0, own.length);
  return { specs, geo: houseGeometry(specs, groundAt, { lodFar: Infinity }) };
}
