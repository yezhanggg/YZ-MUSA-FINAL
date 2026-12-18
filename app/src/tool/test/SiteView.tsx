// Aerial and site view for the tested lot. The same MapLibre stack as the main map's 3D view (raster aerial
// underneath, fill-extrusion buildings), in a small map of its own: the lot, its buildings at their heights,
// the buildable ground for the scenario, and the unit as a box. Drag the box to move it, the buttons turn it.
// While dragging, fitBox tests the box against the saved buildable polygon on every move (green fits, red not).
// Letting go hands the spot to the lot test, which gives the full answer.
// Linked views: while the box is dragged, the main map's unit box moves with it on every frame (one box, drawn into
// both maps once per animation frame); letting go writes the spot to the store, which both maps then draw from.
// Zoom works like the main map: scroll wheel, trackpad scroll and pinch zoom around the pointer, double-click zooms,
// + and - buttons. With the pointer on the map the wheel zooms it and never scrolls the panel; off the map the wheel
// scrolls the panel. Drag off the box pans; Cmd (Ctrl on Windows) + drag turns the view
// (sideways: bearing, up and down: pitch, 0 to 70 degrees). Recentre frames the lot and resets bearing and pitch.
// 3D stands on the ground from our terrain tiles where the place has them (terrain.ts), Top is flat. A steep or
// sloping lot is turned to look across the slope once the ground has loaded, so the hill shows side-on.
import { useEffect, useRef, useState } from 'react';
import { Map as MLMap } from 'maplibre-gl';
import { Check, Crosshair, LocateFixed, Maximize2, Minus, Plus, RotateCcw, RotateCw } from 'lucide-react';
import { GLASS, GLASS_GROUP, GlassButton, Segmented } from '../../components/primitives';
import { DesignInsideButton } from '../design/ui/DesignEntry';
import { aerialSource, watchAerial } from '../aerial';
import { addSiteLayers, lotBounds, updateSite, PARTY_COLOR, SITE_BUILDABLE, SITE_FIT, SITE_MISS, SUN } from '../siteLayers';
import type { CottageLayer } from '../render/cottageLayer';
import { defaultCamera, type ViewSpec } from '../render/camera';
import { makeFrame } from '../render/ground';
import { loadView } from '../render/view';
import { useTool } from '../store';
import { useMode } from '../layout';
import { useStill } from '../render/still';
import { attachBoxDrag } from '../boxDrag';
import type { LotResult } from './useLotResult';
import type { LotRecord } from '../../lib/lot/types';
import type { Pt } from '../../lib/fitBox';
import { areaFeet, frameOf, longSideAngle } from '../../lib/lot/geometry';
import { acrossSlopeBearing, applyTerrain, fitScale, groundPlane, HILLSHADE_LAYER, placeOfLot, sampleGround, terrainInfo, terrainSourceId, type TerrainInfo } from '../terrain';

const PITCH_3D = 50;
/** A sloping lot, turned to look across its slope: a little lower, so the hill shows in profile. */
const PITCH_SLOPE = 60;
const MAX_PITCH = 70;
/** How far the view may zoom out from and in on the framed lot. */
const ZOOM_OUT = 3;
const ZOOM_IN = 3;
/**
 * The site view's light: a warm sun from the south-south-west, high enough for short shadows (the same sun lights
 * the three.js cottage, siteLayers SUN). No sky: at these pitches it only showed as a pale patch where the terrain
 * tiles end.
 */
const SITE_LIGHT = { anchor: 'map', position: [1.4, SUN.azimuth, 90 - SUN.altitude], color: '#fffaf3', intensity: 0.3 } as const;
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** A lot whose ground slope shows: steep site, or a moderate or steep slope class. */
export const slopedLot = (lot: LotRecord) => !!lot.terrain && (lot.terrain.steep_site === true || lot.terrain.slope_class === 'moderate' || lot.terrain.slope_class === 'steep');

