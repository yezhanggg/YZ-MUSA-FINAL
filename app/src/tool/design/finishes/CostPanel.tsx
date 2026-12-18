// Live cost of the design: the total at the chosen cost level, the low-high band, cost per sq ft, what the finishes
// add over the standard spec, the lot page's figure for the same size, and the lines grouped by trade. Reads the
// design store unless given a `doc`. Pure presentation over cost.ts estimate().
import { useMemo, useState } from 'react';
import { cx } from '../../../lib/cx';
import type { CostLevel } from '../../../lib/adu';
import type { DesignDoc } from '../model';
import { useDesign } from '../store';
import { estimate, usd, usdK, type DesignCost, type DesignCostLine } from './cost';
import type { CatalogLike } from './takeoff';

const INK = '#2b3a9e';
const LEVELS: { value: CostLevel; label: string; hint: string }[] = [
  { value: 'low', label: 'Low', hint: 'Budget end of every price and fee' },
  { value: 'mid', label: 'Mid', hint: 'Typical Pennsylvania prices (the lot page default)' },
  { value: 'high', label: 'High', hint: 'High end of every price, fee and contingency' },
];

export interface CostPanelProps {
  /** The design to price (default: the store's doc). */
  doc?: DesignDoc;
  catalog?: CatalogLike | null;
  /** 'philadelphia' | 'pittsburgh' | other (default: doc.meta.place). */
  place?: string | null;
  /** Fewer lines open: for the inspector column. */
  compact?: boolean;
  className?: string;
  /** Start values. */
  level?: CostLevel;
  furniture?: boolean;
  allIn?: boolean;
}

const signed = (n: number) => `${n >= 0 ? '+' : '−'}${usd(Math.abs(n))}`;
const qtyText = (l: DesignCostLine) =>
  l.unit === 'lump' ? '' : l.unit === 'each' ? `× ${l.qty}` : `${l.qty.toLocaleString('en-US')} ${l.unit}`;

function Toggle({ on, onChange, children, hint }: { on: boolean; onChange: (v: boolean) => void; children: string; hint: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      title={hint}
      onClick={() => onChange(!on)}
      className={cx('tap inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[11.5px] font-semibold ring-1 transition-colors focus-visible:outline-2', on ? 'bg-[#2b3a9e]/8 text-slate-900 ring-[#2b3a9e]/30' : 'bg-white text-slate-500 ring-stone-200 hover:text-slate-800')}
      style={{ outlineColor: INK }}
    >
      <span className={cx('relative h-3 w-5 rounded-full transition-colors', on ? '' : 'bg-stone-300')} style={on ? { background: INK } : undefined} aria-hidden>
        <span className={cx('absolute top-0.5 h-2 w-2 rounded-full bg-white transition-[left]', on ? 'left-2.5' : 'left-0.5')} />
      </span>
      {children}
    </button>
  );
}

