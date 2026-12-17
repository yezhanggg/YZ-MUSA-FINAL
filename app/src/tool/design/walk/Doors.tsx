// Door leaves that open and shut in walk mode and during the tour.
//
// Every frame each door's open amount eases toward its target (walkStore). Then:
// - Doors the 3D view has a catalog model for (three/ openingObject(id), or an object tagged as the opening): the
//   model's leaf sub-groups (userData.leaf = { type: 'swing' | 'slide', dir, max }, userData.rest, as catalog/
//   builds them) are moved the catalog's own way: rotation.y = rest + dir·max·t, or position.x = rest + dir·max·t.
//   Leaves without that data are swung about the doc's hinge line in world space instead.
//   Each leaf's plan footprint (hinge → tip) is published to `sceneLeaves` every frame, and its fully open footprint
//   once, so collisions and the tour route use the leaf as drawn, not as the doc says it should be.
// - Doors with no model at all (a lane not landed, the dev harness): a plain leaf is drawn here.
// Leaves go back to rest when walking stops.
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { BLUEPRINT } from '../contracts';
import { levelZ, type DesignDoc, type Id, type Vec2 } from '../model';
import { useDesign } from '../store';
import { useSceneApi, type SceneApi } from './sceneLink';
import { doorsOf, swingAngle, type DoorInfo } from './space';
import { doorAmount, sceneLeaves, useWalk } from './walkStore';

/** How quickly a door follows its target (1/s, exponential). */
const SWING_RATE = 4.2;

interface LeafData {
  type: 'swing' | 'slide';
  dir: number;
  max: number;
}
interface LeafBinding {
  obj: THREE.Object3D;
  door: DoorInfo;
  leaf: number;
  rest: { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 };
  data: LeafData | null;
  /** The leaf's extent in its own frame: hinge end and far end along local x, at mid height and mid depth. */
  a: THREE.Vector3;
  b: THREE.Vector3;
}

const tagId = (o: THREE.Object3D): string | undefined => {
  const u = o.userData as { tag?: { id?: string; kind?: string }; openingId?: string };
  return u.tag?.kind === 'opening' ? u.tag.id : u.openingId;
};

/** Door models by opening id: the scene API's, else the top-most object tagged with the id. Our leaves are skipped. */
function findDoorModels(scene: THREE.Object3D, ids: Set<Id>, api: SceneApi | null): Map<Id, THREE.Object3D> {
  const out = new Map<Id, THREE.Object3D>();
  if (api) {
    for (const id of ids) {
      const o = api.openingObject(id);
      if (o) out.set(id, o);
    }
    if (out.size) return out;
  }
  scene.traverse((o) => {
    if (o.userData.walkLeaf) return;
    const id = tagId(o);
    if (id && ids.has(id) && !out.has(id)) out.set(id, o);
  });
  return out;
}

function leavesOf(root: THREE.Object3D): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (o !== root && o.userData.leaf !== undefined && o.userData.leaf !== false) out.push(o);
  });
  return out.filter((o) => !out.some((p) => p !== o && isAncestor(p, o)));
}
const isAncestor = (a: THREE.Object3D, b: THREE.Object3D) => {
  for (let p = b.parent; p; p = p.parent) if (p === a) return true;
  return false;
};
const isInScene = (o: THREE.Object3D, scene: THREE.Object3D) => {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === scene) return true;
  return false;
};

const leafData = (o: THREE.Object3D): LeafData | null => {
  const d = o.userData.leaf as Partial<LeafData> | undefined;
  return d && (d.type === 'swing' || d.type === 'slide') && typeof d.dir === 'number' && typeof d.max === 'number' ? (d as LeafData) : null;
};

/** The leaf's box in its own frame (meshes only). */
function localBox(leaf: THREE.Object3D): THREE.Box3 {
  leaf.updateWorldMatrix(true, true);
  const inv = leaf.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  const b = new THREE.Box3();
  leaf.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!(o as THREE.Mesh).isMesh || !g) return;
    if (!g.boundingBox) g.computeBoundingBox();
    b.copy(g.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    box.union(b);
  });
  return box;
}

/** Put a leaf at open amount t (0 shut .. 1 open), the catalog's way, or about the doc's hinge line. */
function pose(doc: DesignDoc, b: LeafBinding, t: number) {
  const { obj, rest, data } = b;
  obj.position.copy(rest.position);
  obj.quaternion.copy(rest.quaternion);
  obj.scale.copy(rest.scale);
  if (data) {
    if (data.type === 'swing') obj.rotateY(data.dir * data.max * t);
    else obj.position.x += data.dir * data.max * t;
    obj.updateMatrix();
    return;
  }
  obj.updateMatrix();
  const parent = obj.parent;
  if (!parent || t === 0) return;
  parent.updateWorldMatrix(true, false);
  const m = docLeafMotion(doc, b.door, b.leaf, t);
  const pw = parent.matrixWorld;
  const local = new THREE.Matrix4().copy(pw).invert().multiply(m).multiply(pw).multiply(obj.matrix);
  local.decompose(obj.position, obj.quaternion, obj.scale);
}

