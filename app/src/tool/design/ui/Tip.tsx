// A tooltip for the studio's bar buttons: the name and its key, under the button. Shows after a short hover, or at
// once on keyboard focus; never on touch screens (no hover there, and the buttons carry aria-labels). CSS only.
import type { ReactNode } from 'react';
import { cx } from '../../../lib/cx';

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** "⌘" on a Mac, "Ctrl" elsewhere. */
export const MOD = isMac ? '⌘' : 'Ctrl';

export function Kbd({ children, dark }: { children: ReactNode; dark?: boolean }) {
  return (
    <kbd className={cx('inline-grid h-[18px] min-w-[18px] place-items-center rounded-[5px] px-1 font-sans text-[10.5px] font-semibold leading-none', dark ? 'bg-white/15 text-white ring-1 ring-white/20' : 'bg-stone-50 text-slate-800 ring-1 ring-stone-300/80 shadow-[0_1px_0_rgba(15,23,42,0.08)]')}>
      {children}
    </kbd>
  );
}

/** Keys as written in the lists ("⇧ ⌘ Z", "1 2 3"): one cap per key. */
export function Keys({ keys, dark }: { keys: string; dark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {keys.split(/\s+/).filter(Boolean).map((k, i) => (
        <Kbd key={i} dark={dark}>
          {k === '⌘' ? MOD : k}
        </Kbd>
      ))}
    </span>
  );
}

export function Tip({ label, keys, children, align = 'center', side = 'bottom', className }: { label: string; keys?: string; children: ReactNode; align?: 'center' | 'start' | 'end'; side?: 'bottom' | 'top'; className?: string }) {
  return (
    <span className={cx('group/tip relative inline-flex', className)}>
      {children}
      <span
        aria-hidden
        data-tip={label}
        className={cx(
          'pointer-events-none absolute z-[60] inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 py-1 pl-2 text-[11.5px] font-medium text-white opacity-0 shadow-[0_6px_18px_-6px_rgba(15,23,42,0.5)] transition-opacity duration-100 [@media(hover:none)]:hidden',
          keys ? 'pr-1' : 'pr-2',
          side === 'bottom' ? 'top-full mt-1.5' : 'bottom-full mb-1.5',
          align === 'center' ? 'left-1/2 -translate-x-1/2' : align === 'start' ? 'left-0' : 'right-0',
          'group-hover/tip:opacity-100 group-hover/tip:delay-[350ms] group-has-[:focus-visible]/tip:opacity-100 group-has-[:focus-visible]/tip:delay-0 group-has-[[aria-expanded=true]]/tip:!opacity-0',
        )}
      >
        {label}
        {keys && <Keys keys={keys} dark />}
      </span>
    </span>
  );
}
