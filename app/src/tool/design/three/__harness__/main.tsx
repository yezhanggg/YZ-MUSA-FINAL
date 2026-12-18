// TEMPORARY dev harness for the 3D view (lane D3): open
//   http://127.0.0.1:5400/src/tool/design/three/__harness__/index.html
// Loads a furnished sample cottage into the design store and mounts Design3D full screen with a few switches.
// window.__d3 = { store, api, lanes, docs } (Playwright drives it). Delete this folder once the studio hosts the view.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { blankDoc, newId, type DesignDoc } from '../../model';
import { useDesign, type CameraMode } from '../../store';
import type { StyleMode } from '../../contracts';
import { Design3D, type Design3DApi } from '../Design3D';
import { laneInfo } from '../lanes';

// The walkthrough lane's furnished sample (read only), else a small one of our own.
const sample = import.meta.glob('../../walk/sampleDoc.ts', { eager: true }) as Record<string, { sampleCottage?: () => DesignDoc }>;
const sampleCottage = Object.values(sample)[0]?.sampleCottage;

function small(): DesignDoc {
  const doc = blankDoc({ w: 7.3, d: 6.1 }, 'Harness cottage');
  const [top, , bottom, left] = doc.walls;
  doc.walls.push({ id: 'wi1', level: 0, a: { x: 4.2, y: 0.075 }, b: { x: 4.2, y: 3.4 }, thickness: 0.1, kind: 'interior' });
  doc.walls.push({ id: 'wi2', level: 0, a: { x: 0.075, y: 3.4 }, b: { x: 7.225, y: 3.4 }, thickness: 0.1, kind: 'interior' });
  doc.openings.push(
    { id: 'o1', wallId: bottom.id, kind: 'door', type: 'door.single', t: 2.2, width: 0.91, height: 2.03, sill: 0 },
    { id: 'o2', wallId: bottom.id, kind: 'window', type: 'window.casement', t: 4.8, width: 1.5, height: 1.3, sill: 0.8 },
    { id: 'o3', wallId: top.id, kind: 'window', type: 'window.casement', t: 2, width: 1.2, height: 1.2, sill: 0.9 },
    { id: 'o4', wallId: left.id, kind: 'window', type: 'window.casement', t: 4, width: 1.0, height: 1.2, sill: 0.9 },
    { id: 'o5', wallId: 'wi2', kind: 'door', type: 'door.single', t: 2.0, width: 0.81, height: 2.03, sill: 0 },
    { id: 'o6', wallId: 'wi2', kind: 'door', type: 'door.single', t: 5.6, width: 0.81, height: 2.03, sill: 0 },
  );
  const it = (id: string, type: string, x: number, y: number, w: number, d: number, h: number, rot = 0, extra = {}) =>
    doc.items.push({ id, type, level: 0, pos: { x, y }, rot, size: { w, d, h }, elev: 0, ...extra });
  it('bed', 'bed.queen', 2.1, 1.3, 1.55, 2.05, 0.6);
  it('sofa', 'sofa.3seat', 3.0, 4.4, 2.1, 0.92, 0.82, Math.PI, { accent: true });
  it('table', 'table.coffee', 3.0, 5.2, 1.1, 0.6, 0.42);
  it('ward', 'storage.wardrobe', 3.7, 0.5, 0.9, 0.6, 2.0);
  it('plant', 'plant.potted', 6.6, 5.5, 0.5, 0.5, 1.4);
  it('art', 'art.frame', 5.6, 3.5, 1.0, 0.04, 0.7, 0, { elev: 1.3, lift: true, label: 'Key visual artwork' });
  doc.rooms = [
    { id: 'r1', level: 0, name: 'Bedroom', kind: 'bedroom', seed: { x: 2, y: 1.5 }, floor: 'floor.oak' },
    { id: 'r2', level: 0, name: 'Living', kind: 'living', seed: { x: 3, y: 5 } },
    { id: 'r3', level: 0, name: 'Bath', kind: 'bath', seed: { x: 5.5, y: 1.5 }, floor: 'tile.white' },
  ];
  return doc;
}

function twoStorey(): DesignDoc {
  const d = blankDoc({ w: 8, d: 6.6, stories: 2 }, 'Two storey');
  const front = d.walls.find((w) => w.level === 1 && w.a.y > 6)!;
  d.openings.push({ id: newId('o'), wallId: front.id, kind: 'window', type: 'window.casement', t: 3, width: 1.2, height: 1.2, sill: 0.9 });
  d.footprint.roof = { ...d.footprint.roof, form: 'hip' };
  return d;
}

const docs: Record<string, () => DesignDoc> = { sample: sampleCottage ?? small, small, blank: () => blankDoc({ w: 7.3, d: 6.1 }), two: twoStorey };

const btn = (on: boolean): React.CSSProperties => ({
  font: '600 12px system-ui', padding: '5px 9px', borderRadius: 8, border: '1px solid #2b3a9e40', cursor: 'pointer',
  background: on ? '#2b3a9e' : '#fff', color: on ? '#fff' : '#2b3a9e',
});

function Bar() {
  const s = useDesign();
  const [, force] = useState(0);
  return (
    <div style={{ position: 'fixed', left: 10, top: 10, display: 'flex', gap: 6, flexWrap: 'wrap', zIndex: 5 }} data-harness-bar>
      {(['axon', 'top', 'orbit', 'walk'] as CameraMode[]).map((c) => (
        <button key={c} style={btn(s.camera === c)} onClick={() => s.setCamera(c)}>{c}</button>
      ))}
      {(['blueprint', 'photo'] as StyleMode[]).map((m) => (
        <button key={m} style={btn(s.style === m)} onClick={() => s.setStyle(m)}>{m}</button>
      ))}
      <button style={btn(s.cutaway !== null)} onClick={() => s.setCutaway(s.cutaway === null ? 1.2 : null)}>cut {s.cutaway ?? 'off'}</button>
      {Object.keys(docs).map((k) => (
        <button key={k} style={btn(false)} onClick={() => (s.load(docs[k]()), force((n) => n + 1))}>{k}</button>
      ))}
      <span style={{ font: '12px system-ui', color: '#2b3a9e', alignSelf: 'center' }}>sel: {s.selection.join(', ') || '—'}</span>
    </div>
  );
}

// Hot updates from other lanes re-run this module: keep one root and the doc being edited.
const w = window as unknown as { __d3: { store: typeof useDesign; api: Design3DApi | null; lanes: typeof laneInfo; docs: typeof docs }; __d3root?: ReturnType<typeof createRoot> };
if (!w.__d3root) {
  useDesign.getState().load(docs.sample());
  w.__d3root = createRoot(document.getElementById('root')!);
}
w.__d3 = { store: useDesign, api: w.__d3?.api ?? null, lanes: laneInfo, docs };
w.__d3root.render(
  <>
    <Design3D onApi={(a) => (w.__d3.api = a)} />
    <Bar />
  </>,
);
