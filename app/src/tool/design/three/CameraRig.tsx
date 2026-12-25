// The 3D view's cameras and orbit controls, driven by store.camera:
//   axon  — orthographic, from the front-left and above (the reference drawing), zoom, pan, a little orbit
//   top   — orthographic straight down, plan up = screen up, zoom and pan
//   orbit — perspective, free orbit
//   walk  — the perspective camera is handed to the walkthrough (D9); the rig leaves it alone
// Moves between modes are smooth: an orthographic end is stood in for by a very narrow perspective camera (same
// framing), so the pose, the framing and the field of view all ease together, and the orthographic camera takes over
// again at the end. Pure pose maths in cameraMath.ts.
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CameraMode } from '../store';
import {
  AXON_DIR, AXON_LIMITS, ORBIT_DIR, ORBIT_FOV, ORTHO_STAND_IN_FOV, TOP_DIR, anglesOf, boxCorners, dirOf, easeInOut, finitePoints, fitPoints, lerpPose, perspDistance,
  type P3, type Pose,
} from './cameraMath';
import { freeAspect, freeShift, useViewInsets } from './insets';
import { OVERLAY } from './layers';

/**
 * Explicit frame requests from outside the rig. site/'s whole-lot / cottage buttons move the live camera themselves;
 * the rig adopts such a move as the user's own view (automatic refits, CalloutFit's included, then yield to it) when
 * it follows a user gesture closely or when the mover called requestExplicitFrame() first. A move nobody asked for
 * (site/ framing the cottage once its lot loads) does not count, so the rig's own fits still lead then.
 */
const GESTURE_MS = 900;
let lastGesture = -Infinity;
let lastRequest = -Infinity;
if (typeof window !== 'undefined') {
  const note = (e: Event) => void (e.isTrusted && (lastGesture = performance.now()));
  window.addEventListener('pointerdown', note, { capture: true, passive: true });
  window.addEventListener('keydown', note, { capture: true, passive: true });
}
/** Call just before (or after, same frame) moving the 3D view's camera yourself on the user's request. */
export function requestExplicitFrame() {
  lastRequest = performance.now();
}
const explicitWanted = () => {
  const now = performance.now();
  return now - lastRequest < GESTURE_MS || now - lastGesture < GESTURE_MS;
};

const ORTHO_BACK = 150; // the orthographic camera sits this far back along its direction
const MOVE_MS = 750;

export interface RigApi {
  controls: OrbitControls;
  persp: THREE.PerspectiveCamera;
  ortho: THREE.OrthographicCamera;
  /** The pose now (from whichever camera is live). */
  pose(): Pose;
  /** Ease to frame a world box (a selection), keeping the direction (and mode). Counts as the user's own view. */
  frameBox(min: P3, max: P3, opts?: { instant?: boolean; margin?: number }): void;
  /** Ease to frame the whole scene again from where the camera looks (what is shown grew or shrank). */
  refit(opts?: { instant?: boolean }): void;
  /** Ease to a mode's default view of the scene. */
  toMode(mode: CameraMode, instant?: boolean): void;
  /**
   * Extra world points the scene fit also frames (the lifted callout copies and their labels, as measured); an empty
   * list clears them. With `refit`, frame again (only when the user has not set up a view of their own).
   */
  setFitExtra(pts: readonly P3[], refit?: boolean, instant?: boolean): void;
  /** No orbit, pan, zoom or framed selection since the last automatic fit. */
  auto(): boolean;
  /** Azimuth of the live camera (for the cut-away's facing walls). */
  theta(): number;
  busy(): boolean;
  /**
   * Someone else framed the live camera (site/'s whole-lot or cottage framing moves it directly): keep that view as
   * an explicit one, so automatic refits (callouts, a resized pane) yield to it until the next mode change. The rig
   * also notices such a move by itself on the next frame; calling this only makes it immediate.
   */
  adopt(): void;
  /** When the last explicit frame (frameBox, adopt or a noticed outside move) happened, performance.now() ms; 0 = never. */
  explicitAt(): number;
}

const dirFor = (mode: CameraMode) => (mode === 'top' ? TOP_DIR : mode === 'orbit' || mode === 'walk' ? ORBIT_DIR : AXON_DIR);
const fovFor = (mode: CameraMode) => (mode === 'orbit' || mode === 'walk' ? ORBIT_FOV : 0);

/** Room left round the scene when it is framed (share of the view on each side). */
export const FIT_MARGIN = 0.05;

