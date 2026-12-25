// The standalone studio page, #/design. A start screen, then the studio full screen. The start screen asks one
// thing: pick a cottage (continue the last one, or one of the samples). The other ways in (an empty cottage at a
// chosen size, a layout, an imported plan, a design file) sit folded under "More ways to start". A share link
// (#/design?doc=...) opens straight into the studio.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronDown, FolderOpen, ImageUp, Loader2, PencilRuler, Trash2 } from 'lucide-react';
import { cx } from '../../../lib/cx';
import { HOME_HREF, TOOL_HREF } from '../../../lib/router';
import { blankDoc, mOf, type DesignDoc, type Footprint } from '../model';
import { useDesign } from '../store';
import { asDoc, docFromHash, listSaved, loadSaved, removeSaved, type SavedEntry } from './saved';
import { useStudio, type Panel } from './shell';
import { fmtFtIn, fmtSqft, parseLen } from './units';
import { useTemplates } from './derived';
import { validated } from './actions';
import { loadLane, pick } from './lanes';
import { SamplesRow } from './SamplesRow';

const Studio = lazy(() => import('../Studio'));

const PRESETS: { w: number; d: number; name: string; note: string; template: string }[] = [
  { w: 16, d: 12, name: 'Studio', note: 'Sleeping nook, kitchenette, bath', template: 'studio' },
  { w: 20, d: 16, name: 'Small one-bed', note: 'A room to sleep, one to live', template: 'one-bed' },
  { w: 24, d: 20, name: 'One-bed', note: 'The common backyard cottage', template: 'one-bed' },
  { w: 28, d: 24, name: 'Two-bed', note: 'Room for a family', template: 'two-bed' },
];

/** A preset's empty box (when its layout cannot be had): one open room called Living (Studio for the studio). */
function presetDoc(p: (typeof PRESETS)[number], stories: Footprint['stories']): DesignDoc {
  const doc = blankDoc({ w: mOf(p.w), d: mOf(p.d), stories }, `${p.name} cottage`);
  if (p.name === 'Studio') return doc;
  return { ...doc, rooms: doc.rooms.map((r) => ({ ...r, name: 'Living', kind: 'living' as const })) };
}

/** A preset card: its layout (rules lane), furnished and checked, fitted to its size; the empty box when the layout
 *  is not there or does not fit. */
async function startPreset(p: (typeof PRESETS)[number], stories: Footprint['stories']) {
  const box = presetDoc(p, stories);
  let laid: DesignDoc | null = null;
  try {
    const mod = await loadLane('templates');
    const apply = pick<(doc: DesignDoc, id: string, opts?: unknown) => DesignDoc | null>(mod, ['applyTemplate']);
    const catMod = await loadLane('catalog');
    const { itemsOf } = await import('./catalog');
    const cat = itemsOf(catMod);
    const out = apply?.(box, p.template, cat ? { catalog: cat } : {}) ?? null;
    if (out && out.version === 1) laid = { ...out, id: box.id, name: box.name, meta: { ...out.meta, source: 'template' } };
  } catch (e) {
    console.warn('[design] preset layout failed', e);
  }
  start(laid ?? box);
}

/** This tab had the studio open (sessionStorage): a reload opens the same design again. */
const OPEN_KEY = 'bh-design-open';
const markOpen = (id: string | null) => {
  try {
    if (id) sessionStorage.setItem(OPEN_KEY, JSON.stringify({ id, at: Date.now() }));
    else sessionStorage.removeItem(OPEN_KEY);
  } catch {
    /* private mode */
  }
};
function resumable(): DesignDoc | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(OPEN_KEY) ?? 'null') as { id?: string; at?: number } | null;
    if (!v?.id || !v.at || Date.now() - v.at > 3600_000) return null;
    return loadSaved(v.id);
  } catch {
    return null;
  }
}

