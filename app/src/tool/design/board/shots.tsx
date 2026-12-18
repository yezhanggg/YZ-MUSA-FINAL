// Presentation board: the 3D pictures, drawn offscreen at fixed camera angles, whatever size the studio's own 3D pane
// is. One hidden WebGL canvas per batch (an r3f root on a detached canvas): the building and furniture from three/
// (Building, Things), styled by style/ (materials, DesignStyle with the blueprint lines or the photo light), then
// drawn through style/'s exporter at 2x or 4x.
//   axon       blueprint cut-away from the front left (the reference drawing), with lifted callouts
//   axonBack   the same from the back right
//   photoAxon  the axon camera, photoreal
//   eye        outside at eye level (1.6 m), the roof on, verticals kept vertical (a shifted lens)
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot, extend, useFrame, useThree, type ReconcilerRoot } from '@react-three/fiber';
import * as THREE from 'three';
import type { DesignDoc, Item } from '../model';
import { Building } from '../three/Building';
import { Things } from '../three/Things';
import { noEvents } from '../three/events';
import { roofMesh } from '../three/roofMesh';
import { drawnTopOf, eaveOf, fitPointsOf, viewSpec } from '../three/sceneView';
import { endsOf } from '../three/wallMesh';
import { AXON_DIR, fitPoints, positionOf, type P3 } from '../three/cameraMath';
import type { SceneCtx } from '../three/shellMat';
import { DesignStyle } from '../style/DesignStyle';
import { makeBuildCtx } from '../style/materials';
import { patternTexture } from '../style/patterns';
import { exportCanvas } from '../style/export';
import { finishPaintsPending } from '../style/finishLink';
import type { ShotKind } from './data';

export interface ShotRequest {
  kind: ShotKind;
  /** Picture size in board units (CSS px at 1x). */
  w: number;
  h: number;
  /** Items to lift (axon only). */
  callouts?: Item[];
  /** Label text per item. */
  textOf?: (it: Item) => string;
  /** photoAxon: the board's paper, so the picture's backdrop is the sheet. */
  paper?: string;
  /** Drawing scale of lines and callout labels (1 = as in the studio; social sheets use more so they read small). */
  ui?: number;
}

/** A lawn to stand the cottage on in the eye-level view (the studio scene has no ground of its own). */
function Lawn({ doc }: { doc: DesignDoc }) {
  const { geo, mat } = useMemo(() => {
    const g = new THREE.CircleGeometry(260, 96).rotateX(-Math.PI / 2);
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 1.6, pos.getZ(i) / 1.6);
    const tex = patternTexture('speckle', '#86975f');
    const m = new THREE.MeshStandardMaterial({ color: tex ? '#ffffff' : '#86975f', map: tex ?? undefined, roughness: 0.97 });
    m.userData.inkFill = 'none';
    return { geo: g, mat: m };
  }, []);
  useEffect(() => () => void (geo.dispose(), mat.map?.dispose(), mat.dispose()), [geo, mat]);
  return <mesh geometry={geo} material={mat} position={[doc.footprint.w / 2, -0.16, doc.footprint.d / 2]} receiveShadow userData={{ tag: { kind: 'ground' } }} />;
}

const DEG = Math.PI / 180;
const CUT = 1.2;
const BACK_THETA = 135 * DEG;
const EYE = { theta: -32 * DEG, height: 1.6, fov: 34 };

