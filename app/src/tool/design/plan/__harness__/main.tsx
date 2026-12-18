// TEMPORARY dev harness for the plan view (lane D2): open
//   http://127.0.0.1:5400/src/tool/design/plan/__harness__/index.html
// Loads a furnished sample cottage into the design store and mounts PlanView full screen with a small toolbar.
// window.__design is the store (Playwright drives it). Delete this folder once the studio shell hosts the view.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../../index.css';
import type { CatalogItem } from '../../contracts';
import { blankDoc, newId, type DesignDoc, type Item, type Opening, type Wall } from '../../model';
import { useDesign, type Tool } from '../../store';
import { setPlanCatalog } from '../catalogLink';
import { PlanView } from '../PlanView';

// The catalog lane's piece lists, if they are there (harness only: the view itself reads catalog/index.ts).
const parts = import.meta.glob(['../../catalog/*.ts', '!../../catalog/*.test.ts'], { eager: true }) as Record<string, Record<string, unknown>>;
const pieces = new Map<string, CatalogItem>();
for (const m of Object.values(parts))
  for (const v of Object.values(m))
    if (Array.isArray(v)) for (const c of v) if (c && typeof c === 'object' && typeof (c as CatalogItem).plan === 'function' && typeof (c as CatalogItem).id === 'string') pieces.set((c as CatalogItem).id, c as CatalogItem);
setPlanCatalog((id) => pieces.get(id));

const PI = Math.PI;
const H = 0.075;

export function sampleDoc(): DesignDoc {
  const doc = blankDoc({ w: 7.3, d: 6.1 }, 'Sample cottage');
  const [top, right, bottom, left] = doc.walls;
  const W = 7.3;
  const D = 6.1;
  const iw = (a: [number, number], b: [number, number]): Wall => ({ id: newId('w'), level: 0, a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] }, thickness: 0.1, kind: 'interior' });
  const v1 = iw([4.2, H], [4.2, D - H]);
  const h1 = iw([4.2, 3.5], [W - H, 3.5]);
  const v2 = iw([5.75, 3.5], [5.75, D - H]);
  doc.walls.push(v1, h1, v2);
  const op = (wall: Wall, kind: Opening['kind'], type: string, t: number, width: number, extra: Partial<Opening> = {}): Opening => ({
    id: newId('o'),
    wallId: wall.id,
    kind,
    type,
    t,
    width,
    height: kind === 'window' ? 1.22 : 2.03,
    sill: kind === 'window' ? 0.91 : 0,
    ...extra,
  });
  doc.openings = [
    op(bottom, 'door', 'door.single', W - H - 1.6, 0.914, { swingLeft: false, hinge: 'b' }),
    op(v1, 'door', 'door.pocket', 3.0 - H, 0.813, { swingLeft: true, hinge: 'a' }),
    op(h1, 'door', 'door.single', 0.75, 0.762, { swingLeft: false, hinge: 'a' }),
    op(h1, 'door', 'door.bifold', 2.275, 0.762, { swingLeft: false }),
    op(top, 'window', 'window.picture', 2.0 - H, 1.6),
    op(top, 'window', 'window.casement', 5.7 - H, 1.2),
    op(left, 'window', 'window.slider', D - H - 3.9, 1.2),
    op(right, 'window', 'window.double-hung', 1.75 - H, 0.9),
    op(bottom, 'window', 'window.casement', W - H - 4.97, 0.6),
  ];
  const it = (type: string, x: number, y: number, rot: number, w: number, d: number, h: number, extra: Partial<Item> = {}): Item => {
    const c = pieces.get(type);
    return { id: newId('i'), type, level: 0, pos: { x, y }, rot, size: c ? { ...c.size } : { w, d, h }, elev: c?.defaultElev ?? 0, ...extra };
  };
  doc.items = [
    it('rug.rect', 2.3, 1.8, PI / 2, 2.44, 1.83, 0.01),
    it('media.console', 0.15 + 0.2285, 1.8, (3 * PI) / 2, 1.83, 0.457, 0.56),
    it('sofa.3', 3.3, 1.8, PI / 2, 2.13, 0.94, 0.84),
    it('table.coffee', 2.2, 1.8, PI / 2, 1.22, 0.61, 0.43),
    it('chair.arm', 1.3, 0.75, 0, 0.86, 0.86, 0.81),
    it('table.dining', 2.25, 3.95, 0, 1.83, 0.91, 0.76),
    it('chair.dining', 1.75, 3.25, 0, 0.46, 0.53, 0.86),
    it('chair.dining', 2.75, 3.25, 0, 0.46, 0.53, 0.86),
    it('chair.dining', 1.75, 4.65, PI, 0.46, 0.53, 0.86),
    it('chair.dining', 2.75, 4.65, PI, 0.46, 0.53, 0.86),
    it('light.pendant', 2.25, 3.95, 0, 0.45, 0.45, 0.3, { elev: 2.1 }),
    it('kitchen.fridge', 2.55, 5.95 - 0.394, PI, 0.914, 0.787, 1.78),
    it('kitchen.counter', 3.58, 5.95 - 0.3175, PI, 1.143, 0.635, 0.91, { size: { w: 1.143, d: 0.635, h: 0.914 } }),
    it('kitchen.wall', 3.58, 5.95 - 0.165, PI, 0.762, 0.33, 0.762, { elev: 1.4 }),
    it('plant.fig', 0.5, 5.5, 0, 0.5, 0.5, 1.6),
    it('bed.queen', 5.7, 0.15 + 1.092, 0, 1.6, 2.18, 1.17),
    it('nightstand', 4.626, 0.353, 0, 0.51, 0.41, 0.61),
    it('nightstand', 6.774, 0.353, 0, 0.51, 0.41, 0.61),
    it('dresser', 7.15 - 0.2415, 2.6, PI / 2, 1.52, 0.48, 0.81),
    it('bath.shower', 4.65, 5.55, PI, 0.8, 0.8, 2.0),
    it('bath.toilet', 5.35, 5.95 - 0.35, PI, 0.5, 0.7, 0.8),
    it('bath.vanity', 5.7 - 0.265, 4.8, PI / 2, 0.76, 0.53, 0.86),
    it('laundry.washer', 6.15, 5.95 - 0.38, PI, 0.69, 0.76, 0.98),
    it('laundry.dryer', 6.85, 5.95 - 0.38, PI, 0.69, 0.76, 0.98),
  ];
  doc.rooms = [
    { id: newId('r'), level: 0, name: 'Living + Kitchen', kind: 'living', seed: { x: 2.2, y: 2.75 }, floor: 'floor.oak' },
    { id: newId('r'), level: 0, name: 'Bedroom', kind: 'bedroom', seed: { x: 5.7, y: 2.75 } },
    { id: newId('r'), level: 0, name: 'Bath', kind: 'bath', seed: { x: 4.97, y: 4.15 }, floor: 'floor.hex' },
    { id: newId('r'), level: 0, name: 'Laundry', kind: 'laundry', seed: { x: 6.45, y: 4.4 }, floor: 'floor.porcelain.light' },
  ];
  return doc;
}

