// The camera fit's half of the lifted callouts (blueprint, Callouts on). style/Callouts.tsx lays its copies out for the
// camera it sees (lifting them into one row over the house, sideways with their labels, capped 72 px under the top of
// the pane); this measures what it drew (copies and labels, on screen) and hands the rig extra world points to frame,
// so the copies have their row under the pane's toolbar and the labels stay in the view, like the export's hero.
// Steps (cameraMath.calloutFitStep): a new callout set refits once on what it measures; the same set only ever grows
// the fit (at most three times) while something still reaches into the top band or off a side; never shrinks, so the
// camera and the callout layout cannot chase each other.
// An explicit frame (site/'s whole-lot or cottage button, picker.frame, the user's orbit) wins: the rig counts it as
// the user's own view (RigApi.auto() false; an outside move is adopted on the rig's next frame), and every refit here
// is gated on auto(), so a measurement landing just after such a click only updates what a later refit frames.
import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { RigApi } from './CameraRig';
import { calloutFitStep, type CalloutFitState, type P3 } from './cameraMath';

/**
 * Pixels kept clear from the top of the pane when callouts are on: the pane's toolbar (about 44 px) and 72 px of clear
 * paper under it, so the lifted row floats like the export's hero instead of pressing on the toolbar (calloutFitStep
 * allows 6 px of slack before it grows the fit).
 */
export const CALLOUT_PAD_PX = 122;
const GROUP = 'design-style-callouts';
/** After an explicit frame request, automatic refits from here hold off at least this long. */
const EXPLICIT_HOLD_MS = 1500;

interface Measure {
  key: string;
  topPx: number;
  leftPx: number;
  rightPx: number;
  pts: P3[];
}

const v = new THREE.Vector3();
const box = new THREE.Box3();

/** What the callouts group draws now: copies' boxes and labels' rects, on screen and as world points. */
export function measureCallouts(group: THREE.Object3D | undefined, camera: THREE.Camera, w: number, h: number): Measure {
  const out: Measure = { key: '', topPx: Infinity, leftPx: Infinity, rightPx: -Infinity, pts: [] };
  if (!group || !group.visible) return out;
  const ids: string[] = [];
  const toPx = (p: THREE.Vector3) => {
    v.copy(p).project(camera);
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h, z: v.z };
  };
  const take = (x: number, y: number) => {
    out.topPx = Math.min(out.topPx, y);
    out.leftPx = Math.min(out.leftPx, x);
    out.rightPx = Math.max(out.rightPx, x);
  };
  for (const c of group.children) {
    const o = c as THREE.Object3D & { isSprite?: boolean; isLineSegments2?: boolean; isLine?: boolean; isLineSegments?: boolean };
    if (o.isLineSegments2 || o.isLine || o.isLineSegments || !o.visible) continue;
    if (o.isSprite) {
      // A label: a fixed size on screen (sizeAttenuation off), anchored at sprite.center.
      const s = o as THREE.Sprite;
      s.updateWorldMatrix(true, false);
      const p = toPx(v.setFromMatrixPosition(s.matrixWorld));
      const p11 = Math.abs(camera.projectionMatrix.elements[5]) || 1;
      const hp = s.scale.y * p11 * (h / 2), wp = s.scale.x * p11 * (h / 2);
      if (!(hp > 0 && wp > 0) || !Number.isFinite(p.x)) continue;
      const x0 = p.x - s.center.x * wp, y0 = p.y - (1 - s.center.y) * hp;
      const corners: [number, number][] = [[x0, y0], [x0 + wp, y0], [x0, y0 + hp], [x0 + wp, y0 + hp]];
      for (const [x, y] of corners) {
        take(x, y);
        // Back to the world at the label's depth (a conservative stand-in once the camera zooms out).
        v.set((x / w) * 2 - 1, 1 - (y / h) * 2, p.z).unproject(camera);
        out.pts.push([v.x, v.y, v.z]);
      }
      continue;
    }
    const id = (o.userData as { inkCallout?: unknown }).inkCallout;
    if (typeof id !== 'string') continue;
    box.setFromObject(o);
    if (box.isEmpty()) continue;
    ids.push(id);
    for (let k = 0; k < 8; k++) {
      v.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z);
      out.pts.push([v.x, v.y, v.z]);
      const p = toPx(v);
      take(p.x, p.y);
    }
  }
  out.key = ids.sort().join(',');
  if (!out.key) out.pts = [];
  return out;
}