/** The usual bearing: the lot's long side across the wide card. */
const longSideBearing = (lot: LotRecord) => -longSideAngle(areaFeet(lot.lot.polygon, frameOf(lot))[0][0]);

/** view.json, once loaded: the full-screen view's and the stills' camera rule. */
let viewSpec: ViewSpec | null = null;

/**
 * The bearing the full-screen view's default camera looks along (view.json: from the backyard end, the long side
 * turned toward the sun), so the panel shows the lot from the same side. Null until view.json has loaded.
 */
function specBearing(lot: LotRecord, unit: Pt[] | null): number | null {
  if (!viewSpec) return null;
  const [w, s, e, n] = lotBounds(lot);
  const f = makeFrame((w + e) / 2, (s + n) / 2);
  const g = lot.lot.polygon;
  const pts = ((g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => p[0])) as number[][][]).flatMap((r) => r.slice(0, -1).map((p) => f.toLocal(p)));
  const cottage = unit ? unit.slice(0, 4).map((p) => f.toLocal(p)) : [];
  // The largest main building's centre (as the full-screen view's mainBuilding).
  const main = lot.buildings.filter((x) => x.role === 'main').sort((x, y) => y.area_sqft - x.area_sqft)[0];
  let centre: [number, number] | null = null;
  if (main) {
    const mg = main.polygon;
    const ring = ((mg.type === 'Polygon' ? mg.coordinates[0] : mg.coordinates[0][0]) as number[][]).slice(0, -1).map((p) => f.toLocal(p));
    centre = [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length];
  }
  const pose = defaultCamera(viewSpec, pts, cottage, () => 0, 1.6, { main: centre });
  const b = pose.cameraBearingDeg + 180;
  return ((((b + 180) % 360) + 360) % 360) - 180;
}

/**
 * A bearing `b`, or `b` turned half round when that shows the unit better: the camera looks along the bearing, so the
 * unit should stand nearer the camera than the main house's near side (opaque buildings would hide it). Each way is
 * scored by how far the house's nearest point lies beyond the unit's farthest; the turn needs to win by a metre.
 */
function viewBearing(lot: LotRecord, unit: Pt[] | null, b = longSideBearing(lot)): number {
  const main = lot.buildings.find((x) => x.role === 'main');
  if (!unit || unit.length < 3 || !main) return b;
  const g = main.polygon;
  const house = (g.type === 'Polygon' ? g.coordinates[0] : g.coordinates.flatMap((p) => p[0])) as Pt[];
  const o = unit[0];
  const kx = 111320 * Math.cos((o[1] * Math.PI) / 180), ky = 110540;
  const score = (deg: number) => {
    const r = (deg * Math.PI) / 180;
    const along = (p: Pt) => (p[0] - o[0]) * kx * Math.sin(r) + (p[1] - o[1]) * ky * Math.cos(r);
    return Math.min(...house.map(along)) - Math.max(...unit.map(along));
  };
  const turned = b > 0 ? b - 180 : b + 180;
  return score(turned) > score(b) + 1 ? turned : b;
}

/**
 * Turn the view so the lot's long side runs across the wide card (or to `turn`, the across-slope bearing of a
 * sloping lot), then fit the lot with some room around it.
 */
function frameLot(map: MLMap, lot: LotRecord, pitch: number, duration = 0, turn: number | null = null, unit: Pt[] | null = null) {
  // The full-screen view's side when view.json is in (it already keeps the house off the cottage), else the long side
  // with the unit kept in front of the house; a sloping lot's across-slope turn first.
  const spec = turn === null ? specBearing(lot, unit) : null;
  const bearing = spec ?? viewBearing(lot, unit, turn ?? longSideBearing(lot));
  const cam = map.cameraForBounds(lotBounds(lot), { padding: 28, bearing });
  if (!cam) return;
  let zoom = cam.zoom ?? map.getZoom();
  // On terrain the uphill side comes nearer the camera and looks bigger: zoom out until the lot as drawn on the
  // ground fits (measured at the end camera, then the move starts from where it was).
  if (map.getTerrain()) {
    const from = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
    const cv = map.getCanvas();
    const ring = lotRing(lot);
    for (let i = 0; i < 3; i++) {
      map.jumpTo({ ...cam, zoom, bearing, pitch });
      const s = fitScale(ring.map((p) => map.project(p)), cv.clientWidth, cv.clientHeight, 28);
      if (s <= 1.02) break;
      zoom -= Math.log2(s);
    }
    if (duration) map.jumpTo(from);
  }
  map.setMinZoom(Math.max(0, zoom - ZOOM_OUT));
  map.setMaxZoom(Math.min(24, zoom + ZOOM_IN));
  if (duration) map.easeTo({ ...cam, zoom, bearing, pitch, duration });
  else map.jumpTo({ ...cam, zoom, bearing, pitch });
}

