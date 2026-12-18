// Small form pieces for the inspector and start screen: lengths in feet and inches, degrees, text, switches,
// and the uppercase section heading of the drafting-table look.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cx } from '../../../lib/cx';
import { fmtFtIn, fmtIn, parseDeg, parseLen } from './units';

export const INK = '#2b3a9e';
const FIELD = 'h-8 w-full min-w-0 rounded-lg bg-white px-2 text-small tabular-nums text-slate-900 ring-1 ring-stone-200 transition-shadow placeholder:text-slate-400 hover:ring-stone-300 focus:outline-none focus:ring-2 focus:ring-[#2b3a9e]/60';

const SECTIONS_KEY = 'bh-design-ui:sections';
/** Shut by default on a laptop-size screen (the rest stays open); a section the user opens or shuts stays so. */
const SECONDARY = new Set(['Roof', 'Drawing', 'Finishes', 'Finish', 'Cost', 'Swing']);
const compactScreen = () => typeof window !== 'undefined' && (window.innerWidth < 1440 || window.innerHeight < 820);
function readSections(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
}

/** A titled block of the inspector: the heading opens and shuts it. `bare`: no heading row (the content brings its
 *  own, like the finish picker). */
export function Section({ title, children, right, className, bare }: { title: string; children: ReactNode; right?: ReactNode; className?: string; bare?: boolean }) {
  const [open, setOpen] = useState(() => {
    const m = readSections();
    return title in m ? m[title] : !(compactScreen() && SECONDARY.has(title));
  });
  const id = useId();
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(SECTIONS_KEY, JSON.stringify({ ...readSections(), [title]: next }));
    } catch {
      /* private mode */
    }
  };
  return (
    <section className={cx('border-b border-stone-200/70 px-3.5 last:border-b-0', bare || open ? 'py-3' : 'py-1.5', className)} aria-label={title} data-open={bare || open}>
      {!bare && (
        <div className={cx('flex items-center justify-between gap-2', open && 'mb-2')}>
          <h3 className="min-w-0 flex-1">
            <button type="button" onClick={toggle} aria-expanded={open} aria-controls={id} className="tap group -mx-1 flex w-[calc(100%+8px)] items-center gap-1 rounded-md px-1 py-1 text-left">
              <ChevronRight className={cx('h-3 w-3 shrink-0 text-slate-400 transition-transform duration-150 group-hover:text-slate-600 motion-reduce:transition-none', open && 'rotate-90')} aria-hidden />
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500 group-hover:text-slate-700">{title}</span>
            </button>
          </h3>
          {right}
        </div>
      )}
      {(bare || open) && <div id={id}>{children}</div>}
    </section>
  );
}

/** A labelled field in a two-column grid. */
export function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="grid grid-cols-[88px_1fr] items-center gap-2 py-0.5" title={hint}>
      <span className="truncate text-caption text-slate-600">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Text that commits on Enter or leaving the field; Esc puts the old text back; a bad value shakes and reverts.
 *  The draft is mirrored in a ref so blur right after Esc (same tick) sees the cancel. */
function useDraft(shown: string, commit: (s: string) => boolean) {
  const [draft, setDraftState] = useState<string | null>(null);
  const ref = useRef<string | null>(null);
  const [bad, setBad] = useState(false);
  const setDraft = (s: string | null) => {
    ref.current = s;
    setDraftState(s);
  };
  const done = () => {
    const s = ref.current;
    if (s === null) return;
    setDraft(null);
    const ok = s.trim() === shown.trim() || commit(s);
    if (!ok) {
      setBad(true);
      setTimeout(() => setBad(false), 600);
    }
  };
  const keys = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur();
    else if (e.key === 'Escape') {
      setDraft(null);
      e.currentTarget.blur();
    }
  };
  return { value: draft ?? shown, setDraft, done, keys, bad };
}

