// <DesignStyle mode /> goes inside the 3D view's Canvas and owns how it is drawn: background, lights, environment,
// effects and the final render. The 3D view builds the scene with makeBuildCtx(mode, ...) materials and tags; this
// draws it.
// - blueprint: paper background, no lights, the line pipeline (blueprint.ts) renders every frame it is asked for,
//   exploded callouts for lifted items (Callouts.tsx), selection and hover as a light ink wash, item.accent in ink.
// - photo: the sky map as environment, a warm sun with soft shadows fitted to the cottage, warm lights at lamp
//   parts, N8AO, Khronos PBR Neutral tone mapping and 4x multisampling (the live lot view's tuned settings).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { EffectComposer, N8AO, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode, type EffectComposer as ComposerImpl } from 'postprocessing';
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import type { StyleMode } from '../contracts';
import type { DesignDoc } from '../model';
import { useDesign } from '../store';
import { BlueprintPipeline } from './blueprint';
import { Callouts, type CalloutOverrides } from './Callouts';
import { registerStyle } from './export';
import { BLUEPRINT_LOOK, PHOTO_LIGHT, type BlueprintLook } from './palette';
import { ownTag, tagOf } from './tags';
import { onFinishPainted } from './finishLink';

export const SKY_ENV_URL = `${import.meta.env.BASE_URL}render/sky_env.hdr`;

export interface DesignStyleProps {
  mode: StyleMode;
  /** Blueprint look overrides (line width, ink, crease angle...). */
  look?: Partial<BlueprintLook>;
  /** Show exploded callouts in blueprint (default: the store's explode). */
  explode?: boolean;
  /** Photo: plain studio backdrop (default) or the sky. */
  backdrop?: 'plain' | 'sky';
  /** Photo: how soft the sky backdrop is (0 sharp .. 1; default 0.35). */
  skyBlur?: number;
  /** Photo: the plain backdrop's colour (default PHOTO_LIGHT.backdrop). */
  backdropColor?: string;
  /** Photo: shadow map size (default 4096, 2048 on small screens). */
  shadowSize?: number;
  /** Blueprint: callouts from the host instead of the store (which items, their text, the view). */
  callouts?: CalloutOverrides;
  /** Blueprint: no selection or hover wash (offscreen pictures). */
  plain?: boolean;
}

export function DesignStyle({ mode, ...rest }: DesignStyleProps) {
  return mode === 'blueprint' ? <BlueprintStyle {...rest} /> : <PhotoStyle {...rest} />;
}

export default DesignStyle;

/** Redraw (frameloop "demand") when what the style draws from changes in the store. */
function useStoreInvalidate() {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(
    () =>
      useDesign.subscribe((s, p) => {
        if (s.selection !== p.selection || s.hover !== p.hover || s.explode !== p.explode || s.doc !== p.doc || s.cutaway !== p.cutaway) invalidate();
      }),
    [invalidate],
  );
}

/** Keep a scene property while mounted and put it back after. */
function useSceneProp<K extends 'background' | 'environment'>(key: K, value: THREE.Scene[K]) {
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const prev = scene[key];
    scene[key] = value;
    invalidate();
    return () => {
      if (scene[key] === value) scene[key] = prev;
    };
  }, [scene, key, value, invalidate]);
}

// ------------------------------------------------------------------ blueprint

