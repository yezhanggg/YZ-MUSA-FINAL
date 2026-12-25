// "Start from a sample" on the studio's start screen: the curated designs of design/samples (lane D17) as cards with
// a live blueprint thumbnail of each plan. A card's design JSON loads only when the card scrolls into view (one small
// chunk each), and the catalog's plan symbols only once a thumbnail is drawn; until then the card shows its outline.
// A click opens a fresh copy (new id, so it never overwrites another copy); an accessible sample turns the
// accessible-unit checks on.
import { memo, useEffect, useRef, useState } from 'react';
import { Accessibility, ArrowRight, Loader2 } from 'lucide-react';
import { cx } from '../../../lib/cx';
import type { CatalogItem } from '../contracts';
import type { DesignDoc } from '../model';
import { MiniPlan } from '../ai/MiniPlan';
import { loadSample, SAMPLES, type SampleInfo } from '../samples';
import { useCatalog } from './useCatalog';

const CARD = 'rounded-2xl bg-white ring-1 ring-stone-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.05)]';
const KICK = 'text-[10.5px] font-semibold uppercase tracking-[0.14em]';

/** "1 bed · 1½ bath · 1½ stories" (a studio says studio). */
function facts(s: SampleInfo) {
  const half = (n: number) => (n % 1 ? `${Math.floor(n) || ''}½` : String(n));
  const beds = s.beds === 0 ? 'Studio' : `${s.beds} bed`;
  const baths = `${half(s.baths)} bath`;
  const stories = s.stories === 1 ? '1 story' : `${half(s.stories)} stories`;
  return `${beds} · ${baths} · ${stories}`;
}

export function SamplesRow({ onStart }: { onStart: (doc: DesignDoc, accessible: boolean) => boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drawn, setDrawn] = useState(false);
  const open = async (s: SampleInfo) => {
    if (busy) return;
    setBusy(s.id);
    setError(null);
    const doc = await loadSample(s.id);
    setBusy(null);
    if (!doc) return setError(`${s.name} could not be opened.`);
    if (!onStart(doc, !!s.accessible)) setError(`${s.name} could not be opened.`);
  };
  return (
    <section className="mt-8" aria-labelledby="bh-start-samples" data-samples>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="bh-start-samples" className={cx(KICK, 'text-slate-500')}>Pick a cottage to start</h2>
        <span className="text-caption text-slate-500">Furnished, checked and priced. Change anything.</span>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-small text-rose-700">
          {error}
        </p>
      )}
      <ul className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
        {SAMPLES.map((s) => (
          <li key={s.id}>
            <SampleCard info={s} busy={busy === s.id} disabled={!!busy && busy !== s.id} onOpen={() => void open(s)} onDrawn={() => setDrawn(true)} catalogWanted={drawn} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function SampleCard({ info, busy, disabled, onOpen, onDrawn, catalogWanted }: { info: SampleInfo; busy: boolean; disabled: boolean; onOpen: () => void; onDrawn: () => void; catalogWanted: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [doc, setDoc] = useState<DesignDoc | null>(null);
  // Load the plan when the card comes near the screen.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const go = () => void loadSample(info.id).then((d) => alive && d && (setDoc(d), onDrawn()));
    if (typeof IntersectionObserver === 'undefined') {
      go();
      return () => void (alive = false);
    }
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          io.disconnect();
          go();
        }
      },
      { rootMargin: '200px' },
    );
    io.observe(el);
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [info.id]);
  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      disabled={disabled}
      aria-busy={busy || undefined}
      aria-label={`Open the sample ${info.name}: ${info.size}, ${info.sqft} sq ft, ${facts(info)}`}
      className={cx(CARD, 'group flex h-full w-full flex-col overflow-hidden text-left transition-shadow hover:shadow-[0_8px_30px_-14px_rgba(43,58,158,0.45)] focus-visible:outline-2 focus-visible:outline-[#2b3a9e] disabled:opacity-60')}
      data-sample={info.id}
      data-sample-ready={doc ? '' : undefined}
    >
      <span className="relative block aspect-[4/3] w-full border-b border-stone-100 bg-[#f4f5fb]">
        {doc ? <Thumb doc={doc} catalogWanted={catalogWanted} /> : <Outline w={info.wFt} d={info.dFt} />}
        {info.accessible && (
          <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-white/95 px-1.5 py-0.5 text-[10.5px] font-semibold text-[#2b3a9e] ring-1 ring-[#2b3a9e]/20" title="Built to the accessible-unit rules">
            <Accessibility className="h-3 w-3" aria-hidden /> Accessible
          </span>
        )}
        {busy && (
          <span className="absolute inset-0 grid place-items-center bg-white/60">
            <Loader2 className="h-5 w-5 animate-spin text-[#2b3a9e]" aria-hidden />
          </span>
        )}
      </span>
      <span className="flex flex-1 flex-col p-3">
        <span className="flex items-start justify-between gap-2">
          <span className="font-semibold leading-snug text-slate-900">{info.name}</span>
          <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-[#2b3a9e]" aria-hidden />
        </span>
        <span className="mt-0.5 block text-caption tabular-nums text-slate-500">
          {info.size} · {info.sqft} sq ft
        </span>
        <span className="block text-caption text-slate-500">{facts(info)}</span>
        <span className="mt-1.5 line-clamp-2 text-caption leading-snug text-slate-500" title={info.blurb}>
          {info.blurb}
        </span>
      </span>
    </button>
  );
}

/** The plan with the catalog's symbols once the catalog is in (it loads after the first thumbnail draws). */
const Thumb = memo(function Thumb({ doc, catalogWanted }: { doc: DesignDoc; catalogWanted: boolean }) {
  return catalogWanted ? <WithCatalog doc={doc} /> : <MiniPlan doc={doc} className="absolute inset-0 h-full w-full" title={`Plan of ${doc.name}`} />;
});

function WithCatalog({ doc }: { doc: DesignDoc }) {
  const { byId } = useCatalog();
  return <MiniPlan doc={doc} catalog={byId as Map<string, Pick<CatalogItem, 'plan'>>} className="absolute inset-0 h-full w-full" title={`Plan of ${doc.name}`} />;
}

/** The footprint outline while the plan loads. */
function Outline({ w, d }: { w: number; d: number }) {
  const s = Math.max(w, d);
  const rw = (w / s) * 70, rd = (d / s) * 70;
  return (
    <svg viewBox="0 0 100 75" className="absolute inset-0 h-full w-full" aria-hidden preserveAspectRatio="xMidYMid meet">
      <rect x={(100 - rw * 0.75) / 2} y={(75 - rd * 0.75) / 2} width={rw * 0.75} height={rd * 0.75} fill="#fff" stroke="#2b3a9e" strokeWidth={1.2} />
    </svg>
  );
}