export function CostPanel({ doc: given, catalog, place, compact, className, level: level0 = 'mid', furniture: f0 = false, allIn: a0 = true }: CostPanelProps) {
  const stored = useDesign((s) => s.doc);
  const doc = given ?? stored;
  const [level, setLevel] = useState<CostLevel>(level0);
  const [furniture, setFurniture] = useState(f0);
  const [allIn, setAllIn] = useState(a0);
  const [open, setOpen] = useState<Set<string>>(() => new Set(compact ? [] : ['Exterior', 'Floors']));
  const [why, setWhy] = useState(false);
  const est: DesignCost | null = useMemo(() => {
    try {
      return estimate(doc, catalog ?? null, level, { furniture, allIn, ...(place !== undefined ? { place } : {}) });
    } catch (e) {
      console.warn('[design] cost estimate failed', e);
      return null;
    }
  }, [doc, catalog, level, furniture, allIn, place]);

  if (!est || est.sqft <= 0)
    return <div className={cx('rounded-xl bg-stone-50 px-3 py-2.5 text-caption text-slate-500', className)}>Draw a footprint to see a cost.</div>;

  const delta = est.total - est.standard;
  const lot = est.lotPage[level];
  const toggle = (g: string) => setOpen((s) => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n; });

  return (
    <div className={cx('flex flex-col gap-2.5 text-slate-800', className)} data-cost-panel aria-live="polite">
      <div>
        <div className="text-[10.5px] font-semibold uppercase tracking-[0.14em]" style={{ color: INK }}>
          {allIn ? 'All-in cost' : 'Building cost'}
        </div>
        <div className="flex items-baseline gap-2">
          <span className="font-display text-[26px] font-bold leading-tight tracking-tight tabular-nums text-slate-950" data-cost-total>
            {usd(est.total)}
          </span>
          <span className="text-caption tabular-nums text-slate-500">{usd(est.perSqft)}/sq ft</span>
        </div>
        <div className="text-caption tabular-nums text-slate-600">
          {usdK(est.low)} to {usdK(est.high)} · {est.sqft.toLocaleString('en-US')} sq ft
        </div>
        {(Math.abs(delta) >= 50 || allIn) && (
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-caption tabular-nums">
            {Math.abs(delta) >= 50 ? (
              <span className={delta > 0 ? 'text-amber-700' : 'text-emerald-700'} title="This design with every finish at the standard spec">
                {signed(delta)} {delta > 0 ? 'over' : 'under'} standard finishes
              </span>
            ) : (
              <span className="text-slate-500">Standard finishes</span>
            )}
            {allIn && !furniture && (
              <span className="text-slate-500" title="What the lot page shows for a unit this size, standard finish">
                Lot page: {usdK(lot)}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <div role="radiogroup" aria-label="Cost level" className="inline-flex rounded-full bg-stone-100 p-0.5 ring-1 ring-stone-200/70">
          {LEVELS.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={level === o.value}
              title={o.hint}
              onClick={() => setLevel(o.value)}
              className={cx('tap rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold transition-colors focus-visible:outline-2', level === o.value ? 'bg-white text-slate-900 shadow-sm ring-1 ring-black/5' : 'text-slate-500 hover:text-slate-800')}
              style={{ outlineColor: INK }}
            >
              {o.label}
            </button>
          ))}
        </div>
        <Toggle on={allIn} onChange={setAllIn} hint="Add site work, utilities, design, permits, fees and contingency, like the lot page">All-in</Toggle>
        <Toggle on={furniture} onChange={setFurniture} hint="Add the furniture and decor you placed, at retail">Furniture</Toggle>
      </div>

      <ul className="flex flex-col divide-y divide-stone-100 rounded-xl ring-1 ring-stone-200/80">
        {est.groups.map((g) => {
          const lines = est.lines.filter((l) => l.group === g.group);
          const isOpen = open.has(g.group);
          const share = est.total > 0 ? g.usd / est.total : 0;
          return (
            <li key={g.group}>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => toggle(g.group)}
                className="tap flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-stone-50 focus-visible:outline-2 focus-visible:-outline-offset-2"
                style={{ outlineColor: INK }}
              >
                <span className={cx('inline-block w-2.5 shrink-0 text-[10px] text-slate-400 transition-transform', isOpen && 'rotate-90')} aria-hidden>
                  ▸
                </span>
                <span className="min-w-0 flex-1 truncate text-small font-semibold">{g.group}</span>
                <span className="text-[10.5px] tabular-nums text-slate-400">{Math.round(share * 100)}%</span>
                <span className="w-[74px] shrink-0 text-right text-small font-semibold tabular-nums">{usd(g.usd)}</span>
              </button>
              {isOpen && (
                <ul className="pb-1.5">
                  {lines.map((l, i) => {
                    const d = l.std !== undefined ? l.usd - l.std : 0;
                    return (
                      <li key={`${l.label}-${i}`} className="flex items-start gap-2 px-2.5 py-0.5 pl-7 text-caption">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-slate-700" title={l.detail ? `${l.label} · ${l.detail}` : l.label}>
                            {l.label}
                          </span>
                          <span className="block truncate text-[10.5px] tabular-nums text-slate-400">
                            {[qtyText(l), l.detail].filter(Boolean).join(' · ')}
                            {Math.abs(d) >= 25 && <span className={d > 0 ? 'text-amber-700' : 'text-emerald-700'}> {signed(d)} vs standard</span>}
                          </span>
                        </span>
                        <span className="shrink-0 tabular-nums text-slate-700" title={`${usd(l.low)} to ${usd(l.high)}`}>
                          {usd(l.usd)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>

      {est.notes.length > 0 && (
        <ul className="flex flex-col gap-1 text-[11px] leading-snug text-amber-800">
          {est.notes.map((n) => (
            <li key={n} className="rounded-lg bg-amber-50 px-2 py-1 ring-1 ring-amber-200/70">
              {n}
            </li>
          ))}
        </ul>
      )}

      <div className="text-[11px] leading-snug text-slate-500">
        <button type="button" onClick={() => setWhy((v) => !v)} aria-expanded={why} className="font-semibold hover:underline" style={{ color: INK }}>
          {why ? 'Hide' : 'Based on'}
        </button>
        {why ? (
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {est.basis.map((b) => (
              <li key={b}>{b}</li>
            ))}
            <li>An estimate for planning, not a bid. Local labour, the site and the builder move it.</li>
          </ul>
        ) : (
          <span> the lot page's Pennsylvania build cost, your finishes at 2026 installed prices.</span>
        )}
      </div>
    </div>
  );
}
export default CostPanel;
