// What the 3D view draws over the drawing: outlines of the selection (and the hover when the style lane draws no
// hover wash), the rotate ring of a single selected item, and the snap guides of a drag. All of it hangs under one
// group on the OVERLAY layer, so the blueprint pass draws it on top of its lines; materials are unlit and ignore
// depth, so it reads the same with or without the style lane.
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { BLUEPRINT } from '../contracts';
import { levelZ, type DesignDoc, type Id, type Vec2 } from '../model';
import { snapItem, type SnapGuide } from '../geometry';
import type { CatalogItem } from '../contracts';
import { OVERLAY } from './layers';
import { frameOf, type WallEnds } from './wallMesh';
import { wallTop, type ViewSpec } from './sceneView';

const ink = new THREE.Color(BLUEPRINT.ink);
const lineMat = (opacity: number, dashed = false) => {
  const m = dashed
    ? new THREE.LineDashedMaterial({ color: ink, dashSize: 0.12, gapSize: 0.08, transparent: true, opacity, depthTest: false, depthWrite: false })
    : new THREE.LineBasicMaterial({ color: ink, transparent: true, opacity, depthTest: false, depthWrite: false });
  return m;
};
const SEL = lineMat(0.95);
const HOV = lineMat(0.45);
const GUIDE = lineMat(0.8, true);
const RING = new THREE.MeshBasicMaterial({ color: ink, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
const KNOB = new THREE.MeshBasicMaterial({ color: ink, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
const KNOB_DOT = new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, depthWrite: false, side: THREE.DoubleSide });
/** Invisible but hittable: a band a little wider than the drawn ring (gizmos win hits, so keep it off the item). */
const GRAB = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthTest: false, depthWrite: false, colorWrite: false, side: THREE.DoubleSide });
const noRaycast = () => {};

const unitBox = (() => {
  const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0));
  return g;
})();

function BoxOutline({ pos, y, rot, w, d, h, mat }: { pos: Vec2; y: number; rot: number; w: number; d: number; h: number; mat: THREE.Material }) {
  const pad = 0.03;
  return (
    <lineSegments
      geometry={unitBox}
      material={mat}
      position={[pos.x, y - pad / 2, pos.y]}
      rotation-y={-rot}
      scale={[w + pad, h + pad, d + pad]}
      renderOrder={20}
      raycast={noRaycast}
    />
  );
}

