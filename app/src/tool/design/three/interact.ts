// Pointer work in the 3D view: hover, click to select (Shift/Cmd adds), drag items across the floor (core's
// snapping: wall faces, other items, the grid; Alt = free), slide doors and windows along their walls (or onto the
// next wall), turn an item with its ring (15° steps; Shift = free), double-click a wall (or a room's floor) to select
// it. Drags are transient edits with one commit on release, so a drag is one undo step; Esc (the shell's, or ours
// when the shell is not there) puts the doc back.
import { useMemo, useRef, useState } from 'react';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { snapItem, type SnapGuide } from '../geometry';
import { moveItems, moveOpening, setRotation } from '../ops';
import { levelZ, type DesignDoc, type Id, type Vec2 } from '../model';
import { useDesign } from '../store';
import type { RigApi } from './CameraRig';
import type { EventFor, EvProps } from './events';
import { rotToward } from './sceneOps';

type DragKind = 'item' | 'opening' | 'rotate';
interface Drag {
  kind: DragKind;
  id: Id;
  x0: number;
  y0: number;
  started: boolean;
  /** Height of the horizontal plane the pointer is read on. */
  planeY: number;
  /** Height the snap guides are drawn at (the item's floor). */
  floorY: number;
  base: DesignDoc;
  grab: Vec2;
  ids: Id[];
  start: Vec2;
  /** An edit of this drag opened a transient run (core skips edits that change nothing). */
  edited: boolean;
}

export interface Interaction {
  ev: EventFor;
  onRingDown: (e: ThreeEvent<PointerEvent>, id: Id) => void;
  /** Click handler that only stops the click going on to what is behind (gizmos). */
  swallow: (e: ThreeEvent<MouseEvent>) => void;
  guides: { list: SnapGuide[]; y: number } | null;
  dragging: () => boolean;
  /** End a drag from outside (Esc in the view). */
  cancel: () => void;
  /** Plan point under a screen point on a horizontal plane at world height y. */
  planeAt: (clientX: number, clientY: number, y: number) => Vec2 | null;
}

const STEP = Math.PI / 12;
const CLICK_PX = 4;

