// The real lot around the yard in photo mode, as the lot's own 3D view draws it (render/LiveScene): the aerial photo
// draped on the ground (render/ground.ts stitchAerial under aerialPolicy.ts: one source a photo, retries, deadlines,
// kept for the session), the lot's real trees as leaf-off trees (render/treeMesh.ts, instanced, a level of detail by
// distance) and the main house, the lot's other buildings and the neighbours' houses from the house generator
// (render/houses.ts: assessor look, LiDAR roof, street side; roofing tinted by the photo). render/ is imported, never
// changed. Lazy (SiteLayer loads this chunk only in photo mode with a lot), and each part replaces SiteLayer's own
// stand-in (lawn ground, ball trees, grey massing) only once it is there; unmounting puts the stand-ins back.
import { useEffect, useMemo, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { LotRecord } from '../../../lib/lot/types';
import { loadedLots } from '../../../lib/lot/load';
import { footprintsOf, neighbourBuildings, type Footprint } from '../../render/buildings';
import { makeFrame, mosaicUV, stitchAerial, type Mosaic } from '../../render/ground';
import { buildHouses, disposeHouses, useHouseData } from '../../render/houses';
import { houseGlassMaterial, houseRoofMaterial, houseTrimMaterial, houseWallMaterial } from '../../render/houseLook';
import { photoLook } from '../../render/winterGround';
import { barkMaterial, N_VARIANTS, TreeField, type TreeInstance } from '../../render/treeMesh';
import { useDesign } from '../store';
import { geoAxes } from './frame';
import type { SiteDoc } from './model';

type Ground = (x: number, y: number) => number;
type Axes = ReturnType<typeof geoAxes>;

const hash = (x: number, y: number) => {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/** The ground mesh SiteLayer built (named 'site:ground'), and its plan extent. */
function groundMesh(context: THREE.Object3D): THREE.Mesh | null {
  const m = context.getObjectByName('site:ground') as THREE.Mesh | undefined;
  return m?.isMesh ? m : null;
}

/** lon/lat box [w, s, e, n] of a plan rectangle. */
function lonLatBox(ax: Axes, lon0: number, lat0: number, b: THREE.Box3): [number, number, number, number] {
  const f = makeFrame(lon0, lat0);
  const cs = [
    [b.min.x, b.min.z], [b.max.x, b.min.z], [b.max.x, b.max.z], [b.min.x, b.max.z],
  ].map(([x, y]) => f.toLonLat(ax.toEN({ x, y })));
  return [Math.min(...cs.map((c) => c[0])), Math.min(...cs.map((c) => c[1])), Math.max(...cs.map((c) => c[0])), Math.max(...cs.map((c) => c[1]))];
}

/** The deepest zoom (≤ 20) whose photo of the box stays within about 16 x 16 tiles. */
function zoomFor(box: [number, number, number, number]) {
  for (let z = 20; z > 15; z--) {
    const n = 2 ** z;
    const tx = ((box[2] - box[0]) / 360) * n;
    const latR = (l: number) => Math.log(Math.tan(Math.PI / 4 + (l * Math.PI) / 360));
    const ty = ((latR(box[3]) - latR(box[1])) / (2 * Math.PI)) * n;
    if (Math.max(tx, ty) <= 16) return z;
  }
  return 16;
}

// ------------------------------------------------------------------ the aerial photo on the ground

function useAerial(context: THREE.Object3D, site: SiteDoc, ax: Axes, invalidate: () => void): Mosaic | null {
  const [mosaic, setMosaic] = useState<Mosaic | null>(null);
  const geo = site.geo!;
  useEffect(() => {
    const mesh = groundMesh(context);
    if (!mesh) return;
    const g = mesh.geometry;
    g.computeBoundingBox();
    const box = lonLatBox(ax, geo.center[0], geo.center[1], g.boundingBox!);
    const z = zoomFor(box);
    const f = makeFrame(geo.center[0], geo.center[1]);
    const oldUv = g.getAttribute('uv');
    const oldMat = mesh.material;
    const pos = g.getAttribute('position');
    // Plan → lon/lat once per vertex; the photo's UVs follow from them for whatever mosaic arrives.
    const lonlat = new Float64Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      const ll = f.toLonLat(ax.toEN({ x: pos.getX(i), y: pos.getZ(i) }));
      lonlat[i * 2] = ll[0];
      lonlat[i * 2 + 1] = ll[1];
    }
    // The lot view's own photo look (unlit: the photo has its light; the de-purple fix of its shadows), the ground
    // round the lot a little dimmer so the lot reads; the live sun's shade laid over it by a shadow-only copy.
    const lookIn = photoLook('#8d8f80', false), lookOut = photoLook('#8d8f80', false);
    const inside = lookIn.material, outside = lookOut.material;
    const shade = new THREE.ShadowMaterial({ color: '#1d2433', opacity: 0.38, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    const shadeMesh = new THREE.Mesh(g, shade);
    shadeMesh.receiveShadow = true;
    shadeMesh.renderOrder = 1;
    shadeMesh.userData.tag = { kind: 'helper' };
    shadeMesh.raycast = () => undefined;
    let tex: THREE.CanvasTexture | null = null;
    let laid = '';
    const ctl = new AbortController();
    const show = (m: Mosaic) => {
      if (ctl.signal.aborted) return;
      if (!tex || tex.image !== m.canvas) {
        tex?.dispose();
        tex = new THREE.CanvasTexture(m.canvas as HTMLCanvasElement);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        inside.map = outside.map = tex;
        inside.color.set('#ffffff');
        outside.color.set('#d4d4cf');
        inside.needsUpdate = outside.needsUpdate = true;
      } else tex.needsUpdate = true;
      const key = `${m.z}/${m.x0}/${m.y0}/${m.nx}/${m.ny}`;
      if (key !== laid) {
        laid = key;
        const uv = new Float32Array(pos.count * 2);
        for (let i = 0; i < pos.count; i++) uv.set(mosaicUV(m, lonlat[i * 2], lonlat[i * 2 + 1]), i * 2);
        g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      }
      mesh.material = [inside, outside];
      if (!shadeMesh.parent) mesh.add(shadeMesh);
      if (import.meta.env.DEV) (window as { __siteAerial?: unknown }).__siteAerial = { z: m.z, nx: m.nx, ny: m.ny, final: m.final, sources: [...m.sources], missing: m.missing };
      setMosaic(m);
      invalidate();
    };
    stitchAerial(box, z, { signal: ctl.signal, onProgress: show }).then(show, () => undefined);
    return () => {
      ctl.abort();
      if (oldUv) g.setAttribute('uv', oldUv);
      mesh.material = oldMat;
      mesh.remove(shadeMesh);
      tex?.dispose();
      lookIn.dispose();
      lookOut.dispose();
      shade.dispose();
      setMosaic(null);
      invalidate();
    };
  }, [context, geo.center[0], geo.center[1], geo.bearingX, geo.w, geo.d]); // eslint-disable-line react-hooks/exhaustive-deps
  return mosaic;
}

/** sRGB colour of the photo at an east/north point (0..1), for the roofs' tint; null off the photo. */
function photoSampler(m: Mosaic | null, lon0: number, lat0: number) {
  if (!m?.final) return null;
  const c = m.canvas as HTMLCanvasElement;
  let data: Uint8ClampedArray;
  try {
    data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  } catch {
    return null;
  }
  const f = makeFrame(lon0, lat0);
  return (x: number, y: number): [number, number, number] | null => {
    const [u, v] = mosaicUV(m, ...f.toLonLat([x, y]));
    const px = Math.floor(u * c.width), py = Math.floor((1 - v) * c.height);
    if (px < 0 || py < 0 || px >= c.width || py >= c.height) return null;
    const i = (py * c.width + px) * 4;
    return [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255];
  };
}

/** Where the houses open up so the cottage stays in sight: a cylinder from the eye to the cottage (world space). */
interface SeeThrough {
  seeEye: { value: THREE.Vector3 };
  seeDir: { value: THREE.Vector3 };
  seeLen: { value: number };
  seeR: { value: number };
}
const seeThroughUniforms = (): SeeThrough => ({ seeEye: { value: new THREE.Vector3() }, seeDir: { value: new THREE.Vector3(0, -1, 0) }, seeLen: { value: 0 }, seeR: { value: 0 } });

/** A house material that leaves out what stands between the eye and the cottage (so a neighbour never hides it). */
function seeThrough<M extends THREE.Material>(m: M, u: SeeThrough): M {
  const prev = m.onBeforeCompile.bind(m);
  const prevKey = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (sh, r) => {
    prev(sh, r);
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSee;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSee = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSee;\nuniform vec3 seeEye;\nuniform vec3 seeDir;\nuniform float seeLen;\nuniform float seeR;')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
  {
    vec3 q = vSee - seeEye;
    float t = dot(q, seeDir);
    if (t > 0.0 && t < seeLen && length(q - seeDir * t) < seeR) discard;
  }`,
      );
  };
  m.customProgramCacheKey = () => `${prevKey()}-see`;
  return m;
}

/** Hide (or show again) the stand-ins SiteLayer drew, by tag id. */
function standIns(context: THREE.Object3D, test: (id: string) => boolean, visible: boolean) {
  context.traverse((o) => {
    const id = (o.userData.tag as { id?: unknown } | undefined)?.id;
    if (typeof id === 'string' && test(id)) o.visible = visible;
  });
}

// ------------------------------------------------------------------ the layer

export function SiteReal({ context, site, ground, record }: { context: THREE.Object3D; site: SiteDoc; ground: Ground; record: LotRecord }) {
  const invalidate = useThree((s) => s.invalidate);
  const geo = site.geo!;
  const ax = useMemo(() => geoAxes(geo), [geo.bearingX, geo.w, geo.d]); // eslint-disable-line react-hooks/exhaustive-deps
  const frame = useMemo(() => makeFrame(geo.center[0], geo.center[1]), [geo.center[0], geo.center[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  const root = useMemo(() => {
    const g = new THREE.Group();
    g.name = 'site:real';
    g.matrixAutoUpdate = false;
    return g;
  }, []);
  useEffect(() => {
    root.matrix.fromArray(ax.matrix);
    root.matrixWorldNeedsUpdate = true;
    invalidate();
  }, [root, ax, invalidate]);
  // Ground height at an east/north point (scene Y).
  const groundEN = useMemo(() => (e: number, n: number) => {
    const p = ax.toPlan(e, n);
    return ground(p.x, p.y);
  }, [ax, ground]);

  const mosaic = useAerial(context, site, ax, invalidate);

  // ---- trees: the lot's trees (SiteDoc.trees, from render/trees) as leaf-off trees
  const bark = useMemo(barkMaterial, []);
  useEffect(() => () => bark.dispose(), [bark]);
  const field = useMemo(() => {
    const ts = site.trees ?? [];
    if (!ts.length) return null;
    const inst: TreeInstance[] = ts.map((t) => {
      const [e, n] = ax.toEN(t);
      const h = hash(t.x, t.y);
      return { x: e, y: n, z: ground(t.x, t.y) - 0.05, height: Math.max(3, t.h), crownR: Math.max(1, t.r), variant: Math.floor(h * N_VARIANTS * 7) % N_VARIANTS, rot: h * Math.PI * 2 };
    });
    const f = new TreeField(inst, bark, 0);
    f.group.traverse((o) => {
      o.userData.tag = { kind: 'helper' };
      o.raycast = () => undefined;
    });
    return f;
  }, [site.trees, ax, ground, bark]);
  useEffect(() => {
    if (!field) return;
    root.add(field.group);
    standIns(context, (id) => id === 'site:trees' || id === 'site:trees:trunks', false);
    invalidate();
    return () => {
      root.remove(field.group);
      field.dispose();
      standIns(context, (id) => id === 'site:trees' || id === 'site:trees:trunks', true);
    };
  }, [field, root, context, invalidate]);
  // Each frame: the trees take the level of detail their distance asks for. An orthographic camera stands far back
  // whatever it shows, so its eye is put where a 40° lens would stand to show the same height.
  const eye = useMemo(() => ({ p: new THREE.Vector3(), d: new THREE.Vector3(), inv: new THREE.Matrix4(), mid: new THREE.Vector3() }), []);
  useFrame(({ camera }) => {
    if (!field) return;
    eye.p.copy(camera.position);
    const o = camera as THREE.OrthographicCamera;
    if (o.isOrthographicCamera) {
      camera.getWorldDirection(eye.d);
      eye.mid.set(geo.w / 2, 0, geo.d / 2);
      const t = eye.mid.sub(camera.position).dot(eye.d);
      const viewH = (o.top - o.bottom) / o.zoom;
      eye.p.addScaledVector(eye.d, t - viewH / (2 * Math.tan((20 * Math.PI) / 180)));
    }
    eye.inv.copy(root.matrix).invert();
    eye.p.applyMatrix4(eye.inv);
    if (field.update([eye.p.x, eye.p.y, eye.p.z])) invalidate();
  });

  // ---- houses: the lot's buildings and the neighbours' near the yard, generated
  const reach = useMemo(() => {
    const lot = site.lot ?? [];
    return lot.reduce((m, p) => Math.max(m, Math.hypot(...ax.toEN(p))), 20) + 40;
  }, [site.lot, ax]);
  const fps = useMemo<Footprint[]>(() => {
    const own = footprintsOf(record.buildings ?? [], frame, Infinity, `${record.lot.id}/`);
    // Neighbours whose whole outline stands on the drawn ground (none hanging over its edge).
    const gm = groundMesh(context);
    gm?.geometry.computeBoundingBox();
    const gb = gm?.geometry.boundingBox;
    const onGround = (fp: Footprint) =>
      !!gb && fp.rings[0].every(([e, n]) => {
        const p = ax.toPlan(e, n);
        return p.x > gb.min.x + 1 && p.x < gb.max.x - 1 && p.y > gb.min.z + 1 && p.y < gb.max.z - 1;
      });
    const near = neighbourBuildings(loadedLots(), record.lot.id, frame, reach).filter(onGround);
    return [...own, ...near];
  }, [record, frame, reach, context, ax]);
  const data = useHouseData(record, fps, frame);
  const sample = useMemo(() => photoSampler(mosaic?.final ? mosaic : null, geo.center[0], geo.center[1]), [mosaic?.final, mosaic?.canvas]); // eslint-disable-line react-hooks/exhaustive-deps
  const houses = useMemo(() => (fps.length ? buildHouses(fps, data, groundEN, sample, 60) : null), [fps, data, groundEN, sample]);
  const see = useMemo(seeThroughUniforms, []);
  const mats = useMemo(
    () => ({ wall: seeThrough(houseWallMaterial(), see), roof: seeThrough(houseRoofMaterial(), see), trim: seeThrough(houseTrimMaterial(), see), glass: seeThrough(houseGlassMaterial(), see) }),
    [see],
  );
  // Each frame: the sight line from the eye to the cottage's middle (an orthographic camera's rays are parallel:
  // the eye stands far back along them), as wide as the cottage and a margin.
  const sight = useMemo(() => ({ c: new THREE.Vector3(), d: new THREE.Vector3() }), []);
  useFrame(({ camera }) => {
    const doc = useDesign.getState().doc;
    const fpd = doc.footprint;
    sight.c.set(fpd.w / 2, (fpd.ceiling * Math.max(1, fpd.stories)) / 2, fpd.d / 2);
    const r = Math.hypot(fpd.w, fpd.d) / 2 + 1.5;
    if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
      camera.getWorldDirection(sight.d);
      see.seeEye.value.copy(sight.c).addScaledVector(sight.d, -1000);
      see.seeDir.value.copy(sight.d);
      see.seeLen.value = 1000 - r;
    } else {
      sight.d.copy(sight.c).sub(camera.position);
      const L = sight.d.length();
      see.seeEye.value.copy(camera.position);
      see.seeDir.value.copy(sight.d.normalize());
      see.seeLen.value = Math.max(0, L - r);
    }
    see.seeR.value = r;
  });
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);
  useEffect(() => {
    if (!houses) return;
    const g = new THREE.Group();
    g.name = 'site:houses';
    const add = (geom: THREE.BufferGeometry, m: THREE.Material, tag: Record<string, unknown>, cast = true) => {
      const me = new THREE.Mesh(geom, m);
      me.castShadow = cast;
      me.receiveShadow = true;
      me.userData.tag = tag;
      me.raycast = () => undefined;
      g.add(me);
    };
    add(houses.geo.walls, mats.wall, { kind: 'helper', id: 'site:house:walls' });
    add(houses.geo.roofs, mats.roof, { kind: 'helper', id: 'site:house:roofs' });
    add(houses.geo.trim, mats.trim, { kind: 'helper', id: 'site:house:trim' });
    add(houses.geo.glass, mats.glass, { kind: 'helper', id: 'site:house:glass' }, false);
    root.add(g);
    const massing = (id: string) => id.startsWith('site:bld:') || id.startsWith('site:roof:');
    standIns(context, massing, false);
    invalidate();
    return () => {
      root.remove(g);
      disposeHouses(houses);
      standIns(context, massing, true);
    };
  }, [houses, mats, root, context, invalidate]);

  return <primitive object={root} />;
}

export default SiteReal;
