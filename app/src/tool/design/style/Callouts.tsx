// Exploded callouts in the 3D view (blueprint): for every item with `lift` (while the store's explode is on), a copy
// of the item as the 3D view built it, raised above the building (callouts.ts places them), a dashed ink leader
// from the copy down to the real item (which stays in place) and an uppercase label beside the copy. The copies get
// outlines like everything else; leaders and labels sit on OVERLAY_LAYER, drawn on top of the lines.
// The copies share the item's geometry and materials, cannot be picked, and carry kind 'helper' tags so nothing
// that looks items up in the scene finds them.
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { BLUEPRINT } from '../contracts';
import type { DesignDoc, Item } from '../model';
import { useDesign, type CameraMode } from '../store';
import { LABEL_PX, autoLiftPicks, nextTier, placeLabel, buildingTop, calloutText, clearRise, labelCanvas, layoutCallouts, outlineTop, lineHitsRect, type Box3Like, type P2, type Rect } from './calloutLayout';
import { catalogName } from './finishLink';
import { OVERLAY_LAYER, ownTag } from './tags';

interface Entry {
  id: string;
  source: THREE.Object3D;
  sig: string;
  clone: THREE.Object3D;
  leader: LineSegments2;
  label: THREE.Sprite;
  text: string;
}

/** A cheap fingerprint of an item's built object, so a rebuilt item gets a fresh copy. */
function signature(o: THREE.Object3D): string {
  let s = '';
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.isMesh) s += `${m.geometry.id}.${Array.isArray(m.material) ? m.material.map((x) => x.id).join(',') : m.material.id};`;
  });
  return s;
}

function copyOf(source: THREE.Object3D, id: string): THREE.Object3D {
  const c = source.clone(true);
  c.traverse((o) => {
    const t = ownTag(o);
    if (t) {
      if ((o.userData as { tag?: unknown }).tag) o.userData.tag = { ...t, kind: 'helper' };
      else o.userData.kind = 'helper';
    }
    o.userData.inkCallout = id;
    o.raycast = () => {};
  });
  c.matrixAutoUpdate = false;
  return c;
}

const ink = () => BLUEPRINT.ink;

// three/'s own rule for the top of the drawn building (which walls the camera cuts), when it is there.
type CalloutTopFn = (doc: DesignDoc, cutaway: number | null, level: number, camera?: CameraMode) => number;
const VIEW = Object.values(import.meta.glob<Record<string, unknown>>('../three/sceneView.ts', { eager: true }))[0];
const viewTop = typeof VIEW?.calloutTop === 'function' ? (VIEW.calloutTop as CalloutTopFn) : null;
function drawnTop(doc: DesignDoc, cutaway: number | null, level: number, camera: CameraMode): number {
  if (viewTop) {
    try {
      const v = viewTop(doc, cutaway, level, camera);
      if (Number.isFinite(v)) return v;
    } catch {
      /* fall back */
    }
  }
  return buildingTop(doc, cutaway, level);
}

/**
 * What a host (the presentation board's offscreen renders) can set instead of reading the store: which items are
 * lifted, their label text, and the view the copies are placed for. Each field left out falls back to the store.
 */
export interface CalloutOverrides {
  /** The items to lift (default: the doc's `lift` items, else the key pieces when explode is on). */
  items?: Item[];
  /** Label text for an item (default: its label or catalog name, in capitals). */
  textOf?: (item: Item) => string;
  /** The view the drawing is cut for (default: the store's cut-away, level and camera). */
  view?: { cutaway: number | null; level: number; camera: CameraMode };
  /** Paper behind the labels' halo (default white). */
  paper?: string;
}

