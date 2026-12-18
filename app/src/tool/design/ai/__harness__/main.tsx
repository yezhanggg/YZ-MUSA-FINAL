// Dev-only visual harness for the AI lane (not part of the app build): both panels with the catalog lane's pieces.
// Run: npx vite --config app/src/tool/design/ai/__harness__/mock.config.ts, then open
// http://127.0.0.1:5410/src/tool/design/ai/__harness__/index.html (the mock answers /api/design with canned layouts).
import '../../../../index.css';
import { createRoot } from 'react-dom/client';
import { useMemo } from 'react';
import type { CatalogItem } from '../../contracts';
import { useDesign } from '../../store';
import { AiPanel } from '../AiPanel';
import { ImportPanel } from '../ImportPanel';
import { MiniPlan } from '../MiniPlan';

// Every catalog piece any catalog-lane file exports (by glob, so renames there never break this harness).
const isItem = (v: unknown): v is CatalogItem => !!v && typeof (v as CatalogItem).id === 'string' && !!(v as CatalogItem).size && typeof (v as CatalogItem).plan === 'function';
const mods = import.meta.glob('../../catalog/*.ts', { eager: true }) as Record<string, Record<string, unknown>>;
const CAT = [...new Map(Object.values(mods).flatMap((m) => Object.values(m).flatMap((v) => (Array.isArray(v) ? v.filter(isItem) : []))).map((c) => [c.id, c])).values()];

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="w-[420px] self-start overflow-hidden rounded-2xl bg-white shadow-[0_18px_50px_-18px_rgba(15,23,42,0.45)] ring-1 ring-stone-200" data-card={title}>
      <h2 className="border-b border-stone-200/70 px-3.5 py-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">{title}</h2>
      <div className="p-1.5">{children}</div>
    </section>
  );
}

function App() {
  const doc = useDesign((s) => s.doc);
  const past = useDesign((s) => s.past.length);
  const byId = useMemo(() => new Map(CAT.map((c) => [c.id, c])), []);
  return (
    <div className="flex gap-4 p-4">
      <Card title="AI furnish"><AiPanel catalog={CAT} /></Card>
      <Card title="Import"><ImportPanel catalog={CAT} /></Card>
      <div className="min-w-0 flex-1 rounded-2xl bg-white p-3 ring-1 ring-stone-200" data-card="doc">
        <div className="mb-2 flex items-center gap-3 text-caption text-slate-600">
          <span>Live doc: {doc.meta.source} · {doc.walls.length} walls · {doc.openings.length} openings · {doc.items.length} items · undo steps {past}</span>
          <button type="button" className="rounded-lg px-2 py-1 ring-1 ring-stone-300" onClick={() => useDesign.getState().undo()} data-undo>Undo</button>
        </div>
        <MiniPlan doc={doc} catalog={byId} className="h-[560px] w-full" />
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
