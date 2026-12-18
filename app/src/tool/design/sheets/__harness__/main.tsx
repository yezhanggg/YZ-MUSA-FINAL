// Harness only (temporary): the drawing set for a template design. Open
// /src/tool/design/sheets/__harness__/index.html on the dev server.
// Query: ?t=one-bed|two-bed|studio|loft|accessible-one-bed  ?w=24&d=20 (feet)  ?stories=1|2|1.5  ?roof=gable|hip|shed|flat
//        ?pitch=30  ?ridge=x|y  ?sheet=A1 (one sheet at full size, for screenshots)  ?max=18 (lot max height, feet)
//        ?lift=1 (lift + label a few items for the axonometric)
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { blankDoc, mOf, type DesignDoc } from '../../model';
import { useDesign } from '../../store';
import { buildTemplate, type TemplateId } from '../../rules/templates';
import { SheetsPanel } from '../SheetsPanel';
import { buildSheets, type SheetId } from '../sheets';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
const stories = num('stories', 1) as 1 | 1.5 | 2;
const fp = {
  w: mOf(num('w', 24)),
  d: mOf(num('d', 20)),
  stories,
  roof: { form: (q.get('roof') ?? 'gable') as 'gable', pitchDeg: num('pitch', 30), ridgeAxis: (q.get('ridge') ?? 'x') as 'x', overhang: 0.3 },
};
let doc: DesignDoc = buildTemplate((q.get('t') ?? 'one-bed') as TemplateId, fp, { name: q.get('name') ?? undefined }) ?? blankDoc(fp);
if (q.has('max')) doc = { ...doc, footprint: { ...doc.footprint, limits: { ...doc.footprint.limits, maxHeightM: mOf(num('max', 20)) } } };
if (q.get('lot') === '1') doc = { ...doc, meta: { ...doc.meta, source: 'lot', lotId: '42-0118-0300', place: 'philadelphia', tract: '42101016500' } };
if (q.get('lift') === '1') {
  const pick = ['plant', 'pendant', 'lantern', 'ac.', 'art'];
  const seen = new Set<string>();
  doc = {
    ...doc,
    items: doc.items.map((it) => {
      const k = pick.find((p) => it.type.includes(p));
      if (!k || seen.has(k)) return it;
      seen.add(k);
      return { ...it, lift: true };
    }),
  };
}
if (q.has('ext')) doc = { ...doc, finishes: { ...doc.finishes, exterior: q.get('ext')!, roof: q.get('rf') ?? doc.finishes.roof } };
useDesign.getState().load(doc);
(window as unknown as { __design: typeof useDesign }).__design = useDesign;

const one = q.get('sheet') as SheetId | null;
function One({ id }: { id: SheetId }) {
  const s = buildSheets(useDesign.getState().doc, { uid: 'h', axon: (q.get('axon') as 'drawn') ?? 'auto' }).find((x) => x.id === id);
  return <div style={{ width: 1224, height: 792 }} id="sheet">{s?.node}</div>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>{one ? <One id={one} /> : <SheetsPanel />}</StrictMode>,
);