/** 200 items for the performance check: the sample's furniture repeated on a grid outside the cottage. */
export function stressDoc(): DesignDoc {
  const doc = sampleDoc();
  const base = doc.items.filter((i) => i.type !== 'rug.rect' && i.type !== 'light.pendant');
  const extra: Item[] = [];
  for (let k = 0; extra.length + doc.items.length < 200; k++) {
    const b = base[k % base.length];
    const col = k % 14;
    const row = Math.floor(k / 14);
    extra.push({ ...b, id: newId('i'), pos: { x: 8.6 + col * 1.25, y: -3 + row * 1.3 }, rot: (k * PI) / 6 });
  }
  doc.items.push(...extra);
  return doc;
}

useDesign.getState().load(sampleDoc());
// The studio shell owns Esc globally (ui/keys.ts); the harness does the same minimum so steps can stop placing.
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const s = useDesign.getState();
  if (s.placing) s.setPlacing(null);
  else if (s.pending) s.cancel();
});
(window as unknown as Record<string, unknown>).__design = useDesign;
(window as unknown as Record<string, unknown>).__docs = { sampleDoc, stressDoc, blankDoc: () => blankDoc({ w: 7.3, d: 6.1 }) };

const TOOLS: Tool[] = ['select', 'wall', 'door', 'window', 'measure', 'room', 'pan'];

function Bar() {
  const tool = useDesign((s) => s.tool);
  const style = useDesign((s) => s.style);
  const placing = useDesign((s) => s.placing);
  const [msg, setMsg] = useState('');
  const btn = (on: boolean): React.CSSProperties => ({
    padding: '4px 9px',
    borderRadius: 8,
    border: '1px solid #e2e8f0',
    background: on ? '#2b3a9e' : '#fff',
    color: on ? '#fff' : '#334155',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
  });
  return (
    <div data-testid="bar" style={{ display: 'flex', gap: 6, alignItems: 'center', padding: 8, borderBottom: '1px solid #e2e8f0', background: '#f8fafc', flexWrap: 'wrap' }}>
      {TOOLS.map((t) => (
        <button key={t} data-tool={t} style={btn(tool === t)} onClick={() => useDesign.getState().setTool(t)}>
          {t}
        </button>
      ))}
      <span style={{ width: 10 }} />
      <button style={btn(style === 'blueprint')} onClick={() => useDesign.getState().setStyle('blueprint')}>blueprint</button>
      <button style={btn(style === 'photo')} onClick={() => useDesign.getState().setStyle('photo')}>photo</button>
      <span style={{ width: 10 }} />
      {['sofa.loveseat', 'bed.twin', 'table.round', 'door.single', 'window.casement'].map((id) => (
        <button key={id} data-place={id} style={btn(placing === id)} onClick={() => useDesign.getState().setPlacing(id)}>
          + {id}
        </button>
      ))}
      <span style={{ width: 10 }} />
      <button style={btn(false)} onClick={() => useDesign.getState().undo()}>undo</button>
      <button style={btn(false)} onClick={() => useDesign.getState().redo()}>redo</button>
      <button style={btn(false)} onClick={() => useDesign.getState().load(sampleDoc())}>sample</button>
      <button style={btn(false)} onClick={() => useDesign.getState().load(stressDoc())}>200 items</button>
      <button
        style={btn(false)}
        onClick={async () => {
          const b = await useDesign.getState().pickers.plan?.snapshot?.({ scale: 2 });
          setMsg(b ? `snapshot ${Math.round(b.size / 1024)} KB` : 'no snapshot');
          if (b) (window as unknown as Record<string, unknown>).__snap = b;
        }}
      >
        snapshot
      </button>
      <span data-testid="msg" style={{ fontSize: 12, color: '#64748b' }}>{msg}</span>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <div style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column' }}>
      <Bar />
      <div style={{ flex: 1, minHeight: 0 }}>
        <PlanView />
      </div>
    </div>
  </StrictMode>,
);
