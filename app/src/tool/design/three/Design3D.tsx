// The Design Studio's 3D view: the doc in the store as a building you can look into and edit.
//
//   <Design3D />                      what the shell mounts (no props needed)
//   <Design3D>{walk controls}</Design3D>  extra scene content inside the Canvas (the walkthrough, D9), which can
//                                      reach the scene through useDesign3D()
//   <Design3D style={<MyLook />} />    replace the style layer (default: style/'s <DesignStyle mode>, else a plain look)
//
// What it does: walls with real openings and the cut-away (low front walls, full back walls, like the reference
// drawing), floors per room, slabs, a stair stand-in for two storeys, the roof when the walls are whole, furniture,
// doors and windows from the catalog; cameras axon / top / orbit with smooth moves (walk = D9's); hover, select,
// drag, turn, double-click a wall; registers the '3d' Picker (drops, frame, PNG). frameloop "demand": it only draws
// when something changed.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, events as defaultEvents, useThree } from '@react-three/fiber';
import { AdaptiveDpr } from '@react-three/drei';
import * as THREE from 'three';
import { deleteIds } from '../ops';
import type { Picker, StyleMode } from '../contracts';
import { levelZ, type Id, type Vec2 } from '../model';
import { useDesign } from '../store';
import { Building } from './Building';
import { CalloutFit, CALLOUT_PAD_PX } from './CalloutFit';
import { CameraRig, type RigApi } from './CameraRig';
import { AXON_DIR } from './cameraMath';
import { FallbackLook, fallbackCtx } from './fallbackStyle';
import { Gizmos, PlacingGhost, gizmosFirst } from './Gizmos';
import { useInteraction, type Interaction } from './interact';
import { OVERLAY } from './layers';
import { catalogItem, styleCtx, styleExport, styleLayer, walkLayer } from './lanes';
import { roofMesh } from './roofMesh';
import { belowCutFirst, boxOfIds } from './sceneOps';
import { calloutRoomOf, drawnTopOf, eaveOf, fitPointsOf, viewSpec } from './sceneView';
import type { SceneCtx } from './shellMat';
import { Things } from './Things';
import { endsOf } from './wallMesh';

// ------------------------------------------------------------------ the scene API (walkthrough, tests)

export interface Design3DApi {
  /** Root of everything built from the doc (walls, floors, roof, items, openings). */
  root(): THREE.Group | null;
  /** The perspective camera; it is the live camera while store.camera === 'walk'. */
  camera(): THREE.PerspectiveCamera | null;
  /** Orbit controls on/off (walk mode turns them off by itself). */
  setControls(on: boolean): void;
  /** Meshes to collide with or click: walls, items and openings (one level, or every level shown). */
  pickables(level?: number): THREE.Object3D[];
  /** A door's or window's built object (door leaves are children with userData.leaf). */
  openingObject(id: Id): THREE.Object3D | null;
  /** Plan point under a screen point on a level's floor. */
  screenToPlan(clientX: number, clientY: number, level?: number): { x: number; y: number } | null;
  /** Client (page) coordinates of a world point (three axes: x = plan x, y = up, z = plan y). */
  toScreen(x: number, y: number, z: number): { x: number; y: number };
  invalidate(): void;
}

export const Design3DContext = createContext<Design3DApi | null>(null);
/** The 3D view's scene API, for components mounted inside <Design3D> (null outside it). */
export const useDesign3D = () => useContext(Design3DContext);

// ------------------------------------------------------------------ helpers

const THETA_STEP = (5 * Math.PI) / 180;

/** Is this item's base above the cut-away on the level being cut? (Picks prefer what is below the cut.) */
function aboveCut(id: string): boolean {
  const s = useDesign.getState();
  if (s.cutaway === null || s.camera === 'walk') return false;
  const it = s.doc.items.find((i) => i.id === id);
  return !!it && it.level === s.level && it.elev >= s.cutaway;
}

