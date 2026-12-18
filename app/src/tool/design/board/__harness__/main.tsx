// TEMPORARY dev harness for the presentation board (lane D4b): open
//   http://127.0.0.1:5400/src/tool/design/board/__harness__/index.html?doc=one-bed&layout=hero
// doc = sample | studio | one-bed | two-bed | loft | accessible-one-bed, or a samples/ id (garden-studio, ...). window.__board = { store, docs }.
import { createRoot } from 'react-dom/client';
import type { DesignDoc } from '../../model';
import { useDesign } from '../../store';
import { buildTemplate } from '../../rules/templates';
import { catalogItem } from '../../plan/catalogLink';
import { sampleCottage } from '../../walk/sampleDoc';
import { loadSample } from '../../samples';
import { BoardPanel } from '../BoardPanel';
import type { BoardLayout } from '../data';

const q = new URLSearchParams(location.search);
const tpl = (id: string, w: number, d: number, name: string, stories: 1 | 2 = 1) => () =>
  buildTemplate(id as never, { w, d, stories }, { catalog: (i: string) => catalogItem(i), name })!;
const docs: Record<string, () => DesignDoc> = {
  sample: () => ({ ...sampleCottage(), name: 'Garden Cottage' }),
  studio: tpl('studio', 6.1, 5.5, 'The Studio'),
  'one-bed': tpl('one-bed', 8.5, 6.4, 'One-Bedroom Cottage'),
  'two-bed': tpl('two-bed', 10.4, 7.3, 'Two-Bedroom Cottage'),
  loft: tpl('loft', 7.3, 6.1, 'Loft Cottage'),
  'accessible-one-bed': tpl('accessible-one-bed', 9.1, 7.3, 'Accessible Cottage'),
};
const w = window as unknown as { __board: unknown };
w.__board = { store: useDesign, docs };
try {
  localStorage.removeItem('design.board.v1');
} catch {
  /* */
}
const id = q.get('doc') ?? 'sample';
const first = docs[id] ? docs[id]() : await loadSample(id);
if (first) useDesign.getState().load(first);
createRoot(document.getElementById('root')!).render(
  <div style={{ position: 'fixed', inset: 0 }}>
    <BoardPanel initial={(q.get('layout') as BoardLayout) ?? 'hero'} address={q.get('address') ?? undefined} />
  </div>,
);