function WallOutline({ doc, id, ends, spec, mat }: { doc: DesignDoc; id: Id; ends?: WallEnds; spec: ViewSpec; mat: THREE.Material }) {
  const w = doc.walls.find((x) => x.id === id);
  const top = w ? wallTop(doc, w, spec) : 0;
  const geo = useMemo(() => {
    if (!w || !ends) return null;
    const f = frameOf(w);
    const at = (u: number, v: number) => new THREE.Vector2(w.a.x + f.d.x * u + f.n.x * v, w.a.y + f.d.y * u + f.n.y * v);
    const ring = [at(ends.aR, -f.h), at(ends.bR, -f.h), at(ends.bL, f.h), at(ends.aL, f.h)];
    const y0 = levelZ(doc, w.level), y1 = y0 + top;
    const pts: number[] = [];
    for (let i = 0; i < 4; i++) {
      const p = ring[i], q = ring[(i + 1) % 4];
      for (const y of [y0, y1]) pts.push(p.x, y, p.y, q.x, y, q.y);
      pts.push(p.x, y0, p.y, p.x, y1, p.y);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [w, ends, doc, top]);
  useEffect(() => () => geo?.dispose(), [geo]);
  if (!geo) return null;
  return <lineSegments geometry={geo} material={mat} renderOrder={20} raycast={noRaycast} />;
}

function Guides({ guides, y }: { guides: SnapGuide[]; y: number }) {
  const geo = useMemo(() => {
    const pts: number[] = [];
    for (const g of guides) pts.push(g.a.x, y + 0.01, g.a.y, g.b.x, y + 0.01, g.b.y);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return geo;
  }, [guides, y]);
  const ref = useRef<THREE.LineSegments>(null);
  useLayoutEffect(() => void ref.current?.computeLineDistances(), [geo]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <lineSegments ref={ref} geometry={geo} material={GUIDE} renderOrder={21} raycast={noRaycast} />;
}

const GHOST = new THREE.MeshBasicMaterial({ color: ink, transparent: true, opacity: 0.14, depthTest: false, depthWrite: false });

/**
 * Where an armed catalog piece would go (store.placing): a light ink box under the pointer, snapped the way core
 * snaps a dragged item (wall-mounted pieces turn their back to the wall). The shell does the placing itself.
 */
export function PlacingGhost({ doc, level, cat, at }: { doc: DesignDoc; level: number; cat: CatalogItem; at: Vec2 }) {
  const root = useRef<THREE.Group>(null);
  useLayoutEffect(() => root.current?.layers.set(OVERLAY), []);
  const opening = !!cat.opening || cat.category === 'door' || cat.category === 'window';
  const size = cat.size;
  const elev = cat.defaultElev ?? (opening ? cat.opening?.defaultSill ?? 0 : cat.mount === 'wall' ? 1.4 : cat.mount === 'counter' ? 0.91 : 0);
  let pos = at, rot = 0;
  try {
    const r = snapItem(doc, { id: '__ghost', type: cat.id, level, pos: at, rot: 0, size, elev }, at, { orient: cat.mount === 'wall' || opening, grid: 0.05 });
    pos = r.p;
    rot = r.rot ?? 0;
  } catch {
    /* plain pointer position */
  }
  const y = levelZ(doc, level) + elev;
  return (
    <group ref={root} name="design-placing-ghost" userData={{ tag: { kind: 'helper' } }}>
      <mesh geometry={unitBoxSolid} material={GHOST} position={[pos.x, y, pos.y]} rotation-y={-rot} scale={[size.w, size.h, size.d]} renderOrder={19} raycast={noRaycast} />
      <BoxOutline pos={pos} y={y} rot={rot} w={size.w} d={size.d} h={size.h} mat={SEL} />
    </group>
  );
}

const unitBoxSolid = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);

/** Gizmos are drawn on top of everything, so they are hit first too (Canvas events filter). */
export function gizmosFirst<T extends { object: THREE.Object3D }>(hits: T[]): T[] {
  const g: T[] = [], rest: T[] = [];
  for (const h of hits) (h.object.userData.gizmo ? g : rest).push(h);
  return g.length ? [...g, ...rest] : hits;
}

/** Radius of the rotate ring round an item. */
export const ringRadius = (w: number, d: number) => Math.hypot(w, d) / 2 + 0.2;

function RotateRing({ pos, y, rot, w, d, onDown, swallow }: { pos: Vec2; y: number; rot: number; w: number; d: number; onDown: (e: ThreeEvent<PointerEvent>) => void; swallow: (e: ThreeEvent<MouseEvent>) => void }) {
  const R = ringRadius(w, d);
  const ring = useMemo(() => new THREE.RingGeometry(R - 0.018, R + 0.018, 96).rotateX(-Math.PI / 2), [R]);
  const grab = useMemo(() => new THREE.RingGeometry(R - 0.05, R + 0.05, 64).rotateX(-Math.PI / 2), [R]);
  const knob = useMemo(() => new THREE.CircleGeometry(0.11, 32).rotateX(-Math.PI / 2), []);
  const dot = useMemo(() => new THREE.CircleGeometry(0.045, 24).rotateX(-Math.PI / 2), []);
  useEffect(() => () => [ring, grab].forEach((g) => g.dispose()), [ring, grab]);
  useEffect(() => () => [knob, dot].forEach((g) => g.dispose()), [knob, dot]);
  // The knob sits at the item's front: plan front = (−sin rot, cos rot).
  const kx = -Math.sin(rot) * R, kz = Math.cos(rot) * R;
  const tag = { tag: { kind: 'helper' } };
  const grabTag = { tag: { kind: 'helper' }, gizmo: true };
  return (
    <group position={[pos.x, y + 0.015, pos.y]}>
      <mesh geometry={ring} material={RING} renderOrder={22} raycast={noRaycast} userData={tag} />
      <mesh geometry={grab} material={GRAB} renderOrder={22} onPointerDown={onDown} onClick={swallow} onDoubleClick={swallow} userData={grabTag} />
      <mesh geometry={knob} material={KNOB} position={[kx, 0.002, kz]} renderOrder={23} onPointerDown={onDown} onClick={swallow} onDoubleClick={swallow} userData={grabTag} />
      <mesh geometry={dot} material={KNOB_DOT} position={[kx, 0.004, kz]} renderOrder={24} raycast={noRaycast} userData={tag} />
    </group>
  );
}

export interface GizmoProps {
  doc: DesignDoc;
  spec: ViewSpec;
  selection: Id[];
  hover: Id | null;
  /** Draw the hover outline (when the style lane has no hover wash). */
  hoverOutline: boolean;
  ends: Map<Id, WallEnds>;
  ring: boolean;
  onRingDown: (e: ThreeEvent<PointerEvent>, id: Id) => void;
  swallow: (e: ThreeEvent<MouseEvent>) => void;
  guides: { list: SnapGuide[]; y: number } | null;
}

export function Gizmos({ doc, spec, selection, hover, hoverOutline, ends, ring, onRingDown, swallow, guides }: GizmoProps) {
  const root = useRef<THREE.Group>(null);
  useLayoutEffect(() => root.current?.layers.set(OVERLAY), []);
  const lv = new Set(spec.levels);
  const sel = new Set(selection);
  const outline = (id: Id, mat: THREE.Material) => {
    const it = doc.items.find((i) => i.id === id);
    if (it) {
      if (!lv.has(it.level)) return null;
      return <BoxOutline key={`${id}:${mat.id}`} pos={it.pos} y={levelZ(doc, it.level) + it.elev} rot={it.rot} w={it.size.w} d={it.size.d} h={it.size.h} mat={mat} />;
    }
    const o = doc.openings.find((x) => x.id === id);
    const w = o && doc.walls.find((x) => x.id === o.wallId);
    if (o && w) {
      if (!lv.has(w.level)) return null;
      const f = frameOf(w);
      const c = { x: w.a.x + f.d.x * o.t, y: w.a.y + f.d.y * o.t };
      const rot = Math.atan2(-f.n.x, f.n.y);
      return <BoxOutline key={`${id}:${mat.id}`} pos={c} y={levelZ(doc, w.level) + o.sill} rot={rot} w={o.width} d={w.thickness + 0.04} h={o.height} mat={mat} />;
    }
    if (doc.walls.some((x) => x.id === id && lv.has(x.level))) return <WallOutline key={`${id}:${mat.id}`} doc={doc} id={id} ends={ends.get(id)} spec={spec} mat={mat} />;
    return null;
  };
  const one = selection.length === 1 ? doc.items.find((i) => i.id === selection[0] && lv.has(i.level) && !i.locked) : undefined;
  return (
    <group ref={root} name="design-gizmos" userData={{ tag: { kind: 'helper' } }}>
      {selection.map((id) => outline(id, SEL))}
      {hoverOutline && hover && !sel.has(hover) && outline(hover, HOV)}
      {ring && one && (
        <RotateRing pos={one.pos} y={levelZ(doc, one.level) + one.elev} rot={one.rot} w={one.size.w} d={one.size.d} onDown={(e) => onRingDown(e, one.id)} swallow={swallow} />
      )}
      {guides && guides.list.length > 0 && <Guides guides={guides.list} y={guides.y} />}
    </group>
  );
}
