// The studio's simple shell, and its default. The drawing fills the screen, as the map does in the rest of the tool,
// with the tool's own cards over it:
//   left    the three steps: pick a layout (and a size), pick a look, add furniture
//   right   what it costs and whether it passes the checks (and still fits the lot it came from)
//   top     3D / Plan / Walk, inside or outside, photo or blue line; undo, a picture, a link, close
// Everything else the studio can do (drawing walls, single finishes, the yard, import, AI furnish, drawing sheets)
// is one button away: "All tools" opens the full shell (Studio.tsx), and "Simple" there comes back.
// The plan and 3D views, the catalog, the checks and the cost are the full shell's own; only the frame differs.
import { useEffect, useLayoutEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { AlertTriangle, Check, ChevronDown, CircleAlert, Cloud, CloudOff, Copy, Image as ImageIcon, Info, Link2, Loader2, MapPin, Redo2, RotateCcw, RotateCw, SlidersHorizontal, Trash2, Undo2, X } from 'lucide-react';
import { cx } from '../../../lib/cx';
import { PANEL, PANEL_BODY } from '../../../components/Panel';
import { GLASS, GlassButton } from '../../../components/primitives';
import FoldCard from '../../test/FoldCard';
import { MiniPlan } from '../ai/MiniPlan';
import type { Check as DesignCheck } from '../contracts';
import { FINISH_BY_ID, STANDARD } from '../finishes/finishes';
import { blankDoc, type DesignDoc, type Footprint, type RoofForm } from '../model';
import { DEFAULT_CUTAWAY, useDesign } from '../store';
import { useViewInsets } from '../three/insets';
import { useSiteUi } from '../site/state';
import { useTool } from '../../store';
import { deleteSelection, duplicateSelection, replaceDoc, resize, rotateSelection, setStories } from './actions';
import { CatalogPanel } from './CatalogPanel';
import { Centre } from './Centre';
import { useChecks, useCost, useTemplates } from './derived';
import { Choice, LenField, Row, TextField } from './Fields';
import { loadLane, pick } from './lanes';
import { grossArea, kindOf } from './localOps';
import { applyLook, lookOf, LOOKS } from './looks';
import { useShellMode } from './mode';
import { download, shareLink, slug } from './saved';
import { useStudio } from './shell';
import { LaneSlot } from './Slot';
import { useLotFit } from './TopBar';
import { useCatalog } from './useCatalog';
import { fmtFtIn, fmtSqft } from './units';

/** Both side cards: as wide as the tool's own panels, a little narrower on a small screen. */
const SIDE = 'clamp(252px, 23vw, 316px)';
/** What the plan keeps clear on each side: a card and the gaps around it. */
const SIDE_CLEAR = `calc(${SIDE} + 24px)`;

const money = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `$${Math.round(n / 1e3)}k` : `$${Math.round(n).toLocaleString('en-US')}`);
const clock = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const storiesText = (s: Footprint['stories']) => (s === 1 ? '1 story' : s === 1.5 ? '1½ stories' : '2 stories');

/** The standard finishes by look key: a design that never set one wears the first look. */
const STD_LOOK = { exterior: STANDARD.exterior, roof: STANDARD.roof, trim: STANDARD.trim, defaultFloor: STANDARD.floor, cabinets: STANDARD.cabinets, counters: STANDARD.counters };

