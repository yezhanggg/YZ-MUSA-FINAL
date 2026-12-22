// The photoreal pass of the live 3D view (photoreal.ts), run inside the canvas after the live frame. While the camera
// rests it traces light, a quarter of the picture per frame, and fades the joined picture in over the live view;
// once it covers the canvas the live composer is switched off (onCover). The picture is called done at MAX_SAMPLES
// and goes on getting cleaner to REFINE_SAMPLES. Any move of the camera, a new sun or new
// shapes put the live view back and start the trace over.
import { useEffect, useRef, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { canTrace, loadTracer, MAX_SAMPLES, Photoreal, REFINE_SAMPLES, type RefSun } from './photoreal';

export interface PhotorealState {
  /** unsupported: this browser cannot trace. loading: the tracer's code or the scene is being prepared. */
  phase: 'off' | 'unsupported' | 'loading' | 'tracing' | 'done';
  /** 0 to 1 while tracing. */
  progress: number;
}

/** Samples before the picture starts to fade in (the join's filter calms the first ones). */
const SHOW_AT = 3;
/** The camera has to rest this long (ms) before the trace starts. */
const REST_MS = 180;
/** New shapes or a new sun wait this long (ms), so a drag of the sun slider builds once. */
const SETTLE_MS = 220;
const FADE_MS = 320;
/** The light is traced at no more than this many pixels. */
const MAX_PIXELS = 1.1e6;
/** Frames slower than this (s, averaged) while tracing: trace a smaller part per frame from the next start on. */
const SLOW_FRAME = 0.085;
const FAST_FRAME = 0.03;

/** Has the camera moved enough to see? (The controls' damping keeps it creeping for seconds, far below a pixel.) */
function moved(a: THREE.Matrix4, b: THREE.Matrix4): boolean {
  const x = a.elements, y = b.elements;
  for (let i = 0; i < 12; i++) if (Math.abs(x[i] - y[i]) > 2e-5) return true;
  for (let i = 12; i < 15; i++) if (Math.abs(x[i] - y[i]) > 2e-3) return true;
  return false;
}

interface Props {
  sky: THREE.Texture | null;
  sun: { dir: [number, number, number]; intensity: number };
  /** The sky map's strength (view.json), dimmed with the sun toward dusk as the photo is. */
  skyScale: number;
  /** The default sun (view.json): the picture's exposure is set against it. */
  refSun: RefSun;
  /** Anything whose change means new shapes (geometries, the cottage, the trees). */
  shapes: unknown[];
  /** The scene is whole enough to trace (the photo and the ground are in). */
  whole: boolean;
  lights: RefObject<THREE.Light | null>[];
  flat: RefObject<THREE.AmbientLight | null>;
  onCover: (cover: boolean) => void;
  onState?: (s: PhotorealState) => void;
}

export function PhotorealPass({ sky, sun, skyScale, refSun, shapes, whole, lights, flat, onCover, onState }: Props) {
  const { gl, scene, camera, invalidate } = useThree();
  const pr = useRef<Photoreal | null>(null);
  const s = useRef({
    cam: new THREE.Matrix4(),
    proj: new THREE.Matrix4(),
    size: new THREE.Vector2(),
    lastMove: 0,
    dirty: true,
    shapesDirty: true,
    shapesAt: 0,
    sunDirty: true,
    sunAt: 0,
    opacity: 0,
    cover: false,
    said: '',
    tiles: 2,
    frame: 0,
    frames: 0,
  }).current;
  const cb = useRef({ onCover, onState });
  cb.current = { onCover, onState };

  const say = (phase: PhotorealState['phase'], progress: number) => {
    const p = Math.round(progress * 20) / 20;
    const key = `${phase}:${p}`;
    if (key === s.said) return;
    s.said = key;
    cb.current.onState?.({ phase, progress: p });
  };
  const cover = (on: boolean) => {
    if (s.cover === on) return;
    s.cover = on;
    gl.domElement.dataset.photoreal = on ? '1' : '0';
    cb.current.onCover(on);
  };

  useEffect(() => {
    if (!canTrace(gl)) {
      say('unsupported', 0);
      return;
    }
    let alive = true;
    say('loading', 0);
    loadTracer()
      .then((Tracer) => {
        if (!alive) return;
        pr.current = new Photoreal(gl, Tracer);
        if (import.meta.env.DEV) (window as { __bhPhotoreal?: unknown }).__bhPhotoreal = pr.current;
        invalidate();
      })
      .catch(() => alive && say('unsupported', 0));
    return () => {
      alive = false;
      pr.current?.dispose();
      pr.current = null;
      cover(false);
      delete gl.domElement.dataset.photoreal;
      s.said = '';
      cb.current.onState?.({ phase: 'off', progress: 0 });
      invalidate();
    };
  }, [gl, invalidate]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    s.shapesDirty = true;
    s.shapesAt = performance.now();
    invalidate();
  }, shapes); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    s.sunDirty = true;
    s.sunAt = performance.now();
    invalidate();
  }, [sky, sun.dir[0], sun.dir[1], sun.dir[2], sun.intensity, skyScale, refSun.dirY, refSun.intensity, refSun.skyScale]); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame((_, delta) => {
    const p = pr.current;
    if (!p) return;
    const now = performance.now();
    camera.updateMatrixWorld();
    const size = gl.getDrawingBufferSize(new THREE.Vector2());
    if (moved(s.cam, camera.matrixWorld) || !s.proj.equals(camera.projectionMatrix) || !s.size.equals(size)) {
      s.cam.copy(camera.matrixWorld);
      s.proj.copy(camera.projectionMatrix);
      s.size.copy(size);
      s.lastMove = now;
      s.dirty = true;
    }
    const flying = gl.domElement.dataset.flying === '1';
    const resting = !flying && now - s.lastMove >= REST_MS;
    if (whole && resting && s.shapesDirty && now - s.shapesAt >= SETTLE_MS) {
      p.setShapes(scene, camera);
      s.shapesDirty = false;
      s.dirty = true;
    }
    if (sky && s.sunDirty && now - s.sunAt >= SETTLE_MS) {
      p.setSun(sky, sun.dir, sun.intensity, skyScale, refSun);
      s.sunDirty = false;
      s.dirty = true;
    }
    if (!whole || !sky || !p.ready || s.shapesDirty || s.sunDirty || !resting) {
      cover(false);
      s.opacity = 0;
      say(p.ready ? 'tracing' : 'loading', 0);
      // keep the frames coming while a timer above is running (the loop sleeps otherwise)
      if (whole && sky) invalidate();
      return;
    }
    if (s.dirty) {
      // the last trace's pace decides how much of the picture a frame takes
      if (s.frames >= 12) {
        if (s.frame > SLOW_FRAME && s.tiles < 4) s.tiles++;
        else if (s.frame < FAST_FRAME && s.tiles > 2) s.tiles--;
      }
      s.frame = s.frames = 0;
      p.setTiles(s.tiles);
      p.setScale(Math.sqrt(MAX_PIXELS / Math.max(1, size.x * size.y)));
      p.restart();
      p.drawColour(scene, camera, { lights: lights.map((l) => l.current).filter((l): l is THREE.Light => !!l), flat: flat.current! });
      s.dirty = false;
      s.opacity = 0;
    }
    // past MAX_SAMPLES the picture is called done; the trace goes on quietly to REFINE_SAMPLES
    if (p.samples < REFINE_SAMPLES) {
      p.sample();
      // (the first frames after a start carry the colour passes and the tint: not the trace's own pace)
      if (++s.frames > 6) s.frame = s.frame ? s.frame * 0.9 + delta * 0.1 : delta;
    }
    const n = p.samples;
    if (n >= SHOW_AT) {
      s.opacity = Math.min(1, s.opacity + (delta * 1000) / FADE_MS);
      p.draw(s.opacity);
      if (s.opacity >= 1) cover(true);
    }
    if (n < REFINE_SAMPLES || s.opacity < 1) invalidate();
    say(n >= MAX_SAMPLES ? 'done' : 'tracing', Math.min(1, n / MAX_SAMPLES));
  }, 2);

  return null;
}
