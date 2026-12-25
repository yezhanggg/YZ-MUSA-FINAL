// The live 3D scene of the full-screen view (react-three-fiber). Lit like the Cycles stills: a sun of view.json's
// direction and strength with a 4096 shadow map (2048 on small screens), the sky map as the environment, Khronos
// PBR Neutral tone mapping after N8AO ambient occlusion and 4x multisampling, then a lens's finish (glare round
// the sun and its glints, a slight darkening toward the corners, fine grain). The sky dome follows the slider's
// sun (skyLook.ts): its disc and glow, a warm horizon when it is low, deep blue when it is down. The aerial photo is drawn as flown
// (unlit: it carries its own light) with the live sun's shadows laid over it. Drawn on demand only: the frame loop
// sleeps until the camera, the sun or the data change. The shadow map is redrawn only when the sun or the scene
// changes.
// The trees (the place's tree tiles out to the far ground, the stills' list renders/<lot>.trees.json near the lot when
// there is one; with neither, the view's own from each lot's tree cover and the photo, treeGuess.ts) stand instanced
// in three levels of detail; they shade the buildings and the cottage but not the
// photo, which already shows their winter shadows: the photo's shade layer reads a second, unlit copy of the sun
// whose shadow map leaves the trees out (they live on their own layer). The photo has the stills' de-purple, and the
// lot and a 15 m band around it the stills' winter ground (winterGround.ts).
//
// Plan metres (x east, y north, z up) inside one group turned to three.js axes (+Y up, north -Z).
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { AdaptiveDpr, Line, OrbitControls } from '@react-three/drei';
import { Bloom, EffectComposer, N8AO, ToneMapping } from '@react-three/postprocessing';
import { BlendFunction, Effect, ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import type { OrbitControls as OrbitImpl } from 'three/examples/jsm/controls/OrbitControls.js';
import type { SiteData } from '../siteLayers';
import { SITE_FIT, SITE_MISS } from '../siteLayers';
import { gridMesh, INNER_HALF, INNER_STEP, mosaicUV, OUTER_HALF, OUTER_STEP, SKIRT, type Frame, type Mosaic, type P2 } from './ground';
import { buildHouses, disposeHouses, useHouseData } from './houses';
import { houseGlassMaterial, houseRoofMaterial, houseTrimMaterial, houseWallMaterial, patternScale, patternUniform, windowGlow } from './houseLook';
import { DEFAULT_VIEW, defaultCamera, minAreaRect, type CameraPose, type ViewSpec } from './camera';
import { groundFn, lotPoints, mainBuilding, unitCorners, useLotScene, type LotScene } from './sceneData';
import { buildCottage } from './cottageKit';
import { designForBox, duskGlow, watchLotDesign } from './designCottage';
import type { DesignDoc } from '../design/model';
import { eaveFt } from '../cottage';
import { averageTexture, bandMask, photoLook } from './winterGround';
import { dropInSight, lotRules, placeTrees, planPolygons, sightTargets, type PlacedTree } from './trees';
import { guessLots, guessTrees } from './treeGuess';
import { loadedLots } from '../../lib/lot/load';
import { barkMaterial, TreeField } from './treeMesh';
import type { LotRecord } from '../../lib/lot/types';
import type { UnitMeasures } from '../../lib/lot/verdict';
import { dimensions, type DimLabel } from './measure';
import { PhotorealPass, type PhotorealState } from './PhotorealPass';
import { hazeColour, hazeToward, shadeShare, SKY_FRAG, SKY_VERT } from './skyLook';
import { GLARE_FROM, GRAIN, VIGNETTE } from './photoreal';
import { GEOID_GUESS_M, GOOGLE_CREDIT, googleKey, lotProbes } from './realFrame';

// Google's mesh and its loader come in only when the real surroundings are turned on.
const RealWorld = lazy(() => import('./RealWorld'));

export const SKY_URL = `${import.meta.env.BASE_URL}render/sky_env.hdr`;
const FOG_NEAR = 220;
/** The fog's colour before its first frame (each frame sets it: World). */
const FOG_START = '#cfccc4';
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
  /** The measurements to draw (unitMeasures and the ridge height), or none. */
  measure?: { m: UnitMeasures; ridgeFt: number } | null;
  /** Fly in from a high, wide view on opening (off for reduced motion). */
  flyIn?: boolean;
  /** Handle for saving the view as a picture. */
  onApi?: (api: LiveApi | null) => void;
  /** Photoreal light, traced in the browser while the camera rests (photoreal.ts). */
  photoreal?: boolean;
  onPhotoreal?: (s: PhotorealState) => void;
  /** The real surroundings (Google's 3D mesh) in place of the view's own ground, houses and trees (realFrame.ts). */
  real?: boolean;
  /** Google's mesh could not be loaded. */
  onRealFail?: () => void;
}