function BlueprintStyle({ look, explode, callouts, plain }: Omit<DesignStyleProps, 'mode'>) {
  const { gl, invalidate } = useThree();
  const pipe = useMemo(() => new BlueprintPipeline(gl), [gl]);
  useEffect(() => () => pipe.dispose(), [pipe]);
  const full = useMemo(() => ({ ...BLUEPRINT_LOOK, ...look }), [look]);
  useEffect(() => {
    pipe.look = full;
    invalidate();
  }, [pipe, full, invalidate]);
  useEffect(() => {
    // dev tuning aid: window.__designStylePipe.debug = 1 | 2 | 3 (normals, ids, lines), then any redraw
    if (import.meta.env.DEV) (window as { __designStylePipe?: BlueprintPipeline }).__designStylePipe = pipe;
  }, [pipe]);
  const paper = useMemo(() => new THREE.Color(full.paper), [full.paper]);
  useSceneProp('background', paper);
  useSceneProp('environment', null);
  useStoreInvalidate();
  const storeExplode = useDesign((s) => s.explode);

  const frame = useMemo(() => {
    return () => {
      const s = useDesign.getState();
      return {
        accent: new Set(s.doc.items.filter((i) => i.accent).map((i) => i.id)),
        selected: new Set(plain ? [] : s.selection),
        hover: plain ? null : s.hover,
      };
    };
  }, [plain]);

  useEffect(() => {
    registerStyle(gl, { mode: 'blueprint', blueprint: { pipeline: pipe, frame }, invalidate });
    return () => registerStyle(gl, null);
  }, [gl, pipe, frame, invalidate]);

  const buf = useMemo(() => new THREE.Vector2(), []);
  useFrame((state) => {
    state.gl.getDrawingBufferSize(buf);
    pipe.setSize(buf.x, buf.y);
    pipe.render(state.gl, state.scene, state.camera, null, { ...frame(), pixelScale: buf.y / Math.max(1, state.size.height) });
  }, 1);

  return (explode ?? storeExplode) ? <Callouts inkColor={full.ink} overrides={callouts} /> : null;
}

// ------------------------------------------------------------------ photo

interface Sky { env: THREE.Texture; sky: THREE.Texture }
/** Per renderer (the live view and offscreen board renders each have one): the sky once it is there, or who waits. */
const skies = new WeakMap<THREE.WebGLRenderer, { sky: Sky | null; waiters: ((v: Sky) => void)[] }>();

/** The sky map, loaded once per renderer, as a PMREM environment and as the plain texture. */
function useSky(gl: THREE.WebGLRenderer) {
  const [sky, setSky] = useState<Sky | null>(skies.get(gl)?.sky ?? null);
  useEffect(() => {
    const have = skies.get(gl);
    if (have?.sky) return setSky(have.sky);
    let alive = true;
    const waiter = (v: Sky) => alive && setSky(v);
    if (have) {
      have.waiters.push(waiter);
    } else {
      const slot = { sky: null as Sky | null, waiters: [waiter] };
      skies.set(gl, slot);
      new HDRLoader().load(
        SKY_ENV_URL,
        (tex) => {
          tex.mapping = THREE.EquirectangularReflectionMapping;
          const pm = new THREE.PMREMGenerator(gl);
          const env = pm.fromEquirectangular(tex).texture;
          pm.dispose();
          slot.sky = { env, sky: tex };
          slot.waiters.splice(0).forEach((f) => f(slot.sky!));
        },
        undefined,
        () => skies.delete(gl),
      );
    }
    return () => {
      alive = false;
    };
  }, [gl]);
  return sky;
}

/** Sun direction (towards the sun) from azimuth (from the front, +z, toward +x) and elevation. */
export function sunDir(azimuthDeg: number, elevationDeg: number): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg), el = THREE.MathUtils.degToRad(elevationDeg);
  return new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
}

