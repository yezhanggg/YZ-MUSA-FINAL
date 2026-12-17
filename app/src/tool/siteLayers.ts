// The tested lot drawn from its lot record, on the main map and in the site view:
//   lot outline, existing buildings (extruded to their height in 3D), the buildable ground for the scenario,
//   and the proposed unit as a box (green when it fits where it is, red when not), plus the spot the tool
//   suggests when the user's spot does not fit. GeoJSON sources, so nothing needs tiles.
import type { ExpressionSpecification, GeoJSONSource, Map as MLMap } from 'maplibre-gl';
import type { Pt } from '../lib/fitBox';
import type { AreaGeom, LotRecord, Scenario } from '../lib/lot/types';
import { cottageFeatures, eaveFt } from './cottage';
import { levelOnGround } from './terrain';
import { buildingShadow, cleanArea, cottageShadow } from './render/footprint';

export const FT = 0.3048;
/** Height used for a building with no height on file, by role (ft). */
const DEFAULT_HEIGHT_FT: Record<string, number> = { main: 25, garage: 12, shed: 9, other: 12 };
export const FIT_COLOR = '#16a34a';
export const MISS_COLOR = '#e11d48';
/** The site view's calmer fit colours (sage fits, brick does not), for the photo-real look. */
export const SITE_FIT = '#5b8a5f';
export const SITE_MISS = '#b54a4a';
/** Buildable ground in the site view. */
export const SITE_BUILDABLE = '#6fae74';
/** The site view's sun (view.json's, as the full-screen view and the stills): where the light comes from (degrees from north, clockwise) and its height above the horizon. */
export const SUN = { azimuth: 225, altitude: 35 } as const;

export interface SiteData {
  lot: LotRecord;
  scenario: Scenario;
  /** The unit box where it stands, or null for a unit inside a building. */
  unit: {
    ring: Pt[];
    fits: boolean;
    heightFt: number;
    stories?: 1 | 2;
    /** The lot's saved studio design stands here (render/designSite.ts): its size (metres) and why it does not fit. */
    design?: { name: string; w: number; d: number; stories: 1 | 1.5 | 2; reasons: string[] };
  } | null;
  /** The spot the tool found when the user's spot does not fit. */
  best: Pt[] | null;
  /** Building to highlight for a unit in the house or the garage. */
  host: 'main' | 'garage' | null;
}

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const SOURCES = ['site-lot', 'site-party', 'site-buildings', 'site-buildable', 'site-unit', 'site-best', 'site-model'] as const;
/** Lot line shared with an attached neighbor (twins, rows): no side yard there. */
export const PARTY_COLOR = '#ea580c';

const feature = (geometry: GeoJSON.Geometry, properties: Record<string, unknown> = {}): GeoJSON.Feature => ({ type: 'Feature', geometry, properties });
const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });
const area = (g: AreaGeom) => g as unknown as GeoJSON.Geometry;
const poly = (ring: Pt[]): GeoJSON.Geometry => ({ type: 'Polygon', coordinates: [ring] });

/**
 * Sources whose polygons are extruded. On terrain MapLibre lifts each polygon by the ground at its centroid per tile,
 * so a building cut by a tile edge would stand at two heights: tiles up to z16 (about 470 m across here, 6 cm
 * steps) instead of the default z18 (117 m) make that rare.
 */
const EXTRUDED = new Set<string>(['site-buildings', 'site-unit', 'site-model']);

/** The unit last drawn on each map, so the cottage can be levelled again when the ground arrives or goes. */
const lastUnit = new WeakMap<MLMap, SiteData['unit']>();

/** Listeners for the unit as drawn on each map (the three.js cottage in the site view). */
const unitWatchers = new WeakMap<MLMap, Set<(u: SiteData['unit']) => void>>();

/** The lot last drawn on each map, and listeners for it (the three.js buildings in the site view). */
const lastSite = new WeakMap<MLMap, SiteData | null>();
const siteWatchers = new WeakMap<MLMap, Set<(d: SiteData | null) => void>>();

