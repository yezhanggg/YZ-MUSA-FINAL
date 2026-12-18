// First-person walk (store.camera === 'walk'): a perspective camera at eye height that you steer with
// WASD / arrows (Shift runs) and the mouse (drag, or click to capture it), or on touch with the overlay's joystick
// and a drag on the view. You bump into walls, shut doors and furniture and slide along them; click a door (or
// press E) to swing it; stairs are ramps between levels. Esc goes back to the axon view.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import { useDesign } from '../store';
import { levelZ, type DesignDoc, type Id } from '../model';
import { enterImmersive, exitWalk, walkerMemo } from './actions';
import { useSceneApi } from './sceneLink';
import {
  EYE,
  RUN_SPEED,
  WALK_SPEED,
  doorsOf,
  exteriorMid,
  floorAt,
  frontDoor,
  nearestDoorAhead,
  outward,
  pickDoor,
  spawnPose,
  stairsOf,
  walkStep,
  wallCapsules,
  type Ray3,
  type WalkState,
} from './space';
import { doorAmount, joy, leavesNow, openOf, useWalk } from './walkStore';

const DRAG_K = 0.0042; // rad per pixel, drag to look (grab the view)
const LOCK_K = 0.0021; // rad per pixel, captured mouse
const PITCH_MAX = 1.35;
const FOV = 72;
const FLY_IN = 1.7; // seconds from the drawing's camera, round to the front door and in, to eye height
const MOVE = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight']);

export const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

/** Plan direction a yaw faces (three camera looks down −Z at yaw 0, i.e. plan −y). */
export const yawDir = (yaw: number) => ({ x: -Math.sin(yaw), y: -Math.cos(yaw) });
export const yawOf = (d: { x: number; y: number }) => Math.atan2(-d.x, -d.y);

/** Doors start the way a lived-in house has them: inside doors open, outside doors shut. Only fills in unknown ones. */
function initDoors(doc: DesignDoc) {
  const w = useWalk.getState();
  const next = { ...w.doorTarget };
  let changed = false;
  for (const d of doorsOf(doc)) {
    if (next[d.id] !== undefined) continue;
    next[d.id] = d.exterior ? 0 : 1;
    doorAmount.set(d.id, next[d.id]);
    changed = true;
  }
  if (changed) useWalk.setState({ doorTarget: next });
}