function PhotoStyle({ backdrop = 'plain', backdropColor, skyBlur = 0.35, shadowSize }: Omit<DesignStyleProps, 'mode'>) {
  const { gl, scene, size, invalidate, advance } = useThree();
  const sky = useSky(gl);
  const doc = useDesign((s) => s.doc);
  const back = useMemo(() => new THREE.Color(backdropColor ?? PHOTO_LIGHT.backdrop), [backdropColor]);
  useSceneProp('background', backdrop === 'sky' && sky ? sky.sky : back);
  useSceneProp('environment', sky?.env ?? null);
  useStoreInvalidate();
  // Finish textures paint off the main thread and fill in after the first frames: draw again as each lands.
  useEffect(() => onFinishPainted(invalidate), [invalidate]);
  useEffect(() => {
    scene.environmentIntensity = PHOTO_LIGHT.env;
    scene.backgroundBlurriness = backdrop === 'sky' ? skyBlur : 0;
    invalidate();
  }, [scene, backdrop, skyBlur, invalidate]);

  // Renderer: shadows on, tone mapping left to the effect.
  useEffect(() => {
    const prev = { shadows: gl.shadowMap.enabled, type: gl.shadowMap.type, tm: gl.toneMapping, auto: gl.shadowMap.autoUpdate };
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFShadowMap;
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    gl.toneMapping = THREE.NoToneMapping;
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m) (Array.isArray(m) ? m : [m]).forEach((x) => (x.needsUpdate = true));
    });
    invalidate();
    return () => {
      gl.shadowMap.enabled = prev.shadows;
      gl.shadowMap.type = prev.type;
      gl.shadowMap.autoUpdate = prev.auto;
      gl.toneMapping = prev.tm;
    };
  }, [gl, scene, invalidate]);

  // The sun's shadow box fits the cottage (and its roof).
  const sun = useRef<THREE.DirectionalLight>(null);
  const target = useMemo(() => new THREE.Object3D(), []);
  const fp = doc.footprint;
  useEffect(() => {
    const l = sun.current;
    if (!l) return;
    const c = new THREE.Vector3(fp.w / 2, fp.ceiling / 2, fp.d / 2);
    const r = Math.hypot(fp.w, fp.d, fp.ceiling * fp.stories + 3) / 2 + 2.5;
    target.position.copy(c);
    target.updateMatrixWorld();
    l.target = target;
    l.position.copy(c).addScaledVector(sunDir(PHOTO_LIGHT.sun.azimuthDeg, PHOTO_LIGHT.sun.elevationDeg), r * 3);
    const sc = l.shadow.camera;
    sc.left = sc.bottom = -r;
    sc.right = sc.top = r;
    sc.near = 0.5;
    sc.far = r * 6;
    sc.updateProjectionMatrix();
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [fp.w, fp.d, fp.ceiling, fp.stories, target, invalidate, gl]);

  // Every tagged mesh casts and takes shadows (glass and the ground only take them). The sun is fixed to the scene,
  // so its shadow map is redrawn only when the scene changes (a mesh added, removed or moved), not as the camera
  // moves.
  const shadowKey = useRef('');
  useFrame(() => {
    // The Canvas re-applies its own `shadows` prop whenever it re-renders (off unless the host passes it): put the
    // shadows back, and recompile what was built without them.
    if (!gl.shadowMap.enabled || gl.shadowMap.autoUpdate) {
      const was = gl.shadowMap.enabled;
      gl.shadowMap.enabled = true;
      gl.shadowMap.type = THREE.PCFShadowMap;
      gl.shadowMap.autoUpdate = false;
      gl.shadowMap.needsUpdate = true;
      if (!was)
        scene.traverse((o) => {
          const m = (o as THREE.Mesh).material;
          if (m) (Array.isArray(m) ? m : [m]).forEach((x) => (x.needsUpdate = true));
        });
    }
    let n = 0, ids = 0, pos = 0;
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const e = m.matrixWorld.elements;
      n++;
      ids += m.id * 7 + m.geometry.id;
      pos += e[12] * 1.3 + e[13] * 1.7 + e[14] * 1.9 + e[0] + e[2] + e[5];
      const t = tagOf(o)?.tag;
      if (!t || t.kind === 'helper') return;
      const glass = !Array.isArray(m.material) && (m.material?.userData?.inkFill === 'glass' || m.material?.transparent);
      m.castShadow = t.kind !== 'ground' && !glass;
      m.receiveShadow = true;
    });
    const key = `${n}:${ids}:${pos.toFixed(4)}`;
    if (key !== shadowKey.current) {
      shadowKey.current = key;
      gl.shadowMap.needsUpdate = true;
    }
  }, -1);

  useEffect(() => {
    if (import.meta.env.DEV) (window as { __designStylePhoto?: unknown }).__designStylePhoto = { gl, scene, sun };
  }, [gl, scene]);

  const composer = useRef<ComposerImpl>(null);
  useEffect(() => {
    registerStyle(gl, {
      mode: 'photo',
      invalidate,
      capture: (scale) => {
        const prev = gl.getPixelRatio();
        const css = gl.getSize(new THREE.Vector2());
        gl.setPixelRatio(scale);
        composer.current?.setSize(css.x, css.y);
        advance(performance.now(), true);
        const src = gl.domElement;
        const out = document.createElement('canvas');
        out.width = src.width;
        out.height = src.height;
        out.getContext('2d')!.drawImage(src, 0, 0);
        gl.setPixelRatio(prev);
        composer.current?.setSize(css.x, css.y);
        advance(performance.now(), true);
        invalidate();
        return out;
      },
    });
    return () => registerStyle(gl, null);
  }, [gl, advance, invalidate]);

  const small = Math.min(size.width, size.height) < 700;
  const sm = shadowSize ?? (small ? 2048 : 4096);
  return (
    <>
      <hemisphereLight args={[PHOTO_LIGHT.hemi.sky, PHOTO_LIGHT.hemi.ground, PHOTO_LIGHT.hemi.intensity]} />
      <directionalLight
        ref={sun}
        castShadow
        color={PHOTO_LIGHT.sun.color}
        intensity={PHOTO_LIGHT.sun.intensity}
        shadow-mapSize={[sm, sm]}
        shadow-bias={-0.0003}
        shadow-normalBias={0.025}
        shadow-radius={5}
      />
      <primitive object={target} />
      <LampLights />
      <InteriorFill sun={sun} />
      <ShadowCatcher />
      <EffectComposer ref={composer} multisampling={4}>
        <N8AO aoRadius={PHOTO_LIGHT.ao.radius} distanceFalloff={PHOTO_LIGHT.ao.falloff} intensity={PHOTO_LIGHT.ao.intensity} quality="medium" halfRes />
        <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      </EffectComposer>
    </>
  );
}

