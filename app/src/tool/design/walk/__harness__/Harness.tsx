// Walkthrough dev harness: sample cottage + stand-in scene + the walk lane. Exposes the stores on window for the
// screenshot script (__design, __walk).
import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { Canvas } from '@react-three/fiber';
import { Environment, OrbitControls, OrthographicCamera } from '@react-three/drei';
import * as THREE from 'three';
import { BLUEPRINT } from '../../contracts';
import { levelZ, type DesignDoc, type Item, type Wall } from '../../model';
import { useDesign } from '../../store';
import { WalkLayer, WalkOverlay, startTour, useWalk } from '../index';
import { sampleCottage, sampleTwoStorey } from '../sampleDoc';
import { playTour, sceneLeaves, seekTour } from '../walkStore';
import { walkerMemo } from '../actions';
import { blankDoc, newId } from '../../model';
import { doorsOf, leafSegments } from '../space';

const qs = new URLSearchParams(location.search);
const REAL = qs.get('real') === '1';
const realGlob = import.meta.glob('../../three/Design3D.tsx');
const realLoader = Object.values(realGlob)[0] as (() => Promise<Record<string, unknown>>) | undefined;

declare global {
  interface Window {
    __design?: typeof useDesign;
    __walk?: typeof useWalk;
    __tourSeek?: (t: number) => void;
    __tourPlay?: (on: boolean) => void;
    __leaves?: () => unknown;
    __walkFrom?: (x: number, y: number, yaw: number) => void;
  }
}

export function Harness() {
  const camera = useDesign((s) => s.camera);
  const style = useDesign((s) => s.style);
  const tourOn = useWalk((s) => s.tourOn);
  useEffect(() => {
    useDesign.getState().load(qs.get('doc') === '2' ? sampleTwoStorey() : qs.get('doc') === '3' ? loft() : sampleCottage());
    useDesign.getState().setStyle(qs.get('style') === 'photo' ? 'photo' : 'blueprint');
    window.__design = useDesign;
    window.__walk = useWalk;
    window.__tourSeek = (t) => {
      playTour(false);
      seekTour(t);
    };
    window.__tourPlay = playTour;
    // start the next walk from a given spot (as if carrying on from a tour)
    window.__walkFrom = (x, y, yaw) => Object.assign(walkerMemo, { docId: useDesign.getState().doc.id, x, y, level: 0, yaw, pitch: -0.05, stairId: null });
    // drawn leaves vs the doc's, for the screenshot script
    window.__leaves = () => {
      const r = (p: { x: number; y: number }) => [+p.x.toFixed(2), +p.y.toFixed(2)];
      return doorsOf(useDesign.getState().doc).map((d) => ({
        id: d.id,
        drawnNow: (sceneLeaves.now.get(d.id) ?? []).map(([a, b]) => [r(a), r(b)]),
        drawnOpen: (sceneLeaves.open.get(d.id) ?? []).map(([a, b]) => [r(a), r(b)]),
        docOpen: leafSegments(d, 1).map(([a, b]) => [r(a), r(b)]),
      }));
    };
  }, []);
  const immersive = camera === 'walk' || tourOn;
  const btn = 'rounded-lg px-2.5 py-1 text-caption font-semibold ring-1 ring-slate-300 bg-white/90 hover:bg-white';
  return (
    <div className="relative h-full w-full" data-walk-host style={{ background: style === 'blueprint' ? '#fff' : '#dfe6ea' }}>
      {REAL && realLoader ? <RealView /> : (
        <Canvas shadows frameloop="demand" dpr={[1, 2]} gl={{ antialias: true, preserveDrawingBuffer: false }} onCreated={({ gl }) => (gl.toneMapping = THREE.NeutralToneMapping)}>
          <StandIn />
          {!immersive && (
            <>
              <OrthographicCamera makeDefault position={[-9, 11, 16]} zoom={58} near={0.1} far={200} />
              <OrbitControls makeDefault target={[4.5, 0, 3.6]} />
            </>
          )}
          <WalkLayer />
        </Canvas>
      )}
      <WalkOverlay />
      {!immersive && (
        <div className="absolute left-3 top-3 flex gap-2" data-harness-bar>
          <button className={btn} onClick={() => useDesign.getState().setCamera('walk')}>Walk</button>
          <button className={btn} onClick={() => startTour()}>Tour</button>
          <button className={btn} onClick={() => useDesign.getState().setStyle(style === 'blueprint' ? 'photo' : 'blueprint')}>{style === 'blueprint' ? 'Photo' : 'Blueprint'}</button>
        </div>
      )}
    </div>
  );
}