/** World-space matrix that swings (or slides) leaf k of a door by `open`, from the doc's hinge and swing. */
function docLeafMotion(doc: DesignDoc, d: DoorInfo, k: number, open: number): THREE.Matrix4 {
  const lf = d.leaves[k];
  const out = new THREE.Matrix4();
  if (!lf) return out;
  if (d.motion === 'slide') {
    const s = -lf.length * open * 0.92;
    return out.makeTranslation(lf.closed.x * s, 0, lf.closed.y * s);
  }
  const ang = swingAngle(d, lf) * open;
  const y = levelZ(doc, d.level);
  return out
    .makeTranslation(lf.hinge.x, y, lf.hinge.y)
    .multiply(new THREE.Matrix4().makeRotationY(-ang))
    .multiply(new THREE.Matrix4().makeTranslation(-lf.hinge.x, -y, -lf.hinge.y));
}

const toPlan = (obj: THREE.Object3D, p: THREE.Vector3, tmp: THREE.Vector3): Vec2 => {
  tmp.copy(p).applyMatrix4(obj.matrixWorld);
  return { x: tmp.x, y: tmp.z };
};

export function DoorLeaves() {
  const scene = useThree((s) => s.scene);
  const api = useSceneApi();
  const doc = useDesign((s) => s.doc);
  const style = useDesign((s) => s.style);
  const doors = useMemo(() => doorsOf(doc).filter((d) => d.motion !== 'none'), [doc]);
  const bindings = useRef<LeafBinding[]>([]);
  const roots = useRef(new Map<Id, THREE.Object3D>());
  const modelled = useRef<Set<Id>>(new Set());
  const rescan = useRef(0);
  const tmp = useMemo(() => new THREE.Vector3(), []);

  const unbind = () => {
    for (const b of bindings.current) pose(doc, b, 0);
    bindings.current = [];
    sceneLeaves.now.clear();
    sceneLeaves.open.clear();
  };

  const bind = () => {
    unbind();
    const ids = new Set(doors.map((d) => d.id));
    const models = findDoorModels(scene, ids, api);
    roots.current = models;
    modelled.current = new Set(models.keys());
    const w = new THREE.Vector3();
    for (const d of doors) {
      const root = models.get(d.id);
      if (!root) continue;
      for (const obj of leavesOf(root)) {
        const r = obj.userData.rest as { position?: THREE.Vector3; rotation?: THREE.Euler } | undefined;
        const rest = {
          position: r?.position ? r.position.clone() : obj.position.clone(),
          quaternion: r?.rotation ? new THREE.Quaternion().setFromEuler(r.rotation) : obj.quaternion.clone(),
          scale: obj.scale.clone(),
        };
        const b: LeafBinding = { obj, door: d, leaf: 0, rest, data: leafData(obj), a: new THREE.Vector3(), b: new THREE.Vector3() };
        pose(doc, b, 0);
        // extent along the leaf: hinge end (nearer the group origin for a swing leaf) and far end
        const box = localBox(obj);
        if (box.isEmpty()) continue;
        const y = (box.min.y + box.max.y) / 2;
        const z = (box.min.z + box.max.z) / 2;
        const swing = (b.data?.type ?? (d.motion === 'slide' ? 'slide' : 'swing')) === 'swing';
        const nearMin = Math.abs(box.min.x) < Math.abs(box.max.x);
        b.a.set(swing ? 0 : box.min.x, y, z);
        b.b.set(swing ? (nearMin ? box.max.x : box.min.x) : box.max.x, y, z);
        // which of the doc's leaves is it (double doors): nearest middle when shut
        obj.updateWorldMatrix(true, false);
        w.copy(b.a).add(b.b).multiplyScalar(0.5).applyMatrix4(obj.matrixWorld);
        let bd = Infinity;
        d.leaves.forEach((lf, k) => {
          const dd = Math.hypot(w.x - (lf.hinge.x + lf.closed.x * lf.length * 0.5), w.z - (lf.hinge.y + lf.closed.y * lf.length * 0.5));
          if (dd < bd) {
            bd = dd;
            b.leaf = k;
          }
        });
        bindings.current.push(b);
      }
    }
    // fully open footprints, for the tour's route
    for (const b of bindings.current) {
      pose(doc, b, 1);
      b.obj.updateWorldMatrix(true, false);
      const seg: [Vec2, Vec2] = [toPlan(b.obj, b.a, tmp), toPlan(b.obj, b.b, tmp)];
      sceneLeaves.open.set(b.door.id, [...(sceneLeaves.open.get(b.door.id) ?? []), seg]);
      pose(doc, b, doorAmount.get(b.door.id) ?? 0);
    }
  };

  useEffect(() => {
    bind();
    return unbind;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doors, scene, api]);

  useFrame((_, dtRaw) => {
    const dt = Math.min(0.1, dtRaw);
    // the 3D view rebuilds door models now and then (cut-away, style): bind again when one changed
    rescan.current += dt;
    let stale = false;
    if (api) {
      for (const d of doors) {
        const now = api.openingObject(d.id);
        if ((now ?? null) !== (roots.current.get(d.id) ?? null)) stale = true;
      }
    } else if (rescan.current > 1.2) {
      rescan.current = 0;
      stale = bindings.current.some((b) => !isInScene(b.obj, scene)) || findDoorModels(scene, new Set(doors.map((d) => d.id)), null).size !== modelled.current.size;
    }
    if (stale) bind();

    const targets = useWalk.getState().doorTarget;
    const k = 1 - Math.exp(-SWING_RATE * dt);
    for (const d of doors) {
      const tgt = targets[d.id] ?? 0;
      const cur = doorAmount.get(d.id) ?? tgt;
      doorAmount.set(d.id, Math.abs(tgt - cur) < 1e-3 ? tgt : cur + (tgt - cur) * k);
    }
    sceneLeaves.now.clear();
    for (const b of bindings.current) {
      pose(doc, b, doorAmount.get(b.door.id) ?? 0);
      b.obj.updateWorldMatrix(true, false);
      const seg: [Vec2, Vec2] = [toPlan(b.obj, b.a, tmp), toPlan(b.obj, b.b, tmp)];
      const list = sceneLeaves.now.get(b.door.id);
      if (list) list.push(seg);
      else sceneLeaves.now.set(b.door.id, [seg]);
    }
  });

  const unmodelled = doors.filter((d) => !modelled.current.has(d.id));
  return (
    <group name="walk-door-leaves">
      {unmodelled.flatMap((d) => d.leaves.map((_, k) => <FallbackLeaf key={`${d.id}:${k}`} doc={doc} door={d} k={k} style={style} />))}
    </group>
  );
}