/**
 * When the scene has no ground of its own, an invisible ground under the cottage that shows only shadows (and gives
 * the ambient occlusion something to darken), so the cottage sits on the backdrop instead of floating.
 */
function ShadowCatcher() {
  const scene = useThree((s) => s.scene);
  const [at, setAt] = useState<[number, number, number] | null>(null);
  const mat = useMemo(() => {
    const m = new THREE.ShadowMaterial({ color: '#3a3226', opacity: 0.3, depthWrite: true });
    m.userData.inkFill = 'none';
    return m;
  }, []);
  const geo = useMemo(() => new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), []);
  useEffect(() => () => void (mat.dispose(), geo.dispose()), [mat, geo]);
  const box = useMemo(() => new THREE.Box3(), []);
  const last = useRef('');
  useFrame(() => {
    let ground = false;
    box.makeEmpty();
    scene.traverse((o) => {
      const t = tagOf(o)?.tag;
      if (!t || !(o as THREE.Mesh).isMesh) return;
      if (t.kind === 'ground') ground = true;
      else if (t.kind === 'floor' || t.kind === 'wall') box.expandByObject(o);
    });
    const next: [number, number, number] | null = ground || box.isEmpty() ? null : [(box.min.x + box.max.x) / 2, box.min.y - 0.002, (box.min.z + box.max.z) / 2];
    const key = next ? next.map((v) => v.toFixed(3)).join(',') : '';
    if (key !== last.current) {
      last.current = key;
      setAt(next);
    }
  }, -1);
  if (!at) return null;
  return <mesh geometry={geo} material={mat} position={at} receiveShadow userData={{ tag: { kind: 'helper' } }} raycast={() => null} />;
}

/** 0 outside the shell .. 1 with the camera inside it (plan x,y = three x,z; below the top level's ceiling). */
export function insideShell(fp: Pick<DesignDoc['footprint'], 'w' | 'd' | 'stories' | 'ceiling' | 'floorDepth'>, p: { x: number; y: number; z: number }, margin = 0.05): boolean {
  const levels = fp.stories === 1 ? 1 : 2;
  const top = (levels - 1) * (fp.ceiling + fp.floorDepth) + fp.ceiling + (fp.stories === 1.5 ? 1.5 : 0);
  return p.x > margin && p.x < fp.w - margin && p.z > margin && p.z < fp.d - margin && p.y > -0.2 && p.y < top;
}

/** A ceiling fixture over each room (at its seed), a few at most, per level. */
export function fixturePoints(doc: Pick<DesignDoc, 'rooms' | 'footprint'>, max: number, drop: number): [number, number, number][] {
  const fp = doc.footprint;
  const pts: [number, number, number][] = doc.rooms
    .filter((r) => Number.isFinite(r.seed.x) && Number.isFinite(r.seed.y))
    .map((r) => [r.seed.x, r.level * (fp.ceiling + fp.floorDepth) + fp.ceiling - drop, r.seed.y]);
  if (!pts.length) pts.push([fp.w / 2, fp.ceiling - drop, fp.d / 2]);
  return pts.slice(0, max);
}

