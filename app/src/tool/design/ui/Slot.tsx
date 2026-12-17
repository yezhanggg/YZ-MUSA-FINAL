// Where another lane's component mounts. Missing file -> a tidy "coming soon" card; a crash while drawing -> the
// same card with "try again" (an error boundary), so one lane's bug never takes the studio down.
import { Component, type ComponentType, type ReactNode } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { cx } from '../../../lib/cx';
import type { LaneKey } from './lanes';
import { pick } from './lanes';
import { useLane } from './useLane';

export function ComingSoon({ title, note, compact, className, children, kicker = 'Coming soon', tone = 'soon' }: { title: string; note?: string; compact?: boolean; className?: string; children?: ReactNode; kicker?: string; tone?: 'soon' | 'error' }) {
  return (
    <div className={cx('grid h-full w-full place-items-center p-4', className)} {...(tone === 'error' ? { 'data-lane-error': title } : { 'data-coming-soon': title })} role={tone === 'error' ? 'alert' : undefined}>
      <div className={cx('max-w-[300px] rounded-2xl border bg-white/80 text-center', tone === 'error' ? 'border-rose-200' : 'border-dashed border-[#2b3a9e]/30', compact ? 'px-3 py-2.5' : 'px-5 py-4')}>
        <div className={cx('text-[10.5px] font-semibold uppercase tracking-[0.14em]', tone === 'error' ? 'text-rose-700' : 'text-[#2b3a9e]/80')}>{kicker}</div>
        <div className={cx('font-semibold text-slate-800', compact ? 'mt-0.5 text-caption' : 'mt-1 text-small')}>{title}</div>
        {note && <p className="mt-1 text-caption leading-snug text-slate-500">{note}</p>}
        {children}
      </div>
    </div>
  );
}

class Boundary extends Component<{ title: string; compact?: boolean; children: ReactNode }, { err: Error | null; n: number }> {
  state = { err: null as Error | null, n: 0 };
  static getDerivedStateFromError(err: Error) {
    return { err };
  }
  componentDidCatch(err: Error) {
    console.warn(`[design] ${this.props.title} crashed`, err);
  }
  render() {
    if (this.state.err)
      return (
        <ComingSoon title={this.props.title} kicker="Something went wrong" tone="error" note="This part hit a problem while drawing. The rest of the studio still works." compact={this.props.compact}>
          <button type="button" onClick={() => this.setState((s) => ({ err: null, n: s.n + 1 }))} className="tap mt-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-caption font-semibold text-[#2b3a9e] ring-1 ring-[#2b3a9e]/25 hover:bg-[#2b3a9e]/5 focus-visible:outline-2 focus-visible:outline-[#2b3a9e]">
            <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Try again
          </button>
        </ComingSoon>
      );
    return <div key={this.state.n} className="contents">{this.props.children}</div>;
  }
}

export function SafeArea({ title, compact, children }: { title: string; compact?: boolean; children: ReactNode }) {
  return <Boundary title={title} compact={compact}>{children}</Boundary>;
}

/**
 * Mount a lane's component: `names` are the export names to try in order (named first, then 'default').
 * `fallback` replaces the coming-soon card when the shell has a stand-in of its own.
 */
export function LaneSlot<P extends object>({ lane, names, props, title, note, compact, fallback }: { lane: LaneKey; names: string[]; props?: P; title: string; note?: string; compact?: boolean; fallback?: ReactNode }) {
  const { mod, state } = useLane(lane);
  if (state === 'loading')
    return (
      <div className="grid h-full min-h-[56px] w-full place-items-center text-slate-400" role="status" aria-label={`Loading ${title}`}>
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
      </div>
    );
  const C = pick<ComponentType<P>>(mod, names);
  if (!C) return <>{fallback ?? <ComingSoon title={title} note={note} compact={compact} />}</>;
  return (
    <Boundary title={title} compact={compact}>
      <C {...((props ?? {}) as P)} />
    </Boundary>
  );
}