/** The points the picture must hold, and the camera that frames them. */
function cameraFor(doc: DesignDoc, req: ShotRequest, tops: Record<string, number> | null): THREE.Camera {
  const aspect = req.w / req.h; // ui scales both sides alike
  const theta = req.kind === 'axonBack' ? BACK_THETA : AXON_DIR.theta;
  const eye = req.kind === 'eye';
  const spec = viewSpec(doc, { cutaway: eye ? null : CUT, level: 0, camera: eye ? 'orbit' : 'axon' }, eye ? EYE.theta : theta);
  const ends = endsOf(doc.walls);
  let roof: ArrayLike<number> | null = null;
  if (spec.showRoof) {
    const fp = doc.footprint;
    const { eave, kneeFrom } = eaveOf(doc);
    const r = roofMesh({ w: fp.w, d: fp.d, ...fp.roof, eave, wallT: 0.15, kneeFrom });
    roof = r.roof ? (r.roof.getAttribute('position').array as Float32Array).slice() : null;
    r.roof?.dispose();
    r.infill?.dispose();
  }
  const pts = fitPointsOf(doc, spec, ends, { roof }) as P3[];
  if (!eye) {
    // Room over the building for the lifted copies: a first guess, then where the callouts layer put each copy
    // (tops, reported after the first frames), plus a little for its label.
    const top = drawnTopOf(doc, spec);
    for (const it of req.callouts ?? []) {
      const y = tops?.[it.id] ?? top + 1.3 + it.size.h;
      pts.push([it.pos.x, y + 0.3, it.pos.y]);
    }
    const margin = req.callouts?.length ? 0.1 : 0.07;
    const f = fitPoints(pts, theta, AXON_DIR.phi, aspect, margin);
    const pose = { target: f.target, theta, phi: AXON_DIR.phi, viewH: f.viewH, fov: 0 };
    const cam = new THREE.OrthographicCamera((-f.viewH * aspect) / 2, (f.viewH * aspect) / 2, f.viewH / 2, -f.viewH / 2, 0.1, 400);
    cam.position.set(...positionOf(pose, 120));
    cam.lookAt(...f.target);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    return cam;
  }
  // Eye level: a level camera 1.6 m up, far enough that the cottage spans about 42° across, the frame shifted
  // (an off-centre frustum, like a shift lens) to hold everything with a margin.
  const c = pts.reduce((s, p) => [s[0] + p[0] / pts.length, 0, s[2] + p[2] / pts.length] as P3, [0, 0, 0] as P3);
  const span = Math.max(...pts.map((p) => Math.hypot(p[0] - c[0], p[2] - c[2])));
  const dist = span / Math.tan(21 * DEG) + span;
  const dir = new THREE.Vector3(Math.sin(EYE.theta), 0, Math.cos(EYE.theta));
  const cam = new THREE.PerspectiveCamera(EYE.fov, aspect, 0.1, 500);
  cam.position.set(c[0] + dir.x * dist, EYE.height, c[2] + dir.z * dist);
  cam.lookAt(c[0], EYE.height, c[2]);
  cam.updateMatrixWorld();
  const inv = cam.matrixWorldInverse;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  const v = new THREE.Vector3();
  for (const p of pts) {
    v.set(p[0], p[1], p[2]).applyMatrix4(inv);
    const z = Math.max(0.2, -v.z);
    u0 = Math.min(u0, v.x / z); u1 = Math.max(u1, v.x / z);
    v0 = Math.min(v0, v.y / z); v1 = Math.max(v1, v.y / z);
  }
  // Some ground below the cottage and sky above it, then widen to the picture's shape.
  let hu = (u1 - u0) / 2, hv = (v1 - v0) / 2;
  const cu = (u0 + u1) / 2;
  let cv = (v0 + v1) / 2 - hv * 0.1;
  hu *= 1.16;
  hv *= 1.3;
  if (hu / hv < aspect) hu = hv * aspect;
  else {
    const grow = hu / aspect - hv;
    hv += grow;
    cv += grow * 0.25; // spare height goes mostly to the sky
  }
  const n = 0.1;
  cam.projectionMatrix.makePerspective(n * (cu - hu), n * (cu + hu), n * (cv + hv), n * (cv - hv), n, 500);
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  cam.updateProjectionMatrix = () => {}; // keep the shifted frustum (r3f and the exporter would rebuild a centred one)
  (cam as THREE.PerspectiveCamera & { manual?: boolean }).manual = true;
  return cam;
}

/** The scene for one picture; calls onReady once it has settled (sky loaded, callouts placed, shadows drawn). */
function ShotScene({ doc, req, onReady }: { doc: DesignDoc; req: ShotRequest; onReady: (gl: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera) => void }) {
  const photo = req.kind === 'photoAxon' || req.kind === 'eye';
  const mode = photo ? 'photo' : 'blueprint';
  const eye = req.kind === 'eye';
  const theta = req.kind === 'axonBack' ? BACK_THETA : eye ? EYE.theta : AXON_DIR.theta;
  const spec = useMemo(() => viewSpec(doc, { cutaway: eye ? null : CUT, level: 0, camera: eye ? 'orbit' : 'axon' }, theta), [doc, eye, theta]);
  const ends = useMemo(() => endsOf(doc.walls), [doc.walls]);
  const ctx = useMemo(() => makeBuildCtx(mode, doc.finishes, 2) as SceneCtx, [mode, doc.finishes]);
  useEffect(() => () => (ctx as { dispose?: () => void }).dispose?.(), [ctx]);
  const [tops, setTops] = useState<Record<string, number> | null>(null);
  const refits = useRef(0);
  const cam = useMemo(() => cameraFor(doc, req, tops), [doc, req, tops]);
  const set = useThree((s) => s.set);
  const { gl, scene } = useThree();
  useEffect(() => set({ camera: cam as THREE.PerspectiveCamera }), [cam, set]);

  const callouts = useMemo(
    () => (req.callouts?.length && !photo ? { items: req.callouts, textOf: req.textOf, view: { cutaway: CUT, level: 0, camera: 'axon' as const } } : undefined),
    [req.callouts, req.textOf, photo],
  );

  const frames = useRef(0);
  const done = useRef(false);
  const started = useRef(performance.now());
  useFrame((state) => {
    if (done.current || state.camera !== cam) return;
    frames.current++;
    if (photo && !scene.environment && performance.now() - started.current < 8000) return;
    // The finish textures fill in off the main thread: wait for their real pixels (a frame per check).
    if (photo && finishPaintsPending() > 0 && performance.now() - started.current < 15000) return state.invalidate();
    if (frames.current < (photo ? 8 : 4)) return;
    if (callouts && refits.current < 2) {
      // Frame again on where the copies went (stacked copies go higher, a tight frame holds them lower).
      const got = scene.getObjectByName('design-style-callouts')?.userData.places as Record<string, number> | undefined;
      if (got && Object.keys(got).length) {
        const moved = Object.entries(got).some(([id, y]) => Math.abs(y - (tops?.[id] ?? -99)) > 0.08);
        if (moved) {
          refits.current++;
          frames.current = 0;
          setTops({ ...got });
          return;
        }
      }
    }
    done.current = true;
    onReady(gl, scene, cam);
  });

  return (
    <>
      <DesignStyle mode={mode} explode={!!callouts} callouts={callouts} plain backdrop={eye ? 'sky' : 'plain'} backdropColor={req.kind === 'photoAxon' ? req.paper : undefined} skyBlur={0.04} shadowSize={4096} />
      {eye && <Lawn doc={doc} />}
      {eye && <fog attach="fog" args={['#c3ccd2', 35, 260]} />}
      <group name="design-root" userData={{ drawnTop: drawnTopOf(doc, spec) }}>
        <Building doc={doc} spec={spec} ends={ends} ctx={ctx} edges={false} ev={noEvents} />
        <Things doc={doc} spec={spec} ctx={ctx} blueprint={!photo} edges={false} ev={noEvents} />
      </group>
    </>
  );
}