/** The lot's outer ring points (every part). */
const lotRing = (lot: LotRecord): [number, number][] => {
  const g = lot.lot.polygon;
  return (g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => p[0])).flat() as [number, number][];
};

/** Close the map credits to their (i) button: one click shows them. */
function foldCredits(container: HTMLElement) {
  const a = container.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact');
  if (a) {
    a.classList.remove('maplibregl-compact-show');
    a.removeAttribute('open');
  }
}

export default function SiteView({ record, r }: { record: LotRecord; r: LotResult }) {
  const el = useRef<HTMLDivElement>(null);
  const mapR = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const [threeD, setThreeD] = useState(true);
  const [zoom, setZoom] = useState<{ z: number; min: number; max: number } | null>(null);
  // The latest answer, for the drag handlers registered once.
  const live = useRef({ record, r });
  live.current = { record, r };
  /** The unit's rectangle as now drawn (for turning the view so the house does not hide it). */
  const unitRing = () => live.current.r.site.unit?.ring ?? null;
  /** The user panned, zoomed or turned the map since it was last framed. */
  const moved = useRef(false);
  /** Across-slope bearing of a sloping lot, once its ground has been read; null keeps the usual framing. */
  const slopeTurn = useRef<number | null>(null);
  const threeDR = useRef(true);
  const cottageR = useRef<CottageLayer | null>(null);
  threeDR.current = threeD;
  const pitchOf = (on: boolean) => (on ? (slopeTurn.current !== null ? PITCH_SLOPE : PITCH_3D) : 0);
  const [ground, setGround] = useState<TerrainInfo | null>(null);

  useEffect(() => {
    const container = el.current;
    if (!container) return;
    const map = new MLMap({
      container,
      style: {
        version: 8,
        light: { ...SITE_LIGHT, position: [...SITE_LIGHT.position] },
        sources: { aerial: aerialSource() },
        layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e7e5e4' } }, { id: 'aerial', type: 'raster', source: 'aerial', paint: { 'raster-saturation': -0.08, 'raster-contrast': 0.04 } }],
      },
      center: [0, 0],
      zoom: 17,
      maxPitch: 70,
      canvasContextAttributes: { antialias: true },
      attributionControl: { compact: true },
    });
    mapR.current = map;
    frameLot(map, live.current.record, PITCH_3D, 0, null, unitRing());
    const unwatch = watchAerial(map);
    let cottage: CottageLayer | null = null;
    let gone = false;
    map.on('load', () => {
      addSiteLayers(map, true);
      setReady(true);
      foldCredits(container);
      // The cottage drawn by three.js (its own chunk), over the invisible picking boxes.
      void import('../render/cottageLayer').then(({ cottageLayer }) => {
        if (gone || !map.getLayer('site-model-ridge')) return;
        cottage = cottageLayer();
        cottage.setVisible(threeDR.current);
        cottageR.current = cottage;
        map.addLayer(cottage, 'site-model-ridge');
      });
    });
    // The credits arrive with the imagery source and open themselves; keep them folded until someone opens them.
    let creditsOpened = false;
    const onCreditsClick = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.('.maplibregl-ctrl-attrib-button')) creditsOpened = true;
    };
    container.addEventListener('click', onCreditsClick);
    const keepFolded = () => !creditsOpened && foldCredits(container);
    map.on('styledata', keepFolded);
    map.on('sourcedata', keepFolded);
    const onZoom = () => setZoom({ z: map.getZoom(), min: map.getMinZoom(), max: map.getMaxZoom() });
    map.on('zoomend', onZoom);
    map.on('load', onZoom);
    // The wheel over the map always zooms it (MapLibre), and the panel never scrolls under it, even at a zoom limit.
    // Off the map, the wheel scrolls the panel as usual.
    const hold = (e: WheelEvent) => e.preventDefault();
    container.addEventListener('wheel', hold, { passive: false });
    // Cmd (Ctrl on Windows) + drag turns the view. Caught before MapLibre's pan and the box drag.
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    let orbit: { x: number; y: number; bearing: number; pitch: number } | null = null;
    const orbitMove = (e: PointerEvent) => {
      if (!orbit) return;
      moved.current = true;
      map.jumpTo({ bearing: orbit.bearing + (e.clientX - orbit.x) * 0.5, pitch: Math.max(0, Math.min(MAX_PITCH, orbit.pitch - (e.clientY - orbit.y) * 0.4)) });
    };
    const orbitEnd = () => {
      orbit = null;
      window.removeEventListener('pointermove', orbitMove);
      window.removeEventListener('pointerup', orbitEnd);
      map.getCanvas().style.cursor = '';
      showView();
    };
    const orbitStart = (e: PointerEvent) => {
      if (e.button !== 0 || !(mac ? e.metaKey : e.ctrlKey)) return;
      e.stopPropagation();
      e.preventDefault();
      orbit = { x: e.clientX, y: e.clientY, bearing: map.getBearing(), pitch: map.getPitch() };
      map.getCanvas().style.cursor = 'move';
      window.addEventListener('pointermove', orbitMove);
      window.addEventListener('pointerup', orbitEnd);
    };
    container.addEventListener('pointerdown', orbitStart, { capture: true });
    container.addEventListener('mousedown', (e) => (mac ? e.metaKey : e.ctrlKey) && e.stopPropagation(), { capture: true });
    const showView = () => {
      const sec = container.closest('section');
      if (sec) {
        sec.setAttribute('data-bearing', map.getBearing().toFixed(1));
        sec.setAttribute('data-pitch', map.getPitch().toFixed(1));
      }
    };
    map.on('moveend', showView);
    // For the end-to-end tests: data-idle on the section while the camera is still and the tiles are drawn, and
    // data-unit-px on the map, where the unit box's centre is on screen then (tests look for the box there first).
    const sectionOf = () => container.closest('section');
    map.on('idle', () => {
      sectionOf()?.setAttribute('data-idle', '1');
      const ring = unitRing();
      if (ring && ring.length > 2) {
        const pts = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
        const p = map.project([pts.reduce((a, q) => a + q[0], 0) / pts.length, pts.reduce((a, q) => a + q[1], 0) / pts.length]);
        container.dataset.unitPx = `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      } else delete container.dataset.unitPx;
    });
    map.on('movestart', () => {
      sectionOf()?.removeAttribute('data-idle');
      delete container.dataset.unitPx;
    });
    // The panel can be resized: keep the canvas the size of its box, and keep the lot framed until the user moves the map.
    map.on('movestart', (e) => {
      if ((e as { originalEvent?: Event }).originalEvent) moved.current = true;
    });
    const ro = new ResizeObserver(() => {
      map.resize();
      if (!moved.current) frameLot(map, live.current.record, pitchOf(threeDR.current), 0, slopeTurn.current, unitRing());
    });
    ro.observe(container);

    const detachDrag = attachBoxDrag(map, ['site-unit-fill', 'site-unit-3d', 'site-model-3d']);
    return () => {
      gone = true;
      cottageR.current = null;
      ro.disconnect();
      container.removeEventListener('wheel', hold);
      container.removeEventListener('pointerdown', orbitStart, { capture: true });
      orbitEnd();
      detachDrag();
      container.removeEventListener('click', onCreditsClick);
      unwatch();
      map.remove();
      mapR.current = null;
      setReady(false);
    };
  }, []);

  // view.json: once in, frame from the full-screen view's side (unless the user has moved the map).
  useEffect(() => {
    let alive = true;
    void loadView().then((v) => {
      const first = !viewSpec;
      viewSpec = v;
      const map = mapR.current;
      if (alive && first && map && ready && !moved.current) frameLot(map, live.current.record, pitchOf(threeDR.current), 0, slopeTurn.current, unitRing());
    });
    return () => void (alive = false);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new lot: frame it.
  useEffect(() => {
    const map = mapR.current;
    if (map && ready) {
      moved.current = false;
      slopeTurn.current = null;
      frameLot(map, record, pitchOf(threeD), 0, null, unitRing());
    }
  }, [record, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // The ground of the lot's place (null: no terrain file, flat ground). Keyed on the place, not the lot: a new lot in
  // the same place keeps its ground (dropping it flattened the view and reloaded every terrain tile on each click).
  const lotId = record.lot.id;
  const place = placeOfLot(lotId);
  useEffect(() => {
    let alive = true;
    void terrainInfo(place).then((g) => alive && setGround((cur) => (cur?.url === g?.url ? cur : g)));
    return () => void (alive = false);
  }, [place]);

  // 3D on the ground, Top flat. Hillshade over the photo, under the lot drawing.
  useEffect(() => {
    const map = mapR.current;
    if (!map || !ready) return;
    applyTerrain(map, threeD ? ground : null, 'site-buildable-fill');
    // The hill lit from the same sun as the buildings, and softer than on the main map so the photo stays true.
    if (threeD && ground && map.getLayer(HILLSHADE_LAYER)) {
      map.setPaintProperty(HILLSHADE_LAYER, 'hillshade-illumination-direction', SUN.azimuth);
      map.setPaintProperty(HILLSHADE_LAYER, 'hillshade-illumination-anchor', 'map');
      map.setPaintProperty(HILLSHADE_LAYER, 'hillshade-exaggeration', 0.22);
    }
  }, [ground, threeD, ready]);

  // A sloping lot: once the ground under it has loaded, turn to look across the slope (unless the user has moved).
  useEffect(() => {
    const map = mapR.current;
    const lot = live.current.record;
    if (!map || !ready || !threeD || !ground || slopeTurn.current !== null || !slopedLot(lot)) return;
    // Read as soon as the ground's own tiles are in (sourcedata), not only at the map's first idle: that waits for every
    // aerial photo tile too, which on a slow imagery server (or a loaded machine) took up to a minute, so the view sat
    // at the usual framing all that time. The idle reads stay as the fallback.
    let tries = 0;
    let done = false;
    const src = terrainSourceId(ground.place);
    const attempt = () => {
      if (done) return true;
      const plane = groundPlane(sampleGround(map, lotBounds(lot)) ?? []);
      if (!plane) return false;
      done = true;
      map.off('sourcedata', onData);
      slopeTurn.current = acrossSlopeBearing(plane.downhill, specBearing(lot, unitRing()) ?? longSideBearing(lot));
      if (!moved.current) frameLot(map, lot, pitchOf(true), reducedMotion() ? 0 : 700, slopeTurn.current, unitRing());
      return true;
    };
    const onIdle = () => {
      if (!attempt() && ++tries < 8) map.once('idle', onIdle);
    };
    const onData = (e: { sourceId?: string }) => {
      if (e.sourceId !== src) return;
      let loaded = false;
      try {
        loaded = map.isSourceLoaded(src);
      } catch {
        return; // the source went away (flat ground now)
      }
      if (loaded) attempt();
    };
    map.on('sourcedata', onData);
    map.once('idle', onIdle);
    return () => {
      done = true;
      map.off('sourcedata', onData);
      map.off('idle', onIdle);
    };
  }, [ground, threeD, ready, lotId]);

  useEffect(() => {
    const map = mapR.current;
    if (map && ready) updateSite(map, r.site, threeD);
  }, [r.site, threeD, ready]);

  useEffect(() => {
    mapR.current?.easeTo({ pitch: pitchOf(threeD), duration: 400 });
    // Top view: the footprint and ridge line only.
    cottageR.current?.setVisible(threeD);
  }, [threeD]);

  const setUnit = useTool((s) => s.setUnit);
  const turn = (deg: number) => {
    const p = r.verdict.placed;
    const at = r.unit.at ?? (p ? { lon: p.center[0], lat: p.center[1] } : null);
    setUnit({ angle: (r.unit.angle ?? p?.angle_deg ?? 0) + deg, at });
  };
  const cottage = r.unit.type === 'detached_new';
  const zoomBy = (d: number) => {
    moved.current = true;
    mapR.current?.easeTo({ zoom: mapR.current.getZoom() + d, duration: reducedMotion() ? 0 : 250 });
  };
  const recentre = () => {
    if (!mapR.current) return;
    moved.current = false;
    frameLot(mapR.current, record, pitchOf(threeD), reducedMotion() ? 0 : 500, slopeTurn.current, unitRing());
  };
  const fitsNow = r.site.unit?.fits;
  // The lot's saved studio design stands here (designSite.ts): its own size, fit checked again.
  const designHere = r.site.unit?.design;
  // The tool found no spot for this size and the user has not placed it: the red box (if any) is only where it would
  // stand clear of the buildings (missRing), not a spot of its own.
  const noSpot = cottage && !r.unit.at && !r.verdict.placed && r.verdict.status !== 'not_allowed';
  const atBest = !r.unit.at && r.unit.angle === null;
  const openRender = useTool((s) => s.setRenderOpen);
  // Phones get no live 3D: Expand only shows the Blender still, so it is offered only when one exists.
  const phone = useMode() === 'phone';
  const still = useStill(phone ? record.lot.id : null);
  const canExpand = !phone || !!still;
  const TURN = 'tap grid h-9 w-9 place-items-center rounded-lg bg-white text-slate-600 shadow-sm ring-1 ring-stone-200 transition-colors hover:bg-stone-50 hover:text-slate-900';

  return (
    <section aria-label="Aerial and site view" data-zoom={zoom ? zoom.z.toFixed(2) : undefined} className="overflow-hidden rounded-2xl bg-white shadow-[0_1px_2px_rgba(15,23,42,0.06)] ring-1 ring-stone-200/80">
      <div className="bh-site relative">
        <div
          ref={el}
          className="aspect-[16/10] max-h-[440px] min-h-[220px] w-full"
          title={cottage ? 'Drag the box to move it. Scroll to zoom.' : 'Scroll to zoom.'}
          aria-label={`Aerial view of the lot.${cottage ? ' Drag the box to move the unit.' : ''}`}
        />
        <div className="absolute right-2.5 top-2.5 z-10 flex flex-col items-end gap-2">
          {canExpand && (
            <GlassButton onClick={() => openRender(true)} aria-label="Open full-screen 3D" title="Open full screen">
              <Maximize2 className="h-4 w-4" />
            </GlassButton>
          )}
          <DesignInsideButton record={record} r={r} />
          <div className={GLASS_GROUP} role="group" aria-label="Site view zoom" title={`${/Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd' : 'Ctrl'} + drag to turn the view`}>
            <GlassButton bare onClick={() => zoomBy(1)} disabled={!!zoom && zoom.z >= zoom.max - 0.01} aria-label="Zoom in on the site" title="Zoom in (or scroll)">
              <Plus className="h-4 w-4" />
            </GlassButton>
            <span className="mx-2 h-px bg-slate-900/10" />
            <GlassButton bare onClick={() => zoomBy(-1)} disabled={!!zoom && zoom.z <= zoom.min + 0.01} aria-label="Zoom out on the site" title="Zoom out">
              <Minus className="h-4 w-4" />
            </GlassButton>
            <span className="mx-2 h-px bg-slate-900/10" />
            <GlassButton bare onClick={recentre} aria-label="Recentre on the lot" title="Recentre on the lot (also resets the turn and tilt)">
              <LocateFixed className="h-4 w-4" />
            </GlassButton>
          </div>
        </div>
        {cottage && (fitsNow !== undefined || noSpot) && (
          <div data-unit-badge={fitsNow ? 'fit' : noSpot ? 'no-spot' : 'miss'} data-design={designHere ? '1' : undefined} title={designHere && !fitsNow ? designHere.reasons[0] : undefined} className={`pointer-events-none absolute left-2.5 top-2.5 z-10 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-caption font-semibold text-slate-800 ${GLASS}`}>
            <span className="h-2 w-2 rounded-full" style={{ background: fitsNow ? SITE_FIT : SITE_MISS }} />
            {designHere ? (fitsNow ? 'Your design fits here' : 'Your design does not fit here') : fitsNow ? 'Fits here' : noSpot ? 'No spot on this lot fits this size' : 'Does not fit here'}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <Segmented<'top' | '3d'> label="Site view" value={threeD ? '3d' : 'top'} onChange={(v) => setThreeD(v === '3d')} options={[{ value: 'top', label: 'Top' }, { value: '3d', label: '3D' }]} />
        {cottage && (
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => turn(-15)} className={TURN} aria-label="Turn the unit left 15 degrees" title="Turn left">
              <RotateCcw className="h-4 w-4" />
            </button>
            <button type="button" onClick={() => turn(15)} className={TURN} aria-label="Turn the unit right 15 degrees" title="Turn right">
              <RotateCw className="h-4 w-4" />
            </button>
            {/* Moved or turned by hand: a clear violet action back to the spot the tool found. At that spot already:
                a quiet note that says so (the button does nothing then). */}
            <button
              type="button"
              onClick={() => setUnit({ at: null, angle: null })}
              disabled={atBest}
              title={atBest ? 'The unit stands at the spot the tool found' : 'Let the tool find a spot that fits'}
              className={atBest ? 'inline-flex h-9 items-center gap-1 rounded-lg px-2 text-caption font-semibold text-slate-500' : 'tap inline-flex h-9 items-center gap-1 rounded-lg bg-violet-600 px-2.5 text-caption font-semibold text-white shadow-sm ring-1 ring-violet-700/30 transition-colors hover:bg-violet-700'}
            >
              {atBest ? <Check className="h-3.5 w-3.5 text-violet-600" /> : <Crosshair className="h-3.5 w-3.5" />} Best spot
            </button>
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 px-3 pb-2.5 text-caption text-slate-600" title="Buildings stand at their height on file.">
        <Key color={SITE_BUILDABLE} fill dashed>Buildable</Key>
        {cottage ? (
          <>
            {fitsNow === true && <Key color={SITE_FIT}>Fits</Key>}
            {fitsNow === false && <Key color={SITE_MISS}>Does not fit</Key>}
            {r.site.best && <Key color={SITE_FIT} dashed>Spot that fits</Key>}
          </>
        ) : (
          <Key color="#8b7fc4" fill>{r.unit.type === 'internal' ? 'House' : 'Garage'}</Key>
        )}
        {record.lot.edges?.some((e) => e.party_wall) && <Key color={PARTY_COLOR}>Shared wall</Key>}
      </div>
    </section>
  );
}

function Key({ color, fill, dashed, children }: { color: string; fill?: boolean; dashed?: boolean; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-3 w-3 shrink-0 rounded-[4px] border-[1.5px]" style={{ borderColor: color, borderStyle: dashed ? 'dashed' : 'solid', background: fill ? `${color}40` : 'transparent', boxShadow: fill ? undefined : `0 0 6px ${color}66` }} />
      {children}
    </span>
  );
}
