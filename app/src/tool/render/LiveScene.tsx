// The live 3D scene of the full-screen view (react-three-fiber). Lit like the Cycles stills: a sun of view.json's
// direction and strength with a 4096 shadow map (2048 on small screens), the sky map as the environment, Khronos
// PBR Neutral tone mapping after N8AO ambient occlusion and 4x multisampling. The aerial photo is drawn as flown
// (unlit: it carries its own light) with the live sun's shadows laid over it. Drawn on demand only: the frame loop
// sleeps until the camera, the sun or the data change. The shadow map is redrawn only when the sun or the scene
// changes.
// The stills' trees (renders/<lot>.trees.json) stand instanced in two levels of detail; they shade the buildings and
// the cottage but not the photo, which already shows their winter shadows: the photo's shade layer reads a second,
// unlit copy of the sun whose shadow map leaves the trees out (they live on their own layer). The photo has the
// stills' de-purple, and the lot and a 15 m band around it the stills' winter ground (winterGround.ts).
//
// Plan metres (x east, y north, z up) inside one group turned to three.js axes (+Y up, north -Z).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { AdaptiveDpr, OrbitControls } from '@react-three/drei';
import { EffectComposer, N8AO, ToneMapping } from '@react-three/postprocessing';
import { BlendFunction, Effect, ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import type { OrbitControls as OrbitImpl } from 'three/examples/jsm/controls/OrbitControls.js';
import type { SiteData } from '../siteLayers';
import { SITE_FIT, SITE_MISS } from '../siteLayers';
import { gridMesh, INNER_HALF, INNER_STEP, mosaicUV, OUTER_HALF, OUTER_STEP, SKIRT, type Frame, type Mosaic, type P2 } from './ground';
import { buildingGeometry } from './buildings';
import { facadeMaterial, roofingMaterial } from './buildingLook';
import { DEFAULT_VIEW, defaultCamera, minAreaRect, type CameraPose, type ViewSpec } from './camera';
import { groundFn, lotPoints, mainBuilding, unitCorners, useLotScene, type LotScene } from './sceneData';
import { buildCottage } from './cottageKit';
import { eaveFt } from '../cottage';
import { averageTexture, bandMask, photoLook } from './winterGround';
import { dropInSight, placeTrees, sightTargets } from './trees';
import { barkMaterial, TreeField } from './treeMesh';
import type { LotRecord } from '../../lib/lot/types';

export const SKY_URL = `${import.meta.env.BASE_URL}render/sky_env.hdr`;
/** The horizon haze of the sky map (linear), used for the fog and the sky under the horizon. */
const HAZE = new THREE.Color(0.8, 0.79, 0.76);
const FOG_NEAR = 220;
const FOG_FAR = OUTER_HALF + 60;

/** Plan (x east, y north, z up) to three.js (x east, y up, z south). */
export const toThree = (p: readonly number[]): [number, number, number] => [p[0], p[2], -p[1]];

export interface LiveProps {
  record: LotRecord;
  unit: SiteData['unit'];
  /** Unit vector toward the sun (three.js axes) and its strength; null: view.json's sun. */
  sun: { dir: [number, number, number]; intensity: number } | null;
  /** Bump to put the camera back to the default view. */
  reset: number;
  small: boolean;
  /** What has loaded, and the credits for what is shown. */
  onStatus?: (s: LiveStatus) => void;
}

export interface LiveStatus {
  photo: boolean;
  ground: boolean;
  credits: string[];
  view: ViewSpec | null;
}

type WorldProps = Omit<LiveProps, 'sun' | 'onStatus'> & { scene: LotScene; sun: { dir: [number, number, number]; intensity: number } };

// ------------------------------------------------------------------ grade

// Before the tone map (linear light): sunlit walls and bright ground a little brighter, mid-tones and shadows left
// alone, and a touch more colour (the aerial photo reads a little flat next to the Cycles stills).
const LIFT = /* glsl */ `
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  float l = dot(inputColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  float k = 0.16 * smoothstep(0.2, 0.45, l) * (1.0 - smoothstep(0.6, 0.85, l));
  vec3 c = max(mix(vec3(l), inputColor.rgb, 1.1), 0.0);
  outputColor = vec4(c * (1.0 + k), inputColor.a);
}`;

class LiftEffect extends Effect {
  constructor() {
    super('LiftEffect', LIFT, { blendFunction: BlendFunction.NORMAL });
  }
}

// ------------------------------------------------------------------ sky

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;
// The sky map above the horizon, melting into the haze toward it and below it (the map's own ground is dark).
const SKY_FRAG = /* glsl */ `
uniform sampler2D map;
uniform vec3 haze;
uniform float strength;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
  vec3 sky = texture2D(map, vec2(uv.x, max(uv.y, 0.505))).rgb * strength;
  float t = smoothstep(-0.02, 0.22, d.y);
  gl_FragColor = vec4(mix(haze, sky, t), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function Sky({ tex, strength }: { tex: THREE.Texture | null; strength: number }) {
  const mat = useMemo(
    () => new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: { map: { value: null }, haze: { value: HAZE.clone() }, strength: { value: 1 } }, side: THREE.BackSide, depthWrite: false, fog: false }),
    [],
  );
  useEffect(() => {
    mat.uniforms.map.value = tex;
    mat.uniforms.strength.value = strength;
    mat.needsUpdate = true;
  }, [mat, tex, strength]);
  if (!tex) return null;
  return (
    <mesh material={mat} renderOrder={-1} frustumCulled={false}>
      <sphereGeometry args={[5000, 48, 24]} />
    </mesh>
  );
}

/** The sky map as the scene's environment (PMREM), and its texture for the sky dome. */
function useSkyMap(onReady: (t: THREE.Texture) => void) {
  const { gl, scene, invalidate } = useThree();
  useEffect(() => {
    let alive = true;
    let env: THREE.WebGLRenderTarget | null = null;
    new HDRLoader().load(
      SKY_URL,
      (tex) => {
        if (!alive) return tex.dispose();
        tex.mapping = THREE.EquirectangularReflectionMapping;
        const pm = new THREE.PMREMGenerator(gl);
        env = pm.fromEquirectangular(tex);
        pm.dispose();
        scene.environment = env.texture;
        scene.environmentIntensity = 1;
        tex.mapping = THREE.UVMapping;
        tex.wrapS = THREE.RepeatWrapping;
        onReady(tex);
        gl.shadowMap.needsUpdate = true;
        invalidate();
      },
      undefined,
      () => undefined,
    );
    return () => {
      alive = false;
      scene.environment = null;
      env?.dispose();
    };
  }, [gl, scene, invalidate]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ------------------------------------------------------------------ ground and buildings

function canvasTexture(m: Mosaic | null, gl: THREE.WebGLRenderer): THREE.Texture | null {
  if (!m) return null;
  const t = new THREE.CanvasTexture(m.canvas as HTMLCanvasElement);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(16, gl.capabilities.getMaxAnisotropy());
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** sRGB colour of the photo at a plan point (0..1), or null off the mosaic. */
function photoSampler(m: Mosaic | null, f: Frame): ((x: number, y: number) => [number, number, number] | null) | null {
  if (!m) return null;
  const c = m.canvas as HTMLCanvasElement;
  let data: Uint8ClampedArray;
  try {
    data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  } catch {
    return null;
  }
  return (x, y) => {
    const [u, v] = mosaicUV(m, ...f.toLonLat([x, y]));
    const px = Math.floor(u * c.width), py = Math.floor((1 - v) * c.height);
    if (px < 0 || py < 0 || px >= c.width || py >= c.height) return null;
    const i = (py * c.width + px) * 4;
    return [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255];
  };
}

function gridGeometry(g: ReturnType<typeof gridMesh>, m: Mosaic | null): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
  const uv = new Float32Array((g.lonlat.length / 2) * 2);
  if (m) for (let i = 0; i < g.lonlat.length / 2; i++) uv.set(mosaicUV(m, g.lonlat[i * 2], g.lonlat[i * 2 + 1]), i * 2);
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(g.indices, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** The live sun's shadows over the photo: a second copy of a surface drawing only the shade. */
// Multiplies what is under it (the photo) by SHADE where the live sun is blocked, and leaves it untouched elsewhere:
// shade on a sunlit surface keeps only the sky's light, about 40 % in the red to 50 % in the blue on a clear day.
// (A normal blend toward a dark colour would also lift the photo's own dark areas into a translucent grey.)
const SHADE = new THREE.Color(0.42, 0.45, 0.52);

/** Layer of the trees: drawn by the camera and the sun, left out of the ground's sun (GROUND_SUN_LAYER). */
const TREE_LAYER = 3;
/** The ground's sun draws layers 0 and this one: everything but the trees. */
const GROUND_SUN_LAYER = 2;

// The ground's shade reads only the second sun's shadow (directionalShadowMap[1]: the shadow-casting lights come
// first, in scene order, and the ground's sun is the second): the same sun without the trees.
const shadeMaterial = () => {
  const m = new THREE.ShadowMaterial({ color: SHADE, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  m.blending = THREE.MultiplyBlending;
  m.premultipliedAlpha = true;
  m.fog = false;
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <shadowmask_pars_fragment>',
        `#include <shadowmask_pars_fragment>
float groundShadowMask() {
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
  DirectionalLightShadow gl1 = directionalLightShadows[ 1 ];
  return receiveShadow ? getShadow( directionalShadowMap[ 1 ], gl1.shadowMapSize, gl1.shadowIntensity, gl1.shadowBias, gl1.shadowRadius, vDirectionalShadowCoord[ 1 ] ) : 1.0;
#else
  return getShadowMask();
#endif
}`,
      )
      .replace('gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );', 'gl_FragColor = vec4( mix( vec3( 1.0 ), color, ( 1.0 - groundShadowMask() ) * opacity ), 1.0 );')
      .replace('#include <tonemapping_fragment>', '')
      .replace('#include <colorspace_fragment>', '')
      .replace('#include <premultiplied_alpha_fragment>', '');
  };
  m.customProgramCacheKey = () => 'bh-shade-multiply-ground-sun';
  return m;
};

/** `light`: the live sun's strength against the default one (1); the photo dims toward dusk with it. `winter`: the
 * lot band and the photo's box mean for the winter ground (inner photo only). */
function Photo({ geo, tex, fallback, cast, light = 1, winter }: { geo: THREE.BufferGeometry; tex: THREE.Texture | null; fallback: string; cast?: boolean; light?: number; winter?: { band: ReturnType<typeof bandMask>; avg: THREE.Texture | null } }) {
  const look = useMemo(() => photoLook(fallback, !!winter), [fallback, !!winter]); // eslint-disable-line react-hooks/exhaustive-deps
  const mat = look.material;
  const shade = useMemo(shadeMaterial, []);
  useEffect(() => {
    mat.map = tex;
    mat.color.set(tex ? '#ffffff' : fallback).multiplyScalar(0.4 + 0.6 * Math.min(1, light));
    mat.needsUpdate = true;
  }, [mat, tex, fallback, light]);
  useEffect(() => look.setWinter(winter?.band ?? null, winter?.avg ?? null), [look, winter?.band, winter?.avg]);
  useEffect(() => () => void (look.dispose(), shade.dispose()), [look, shade]);
  return (
    <>
      <mesh geometry={geo} material={mat} castShadow={cast} />
      <mesh geometry={geo} material={shade} receiveShadow renderOrder={1} />
    </>
  );
}

// ------------------------------------------------------------------ trees

/** The stills' trees, instanced; each frame they take the level of detail their distance from the camera asks. */
function Trees({ field }: { field: TreeField }) {
  const { invalidate } = useThree();
  const eye = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }) => {
    eye.copy(camera.position);
    // three.js (x, y up, z south) to plan (x, y north, z up)
    if (field.update([eye.x, -eye.z, eye.y])) invalidate();
  });
  return <primitive object={field.group} />;
}

// ------------------------------------------------------------------ the lot line

/** A thin light ribbon along the lot line, following the ground (as the stills' lot_line). */
function LotLine({ rings, ground }: { rings: P2[][]; ground: (x: number, y: number) => number }) {
  const geo = useMemo(() => {
    const pos: number[] = [];
    const width = 0.12, lift = 0.04;
    for (const ring0 of rings) {
      let ring = ring0;
      const area = ring.reduce((s, p, i) => s + p[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * p[1], 0);
      if (area < 0) ring = [...ring].reverse();
      const pts: P2[] = [];
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        const k = Math.max(1, Math.floor(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.4));
        for (let j = 0; j < k; j++) pts.push([p[0] + ((q[0] - p[0]) * j) / k, p[1] + ((q[1] - p[1]) * j) / k]);
      }
      const side: [number, number, number][][] = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
        const n1 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, n2 = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1;
        const d1 = [(b[0] - a[0]) / n1, (b[1] - a[1]) / n1], d2 = [(c[0] - b[0]) / n2, (c[1] - b[1]) / n2];
        let t = [d1[0] + d2[0], d1[1] + d2[1]];
        const tl = Math.hypot(t[0], t[1]);
        t = tl > 1e-6 ? [t[0] / tl, t[1] / tl] : d1;
        const nrm = [t[1], -t[0]];
        const off = width / 2 / Math.max(0.35, nrm[0] * d1[1] - nrm[1] * d1[0]);
        side.push([-1, 1].map((sg) => {
          const x = b[0] + nrm[0] * off * sg, y = b[1] + nrm[1] * off * sg;
          return [x, y, ground(x, y) + lift] as [number, number, number];
        }));
      }
      for (let i = 0; i < side.length; i++) {
        const j = (i + 1) % side.length;
        const [a0, a1] = side[i], [b0, b1] = side[j];
        pos.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return g;
  }, [rings, ground]);
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(1.02, 1.02, 1.0), transparent: true, opacity: 0.68, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), []);
  useEffect(() => () => void (geo.dispose(), mat.dispose()), [geo, mat]);
  return <mesh geometry={geo} material={mat} renderOrder={3} />;
}

// ------------------------------------------------------------------ the fit ring

const RING_VERT = /* glsl */ `
varying vec2 vR;
attribute vec2 rect;
#include <fog_pars_vertex>
void main() {
  vR = rect;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
// A soft glow just outside the rectangle (half sizes in metres), fading out over about a metre and a half.
const RING_FRAG = /* glsl */ `
uniform vec3 color;
uniform vec2 halfSize;
uniform float strength;
varying vec2 vR;
#include <fog_pars_fragment>
void main() {
  vec2 q = abs(vR) - halfSize;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  float a = d < 0.0 ? 0.0 : exp(-pow(d / 0.75, 2.0)) * 0.55 + smoothstep(0.12, 0.0, abs(d - 0.05)) * 0.35;
  gl_FragColor = vec4(color, a * strength);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

function FitRing({ corners, fits, ground }: { corners: P2[]; fits: boolean; ground: (x: number, y: number) => number }) {
  const { geo, mat } = useMemo(() => {
    const r = minAreaRect(corners);
    const u = r.long, v: P2 = [-u[1], u[0]];
    const hl = r.length / 2, hw = r.width / 2, pad = 2.2;
    const n = 28;
    const pos: number[] = [], rect: number[] = [], idx: number[] = [];
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= n; i++) {
        const s = -hl - pad + ((2 * (hl + pad)) * i) / n, t = -hw - pad + ((2 * (hw + pad)) * j) / n;
        const x = r.center[0] + u[0] * s + v[0] * t, y = r.center[1] + u[1] * s + v[1] * t;
        pos.push(x, y, ground(x, y) + 0.06);
        rect.push(s, t);
      }
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const a = j * (n + 1) + i;
        idx.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('rect', new THREE.Float32BufferAttribute(rect, 2));
    geo.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      vertexShader: RING_VERT,
      fragmentShader: RING_FRAG,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), color: { value: new THREE.Color() }, halfSize: { value: new THREE.Vector2(hl, hw) }, strength: { value: 1 } },
      transparent: true,
      depthWrite: false,
      fog: true,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -8,
    });
    return { geo, mat };
  }, [corners, ground]);
  useEffect(() => void mat.uniforms.color.value.set(fits ? SITE_FIT : SITE_MISS).convertSRGBToLinear(), [mat, fits]);
  useEffect(() => () => void (geo.dispose(), mat.dispose()), [geo, mat]);
  return <mesh geometry={geo} material={mat} renderOrder={2} />;
}

// ------------------------------------------------------------------ the world

function World({ record, unit, scene, sun, reset, small }: WorldProps) {
  const { gl, camera, invalidate, size } = useThree();
  const controls = useRef<OrbitImpl | null>(null);
  const light = useRef<THREE.DirectionalLight>(null);
  const groundSun = useRef<THREE.DirectionalLight>(null);
  const [skyTex, setSkyTex] = useState<THREE.Texture | null>(null);
  useSkyMap(setSkyTex);
  const { frame, heights, inner, outer } = scene;

  // Ground: heights above the datum, the ground under the cottage's highest corner (as cottageMesh), or the lot's
  // middle without a cottage.
  const corners = useMemo(() => unitCorners(unit?.ring, frame), [unit, frame]);
  const ground = useMemo(() => {
    const raw = groundFn(frame, heights, NaN);
    const at = corners.length ? corners : [[0, 0] as P2];
    const hs = at.map((p) => raw(p[0], p[1])).filter(Number.isFinite);
    const ref = hs.length ? Math.max(...hs) : 0;
    const f = (x: number, y: number) => {
      const h = raw(x, y);
      return Number.isFinite(h) ? h - ref : 0;
    };
    return { at: f, drop: hs.length ? Math.max(...hs) - Math.min(...hs) : 0 };
  }, [frame, heights, corners]);

  const innerTex = useMemo(() => canvasTexture(inner, gl), [inner, gl]);
  const outerTex = useMemo(() => canvasTexture(outer, gl), [outer, gl]);
  useEffect(() => () => innerTex?.dispose(), [innerTex]);
  useEffect(() => () => outerTex?.dispose(), [outerTex]);

  const innerGeo = useMemo(() => gridGeometry(gridMesh(frame, INNER_HALF, INNER_STEP, ground.at, 0, SKIRT), inner), [frame, ground, inner]);
  const outerGeo = useMemo(() => gridGeometry(gridMesh(frame, OUTER_HALF, OUTER_STEP, (x, y) => ground.at(x, y) - 0.05, INNER_HALF), outer), [frame, ground, outer]);
  useEffect(() => () => innerGeo.dispose(), [innerGeo]);
  useEffect(() => () => outerGeo.dispose(), [outerGeo]);

  const lotRings = useMemo(() => {
    const g = record.lot.polygon;
    const rings = (g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => p[0])) as number[][][];
    return rings.map((r) => r.slice(0, r.length > 1 ? -1 : undefined).map((p) => frame.toLocal(p)));
  }, [record, frame]);
  // The winter ground: the lot band and the inner photo's box mean.
  const band = useMemo(() => bandMask(lotRings), [lotRings]);
  const avgTex = useMemo(() => (inner ? averageTexture(inner.canvas) : null), [inner]);
  useEffect(() => () => avgTex?.dispose(), [avgTex]);
  const winter = useMemo(() => ({ band, avg: avgTex }), [band, avgTex]);
  // Roof colours from the photo (the stills' roofColour): the inner mosaic read once.
  const sample = useMemo(() => photoSampler(inner, frame), [inner, frame]);
  const blds = useMemo(() => buildingGeometry([...scene.own, ...scene.neighbours], ground.at, undefined, { sample }), [scene.own, scene.neighbours, ground, sample]);
  useEffect(() => () => void (blds.walls.dispose(), blds.roofs.dispose()), [blds]);
  const wallMat = useMemo(facadeMaterial, []);
  const roofMat = useMemo(roofingMaterial, []);


  // Default camera (view.json), and back to it on reset. The main building, whole, stays in view.
  const keep = useMemo(() => {
    const mb = mainBuilding(record, frame);
    if (!mb) return { main: null, pts: [] as [number, number, number][] };
    const low = Math.min(...mb.ring.map(([x, y]) => ground.at(x, y)));
    return { main: mb.centroid, pts: mb.ring.map(([x, y]) => [x, y, low + mb.heightM] as [number, number, number]) };
  }, [record, frame, ground]);
  const pose = useMemo<CameraPose | null>(() => {
    if (!scene.view) return null;
    return defaultCamera(scene.view, lotPoints(record, frame), corners, ([x, y]) => ground.at(x, y), size.width / Math.max(1, size.height), { main: keep.main, sunDir: scene.view.sun.dir, keep: keep.pts });
  }, [scene.view, record, frame, corners, ground, keep, size.width, size.height]);
  // The cottage's door faces the default camera's side.
  const facing = useMemo<[number, number] | null>(() => (pose ? [pose.eye[0] - pose.target[0], pose.eye[1] - pose.target[1]] : null), [pose]);
  const facingKey = facing ? Math.round(Math.atan2(facing[1], facing[0]) * 8) : null;
  const cottage = useMemo(() => {
    if (!unit || !scene.kitDone || !scene.view) return null;
    // Each corner's ground below the highest: the walk-out on a slope.
    const cornerDrop = corners.length === 4 ? corners.map(([x, y]) => -ground.at(x, y)) : null;
    return buildCottage({ unit, drop: ground.drop, kit: scene.kit, facing, cornerDrop });
  }, [unit, ground, corners, scene.kit, scene.kitDone, scene.view, facingKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const cottagePos = useMemo(() => (cottage ? frame.toLocal(cottage.origin) : null), [cottage, frame]);
  useEffect(() => () => cottage?.dispose(), [cottage]);

  // Trees: on the ground, then the stills' camera rule against the default camera (cottage and main house in sight).
  const barkMat = useMemo(barkMaterial, []);
  useEffect(() => () => barkMat.dispose(), [barkMat]);
  const field = useMemo(() => {
    if (!scene.trees.length || !pose) return null;
    const placed = placeTrees(scene.trees, frame.toLocal, ground.at);
    const mb = mainBuilding(record, frame);
    const hFt = unit?.heightFt ?? 15;
    const targets = sightTargets(
      corners.length === 4 ? { corners, base: 0, eave: eaveFt(hFt, unit?.stories ?? 1) * 0.3048, ridge: hFt * 0.3048 } : null,
      mb ? { ring: mb.ring, base: Math.min(...mb.ring.map(([x, y]) => ground.at(x, y))), height: mb.heightM } : null,
    );
    const kept = dropInSight(placed, pose.eye, targets);
    const f = new TreeField(kept, barkMat, TREE_LAYER);
    f.update(pose.eye);
    return f;
  }, [scene.trees, pose, frame, ground, record, unit, corners, barkMat]);
  useEffect(() => () => field?.dispose(), [field]);
  const placed = useRef<string>('');
  const userMoved = useRef(false);
  useEffect(() => {
    if (!pose) return;
    // A lot or a reset frames the view; a new ground or a resize only before the user has moved it.
    const key = `${record.lot.id}:${reset}`;
    if (placed.current === key && userMoved.current) return;
    placed.current = key;
    userMoved.current = false;
    const cam = camera as THREE.PerspectiveCamera;
    cam.fov = pose.vFovDeg;
    cam.near = 0.5;
    cam.far = 12000;
    cam.position.set(...toThree(pose.eye));
    cam.updateProjectionMatrix();
    const c = controls.current;
    if (c) {
      c.target.set(...toThree(pose.target));
      c.minDistance = 6;
      c.maxDistance = Math.max(200, pose.distance * 3.5);
      c.update();
    } else cam.lookAt(...toThree(pose.target));
    invalidate();
  }, [pose, reset, record.lot.id, camera, invalidate]);

  useEffect(() => {
    camera.layers.enable(TREE_LAYER);
    invalidate();
  }, [camera, invalidate]);

  // Sun: direction and strength; its shadow box follows the lot. The ground's sun (no light, a shadow map without
  // the trees) stands in the same place.
  const target = useMemo(() => new THREE.Object3D(), []);
  useEffect(() => {
    const l = light.current, g = groundSun.current;
    if (!l || !g || !pose) return;
    const t = toThree(pose.target);
    target.position.set(...t);
    target.updateMatrixWorld();
    const d = new THREE.Vector3(...sun.dir).normalize();
    const half = Math.min(INNER_HALF, Math.max(45, pose.distance * 0.9));
    for (const x of [l, g]) {
      x.target = target;
      x.position.set(t[0] + d.x * 300, t[1] + d.y * 300, t[2] + d.z * 300);
      const sc = x.shadow.camera;
      sc.left = -half;
      sc.right = half;
      sc.top = half;
      sc.bottom = -half;
      sc.near = 10;
      sc.far = 700;
      sc.updateProjectionMatrix();
      x.shadow.needsUpdate = true;
    }
    l.intensity = sun.intensity;
    g.intensity = 0;
    g.shadow.camera.layers.set(0);
    g.shadow.camera.layers.enable(GROUND_SUN_LAYER);
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [sun, pose, target, gl, invalidate]);

  // Shadows: redrawn when something changed, not every frame.
  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [gl, invalidate, innerGeo, blds, cottage, skyTex, field]);

  const shadowSize = small ? 2048 : 4096;
  const photoLight = sun.intensity / Math.max(0.01, scene.view?.sun.intensity ?? 4);
  return (
    <>
      <Sky tex={skyTex} strength={scene.view?.sun.skyIntensity ?? 1} />
      <fog attach="fog" args={[HAZE.clone().convertLinearToSRGB(), FOG_NEAR, FOG_FAR]} />
      <hemisphereLight args={['#dfe8f2', '#6d6658', 0.25]} />
      <directionalLight ref={light} castShadow shadow-mapSize={[shadowSize, shadowSize]} shadow-bias={-0.0002} shadow-normalBias={0.03} shadow-radius={4} shadow-blurSamples={12} color="#fff6ea" />
      <directionalLight ref={groundSun} castShadow intensity={0} shadow-mapSize={[shadowSize, shadowSize]} shadow-bias={-0.0002} shadow-normalBias={0.03} shadow-radius={4} shadow-blurSamples={12} />
      <primitive object={target} />
      <group rotation={[-Math.PI / 2, 0, 0]}>
        <Photo geo={outerGeo} tex={outerTex} fallback="#8e8b80" light={photoLight} />
        <Photo geo={innerGeo} tex={innerTex} fallback="#8e8b80" light={photoLight} winter={winter} />
        <mesh geometry={blds.walls} material={wallMat} castShadow receiveShadow />
        <mesh geometry={blds.roofs} material={roofMat} castShadow receiveShadow />
        <LotLine rings={lotRings} ground={ground.at} />
        {field && <Trees field={field} />}
        {cottage && cottagePos && (
          <>
            <primitive object={cottage.group} position={[cottagePos[0], cottagePos[1], 0]} />
            <FitRing corners={corners} fits={!!unit?.fits} ground={ground.at} />
          </>
        )}
      </group>
      <OrbitControls
        ref={controls as never}
        makeDefault
        enableDamping
        dampingFactor={0.12}
        minPolarAngle={0.12}
        maxPolarAngle={1.42}
        onStart={() => void (userMoved.current = true)}
      />
    </>
  );
}

export default function LiveScene({ sun, onStatus, ...props }: LiveProps) {
  const scene = useLotScene(props.record);
  const status: LiveStatus = { photo: !!scene.inner, ground: scene.heightsDone, credits: scene.credits, view: scene.view };
  const key = JSON.stringify([status.photo, status.ground, status.credits, !!status.view]);
  useEffect(() => onStatus?.(status), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const light = useMemo(() => sun ?? (scene.view ? { dir: scene.view.sun.dir, intensity: scene.view.sun.intensity } : DEFAULT_VIEW.sun), [sun, scene.view]);
  const lift = useMemo(() => new LiftEffect(), []);
  const dpr: [number, number] = [1, Math.min(1.75, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)];
  return (
    <Canvas
      frameloop="demand"
      dpr={dpr}
      shadows={{ enabled: true, type: THREE.PCFShadowMap }}
      gl={{ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false }}
      camera={{ fov: 38, near: 0.5, far: 12000, position: [60, 50, 60] }}
      performance={{ min: 0.6 }}
      flat
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.NoToneMapping;
        gl.shadowMap.autoUpdate = false;
      }}
      aria-label="3D view of the lot"
    >
      <World {...props} scene={scene} sun={light} />
      <AdaptiveDpr />
      <EffectComposer multisampling={4}>
        <N8AO aoRadius={3.5} distanceFalloff={1.2} intensity={2.1} quality="medium" halfRes />
        <primitive object={lift} />
        <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      </EffectComposer>
    </Canvas>
  );
}