function RealView() {
  // three/Design3D (lane D3) mounts the walk layer inside its Canvas itself, the way the studio shows it
  const C = useLazy();
  return C ? <C /> : null;
}
let realComp: ComponentType<{ children?: ReactNode }> | null = null;
function useLazy(): ComponentType<{ children?: ReactNode }> | null {
  const [, force] = useState(0);
  useEffect(() => {
    void realLoader?.().then((m) => {
      realComp = (m.Design3D ?? m.default) as ComponentType<{ children?: ReactNode }>;
      force((n) => n + 1);
    });
  }, []);
  return realComp;
}

// ------------------------------------------------------------------ stand-in scene
const ink = new THREE.LineBasicMaterial({ color: BLUEPRINT.ink });
const paper = new THREE.MeshBasicMaterial({ color: '#ffffff', polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
const inkFill = new THREE.MeshBasicMaterial({ color: BLUEPRINT.ink, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
const photo = {
  wall: new THREE.MeshStandardMaterial({ color: '#f3f0ea', roughness: 0.9 }),
  floor: new THREE.MeshStandardMaterial({ color: '#b68a5e', roughness: 0.55 }),
  ground: new THREE.MeshStandardMaterial({ color: '#9bab7f', roughness: 1 }),
  glass: new THREE.MeshPhysicalMaterial({ color: '#cfe6ef', roughness: 0.05, transparent: true, opacity: 0.25, depthWrite: false }),
  item: (type: string) =>
    new THREE.MeshStandardMaterial({
      color: /sofa|chair/.test(type) ? '#8c9aa6' : /bed/.test(type) ? '#e9e4da' : /kitchen|counter|island/.test(type) ? '#e8e2d6' : /table|desk|dining|nightstand|wardrobe/.test(type) ? '#8a6545' : /plant/.test(type) ? '#5e7f4a' : /rug/.test(type) ? '#c9b79c' : /bath/.test(type) ? '#f6f6f4' : '#cfc8bd',
      roughness: 0.7,
    }),
};

function boxGeo(w: number, h: number, d: number) {
  return new THREE.BoxGeometry(w, h, d);
}

/** Wall pieces around openings: [start, end, bottom, top] along the wall (metres). */
function wallPieces(doc: DesignDoc, w: Wall): [number, number, number, number][] {
  const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  const H = w.height ?? doc.footprint.ceiling;
  const ext = w.kind === 'exterior' ? w.thickness / 2 : 0;
  const ops = doc.openings.filter((o) => o.wallId === w.id).sort((a, b) => a.t - b.t);
  const out: [number, number, number, number][] = [];
  let s = -ext;
  for (const o of ops) {
    const o0 = o.t - o.width / 2;
    const o1 = o.t + o.width / 2;
    if (o0 > s) out.push([s, o0, 0, H]);
    if (o.sill > 0) out.push([o0, o1, 0, o.sill]);
    if (o.sill + o.height < H) out.push([o0, o1, o.sill + o.height, H]);
    s = o1;
  }
  if (L + ext > s) out.push([s, L + ext, 0, H]);
  return out;
}

function StandIn() {
  const doc = useDesign((s) => s.doc);
  const style = useDesign((s) => s.style);
  const bp = style === 'blueprint';
  const meshes = useMemo(() => {
    const list: { geo: THREE.BufferGeometry; pos: [number, number, number]; rotY: number; mat: THREE.Material; edges: boolean; tag: object }[] = [];
    const levels = doc.footprint.stories > 1 ? [0, 1] : [0];
    for (const lv of levels) {
      const y0 = levelZ(doc, lv);
      list.push({ geo: boxGeo(doc.footprint.w, 0.1, doc.footprint.d), pos: [doc.footprint.w / 2, y0 - 0.05, doc.footprint.d / 2], rotY: 0, mat: bp ? paper : photo.floor, edges: true, tag: { kind: 'floor' } });
    }
    for (const w of doc.walls) {
      const y0 = levelZ(doc, w.level);
      const dx = w.b.x - w.a.x;
      const dy = w.b.y - w.a.y;
      const L = Math.hypot(dx, dy);
      const ux = dx / L;
      const uy = dy / L;
      const rotY = Math.atan2(-uy, ux);
      for (const [s0, s1, z0, z1] of wallPieces(doc, w)) {
        const m = (s0 + s1) / 2;
        list.push({
          geo: boxGeo(s1 - s0, z1 - z0, w.thickness),
          pos: [w.a.x + ux * m, y0 + (z0 + z1) / 2, w.a.y + uy * m],
          rotY,
          mat: bp ? paper : photo.wall,
          edges: true,
          tag: { kind: 'wall', id: w.id },
        });
      }
      for (const o of doc.openings.filter((x) => x.wallId === w.id && x.kind === 'window')) {
        list.push({ geo: boxGeo(o.width, o.height, 0.02), pos: [w.a.x + ux * o.t, y0 + o.sill + o.height / 2, w.a.y + uy * o.t], rotY, mat: bp ? paper : photo.glass, edges: true, tag: { kind: 'opening', id: o.id } });
      }
    }
    for (const it of doc.items) list.push(itemMesh(doc, it, bp));
    return list;
  }, [doc, bp]);
  const edges = useMemo(() => meshes.map((m) => (m.edges && bp ? new THREE.EdgesGeometry(m.geo, 25) : null)), [meshes, bp]);
  useEffect(() => () => meshes.forEach((m) => m.geo.dispose()), [meshes]);

  return (
    <>
      <color attach="background" args={[bp ? '#ffffff' : '#dfe6ea']} />
      {!bp && (
        <>
          <Environment files={`${import.meta.env.BASE_URL}render/sky_env.hdr`} environmentIntensity={0.9} />
          <hemisphereLight args={['#fdf6ea', '#8a8f86', 0.5]} />
          <directionalLight position={[-6, 12, 14]} intensity={2.4} castShadow shadow-mapSize={[2048, 2048]} shadow-camera-left={-12} shadow-camera-right={12} shadow-camera-top={12} shadow-camera-bottom={-12} shadow-bias={-0.0004} shadow-normalBias={0.02} />
          <pointLight position={[2, 2.4, 5]} intensity={6} distance={7} color="#ffe2b8" />
          <pointLight position={[7, 2.4, 5]} intensity={6} distance={7} color="#ffe2b8" />
          <pointLight position={[1.8, 2.4, 1.6]} intensity={4} distance={6} color="#ffe2b8" />
          <pointLight position={[7.2, 2.4, 1.6]} intensity={4} distance={6} color="#ffe2b8" />
          <pointLight position={[4.5, 2.4, 1.6]} intensity={3} distance={4} color="#fff4e0" />
          <mesh rotation-x={-Math.PI / 2} position={[4.5, -0.11, 3.6]} receiveShadow material={photo.ground}>
            <planeGeometry args={[80, 80]} />
          </mesh>
        </>
      )}
      {bp && (
        <gridHelper args={[60, 60, '#dfe3f3', '#eef0f8']} position={[4.5, -0.105, 3.6]} />
      )}
      {meshes.map((m, k) => (
        <group key={k} position={m.pos} rotation-y={m.rotY}>
          <mesh geometry={m.geo} material={m.mat} castShadow={!bp} receiveShadow={!bp} userData={{ tag: m.tag }} />
          {edges[k] && <lineSegments geometry={edges[k]!} material={ink} />}
        </group>
      ))}
    </>
  );
}

function itemMesh(doc: DesignDoc, it: Item, bp: boolean) {
  const y0 = levelZ(doc, it.level);
  const h = Math.max(0.01, it.size.h);
  const geo = /plant/.test(it.type) ? new THREE.CylinderGeometry(it.size.w / 2, it.size.w / 3, h, 14) : /lamp/.test(it.type) ? new THREE.CylinderGeometry(it.size.w / 2, it.size.w / 2.6, h, 14) : boxGeo(it.size.w, h, it.size.d);
  const accent = it.accent || /plant|art/.test(it.type);
  return {
    geo,
    pos: [it.pos.x, y0 + it.elev + h / 2, it.pos.y] as [number, number, number],
    rotY: -it.rot,
    mat: bp ? (accent ? inkFill : paper) : photo.item(it.type),
    edges: true,
    tag: { kind: 'item', id: it.id },
  };
}

/** Two storeys, no stair item (the 3D view draws its stand-in flight), a front door. */
function loft(): DesignDoc {
  const doc = blankDoc({ w: 7.3, d: 6.1, stories: 2 }, 'Two-storey cottage');
  const front = doc.walls.find((w) => w.level === 0 && w.a.y > 6 && w.b.y > 6)!;
  doc.openings.push({ id: newId('o'), wallId: front.id, kind: 'door', type: 'door.single', t: 3.6, width: 0.91, height: 2.03, sill: 0 });
  return doc;
}