export interface LiveApi {
  /** The current view drawn at `width` pixels wide (the screen's aspect), on a new canvas. */
  capture: (width: number) => HTMLCanvasElement;
}

export interface LiveStatus {
  photo: boolean;
  ground: boolean;
  credits: string[];
  view: ViewSpec | null;
}

type WorldProps = Omit<LiveProps, 'sun' | 'onStatus' | 'onApi'> & {
  scene: LotScene;
  sun: { dir: [number, number, number]; intensity: number };
  onCover: (cover: boolean) => void;
  /** How many trees the view placed itself (treeGuess.ts), for the credits. */
  onGuess: (n: number) => void;
};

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

// After the tone map (0 to 1, linear): the lens, as the photoreal picture's finish (photoreal.ts FINISH_FRAG). A
// little darker toward the corners, and fine grain, even to the eye (so scaled by the screen curve's slope).
const FINISH = /* glsl */ `
uniform float vignette;
uniform float grain;
float bhGrainHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = inputColor.rgb;
  vec2 q = uv - 0.5;
  c *= 1.0 - vignette * smoothstep(0.25, 0.75, dot(q, q) * 2.0);
  float l = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4, 1.0);
  float d = pow(l, 0.4545);
  float g = bhGrainHash(gl_FragCoord.xy) + bhGrainHash(gl_FragCoord.yx + 17.0) - 1.0;
  c += g * grain * (0.35 + 0.65 * (1.0 - abs(2.0 * d - 1.0))) * 2.2 * pow(l, 0.545);
  outputColor = vec4(max(c, 0.0), inputColor.a);
}`;

class FinishEffect extends Effect {
  constructor() {
    super('FinishEffect', FINISH, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ['vignette', new THREE.Uniform(VIGNETTE)],
        ['grain', new THREE.Uniform(GRAIN)],
      ]),
    });
  }
}

// ------------------------------------------------------------------ sky

// Tags the photoreal pass reads (photoreal.ts): the sky dome, the shade layers and the photo ground.
const SKY_TAG = { bhSky: true };
const SHADE_TAG = { bhShade: true };
const PHOTO_TAG = { bhPhoto: true };