/** The design in a share link: core's links (#/design?d=...) or the shell's own (#/design?doc=...). */
async function sharedDoc(hash: string): Promise<{ doc: DesignDoc | null; error?: string }> {
  const mod = await loadLane('persist');
  const core = pick<(h: string) => Promise<{ ok: boolean; doc?: DesignDoc; error?: string } | null>>(mod, ['docFromHash']);
  const r = core ? await core(hash).catch(() => null) : null;
  if (r) return r.ok && r.doc ? { doc: r.doc } : { doc: null, error: r.error };
  return { doc: await docFromHash(hash) };
}

let bootNote: string | null = null;
const setNote = (s: string) => void (bootNote = s);

export default function DesignPage() {
  const open = useStudio((s) => s.open && s.origin === 'page');
  const [booting, setBooting] = useState(() => /[?&](doc|d)=/.test(window.location.hash));

  useEffect(() => {
    document.title = 'Design studio · Backyard Homes PA';
    // A reload mid-design (this tab had it open in the last hour): straight back in.
    if (!booting && !useStudio.getState().open) {
      const doc = resumable();
      if (doc) start(doc);
      else markOpen(null);
    }
  }, []);
  // Remember the open design for a reload; forget it when the studio closes.
  const docId = useDesign((s) => s.doc.id);
  useEffect(() => {
    markOpen(open ? docId : null);
    if (!open) return;
    const t = setInterval(() => markOpen(useDesign.getState().doc.id), 60_000);
    return () => clearInterval(t);
  }, [open, docId]);

  // A share link pasted into a tab that is already on #/design only changes the hash: pick it up too.
  useEffect(() => {
    const onHash = () => {
      if (/[?&](doc|d)=/.test(window.location.hash)) setBooting(true);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // A share link: open the design in it.
  useEffect(() => {
    if (!booting) return;
    void sharedDoc(window.location.hash).then(({ doc, error }) => {
      setBooting(false);
      history.replaceState(null, '', '#/design');
      if (doc) start(doc);
      else setNote(error ?? 'That link does not hold a design.');
    });
  }, [booting]);

  if (booting)
    return (
      <div className="grid h-dvh place-items-center bg-[#f7f7f3]" role="status">
        <span className="inline-flex items-center gap-2 text-small text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-[#2b3a9e]" aria-hidden /> Opening the shared design
        </span>
      </div>
    );
  if (open)
    return (
      <Suspense
        fallback={
          <div className="grid h-dvh place-items-center bg-[#f4f4f0]" role="status">
            <Loader2 className="h-5 w-5 animate-spin text-[#2b3a9e]" aria-label="Opening the design studio" />
          </div>
        }
      >
        <Studio modal={false} onClose={() => useStudio.getState().closeStudio()} />
      </Suspense>
    );
  return <StartScreen />;
}

/** Load a design and open the studio (optionally with a menu open). */
function start(doc: DesignDoc, panel: Panel = null): boolean {
  // The store refuses a design it cannot repair (a size that is not a number): stay on the start screen and say so.
  if (useDesign.getState().load(doc) === false) {
    window.dispatchEvent(new CustomEvent(REFUSED, { detail: 'That design could not be opened: its outer size is not a number.' }));
    return false;
  }
  useStudio.getState().openStudio({ origin: 'page' });
  if (panel) useStudio.getState().set({ panel });
  return true;
}
const REFUSED = 'bh-design-refused';

const CARD = 'rounded-2xl bg-white ring-1 ring-stone-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.05)]';
const KICK = 'text-[10.5px] font-semibold uppercase tracking-[0.14em]';

function StartScreen() {
  const [saved, setSaved] = useState<SavedEntry[]>(() => listSaved());
  // Again after mount: the studio that just closed writes its last change in its own cleanup, which runs after
  // this screen's first render.
  useEffect(() => setSaved(listSaved()), []);
  const last = saved[0];
  const templates = useTemplates();
  const [w, setW] = useState('24');
  const [d, setD] = useState('20');
  const [stories, setStories] = useState<Footprint['stories']>(1);
  const size = useMemo(() => {
    const W = parseLen(w), D = parseLen(d);
    return W && D && W >= 2.4 && D >= 2.4 && W <= 30 && D <= 30 ? { w: W, d: D } : null;
  }, [w, d]);
  const file = useRef<HTMLInputElement>(null);
  const [bad, setBad] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setBad(String((e as CustomEvent<string>).detail));
    window.addEventListener(REFUSED, on);
    return () => window.removeEventListener(REFUSED, on);
  }, []);
  const [linkNote] = useState(() => {
    const n = bootNote;
    bootNote = null;
    return n;
  });

  const blank = (fw: number, fd: number, name = 'My cottage') => blankDoc({ w: fw, d: fd, stories }, name);
  const withTemplate = (id: string) => {
    if (!size || !templates) return;
    const t = templates.find((x) => x.id === id);
    const b = blank(size.w, size.d, `${t?.name ?? 'My'} cottage`);
    const out = t?.make(b);
    useStudio.getState().set({ accessible: /accessible/i.test(id) });
    start(out ? { ...out, meta: { ...out.meta, source: 'template' } } : b);
  };

  return (
    <main className="min-h-dvh bg-[#f7f7f3] bg-[linear-gradient(rgba(43,58,158,0.045)_1px,transparent_1px),linear-gradient(90deg,rgba(43,58,158,0.045)_1px,transparent_1px)] bg-[size:24px_24px] text-slate-900" aria-label="Design studio start">
      <div className="mx-auto max-w-[1080px] px-5 pb-16 pt-6 sm:px-8">
        <nav className="flex items-center justify-between">
          <a href={HOME_HREF} className="tap inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-small font-semibold text-slate-600 hover:bg-white hover:text-slate-900">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Backyard Homes PA
          </a>
          <a href={TOOL_HREF} className="tap inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-small font-semibold text-[#2b3a9e] hover:bg-white">
            Test a lot first <ArrowRight className="h-4 w-4" aria-hidden />
          </a>
        </nav>

        <header className="mt-10 max-w-[640px]">
          <div className={cx(KICK, 'inline-flex items-center gap-1.5 text-[#2b3a9e]')}>
            <PencilRuler className="h-3.5 w-3.5" aria-hidden /> Design studio
          </div>
          <h1 className="mt-2 text-[34px] font-semibold leading-[1.1] tracking-[-0.01em] text-slate-950 sm:text-[40px]">Design a backyard cottage.</h1>
          <p className="mt-3 text-body leading-relaxed text-slate-600">
            Pick a cottage to start from. Then choose a layout and a look, move the furniture, and walk through it in 3D. The cost and the code checks keep up as you go. It saves in this browser.
          </p>
        </header>

        {linkNote && (
          <p role="alert" className="mt-6 rounded-xl bg-rose-50 px-3.5 py-2.5 text-small text-rose-800 ring-1 ring-rose-200">
            {linkNote}
          </p>
        )}

        {last && (
          <button type="button" onClick={() => { const doc = loadSaved(last.id); if (doc) start(doc); }} className={cx(CARD, 'group mt-8 flex w-full items-center gap-4 p-4 text-left transition-shadow hover:shadow-[0_8px_30px_-14px_rgba(43,58,158,0.45)] focus-visible:outline-2 focus-visible:outline-[#2b3a9e]')} data-continue>
            <Thumb w={last.w} d={last.d} />
            <span className="min-w-0 flex-1">
              <span className={cx(KICK, 'block text-[#2b3a9e]')}>Continue</span>
              <span className="mt-0.5 block truncate text-lead font-semibold text-slate-900">{last.name}</span>
              <span className="block text-caption tabular-nums text-slate-500">
                {fmtFtIn(last.w)} × {fmtFtIn(last.d)} · {last.items} piece{last.items === 1 ? '' : 's'} · {ago(last.updatedAt)}
              </span>
            </span>
            <ArrowRight className="h-5 w-5 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-[#2b3a9e]" aria-hidden />
          </button>
        )}

        <SamplesRow onStart={(doc, accessible) => {
          useStudio.getState().set({ accessible });
          return start(doc);
        }} />

        <details className="group mt-8" data-more-starts>
          <summary className={cx(CARD, 'tap flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 focus-visible:outline-2 focus-visible:outline-[#2b3a9e] [&::-webkit-details-marker]:hidden')}>
            <span className="min-w-0">
              <span className="block font-semibold text-slate-900">More ways to start</span>
              <span className="block text-caption text-slate-500">An empty cottage at your own size, a plan image, or a design file.</span>
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180" aria-hidden />
          </summary>

        <section className="mt-6" aria-labelledby="bh-start-new">
          <h2 id="bh-start-new" className={cx(KICK, 'text-slate-500')}>Start new</h2>
          <ul className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
            {PRESETS.map((p) => (
              <li key={p.name}>
                <button type="button" onClick={() => void startPreset(p, stories)} className={cx(CARD, 'group flex h-full w-full flex-col p-3.5 text-left transition-shadow hover:shadow-[0_8px_30px_-14px_rgba(43,58,158,0.45)] focus-visible:outline-2 focus-visible:outline-[#2b3a9e]')} data-preset={p.name}>
                  <Thumb w={mOf(p.w)} d={mOf(p.d)} big />
                  <span className="mt-3 block font-semibold text-slate-900">{p.name}</span>
                  <span className="block text-caption tabular-nums text-slate-500">
                    {p.w} × {p.d} ft · {fmtSqft(mOf(p.w) * mOf(p.d))}
                  </span>
                  <span className="mt-1 block text-caption leading-snug text-slate-500">{p.note}</span>
                </button>
              </li>
            ))}
          </ul>

          <div className={cx(CARD, 'mt-3 flex flex-wrap items-end gap-3 p-3.5')}>
            <label className="flex flex-col gap-1">
              <span className="text-caption font-semibold text-slate-600">Width</span>
              <input value={w} onChange={(e) => setW(e.target.value)} aria-label="Width in feet" className="h-9 w-24 rounded-lg bg-white px-2.5 text-small tabular-nums ring-1 ring-stone-200 focus:outline-none focus:ring-2 focus:ring-[#2b3a9e]/60" />
            </label>
            <span className="pb-2 text-slate-400">×</span>
            <label className="flex flex-col gap-1">
              <span className="text-caption font-semibold text-slate-600">Depth</span>
              <input value={d} onChange={(e) => setD(e.target.value)} aria-label="Depth in feet" className="h-9 w-24 rounded-lg bg-white px-2.5 text-small tabular-nums ring-1 ring-stone-200 focus:outline-none focus:ring-2 focus:ring-[#2b3a9e]/60" />
            </label>
            <div className="flex flex-col gap-1">
              <span className="text-caption font-semibold text-slate-600">Stories</span>
              <div className="inline-flex rounded-lg bg-stone-100 p-0.5 ring-1 ring-stone-200/70" role="radiogroup" aria-label="Stories">
                {([1, 1.5, 2] as const).map((s) => (
                  <button key={s} type="button" role="radio" aria-checked={stories === s} onClick={() => setStories(s)} className={cx('tap h-8 rounded-md px-3 text-small font-semibold', stories === s ? 'bg-white text-slate-900 shadow-sm ring-1 ring-black/5' : 'text-slate-600')}>
                    {s === 1.5 ? '1½' : s}
                  </button>
                ))}
              </div>
            </div>
            <span className="pb-2 text-caption tabular-nums text-slate-500">{size ? `${fmtSqft(size.w * size.d * stories)} · feet, or 24' 6"` : 'Sizes from 8 to 98 ft'}</span>
            <button type="button" disabled={!size} onClick={() => size && start(blank(size.w, size.d))} className="tap ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2b3a9e] px-3.5 text-small font-semibold text-white shadow-sm hover:bg-[#24318a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2b3a9e] disabled:opacity-40" data-start-blank>
              Start with this size <ArrowRight className="h-4 w-4" aria-hidden />
            </button>
            {templates && templates.length > 0 && (
              <div className="flex w-full flex-wrap items-center gap-1.5 border-t border-stone-100 pt-3">
                <span className="mr-1 text-caption font-semibold text-slate-600">Or a layout at this size:</span>
                {templates.map((t) => (
                  <button key={t.id} type="button" disabled={!size} onClick={() => withTemplate(t.id)} className="tap rounded-full bg-[#2b3a9e]/[0.07] px-2.5 py-1 text-caption font-semibold text-[#2b3a9e] hover:bg-[#2b3a9e]/[0.12] disabled:opacity-40" title={t.note}>
                    {t.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="mt-8 grid gap-3 md:grid-cols-2" aria-label="Bring a design in">
          <button type="button" onClick={() => start(blank(mOf(24), mOf(20), 'Imported plan'), 'import')} className={cx(CARD, 'flex items-start gap-3 p-4 text-left hover:shadow-[0_8px_30px_-14px_rgba(43,58,158,0.45)] focus-visible:outline-2 focus-visible:outline-[#2b3a9e]')}>
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#2b3a9e]/[0.07] text-[#2b3a9e]">
              <ImageUp className="h-5 w-5" aria-hidden />
            </span>
            <span>
              <span className="block font-semibold text-slate-900">Import a plan image</span>
              <span className="block text-caption leading-snug text-slate-500">A floor plan picture or PDF page: walls, doors and windows are traced for you.</span>
            </span>
          </button>
          <button type="button" onClick={() => file.current?.click()} className={cx(CARD, 'flex items-start gap-3 p-4 text-left hover:shadow-[0_8px_30px_-14px_rgba(43,58,158,0.45)] focus-visible:outline-2 focus-visible:outline-[#2b3a9e]')}>
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#2b3a9e]/[0.07] text-[#2b3a9e]">
              <FolderOpen className="h-5 w-5" aria-hidden />
            </span>
            <span>
              <span className="block font-semibold text-slate-900">Open a design file</span>
              <span className="block text-caption leading-snug text-slate-500">{bad ?? 'A .design.json saved from the studio.'}</span>
            </span>
          </button>
          <input
            ref={file}
            type="file"
            accept=".json,application/json"
            className="hidden"
            tabIndex={-1}
            aria-hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const { doc, error } = await validated(JSON.parse(await f.text()), asDoc);
                if (doc) start(doc);
                else setBad(error ?? 'That file is not a design from here.');
              } catch {
                setBad('That file could not be read.');
              }
            }}
          />
        </section>
        </details>

        {saved.length > 0 && (
          <section className="mt-8" aria-labelledby="bh-start-saved">
            <h2 id="bh-start-saved" className={cx(KICK, 'text-slate-500')}>Saved in this browser</h2>
            <ul className={cx(CARD, 'mt-3 divide-y divide-stone-100')}>
              {saved.map((s) => (
                <li key={s.id} className="flex items-center gap-3 px-3.5 py-2.5">
                  <Thumb w={s.w} d={s.d} small />
                  <button type="button" onClick={() => { const doc = loadSaved(s.id); if (doc) start(doc); }} className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-[#2b3a9e]">
                    <span className="block truncate text-small font-semibold text-slate-900 hover:text-[#2b3a9e]">{s.name}</span>
                    <span className="block text-caption tabular-nums text-slate-500">
                      {fmtFtIn(s.w)} × {fmtFtIn(s.d)} · {s.items} piece{s.items === 1 ? '' : 's'} · {ago(s.updatedAt)}
                      {s.lotId ? ' · from a lot' : ''}
                    </span>
                  </button>
                  <button type="button" onClick={() => (removeSaved(s.id), setSaved(listSaved()))} aria-label={`Delete ${s.name}`} title="Delete from this browser" className="tap grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-700">
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}

/** A tiny plan outline of the footprint. */
function Thumb({ w, d, big, small }: { w: number; d: number; big?: boolean; small?: boolean }) {
  const s = Math.max(w, d);
  const box = small ? 36 : big ? 64 : 52;
  const rw = (w / s) * (box - 10), rd = (d / s) * (box - 10);
  return (
    <svg width={big ? '100%' : box} height={box} viewBox={`0 0 ${box} ${box}`} className={cx('shrink-0 rounded-lg bg-[#f4f5fb]', big && 'h-16')} aria-hidden preserveAspectRatio="xMidYMid meet">
      <rect x={(box - rw) / 2} y={(box - rd) / 2} width={rw} height={rd} fill="#fff" stroke="#2b3a9e" strokeWidth={2} />
    </svg>
  );
}

function ago(iso: string) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