/**
 * The photo's plain backdrop comes out of the tone mapping a shade off the paper it was set to: scale every pixel
 * so the corner is exactly the paper (the cottage shifts by the same few percent, the shadow stays a shadow).
 */
function matchPaper(c: HTMLCanvasElement, paper: string) {
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return;
  const img = g.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const p = new THREE.Color(paper);
  const want = [p.r * 255, p.g * 255, p.b * 255];
  const k = [0, 1, 2].map((i) => want[i] / Math.max(1, d[i]));
  if (k.every((x) => Math.abs(x - 1) < 0.004)) return;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = Math.min(255, d[i] * k[0]);
    d[i + 1] = Math.min(255, d[i + 1] * k[1]);
    d[i + 2] = Math.min(255, d[i + 2] * k[2]);
  }
  g.putImageData(img, 0, 0);
}

/**
 * Draw the pictures one after another on one offscreen renderer. `scale` = picture pixels per board unit. Returns a
 * canvas per request (same order); a picture that fails is null.
 */
export async function renderShots(doc: DesignDoc, reqs: ShotRequest[], scale: number, onProgress?: (i: number) => void): Promise<(HTMLCanvasElement | null)[]> {
  const canvas = document.createElement('canvas');
  let root: ReconcilerRoot<HTMLCanvasElement> | null = null;
  const out: (HTMLCanvasElement | null)[] = [];
  try {
    extend(THREE as unknown as Parameters<typeof extend>[0]); // <Canvas> does this; a bare root must
    root = createRoot(canvas);
    for (let i = 0; i < reqs.length; i++) {
      onProgress?.(i);
      const req = reqs[i];
      try {
        await root.configure({
          size: { width: Math.round(req.w / (req.ui ?? 1)), height: Math.round(req.h / (req.ui ?? 1)), top: 0, left: 0 },
          dpr: 1,
          flat: true,
          frameloop: 'always',
          events: undefined,
          gl: { antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' },
        });
        const pic = await new Promise<HTMLCanvasElement>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('shot timed out')), 30000);
          root!.render(
            <ShotScene
              key={`${i}-${req.kind}`}
              doc={doc}
              req={req}
              onReady={(gl, scene, cam) => {
                clearTimeout(timer);
                try {
                  // Blueprint pictures without their paper: the board's paper (and grid) shows through.
                  const pic = exportCanvas(gl, scene, cam, { scale: scale * (req.ui ?? 1), crop: 'view', transparent: req.kind === 'axon' || req.kind === 'axonBack' });
                  if (req.kind === 'photoAxon' && req.paper) matchPaper(pic, req.paper);
                  resolve(pic);
                } catch (e) {
                  reject(e);
                }
              }}
            />,
          );
        });
        out.push(pic);
      } catch (e) {
        console.warn('[board] picture failed', req.kind, e);
        out.push(null);
      }
      root.render(null);
    }
  } finally {
    try {
      root?.unmount(); // disposes the renderer and lets its context go (browsers keep only a handful)
    } catch {
      /* already gone */
    }
  }
  return out;
}