/** The style lane's layer when it is there, else the plain fallback look. */
function StyleSlot({ mode, override }: { mode: StyleMode; override?: ReactNode }) {
  if (override !== undefined) return <>{override}</>;
  const Layer = styleLayer();
  return Layer ? <Layer mode={mode} /> : <FallbackLook mode={mode} />;
}

/** The walkthrough lane's in-Canvas layer (it renders nothing unless walking or touring). */
function WalkSlot() {
  const Walk = walkLayer();
  return Walk ? <Walk /> : null;
}

/** Redraw on store changes the scene does not re-render for (selection and hover drive the style's tint). */
function StoreInvalidate() {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(
    () =>
      useDesign.subscribe((s, p) => {
        if (s.doc !== p.doc || s.selection !== p.selection || s.hover !== p.hover || s.style !== p.style || s.cutaway !== p.cutaway || s.explode !== p.explode) invalidate();
      }),
    [invalidate],
  );
  return null;
}

/** The raycaster also sees the overlay layer (the rotate ring). */
function RaycastLayers() {
  const raycaster = useThree((s) => s.raycaster);
  useEffect(() => raycaster.layers.enable(OVERLAY), [raycaster]);
  return null;
}

/** While the camera moves, drop the pixel ratio a little (AdaptiveDpr brings it back, and we draw again then). */
function RegressOnMove({ rigRef }: { rigRef: React.MutableRefObject<RigApi | null> }) {
  const regress = useThree((s) => s.performance.regress);
  const dpr = useThree((s) => s.viewport.dpr);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => invalidate(), [dpr, invalidate]);
  useEffect(() => {
    const c = rigRef.current?.controls;
    if (!c) return;
    const on = () => regress();
    c.addEventListener('change', on);
    return () => c.removeEventListener('change', on);
  }, [rigRef, regress]);
  return null;
}

function canvasBlob(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encoding failed'))), 'image/png'));
}

/** While a catalog piece is armed (store.placing), a ghost of it follows the pointer on the active floor. */
function Placing({ planeAt }: { planeAt: Interaction['planeAt'] }) {
  const placing = useDesign((s) => s.placing);
  const doc = useDesign((s) => s.doc);
  const level = useDesign((s) => s.level);
  const el = useThree((s) => s.gl.domElement);
  const [at, setAt] = useState<Vec2 | null>(null);
  useEffect(() => {
    setAt(null);
    if (!placing) return;
    const move = (e: PointerEvent) => {
      const s = useDesign.getState();
      setAt(planeAt(e.clientX, e.clientY, levelZ(s.doc, s.level)));
    };
    const leave = () => setAt(null);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    return () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
    };
  }, [placing, el, planeAt]);
  const cat = placing ? catalogItem(placing) : null;
  if (!cat || !at) return null;
  return <PlacingGhost doc={doc} level={level} cat={cat} at={at} />;
}

