// The cottage in the site view, drawn by three.js inside MapLibre (a custom 3D layer that shares the map's depth, so
// the lot's buildings and the hill hide it where they should). Built by cottageMesh from the same unit as the
// MapLibre pieces; rebuilt on every drag frame and whenever the ground under it loads. Loaded on demand (three.js is
// a chunk of its own). The map's light and this layer's sun come from the same place (SUN in siteLayers.ts).
import * as THREE from 'three';
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MLMap } from 'maplibre-gl';
import type { Pt } from '../../lib/fitBox';
import { SITE_FIT, SITE_MISS, SUN, watchUnit, type SiteData } from '../siteLayers';
import { cottageMaterials, cottageMesh, disposeCottage, FT, type CottageMesh, type PartName } from './cottageMesh';

export const COTTAGE_LAYER = 'site-cottage-three';

/** Direction toward the sun in model axes (x east, y north, z up), from SUN (azimuth from north, altitude). */
export function sunVector(azimuthDeg = SUN.azimuth, altitudeDeg = SUN.altitude): THREE.Vector3 {
  const az = (azimuthDeg * Math.PI) / 180;
  const alt = (altitudeDeg * Math.PI) / 180;
  return new THREE.Vector3(Math.sin(az) * Math.cos(alt), Math.cos(az) * Math.cos(alt), Math.sin(alt));
}

export interface CottageLayer extends CustomLayerInterface {
  setVisible(on: boolean): void;
}

export function cottageLayer(): CottageLayer {
  let map: MLMap | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  let unwatch: (() => void) | null = null;
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  // The camera's matrices are set from MapLibre's each frame; three.js must not recompute them.
  camera.matrixAutoUpdate = false;
  camera.matrixWorldAutoUpdate = false;
  const mats: Record<PartName, THREE.MeshStandardMaterial> = cottageMaterials(SITE_FIT);
  let model: CottageMesh | null = null;
  /** The corner the model's grade is taken from (the highest ground), lon/lat. */
  let gradeAt: Pt | null = null;
  let visible = true;

  const hemi = new THREE.HemisphereLight('#e6eef8', '#a39882', 2.4);
  hemi.position.set(0, 0, 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff3e2', 2.3);
  sun.position.copy(sunVector());
  scene.add(sun);
  scene.add(sun.target);

  const setUnit = (unit: SiteData['unit']) => {
    if (model) {
      scene.remove(model.group);
      disposeCottage(model.group);
      model = null;
    }
    gradeAt = null;
    if (unit && map) {
      // Ground at the corners: the model's grade is the highest one, the plinth reaches the lowest.
      const corners = unit.ring.slice(0, 4);
      const elev = map.getTerrain() ? corners.map((c) => map!.queryTerrainElevation(c)) : [];
      const known = elev.filter((e): e is number => typeof e === 'number' && Number.isFinite(e));
      let dropFt = 0;
      if (known.length === 4) {
        const hi = Math.max(...known);
        gradeAt = corners[known.indexOf(hi)];
        dropFt = (hi - Math.min(...known)) / FT;
      }
      mats.accent.color.set(unit.fits ? SITE_FIT : SITE_MISS);
      model = cottageMesh({ ring: unit.ring, heightFt: unit.heightFt, stories: unit.stories ?? 1, roofColor: unit.fits ? SITE_FIT : SITE_MISS, dropFt, kit: { materials: mats } });
      scene.add(model.group);
    }
    map?.triggerRepaint();
  };

  const mvp = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const inv = new THREE.Matrix4();
  const eye = new THREE.Vector4();

  return {
    id: COTTAGE_LAYER,
    type: 'custom',
    renderingMode: '3d',
    onAdd(m: MLMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
      map = m;
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
      renderer.autoClear = false;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      unwatch = watchUnit(m, setUnit);
    },
    onRemove() {
      unwatch?.();
      if (model) disposeCottage(model.group);
      for (const x of Object.values(mats)) x.dispose();
      renderer?.dispose();
      renderer = null;
      map = null;
    },
    setVisible(on: boolean) {
      visible = on;
      map?.triggerRepaint();
    },
    render(gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput) {
      if (!renderer || !map || !model || !visible) return;
      const ground = gradeAt && map.getTerrain() ? map.queryTerrainElevation(gradeAt) ?? 0 : 0;
      const mc = MercatorCoordinate.fromLngLat(model.origin, ground);
      const s = mc.meterInMercatorCoordinateUnits();
      // Model metres (x east, y north, z up) to Mercator (y south).
      local.makeScale(s, -s, s).setPosition(mc.x, mc.y, mc.z);
      mvp.fromArray(args.defaultProjectionData.mainMatrix as unknown as number[]).multiply(local);
      // Split the matrix into a view (a move to the eye) and a projection, so three.js lights and shades with the
      // eye where it really is (speculars, the sun on each wall).
      inv.copy(mvp).invert();
      eye.set(0, 0, 1, 0).applyMatrix4(inv);
      if (Math.abs(eye.w) > 1e-12) {
        const ex = eye.x / eye.w, ey = eye.y / eye.w, ez = eye.z / eye.w;
        camera.matrixWorld.makeTranslation(ex, ey, ez);
        camera.matrixWorldInverse.makeTranslation(-ex, -ey, -ez);
        camera.projectionMatrix.copy(mvp).multiply(camera.matrixWorld);
      } else {
        camera.matrixWorld.identity();
        camera.matrixWorldInverse.identity();
        camera.projectionMatrix.copy(mvp);
      }
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      const vp = gl.getParameter(gl.VIEWPORT) as Int32Array;
      renderer.resetState();
      renderer.setViewport(vp[0], vp[1], vp[2], vp[3]);
      renderer.render(scene, camera);
    },
  };
}