/** The points moved up the screen by `px` pixels (in the world, at their own depth). */
function raised(pts: readonly P3[], camera: THREE.Camera, h: number, px: number): P3[] {
  if (!(px > 0.5)) return [];
  const a = new THREE.Vector3(0, 0, 0).unproject(camera);
  const b = new THREE.Vector3(0, (2 * px) / Math.max(1, h), 0).unproject(camera);
  const d = b.sub(a);
  return pts.map((p) => [p[0] + d.x, p[1] + d.y, p[2] + d.z] as P3);
}

export function CalloutFit({ rigRef, padPx = CALLOUT_PAD_PX }: { rigRef: React.MutableRefObject<RigApi | null>; padPx?: number }) {
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  const st = useRef<CalloutFitState & { settle: number; extra: P3[] }>({ key: '', grows: 0, settle: 0, extra: [] });
  // Callouts off: the rig forgets their room (the host's refit for the change runs after this).
  useEffect(() => () => rigRef.current?.setFitExtra([], false), [rigRef]);

  // After style/Callouts (mounted earlier, same priority): it has laid out for this frame's camera.
  const lastSize = useRef('');
  useFrame(({ camera, size }) => {
    const rig = rigRef.current;
    if (!rig) return;
    // A resized pane (3D ↔ Split, the divider): what was measured was for the old size. Frame without it at once,
    // then measure again as for a new set.
    const sz = `${size.width}x${size.height}`;
    if (lastSize.current !== sz) {
      const had = lastSize.current !== '';
      lastSize.current = sz;
      if (had && st.current.key) {
        st.current = { key: '', grows: 0, settle: 0, extra: [] };
        rig.setFitExtra([], rig.auto(), true);
        invalidate();
        return;
      }
    }
    if (rig.busy()) return;
    // Framed explicitly a moment ago (the whole-lot click right after a pane switch): let that frame be, and keep
    // the measurement for later refits only.
    const at = rig.explicitAt();
    const explicit = !rig.auto() || (at > 0 && performance.now() - at < EXPLICIT_HOLD_MS);
    const m = measureCallouts(scene.getObjectByName(GROUP), camera, size.width, size.height);
    const s = st.current;
    // Two quiet frames after anything changes, so the layout has settled for this camera.
    if (m.key !== s.key && s.settle < 2) {
      s.settle++;
      invalidate();
      return;
    }
    const step = calloutFitStep(s, { key: m.key, topPx: m.topPx, leftPx: m.leftPx, rightPx: m.rightPx, width: size.width, padPx });
    if (step === 'hold') {
      s.settle = 0;
      return;
    }
    s.settle = 0;
    // The user's own view is theirs: only a new set (or none) updates what a later refit frames.
    if (step === 'grow' && explicit) return;
    if (step === 'reset') {
      st.current = { key: '', grows: 0, settle: 0, extra: [] };
      rig.setFitExtra([], !explicit);
      return;
    }
    if (step === 'fit') st.current = { key: m.key, grows: 0, settle: 0, extra: m.pts };
    // A grow frames what is drawn now (not the union with earlier, closer measurements: labels are a fixed size on
    // screen, so older ones over-state the room once zoomed out). It still only moves a bounded number of times.
    // Copies Callouts capped under the top of the view rise again once there is room (a tiered row): the grow frames
    // the drawing raised by half of what was missing as well, so a step or two settles it instead of a creeping zoom.
    else st.current = { ...s, grows: s.grows + 1, extra: [...m.pts, ...raised(m.pts, camera, size.height, Math.max(0, padPx - m.topPx) / 2)] };
    rig.setFitExtra(st.current.extra, !explicit);
    invalidate();
  });
  return null;
}
