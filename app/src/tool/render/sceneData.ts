// Everything the full-screen 3D view needs for one lot, loaded once per lot: the plan frame, the ground heights,
// the aerial mosaics, the view spec (view.json), the cottage kit and the neighbours' buildings. Each part arrives on
// its own; until the heights are in, the ground is flat (the scene is drawn as soon as the photo is there).
import { useEffect, useMemo, useState } from 'react';
import type { LotRecord } from '../../lib/lot/types';
import type { Pt } from '../../lib/fitBox';
import { loadedLots } from '../../lib/lot/load';
import { placeOfLot, terrainInfo } from '../terrain';
import { FALLBACK_CREDIT } from '../aerial';
import { boxOf, INNER_HALF, INNER_Z, loadHeights, makeFrame, OUTER_HALF, OUTER_Z, stitchAerial, type Frame, type HeightField, type Mosaic, type P2 } from './ground';
import type { ViewSpec } from './camera';
import { loadView } from './view';
import { loadKit, type LoadedKit } from './kit';
import { footprintsOf, heightOf, neighbourBuildings, type Footprint } from './buildings';
import { loadTreeList, type TreeRec } from './trees';

/** Plan points of every outer ring of the lot. */
export function lotPoints(lot: LotRecord, f: Frame): P2[] {
  const g = lot.lot.polygon;
  const rings = g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => p[0]);
  return rings.flat().map((p) => f.toLocal(p as number[]));
}

/** The frame's origin: the middle of the lot's box. */
export function originOf(lot: LotRecord): P2 {
  const g = lot.lot.polygon;
  const pts = (g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => p[0])).flat() as number[][];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

export interface LotScene {
  frame: Frame;
  heights: HeightField | null;
  /** Ground heights have been tried (loaded or none). */
  heightsDone: boolean;
  inner: Mosaic | null;
  outer: Mosaic | null;
  view: ViewSpec | null;
  kit: LoadedKit | null;
  kitDone: boolean;
  own: Footprint[];
  neighbours: Footprint[];
  /** The stills' trees for this lot (renders/<lot>.trees.json); [] when there is no list. */
  trees: TreeRec[];
  credits: string[];
}

export function useLotScene(record: LotRecord): LotScene {
  const id = record.lot.id;
  const frame = useMemo(() => {
    const [lon, lat] = originOf(record);
    return makeFrame(lon, lat);
  }, [record]);
  const [heights, setHeights] = useState<{ id: string; hf: HeightField | null } | null>(null);
  const [mos, setMos] = useState<{ id: string; inner: Mosaic | null; outer: Mosaic | null }>({ id: '', inner: null, outer: null });
  const [view, setView] = useState<ViewSpec | null>(null);
  const [kit, setKit] = useState<{ kit: LoadedKit | null } | null>(null);
  const [trees, setTrees] = useState<{ id: string; list: TreeRec[] } | null>(null);

  useEffect(() => {
    let alive = true;
    void loadView().then((v) => alive && setView(v));
    void loadKit().then((k) => alive && setKit({ kit: k }));
    return () => void (alive = false);
  }, []);

  useEffect(() => {
    let alive = true;
    const ctl = new AbortController();
    setHeights(null);
    void loadTreeList(id, record.lot.place ?? placeOfLot(id)).then((list) => alive && setTrees({ id, list }));
    void terrainInfo(record.lot.place ?? placeOfLot(id))
      .then((info) => (info ? info : terrainInfo(placeOfLot(id))))
      .then((info) => loadHeights(info, boxOf(frame, OUTER_HALF + 40)))
      .then((hf) => alive && setHeights({ id, hf }));
    // The inner photo first (it is what the eye lands on), then the outer.
    void stitchAerial(boxOf(frame, INNER_HALF), INNER_Z, ctl.signal).then((inner) => {
      if (!alive) return;
      setMos({ id, inner, outer: null });
      void stitchAerial(boxOf(frame, OUTER_HALF), OUTER_Z, ctl.signal).then((outer) => alive && setMos({ id, inner, outer }));
    });
    return () => {
      alive = false;
      ctl.abort();
    };
  }, [id, frame, record.lot.place]);

  const own = useMemo(() => footprintsOf(record.buildings ?? [], frame, Infinity, `${id}/`), [record, frame, id]);
  const neighbours = useMemo(() => neighbourBuildings(loadedLots(), id, frame, INNER_HALF - 6), [id, frame]);

  const inner = mos.id === id ? mos.inner : null;
  const outer = mos.id === id ? mos.outer : null;
  const credits: string[] = [];
  const used = new Set([...(inner?.sources ?? []), ...(outer?.sources ?? [])]);
  if (used.has('pema')) credits.push('Aerial PEMA via PASDA');
  if (used.has('fallback')) credits.push(FALLBACK_CREDIT.replace(/ \(PEMA did not load\)/, ''));
  if (heights?.hf) credits.push('Ground USGS 3DEP');
  if (trees?.id === id && trees.list.length) credits.push('Trees approx. from land cover');
  return {
    frame,
    heights: heights?.id === id ? heights.hf : null,
    heightsDone: heights?.id === id,
    inner,
    outer,
    view,
    kit: kit?.kit ?? null,
    kitDone: kit !== null,
    own,
    neighbours,
    trees: trees?.id === id ? trees.list : [],
    credits,
  };
}

/** Ground height (metres) at a plan point, or `fallback` off the tiles. */
export function groundFn(f: Frame, hf: HeightField | null, fallback = 0): (x: number, y: number) => number {
  if (!hf) return () => fallback;
  return (x, y) => {
    const [lon, lat] = f.toLonLat([x, y]);
    return hf.at(lon, lat) ?? fallback;
  };
}

/** The unit's corners in plan metres (its ring, open). */
export function unitCorners(ring: Pt[] | null | undefined, f: Frame): P2[] {
  if (!ring?.length) return [];
  const r = ring.length > 4 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
  return r.slice(0, 4).map((p) => f.toLocal(p));
}

/** The lot's largest 'main' building: its outline in plan metres and its height (view.json's framing rules). */
export function mainBuilding(lot: LotRecord, f: Frame): { ring: P2[]; centroid: P2; heightM: number } | null {
  const b = (lot.buildings ?? []).filter((x) => x.role === 'main').sort((x, y) => y.area_sqft - x.area_sqft)[0];
  const g = b?.polygon;
  if (!g) return null;
  const r = (g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0]) as number[][];
  const ring = r.slice(0, r.length > 1 ? -1 : undefined).map((p) => f.toLocal(p));
  return { ring, centroid: [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length], heightM: heightOf(b) };
}
