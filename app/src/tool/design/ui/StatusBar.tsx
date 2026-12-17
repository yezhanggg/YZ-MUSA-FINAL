// The bottom line: floor area and size, the running cost (finishes lane), the checks (rules lane), whether the
// design is saved, and what the pointer will do next.
import { AlertTriangle, Check, CircleAlert, Cloud, CloudOff, Loader2 } from 'lucide-react';
import { cx } from '../../../lib/cx';
import { useDesign } from '../store';
import { useChecks, useCost } from './derived';
import { grossArea } from './localOps';
import { useStudio } from './shell';
import { fmtFtIn, fmtSqft } from './units';

const money = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `$${Math.round(n / 1e3)}k` : `$${Math.round(n).toLocaleString('en-US')}`);
const clock = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

const HINT: Record<string, string> = {
  select: 'Click to select · drag to move · Del to delete',
  wall: 'Click to start a wall, click again to end it',
  door: 'Click a wall to put a door in it',
  window: 'Click a wall to put a window in it',
  measure: 'Click two points to measure',
  room: 'Click inside walls to name a room',
  pan: 'Drag to pan',
};

export function StatusBar({ phone }: { phone: boolean }) {
  const doc = useDesign((s) => s.doc);
  const tool = useDesign((s) => s.tool);
  const nSel = useDesign((s) => s.selection.length);
  const save = useStudio((s) => s.save);
  const checks = useChecks();
  const cost = useCost();
  const errors = checks?.filter((c) => c.severity === 'error').length ?? 0;
  const warns = checks?.filter((c) => c.severity === 'warn').length ?? 0;
  const fp = doc.footprint;
  const openChecks = () => {
    useDesign.getState().select([]);
    useStudio.getState().set({ inspectorOpen: true, sheet: false });
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-design-inspector] section[aria-label="Checks"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };
  return (
    <footer className="relative z-20 flex h-9 shrink-0 items-center gap-3 border-t border-stone-200/80 bg-white px-3 text-caption text-slate-600" data-design-status>
      <span className="shrink-0 whitespace-nowrap tabular-nums" title="Gross floor area, outside faces">
        <span className="font-semibold text-slate-800" data-floor-area>{fmtSqft(grossArea(doc))}</span>
        {!phone && <span className="text-slate-500"> · {fmtFtIn(fp.w)} × {fmtFtIn(fp.d)}{fp.stories !== 1 ? ` · ${fp.stories === 1.5 ? '1½' : fp.stories} stories` : ''}</span>}
      </span>
      <Sep />
      <span className="shrink-0 whitespace-nowrap tabular-nums" title={cost ? `Estimate ${money(cost.low)} to ${money(cost.high)} · ${money(cost.perSqft)} per sq ft` : 'Cost estimate: coming soon'} data-cost>
        {cost ? (
          <>
            <span className="font-semibold text-slate-800">{money(cost.total)}</span> <span className="text-slate-500">est.</span>
          </>
        ) : (
          <span className="text-slate-400">Cost —</span>
        )}
      </span>
      <Sep />
      <button type="button" onClick={openChecks} disabled={!checks} className="tap inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-1 py-0.5 hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-[#2b3a9e] disabled:hover:bg-transparent" title={checks ? 'Show the checks' : 'Code checks: coming soon'} data-checks-count>
        {!checks ? (
          <span className="text-slate-400">Checks —</span>
        ) : errors + warns === 0 ? (
          <span className="inline-flex items-center gap-1 text-emerald-700">
            <Check className="h-3.5 w-3.5" aria-hidden /> All clear
          </span>
        ) : (
          <>
            {errors > 0 && (
              <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
                <CircleAlert className="h-3.5 w-3.5" aria-hidden /> {errors}
                <span className="sr-only">{errors === 1 ? ' problem' : ' problems'}</span>
              </span>
            )}
            {warns > 0 && (
              <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> {warns}
                <span className="sr-only">{warns === 1 ? ' thing to check' : ' things to check'}</span>
              </span>
            )}
          </>
        )}
      </button>
      <Sep />
      <SaveLight state={save.state} at={save.at} />
      {!phone && (
        <span className="ml-auto truncate text-slate-500" aria-live="polite">
          {nSel > 1 ? `${nSel} selected · ` : ''}
          {HINT[tool] ?? ''}
        </span>
      )}
    </footer>
  );
}

const Sep = () => <span className="h-3.5 w-px shrink-0 bg-stone-200" aria-hidden />;

function SaveLight({ state, at }: { state: string; at: number | null }) {
  const icon =
    state === 'saving' ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : state === 'error' ? <CloudOff className="h-3.5 w-3.5 text-rose-600" aria-hidden /> : <Cloud className={cx('h-3.5 w-3.5', state === 'saved' ? 'text-emerald-600' : 'text-slate-400')} aria-hidden />;
  const text = state === 'saving' ? 'Saving…' : state === 'error' ? 'Not saved' : state === 'saved' && at ? `Saved ${clock(at)}` : 'Saved in this browser as you go';
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap" role="status" data-save-state={state}>
      <span className="shrink-0">{icon}</span>
      <span className="truncate">{text}</span>
    </span>
  );
}