/** Registers the '3d' picker for the shell (drops, frame, PNG). */
function PickerReg({ rigRef, act }: { rigRef: React.MutableRefObject<RigApi | null>; act: Interaction }) {
  const get = useThree((s) => s.get);
  const actRef = useRef(act);
  actRef.current = act;
  useEffect(() => {
    const picker: Picker = {
      screenToPlan(cx, cy) {
        const r = get().gl.domElement.getBoundingClientRect();
        if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null;
        const s = useDesign.getState();
        return actRef.current.planeAt(cx, cy, levelZ(s.doc, s.level));
      },
      frame(ids) {
        const b = boxOfIds(useDesign.getState().doc, ids);
        if (b) rigRef.current?.frameBox(b.min, b.max, { margin: 0.28 });
      },
      async snapshot(opts) {
        const { gl, scene, camera, advance, invalidate, size } = get();
        const scale = Math.max(1, opts?.scale ?? 2);
        const exp = styleExport();
        if (exp) {
          try {
            return await exp(gl, scene, camera, { scale, transparent: opts?.transparent });
          } catch (e) {
            console.warn('[design 3d] style export failed; plain capture', e);
          }
        }
        const prev = gl.getPixelRatio();
        const bg = scene.background;
        const alpha = gl.getClearAlpha();
        const max = Math.min(8192, gl.capabilities.maxTextureSize || 4096);
        gl.setPixelRatio(Math.min(scale, max / Math.max(1, size.width), max / Math.max(1, size.height)));
        if (opts?.transparent) {
          scene.background = null;
          gl.setClearAlpha(0);
        }
        advance(performance.now(), true);
        const src = gl.domElement;
        const out = document.createElement('canvas');
        out.width = src.width;
        out.height = src.height;
        out.getContext('2d')!.drawImage(src, 0, 0);
        scene.background = bg;
        gl.setClearAlpha(alpha);
        gl.setPixelRatio(prev);
        advance(performance.now(), true);
        invalidate();
        return canvasBlob(out);
      },
    };
    const s = useDesign.getState();
    s.registerPicker('3d', picker);
    return () => {
      if (useDesign.getState().pickers['3d'] === picker) useDesign.getState().registerPicker('3d', null);
    };
  }, [get, rigRef]);
  return null;
}

// ------------------------------------------------------------------ the scene