export function useInteraction(rigRef: React.MutableRefObject<RigApi | null>, enabled: boolean): Interaction {
  const get = useThree((s) => s.get);
  const [guides, setGuides] = useState<Interaction['guides']>(null);
  const drag = useRef<Drag | null>(null);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const api = useMemo(() => {
    const ray = new THREE.Raycaster();
    const plane = new THREE.Plane();
    const ndc = new THREE.Vector2();
    const hit = new THREE.Vector3();

    const planeAt = (cx: number, cy: number, y: number): Vec2 | null => {
      const { camera, gl } = get();
      const r = gl.domElement.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      plane.set(new THREE.Vector3(0, 1, 0), -y);
      const p = ray.ray.intersectPlane(plane, hit);
      if (!p) return null;
      // Ignore hits absurdly far off (a ray grazing the plane).
      if (Math.abs(p.x) > 1e4 || Math.abs(p.z) > 1e4) return null;
      return { x: p.x, y: p.z };
    };

    const setCursor = (c: string) => {
      const el = get().gl.domElement;
      if (el.style.cursor !== c) el.style.cursor = c;
    };

    /** Metres per screen pixel at the target (snap capture distance). */
    const mpp = () => {
      const p = rigRef.current?.pose();
      return p ? p.viewH / Math.max(1, get().size.height) : 0.01;
    };

    const end = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      const rig = rigRef.current;
      if (rig) rig.controls.enabled = useDesign.getState().camera !== 'walk';
      drag.current = null;
      setGuides(null);
      setCursor('');
    };

    const onMove = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const s = useDesign.getState();
      if (!d.started) {
        if (Math.hypot(ev.clientX - d.x0, ev.clientY - d.y0) < CLICK_PX) return;
        d.started = true;
        if (d.kind !== 'rotate' && !s.selection.includes(d.id)) s.select([d.id]);
        setCursor(d.kind === 'rotate' ? 'grabbing' : 'move');
      } else if (d.edited && !s.pending) {
        // Someone ended the run (Esc → cancel, or an undo): stop following the pointer.
        end();
        return;
      }
      const edit = (fn: (doc: DesignDoc) => DesignDoc) => {
        s.edit(fn, { transient: true });
        if (useDesign.getState().pending) d.edited = true;
      };
      const p = planeAt(ev.clientX, ev.clientY, d.planeY);
      if (!p) return;
      if (d.kind === 'rotate') {
        const it = d.base.items.find((i) => i.id === d.id);
        if (!it) return;
        const r = rotToward(it.pos, p, ev.shiftKey ? 0 : STEP);
        edit(() => setRotation(d.base, d.id, r));
        return;
      }
      if (d.kind === 'opening') {
        edit(() => moveOpening(d.base, d.id, p));
        return;
      }
      const it = d.base.items.find((i) => i.id === d.id);
      if (!it) return;
      const want = { x: d.start.x + p.x - d.grab.x, y: d.start.y + p.y - d.grab.y };
      let at = want;
      let list: SnapGuide[] = [];
      if (!ev.altKey) {
        try {
          const r = snapItem(d.base, it, want, { exclude: d.ids, tol: Math.max(0.05, mpp() * 10), grid: 0.05 });
          at = r.p;
          list = r.guides;
        } catch {
          at = want;
        }
      }
      edit(() => moveItems(d.base, d.ids, { x: at.x - d.start.x, y: at.y - d.start.y }));
      setGuides(list.length ? { list, y: d.floorY } : null);
    };

    const onUp = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const s = useDesign.getState();
      if (d.started) {
        if (s.pending) s.commit();
      } else if (d.kind !== 'rotate') {
        const add = ev.shiftKey || ev.metaKey || ev.ctrlKey;
        if (add) s.select(s.selection.includes(d.id) ? s.selection.filter((x) => x !== d.id) : [...s.selection, d.id]);
        else s.select([d.id]);
      }
      end();
    };

    const begin = (e: ThreeEvent<PointerEvent>, d: Omit<Drag, 'x0' | 'y0' | 'started' | 'base' | 'edited'>) => {
      const rig = rigRef.current;
      if (rig) rig.controls.enabled = false;
      drag.current = { ...d, x0: e.nativeEvent.clientX, y0: e.nativeEvent.clientY, started: false, edited: false, base: useDesign.getState().doc };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    };

    /** A press the view should take (left button, editing, not walking or placing). */
    const takes = (e: ThreeEvent<PointerEvent>) => {
      if (!enabledRef.current || e.button !== 0 || drag.current) return false;
      const s = useDesign.getState();
      return s.camera !== 'walk' && !s.placing;
    };

    const downItem = (e: ThreeEvent<PointerEvent>, id: Id) => {
      if (!takes(e)) return;
      const s = useDesign.getState();
      const it = s.doc.items.find((i) => i.id === id);
      if (!it) return;
      e.stopPropagation();
      const movable = (x: Id) => s.doc.items.some((i) => i.id === x && !i.locked);
      const ids = (s.selection.includes(id) ? s.selection : [id]).filter(movable);
      begin(e, { kind: 'item', id, planeY: e.point.y, floorY: levelZ(s.doc, it.level) + it.elev, grab: { x: e.point.x, y: e.point.z }, ids, start: it.pos });
    };

    const downOpening = (e: ThreeEvent<PointerEvent>, id: Id) => {
      if (!takes(e)) return;
      const s = useDesign.getState();
      const o = s.doc.openings.find((x) => x.id === id);
      const w = o && s.doc.walls.find((x) => x.id === o.wallId);
      if (!o || !w) return;
      e.stopPropagation();
      begin(e, { kind: 'opening', id, planeY: e.point.y, floorY: levelZ(s.doc, w.level), grab: { x: e.point.x, y: e.point.z }, ids: [id], start: { x: 0, y: 0 } });
    };

    const onRingDown = (e: ThreeEvent<PointerEvent>, id: Id) => {
      if (!takes(e)) return;
      const s = useDesign.getState();
      const it = s.doc.items.find((i) => i.id === id);
      if (!it || it.locked) return;
      e.stopPropagation();
      begin(e, { kind: 'rotate', id, planeY: e.point.y, floorY: e.point.y, grab: { x: e.point.x, y: e.point.z }, ids: [id], start: it.pos });
    };

    const hoverable = (kind: string) => kind === 'item' || kind === 'opening' || kind === 'wall';
    const swallow = (e: ThreeEvent<MouseEvent>) => {
      if (enabledRef.current) e.stopPropagation();
    };

    const ev: EventFor = (kind, id) => {
      const over = (e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        if (!enabledRef.current || drag.current) return;
        const s = useDesign.getState();
        const h = hoverable(kind) ? id : null;
        if (s.hover !== h) s.setHover(h);
        if (!s.placing) setCursor(kind === 'item' || kind === 'opening' ? 'pointer' : '');
      };
      const out = () => {
        if (drag.current) return;
        const s = useDesign.getState();
        if (id && s.hover === id) s.setHover(null);
        if (!s.placing) setCursor('');
      };
      const clear = (e: ThreeEvent<MouseEvent>) => {
        if (!enabledRef.current || e.delta > CLICK_PX) return;
        e.stopPropagation();
        const s = useDesign.getState();
        if (s.camera === 'walk' || s.placing) return;
        if (kind === 'wall' && id && s.selection.includes(id)) return;
        if (s.selection.length && !(e.shiftKey || e.metaKey)) s.select([]);
      };
      const pick = (e: ThreeEvent<MouseEvent>) => {
        if (!enabledRef.current || !id) return;
        e.stopPropagation();
        const s = useDesign.getState();
        if (s.camera === 'walk' || s.placing) return;
        s.select([id], e.shiftKey || e.metaKey);
      };
      const props: EvProps = { onPointerOver: over, onPointerOut: out };
      if (kind === 'item' || kind === 'opening') {
        props.onPointerDown = (e) => (kind === 'item' ? downItem(e, id!) : downOpening(e, id!));
        // The press did the work (pointer down/up): keep the click from reaching the floor behind (which clears).
        props.onClick = swallow;
        props.onDoubleClick = swallow;
      } else {
        // The nearest thing under the pointer takes the press: a wall in front of a sofa is not a press on the sofa.
        props.onPointerDown = (e) => {
          if (takes(e)) e.stopPropagation();
        };
        props.onClick = clear;
        if ((kind === 'wall' || kind === 'floor') && id) props.onDoubleClick = pick;
      }
      return props;
    };

    const cancel = () => {
      if (!drag.current) return;
      const s = useDesign.getState();
      if (s.pending) s.cancel();
      end();
    };

    return { ev, onRingDown, swallow, dragging: () => !!drag.current, cancel, planeAt };
  }, [get, rigRef]);
  return { ...api, guides };
}