export function WalkControls() {
  const gl = useThree((s) => s.gl);
  const get = useThree((s) => s.get);
  const api = useSceneApi();
  // The 3D view's own perspective camera when there is one (leaving walk mode then eases back from here);
  // otherwise one of ours.
  const sceneCam = api?.camera() ?? null;
  const ownRef = useRef<THREE.PerspectiveCamera>(null);
  const camRef = useRef<THREE.PerspectiveCamera | null>(null);
  camRef.current = sceneCam ?? ownRef.current;
  // where the camera was before walking (for the fly-in), read before any camera of ours is made the default
  const [from] = useState(() => {
    const c = get().camera;
    c.updateMatrixWorld();
    const pos = c.getWorldPosition(new THREE.Vector3());
    const quat = c.getWorldQuaternion(new THREE.Quaternion());
    const oc = c as THREE.OrthographicCamera;
    if (oc.isOrthographicCamera) {
      // an orthographic camera sits far back; start from the perspective spot that frames the same view
      const doc = useDesign.getState().doc;
      const centre = new THREE.Vector3(doc.footprint.w / 2, 1, doc.footprint.d / 2);
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(quat);
      const target = pos.clone().addScaledVector(fwd, centre.clone().sub(pos).dot(fwd));
      const viewH = (oc.top - oc.bottom) / Math.max(1e-6, oc.zoom);
      pos.copy(target).addScaledVector(fwd, -viewH / (2 * Math.tan((30 * Math.PI) / 180)));
    }
    return { pos, quat };
  });
  const fly = useRef(FLY_IN);
  const flyPath = useRef<{ pts: THREE.Vector3[]; s: number[]; look0: THREE.Vector3; look1: THREE.Vector3 } | null>(null);
  const st = useRef<WalkState>({ pos: { x: 0, y: 0 }, level: 0, stairId: null, floorY: 0 });
  const view = useRef({ yaw: 0, pitch: -0.04, eyeY: EYE, vx: 0, vy: 0, bob: 0, aimT: 0 });
  const keys = useRef(new Set<string>());

  // spawn (or carry on where we were), doors, immersive state
  useLayoutEffect(() => {
    const leave = enterImmersive();
    const doc = useDesign.getState().doc;
    initDoors(doc);
    const v = view.current;
    const resumed = walkerMemo.docId === doc.id;
    if (resumed) {
      st.current = { pos: { x: walkerMemo.x, y: walkerMemo.y }, level: walkerMemo.level, stairId: walkerMemo.stairId, floorY: 0 };
      v.yaw = walkerMemo.yaw;
      v.pitch = walkerMemo.pitch;
    } else {
      const sp = spawnPose(doc, 0, openOf);
      st.current = { pos: sp.pos, level: sp.level, stairId: null, floorY: 0 };
      v.yaw = yawOf(sp.dir);
      v.pitch = -0.04;
    }
    st.current.floorY = floorAt(doc, st.current, stairsOf(doc));
    v.eyeY = st.current.floorY + EYE;
    useWalk.setState({ level: st.current.level, aimDoor: null });
    if (useDesign.getState().level !== st.current.level) useDesign.getState().setLevel(st.current.level);
    // fly in from the drawing (unless carrying on from a tour): down to just outside the front door, then in through it
    if (!resumed) {
      const eye = new THREE.Vector3(st.current.pos.x, v.eyeY, st.current.pos.y);
      const fwd = new THREE.Vector3(-Math.sin(v.yaw) * Math.cos(v.pitch), Math.sin(v.pitch), -Math.cos(v.yaw) * Math.cos(v.pitch));
      const look1 = eye.clone().addScaledVector(fwd, 3);
      const centre = new THREE.Vector3(doc.footprint.w / 2, levelZ(doc, st.current.level) + 1, doc.footprint.d / 2);
      const fromFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(from.quat);
      const look0 = from.pos.clone().addScaledVector(fromFwd, Math.max(2, from.pos.distanceTo(centre)));
      const pts: THREE.Vector3[] = [];
      const door = st.current.level === 0 ? frontDoor(doc, 0) : null;
      if (door) {
        // the way in is through the front door: it swings open as the camera comes up to it
        useWalk.getState().setDoor(door.id, 1);
        const out = outward(door, exteriorMid(doc, 0));
        const w = new THREE.Vector3(door.c.x + out.x * 2.2, eye.y + 0.15, door.c.y + out.y * 2.2);
        const c1 = from.pos.clone().lerp(w, 0.35);
        c1.y = Math.max(c1.y, from.pos.y * 0.8);
        const c2 = new THREE.Vector3(door.c.x + out.x * 5, eye.y + 1.6, door.c.y + out.y * 5);
        for (let i = 0; i <= 40; i++) pts.push(bez(from.pos, c1, c2, w, i / 40));
        for (let i = 1; i <= 12; i++) pts.push(w.clone().lerp(eye, i / 12));
      } else {
        const mid = from.pos.clone().lerp(eye, 0.7);
        mid.y = Math.max(eye.y + 1.2, from.pos.y * 0.35);
        for (let i = 0; i <= 40; i++) pts.push(bez(from.pos, mid, mid, eye, i / 40));
      }
      const sArr = [0];
      for (let i = 1; i < pts.length; i++) sArr.push(sArr[i - 1] + pts[i].distanceTo(pts[i - 1]));
      flyPath.current = { pts, s: sArr, look0, look1 };
      fly.current = from.pos.distanceTo(eye) > 0.5 ? 0 : FLY_IN;
    }
    return () => {
      Object.assign(walkerMemo, { docId: doc.id, x: st.current.pos.x, y: st.current.pos.y, level: st.current.level, stairId: st.current.stairId, yaw: v.yaw, pitch: v.pitch });
      leave();
    };
  }, []);

  /** Toggle the door under a screen point (or the crosshair, or the nearest one ahead for E). */
  const actAt = (pt: { x: number; y: number } | null, nearbyFallback: boolean): boolean => {
    const cam = camRef.current;
    if (!cam) return false;
    const doc = useDesign.getState().doc;
    const s = st.current;
    const rect = gl.domElement.getBoundingClientRect();
    const ndc = pt ? new THREE.Vector2(((pt.x - rect.left) / rect.width) * 2 - 1, -((pt.y - rect.top) / rect.height) * 2 + 1) : new THREE.Vector2(0, 0);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, cam);
    const fy = levelZ(doc, s.level);
    const ray: Ray3 = { o: { x: rc.ray.origin.x, y: rc.ray.origin.z, z: rc.ray.origin.y - fy }, d: { x: rc.ray.direction.x, y: rc.ray.direction.z, z: rc.ray.direction.y } };
    const doors = doorsOf(doc, s.level);
    let hit = pickDoor(ray, doors, openOf, 3.2, { caps: wallCapsules(doc, s.level), height: doc.footprint.ceiling }, leavesNow);
    if (!hit && nearbyFallback) hit = nearestDoorAhead(s.pos, yawDir(view.current.yaw), doors, 1.6);
    if (!hit) return false;
    useWalk.getState().toggleDoor(hit.id);
    return true;
  };

  // input
  useEffect(() => {
    const el = gl.domElement;
    let drag: { id: number; x: number; y: number; sx: number; sy: number; t: number; type: string } | null = null;
    let wasLocked = false;
    let selfUnlock = false;
    const look = (dyaw: number, dpitch: number) => {
      const v = view.current;
      v.yaw += dyaw;
      v.pitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, v.pitch + dpitch));
    };
    const onDown = (e: PointerEvent) => {
      if (useWalk.getState().tourOn) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.pointerType === 'touch' && !useWalk.getState().touch) useWalk.setState({ touch: true });
      if (document.pointerLockElement === el) {
        actAt(null, false);
        return;
      }
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), type: e.pointerType };
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* the pointer may already be gone */
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const k = drag.type === 'touch' ? DRAG_K * 1.25 : DRAG_K;
      look((e.clientX - drag.x) * k, (e.clientY - drag.y) * k);
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    const onUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const tap = Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6 && performance.now() - drag.t < 450;
      const type = drag.type;
      drag = null;
      if (!tap) return;
      const hit = actAt({ x: e.clientX, y: e.clientY }, false);
      // a plain click on the view captures the mouse (desktop); Esc gives it back and leaves the walk
      if (!hit && type === 'mouse' && !useWalk.getState().touch) {
        try {
          const p = el.requestPointerLock?.() as unknown as Promise<void> | undefined;
          p?.catch?.(() => undefined);
        } catch {
          /* not allowed here (iframe, test browser): drag to look still works */
        }
      }
    };
    const onCancel = (e: PointerEvent) => {
      if (drag && e.pointerId === drag.id) drag = null;
    };
    const onMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== el) return;
      look(-e.movementX * LOCK_K, -e.movementY * LOCK_K);
    };
    const onLock = () => {
      const locked = document.pointerLockElement === el;
      useWalk.setState({ locked });
      // Losing the capture while the page still has focus means the person pressed Esc: leave the walk.
      if (!locked && wasLocked && !selfUnlock && document.hasFocus() && !document.hidden) exitWalk();
      wasLocked = locked;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey || useWalk.getState().tourOn) return;
      if (MOVE.has(e.code) || e.code === 'KeyE') fly.current = FLY_IN; // any key skips the fly-in
      if (MOVE.has(e.code)) {
        keys.current.add(e.code);
        if (!e.code.startsWith('Shift')) {
          e.preventDefault();
          e.stopPropagation();
        }
      } else if (e.code === 'KeyE') {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) actAt(null, true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys.current.delete(e.code);
      if (e.key === 'Shift') {
        keys.current.delete('ShiftLeft');
        keys.current.delete('ShiftRight');
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      // the studio shell may use Esc first (closing a panel); only an Esc nobody took leaves the walk
      if (e.key === 'Escape' && !e.defaultPrevented && !typing(e.target)) exitWalk();
    };
    const onBlur = () => keys.current.clear();
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onCancel);
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('pointerlockchange', onLock);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('keydown', onEsc);
    window.addEventListener('blur', onBlur);
    const prevTouch = el.style.touchAction;
    el.style.touchAction = 'none';
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onCancel);
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('pointerlockchange', onLock);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('keydown', onEsc);
      window.removeEventListener('blur', onBlur);
      el.style.touchAction = prevTouch;
      if (document.pointerLockElement === el) {
        selfUnlock = true;
        document.exitPointerLock();
      }
      useWalk.setState({ locked: false, aimDoor: null });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl]);

  useFrame((state, dtRaw) => {
    const cam = (camRef.current = sceneCam ?? ownRef.current);
    if (!cam || useWalk.getState().tourOn) return;
    const dt = Math.min(0.05, dtRaw);
    const doc = useDesign.getState().doc;
    const v = view.current;
    const s = st.current;
    // the scene's camera is not resized by r3f: keep its aspect and our field of view
    const aspect = state.size.width / Math.max(1, state.size.height);
    if (Math.abs(cam.aspect - aspect) > 1e-4 || cam.fov !== FOV || cam.near !== 0.05) {
      cam.aspect = aspect;
      cam.fov = FOV;
      cam.near = 0.05;
      cam.far = Math.max(cam.far, 400);
      cam.updateProjectionMatrix();
    }
    // fly-in: along the path at an eased pace, looking from the drawing's target round to the way in
    const fp = flyPath.current;
    if (fp && fly.current < FLY_IN) {
      fly.current = Math.min(FLY_IN, fly.current + dt);
      const u = fly.current / FLY_IN;
      const e = u * u * u * (u * (u * 6 - 15) + 10);
      const L = fp.s[fp.s.length - 1] * e;
      let i = 1;
      while (i < fp.s.length - 1 && fp.s[i] < L) i++;
      const f = (L - fp.s[i - 1]) / Math.max(1e-6, fp.s[i] - fp.s[i - 1]);
      cam.position.copy(fp.pts[i - 1]).lerp(fp.pts[i], Math.min(1, Math.max(0, f)));
      const k = Math.min(1, Math.max(0, (u - 0.15) / 0.7));
      cam.up.set(0, 1, 0);
      cam.lookAt(fp.look0.clone().lerp(fp.look1, k * k * (3 - 2 * k)));
      if (fly.current >= FLY_IN) cam.rotation.set(v.pitch, v.yaw, 0, 'YXZ');
      return;
    }
    const k = keys.current;
    let f = 0;
    let r = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) f += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) f -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) r += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) r -= 1;
    f += -joy.y;
    r += joy.x;
    const mag = Math.min(1, Math.hypot(f, r));
    const run = k.has('ShiftLeft') || k.has('ShiftRight') || Math.hypot(joy.x, joy.y) > 0.97;
    const speed = (run ? RUN_SPEED : WALK_SPEED) * mag;
    const fw = yawDir(v.yaw);
    const rt = { x: -fw.y, y: fw.x };
    let tx = fw.x * f + rt.x * r;
    let ty = fw.y * f + rt.y * r;
    const tl = Math.hypot(tx, ty);
    if (tl > 1e-6) {
      tx = (tx / tl) * speed;
      ty = (ty / tl) * speed;
    }
    const a = 1 - Math.exp(-11 * dt);
    v.vx += (tx - v.vx) * a;
    v.vy += (ty - v.vy) * a;
    if (Math.abs(v.vx) < 1e-4 && Math.abs(v.vy) < 1e-4 && mag === 0) v.vx = v.vy = 0;
    const want = { x: v.vx * dt, y: v.vy * dt };
    const stairs = stairsOf(doc);
    const next = walkStep(doc, s, want, openOf, stairs, leavesNow);
    const moved = Math.hypot(next.pos.x - s.pos.x, next.pos.y - s.pos.y);
    const wl = Math.hypot(want.x, want.y);
    // walking into a shut door pushes it open
    if (mag > 0.3 && wl > 1e-4 && moved < wl * 0.35) {
      const ahead = nearestDoorAhead(next.pos, { x: want.x / wl, y: want.y / wl }, doorsOf(doc, next.level), 0.75);
      if (ahead && (useWalk.getState().doorTarget[ahead.id] ?? 0) < 0.5) useWalk.getState().setDoor(ahead.id, 1);
    }
    st.current = next;
    if (next.level !== s.level) {
      useWalk.setState({ level: next.level });
      useDesign.getState().setLevel(next.level);
    }
    // eye height: quick on stairs, a soft step bob while walking
    const eyeT = next.floorY + EYE;
    v.eyeY += (eyeT - v.eyeY) * (1 - Math.exp(-(next.stairId ? 18 : 8) * dt));
    const sp = moved / Math.max(1e-4, dt);
    v.bob += sp * dt * ((2 * Math.PI) / 1.25);
    const bobY = Math.sin(v.bob * 2) * 0.012 * Math.min(1, sp / WALK_SPEED);
    cam.position.set(next.pos.x, v.eyeY + bobY, next.pos.y);
    cam.rotation.set(v.pitch, v.yaw, 0, 'YXZ');

    // crosshair hint: is a door in reach under it? (a few times a second)
    v.aimT += dt;
    if (v.aimT > 0.15) {
      v.aimT = 0;
      const rc = new THREE.Raycaster();
      rc.setFromCamera(new THREE.Vector2(0, 0), cam);
      const fy = levelZ(doc, next.level);
      const ray: Ray3 = { o: { x: rc.ray.origin.x, y: rc.ray.origin.z, z: rc.ray.origin.y - fy }, d: { x: rc.ray.direction.x, y: rc.ray.direction.z, z: rc.ray.direction.y } };
      const hit = pickDoor(ray, doorsOf(doc, next.level), openOf, 3.2, { caps: wallCapsules(doc, next.level), height: doc.footprint.ceiling }, leavesNow);
      const id: Id | null = hit?.id ?? null;
      if (id !== useWalk.getState().aimDoor) useWalk.setState({ aimDoor: id });
    }
  });

  return sceneCam ? null : <PerspectiveCamera ref={ownRef} makeDefault fov={FOV} near={0.05} far={400} />;
}

function bez(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, t: number): THREE.Vector3 {
  const u = 1 - t;
  return new THREE.Vector3()
    .addScaledVector(a, u * u * u)
    .addScaledVector(b, 3 * u * u * t)
    .addScaledVector(c, 3 * u * t * t)
    .addScaledVector(d, t * t * t);
}