function Sky({ tex, strength, sunDir, light, haze }: { tex: THREE.Texture | null; strength: number; sunDir: readonly [number, number, number]; light: number; haze: THREE.Color }) {
  const { invalidate } = useThree();
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        uniforms: { map: { value: null }, haze: { value: new THREE.Color() }, strength: { value: 1 }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, light: { value: 1 } },
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
    [],
  );
  useEffect(() => {
    mat.uniforms.map.value = tex;
    mat.uniforms.strength.value = strength;
    mat.needsUpdate = true;
  }, [mat, tex, strength]);
  // The sun of the slider: its place in the sky, and how much of the day's light is left.
  useEffect(() => {
    mat.uniforms.sunDir.value.set(...sunDir).normalize();
    mat.uniforms.light.value = Math.min(1, Math.max(0, light));
    mat.uniforms.haze.value.copy(haze);
    invalidate();
  }, [mat, sunDir, light, haze, invalidate]);
  useEffect(() => () => mat.dispose(), [mat]);
  if (!tex) return null;
  return (
    <mesh material={mat} renderOrder={-1} frustumCulled={false} userData={SKY_TAG}>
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
  const { invalidate } = useThree();
  const look = useMemo(() => photoLook(fallback, !!winter), [fallback, !!winter]); // eslint-disable-line react-hooks/exhaustive-deps
  const mat = look.material;
  const shade = useMemo(shadeMaterial, []);
  useEffect(() => {
    mat.map = tex;
    // (0.27 with the sun down: what the shaded ground kept before the shade itself faded out with the sun)
    mat.color.set(tex ? '#ffffff' : fallback).multiplyScalar(0.27 + 0.73 * Math.min(1, light));
    // the photo's own colour, without the dusk dimming (the photoreal pass lights it itself)
    mat.userData.bhBase = new THREE.Color(tex ? '#ffffff' : fallback);
    mat.needsUpdate = true;
  }, [mat, tex, fallback, light]);
  useEffect(() => look.setWinter(winter?.band ?? null, winter?.avg ?? null), [look, winter?.band, winter?.avg]);
  // The shade is the direct sun's: it thins out through the sun's last degrees and is gone once it is down (the
  // ground is then lit by the sky alone, evenly).
  useEffect(() => {
    shade.opacity = shadeShare(light);
    invalidate();
  }, [shade, light, invalidate]);
  useEffect(() => () => void (look.dispose(), shade.dispose()), [look, shade]);
  return (
    <>
      <mesh geometry={geo} material={mat} castShadow={cast} userData={PHOTO_TAG} />
      <mesh geometry={geo} material={shade} receiveShadow renderOrder={1} userData={SHADE_TAG} />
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

// ------------------------------------------------------------------ measurements

/** Labels: small glass chips drawn on a canvas, this tall on screen (CSS pixels) whatever the distance. */
const CHIP_PX = 24;
const MEASURE_ORDER = 20;

function chipTexture(text: string, kind: DimLabel['kind']): { tex: THREE.CanvasTexture; aspect: number } {
  const k = 4; // texture pixels per CSS pixel: sharp on a 2x screen and in a 2x saved image
  const font = `600 ${12.5 * k}px ${(typeof document !== 'undefined' && getComputedStyle(document.body).fontFamily) || 'system-ui, sans-serif'}`;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  ctx.font = font;
  const dot = kind === 'side' || kind === 'ridge' ? 0 : 10 * k;
  const w = Math.ceil(ctx.measureText(text).width + 20 * k + dot), h = CHIP_PX * k;
  c.width = w + 4 * k;
  c.height = h + 4 * k;
  const g = c.getContext('2d')!;
  const x = 2 * k, y = 2 * k, r = h / 2;
  g.shadowColor = 'rgba(15,23,42,0.28)';
  g.shadowBlur = 3 * k;
  g.shadowOffsetY = 0.5 * k;
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fillStyle = 'rgba(255,255,255,0.9)';
  g.fill();
  g.shadowColor = 'transparent';
  g.lineWidth = k;
  g.strokeStyle = 'rgba(15,23,42,0.14)';
  g.stroke();
  if (dot) {
    g.beginPath();
    g.arc(x + 10 * k + 3 * k, y + h / 2, 3 * k, 0, Math.PI * 2);
    g.fillStyle = kind === 'house' ? '#7c3aed' : '#0284c7';
    g.fill();
  }
  g.font = font;
  g.fillStyle = '#0f172a';
  g.textBaseline = 'middle';
  g.fillText(text, x + 10 * k + dot, y + h / 2 + 0.5 * k);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { tex, aspect: c.width / c.height };
}

/** Dimension lines on the ground and their labels, drawn over everything (no depth test), a little see-through. */
function Measurements({ measure, ground, frame, toward }: { measure: NonNullable<LiveProps['measure']>; ground: (x: number, y: number) => number; frame: Frame; toward: P2 }) {
  const { size } = useThree();
  const dims = useMemo(
    () => dimensions({ m: measure.m, toPlan: (ft) => frame.toLocal(measure.m.frame.toLonLat(ft)), ground, ridgeFt: measure.ridgeFt, toward }),
    [measure, frame, ground, toward],
  );
  const sprites = useMemo(
    () =>
      dims.labels.map((l) => {
        const { tex, aspect } = chipTexture(l.text, l.kind);
        const mat = new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, depthWrite: false, transparent: true, opacity: 0.96, fog: false });
        mat.color.setScalar(1.12); // through the tone map the chip stays white
        const sp = new THREE.Sprite(mat);
        sp.position.set(...l.pos);
        sp.renderOrder = MEASURE_ORDER + 2;
        sp.userData.aspect = aspect;
        return sp;
      }),
    [dims],
  );
  useEffect(() => () => sprites.forEach((s) => (s.material.map?.dispose(), s.material.dispose())), [sprites]);
  // Same size on screen at any distance: the sprite's height in NDC is scale * p11, where p11 = 1 / tan(fov / 2).
  useFrame(({ camera }) => {
    const p11 = (camera as THREE.PerspectiveCamera).projectionMatrix.elements[5] || 1;
    const hgt = ((CHIP_PX + 4) * 2) / (p11 * Math.max(1, size.height));
    for (const s of sprites) s.scale.set(hgt * s.userData.aspect, hgt, 1);
  });
  return (
    <group>
      <Line points={dims.segments} segments lineWidth={3.2} color="#0f172a" transparent opacity={0.28} depthTest={false} depthWrite={false} renderOrder={MEASURE_ORDER} toneMapped={false} />
      <Line points={dims.segments} segments lineWidth={1.4} color="#ffffff" transparent opacity={0.94} depthTest={false} depthWrite={false} renderOrder={MEASURE_ORDER + 1} toneMapped={false} />
      {sprites.map((s, i) => (
        <primitive key={i} object={s} />
      ))}
    </group>
  );
}

