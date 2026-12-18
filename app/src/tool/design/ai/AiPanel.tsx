// AI furnish: a brief in plain words -> two or three layouts drawn as blueprint thumbnails -> Apply (one undo step).
// Standalone: the studio shell mounts it inside its "AI furnish" card and passes onApply/onClose; without them it
// edits the store itself.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, CircleStop, LoaderCircle, RefreshCw, Sparkles } from 'lucide-react';
import { cx } from '../../../lib/cx';
import type { CatalogItem } from '../contracts';
import { useDesign } from '../store';
import { furnishOptions, rebase, type AiFailure, type FurnishResult } from './client';
import { MiniPlan } from './MiniPlan';
import type { FurnishMode } from './schema';
import { ftIn, useAiSources } from './useSources';

const INK = '#2b3a9e';
const SUGGESTIONS = ['1-bed for a grandparent, accessible', 'Home office + guest', 'Studio for a young couple', '2-bed for a small family', 'Rental unit, durable finishes', 'Artist studio with lots of light'];
const BUDGET_MAX = 100_000;

export interface AiPanelProps {
  /** The shell's catalog (else the catalog lane is loaded here). */
  catalog?: CatalogItem[];
  finishes?: (string | { id: string })[];
  /** Called with { doc } when the user applies an option (the shell puts it in as one undo step). */
  onApply?: (out: { doc: import('../model').DesignDoc; title: string }) => void;
  onClose?: () => void;
}

