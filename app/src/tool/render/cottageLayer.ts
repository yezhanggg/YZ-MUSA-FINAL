// The lot in the site view, drawn by three.js inside MapLibre (a custom 3D layer that shares the map's depth, so the
// hill hides what it should): the lot's own buildings as generated houses (houses.ts: walls, roofs, windows, doors
// and porches from the assessor's look record, as the full-screen view), and the cottage from the same unit as the MapLibre pieces (cottageMesh, dressed with the
// Blender kit once cottage_kit.glb has loaded, plain colours until then). The cottage is rebuilt on every drag frame;
// both are rebuilt when the ground under them loads. Loaded on demand (three.js is a chunk of its own). The map's
// light and this layer's sun come from the same place (SUN in siteLayers.ts). While the layer shows, the MapLibre
// buildings (site-buildings-3d) are drawn at opacity 0: they stay for picking and for the Top view.
import * as THREE from 'three';
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MLMap } from 'maplibre-gl';
import type { Pt } from '../../lib/fitBox';
import { lotBounds, SITE_FIT, SITE_MISS, SUN, watchSite, watchUnit, type SiteData } from '../siteLayers';
import { lotHouses } from './houses';
import { houseGlassMaterial, houseRoofMaterial, houseTrimMaterial, houseWallMaterial } from './houseLook';
import { addKitParts, cottageKitOf, planarUVs, TILE_M } from './cottageKit';
import { cottageMaterials, cottageMesh, disposeCottage, FT, type PartName } from './cottageMesh';
import { makeFrame, type Frame } from './ground';
import { loadKit, type LoadedKit } from './kit';
import { designForBox, designMaterials, watchLotDesign } from './designCottage';
import type { DesignDoc } from '../design/model';

export const COTTAGE_LAYER = 'site-cottage-three';
const BUILDINGS_LAYER = 'site-buildings-3d';

/** Direction toward the sun in model axes (x east, y north, z up), from SUN (azimuth from north, altitude). */
export function sunVector(azimuthDeg = SUN.azimuth, altitudeDeg = SUN.altitude): THREE.Vector3 {
  const az = (azimuthDeg * Math.PI) / 180;
  const alt = (altitudeDeg * Math.PI) / 180;
  return new THREE.Vector3(Math.sin(az) * Math.cos(alt), Math.cos(az) * Math.cos(alt), Math.sin(alt));
}

export interface CottageLayer extends CustomLayerInterface {
  setVisible(on: boolean): void;
}

/** Ground (metres, as the map draws it) at 5 x 5 points over a rectangle: the highest (grade) and lowest corner. */
function gradeOf(ring: Pt[], elev: (p: Pt) => number | null): { grade: number; low: number; corners: number[] } | null {
  const [o, p1, , p3] = ring;
  const at = (u: number, v: number): Pt => [o[0] + u * (p1[0] - o[0]) + v * (p3[0] - o[0]), o[1] + u * (p1[1] - o[1]) + v * (p3[1] - o[1])];
  let grade = -Infinity, low = Infinity;
  const corners = [0, 0, 0, 0];
  for (let i = 0; i <= 4; i++)
    for (let j = 0; j <= 4; j++) {
      const e = elev(at(i / 4, j / 4));
      if (e === null) return null;
      grade = Math.max(grade, e);
      if ((i === 0 || i === 4) && (j === 0 || j === 4)) {
        low = Math.min(low, e);
        // Ring order: o (0,0), p1 (1,0), p2 (1,1), p3 (0,1).
        corners[i === 0 ? (j === 0 ? 0 : 3) : j === 0 ? 1 : 2] = e;
      }
    }
  return { grade, low: Math.min(low, grade), corners };
}