function useWide() {
  const q = '(min-width: 1120px)';
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

/** The first time this shell opens in a visit it shows the cottage as a photo (the full shell opens on the blue
 *  line drawing); after that the style is whatever was picked last. */
let styleSet = false;

export function SimpleStudio({ onClose }: { onClose: () => void }) {
  const wide = useWide();
  // One view at a time, turned freely, with the Select tool (before the first paint: no flash of the split view).
  useLayoutEffect(() => {
    const d = useDesign.getState();
    if (d.view === 'split') d.setView('3d');
    if (d.camera === 'axon' || d.camera === 'top') d.setCamera('orbit');
    if (d.tool !== 'select') d.setTool('select');
    if (!styleSet) {
      styleSet = true;
      d.setStyle('photo');
      d.setExplode(false);
    }
    useStudio.getState().set({ yard: false });
    if (useStudio.getState().lot) useSiteUi.getState().toggleWhole(d.cutaway === null);
  }, []);
  // Whatever else changes the view (leaving the walkthrough goes back to the drawing camera): still one view,
  // turned freely.
  useEffect(
    () =>
      useDesign.subscribe((s) => {
        if (s.camera === 'axon' || s.camera === 'top') s.setCamera('orbit');
        if (s.view === 'split') s.setView('3d');
      }),
    [],
  );
  // The 3D view frames the cottage between the cards (three/insets.ts), and again when the window changes.
  useLayoutEffect(() => {
    const on = () => {
      const side = Math.min(316, Math.max(252, window.innerWidth * 0.23)) + 24;
      useViewInsets.getState().set(side, wide ? side : 0);
    };
    on();
    window.addEventListener('resize', on);
    return () => {
      window.removeEventListener('resize', on);
      useViewInsets.getState().set(0, 0);
    };
  }, [wide]);
  // (the view choices sit in the top row on a wide window, under the actions on a narrower one)
  const vars = { '--bh-side-l': SIDE_CLEAR, '--bh-side-r': wide ? SIDE_CLEAR : '0px', '--bh-top': wide ? '52px' : '104px' } as CSSProperties;
  return (
    <div className="relative flex min-h-0 flex-1" style={vars} data-design-simple>
      <Centre phone={false} simple />
      <StepsCard withSummary={!wide} />
      <ViewBar below={!wide} />
      <ActionBar onClose={onClose} />
      {wide && (
        <aside aria-label="Cost and checks" className={cx(PANEL, 'absolute right-3 top-[60px] z-30 max-h-[calc(100%-72px)]')} style={{ width: SIDE }} data-design-summary>
          <div className={cx(PANEL_BODY, 'pt-3.5')}>
            <Summary />
          </div>
        </aside>
      )}
      <SelectionBar />
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ left: the steps

function StepsCard({ withSummary }: { withSummary: boolean }) {
  const name = useDesign((s) => s.doc.name);
  const fp = useDesign((s) => s.doc.footprint);
  const area = useDesign((s) => grossArea(s.doc));
  const lot = useStudio((s) => s.lot);
  const rename = (n: string) => n && useDesign.getState().edit((d) => ({ ...d, name: n }));
  return (
    <aside aria-label="Design steps" className={cx(PANEL, 'absolute left-3 top-3 z-30 max-h-[calc(100%-24px)]')} style={{ width: SIDE }} data-design-steps>
      <div className="shrink-0 px-4 pb-2.5 pt-3.5">
        <div className="text-caption font-semibold uppercase tracking-[0.14em] text-violet-700">{lot ? 'Design inside' : 'Design studio'}</div>
        <div className="-mx-2 mt-0.5">
          <TextField bare label="Design name" value={name} onCommit={rename} className="h-8 bg-transparent font-display text-[17px] font-bold tracking-tight text-slate-900 ring-transparent hover:ring-stone-200" />
        </div>
        <div className="mt-0.5 text-small tabular-nums text-slate-600" data-floor-area-line>
          {fmtFtIn(fp.w)} × {fmtFtIn(fp.d)} · <span data-floor-area>{fmtSqft(area)}</span> · {storiesText(fp.stories)}
        </div>
        {lot && (
          <div className="mt-1 flex min-w-0 items-center gap-1 text-caption text-slate-500">
            <MapPin className="h-3 w-3 shrink-0 text-violet-600" aria-hidden />
            <span className="min-w-0 truncate">{lot.address}</span>
          </div>
        )}
      </div>
      <div className={cx(PANEL_BODY, 'space-y-2.5 pt-1')}>
        <FoldCard title="1. Layout" storageKey="bh-design-ui:fold:layout">
          <LayoutStep />
        </FoldCard>
        <FoldCard title="2. Look" storageKey="bh-design-ui:fold:look">
          <LookStep />
        </FoldCard>
        <FoldCard title="3. Furniture" storageKey="bh-design-ui:fold:furniture" defaultOpen={false} bodyClass="border-t border-violet-200/60 p-1.5">
          <CatalogPanel compact className="h-[min(540px,58vh)] overflow-hidden rounded-lg ring-1 ring-stone-200/80" />
        </FoldCard>
        {withSummary && (
          <FoldCard title="Cost and checks" storageKey="bh-design-ui:fold:summary">
            <Summary />
          </FoldCard>
        )}
        <SaveLine />
      </div>
    </aside>
  );
}

/** Step 1: a layout fitted to this size (the rules lane's templates), and the size itself. */
function LayoutStep() {
  const fp = useDesign((s) => s.doc.footprint);
  // The layouts depend on the size alone: not rebuilt while the roof is dragged.
  const sizeKey = `${fp.w}|${fp.d}|${fp.stories}`;
  const size = useMemo(() => fp, [sizeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useTemplates(size);
  const cat = useCatalog();
  // Each layout as it would come out for this size, for its thumbnail. (A click lays it out again from the design
  // as it is then: the look picked since stays on.)
  const previews = useMemo(() => {
    const m = new Map<string, DesignDoc | null>();
    const doc = useDesign.getState().doc;
    for (const t of list ?? []) if (!t.why) m.set(t.id, t.make(doc));
    return m;
  }, [list]);
  const say = useStudio((s) => s.say);
  const lim = fp.limits;
  const empty = () => {
    const d = useDesign.getState().doc;
    const b = blankDoc({ ...d.footprint }, d.name);
    replaceDoc({ ...b, id: d.id, finishes: d.finishes, meta: { ...d.meta } });
    say('Empty room. Undo to go back.');
  };
  return (
    <div data-step="layout">
      {list === null ? (
        <p className="text-caption text-slate-500">Loading the layouts…</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2" aria-label="Layouts">
          {list.map((t) => {
            const preview = previews.get(t.id) ?? null;
            return (
              <li key={t.id}>
                <button
                  type="button"
                  disabled={!!t.why}
                  title={t.why ?? t.note}
                  data-template={t.id}
                  onClick={() => {
                    const next = t.make(useDesign.getState().doc);
                    if (!next) return say(`The ${t.name} layout does not fit this size.`);
                    useStudio.getState().set({ accessible: /accessible/i.test(t.id) });
                    replaceDoc(next);
                    say(`${t.name} layout in. Undo to go back.`);
                  }}
                  className="tap group block w-full rounded-xl bg-white p-1.5 text-left ring-1 ring-stone-200 transition hover:ring-violet-400 focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-45 disabled:hover:ring-stone-200"
                >
                  <span className="grid aspect-[4/3] place-items-center overflow-hidden rounded-lg bg-[#f4f5fb]">
                    {preview ? <MiniPlan doc={preview} catalog={cat.fromLane ? cat.byId : undefined} className="h-full w-full p-1" title={`${t.name} layout`} /> : <span className="px-1 text-center text-[11px] leading-tight text-slate-500">{t.why ? 'Needs a bigger cottage' : ''}</span>}
                  </span>
                  <span className="mt-1 block truncate px-0.5 text-caption font-semibold text-slate-800">{t.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-3 space-y-1">
        <LenField label="Width" value={fp.w} onCommit={(v) => resize({ w: v })} min={2.4} max={lim?.maxW ?? 30} hint={lim?.maxW ? `The lot allows up to ${fmtFtIn(lim.maxW)}` : 'Outside to outside'} />
        <LenField label="Depth" value={fp.d} onCommit={(v) => resize({ d: v })} min={2.4} max={lim?.maxD ?? 30} hint={lim?.maxD ? `The lot allows up to ${fmtFtIn(lim.maxD)}` : 'Outside to outside'} />
        <Row label="Stories">
          <Choice label="Stories" value={fp.stories} onChange={(v) => setStories(v)} options={[{ value: 1, label: '1' }, { value: 1.5, label: '1½', hint: 'A loft under the roof' }, { value: 2, label: '2' }]} />
        </Row>
      </div>
      <button type="button" onClick={empty} className="tap mt-2 inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-caption font-semibold text-violet-700 hover:underline focus-visible:outline-2 focus-visible:outline-violet-500" data-empty-room>
        <RotateCcw className="h-3 w-3" aria-hidden /> Start from an empty room
      </button>
    </div>
  );
}

const ROOFS: { value: RoofForm; label: string }[] = [
  { value: 'gable', label: 'Gable' },
  { value: 'hip', label: 'Hip' },
  { value: 'shed', label: 'Shed' },
  { value: 'flat', label: 'Flat' },
];

/** Step 2: one of six looks (ui/looks.ts: siding, roof, trim, floors, cabinets and worktops together), and the roof's shape. */
function LookStep() {
  const finishes = useDesign((s) => s.doc.finishes);
  const form = useDesign((s) => s.doc.footprint.roof.form);
  const current = useMemo(() => lookOf({ finishes } as DesignDoc, STD_LOOK), [finishes]);
  const colour = (id: string) => FINISH_BY_ID.get(id)?.color ?? '#ddd';
  return (
    <div data-step="look">
      <ul className="grid grid-cols-2 gap-2" aria-label="Looks">
        {LOOKS.map((l) => {
          const on = current?.id === l.id;
          return (
            <li key={l.id}>
              <button
                type="button"
                aria-pressed={on}
                title={l.note}
                data-look={l.id}
                onClick={() => useDesign.getState().edit((d) => applyLook(d, l))}
                className={cx('tap block w-full rounded-xl bg-white p-1.5 text-left transition focus-visible:outline-2 focus-visible:outline-violet-500', on ? 'ring-2 ring-violet-500' : 'ring-1 ring-stone-200 hover:ring-violet-400')}
              >
                {/* roof over siding, the floor beside them */}
                <span className="flex h-11 overflow-hidden rounded-lg ring-1 ring-black/10" aria-hidden>
                  <span className="flex flex-[3] flex-col">
                    <span className="flex-[2]" style={{ background: colour(l.finishes.roof) }} />
                    <span className="flex-[3]" style={{ background: colour(l.finishes.exterior) }} />
                  </span>
                  <span className="flex-[2]" style={{ background: colour(l.finishes.defaultFloor) }} />
                </span>
                <span className="mt-1 flex items-center gap-1 px-0.5 text-caption font-semibold text-slate-800">
                  <span className="min-w-0 truncate">{l.name}</span>
                  {on && <Check className="h-3 w-3 shrink-0 text-violet-600" aria-hidden />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3">
        <div className="mb-1 text-caption text-slate-600">Roof shape</div>
        <Choice label="Roof shape" value={form} onChange={(v) => useDesign.getState().edit((d) => ({ ...d, footprint: { ...d.footprint, roof: { ...d.footprint.roof, form: v } } }))} options={ROOFS} />
      </div>
    </div>
  );
}

function SaveLine() {
  const save = useStudio((s) => s.save);
  const text = save.state === 'saving' ? 'Saving…' : save.state === 'error' ? 'Not saved: this browser would not keep it' : save.state === 'saved' && save.at ? `Saved in this browser at ${clock(save.at)}` : 'Saved in this browser as you go';
  return (
    <p className="flex items-center gap-1.5 px-1 text-[11px] text-slate-500" role="status" data-save-state={save.state}>
      {save.state === 'saving' ? <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden /> : save.state === 'error' ? <CloudOff className="h-3 w-3 text-rose-600" aria-hidden /> : <Cloud className={cx('h-3 w-3', save.state === 'saved' ? 'text-emerald-600' : 'text-slate-400')} aria-hidden />}
      {text}
    </p>
  );
}

// ------------------------------------------------------------------------------------------------ right: cost and checks

const TONE = {
  good: { box: 'bg-emerald-50 ring-emerald-200', text: 'text-emerald-800', icon: Check, iconCls: 'bg-emerald-600' },
  warn: { box: 'bg-amber-50 ring-amber-200', text: 'text-amber-800', icon: AlertTriangle, iconCls: 'bg-amber-500' },
  bad: { box: 'bg-rose-50 ring-rose-200', text: 'text-rose-800', icon: CircleAlert, iconCls: 'bg-rose-600' },
} as const;

const SEV = {
  error: { icon: CircleAlert, cls: 'text-rose-600', word: 'To fix' },
  warn: { icon: AlertTriangle, cls: 'text-amber-600', word: 'To check' },
  info: { icon: Info, cls: 'text-sky-600', word: 'Note' },
} as const;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The answer first, as on the lot page: the cost, then one line on whether it passes, then what to fix. */
function Summary() {
  const cost = useCost();
  const checks = useChecks();
  const fit = useLotFit();
  const lot = useStudio((s) => s.lot);
  const level = useTool((s) => s.costLevel);
  const place = useDesign((s) => s.doc.meta.place);
  const cat = useCatalog();
  const lookup = useMemo(() => (cat.fromLane ? (id: string) => cat.byId.get(id) : null), [cat]);
  const errors = checks?.filter((c) => c.severity === 'error') ?? [];
  const warns = checks?.filter((c) => c.severity === 'warn') ?? [];
  const notes = checks?.filter((c) => c.severity === 'info') ?? [];
  const lotBad = fit ? !fit.fits : false;
  const tone = errors.length || lotBad ? 'bad' : warns.length ? 'warn' : 'good';
  const T = TONE[tone];
  const headline = lotBad ? 'Too big for the lot' : errors.length ? `${plural(errors.length, 'thing', 'things')} to fix` : warns.length ? `${plural(warns.length, 'thing', 'things')} to check` : 'Passes every check';
  const sub = lotBad ? fit?.why ?? 'Make it smaller, or pick another layout.' : errors.length ? 'Click one to see it in the drawing.' : warns.length ? 'Worth a look before building.' : fit ? 'Room sizes, doors, windows and the lot limits.' : 'Room sizes, doors, windows and clearances.';
  return (
    <div className="space-y-3" data-summary>
      <div>
        <div className="text-caption font-semibold uppercase tracking-[0.14em] text-violet-700">Estimated cost to build</div>
        {cost ? (
          <>
            <div className="mt-0.5 font-display text-[30px] font-bold leading-none tracking-tight text-slate-900 tabular-nums" data-cost>
              {money(cost.total)}
            </div>
            <div className="mt-1 text-small tabular-nums text-slate-600">
              {money(cost.low)} to {money(cost.high)} · {money(cost.perSqft)} per sq ft
            </div>
          </>
        ) : (
          <div className="mt-1 text-small text-slate-500" data-cost>
            Working it out…
          </div>
        )}
      </div>

      <div className={cx('flex items-start gap-2.5 rounded-xl p-2.5 ring-1', T.box)} data-verdict={tone}>
        <span className={cx('mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-white', T.iconCls)}>
          <T.icon className="h-3.5 w-3.5" aria-hidden />
        </span>
        <span className="min-w-0">
          <span className={cx('block font-display text-body font-bold leading-tight', T.text)} data-checks-count>
            {checks === null && !fit ? 'Checking…' : headline}
          </span>
          <span className={cx('mt-0.5 block text-caption leading-snug', T.text, 'opacity-85')}>{sub}</span>
        </span>
      </div>

      {fit && (
        <div className="flex items-center gap-2 rounded-lg bg-white px-2.5 py-2 text-small ring-1 ring-stone-200" data-lot-fit={String(fit.fits)}>
          {fit.fits ? <Check className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden /> : <CircleAlert className="h-4 w-4 shrink-0 text-rose-600" aria-hidden />}
          <span className="font-semibold text-slate-800">{fit.fits ? 'Fits this lot' : 'Does not fit this lot'}</span>
        </div>
      )}

      {errors.length + warns.length > 0 && (
        <ul className="space-y-0.5" aria-label="What to fix or check" data-checks>
          {[...errors, ...warns].map((c) => (
            <CheckRow key={c.id + (c.ids?.join() ?? '')} c={c} />
          ))}
        </ul>
      )}

      {notes.length > 0 && (
        <details className="group rounded-lg bg-stone-50 ring-1 ring-stone-200/80">
          <summary className="tap flex cursor-pointer list-none items-center justify-between rounded-lg px-2.5 py-2 text-caption font-semibold text-slate-700 focus-visible:outline-2 focus-visible:outline-violet-500 [&::-webkit-details-marker]:hidden">
            Good to know ({notes.length})
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <ul className="space-y-0.5 px-1 pb-1.5">
            {notes.map((c) => (
              <CheckRow key={c.id + (c.ids?.join() ?? '')} c={c} />
            ))}
          </ul>
        </details>
      )}

      <FoldCard title="Cost breakdown" storageKey="bh-design-ui:fold:cost" defaultOpen={false} bodyClass="border-t border-violet-200/60 p-2.5">
        <LaneSlot lane="costPanel" names={['CostPanel']} title="Cost breakdown" note="Where the money goes: the shell, the finishes, the fees." compact props={{ compact: true, catalog: lookup, place: lot?.record.lot.place ?? place ?? null, level: lot ? level : 'mid' }} />
      </FoldCard>
    </div>
  );
}

function CheckRow({ c }: { c: DesignCheck }) {
  const S = SEV[c.severity] ?? SEV.info;
  const go = () => {
    if (!c.ids?.length) return;
    const s = useDesign.getState();
    s.select(c.ids);
    (s.view === 'plan' ? s.pickers.plan : (s.pickers['3d'] ?? s.pickers.plan))?.frame?.(c.ids);
  };
  return (
    <li>
      <button type="button" onClick={go} disabled={!c.ids?.length} className="tap flex w-full items-start gap-2 rounded-lg px-1.5 py-1 text-left text-caption leading-snug text-slate-700 hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-violet-500 disabled:cursor-default disabled:hover:bg-transparent">
        <S.icon className={cx('mt-[1px] h-3.5 w-3.5 shrink-0', S.cls)} aria-label={S.word} />
        <span className="min-w-0">
          {c.text}
          {c.ref && <span className="ml-1 whitespace-nowrap text-[10.5px] text-slate-400">{c.ref}</span>}
        </span>
      </button>
    </li>
  );
}

// ------------------------------------------------------------------------------------------------ top: the view

type Mode = '3d' | 'plan' | 'walk';

/** A small choice on glass: the option that is on is the tool's violet. */
function Pills<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; hint?: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className={cx('pointer-events-auto inline-flex rounded-xl p-0.5', GLASS)}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={String(o.value)} type="button" role="radio" aria-checked={on} title={o.hint} onClick={() => onChange(o.value)} className={cx('tap h-8 rounded-[10px] px-3 text-caption font-semibold transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-500', on ? 'bg-violet-600 text-white shadow-sm' : 'text-slate-700 hover:bg-white/70 hover:text-slate-950')}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function ViewBar({ below }: { below: boolean }) {
  const view = useDesign((s) => s.view);
  const camera = useDesign((s) => s.camera);
  const style = useDesign((s) => s.style);
  const cut = useDesign((s) => s.cutaway !== null);
  const stories = useDesign((s) => s.doc.footprint.stories);
  const level = useDesign((s) => s.level);
  const fromLot = useStudio((s) => !!s.lot);
  const mode: Mode = view === 'plan' ? 'plan' : camera === 'walk' ? 'walk' : '3d';
  const d = useDesign.getState();
  const go = (m: Mode) => {
    if (m === 'plan') return d.setView('plan');
    d.setView('3d');
    d.setCamera(m === 'walk' ? 'walk' : 'orbit');
  };
  return (
    <div className={cx('pointer-events-none absolute z-30 flex flex-wrap items-start justify-center gap-2 px-2', below ? 'top-[60px]' : 'top-3')} style={{ left: 'var(--bh-side-l)', right: 'var(--bh-side-r)' }} data-design-ui data-design-viewbar>
      <Pills
        label="View"
        value={mode}
        onChange={go}
        options={[
          { value: '3d', label: '3D', hint: 'Turn it around' },
          { value: 'plan', label: 'Plan', hint: 'The floor plan, from above' },
          { value: 'walk', label: 'Walk', hint: 'Walk through at eye height' },
        ]}
      />
      {mode === '3d' && (
        <Pills
          label="Show"
          value={cut ? 'in' : 'out'}
          onChange={(v) => {
            // From a lot, the whole house comes with its yard and the houses next door: step back to see the lot.
            if (fromLot) useSiteUi.getState().toggleWhole(v === 'out');
            d.setCutaway(v === 'in' ? DEFAULT_CUTAWAY : null);
          }}
          options={[
            { value: 'in', label: 'Inside', hint: 'The walls cut down to see the rooms' },
            { value: 'out', label: 'Outside', hint: 'The whole house with its roof' },
          ]}
        />
      )}
      {mode !== 'plan' && (
        <Pills
          label="Style"
          value={style}
          onChange={(v) => {
            styleSet = true;
            d.setStyle(v);
            d.setExplode(v === 'blueprint' && mode === '3d');
          }}
          options={[
            { value: 'photo', label: 'Photo', hint: 'Real materials and light' },
            { value: 'blueprint', label: 'Blue line', hint: 'A blue line drawing with labels' },
          ]}
        />
      )}
      {stories !== 1 && mode !== 'walk' && (
        <Pills
          label="Level"
          value={level}
          onChange={(v) => d.setLevel(v)}
          options={[
            { value: 0, label: 'Ground' },
            { value: 1, label: stories === 1.5 ? 'Loft' : 'Upper' },
          ]}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ top right: actions

const TEXT_BTN = 'h-9 w-auto gap-1.5 px-3 text-caption font-semibold text-slate-800 inline-flex items-center';

function ActionBar({ onClose }: { onClose: () => void }) {
  const canUndo = useDesign((s) => s.past.length > 0 || !!s.pending);
  const canRedo = useDesign((s) => s.future.length > 0);
  const say = useStudio((s) => s.say);
  const [busy, setBusy] = useState<'picture' | 'link' | null>(null);
  const run = async (key: 'picture' | 'link', fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      console.warn('[design] could not save', e);
      say(key === 'picture' ? 'The picture could not be saved. Try again.' : 'The link could not be copied.');
    } finally {
      setBusy(null);
    }
  };
  const picture = () =>
    run('picture', async () => {
      const s = useDesign.getState();
      const plan = s.view === 'plan';
      const p = plan ? s.pickers.plan : s.pickers['3d'];
      if (!p?.snapshot) throw new Error('the view is not ready');
      download(await p.snapshot({ scale: plan ? 2 : 3 }), `${slug(s.doc.name)}-${plan ? 'plan' : '3d'}.png`);
      say('Picture saved');
    });
  const link = () =>
    run('link', async () => {
      const doc = useDesign.getState().doc;
      const core = pick<(d: DesignDoc) => Promise<string>>(await loadLane('persist'), ['shareURL']);
      await navigator.clipboard.writeText(core ? await core(doc) : await shareLink(doc));
      say('Link copied: the whole design is in it');
    });
  return (
    <div className="absolute right-3 top-3 z-30 flex items-center gap-1.5" role="toolbar" aria-label="Design actions" data-design-ui data-design-actions>
      <div className={cx('flex overflow-hidden rounded-xl', GLASS)}>
        <GlassButton bare onClick={() => useDesign.getState().undo()} disabled={!canUndo} aria-label="Undo" title="Undo" className="h-9 w-9">
          <Undo2 className="h-4 w-4" aria-hidden />
        </GlassButton>
        <GlassButton bare onClick={() => useDesign.getState().redo()} disabled={!canRedo} aria-label="Redo" title="Redo" className="h-9 w-9">
          <Redo2 className="h-4 w-4" aria-hidden />
        </GlassButton>
      </div>
      <GlassButton onClick={() => void picture()} aria-busy={busy === 'picture'} title="Save this view as a picture" className={TEXT_BTN} data-save-picture>
        {busy === 'picture' ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <ImageIcon className="h-4 w-4" aria-hidden />}
        <span className="hidden min-[1280px]:inline">Picture</span>
        <span className="sr-only min-[1280px]:hidden">Picture</span>
      </GlassButton>
      <GlassButton onClick={() => void link()} aria-busy={busy === 'link'} title="Copy a link to this design" className={TEXT_BTN} data-copy-link>
        {busy === 'link' ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Link2 className="h-4 w-4" aria-hidden />}
        <span className="hidden min-[1280px]:inline">Link</span>
        <span className="sr-only min-[1280px]:hidden">Link</span>
      </GlassButton>
      <GlassButton onClick={() => useShellMode.getState().set('full')} title="Every tool: draw walls, pick single finishes, the yard, import, drawing sheets" className={TEXT_BTN} data-shell-full>
        <SlidersHorizontal className="h-4 w-4 text-violet-700" aria-hidden />
        All tools
      </GlassButton>
      <GlassButton onClick={onClose} aria-label="Close the design studio" title="Close (Esc twice)" className="h-9 w-9" data-autofocus>
        <X className="h-[18px] w-[18px]" aria-hidden />
      </GlassButton>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ bottom: the selection

/** What is selected, and the three things to do with it. Walls and rooms are changed in the full shell. */
function SelectionBar() {
  const sel = useDesign((s) => s.selection);
  const doc = useDesign((s) => s.doc);
  const placing = useDesign((s) => !!s.placing);
  const walking = useDesign((s) => s.camera === 'walk' && s.view !== 'plan');
  const { byId } = useCatalog();
  const live = sel.map((id) => ({ id, kind: kindOf(doc, id) })).filter((x) => x.kind);
  if (!live.length || placing || walking) return <ViewHint />;
  const items = live.filter((x) => x.kind === 'item');
  const openings = live.filter((x) => x.kind === 'opening');
  const pieces = items.length + openings.length;
  const one = live.length === 1 ? live[0] : null;
  const item = one?.kind === 'item' ? doc.items.find((i) => i.id === one.id) : undefined;
  const name = item
    ? byId.get(item.type)?.name ?? 'Piece'
    : one?.kind === 'opening'
      ? byId.get(doc.openings.find((o) => o.id === one.id)?.type ?? '')?.name ?? 'Door or window'
      : one?.kind === 'room'
        ? doc.rooms.find((r) => r.id === one.id)?.name || 'Room'
        : one?.kind === 'wall'
          ? 'Wall'
          : `${live.length} selected`;
  const turn = (deg: number) => rotateSelection((deg * Math.PI) / 180);
  let body: ReactNode;
  if (pieces === 0) {
    body = <span className="px-1 text-caption text-slate-600">Walls and rooms are changed with All tools.</span>;
  } else {
    body = (
      <>
        {items.length > 0 && (
          <>
            <BarBtn label="Turn left" onClick={() => turn(-90)}>
              <RotateCcw className="h-4 w-4" aria-hidden />
            </BarBtn>
            <BarBtn label="Turn right" onClick={() => turn(90)}>
              <RotateCw className="h-4 w-4" aria-hidden />
            </BarBtn>
          </>
        )}
        <BarBtn label="Copy" onClick={duplicateSelection} text>
          <Copy className="h-4 w-4" aria-hidden /> Copy
        </BarBtn>
        <BarBtn label="Delete" onClick={deleteSelection} text danger>
          <Trash2 className="h-4 w-4" aria-hidden /> Delete
        </BarBtn>
      </>
    );
  }
  return (
    <div className="pointer-events-none absolute bottom-3 z-30 flex justify-center px-2" style={{ left: 'var(--bh-side-l)', right: 'var(--bh-side-r)' }} data-design-ui>
      <div className={cx('pointer-events-auto flex max-w-full items-center gap-1 rounded-2xl py-1 pl-3 pr-1', GLASS)} role="toolbar" aria-label={`Selected: ${name}`} data-selection-bar>
        <span className="min-w-0 max-w-[180px] truncate pr-1 text-small font-semibold text-slate-900">{name}</span>
        {body}
        <BarBtn label="Done" onClick={() => useDesign.getState().select([])}>
          <X className="h-4 w-4" aria-hidden />
        </BarBtn>
      </div>
    </div>
  );
}

function BarBtn({ label, onClick, children, text, danger }: { label: string; onClick: () => void; children: ReactNode; text?: boolean; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={cx('tap inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-caption font-semibold transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-500', text ? 'px-2.5' : 'w-9', danger ? 'text-rose-700 hover:bg-rose-50' : 'text-slate-700 hover:bg-white/80 hover:text-slate-950')}>
      {children}
    </button>
  );
}

/** With nothing selected: one quiet line on how to move about (the walkthrough brings its own). */
function ViewHint() {
  const plan = useDesign((s) => s.view === 'plan');
  const walking = useDesign((s) => s.camera === 'walk' && s.view !== 'plan');
  const placing = useDesign((s) => !!s.placing);
  if (walking || placing) return null;
  return (
    <div className="pointer-events-none absolute bottom-3 z-20 flex justify-center px-2" style={{ left: 'var(--bh-side-l)', right: 'var(--bh-side-r)' }}>
      <p className="rounded-full bg-white/70 px-3 py-1 text-[11px] text-slate-600 backdrop-blur" data-view-hint>
        {plan ? 'Click a piece to select it · drag it to move it · scroll to zoom' : 'Drag to turn · scroll to zoom · click a piece to move or turn it'}
      </p>
    </div>
  );
}