export function AiPanel({ catalog: propCatalog, finishes: propFinishes, onApply, onClose }: AiPanelProps) {
  const doc = useDesign((s) => s.doc);
  const level = useDesign((s) => s.level);
  const { catalog, finishes, byId } = useAiSources(propCatalog, propFinishes);
  const [brief, setBrief] = useState('');
  const [mode, setMode] = useState<FurnishMode>('layout');
  const [budget, setBudget] = useState(0);
  const [count, setCount] = useState<1 | 3>(3);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<FurnishResult[]>([]);
  const [pick, setPick] = useState(0);
  const [err, setErr] = useState<AiFailure | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  const furnitureCount = useMemo(() => catalog.filter((c) => !c.opening && c.category !== 'door' && c.category !== 'window').length, [catalog]);

  const run = async () => {
    stop.current?.abort();
    const ac = new AbortController();
    stop.current = ac;
    setBusy(true);
    setErr(null);
    setApplied(null);
    setResults([]);
    const { options, failure } = await furnishOptions({ doc, brief, budgetUsd: budget || undefined, catalog, finishes, mode, level }, count, { signal: ac.signal });
    if (stop.current !== ac) return; // a newer run took over
    setBusy(false);
    setResults(options);
    setPick(0);
    setErr(failure && failure.error !== 'aborted' ? failure : null);
  };

  const apply = () => {
    const r = results[pick];
    if (!r) return;
    const live = useDesign.getState().doc;
    const next = rebase(r, live, catalog, level);
    if (onApply) onApply({ doc: next, title: r.option.title });
    else {
      useDesign.getState().edit(() => next);
      useDesign.getState().select([]);
    }
    setApplied(r.option.title);
  };

  const cur = results[pick];
  const rooms = cur ? cur.doc.rooms.filter((r) => r.level === level).length : 0;
  const pieces = cur ? cur.doc.items.filter((i) => i.level === level).length : 0;

  return (
    <div className="space-y-3 px-2 py-1.5" data-design-ai="furnish">
      {/* brief */}
      <div>
        <label htmlFor="ai-brief" className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">
          Who lives here, and how?
        </label>
        <textarea
          id="ai-brief"
          value={brief}
          maxLength={1200}
          rows={3}
          onChange={(e) => setBrief(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !busy) void run();
            e.stopPropagation(); // keep the studio's single-key shortcuts out of the text box
          }}
          placeholder="Two people, one works from home, loves to cook…"
          className="block w-full resize-none rounded-xl bg-white px-3 py-2 text-small text-slate-900 ring-1 ring-stone-300 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2b3a9e]"
        />
        <div className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Suggestions">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setBrief(s)}
              className={cx(
                'tap rounded-full px-2.5 py-1 text-caption font-medium ring-1 transition-colors focus-visible:outline-2 focus-visible:outline-[#2b3a9e]',
                brief === s ? 'bg-[#2b3a9e] text-white ring-[#2b3a9e]' : 'bg-white text-slate-700 ring-stone-300 hover:ring-[#2b3a9e]/50 hover:text-[#2b3a9e]',
              )}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* settings */}
      <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2.5">
        <Seg label="What to change" value={mode} onChange={setMode} options={[{ value: 'layout', label: 'Rooms + furniture' }, { value: 'furnish', label: 'Furniture only' }]} />
        <Seg label="How many options" value={String(count) as '1' | '3'} onChange={(v) => setCount(v === '1' ? 1 : 3)} options={[{ value: '1', label: '1' }, { value: '3', label: '3' }]} />
        <div className="col-span-2">
          <div className="mb-1 flex items-baseline justify-between">
            <label htmlFor="ai-budget" className="text-caption text-slate-600">
              Budget for furniture and finishes
            </label>
            <span className="text-caption font-semibold tabular-nums text-slate-900">{budget ? `$${(budget / 1000).toFixed(0)}k` : 'No limit'}</span>
          </div>
          <input
            id="ai-budget"
            type="range"
            min={0}
            max={BUDGET_MAX}
            step={2500}
            value={budget}
            onChange={(e) => setBudget(Number(e.target.value))}
            className="h-1.5 w-full cursor-pointer accent-[#2b3a9e]"
            aria-valuetext={budget ? `$${budget.toLocaleString('en-US')}` : 'No limit'}
          />
        </div>
      </div>

      {/* go */}
      {busy ? (
        <div className="flex items-center gap-2 rounded-xl bg-[#2b3a9e]/[0.06] px-3 py-2.5" role="status" aria-live="polite">
          <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-[#2b3a9e] motion-reduce:animate-none" aria-hidden />
          <span className="min-w-0 flex-1 text-small text-slate-800">
            Drawing {count === 1 ? 'a layout' : `${count} layouts`}… <span className="text-slate-500">up to a minute</span>
          </span>
          <button type="button" onClick={() => (stop.current?.abort(), setBusy(false))} className="tap inline-flex items-center gap-1 rounded-lg px-2 py-1 text-caption font-semibold text-slate-600 hover:bg-white hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-[#2b3a9e]">
            <CircleStop className="h-3.5 w-3.5" aria-hidden /> Stop
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void run()}
          className="tap flex h-10 w-full items-center justify-center gap-2 rounded-xl text-small font-semibold text-white shadow-sm transition-[filter] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2b3a9e]"
          style={{ background: INK }}
        >
          <Sparkles className="h-4 w-4" aria-hidden /> {results.length ? 'Suggest again' : count === 1 ? 'Suggest a layout' : 'Suggest layouts'}
        </button>
      )}
      {!busy && furnitureCount === 0 && <p className="-mt-1.5 text-caption text-slate-500">The furniture catalog is not loaded yet, so the layouts will have rooms and doors but no pieces.</p>}

      {err && (
        <div role="alert" className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-caption text-amber-900 ring-1 ring-amber-200">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{err.message}</span>
        </div>
      )}

      {/* options */}
      {results.length > 0 && (
        <div className="space-y-2.5">
          <div role="radiogroup" aria-label="Layout options" className={cx('grid gap-2', results.length === 1 ? 'grid-cols-1' : results.length === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
            {results.map((r, i) => (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={pick === i}
                onClick={() => (setPick(i), setApplied(null))}
                className={cx(
                  'tap group overflow-hidden rounded-xl bg-white text-left ring-1 transition-shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2b3a9e]',
                  pick === i ? 'shadow-md ring-2 ring-[#2b3a9e]' : 'ring-stone-200 hover:ring-[#2b3a9e]/40',
                )}
              >
                <MiniPlan doc={r.doc} level={level} catalog={byId} className={cx('block w-full bg-white', results.length === 1 ? 'h-44' : 'h-24')} title={r.option.title} />
                <span className="block truncate border-t border-stone-100 px-2 py-1 text-caption font-semibold text-slate-800">{r.option.title}</span>
              </button>
            ))}
          </div>
          {cur && (
            <div className="rounded-xl bg-stone-50 px-3 py-2.5 ring-1 ring-stone-200/70">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-small font-semibold text-slate-900">{cur.option.title}</h3>
                <span className="shrink-0 text-caption tabular-nums text-slate-500">
                  {rooms} {rooms === 1 ? 'room' : 'rooms'} · {pieces} {pieces === 1 ? 'piece' : 'pieces'}
                </span>
              </div>
              {cur.source === 'template' && <span className="mt-1 inline-block rounded-full bg-white px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-slate-600 ring-1 ring-stone-300">Offline template</span>}
              {cur.option.summary && <p className="mt-1 text-caption leading-snug text-slate-700">{cur.option.summary}</p>}
              <p className="mt-1 text-caption text-slate-500">
                {ftIn(cur.doc.footprint.w)} × {ftIn(cur.doc.footprint.d)}
              </p>
              {[...cur.option.notes, ...cur.report.notes].length > 0 && (
                <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-caption leading-snug text-slate-600">
                  {[...cur.option.notes, ...cur.report.notes].slice(0, 6).map((n, k) => (
                    <li key={k}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={apply}
              disabled={!cur}
              className="tap flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl text-small font-semibold text-white shadow-sm hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2b3a9e] disabled:opacity-40"
              style={{ background: INK }}
            >
              <Check className="h-4 w-4" aria-hidden /> Apply this layout
            </button>
            <button type="button" onClick={() => void run()} className="tap inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-small font-semibold text-slate-700 ring-1 ring-stone-300 hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-[#2b3a9e]">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Again
            </button>
          </div>
          {applied && !onApply && (
            <p className="text-caption text-slate-600" role="status">
              {applied} is in. Undo (⌘Z) to go back.{' '}
              {onClose && (
                <button type="button" onClick={onClose} className="font-semibold text-[#2b3a9e] underline-offset-2 hover:underline">
                  Close
                </button>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Seg<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid rounded-lg bg-stone-100 p-0.5 ring-1 ring-stone-200/70" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cx('tap h-7 truncate rounded-md px-2.5 text-caption font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[#2b3a9e]', on ? 'bg-white text-slate-900 shadow-sm ring-1 ring-black/5' : 'text-slate-600 hover:text-slate-900')}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export default AiPanel;