export function Callouts({ inkColor = ink(), dash = BLUEPRINT.dash as readonly number[], overrides }: { inkColor?: string; dash?: readonly number[]; overrides?: CalloutOverrides }) {
  const { scene, camera, gl, size } = useThree();
  const root = useMemo(() => {
    const g = new THREE.Group();
    g.name = 'design-style-callouts';
    return g;
  }, []);
  const entries = useRef(new Map<string, Entry>());
  const tiered = useRef({ key: '', on: false });

  const drop = (e: Entry) => {
    root.remove(e.clone, e.leader, e.label);
    e.leader.geometry.dispose();
    (e.leader.material as THREE.Material).dispose();
    e.label.material.map?.dispose();
    e.label.material.dispose();
  };

  useEffect(() => {
    scene.add(root);
    const map = entries.current;
    return () => {
      scene.remove(root);
      map.forEach(drop);
      map.clear();
    };
  }, [scene, root]); // eslint-disable-line react-hooks/exhaustive-deps

  const v = useMemo(() => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), p: new THREE.Vector3(), box: new THREE.Box3(), m: new THREE.Matrix4(), buf: new THREE.Vector2() }), []);

  useFrame(() => {
    const st = useDesign.getState();
    const doc = st.doc;
    const view = overrides?.view;
    const s = { explode: st.explode, cutaway: view ? view.cutaway : st.cutaway, level: view?.level ?? st.level, camera: view?.camera ?? st.camera };
    // The items marked `lift`, or, when none is, a few key pieces of the level in view (the reference look).
    const marked = doc.items.filter((i) => i.lift);
    const lifted = overrides?.items ?? (!s.explode ? [] : marked.length ? marked : autoLiftPicks(doc.items, s.level));
    const map = entries.current;

    // The real items as the 3D view built them.
    const want = new Set(lifted.map((i) => i.id));
    const found = new Map<string, THREE.Object3D>();
    if (want.size) {
      const walk = (o: THREE.Object3D) => {
        if (o === root) return;
        const t = ownTag(o);
        if (t?.kind === 'item' && t.id && want.has(t.id) && !found.has(t.id)) {
          found.set(t.id, o);
          return;
        }
        for (const c of o.children) walk(c);
      };
      walk(scene);
    }
    for (const [id, e] of map)
      if (!found.has(id)) {
        drop(e);
        map.delete(id);
      }
    if (!found.size) return;

    // Boxes, then where the copies go.
    const items = lifted.filter((i) => found.has(i.id));
    const top = Math.max(...items.map((i) => drawnTop(doc, s.cutaway, i.level, s.camera)));
    const clearance = 0.8;
    // Seen from the side (axon, orbit), a copy should also clear the building on screen: its lowest point above the
    // projected top outline of the walls, like the reference drawing where the callouts float over the house.
    const fp = doc.footprint;
    const toPx = (x: number, y: number, z: number): P2 => {
      const q = v.p.set(x, y, z).project(camera); // its own scratch: callers hold v.a / v.b
      return [((q.x + 1) / 2) * size.width, ((1 - q.y) / 2) * size.height];
    };
    const sideView = s.camera !== 'top' && s.camera !== 'walk';
    const roomV = scene.getObjectByName('design-root')?.userData.calloutRoom;
    const room = typeof roomV === 'number' && roomV > 0 ? roomV : null;
    const outline = sideView ? [toPx(0, top, 0), toPx(fp.w, top, 0), toPx(fp.w, top, fp.d), toPx(0, top, fp.d)] : [];
    const boxes: { id: string; box: Box3Like; minBottom?: number }[] = [];
    for (const it of items) {
      const src = found.get(it.id)!;
      src.updateWorldMatrix(true, true);
      v.box.setFromObject(src);
      if (v.box.isEmpty()) continue;
      const b = { min: v.box.min.toArray(), max: v.box.max.toArray() } as Box3Like;
      let minBottom: number | undefined;
      if (sideView) {
        const b0 = top + clearance;
        const corners = [0, 1, 2, 3].map((k) => toPx(k & 1 ? b.max[0] : b.min[0], b0, k & 2 ? b.max[2] : b.min[2]));
        const xs = corners.map((c) => c[0]);
        const low = Math.max(...corners.map((c) => c[1]));
        const edge = outlineTop(outline, Math.min(...xs), Math.max(...xs));
        const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
        const pxPerM = toPx(cx, b0, cz)[1] - toPx(cx, b0 + 1, cz)[1];
        // ...but never off the top of the view (28 px kept for the label), nor past the room the host's camera fit
        // leaves (design-root userData.calloutRoom, metres over the drawn top), when it says.
        const hh = b.max[1] - b.min[1];
        const highest = Math.min(...[0, 1, 2, 3].map((k) => toPx(k & 1 ? b.max[0] : b.min[0], b0 + hh, k & 2 ? b.max[2] : b.min[2])[1]));
        const inFrame = pxPerM > 1e-6 ? b0 + (highest - 28) / pxPerM : b0;
        if (edge !== null) minBottom = Math.max(b0, Math.min(b0 + clearRise(low, edge, pxPerM), inFrame, room !== null ? top + room - hh : Infinity));
      }
      boxes.push({ id: it.id, box: b, minBottom });
    }
    // Several copies: they float in one row over the whole house (the reference look), every copy's lowest point
    // above one horizon just over the outline across all their spots, so the leaders can fan out under them.
    let horizon: number | null = null;
    if (sideView && boxes.length > 1) {
      const spot = (b: Box3Like) => toPx((b.min[0] + b.max[0]) / 2, b.max[1], (b.min[2] + b.max[2]) / 2);
      const xs = boxes.map((x) => spot(x.box)[0]);
      const e = outlineTop(outline, Math.min(...xs) - 1, Math.max(...xs) + 1);
      if (e !== null) {
        horizon = e - 18;
        for (const x of boxes) {
          const b = x.box;
          const b0 = Math.max(top + clearance, x.minBottom ?? -Infinity);
          const corners = [0, 1, 2, 3].map((k) => toPx(k & 1 ? b.max[0] : b.min[0], b0, k & 2 ? b.max[2] : b.min[2]));
          const low = Math.max(...corners.map((c) => c[1]));
          const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
          const pxPerM = toPx(cx, b0, cz)[1] - toPx(cx, b0 + 1, cz)[1];
          // Never so high that the copy leaves the top of the view (72 px keeps the pane's toolbar clear).
          const hh = b.max[1] - b.min[1];
          const highest = Math.min(...[0, 1, 2, 3].map((k) => toPx(k & 1 ? b.max[0] : b.min[0], b0 + hh, k & 2 ? b.max[2] : b.min[2])[1]));
          const cap = pxPerM > 1e-6 ? b0 + Math.max(0, (highest - 72) / pxPerM) : b0;
          x.minBottom = Math.min(b0 + clearRise(low, horizon, pxPerM, 22), Math.max(b0, cap));
        }
      }
    }
    const places = new Map(layoutCallouts(boxes, { buildingTop: top, clearance, margin: 0.45 }).map((p) => [p.id, p]));
    // For hosts that fit the camera: the highest copy.
    root.userData.top = Math.max(top, ...[...places.values()].map((p) => p.top));
    // ...and each copy's top (world y) by item id, for hosts that frame the picture on them.
    root.userData.places = Object.fromEntries([...places.values()].map((p) => [p.id, p.top]));

    // The middle of the drawing on screen (the footprint's centre, halfway up the walls).
    const mid = new THREE.Vector3(fp.w / 2, top / 2, fp.d / 2).project(camera);
    gl.getDrawingBufferSize(v.buf);
    const dpr = v.buf.y / Math.max(1, size.height);
    const p11 = Math.abs(camera.projectionMatrix.elements[5]) || 1;
    // Spread the copies sideways so each has its own column (copy + its label), like the reference drawing: in
    // screen x order of their real spots, at least COL_GAP px apart, the row centred on where they want to be and
    // kept in the view. A copy moved sideways gets a bent leader. (Only side views; top and walk stay put.)
    const shiftOf = new Map<string, number>();
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    right.y = 0;
    if (right.lengthSq() > 1e-8) right.normalize();
    if (sideView && right.lengthSq() > 0.5 && items.length > 1) {
      const textOfIt = (it: Item) => (overrides?.textOf ? overrides.textOf(it) : calloutText(it.label, catalogName(it.type)));
      const hPx0 = LABEL_PX * 1.5 + 6;
      const cols = [] as { id: string; want: number; w: number; x: number; y0: number; y1: number }[];
      for (const it of items) {
        const place = places.get(it.id);
        const box = boxes.find((b) => b.id === it.id)?.box;
        if (!place || !box) continue;
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let k = 0; k < 8; k++) {
          const [sx, sy] = toPx(k & 1 ? box.max[0] : box.min[0], k & 4 ? place.top : place.bottom, k & 2 ? box.max[2] : box.min[2]);
          x0 = Math.min(x0, sx), x1 = Math.max(x1, sx), y0 = Math.min(y0, sy), y1 = Math.max(y1, sy);
        }
        const aspect = (map.get(it.id)?.label.userData.aspect as number | undefined) ?? (textOfIt(it).length * LABEL_PX * 0.86 + 6) / hPx0;
        const lw = hPx0 * aspect + 12;
        const left = (x0 + x1) / 2 < ((mid.x + 1) / 2) * size.width;
        // The column: the copy and its label on the outer side.
        const c0 = left ? x0 - lw : x0, c1 = left ? x1 : x1 + lw;
        cols.push({ id: it.id, want: c0, w: c1 - c0, x: c0, y0, y1 });
      }
      cols.sort((a, b) => a.want + a.w / 2 - (b.want + b.w / 2));
      const COL_GAP = 12;
      // Too many for one row in this view: the inner ones go up a tier (raised by the tallest copy and a gap).
      const rowW = cols.reduce((t, c) => t + c.w, 0) + COL_GAP * (cols.length - 1);
      // Per set of pieces, with hysteresis: up when the row does not fit, back to one row only once it fits with
      // 40 px to spare (three/CalloutFit zooms out to make room and never back in for the same set, so the flag
      // cannot flicker, but a first frame while the camera is still tight no longer keeps the second tier).
      const key = cols.map((c) => c.id).sort().join(',');
      if (tiered.current.key !== key) tiered.current = { key, on: false };
      tiered.current.on = nextTier(tiered.current.on, cols.length, rowW, size.width - 24);
      if (cols.length > 2 && tiered.current.on) {
        const tier = Math.max(...cols.map((c) => c.y1 - c.y0)) + 30;
        cols.forEach((c, i) => {
          // The inner ones go up, the outer ones stay low: steep inner legs pass over the flat outer ones.
          if (Math.min(i, cols.length - 1 - i) < 1) return;
          const place = places.get(c.id)!;
          const box = boxes.find((b) => b.id === c.id)!.box;
          const cx = (box.min[0] + box.max[0]) / 2, cz = (box.min[2] + box.max[2]) / 2;
          const pxPerM = toPx(cx, place.bottom, cz)[1] - toPx(cx, place.bottom + 1, cz)[1];
          if (pxPerM <= 1e-6) return;
          // ...but not off the top of the view (the studio's 3D pane does not refit its camera; 72 px leaves the
          // pane's toolbar clear).
          const up = Math.max(0, Math.min(tier, c.y0 - 72));
          if (up < 1) return;
          const d = up / pxPerM;
          places.set(c.id, { ...place, lift: place.lift + d, bottom: place.bottom + d, top: place.top + d });
          c.y0 -= up;
          c.y1 -= up;
        });
        root.userData.top = Math.max(top, ...[...places.values()].map((p) => p.top));
        root.userData.places = Object.fromEntries([...places.values()].map((p) => [p.id, p.top]));
      }
      // Forward pass: no overlap with the one before (when their heights overlap on screen).
      for (let i = 1; i < cols.length; i++) {
        // Copies keep the order of their spots across tiers too (centres at least 28 px apart), so legs never cross.
        const p0 = cols[i - 1], b0 = cols[i];
        b0.x = Math.max(b0.x, p0.x + p0.w / 2 + 28 - b0.w / 2);
        for (let j = 0; j < i; j++) {
          const a = cols[j], b = cols[i];
          if (a.y0 > b.y1 + 6 || b.y0 > a.y1 + 6) continue;
          b.x = Math.max(b.x, a.x + a.w + COL_GAP);
        }
      }
      // Centre the row on where it wanted to be, then keep it in the view.
      const pushed = cols.filter((c) => c.x !== c.want);
      if (pushed.length) {
        const mean = cols.reduce((s2, c) => s2 + (c.x - c.want), 0) / cols.length;
        for (const c of cols) c.x -= mean;
        const lo = Math.min(...cols.map((c) => c.x)), hi = Math.max(...cols.map((c) => c.x + c.w));
        const dx = lo < 10 ? 10 - lo : hi > size.width - 10 ? Math.max(10 - lo, size.width - 10 - hi) : 0;
        for (const c of cols) c.x += dx;
      }
      // Pixels to metres along the screen's right, at each copy.
      for (const c of cols) {
        const dPx = c.x - c.want;
        if (Math.abs(dPx) < 0.5) continue;
        const box = boxes.find((b) => b.id === c.id)!.box;
        const place = places.get(c.id)!;
        const cx = (box.min[0] + box.max[0]) / 2, cz = (box.min[2] + box.max[2]) / 2, cy = place.bottom;
        const pxPerM = toPx(cx + right.x, cy, cz + right.z)[0] - toPx(cx, cy, cz)[0];
        if (pxPerM > 1e-6) shiftOf.set(c.id, dPx / pxPerM);
      }
    }
    root.userData.shifts = Object.fromEntries(shiftOf);
    const labels: { e: Entry; left: boolean; aspect: number; lo: THREE.Vector3; hi: THREE.Vector3 }[] = [];
    // Each leader as drawn (world): its ends and, for a bent one, the knee's height and the range it may move in.
    const legs: { e: Entry; a: THREE.Vector3; b: THREE.Vector3; knee: { y: number; lo: number; hi: number } | null }[] = [];
    const copies: { x0: number; x1: number; y0: number; y1: number }[] = [];
    for (const it of items) {
      const src = found.get(it.id)!;
      const place = places.get(it.id);
      const box = boxes.find((b) => b.id === it.id)?.box;
      if (!place || !box) continue;
      const sig = signature(src);
      let e = map.get(it.id);
      if (!e || e.source !== src || e.sig !== sig) {
        if (e) drop(e);
        const leader = new LineSegments2(
          new LineSegmentsGeometry(),
          new LineMaterial({ color: inkColor, linewidth: 1, dashed: true, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }),
        );
        leader.layers.set(OVERLAY_LAYER);
        leader.renderOrder = 10;
        leader.frustumCulled = false;
        const label = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false, sizeAttenuation: false }));
        label.layers.set(OVERLAY_LAYER);
        label.center.set(0, 0.5);
        label.renderOrder = 11;
        label.frustumCulled = false;
        e = { id: it.id, source: src, sig, clone: copyOf(src, it.id), leader, label, text: '' };
        root.add(e.clone, leader, label);
        map.set(it.id, e);
      }
      // The copy: the real item moved up.
      const sh = shiftOf.get(it.id) ?? 0;
      const sx0 = right.x * sh, sz0 = right.z * sh;
      e.clone.matrix.makeTranslation(sx0, place.lift, sz0).multiply(src.matrixWorld);
      e.clone.matrixWorldNeedsUpdate = true;

      // The leader: from under the copy to the top of the real item, dashed in screen pixels.
      const cx = (box.min[0] + box.max[0]) / 2, cz = (box.min[2] + box.max[2]) / 2;
      v.a.set(cx, box.max[1] + 0.04, cz);
      v.b.set(cx + sx0, place.bottom - 0.06, cz + sz0);
      const geo = e.leader.geometry as LineSegmentsGeometry;
      if (sh) {
        // Straight up from the item until it clears the building's outline on screen, then out to the copy moved
        // aside. Copies keep the screen order of their spots, so these fanned legs do not cross.
        const [ax, ay] = toPx(cx, box.max[1], cz);
        const edge = horizon !== null ? horizon + 16 : sideView ? outlineTop(outline, ax - 1, ax + 1) : null;
        const pxPerMv = ay - toPx(cx, box.max[1] + 1, cz)[1];
        let kneeY = box.max[1] + 0.3;
        if (edge !== null && pxPerMv > 1e-6) kneeY = box.max[1] + Math.max(0.3, (ay - (edge - 16)) / pxPerMv);
        kneeY = Math.min(kneeY, place.bottom - 0.15);
        geo.setPositions([v.a.x, v.a.y, v.a.z, cx, kneeY, cz, cx, kneeY, cz, v.b.x, v.b.y, v.b.z]);
        legs.push({ e, a: v.a.clone(), b: v.b.clone(), knee: { y: kneeY, lo: box.max[1] + 0.3, hi: place.bottom - 0.15 } });
      } else {
        geo.setPositions([v.a.x, v.a.y, v.a.z, v.b.x, v.b.y, v.b.z]);
        legs.push({ e, a: v.a.clone(), b: v.b.clone(), knee: null });
      }
      e.leader.computeLineDistances();
      const pxLen = v.a.clone().project(camera).sub(v.b.clone().project(camera)).multiply(new THREE.Vector3(size.width / 2, size.height / 2, 0)).length();
      const worldPerPx = pxLen > 1e-3 ? v.a.distanceTo(v.b) / pxLen : 0.01;
      const lm = e.leader.material as LineMaterial;
      lm.dashSize = dash[0] * worldPerPx;
      lm.gapSize = dash[1] * worldPerPx;
      lm.linewidth = 1.1 * dpr;
      lm.userData.cssWidth = 1.1;
      lm.resolution.set(v.buf.x, v.buf.y);
      lm.color.set(inkColor);

      // The label: right of the copy, halfway up, a fixed size on screen.
      const text = overrides?.textOf ? overrides.textOf(it) : calloutText(it.label, catalogName(it.type));
      if (text !== e.text) {
        const pic = labelCanvas(text, inkColor, overrides?.paper);
        if (pic) {
          e.label.material.map?.dispose();
          const tex = new THREE.CanvasTexture(pic.canvas);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = 4;
          e.label.material.map = tex;
          e.label.material.needsUpdate = true;
          e.label.userData.aspect = pic.aspect;
        }
        e.text = text;
      }
      // Beside the copy, on the side away from the middle of the drawing (labels run into white space): the
      // copy's corner farthest out on that side, halfway up, 10 px clear.
      let lo = Infinity, hi = -Infinity, cx2 = 0;
      const out = { lo: new THREE.Vector3(), hi: new THREE.Vector3() };
      for (let k = 0; k < 8; k++) {
        v.a.set((k & 1 ? box.max[0] : box.min[0]) + sx0, (place.bottom + place.top) / 2, (k & 2 ? box.max[2] : box.min[2]) + sz0);
        const sx = v.a.clone().project(camera).x;
        cx2 += sx / 8;
        if (sx < lo) (lo = sx), out.lo.copy(v.a);
        if (sx > hi) (hi = sx), out.hi.copy(v.a);
      }
      const hgt = ((LABEL_PX * 1.5 + 6) * 2) / (p11 * Math.max(1, size.height));
      const aspect = (e.label.userData.aspect as number) ?? 4;
      e.label.scale.set(hgt * aspect, hgt, 1);
      labels.push({ e, left: cx2 < mid.x, aspect, lo: out.lo.clone(), hi: out.hi.clone() });
      // The copy's box on screen: labels keep off it.
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let k = 0; k < 8; k++) {
        v.a.set((k & 1 ? box.max[0] : box.min[0]) + sx0, k & 4 ? place.top : place.bottom, (k & 2 ? box.max[2] : box.min[2]) + sz0).project(camera);
        const sx = ((v.a.x + 1) / 2) * size.width, sy = ((1 - v.a.y) / 2) * size.height;
        x0 = Math.min(x0, sx);
        x1 = Math.max(x1, sx);
        y0 = Math.min(y0, sy);
        y1 = Math.max(y1, sy);
      }
      copies.push({ x0, x1, y0, y1 });
    }

    // Labels go on the side away from the middle of the drawing, or the other side if that one is taken; else they
    // move down or up, a label height at a time, until clear of the copies, the labels placed before and every
    // leader (placeLabel). Each try is slid inside the view first, so a narrow split pane cannot push one label back
    // onto another.
    const hPx = LABEL_PX * 1.5 + 6;
    const rectOf = (p: THREE.Vector3, left: boolean, w: number): Rect => {
      const q = p.clone().project(camera);
      const x = ((q.x + 1) / 2) * size.width, y = ((1 - q.y) / 2) * size.height;
      return { x0: left ? x - 10 - w : x + 10, x1: left ? x - 10 : x + 10 + w, y0: y - hPx / 2, y1: y + hPx / 2 };
    };
    const px = (p: THREE.Vector3): P2 => toPx(p.x, p.y, p.z);
    const legPx = (g: (typeof legs)[number], kneeY = g.knee?.y): P2[] =>
      g.knee && kneeY !== undefined
        ? [px(g.a), toPx(g.a.x, kneeY, g.a.z), toPx(g.a.x, kneeY, g.a.z), px(g.b)]
        : [px(g.a), px(g.b)];
    const lines = legs.map((g) => legPx(g));
    const placed: Rect[] = [];
    const order = labels.map((l) => ({ l, y: rectOf(l.left ? l.lo : l.hi, l.left, hPx * l.aspect).y0 })).sort((a, b) => a.y - b.y);
    for (const { l } of order) {
      const w = hPx * l.aspect;
      // Its own copy counts too: a label slid in from the edge of a narrow pane must not cover the piece it names.
      const pref = rectOf(l.left ? l.lo : l.hi, l.left, w);
      const alt = rectOf(l.left ? l.hi : l.lo, !l.left, w);
      const got = placeLabel(
        [
          { rect: pref, preferred: true },
          { rect: alt, preferred: false },
        ],
        [...copies, ...placed],
        lines,
        { w: size.width, h: size.height },
      );
      const left = got.preferred ? l.left : !l.left;
      const base = got.preferred ? pref : alt;
      const r = got.rect;
      placed.push(r);
      l.e.label.position.copy(left ? l.lo : l.hi);
      const gapK = 10 / Math.max(1, w);
      l.e.label.center.set((left ? 1 + gapK : -gapK) - (r.x0 - base.x0) / w, 0.5 + (r.y0 - base.y0) / hPx);
    }
    // A bent leader that still runs through a label (nowhere clear was left for it): move its knee up or down within
    // its range to the height that crosses the fewest labels.
    legs.forEach((g, k) => {
      if (!g.knee || !placed.some((r) => lineHitsRect(lines[k], r))) return;
      const kn = g.knee;
      let best = { y: kn.y, n: placed.filter((r) => lineHitsRect(lines[k], r)).length };
      for (let t = 0; t <= 8 && best.n > 0; t++) {
        const y = kn.lo + ((kn.hi - kn.lo) * t) / 8;
        const n = placed.filter((r) => lineHitsRect(legPx(g, y), r)).length;
        if (n < best.n) best = { y, n };
      }
      if (best.y === kn.y) return;
      const geo = g.e.leader.geometry as LineSegmentsGeometry;
      geo.setPositions([g.a.x, g.a.y, g.a.z, g.a.x, best.y, g.a.z, g.a.x, best.y, g.a.z, g.b.x, g.b.y, g.b.z]);
      g.e.leader.computeLineDistances();
    });
  });

  return null;
}
