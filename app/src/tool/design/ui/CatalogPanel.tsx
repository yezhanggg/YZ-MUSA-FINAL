// The catalog on the left: search, category chips, a grid of pieces. Each tile can be dragged onto the plan or the
// 3D view (HTML5 drag and drop: the centre finds the view under the pointer), or clicked to arm it and then
// clicked into place (store.placing). Enter or Space on a focused tile arms it too.
import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { cx } from '../../../lib/cx';
import type { CatalogItem, Category } from '../contracts';
import { useDesign } from '../store';
import { CATEGORY_LABEL, CATEGORY_ORDER } from './catalog';
import { PlanGlyph } from './PlanGlyph';
import { useCatalog } from './useCatalog';
import { fmtSize } from './units';
import { ComingSoon } from './Slot';

export const DND_TYPE = 'application/x-bh-catalog';

/** Search words against name, id, category and tags. */
export function matches(c: CatalogItem, q: string) {
  if (!q) return true;
  const hay = `${c.name} ${c.id} ${CATEGORY_LABEL[c.category] ?? c.category} ${(c.tags ?? []).join(' ')} ${(c.rooms ?? []).join(' ')}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

/** How well a piece answers the search, for ordering (higher first): a word of the name starting with the search
 *  beats the id, which beats a tag or a room ("bed" lists the beds before a loveseat that also suits a bedroom). */
export function rank(c: CatalogItem, q: string): number {
  const ws = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!ws.length) return 0;
  const name = c.name.toLowerCase();
  const nameWords = name.split(/[^a-z0-9]+/);
  let r = 0;
  for (const w of ws) {
    if (nameWords.some((x) => x.startsWith(w))) r += 3;
    else if (name.includes(w)) r += 2;
    else if (c.id.toLowerCase().includes(w)) r += 1;
  }
  return r;
}

/** `compact` (the simple shell's Furniture step): no heading, the categories in one row that scrolls sideways. */
export function CatalogPanel({ onPicked, className, compact = false }: { onPicked?: () => void; className?: string; compact?: boolean }) {
  const cat = useCatalog();
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q);
  const [chip, setChip] = useState<Category | 'all'>('all');
  const placing = useDesign((s) => s.placing);

  const cats = useMemo(() => CATEGORY_ORDER.filter((c) => cat.items.some((i) => i.category === c)), [cat.items]);
  const shown = useMemo(() => {
    const xs = cat.items.filter((c) => (chip === 'all' || c.category === chip) && matches(c, dq));
    if (!dq.trim()) return xs;
    // Stable: equal ranks keep the catalog's own order.
    return xs.map((c, i) => ({ c, i, r: rank(c, dq) })).sort((a, b) => b.r - a.r || a.i - b.i).map((x) => x.c);
  }, [cat.items, chip, dq]);
  useEffect(() => {
    if (chip !== 'all' && !cats.includes(chip)) setChip('all');
  }, [cats, chip]);

  const arm = (c: CatalogItem) => {
    const s = useDesign.getState();
    s.setPlacing(s.placing === c.id ? null : c.id);
    onPicked?.();
  };

  return (
    <aside aria-label="Catalog" className={cx('flex min-h-0 flex-col bg-white', className)} data-design-catalog>
      <div className="shrink-0 space-y-2 border-b border-stone-200/70 px-3 pb-2.5 pt-3">
        {!compact && (
          <div className="flex items-baseline justify-between">
            <h2 className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">Catalog</h2>
            <span className="text-[11px] tabular-nums text-slate-400">{cat.loading ? '' : `${shown.length} of ${cat.items.length}`}</span>
          </div>
        )}
        <label className="relative block">
          <span className="sr-only">Search the catalog</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search: bed, sink, window…"
            className="h-8 w-full rounded-lg bg-stone-50 pl-8 pr-7 text-small text-slate-900 ring-1 ring-stone-200 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2b3a9e]/60 [&::-webkit-search-cancel-button]:hidden"
          />
          {q && (
            <button type="button" onClick={() => setQ('')} aria-label="Clear the search" className="absolute right-1 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-slate-400 hover:bg-stone-100 hover:text-slate-700">
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </label>
        {cats.length > 1 && (
          <div className={cx('-mx-1 flex gap-1', compact ? 'scroll-quiet overflow-x-auto px-1 pb-1 [&>button]:shrink-0' : 'flex-wrap')} role="radiogroup" aria-label="Category">
            {(['all', ...cats] as const).map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={chip === c}
                onClick={() => setChip(c)}
                className={cx(
                  'tap rounded-full px-2 py-[3px] text-[11.5px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[#2b3a9e]',
                  chip === c ? 'bg-[#2b3a9e] text-white' : 'bg-stone-100 text-slate-600 hover:bg-stone-200/80 hover:text-slate-900',
                )}
              >
                {c === 'all' ? 'All' : CATEGORY_LABEL[c]}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 py-2.5">
        {!cat.fromLane && !cat.loading && (
          <div className="mb-2.5">
            <ComingSoon compact title="The full catalog" note="Starter pieces for now: plain boxes with plan outlines." className="p-0" />
          </div>
        )}
        {shown.length === 0 && !cat.loading ? (
          <div className="px-2 py-8 text-center" data-catalog-empty>
            <p className="text-small font-semibold text-slate-700">Nothing matches “{q}”{chip !== 'all' ? ` in ${CATEGORY_LABEL[chip]}` : ''}.</p>
            <p className="mt-1 text-caption text-slate-500">Try a plainer word: bed, sink, lamp, door.</p>
            <button type="button" onClick={() => (setQ(''), setChip('all'))} className="tap mt-3 inline-flex h-7 items-center rounded-lg px-2.5 text-caption font-semibold text-[#2b3a9e] ring-1 ring-[#2b3a9e]/25 hover:bg-[#2b3a9e]/5">
              Show everything
            </button>
          </div>
        ) : (
          <ul className={cx('grid gap-1.5', compact ? 'grid-cols-2' : 'grid-cols-1 min-[1440px]:grid-cols-2 min-[1440px]:gap-2')} aria-label="Pieces">
            {shown.map((c) => (
              <li key={c.id}>
                <Tile item={c} armed={placing === c.id} onArm={arm} thumb={cat.thumb} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="shrink-0 border-t border-stone-200/70 px-3 py-2 text-[11px] leading-snug text-slate-500">
        {compact ? 'Click a piece, then click where it goes. Or drag it in.' : 'Drag a piece onto the plan or 3D, or click it and then click where it goes.'}
      </p>
    </aside>
  );
}

/**
 * Thumbnails can be costly (the catalog lane renders them in 3D), so they are made one at a time, in idle time,
 * only for tiles on (or near) screen, and not in the first moments after the studio opens: the plan comes first.
 */
const queue: (() => Promise<void>)[] = [];
let running = false;
const opened = typeof performance !== 'undefined' ? performance.now() : 0;
type IdleWin = Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number };
const idle = () =>
  new Promise<void>((res) => {
    const w = window as IdleWin;
    if (w.requestIdleCallback) w.requestIdleCallback(() => res(), { timeout: 250 });
    else setTimeout(res, 16);
  });
async function pump() {
  if (running) return;
  running = true;
  try {
    const wait = 900 - (performance.now() - opened);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    while (queue.length) {
      await idle();
      // A tile scrolled away (cancel) while this waited can leave the queue empty.
      const job = queue.shift();
      if (job) await job().catch(() => undefined);
    }
  } finally {
    running = false;
  }
}
function inTurn<T>(f: () => Promise<T>): { promise: Promise<T | null>; cancel: () => void } {
  let cancelled = false;
  let job: () => Promise<void>;
  const promise = new Promise<T | null>((res) => {
    job = async () => {
      if (cancelled) return res(null);
      res(await f().catch(() => null));
    };
    queue.push(job);
  });
  void pump();
  return {
    promise,
    cancel: () => {
      cancelled = true;
      const i = queue.indexOf(job!);
      if (i >= 0) queue.splice(i, 1);
    },
  };
}

const Tile = memo(function Tile({ item, armed, onArm, thumb }: { item: CatalogItem; armed: boolean; onArm: (c: CatalogItem) => void; thumb: ((c: CatalogItem) => Promise<string | null>) | null }) {
  const [img, setImg] = useState<string | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return setNear(true);
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: '240px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!thumb || !near) return;
    let alive = true;
    const t = inTurn(() => thumb(item));
    void t.promise.then((u) => alive && u && setImg(u));
    return () => {
      alive = false;
      t.cancel();
    };
  }, [thumb, item, near]);
  return (
    <button
      ref={ref}
      type="button"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DND_TYPE, item.id);
        e.dataTransfer.setData('text/plain', item.name);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onClick={() => onArm(item)}
      aria-pressed={armed}
      aria-label={`${item.name}, ${fmtSize(item.size.w, item.size.d)}`}
      title={armed ? 'Click in the plan or 3D to place it (Esc to stop)' : `Drag onto the drawing, or click and then click where it goes`}
      data-catalog-id={item.id}
      className={cx(
        'tap group flex w-full flex-row items-stretch overflow-hidden rounded-xl bg-white text-left ring-1 min-[1440px]:flex-col transition-[box-shadow,transform] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2b3a9e] active:scale-[0.98] motion-reduce:active:scale-100',
        armed ? 'ring-2 ring-[#2b3a9e] shadow-[0_0_0_4px_rgba(43,58,158,0.12)]' : 'ring-stone-200 hover:ring-[#2b3a9e]/40 hover:shadow-[0_4px_14px_-8px_rgba(43,58,158,0.45)]',
      )}
    >
      <span className="relative block aspect-[4/3] w-[72px] shrink-0 overflow-hidden min-[1440px]:w-full bg-[linear-gradient(#f1f2f6_1px,transparent_1px),linear-gradient(90deg,#f1f2f6_1px,transparent_1px)] bg-[size:10px_10px]">
        {img ? <img src={img} alt="" className="absolute inset-0 h-full w-full object-contain p-1.5" draggable={false} /> : <PlanGlyph item={item} className="absolute inset-0 h-full w-full p-3" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col justify-center border-l border-stone-100 px-2.5 py-1.5 min-[1440px]:block min-[1440px]:border-l-0 min-[1440px]:border-t min-[1440px]:px-2">
        <span className="block truncate text-caption font-semibold text-slate-800">{item.name}</span>
        <span className="block truncate text-[11px] tabular-nums text-slate-500">{fmtSize(item.size.w, item.size.d)}</span>
      </span>
    </button>
  );
});