// ------------------------------------------------------------------ saving the view

/** Hands the overlay a function that draws the view larger (the post effects included) and copies it out. */
function Capture({ onApi }: { onApi?: LiveProps['onApi'] }) {
  const { gl, size, advance, invalidate } = useThree();
  useEffect(() => {
    if (!onApi) return;
    onApi({
      capture: (width) => {
        if (gl.domElement.dataset.photoreal === '1') {
          // The traced picture as it stands, drawn again and read in the same task (a new size would start the
          // trace over), then scaled to the asked width.
          advance(performance.now(), true);
          const src = gl.domElement;
          const out = document.createElement('canvas');
          out.width = Math.max(src.width, Math.min(4096, Math.round(width)));
          out.height = Math.round((out.width * src.height) / Math.max(1, src.width));
          const ctx = out.getContext('2d')!;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(src, 0, 0, out.width, out.height);
          return out;
        }
        const prev = gl.getPixelRatio();
        const max = Math.min(4096, gl.capabilities.maxTextureSize || 4096);
        gl.setPixelRatio(Math.min(max, width) / Math.max(1, size.width));
        // One frame now, at the new size (the composer follows the pixel ratio), read in the same task.
        advance(performance.now(), true);
        const src = gl.domElement;
        const out = document.createElement('canvas');
        out.width = src.width;
        out.height = src.height;
        out.getContext('2d')!.drawImage(src, 0, 0);
        gl.setPixelRatio(prev);
        advance(performance.now(), true);
        invalidate();
        return out;
      },
    });
    return () => onApi(null);
  }, [onApi, gl, size.width, advance, invalidate]);
  return null;
}

// ------------------------------------------------------------------ the camera's moves

const FLY_IN_S = 1.6;
/** Tests can slow the fly-in to catch a frame mid-way (window.__bhFlySeconds). */
const flySeconds = () => {
  const v = typeof window !== 'undefined' ? (window as { __bhFlySeconds?: unknown }).__bhFlySeconds : undefined;
  return typeof v === 'number' && v > 0 ? v : FLY_IN_S;
};
/** How long the fly-in waits for the photo before it goes anyway (ms; window.__bhFlyWaitMs in tests). */
const flyWaitMs = () => {
  const v = typeof window !== 'undefined' ? (window as { __bhFlyWaitMs?: unknown }).__bhFlyWaitMs : undefined;
  return typeof v === 'number' && v > 0 ? v : 8000;
};
const RESET_S = 0.9;
/** The fly-in starts this high and this much farther out, turned a little, then eases down to the default view. */
const FLY_FROM = { elevationDeg: 64, distanceK: 1.9, turnDeg: 28 };

