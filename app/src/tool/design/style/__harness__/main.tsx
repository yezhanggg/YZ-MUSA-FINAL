// Harness only (temporary): the style system on a mock cut-away cottage, to tune the blueprint and photo looks
// before the 3D scene lands. Open /src/tool/design/style/__harness__/index.html on the dev server.
// Query: ?mode=photo  ?explode=0  ?cam=persp  ?perf=1 (continuous frames + fps)  ?stand=1 (stand-ins, not catalog)
//        ?nolift=1 (no item marked lift: callouts pick key pieces)  ?zoom=260&t=x,y,z (closer look)
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import type { StyleMode } from '../../contracts';
import { useDesign } from '../../store';
import { DesignStyle } from '../DesignStyle';
import { downloadBlob, exportPNG } from '../export';
import { cacheStats, makeBuildCtx } from '../materials';
import { buildItem, buildShell, CATALOG, mockDoc } from './mock';

const q = new URLSearchParams(location.search);

declare global {
  interface Window {
    __harness?: {
      setMode(m: StyleMode): void;
      setExplode(e: boolean): void;
      select(ids: string[]): void;
      exportPNG(scale: number, transparent?: boolean): Promise<string>;
      stats(): unknown;
      ids(): { id: string; type: string }[];
      bench(n: number): { ms: number; cpu: number };
      ready: boolean;
      fps: number;
    };
  }
}

function Scene({ mode }: { mode: StyleMode }) {
  const doc = useDesign((s) => s.doc);
  const cutaway = useDesign((s) => s.cutaway);
  const ctx = useMemo(() => makeBuildCtx(mode, doc.finishes, 1), [mode, doc.finishes]);
  useEffect(() => () => ctx.dispose(), [ctx]);
  const group = useMemo(() => {
    const g = new THREE.Group();
    g.add(buildShell(doc, ctx, cutaway));
    for (const it of doc.items) g.add(buildItem(it, ctx, q.get('stand') !== '1'));
    // ground (no lines of its own)
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), ctx.tag({ kind: 'ground' }));
    ground.position.set(doc.footprint.w / 2, -0.2, doc.footprint.d / 2);
    ground.userData.tag = { kind: 'ground' };
    g.add(ground);
    return g;
  }, [doc, ctx, cutaway]);
  useEffect(
    () => () =>
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      }),
    [group],
  );
  return <primitive object={group} />;
}

function Hooks({ setMode }: { setMode: (m: StyleMode) => void }) {
  const { gl, scene, camera, invalidate, advance } = useThree();
  const frames = useRef<number[]>([]);
  useFrame(() => {
    const now = performance.now();
    frames.current.push(now);
    while (frames.current.length && now - frames.current[0] > 2000) frames.current.shift();
    if (window.__harness) window.__harness.fps = (frames.current.length - 1) / ((now - frames.current[0]) / 1000 || 1);
  });
  useEffect(() => {
    window.__harness = {
      ready: true,
      fps: 0,
      setMode,
      setExplode: (e) => (useDesign.getState().setExplode(e), invalidate()),
      select: (ids) => (useDesign.getState().select(ids), invalidate()),
      exportPNG: async (scale, transparent) => {
        const b = await exportPNG(gl, scene, camera, { scale, transparent });
        return await new Promise<string>((res) => {
          const r = new FileReader();
          r.onload = () => res(r.result as string);
          r.readAsDataURL(b);
        });
      },
      ids: () => useDesign.getState().doc.items.map((i) => ({ id: i.id, type: i.type })),
      // Full frames (whatever the mode draws) with the GPU waited on after each: real frame cost.
      bench: (n) => {
        const ctx = gl.getContext();
        const px = new Uint8Array(4);
        const pipe = (window as { __designStylePipe?: { stats: { ms: number } } }).__designStylePipe;
        advance(performance.now(), true);
        ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, px);
        let cpu = 0;
        const t0 = performance.now();
        for (let i = 0; i < n; i++) {
          advance(performance.now(), true);
          cpu += pipe?.stats.ms ?? 0;
          ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, px);
        }
        return { ms: (performance.now() - t0) / n, cpu: cpu / n };
      },
      stats: () => ({ ...gl.info.render, programs: gl.info.programs?.length, cache: cacheStats(), catalog: CATALOG.size, dpr: gl.getPixelRatio() }),
    };
  }, [gl, scene, camera, invalidate, setMode, advance]);
  return null;
}

function App() {
  const [mode, setMode] = useState<StyleMode>((q.get('mode') as StyleMode) ?? 'blueprint');
  const [lw, setLw] = useState(1.35);
  const look = useMemo(() => ({ lineWidth: lw }), [lw]);
  useEffect(() => {
    const s = useDesign.getState();
    const doc = mockDoc();
    if (q.get('nolift') === '1') doc.items = doc.items.map((i) => ({ ...i, lift: false, label: undefined }));
    s.load(doc);
    s.setExplode(q.get('explode') !== '0');
    s.setCutaway(1.2);
  }, []);
  const persp = q.get('cam') === 'persp';
  const { w, d } = { w: 7.3, d: 6.1 };
  const c: [number, number, number] = q.get('t') ? (q.get('t')!.split(',').map(Number) as [number, number, number]) : [w / 2, 1.2, d / 2];
  const el = (30 * Math.PI) / 180, az = (40 * Math.PI) / 180;
  const R = 30;
  const pos: [number, number, number] = [c[0] + R * Math.cos(el) * Math.sin(az), c[1] + R * Math.sin(el), c[2] + R * Math.cos(el) * Math.cos(az)];
  const exportNow = async (scale: number) => {
    const h = window.__harness;
    if (!h) return;
    const url = await h.exportPNG(scale);
    const b = await (await fetch(url)).blob();
    downloadBlob(b, `blueprint-${scale}x.png`);
  };
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#fff' }}>
      <Canvas frameloop={q.get('perf') === '1' ? 'always' : 'demand'} dpr={[1, 2]} gl={{ antialias: false }}>
        {persp ? (
          <PerspectiveCamera makeDefault position={[c[0] + 9, 8, c[2] + 10]} fov={35} near={0.1} far={200} />
        ) : (
          <OrthographicCamera makeDefault position={pos} zoom={Number(q.get('zoom') ?? 68)} near={0.1} far={200} />
        )}
        <OrbitControls makeDefault target={c} enableDamping={false} />
        <Scene mode={mode} />
        <DesignStyle mode={mode} look={look} />
        <Hooks setMode={setMode} />
      </Canvas>
      <div style={{ position: 'absolute', left: 12, top: 12, display: 'flex', gap: 8, font: '12px system-ui', alignItems: 'center' }}>
        <button onClick={() => setMode(mode === 'blueprint' ? 'photo' : 'blueprint')}>{mode}</button>
        <button onClick={() => useDesign.getState().setExplode(!useDesign.getState().explode)}>explode</button>
        <label>
          line <input type="range" min={0.6} max={3} step={0.05} value={lw} onChange={(e) => setLw(Number(e.target.value))} /> {lw}
        </label>
        <button onClick={() => exportNow(2)}>PNG 2x</button>
        <button onClick={() => exportNow(4)}>PNG 4x</button>
      </div>
    </div>
  );
}

const host = document.getElementById('root')! as HTMLElement & { __root?: ReturnType<typeof createRoot> };
(host.__root ??= createRoot(host)).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