/** Call `fn` with the lot's drawing data each time updateSite runs; now too, if it has run. */
export function watchSite(map: MLMap, fn: (d: SiteData | null) => void): () => void {
  let set = siteWatchers.get(map);
  if (!set) siteWatchers.set(map, (set = new Set()));
  set.add(fn);
  if (lastSite.has(map)) fn(lastSite.get(map)!);
  return () => void set!.delete(fn);
}

/** Call `fn` with the unit each time it is drawn (every drag frame, and when the ground loads); now too, if drawn. */
export function watchUnit(map: MLMap, fn: (u: SiteData['unit']) => void): () => void {
  let set = unitWatchers.get(map);
  if (!set) unitWatchers.set(map, (set = new Set()));
  set.add(fn);
  if (lastUnit.has(map)) fn(lastUnit.get(map)!);
  return () => void set!.delete(fn);
}

/** Add the sources and layers once. `full` (site view) also extrudes the record's buildings. */
export function addSiteLayers(map: MLMap, full: boolean, before?: string) {
  for (const s of SOURCES) map.addSource(s, { type: 'geojson', data: EMPTY, ...(EXTRUDED.has(s) ? { maxzoom: 16 } : {}) });
  if (full) {
    map.addSource('site-shadow', { type: 'geojson', data: EMPTY });
    map.addSource('site-bshadow', { type: 'geojson', data: EMPTY });
  }
  // The cottage stands level on the ground: draw it again when terrain is turned on or off and when ground tiles load.
  let queued = 0;
  const relevel = () => {
    if (queued) return;
    queued = requestAnimationFrame(() => {
      queued = 0;
      if (lastUnit.has(map) && map.getSource('site-model')) setUnitBox(map, lastUnit.get(map)!);
    });
  };
  map.on('terrain', relevel);
  map.on('sourcedata', (e) => {
    const t = map.getTerrain();
    if (t && e.sourceId === t.source && e.tile) relevel();
  });
  const add = (l: Parameters<MLMap['addLayer']>[0]) => map.addLayer(l, before);
  // The main map keeps its look; the site view (full) is calmer and photo-real: thin buildable tint with a crisp
  // dashed edge, a white lot line on a soft dark casing, opaque warm-stone buildings, a sage or brick unit with a soft
  // glow on the ground, and the cottage's shadow from the same sun as the map light.
  const unitColor: ExpressionSpecification = full ? ['case', ['get', 'fits'], SITE_FIT, SITE_MISS] : ['get', 'color'];
  add({ id: 'site-buildable-fill', type: 'fill', source: 'site-buildable', paint: { 'fill-color': full ? SITE_BUILDABLE : '#22c55e', 'fill-opacity': full ? 0.16 : 0.2 } });
  add({ id: 'site-buildable-line', type: 'line', source: 'site-buildable', paint: full ? { 'line-color': '#e9f5e9', 'line-width': 1.3, 'line-opacity': 0.95, 'line-dasharray': [3, 2] } : { 'line-color': '#15803d', 'line-width': 1.6, 'line-dasharray': [2, 1.5] } });
  if (full) add({ id: 'site-lot-casing', type: 'line', source: 'site-lot', paint: { 'line-color': '#1c1917', 'line-width': 5, 'line-blur': 3, 'line-opacity': 0.35 } });
  add({ id: 'site-lot-line', type: 'line', source: 'site-lot', paint: { 'line-color': full ? '#ffffff' : '#6d28d9', 'line-width': full ? 2 : 2.2 } });
  add({ id: 'site-party-line', type: 'line', source: 'site-party', paint: { 'line-color': PARTY_COLOR, 'line-width': full ? 4 : 3 } });
  if (full) {
    // The lot's buildings: a soft sun shadow, and a dark blurred line where the walls meet the ground.
    add({ id: 'site-buildings-shadow', type: 'fill', source: 'site-bshadow', paint: { 'fill-color': '#1c1917', 'fill-opacity': 0.24, 'fill-antialias': false } });
    add({ id: 'site-buildings-shadow-edge', type: 'line', source: 'site-bshadow', paint: { 'line-color': '#1c1917', 'line-width': 6, 'line-blur': 6, 'line-opacity': 0.14 } });
    add({ id: 'site-buildings-contact', type: 'line', source: 'site-buildings', paint: { 'line-color': '#1c1917', 'line-width': 5, 'line-blur': 4, 'line-opacity': 0.3 } });
    // The building a unit goes in (house or garage): a thin violet line on its footprint.
    add({ id: 'site-host-line', type: 'line', source: 'site-buildings', filter: ['==', ['get', 'host'], true], paint: { 'line-color': '#7c3aed', 'line-width': 2, 'line-opacity': 0.9 } });
    add({ id: 'site-unit-shadow', type: 'fill', source: 'site-shadow', paint: { 'fill-color': '#1c1917', 'fill-opacity': 0.26, 'fill-antialias': false } });
    add({ id: 'site-unit-shadow-edge', type: 'line', source: 'site-shadow', paint: { 'line-color': '#1c1917', 'line-width': 6, 'line-blur': 6, 'line-opacity': 0.16 } });
    add({
      id: 'site-buildings-3d',
      type: 'fill-extrusion',
      source: 'site-buildings',
      paint: {
        'fill-extrusion-color': ['case', ['get', 'host'], '#d6cfec', '#e7e1d7'],
        'fill-extrusion-height': ['get', 'h'],
        'fill-extrusion-opacity': 1,
        'fill-extrusion-vertical-gradient': true,
      },
    });
  }
  add({ id: 'site-best-line', type: 'line', source: 'site-best', paint: { 'line-color': full ? SITE_FIT : FIT_COLOR, 'line-width': 2, 'line-dasharray': [1, 1] } });
  add({ id: 'site-unit-fill', type: 'fill', source: 'site-unit', paint: { 'fill-color': unitColor, 'fill-opacity': full ? 0.22 : 0.35 } });
  // The plain box stays for picking the unit in 3D (drag), drawn invisible; the cottage model is what shows.
  add({ id: 'site-unit-3d', type: 'fill-extrusion', source: 'site-unit', layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0 } });
  if (full) add({ id: 'site-unit-glow', type: 'line', source: 'site-unit', paint: { 'line-color': unitColor, 'line-width': 10, 'line-blur': 8, 'line-opacity': 0.55 } });
  add({ id: 'site-unit-line', type: 'line', source: 'site-unit', paint: { 'line-color': unitColor, 'line-width': full ? 2 : 2.4 } });
  // Site view: the cottage is drawn by three.js (render/cottageLayer.ts); this one stays, invisible, for picking.
  add({ id: 'site-model-3d', type: 'fill-extrusion', source: 'site-model', filter: ['!=', ['get', 'kind'], 'ridge'], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': full ? 0 : 0.95 } });
  add({ id: 'site-model-ridge', type: 'line', source: 'site-model', filter: ['==', ['get', 'kind'], 'ridge'], paint: { 'line-color': full ? '#1c1917' : ['get', 'color'], 'line-width': full ? 1.4 : 1.6, 'line-opacity': full ? 0.75 : 1, 'line-dasharray': [3, 2] } });
}

const setData = (map: MLMap, id: (typeof SOURCES)[number] | 'site-shadow' | 'site-bshadow', data: GeoJSON.FeatureCollection) => (map.getSource(id) as GeoJSONSource | undefined)?.setData(data);

/** Only the unit box, while it is being dragged (cheaper than redrawing everything). */
export function setUnitBox(map: MLMap, unit: SiteData['unit']) {
  lastUnit.set(map, unit);
  setData(map, 'site-unit', unit ? fc([feature(poly(unit.ring), { color: unit.fits ? FIT_COLOR : MISS_COLOR, fits: unit.fits, h: unit.heightFt * FT })]) : EMPTY);
  // The cottage from the same rectangle: rebuilt with the box, so it moves with every drag frame. On terrain, levelled.
  const model = unit ? cottageFeatures({ ring: unit.ring, heightFt: unit.heightFt, stories: unit.stories ?? 1, roofColor: unit.fits ? FIT_COLOR : MISS_COLOR }) : [];
  setData(map, 'site-model', unit ? fc(map.getTerrain() ? levelOnGround(model, (p) => map.queryTerrainElevation(p)) : model) : EMPTY);
  if (map.getSource('site-shadow')) {
    const shade = unit ? cottageShadow(unit.ring, eaveFt(unit.heightFt, unit.stories ?? 1) * FT, unit.heightFt * FT, SUN.azimuth, SUN.altitude) : null;
    setData(map, 'site-shadow', shade ? fc([feature(poly(shade))]) : EMPTY);
  }
  for (const fn of unitWatchers.get(map) ?? []) fn(unit);
}

/** Draw one lot, or clear with null. `extrude`: the unit stands up (3D). */
export function updateSite(map: MLMap, d: SiteData | null, extrude: boolean) {
  if (!map.getSource('site-lot')) return;
  lastSite.set(map, d);
  for (const fn of siteWatchers.get(map) ?? []) fn(d);
  if (!d) {
    for (const s of SOURCES) setData(map, s, EMPTY);
    setData(map, 'site-shadow', EMPTY);
    setData(map, 'site-bshadow', EMPTY);
    lastUnit.delete(map);
    for (const fn of unitWatchers.get(map) ?? []) fn(null);
    return;
  }
  setData(map, 'site-lot', fc([feature(area(d.lot.lot.polygon))]));
  setData(map, 'site-party', fc((d.lot.lot.edges ?? []).filter((e) => e.party_wall).map((e) => feature(e.line as unknown as GeoJSON.Geometry))));
  setData(
    map,
    'site-buildings',
    fc(d.lot.buildings.map((b) => feature(area(cleanArea(b.polygon)), { h: (b.height_ft ?? DEFAULT_HEIGHT_FT[b.role] ?? 12) * FT, host: d.host !== null && b.role === d.host }))),
  );
  if (map.getSource('site-bshadow')) {
    const shades = d.lot.buildings.flatMap((b) => {
      const g = cleanArea(b.polygon);
      const outers = (g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => p[0])) as Pt[][];
      const h = (b.height_ft ?? DEFAULT_HEIGHT_FT[b.role] ?? 12) * FT;
      return outers.filter((r) => r.length >= 4).map((r) => feature(poly(buildingShadow(r, h, SUN.azimuth, SUN.altitude))));
    });
    setData(map, 'site-bshadow', fc(shades));
  }
  const keep = d.lot.buildable[d.scenario]?.keep;
  setData(map, 'site-buildable', keep ? fc([feature(area(keep))]) : EMPTY);
  setUnitBox(map, d.unit);
  setData(map, 'site-best', d.best ? fc([feature({ type: 'LineString', coordinates: d.best })]) : EMPTY);
  if (map.getLayer('site-unit-3d')) map.setLayoutProperty('site-unit-3d', 'visibility', extrude ? 'visible' : 'none');
  // 3D: the cottage model. Top view: the footprint with its ridge line.
  if (map.getLayer('site-model-3d')) map.setLayoutProperty('site-model-3d', 'visibility', extrude ? 'visible' : 'none');
  if (map.getLayer('site-model-ridge')) map.setLayoutProperty('site-model-ridge', 'visibility', extrude ? 'none' : 'visible');
}

/** [west, south, east, north] of the lot, for fitting the camera. */
export function lotBounds(lot: LotRecord): [number, number, number, number] {
  const g = lot.lot.polygon;
  const rings = g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => p[0]);
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const r of rings) for (const [x, y] of r) {
    w = Math.min(w, x);
    s = Math.min(s, y);
    e = Math.max(e, x);
    n = Math.max(n, y);
  }
  return [w, s, e, n];
}