const leafMats = {
  blueprint: new THREE.MeshBasicMaterial({ color: BLUEPRINT.paper, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
  photo: new THREE.MeshStandardMaterial({ color: '#efe9df', roughness: 0.55 }),
  edge: new THREE.LineBasicMaterial({ color: BLUEPRINT.ink }),
  knob: new THREE.MeshStandardMaterial({ color: '#8d8a85', roughness: 0.3, metalness: 0.9 }),
};

/** A plain flat-panel leaf for a door the scene has no model for. Origin at the hinge, swings with the door. */
function FallbackLeaf({ doc, door, k, style }: { doc: DesignDoc; door: DoorInfo; k: number; style: 'blueprint' | 'photo' }) {
  const ref = useRef<THREE.Group>(null);
  const lf = door.leaves[k];
  const T = 0.04;
  const H = door.height - 0.01;
  const geo = useMemo(() => new THREE.BoxGeometry(lf.length - 0.01, H, T).translate((lf.length - 0.01) / 2 + 0.005, H / 2, 0), [lf.length, H]);
  const edges = useMemo(() => new THREE.EdgesGeometry(geo, 20), [geo]);
  useEffect(
    () => () => {
      geo.dispose();
      edges.dispose();
    },
    [geo, edges],
  );
  const y = levelZ(doc, door.level);
  const base = Math.atan2(-lf.closed.y, lf.closed.x); // three rotation.y that points local +x along `closed`
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const open = doorAmount.get(door.id) ?? 0;
    if (door.motion === 'slide') {
      const s = -lf.length * open * 0.92;
      g.position.set(lf.hinge.x + lf.closed.x * s, y, lf.hinge.y + lf.closed.y * s);
      g.rotation.set(0, base, 0);
    } else {
      g.position.set(lf.hinge.x, y, lf.hinge.y);
      g.rotation.set(0, base - swingAngle(door, lf) * open, 0);
    }
  });
  const tag = { kind: 'opening', id: door.id, part: 'wood' };
  return (
    <group ref={ref} userData={{ walkLeaf: true }}>
      <mesh geometry={geo} material={style === 'blueprint' ? leafMats.blueprint : leafMats.photo} castShadow receiveShadow userData={{ tag, walkLeaf: true }} />
      {style === 'blueprint' && <lineSegments geometry={edges} material={leafMats.edge} userData={{ tag: { ...tag, kind: 'helper' }, walkLeaf: true }} />}
      {style === 'photo' && (
        <mesh position={[lf.length - 0.08, 0.95, 0]} material={leafMats.knob} userData={{ walkLeaf: true }}>
          <sphereGeometry args={[0.028, 12, 8]} />
        </mesh>
      )}
    </group>
  );
}