interface Orbit {
  target: THREE.Vector3;
  sph: THREE.Spherical;
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function orbitOf(eye: THREE.Vector3, target: THREE.Vector3): Orbit {
  return { target: target.clone(), sph: new THREE.Spherical().setFromVector3(eye.clone().sub(target)) };
}

// ------------------------------------------------------------------ the world

function World({ record, unit, scene, sun, reset, small, measure, flyIn, photoreal, onPhotoreal, onCover, onGuess, real, onRealFail }: WorldProps) {
  const { gl, camera, invalidate, size } = useThree();
  const controls = useRef<OrbitImpl | null>(null);
  const light = useRef<THREE.DirectionalLight>(null);
  const groundSun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const flat = useRef<THREE.AmbientLight>(null);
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
    return { at: f, drop: hs.length ? Math.max(...hs) - Math.min(...hs) : 0, ref: hs.length ? ref : null };
  }, [frame, heights, corners]);

  // The inner photo is redrawn in place as its tiles arrive (ground.ts): one texture per canvas, re-uploaded on each
  // update, and the UVs only change with the canvas.
  const innerCanvas = inner?.canvas;
  const innerTex = useMemo(() => canvasTexture(inner, gl), [innerCanvas, gl]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (innerTex) innerTex.needsUpdate = true;
    invalidate();
  }, [inner, innerTex, invalidate]);
  const outerTex = useMemo(() => canvasTexture(outer, gl), [outer, gl]);
  useEffect(() => () => innerTex?.dispose(), [innerTex]);
  useEffect(() => () => outerTex?.dispose(), [outerTex]);

  const innerGeo = useMemo(() => gridGeometry(gridMesh(frame, INNER_HALF, INNER_STEP, ground.at, 0, SKIRT), inner), [frame, ground, innerCanvas]); // eslint-disable-line react-hooks/exhaustive-deps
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
  // The winter mean and the roof colours read a finished photo (the outer one until the inner one is done), not
  // every progressive update.
  const lastFinal = useRef<Mosaic | null>(null);
  if (!inner || inner.final) lastFinal.current = inner;
  const readInner = inner?.final ? inner : inner ? lastFinal.current : null;
  const avgTex = useMemo(() => (readInner ? averageTexture(readInner.canvas) : null), [readInner]);
  useEffect(() => () => avgTex?.dispose(), [avgTex]);
  const winter = useMemo(() => ({ band, avg: avgTex }), [band, avgTex]);
  // Roof colours from the photo (the stills' roofColour): the inner mosaic read once.
  const sample = useMemo(() => photoSampler(readInner, frame), [readInner, frame]);
  // The houses (houseGen.ts): assessor look, LiDAR roof, street side; roofing tinted by the photo.
  const allFps = useMemo(() => [...scene.own, ...scene.neighbours], [scene.own, scene.neighbours]);
  const houseData = useHouseData(record, allFps, frame);
  const houses = useMemo(() => buildHouses(allFps, houseData, ground.at, sample), [allFps, houseData, ground, sample]);
  const blds = houses.geo;
  useEffect(() => () => disposeHouses(houses), [houses]);
  const wallMat = useMemo(houseWallMaterial, []);
  const roofMat = useMemo(houseRoofMaterial, []);
  const trimMat = useMemo(houseTrimMaterial, []);
  const glassMat = useMemo(houseGlassMaterial, []);
  // Dev and tests: the scene, to time the houses (meshes named house-*).
  const threeScene = useThree((st) => st.scene);
  const getThree = useThree((st) => st.get);
  useEffect(() => {
    // camera and controls too, so QA scripts can look at one house (dev only)
    if (import.meta.env.DEV) (window as { __bhLive?: unknown }).__bhLive = { scene: threeScene, invalidate, get: getThree };
  }, [threeScene, invalidate, getThree]);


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
  // The studio's design for this lot (designCottage.ts), followed live while the studio edits it.
  const [design, setDesign] = useState<DesignDoc | null>(null);
  useEffect(() => watchLotDesign(record.lot.id, setDesign), [record.lot.id]);
  const cottage = useMemo(() => {
    if (!unit || !scene.kitDone || !scene.view) return null;
    // Each corner's ground below the highest: the walk-out on a slope.
    const cornerDrop = corners.length === 4 ? corners.map(([x, y]) => -ground.at(x, y)) : null;
    const designed = designForBox(design, unit.ring, { facing, useSize: true });
    return buildCottage({ unit, drop: ground.drop, kit: scene.kit, facing, cornerDrop, design: designed });
  }, [unit, ground, corners, scene.kit, scene.kitDone, scene.view, facingKey, design]); // eslint-disable-line react-hooks/exhaustive-deps
  const cottagePos = useMemo(() => (cottage ? frame.toLocal(cottage.origin) : null), [cottage, frame]);
  useEffect(() => () => cottage?.dispose(), [cottage]);

  // Trees: on the ground, then the lot's own rules (off the cottage and the buildable area) and the stills' camera rule
  // against the default camera (cottage and main house in sight).
  const barkMat = useMemo(barkMaterial, []);
  useEffect(() => () => barkMat.dispose(), [barkMat]);
  // No tree files for this place: the view places its own (treeGuess.ts), each lot's canopy as its record gives
  // it, at the spots of the finished photo that look most like a crown. Waits for the photo, so they do not move.
  const guessed = useMemo<PlacedTree[]>(() => {
    if (real || scene.trees.length || !scene.treesDone || !sample) return [];
    const lots = guessLots(loadedLots(), frame.toLocal, INNER_HALF - 8);
    return guessTrees(lots, sample, INNER_HALF).map((t) => ({ ...t, z: ground.at(t.x, t.y) }));
  }, [real, scene.trees, scene.treesDone, sample, frame, ground]);
  useEffect(() => onGuess(guessed.length), [guessed, onGuess]);
  const field = useMemo(() => {
    if (real || (!scene.trees.length && !guessed.length) || !pose) return null;
    const all = scene.trees.length ? placeTrees(scene.trees, frame.toLocal, ground.at) : guessed;
    const placed = lotRules(all, corners, planPolygons(record.buildable?.today?.keep, frame.toLocal));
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
  }, [real, scene.trees, guessed, pose, frame, ground, record, unit, corners, barkMat]);
  useEffect(() => () => field?.dispose(), [field]);
  // The real surroundings: Google's mesh under the cottage, matched to the view's ground at the lot's open spots.
  const realKey = real ? googleKey() : null;
  const probes = useMemo(() => (realKey ? lotProbes(lotRings, allFps.map((f) => f.rings[0])) : []), [realKey, lotRings, allFps]);
  const placed = useRef<string>('');
  const userMoved = useRef(false);
  /** The camera move under way (fly-in or reset), or one waiting for the photo. */
  const move = useRef<{ from: Orbit; to: Orbit; t0: number; dur: number; kind: 'in' | 'reset' } | null>(null);
  const pending = useRef<{ to: Orbit; since: number } | null>(null);
  const flown = useRef(false);
  const lastReset = useRef(reset);
  const setFlying = (on: boolean) => {
    if (on) gl.domElement.dataset.flying = '1';
    else delete gl.domElement.dataset.flying;
  };
  useEffect(() => {
    if (!pose) return;
    // A lot or a reset frames the view; a new ground or a resize only before the user has moved it.
    const key = `${record.lot.id}:${reset}`;
    const isReset = reset !== lastReset.current;
    lastReset.current = reset;
    if (placed.current === key && userMoved.current) return;
    const first = placed.current === '';
    placed.current = key;
    userMoved.current = false;
    const cam = camera as THREE.PerspectiveCamera;
    cam.fov = pose.vFovDeg;
    cam.near = 0.5;
    cam.far = 12000;
    cam.updateProjectionMatrix();
    const c = controls.current;
    if (c) {
      c.minDistance = 6;
      c.maxDistance = Math.max(200, pose.distance * 3.5);
    }
    const to = orbitOf(new THREE.Vector3(...toThree(pose.eye)), new THREE.Vector3(...toThree(pose.target)));
    const put = (o: Orbit) => {
      cam.position.copy(new THREE.Vector3().setFromSpherical(o.sph).add(o.target));
      if (c) {
        c.target.copy(o.target);
        c.update();
      } else cam.lookAt(o.target);
    };
    const m = move.current, p = pending.current;
    if (m && !isReset) m.to = to; // the ground came in mid-move: land on the new view
    else if (p && !isReset) p.to = to;
    else if (first && flyIn && !flown.current) {
      // Opening: wait high and wide until the photo is in, then fly down.
      flown.current = true;
      const from = orbitOf(new THREE.Vector3(...toThree(pose.eye)), new THREE.Vector3(...toThree(pose.target)));
      from.sph.phi = ((90 - FLY_FROM.elevationDeg) * Math.PI) / 180;
      from.sph.radius = Math.min(pose.distance * FLY_FROM.distanceK, (c?.maxDistance ?? Infinity) * 0.98);
      from.sph.theta += (FLY_FROM.turnDeg * Math.PI) / 180;
      put(from);
      pending.current = { to, since: performance.now() };
      setFlying(true);
    } else if (isReset && flyIn) {
      pending.current = null;
      move.current = { from: orbitOf(cam.position, c?.target ?? to.target), to, t0: performance.now(), dur: RESET_S, kind: 'reset' };
      setFlying(true);
    } else {
      move.current = pending.current = null;
      setFlying(false);
      put(to);
    }
    invalidate();
  }, [pose, reset, record.lot.id, camera, invalidate, flyIn]); // eslint-disable-line react-hooks/exhaustive-deps

  // Any input stops a move where it is.
  useEffect(() => {
    const stop = () => {
      if (!move.current && !pending.current) return;
      if (pending.current) {
        // Still waiting for the photo: go straight to the default view.
        const to = pending.current.to;
        camera.position.copy(new THREE.Vector3().setFromSpherical(to.sph).add(to.target));
        controls.current?.target.copy(to.target);
        controls.current?.update();
      }
      move.current = pending.current = null;
      setFlying(false);
      invalidate();
    };
    const el = gl.domElement;
    el.addEventListener('pointerdown', stop);
    el.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('keydown', stop, true);
    return () => {
      el.removeEventListener('pointerdown', stop);
      el.removeEventListener('wheel', stop);
      window.removeEventListener('keydown', stop, true);
    };
  }, [gl, camera, invalidate]); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame(() => {
    const now = performance.now();
    const p = pending.current;
    if (p && (inner || now - p.since > flyWaitMs())) {
      pending.current = null;
      move.current = { from: orbitOf(camera.position, controls.current?.target ?? p.to.target), to: p.to, t0: now + 120, dur: flySeconds(), kind: 'in' };
    }
    const m = move.current;
    if (!m) return;
    const t = Math.min(1, Math.max(0, (now - m.t0) / (m.dur * 1000)));
    const k = ease(t);
    let dt = m.to.sph.theta - m.from.sph.theta;
    dt = Math.atan2(Math.sin(dt), Math.cos(dt));
    const sph = new THREE.Spherical(
      m.from.sph.radius + (m.to.sph.radius - m.from.sph.radius) * k,
      m.from.sph.phi + (m.to.sph.phi - m.from.sph.phi) * k,
      m.from.sph.theta + dt * k,
    );
    const target = m.from.target.clone().lerp(m.to.target, k);
    camera.position.copy(new THREE.Vector3().setFromSpherical(sph).add(target));
    const c = controls.current;
    if (c) {
      c.target.copy(target);
      c.update();
    } else camera.lookAt(target);
    if (t >= 1) {
      move.current = null;
      setFlying(false);
    }
    invalidate();
  });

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
  }, [gl, invalidate, innerGeo, blds, cottage, skyTex, field, realKey]);

  const shadowSize = small ? 2048 : 4096;
  const photoLight = sun.intensity / Math.max(0.01, scene.view?.sun.intensity ?? 4);
  // The default sun: the photoreal picture's exposure is set against it.
  const refSun = useMemo(() => {
    const v = scene.view?.sun ?? DEFAULT_VIEW.sun;
    return { dirY: v.dir[1] / (Math.hypot(v.dir[0], v.dir[1], v.dir[2]) || 1), intensity: v.intensity, skyScale: scene.view?.sun.skyIntensity ?? 1 };
  }, [scene.view]);
  // The haze by the sun (skyLook.ts): the dome's horizon and the fog over the far ground, one colour.
  const sunUp = sun.dir[1] / (Math.hypot(sun.dir[0], sun.dir[1], sun.dir[2]) || 1);
  const haze = useMemo(() => new THREE.Color(...hazeColour(photoLight, sunUp)), [photoLight, sunUp]);
  // The fog takes the dome's horizon colour on the side the camera looks to (warm toward a low sun).
  const look = useMemo(() => new THREE.Vector3(), []);
  // The walls' and roofs' patterns at the scale this view can show (houseLook.ts): from how far the camera stands
  // off the point it looks at, and how many pixels the picture is tall.
  useFrame(({ camera: cam, gl: r }) => {
    const pc = cam as THREE.PerspectiveCamera;
    const d = controls.current ? pc.position.distanceTo(controls.current.target) : 60;
    const mPerPx = (2 * d * Math.tan((pc.fov * Math.PI) / 360)) / Math.max(1, r.domElement.height);
    const [a, b, k] = patternScale(mPerPx);
    const v = patternUniform.value;
    if (v.x !== a || v.y !== b || Math.abs(v.z - k) > 0.004) v.set(a, b, k);
  });
  useFrame(({ camera: cam, scene: sc }) => {
    const fog = sc.fog as THREE.Fog | null;
    if (!fog?.isFog) return;
    cam.getWorldDirection(look);
    const a = Math.hypot(look.x, look.z), b = Math.hypot(sun.dir[0], sun.dir[2]);
    const toward = a > 1e-3 && b > 1e-3 ? 0.5 + (0.5 * (look.x * sun.dir[0] + look.z * sun.dir[2])) / (a * b) : 0.5;
    fog.color.setRGB(...hazeToward(photoLight, sunUp, toward));
  });
  // Dusk: the cottage's windows light up warm as the sun goes down.
  const glow = duskGlow(photoLight, sun.dir[1]);
  useEffect(() => {
    cottage?.setGlow(glow);
    windowGlow.value = glow;
    invalidate();
  }, [cottage, glow, invalidate]);
  useEffect(() => () => void (windowGlow.value = 0), []);
  return (
    <>
      <Sky tex={skyTex} strength={scene.view?.sun.skyIntensity ?? 1} sunDir={sun.dir} light={photoLight} haze={haze} />
      <fog attach="fog" args={[FOG_START, FOG_NEAR, FOG_FAR]} />
      <hemisphereLight ref={hemi} args={['#dfe8f2', '#6d6658', 0.25]} />
      {/* The photoreal pass's flat white light: off but for its colour pass. */}
      <ambientLight ref={flat} intensity={0} />
      {photoreal && !realKey && (
        <PhotorealPass
          sky={skyTex}
          sun={sun}
          // dimmed toward dusk as the photo is; a low sun leaves the sky a larger share of the light
          skyScale={(scene.view?.sun.skyIntensity ?? 1) * (0.4 + 0.6 * Math.min(1, photoLight)) * (1 + 0.6 * (1 - Math.min(1, photoLight)))}
          refSun={refSun}
          shapes={[innerGeo, outerGeo, blds, cottage, cottagePos?.[0], cottagePos?.[1], field]}
          whole={!!inner && scene.heightsDone}
          lights={[light, groundSun, hemi]}
          flat={flat}
          onCover={onCover}
          onState={onPhotoreal}
        />
      )}
      <directionalLight ref={light} castShadow shadow-mapSize={[shadowSize, shadowSize]} shadow-bias={-0.0002} shadow-normalBias={0.03} shadow-radius={4} shadow-blurSamples={12} color="#fff6ea" />
      <directionalLight ref={groundSun} castShadow intensity={0} shadow-mapSize={[shadowSize, shadowSize]} shadow-bias={-0.0002} shadow-normalBias={0.03} shadow-radius={4} shadow-blurSamples={12} />
      <primitive object={target} />
      {realKey && (
        <Suspense fallback={null}>
          <RealWorld apiKey={realKey} frame={frame} startHeight={(ground.ref ?? 300) + GEOID_GUESS_M} probes={probes} groundAt={ground.at} light={photoLight} onFail={onRealFail} />
        </Suspense>
      )}
      <group rotation={[-Math.PI / 2, 0, 0]}>
        {/* the view's own ground, houses and trees: not under Google's mesh, which has them all */}
        <group visible={!realKey}>
          <Photo geo={outerGeo} tex={outerTex} fallback="#8e8b80" light={photoLight} />
          <Photo geo={innerGeo} tex={innerTex} fallback="#8e8b80" light={photoLight} winter={winter} />
          <mesh name="house-walls" geometry={blds.walls} material={wallMat} castShadow receiveShadow />
          <mesh name="house-roofs" geometry={blds.roofs} material={roofMat} castShadow receiveShadow />
          <mesh name="house-trim" geometry={blds.trim} material={trimMat} castShadow receiveShadow />
          <mesh name="house-glass" geometry={blds.glass} material={glassMat} receiveShadow />
        </group>
        <LotLine rings={lotRings} ground={ground.at} />
        {field && <Trees field={field} />}
        {cottage && cottagePos && (
          <>
            <primitive object={cottage.group} position={[cottagePos[0], cottagePos[1], 0]} />
            <FitRing corners={corners} fits={!!unit?.fits} ground={ground.at} />
          </>
        )}
        {measure && unit && facing && <Measurements measure={measure} ground={ground.at} frame={frame} toward={facing} />}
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

export default function LiveScene({ sun, onStatus, onApi, ...props }: LiveProps) {
  const scene = useLotScene(props.record);
  const [guessN, setGuessN] = useState(0);
  const realOn = !!props.real && !!googleKey();
  const credits = realOn ? [GOOGLE_CREDIT] : guessN ? [...scene.credits, 'Trees: amount per lot from land cover, places read from the photo (approx.)'] : scene.credits;
  const status: LiveStatus = { photo: !!scene.inner, ground: scene.heightsDone, credits, view: scene.view };
  const key = JSON.stringify([status.photo, status.ground, status.credits, !!status.view]);
  useEffect(() => onStatus?.(status), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const light = useMemo(() => sun ?? (scene.view ? { dir: scene.view.sun.dir, intensity: scene.view.sun.intensity } : DEFAULT_VIEW.sun), [sun, scene.view]);
  const lift = useMemo(() => new LiftEffect(), []);
  const finish = useMemo(() => new FinishEffect(), []);
  // The photoreal picture covers the canvas: the live composer rests.
  const [cover, setCover] = useState(false);
  const covered = cover && !!props.photoreal;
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
      style={{ background: 'linear-gradient(180deg, #c9d3dc 0%, #d9dcd8 55%, #cfcdc4 100%)' }}
    >
      <World {...props} scene={scene} sun={light} onCover={setCover} onGuess={setGuessN} />
      <Capture onApi={onApi} />
      <AdaptiveDpr />
      <EffectComposer multisampling={4} enabled={!covered}>
        <N8AO aoRadius={3.5} distanceFalloff={1.2} intensity={2.1} quality="medium" halfRes />
        <primitive object={lift} />
        {/* the lens: glare round what is brighter than white (the sun, its glints, lit windows) */}
        <Bloom mipmapBlur luminanceThreshold={GLARE_FROM} luminanceSmoothing={0.3} intensity={0.5} radius={0.72} levels={5} />
        <ToneMapping mode={ToneMappingMode.NEUTRAL} />
        <primitive object={finish} />
      </EffectComposer>
    </Canvas>
  );
}