export function LenField({ label, value, onCommit, min = 0, max = 100, inches, placeholder, disabled, hint }: { label: string; value: number | undefined; onCommit: (m: number) => void; min?: number; max?: number; inches?: boolean; placeholder?: string; disabled?: boolean; hint?: string }) {
  const id = useId();
  const fmt = (m: number) => (inches ? fmtIn(m) : fmtFtIn(m));
  const shown = value === undefined ? '' : fmt(value);
  const d = useDraft(shown, (s) => {
    const m = parseLen(s, inches ? 'in' : 'ft');
    if (m === null || m < min - 1e-9 || m > max + 1e-9) return false;
    onCommit(m);
    return true;
  });
  const step = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const by = (e.shiftKey ? 12 : 1) * 0.0254 * (e.key === 'ArrowUp' ? 1 : -1);
    const cur = parseLen(d.value, inches ? 'in' : 'ft') ?? value ?? 0;
    const next = Math.min(max, Math.max(min, cur + by));
    onCommit(next);
    d.setDraft(null);
  };
  return (
    <Row label={label} hint={hint}>
      <input
        id={id}
        aria-label={label}
        inputMode="decimal"
        disabled={disabled}
        placeholder={placeholder}
        value={d.value}
        onChange={(e) => d.setDraft(e.target.value)}
        onBlur={d.done}
        onKeyDown={(e) => {
          d.keys(e);
          step(e);
        }}
        title={`${hint ? hint + '. ' : ''}Type 12' 6", 12.5, 150", or 3.8 m. Up and down arrows step 1" (Shift 1').`}
        className={cx(FIELD, d.bad && 'animate-[bh-shake_0.3s] ring-2 ring-rose-400', disabled && 'opacity-50')}
      />
    </Row>
  );
}

export function DegField({ label, value, onCommit }: { label: string; value: number; onCommit: (rad: number) => void }) {
  const shown = `${Math.round(((((value * 180) / Math.PI) % 360) + 360) % 360 * 10) / 10}°`;
  const d = useDraft(shown, (s) => {
    const r = parseDeg(s);
    if (r === null) return false;
    onCommit(r);
    return true;
  });
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      value={d.value}
      onChange={(e) => d.setDraft(e.target.value)}
      onBlur={d.done}
      onKeyDown={d.keys}
      className={cx(FIELD, d.bad && 'ring-2 ring-rose-400')}
    />
  );
}

export function TextField({ label, value, onCommit, placeholder, upper, maxLength = 60, bare, className }: { label: string; value: string; onCommit: (s: string) => void; placeholder?: string; upper?: boolean; maxLength?: number; bare?: boolean; className?: string }) {
  const d = useDraft(value, (s) => {
    onCommit(s.trim());
    return true;
  });
  const field = (
    <input
      aria-label={label}
      value={d.value}
      placeholder={placeholder}
      maxLength={maxLength}
      onChange={(e) => d.setDraft(e.target.value)}
      onBlur={d.done}
      onKeyDown={d.keys}
      className={cx(FIELD, upper && 'uppercase tracking-[0.08em] placeholder:normal-case placeholder:tracking-normal', className)}
    />
  );
  return bare ? field : <Row label={label}>{field}</Row>;
}

export function Switch({ label, on, onChange, hint, disabled }: { label: string; on: boolean; onChange: (v: boolean) => void; hint?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={hint}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="tap group flex w-full items-center justify-between gap-2 rounded-lg px-1 py-1 text-caption text-slate-700 hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-[#2b3a9e] disabled:opacity-45"
    >
      <span className="truncate">{label}</span>
      <span className={cx('relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full transition-colors', on ? 'bg-[#2b3a9e]' : 'bg-stone-300')}>
        <span className={cx('absolute h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform motion-reduce:transition-none', on ? 'translate-x-[15px]' : 'translate-x-0.5')} />
      </span>
    </button>
  );
}

/** A compact segmented choice for the inspector (the app's Segmented is roomier). */
export function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: ReactNode; hint?: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid rounded-lg bg-stone-100 p-0.5 ring-1 ring-stone-200/70" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            title={o.hint}
            onClick={() => onChange(o.value)}
            className={cx('tap h-7 truncate rounded-md px-1.5 text-caption font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[#2b3a9e]', on ? 'bg-white text-slate-900 shadow-sm ring-1 ring-black/5' : 'text-slate-600 hover:text-slate-900')}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)} className={cx(FIELD, 'pr-6')}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Focus the first field of a panel when it opens (keyboard users land in it). */
export function useAutoFocus<T extends HTMLElement>(on = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (on) ref.current?.querySelector<HTMLElement>('input, button, select, textarea')?.focus({ preventScroll: true });
  }, [on]);
  return ref;
}