export function cottageLayer(): CottageLayer {
  let map: MLMap | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  const unwatch: (() => void)[] = [];
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  // The camera's matrices are set from MapLibre's each frame; three.js must not recompute them.
  camera.matrixAutoUpdate = false;
  camera.matrixWorldAutoUpdate = false;
  const plain: Record<PartName, THREE.MeshStandardMaterial> = cottageMaterials(SITE_FIT);
  // The houses' materials, as the full-screen view (houseLook.ts).
  const wallMat = houseWallMaterial();
  const roofMat = houseRoofMaterial();
  const trimMat = houseTrimMaterial();
  const glassMat = houseGlassMaterial();
  /**
   * Window frames, fascia and corner boards in the panel: dark (modern black frames), so the openings still read
   * when the cottage is ~120 px wide. A copy of the kit's trim, so the full-screen view keeps its own.
   */
  let darkTrim: THREE.MeshStandardMaterial | null = null;
  /**
   * The roof in the panel: the kit's standing-seam roof as a plain charcoal metal, with the seams as geometry. At
   * panel size the kit's seam texture (a few pixels a seam) aliased into a mottle on the sunlit slope.
   */
  let calmRoof: THREE.MeshStandardMaterial | null = null;

  let visible = true;
  let kit: LoadedKit | null = null;
  let site: SiteData | null = null;
  let unit: SiteData['unit'] = null;
  /** Plan frame of the lot: model metres around its centre, z = metres as the map draws the ground. */
  let frame: Frame | null = null;
  /** Ground at the frame's centre when the models were built: each frame the scene moves by any change since. */
  let ref: { at: Pt; elev: number } | null = null;
  const world = new THREE.Group();
  scene.add(world);
  let blds: THREE.Group | null = null;
  let cottage: { group: THREE.Object3D; dispose: () => void } | null = null;
  // The studio's design for this lot (designCottage.ts), followed live; the side its front faces is the map's view
  // direction when the lot's design was first drawn.
  let design: DesignDoc | null = null;
  let designLot: string | null = null;
  let unwatchDesign: (() => void) | null = null;
  let designFacing: [number, number] | null = null;

  // Sun and sky fill, set so a white wall in the sun lands near 0.9 and the shaded side at about 60 % of it.
  const hemi = new THREE.HemisphereLight('#e8eff8', '#cbc2b0', 3.0);
  hemi.position.set(0, 0, 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff3e2', 2.4);
  sun.position.copy(sunVector());
  scene.add(sun);
  scene.add(sun.target);

  /** Ground at a lon/lat as the map draws it (0 on flat ground); null while the ground tile is not there. */
  const elev = (p: Pt): number | null => {
    if (!map?.getTerrain()) return 0;
    const e = map.queryTerrainElevation(p);
    return typeof e === 'number' && Number.isFinite(e) ? e : null;
  };

  const showMapBuildings = () => {
    if (map?.getLayer(BUILDINGS_LAYER)) map.setPaintProperty(BUILDINGS_LAYER, 'fill-extrusion-opacity', visible ? 0 : 1);
  };

  const buildBuildings = () => {
    if (blds) {
      world.remove(blds);
      blds.traverse((o) => (o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry.dispose());
      blds = null;
    }
    if (!site || !frame) return;
    const f = frame;
    const fallback = ref?.elev ?? 0;
    const groundAt = (x: number, y: number) => elev(f.toLonLat([x, y])) ?? fallback;
    blds = new THREE.Group();
    // The houses as in the full-screen view (houses.ts: assessor look, street side, party walls), without the photo's
    // roof tint (the panel does not hold the photo). The building a unit goes in keeps the same look; a violet line on
    // the ground marks it (siteLayers).
    const h = lotHouses(site.lot, f, groundAt, () => {
      buildBuildings();
      map?.triggerRepaint();
    });
    blds.add(new THREE.Mesh(h.geo.walls, wallMat), new THREE.Mesh(h.geo.roofs, roofMat), new THREE.Mesh(h.geo.trim, trimMat), new THREE.Mesh(h.geo.glass, glassMat));
    world.add(blds);
  };

  const buildCottageModel = () => {
    if (cottage) {
      world.remove(cottage.group);
      cottage.dispose();
      cottage = null;
    }
    if (!unit || !frame || !map) return;
    if (design && !designFacing) {
      const b = (map.getBearing() * Math.PI) / 180;
      designFacing = [-Math.sin(b), -Math.cos(b)];
    }
    const lotId = site?.lot.lot.id;
    const designed = design && lotId ? designForBox(design, unit.ring, { facing: designFacing, useSize: true }) : null;
    const ring = designed?.ring ?? unit.ring;
    const g = gradeOf(ring, elev) ?? { grade: ref?.elev ?? 0, low: ref?.elev ?? 0, corners: [0, 0, 0, 0].map(() => ref?.elev ?? 0) };
    const dropFt = (g.grade - g.low) / FT;
    const cornerDropFt = g.corners.map((c) => Math.max(0, g.grade - c) / FT) as [number, number, number, number];
    const accent = unit.fits ? SITE_FIT : SITE_MISS;
    const input = { ring, heightFt: unit.heightFt, stories: unit.stories ?? 1, roofColor: accent, dropFt, cornerDropFt, exterior: designed?.exterior ?? null };
    let built: { group: THREE.Object3D; origin: Pt; dispose: () => void };
    if (kit) {
      // Dressed as the full-screen view does it (cottageKit.buildCottage), with the corner ground for the walk-out.
      const k = cottageKitOf(kit);
      if (kit.materials.trim_paint && !darkTrim) {
        darkTrim = kit.materials.trim_paint.clone();
        darkTrim.color.set('#33373b');
        darkTrim.map = null;
      }
      if (kit.materials.roof_seam && !calmRoof) {
        calmRoof = kit.materials.roof_seam.clone();
        calmRoof.map = null;
        calmRoof.normalMap = null;
        calmRoof.bumpMap = null;
        calmRoof.roughnessMap = null;
        calmRoof.metalnessMap = null;
        calmRoof.color.set('#34383d');
        calmRoof.roughness = 0.55;
        calmRoof.metalness = 0.25;
      }
      const panelMats = { ...k.materials, accent: plain.accent, ...(darkTrim ? { trim: darkTrim } : {}), ...(calmRoof ? { roof: calmRoof, seam: plain.seam } : {}) };
      // A design's own siding, roof and trim (copies; freed with the model).
      const dressed = designed ? designMaterials(panelMats, designed.exterior) : null;
      const m = cottageMesh({ ...input, kit: { ...k, materials: dressed?.materials ?? panelMats } });
      plain.accent.color.set(accent);
      for (const c of [...m.group.children]) {
        const mesh = c as THREE.Mesh;
        if (!mesh.isMesh) continue;
        if ((mesh.name === 'seam' && !calmRoof) || (mesh.name === 'accent' && kit.parts.gutter_profile)) {
          m.group.remove(mesh);
          mesh.geometry.dispose();
          continue;
        }
        planarUVs(mesh.geometry, dressed?.uvTile[mesh.name as PartName] ?? TILE_M[mesh.name as PartName] ?? 1, m.frame.A);
      }
      addKitParts(m, kit);
      // Kit parts are copies sharing the kit's materials: their trim takes the panel's dark trim (on the copy only),
      // or the design's trim.
      const kitTrim = (dressed?.materials.trim !== panelMats.trim ? dressed?.materials.trim : null) ?? darkTrim;
      if (kitTrim) {
        const t = kitTrim;
        m.group.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh && mesh.material === kit!.materials.trim_paint) mesh.material = t;
        });
      }
      const own = m.group.children.filter((c) => (c as THREE.Mesh).isMesh && !c.name.startsWith('kit-')) as THREE.Mesh[];
      built = { group: m.group, origin: m.origin, dispose: () => (own.forEach((x) => x.geometry.dispose()), dressed?.made.forEach((x) => x.dispose())) };
    } else {
      plain.accent.color.set(accent);
      const dressed = designed ? designMaterials(plain, designed.exterior) : null;
      const m = cottageMesh({ ...input, kit: { materials: dressed?.materials ?? plain } });
      built = { group: m.group, origin: m.origin, dispose: () => (disposeCottage(m.group), dressed?.made.forEach((x) => x.dispose())) };
    }
    if (!unit.fits) {
      // A unit that does not fit where it stands is a see-through ghost, so it never reads as a finished cottage.
      const ghosts: THREE.Material[] = [];
      built.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const ghost = (m: THREE.Material) => {
          const c = m.clone();
          c.transparent = true;
          c.opacity = 0.42;
          c.depthWrite = false;
          ghosts.push(c);
          return c;
        };
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(ghost) : ghost(mesh.material);
      });
      const done = built.dispose;
      built = { ...built, dispose: () => (done(), ghosts.forEach((m) => m.dispose())) };
    }
    const [x, y] = frame.toLocal(built.origin);
    built.group.position.set(x, y, g.grade);
    built.group.updateMatrixWorld(true);
    world.add(built.group);
    cottage = built;
  };

  const setSite = (d: SiteData | null) => {
    site = d;
    const lotId = d?.lot.lot.id ?? null;
    if (lotId !== designLot) {
      unwatchDesign?.();
      unwatchDesign = null;
      design = null;
      designFacing = null;
      designLot = lotId;
      if (lotId) {
        unwatchDesign = watchLotDesign(lotId, (doc) => {
          design = doc;
          buildCottageModel();
          map?.triggerRepaint();
        });
      }
    }
    if (d) {
      const [w, s, e, n] = lotBounds(d.lot);
      const c: Pt = [(w + e) / 2, (s + n) / 2];
      if (!frame || frame.lon0 !== c[0] || frame.lat0 !== c[1]) frame = makeFrame(c[0], c[1]);
    }
    map?.triggerRepaint();
  };

  let lastBuild = 0;
  let pendingBuild = 0;
  const setUnit = (u: SiteData['unit']) => {
    unit = u;
    if (frame && map) {
      const c: Pt = [frame.lon0, frame.lat0];
      const e = elev(c);
      ref = { at: c, elev: e ?? ref?.elev ?? 0 };
    }
    buildCottageModel();
    // The buildings change only with the lot or the ground: at most a few times a second while dragging.
    const now = performance.now();
    if (now - lastBuild > 300) {
      lastBuild = now;
      buildBuildings();
    } else if (!pendingBuild) {
      pendingBuild = window.setTimeout(() => {
        pendingBuild = 0;
        lastBuild = performance.now();
        buildBuildings();
        map?.triggerRepaint();
      }, 320);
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
      unwatch.push(watchSite(m, setSite), watchUnit(m, setUnit));
      showMapBuildings();
      void loadKit().then((k) => {
        if (!k || !map) return;
        kit = k;
        buildCottageModel();
        map.triggerRepaint();
      });
    },
    onRemove() {
      for (const u of unwatch) u();
      unwatchDesign?.();
      unwatchDesign = null;
      window.clearTimeout(pendingBuild);
      cottage?.dispose();
      blds?.traverse((o) => (o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry.dispose());
      for (const x of [...Object.values(plain), wallMat, roofMat, trimMat, glassMat]) x.dispose();
      darkTrim?.dispose();
      calmRoof?.dispose();
      renderer?.dispose();
      renderer = null;
      map = null;
    },
    setVisible(on: boolean) {
      visible = on;
      showMapBuildings();
      map?.triggerRepaint();
    },
    render(gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput) {
      if (!renderer || !map || !frame || !visible || (!cottage && !blds)) return;
      // Models carry the ground as built; follow any change in the drawn ground since (the terrain's detail
      // changes with the zoom).
      const now = ref ? elev(ref.at) : null;
      const dz = ref && now !== null ? now - ref.elev : 0;
      const mc = MercatorCoordinate.fromLngLat([frame.lon0, frame.lat0], dz);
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