/**
 * Eye-level photo views inside the cottage: warm bounce light, ceiling fixtures and less sky, faded in while the
 * camera is inside the shell (walk mode, the tour) and out again outside, so the axon/orbit looks are untouched.
 * The lights stay mounted (at 0) so stepping through a wall does not recompile every material.
 */
function InteriorFill({ sun }: { sun: React.RefObject<THREE.DirectionalLight | null> }) {
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  const doc = useDesign((s) => s.doc);
  const I = PHOTO_LIGHT.interior;
  const pts = useMemo(() => fixturePoints(doc, I.fixture.max, I.fixture.drop), [doc, I.fixture.max, I.fixture.drop]);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const amb = useRef<THREE.AmbientLight>(null);
  const lights = useRef<(THREE.PointLight | null)[]>([]);
  const k = useRef(0);
  const last = useRef(-1);
  useFrame((state, dt) => {
    const want = insideShell(doc.footprint, state.camera.position) ? 1 : 0;
    const step = Math.min(1, Math.max(dt, 1 / 60) / 0.3);
    k.current = Math.abs(want - k.current) < step ? want : k.current + Math.sign(want - k.current) * step;
    const f = k.current;
    scene.environmentIntensity = PHOTO_LIGHT.env + (I.env - PHOTO_LIGHT.env) * f; // every frame: PhotoStyle resets it
    if (f === last.current) return;
    last.current = f;
    if (hemi.current) hemi.current.intensity = I.hemi.intensity * f;
    if (amb.current) amb.current.intensity = I.ambient.intensity * f;
    for (const l of lights.current) if (l) l.intensity = I.fixture.intensity * f;
    if (sun.current) sun.current.intensity = PHOTO_LIGHT.sun.intensity * (1 + (I.sun - 1) * f);
    if (f !== want) invalidate();
  }, -1);
  // Hand the sky back when leaving photo mode.
  useEffect(() => () => void (scene.environmentIntensity = PHOTO_LIGHT.env), [scene]);
  return (
    <>
      <hemisphereLight ref={hemi} args={[I.hemi.sky, I.hemi.ground, 0]} />
      <ambientLight ref={amb} color={I.ambient.color} intensity={0} />
      {pts.map((p, i) => (
        <pointLight key={i} ref={(l) => void (lights.current[i] = l)} position={p} color={I.fixture.color} intensity={0} distance={I.fixture.distance} decay={2} />
      ))}
    </>
  );
}

/** Warm point lights at the brightest lamp parts (Part 'light', and lantern paper), a few at most. */
function LampLights() {
  const scene = useThree((s) => s.scene);
  const [spots, setSpots] = useState<[number, number, number][]>([]);
  const last = useRef('');
  const box = useMemo(() => new THREE.Box3(), []);
  useFrame(() => {
    const found: [number, number, number][] = [];
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || found.length >= PHOTO_LIGHT.lamp.max || Array.isArray(m.material)) return;
      const part = m.material?.userData?.inkPart;
      if (part !== 'light' && part !== 'paper') return;
      if (ownTag(o)?.kind === 'helper' || o.userData.inkCallout) return;
      box.setFromObject(m);
      const c = box.getCenter(new THREE.Vector3());
      // A lamp made of several glowing parts gets one light.
      if (found.some((p) => Math.hypot(p[0] - c.x, p[1] - c.y, p[2] - c.z) < 0.5)) return;
      found.push([c.x, c.y - 0.05, c.z]);
    });
    const key = found.map((p) => p.map((x) => x.toFixed(2)).join(',')).join(';');
    if (key !== last.current) {
      last.current = key;
      setSpots(found);
    }
  }, -1);
  return (
    <>
      {spots.map((p, i) => (
        <pointLight key={i} position={p} color={PHOTO_LIGHT.lamp.color} intensity={PHOTO_LIGHT.lamp.intensity} distance={PHOTO_LIGHT.lamp.distance} decay={2} />
      ))}
    </>
  );
}