function Scene({ children, styleOverride, interactive, walk, apiOut }: { children?: ReactNode; styleOverride?: ReactNode; interactive: boolean; walk: boolean; apiOut?: (api: Design3DApi | null) => void }) {
  const doc = useDesign((s) => s.doc);
  const mode = useDesign((s) => s.style);
  const cutaway = useDesign((s) => s.cutaway);
  const level = useDesign((s) => s.level);
  const camera = useDesign((s) => s.camera);
  const selection = useDesign((s) => s.selection);
  const hover = useDesign((s) => s.hover);
  const explode = useDesign((s) => s.explode);
  const invalidate = useThree((s) => s.invalidate);
  const get = useThree((s) => s.get);

  const rigRef = useRef<RigApi | null>(null);
  const [theta, setTheta] = useState(AXON_DIR.theta);
  const onTheta = useCallback((t: number) => {
    const q = Math.round(t / THETA_STEP) * THETA_STEP;
    setTheta((p) => (Math.abs(p - q) < 1e-9 ? p : q));
  }, []);
  const spec = useMemo(() => viewSpec(doc, { cutaway, level, camera }, theta), [doc, cutaway, level, camera, theta]);
  const ends = useMemo(() => endsOf(doc.walls), [doc.walls]);

  // Materials: the style lane's factory (one per mode and shell finishes), else the plain one. The old context is
  // let go after the scene has been rebuilt with the new one.
  const finKey = JSON.stringify(doc.finishes);
  const ctx = useMemo<SceneCtx>(() => (styleCtx(mode, doc) as SceneCtx | null) ?? fallbackCtx(mode), [mode, finKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => (ctx as { dispose?: () => void }).dispose?.(), [ctx]);
  const hasLayer = styleOverride === undefined ? !!styleLayer() : true;
  const edges = !hasLayer && mode === 'blueprint';

  // What the camera fits: the building as drawn (cut tops, the roof's own corners when it is on, the items, room over
  // lifted callouts), so it fills the view like the reference drawing.
  const fp = doc.footprint;
  const roofPts = useMemo(() => {
    const { eave, kneeFrom } = eaveOf(doc);
    const r = roofMesh({ w: fp.w, d: fp.d, ...fp.roof, eave, wallT: 0.15, kneeFrom });
    const arr = r.roof ? (r.roof.getAttribute('position').array as Float32Array).slice() : null;
    r.roof?.dispose();
    r.infill?.dispose();
    return arr;
  }, [fp.w, fp.d, fp.roof, fp.ceiling, fp.stories, fp.floorDepth, doc.walls]); // eslint-disable-line react-hooks/exhaustive-deps
  const lifted = mode === 'blueprint' && explode && doc.items.some((i) => i.lift && spec.levels.includes(i.level));
  const pts = useMemo(() => fitPointsOf(doc, spec, ends, { roof: roofPts, lifted }), [doc, spec, ends, roofPts, lifted]);
  const drawnTop = useMemo(() => drawnTopOf(doc, spec), [doc, spec]);
  const calloutRoom = useMemo(() => calloutRoomOf(doc, spec), [doc, spec]);
  // A new doc or footprint: back to the mode's own view. What is shown grows or shrinks (another level, the roof on
  // or off, callouts): frame it again from where the camera looks. Style alone never moves the camera.
  const fitKey = `${doc.id}|${fp.w.toFixed(3)}|${fp.d.toFixed(3)}|${fp.stories}`;
  // Callouts on (blueprint, explode): side views keep the pane's top band clear for the lifted row (CalloutFit adds
  // what the copies and labels actually take).
  const calloutsOn = mode === 'blueprint' && explode;
  const shownKey = `${spec.levels.join(',')}|${spec.showRoof}|${lifted}|${calloutsOn}`;
  const shownRef = useRef(shownKey);
  useEffect(() => {
    if (shownRef.current === shownKey) return;
    shownRef.current = shownKey;
    if (camera !== 'walk') rigRef.current?.refit();
  }, [shownKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = useInteraction(rigRef, interactive);
  const planeAt = act.planeAt; // stable (the api below must not change every render)
  const rootRef = useRef<THREE.Group>(null);
  const openings = useRef(new Map<Id, THREE.Object3D>());
  const onOpening = useCallback((id: Id, obj: THREE.Object3D | null) => {
    if (obj) openings.current.set(id, obj);
    else openings.current.delete(id);
  }, []);

  const api = useMemo<Design3DApi>(
    () => ({
      root: () => rootRef.current,
      camera: () => rigRef.current?.persp ?? null,
      setControls: (on) => {
        const c = rigRef.current?.controls;
        if (c) c.enabled = on;
      },
      pickables: (lv) => {
        const out: THREE.Object3D[] = [];
        rootRef.current?.traverse((o) => {
          const t = (o.userData as { tag?: { kind?: string } }).tag;
          if (!(o as THREE.Mesh).isMesh || !t || !['wall', 'item', 'opening'].includes(t.kind ?? '')) return;
          if (lv === undefined) return void out.push(o);
          let p: THREE.Object3D | null = o;
          while (p && !p.name.startsWith('level:') && !p.name.startsWith('item:') && !p.name.startsWith('opening:')) p = p.parent;
          if (p?.name.startsWith('level:')) {
            if (p.name === `level:${lv}`) out.push(o);
          } else out.push(o);
        });
        return out;
      },
      openingObject: (id) => openings.current.get(id) ?? null,
      screenToPlan: (cx, cy, lv) => {
        const s = useDesign.getState();
        return planeAt(cx, cy, levelZ(s.doc, lv ?? s.level));
      },
      toScreen: (x, y, z) => {
        const { camera, gl } = get();
        const r = gl.domElement.getBoundingClientRect();
        const v = new THREE.Vector3(x, y, z).project(camera);
        return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
      },
      invalidate,
    }),
    [planeAt, invalidate, get],
  );
  useEffect(() => {
    apiOut?.(api);
    return () => apiOut?.(null);
  }, [api, apiOut]);

  // Walls cut or uncut, levels shown, style changed: draw again.
  useEffect(() => invalidate(), [spec, ctx, invalidate]);

  return (
    <Design3DContext.Provider value={api}>
      <StyleSlot mode={mode} override={styleOverride} />
      <CameraRig mode={camera} pts={pts} fitKey={fitKey} onTheta={onTheta} apiRef={rigRef} padTopPx={calloutsOn ? CALLOUT_PAD_PX : 0} />
      {calloutsOn && <CalloutFit rigRef={rigRef} />}
      <RegressOnMove rigRef={rigRef} />
      <RaycastLayers />
      <StoreInvalidate />
      <PickerReg rigRef={rigRef} act={act} />
      <group ref={rootRef} name="design-root" userData={{ drawnTop, calloutRoom }}>
        <Building doc={doc} spec={spec} ends={ends} ctx={ctx} edges={edges} ev={act.ev} />
        <Things doc={doc} spec={spec} ctx={ctx} blueprint={mode === 'blueprint'} edges={edges} ev={act.ev} onOpening={onOpening} />
      </group>
      {interactive && camera !== 'walk' && (
        <Gizmos
          doc={doc}
          spec={spec}
          selection={selection}
          hover={hover}
          hoverOutline={!hasLayer}
          ends={ends}
          ring
          onRingDown={act.onRingDown}
          swallow={act.swallow}
          guides={act.guides}
        />
      )}
      {interactive && camera !== 'walk' && <Placing planeAt={act.planeAt} />}
      {walk && <WalkSlot />}
      {children}
    </Design3DContext.Provider>
  );
}

// ------------------------------------------------------------------ the view

export interface Design3DProps {
  /** Extra scene content inside the Canvas (the walkthrough's controls); it can call useDesign3D(). */
  children?: ReactNode;
  /** Replace the style layer (default: style/'s DesignStyle, else a plain look). */
  style?: ReactNode;
  className?: string;
  /** Pointer editing (default on). Off = a picture you can orbit. */
  interactive?: boolean;
  /** The scene API once it is up (and null when it goes). */
  onApi?: (api: Design3DApi | null) => void;
  /** Mount the walkthrough lane's layer (default on; off when the caller mounts it as a child itself). */
  walk?: boolean;
}

export function Design3D({ children, style, className, interactive = true, onApi, walk = true }: Design3DProps) {
  // The cut-away starts on (store default DEFAULT_CUTAWAY, 1.2 m): low front walls, the reference look.
  const dpr = useMemo<[number, number]>(() => [1, Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)], []);
  const api = useRef<Design3DApi | null>(null);
  const setApi = useCallback(
    (a: Design3DApi | null) => {
      api.current = a;
      onApi?.(a);
    },
    [onApi],
  );

  // Keys the shell does not take (it stops the ones it handles on window first): Delete and Esc when the view is
  // used on its own.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!interactive) return;
    const s = useDesign.getState();
    if (e.key === 'Escape') {
      if (s.pending) s.cancel();
      else if (s.selection.length) s.select([]);
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && s.selection.length && s.camera !== 'walk') {
      e.preventDefault();
      const ids = s.selection;
      s.edit((d) => deleteIds(d, ids));
      s.select([]);
    }
  };

  return (
    <div
      className={className}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => (e.currentTarget as HTMLElement).focus({ preventScroll: true })}
      data-design-3d
      style={{ position: 'relative', width: '100%', height: '100%', outline: 'none', touchAction: 'none' }}
    >
      <Canvas
        frameloop="demand"
        shadows
        dpr={dpr}
        flat
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: false }}
        performance={{ min: 0.6, debounce: 250 }}
        events={(store) => ({ ...defaultEvents(store), filter: (hits) => gizmosFirst(belowCutFirst(hits, aboveCut)) })}
        onPointerMissed={(e) => {
          if (!interactive || e.type !== 'click') return;
          const s = useDesign.getState();
          if (s.camera === 'walk' || s.placing || s.pending) return;
          if (s.selection.length && !(e.shiftKey || e.metaKey)) s.select([]);
        }}
        aria-label="3D view of the design"
      >
        <Scene styleOverride={style} interactive={interactive} walk={walk} apiOut={setApi}>
          {children}
        </Scene>
        <AdaptiveDpr />
      </Canvas>
    </div>
  );
}

export default Design3D;