export function CameraRig({ mode, pts, fitKey, onTheta, apiRef, padTopPx = 0 }: {
  mode: CameraMode;
  /** Points of the scene as drawn (world, three axes): what the camera fits. */
  pts: P3[];
  /** Change it to refit (a new doc, a new footprint). */
  fitKey: string;
  onTheta?: (theta: number) => void;
  apiRef: React.MutableRefObject<RigApi | null>;
  /** Pixels kept clear at the top of the pane in side views (axon, orbit) when the scene is fitted: callouts on. */
  padTopPx?: number;
}) {
  const set = useThree((s) => s.set);
  const gl = useThree((s) => s.gl);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const connected = useThree((s) => s.events.connected) as HTMLElement | undefined;

  const persp = useMemo(() => {
    const c = new THREE.PerspectiveCamera(ORBIT_FOV, 1, 0.05, 2000);
    (c as unknown as { manual: boolean }).manual = true;
    c.layers.enable(OVERLAY);
    return c;
  }, []);
  const ortho = useMemo(() => {
    const c = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, ORTHO_BACK * 3);
    (c as unknown as { manual: boolean }).manual = true;
    c.layers.enable(OVERLAY);
    return c;
  }, []);
  const controls = useMemo(() => {
    const c = new OrbitControls(ortho as THREE.Camera);
    c.enableDamping = true;
    c.dampingFactor = 0.14;
    c.screenSpacePanning = true;
    c.zoomToCursor = true;
    return c;
  }, [ortho]);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  // What covers the pane's sides (the simple shell's cards, insets.ts): the cottage is framed in what is left.
  const insL = useViewInsets((s) => s.left), insR = useViewInsets((s) => s.right);
  const insRef = useRef({ l: insL, r: insR });
  insRef.current = { l: insL, r: insR };
  const tween = useRef<{ from: Pose; to: Pose; t0: number } | null>(null);
  const modeRef = useRef(mode);
  const live = useRef<'ortho' | 'persp'>('ortho');
  // Only finite points are fitted, and a missing list counts as empty: a NaN doc, or a hot reload that hands an older
  // parent's props to this rig (pts undefined), once crashed refit() reading pts.length.
  const safe = useMemo(() => finitePoints(pts), [pts]);
  const extraRef = useRef<readonly P3[]>([]);
  const ptsRef = useRef<readonly P3[]>(safe);
  ptsRef.current = extraRef.current.length ? [...safe, ...extraRef.current] : safe;
  const padRef = useRef(padTopPx);
  padRef.current = padTopPx;
  /** The user has orbited, panned or zoomed (or framed a selection) since the last automatic fit. */
  const userMoved = useRef(false);
  /** The first fit has happened (the resize refit waits for it). */
  const fitted = useRef(false);
  /** When the last explicit frame request happened (performance.now()). */
  const explicitAt = useRef(0);
  /**
   * What the rig itself last left the cameras at (zoom, position, fov of the live one). A different value at the start
   * of a frame means something outside the rig framed the camera (site/'s whole-lot framing): adopted as explicit.
   */
  const known = useRef({ zoom: 0, x: 0, y: 0, z: 0, fov: 0 });
  const remember = () => {
    const c = live.current === 'ortho' ? ortho : persp;
    known.current = { zoom: ortho.zoom, x: c.position.x, y: c.position.y, z: c.position.z, fov: persp.fov };
  };
  const movedOutside = () => {
    const c = live.current === 'ortho' ? ortho : persp;
    const k = known.current;
    const eps = 1e-6 * Math.max(1, Math.abs(k.x) + Math.abs(k.y) + Math.abs(k.z));
    return Math.abs(ortho.zoom - k.zoom) > 1e-6 * Math.max(1, k.zoom) || Math.abs(c.position.x - k.x) > eps
      || Math.abs(c.position.y - k.y) > eps || Math.abs(c.position.z - k.z) > eps || Math.abs(persp.fov - k.fov) > 1e-6;
  };

  // Viewport → projections (the cameras are manual: r3f leaves them alone).
  useEffect(() => {
    const vh = ortho.top - ortho.bottom;
    const viewH = vh > 0 ? vh / ortho.zoom : 10;
    ortho.left = -size.width / 2;
    ortho.right = size.width / 2;
    ortho.top = size.height / 2;
    ortho.bottom = -size.height / 2;
    ortho.zoom = size.height / Math.max(0.1, viewH);
    ortho.updateProjectionMatrix();
    persp.aspect = size.width / Math.max(1, size.height);
    persp.updateProjectionMatrix();
    // The picture's middle moves to the middle of the part left free (both cameras; the offset keeps the aspect).
    const shift = freeShift(insL, insR);
    for (const c of [ortho, persp]) {
      if (shift) c.setViewOffset(size.width, size.height, -shift, 0, size.width, size.height);
      else if (c.view?.enabled) c.clearViewOffset();
    }
    remember();
    // A resized pane (Split ↔ 3D only, the divider) is framed again unless the user has set up a view of their own.
    if (fitted.current && !userMoved.current && !tween.current && modeRef.current !== 'walk') apiRef.current?.refit({ instant: true });
    invalidate();
  }, [size.width, size.height, insL, insR, ortho, persp, invalidate]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLive = (which: 'ortho' | 'persp') => {
    live.current = which;
    const cam = which === 'ortho' ? ortho : persp;
    controls.object = cam;
    set({ camera: cam });
  };

  /** Put the cameras at a pose. `as` = which camera shows it (an orthographic pose shown in perspective uses the stand-in fov). */
  const apply = (p: Pose, as: 'ortho' | 'persp') => {
    const t = new THREE.Vector3(...p.target);
    const o = new THREE.Vector3(...dirOf(p.theta, p.phi));
    if (as === 'ortho') {
      ortho.position.copy(t).addScaledVector(o, ORTHO_BACK);
      ortho.zoom = sizeRef.current.height / Math.max(0.05, p.viewH);
      ortho.up.set(0, 1, 0);
      ortho.lookAt(t);
      ortho.updateProjectionMatrix();
    } else {
      const fov = p.fov || ORTHO_STAND_IN_FOV;
      const dist = perspDistance(p.viewH, fov);
      persp.fov = fov;
      persp.position.copy(t).addScaledVector(o, dist);
      persp.near = Math.max(0.02, Math.min(dist * 0.05, dist - 25));
      persp.far = dist + 400;
      persp.up.set(0, 1, 0);
      persp.lookAt(t);
      persp.updateProjectionMatrix();
    }
    controls.target.copy(t);
    remember();
  };

  const pose = (): Pose => {
    const t = controls.target.toArray() as P3;
    if (live.current === 'ortho') {
      const a = anglesOf(ortho.position.toArray() as P3, t);
      return { target: t, theta: a.theta, phi: a.phi, viewH: (ortho.top - ortho.bottom) / ortho.zoom, fov: 0 };
    }
    const a = anglesOf(persp.position.toArray() as P3, t);
    return { target: t, theta: a.theta, phi: a.phi, viewH: 2 * a.dist * Math.tan(THREE.MathUtils.degToRad(persp.fov) / 2), fov: persp.fov };
  };

  /** Controls set up for a mode (limits, what the mouse does). */
  const configure = (m: CameraMode) => {
    controls.enabled = m !== 'walk';
    controls.enableRotate = m !== 'top';
    controls.minAzimuthAngle = m === 'axon' ? AXON_LIMITS.minAz : -Infinity;
    controls.maxAzimuthAngle = m === 'axon' ? AXON_LIMITS.maxAz : Infinity;
    controls.minPolarAngle = m === 'axon' ? AXON_LIMITS.minPolar : m === 'top' ? 0 : 0.05;
    controls.maxPolarAngle = m === 'axon' ? AXON_LIMITS.maxPolar : m === 'top' ? 0.0002 : 1.5;
    const h = sizeRef.current.height;
    controls.minZoom = h / 120;
    controls.maxZoom = h / 0.8;
    controls.minDistance = 0.8;
    controls.maxDistance = 200;
  };

  const target = (m: CameraMode, points: readonly P3[], keepDir = false, margin = FIT_MARGIN): Pose => {
    // Keeping the direction mid-move means the direction the camera is heading to.
    const cur = tween.current?.to ?? pose();
    const d = keepDir ? { theta: cur.theta, phi: cur.phi } : dirFor(m);
    const aspect = freeAspect(sizeRef.current.width, sizeRef.current.height, insRef.current.l, insRef.current.r);
    // padTopPx counts from the top of the pane: the fit's own margin already covers part of it.
    const pad = m === 'top' || m === 'walk' ? 0 : Math.max(0, padRef.current / Math.max(1, sizeRef.current.height) - margin);
    const fit = fitPoints(points, d.theta, d.phi, aspect, margin, pad);
    const fov = fovFor(m);
    // Perspective shows the near corners bigger: give it a little more room.
    return { target: fit.target, theta: d.theta, phi: d.phi, viewH: fit.viewH * (fov ? 1.12 : 1), fov };
  };

  const go = (to: Pose, instant: boolean) => {
    if (instant) {
      tween.current = null;
      const as = to.fov > 0 ? 'persp' : 'ortho';
      setLive(as);
      apply(to, as);
      configure(modeRef.current);
      onTheta?.(to.theta);
      invalidate();
      return;
    }
    const from = pose();
    // Hand over to the perspective camera at the same framing (narrow stand-in fov for an orthographic start).
    setLive('persp');
    apply(from, 'persp');
    controls.enabled = false;
    tween.current = { from, to, t0: performance.now() };
    invalidate();
  };

  apiRef.current = {
    controls,
    persp,
    ortho,
    pose,
    theta: () => pose().theta,
    busy: () => !!tween.current,
    frameBox: (min, max, opts) => {
      const corners = finitePoints(boxCorners(min, max));
      if (modeRef.current === 'walk' || !corners.length) return;
      userMoved.current = true;
      explicitAt.current = performance.now();
      go(target(modeRef.current, corners, true, opts?.margin ?? 0.18), !!opts?.instant);
    },
    refit: (opts) => {
      if (modeRef.current === 'walk' || !ptsRef.current?.length) return;
      go(target(modeRef.current, ptsRef.current, true), !!opts?.instant);
    },
    setFitExtra: (extra, again, instant) => {
      extraRef.current = finitePoints(extra as P3[]);
      ptsRef.current = extraRef.current.length ? [...safe, ...extraRef.current] : safe;
      if (again && !userMoved.current && (instant || !tween.current)) apiRef.current?.refit({ instant: !!instant });
    },
    auto: () => !userMoved.current,
    adopt: () => adoptOutside(),
    explicitAt: () => explicitAt.current,
    toMode: (m, instant) => {
      modeRef.current = m;
      userMoved.current = false;
      fitted.current = true;
      if (m === 'walk') {
        tween.current = null;
        setLive('persp');
        const p = pose();
        apply({ ...p, fov: 60, viewH: p.viewH }, 'persp');
        persp.fov = 60;
        persp.near = 0.05;
        persp.far = 400;
        persp.updateProjectionMatrix();
        remember();
        configure('walk');
        invalidate();
        return;
      }
      go(target(m, ptsRef.current ?? []), !!instant);
    },
  };

  // Controls live on the element r3f listens on, added after r3f's own listeners: an item's pointerdown can switch
  // them off before they start an orbit.
  useEffect(() => {
    const el = connected ?? gl.domElement;
    controls.connect(el);
    const onChange = () => {
      remember();
      invalidate();
      if (live.current === 'persp' && !tween.current) {
        const d = persp.position.distanceTo(controls.target);
        persp.near = Math.max(0.02, Math.min(d * 0.05, d - 25));
        persp.far = d + 400;
        persp.updateProjectionMatrix();
      }
      onTheta?.(pose().theta);
    };
    const onStart = () => void (userMoved.current = true);
    controls.addEventListener('change', onChange);
    controls.addEventListener('start', onStart);
    return () => {
      controls.removeEventListener('change', onChange);
      controls.removeEventListener('start', onStart);
      controls.disconnect();
    };
  }, [controls, connected, gl, invalidate]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => controls.dispose(), [controls]);

  // Mode changes and refits.
  const first = useRef(true);
  useEffect(() => {
    const instant = first.current;
    first.current = false;
    apiRef.current?.toMode(mode, instant);
  }, [mode, fitKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Keep the view something outside the rig framed (as it is now) and treat it as the user's own: a tween under way
   * stops where that framing left it, handing over to the camera it was heading for.
   */
  const adoptOutside = () => {
    if (modeRef.current === 'walk') return;
    userMoved.current = true;
    explicitAt.current = performance.now();
    const tw = tween.current;
    if (tw) {
      tween.current = null;
      const p = pose();
      const as = tw.to.fov > 0 ? 'persp' : 'ortho';
      setLive(as);
      apply({ ...p, fov: tw.to.fov }, as);
      configure(modeRef.current);
    }
    remember();
    invalidate();
  };

  useFrame(() => {
    // Framed from outside since the last frame (site/'s whole-lot button): that view wins over any automatic refit.
    if (modeRef.current !== 'walk' && movedOutside()) {
      if (explicitWanted()) adoptOutside();
      else remember(); // an automatic outside framing (site/ on load): the rig's own fits still lead
    }
    const tw = tween.current;
    if (tw) {
      const k = Math.min(1, (performance.now() - tw.t0) / MOVE_MS);
      const p = lerpPose(tw.from, tw.to, easeInOut(k));
      apply(p, 'persp');
      onTheta?.(p.theta);
      if (k >= 1) {
        tween.current = null;
        const as = tw.to.fov > 0 ? 'persp' : 'ortho';
        setLive(as);
        apply(tw.to, as);
        configure(modeRef.current);
      }
      invalidate();
      return;
    }
    if (controls.enabled && controls.update()) invalidate();
  }, -2);

  return null;
}
