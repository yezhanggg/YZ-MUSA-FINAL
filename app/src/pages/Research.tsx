// The Method page (MUSA 6950, #/method). A short hero with the question, then the six course notebooks shown the way
// the course's Quarto lab pages show one: the prose, each code cell with its outputs right below it, and an
// "On this page" list that follows the reading. app/render_notebooks.py renders the notebooks into
// public/notebooks/ (musa6950.json and the figures), so the site itself needs no Quarto.
import { memo, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUp, Check, ChevronDown, Copy, ListTree } from 'lucide-react';
import { cx } from '../lib/cx';
import { REPO_HREF, TOOL_HREF, type Course } from '../lib/router';
import { EASE_OUT, SPRING_TAB } from '../components/primitives';
import { FloatingNav, NAV_CSS, NAV_H } from '../components/ui/glass-nav';
import './notebook.css';

interface TocItem {
  id: string;
  text: string;
  level: number;
}
interface NotebookPage {
  title: string;
  parts: { file: string; title: string }[];
  python: string;
  cells: { code: number; markdown: number };
  toc: TocItem[];
  html: string;
}

const PURPOSE = [
  'On a given lot in Pennsylvania, can a backyard home go up, where, and how big?',
  'Aerial images answer part of it: trees, open ground, paving and small buildings.',
  'Lot lines, building outlines and zoning answer the rest, today and under HB 2186 (a bill, not law).',
];

const NB_FOLDER = `${REPO_HREF}/tree/main/musa6950/notebooks`;

/** The closing section with the commands, added after the notebooks' own sections. */
const RUN_ID = 'run-it-yourself';
const RUN: { cmd: string; note?: string }[] = [
  { cmd: 'pip install -r musa6950/requirements.txt', note: 'Python 3.10, the geoai env' },
  { cmd: 'python shared/get_boundaries.py' },
  { cmd: 'python musa6950/get_data.py', note: 'about 2 GB of images, 30 to 60 minutes' },
  { cmd: 'python musa6950/train_unet.py', note: 'about 1.5 hours on a Mac' },
  { cmd: 'jupyter lab musa6950/notebooks/', note: 'run 01 to 06 in order' },
  { cmd: 'python app/render_notebooks.py', note: 'renders this page again' },
];

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** How far below the top of the window a heading counts as the one being read (under the nav and the bars). */
const spyLine = () => (window.innerWidth >= 1280 ? 100 : 156);

/** Scrolls to a section (or 'top'). A short way glides, a long way jumps. */
function go(id: string) {
  const el = id === 'top' ? null : document.getElementById(id);
  if (id !== 'top' && !el) return;
  const dist = el ? el.getBoundingClientRect().top : window.scrollY;
  const behavior = !reduced() && Math.abs(dist) < window.innerHeight * 1.5 ? 'smooth' : 'auto';
  if (el) el.scrollIntoView({ behavior, block: 'start' });
  else window.scrollTo({ top: 0, behavior });
}

/** The notebook body: Quarto's HTML, set once. */
const Body = memo(function Body({ html, bodyRef }: { html: string; bodyRef: RefObject<HTMLDivElement | null> }) {
  return <div ref={bodyRef} className="nb-doc mt-8" dangerouslySetInnerHTML={{ __html: html }} />;
});

/** Copy buttons and in-page links inside the body. */
function wire(root: HTMLElement): () => void {
  const timers: number[] = [];
  const onClick = (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    const copy = t.closest<HTMLButtonElement>('.nb-copy');
    if (copy) {
      const text = (copy.parentElement?.querySelector('pre code')?.textContent ?? '').replace(/\s+$/, '');
      navigator.clipboard?.writeText(text).then(
        () => {
          copy.classList.add('is-done');
          timers.push(window.setTimeout(() => copy.classList.remove('is-done'), 1400));
        },
        () => undefined,
      );
      return;
    }
    // A link to a heading scrolls there. The hash holds the page (#/method), not the section.
    const a = t.closest<HTMLAnchorElement>('a[href^="#"]');
    const to = a?.getAttribute('href') ?? '';
    if (a && !to.startsWith('#/')) {
      e.preventDefault();
      go(decodeURIComponent(to.slice(1)));
    }
  };
  root.addEventListener('click', onClick);
  return () => {
    root.removeEventListener('click', onClick);
    timers.forEach((t) => window.clearTimeout(t));
  };
}

/** For each heading, the ids of the headings it sits under. */
function parents(toc: TocItem[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const stack: TocItem[] = [];
  for (const t of toc) {
    while (stack.length && stack[stack.length - 1].level >= t.level) stack.pop();
    out.set(
      t.id,
      stack.map((s) => s.id),
    );
    stack.push(t);
  }
  return out;
}

export default function Research(_props: { course?: Course }) {
  const [page, setPage] = useState<NotebookPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const hold = useRef(0);

  useEffect(() => {
    document.title = 'Method · Room on the lot';
  }, []);

  useEffect(() => {
    let live = true;
    fetch('/notebooks/musa6950.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((p: NotebookPage) => live && setPage(p))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const toc = useMemo<TocItem[]>(() => (page ? [...page.toc, { id: RUN_ID, text: 'Run it yourself', level: 1 }] : []), [page]);
  const under = useMemo(() => parents(toc), [toc]);

  useEffect(() => {
    const root = bodyRef.current;
    if (!page || !root) return;
    return wire(root);
  }, [page]);

  // The section being read: the last heading above the line. At the very bottom, the last one.
  useEffect(() => {
    if (!toc.length) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      if (Date.now() < hold.current) return;
      const line = spyLine();
      let cur: string | null = null;
      for (const t of toc) {
        const el = document.getElementById(t.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top - line <= 0) cur = t.id;
        else break;
      }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) cur = toc[toc.length - 1].id;
      setActive(cur);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [toc]);

  const pick = (id: string) => {
    hold.current = Date.now() + 900;
    setActive(id === 'top' ? null : id);
    go(id);
  };

  return (
    <main className="bh-sans flex min-h-dvh w-full flex-col gap-[10px] bg-[#fbfaf8] p-[10px]">
      <style>{NAV_CSS}</style>
      <section className="bh-grad relative flex min-h-[min(520px,64dvh)] flex-col rounded-[34px] px-[clamp(20px,5vw,88px)] pb-[clamp(32px,6vh,72px)] pt-[18px]">
        {/* The page bar: fixed at the same spot as on every page (FloatingNav). */}
        <div style={{ height: NAV_H }} aria-hidden />
        <FloatingNav active="method" />
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: EASE_OUT }} className="mt-auto grid items-end gap-[clamp(24px,4vw,64px)] pt-16 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <p className={KICK}>Method · MUSA 6950</p>
            <h1 className="bh-serif mt-4 text-[clamp(48px,7vw,112px)] leading-[.95]">Room on the lot</h1>
          </div>
          <div>
            <ul className="grid gap-3">
              {PURPOSE.map((b, i) => (
                <li key={i} className="flex gap-3 text-[clamp(15px,1.25vw,18px)] leading-relaxed text-[#2e2b3a]">
                  <span className="mt-[0.65em] size-1.5 shrink-0 rounded-full bg-violet-600" />
                  <span>{b}</span>
                </li>
              ))}
            </ul>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href={NB_FOLDER} target="_blank" rel="noreferrer" className={`${BTN} bg-[#141414] text-white shadow-[0_12px_30px_-12px_rgba(50,40,110,.6)] hover:bg-violet-700`}>
                <Github className="h-4 w-4" /> Notebooks on GitHub
              </a>
              <a href={TOOL_HREF} className={`${BTN} border border-black/15 bg-white/60 text-[#141414] hover:bg-white`}>
                Open the tool →
              </a>
            </div>
          </div>
        </motion.div>
      </section>

      <div className="mx-auto w-full max-w-[1240px] pb-6 pt-2">
        <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_236px] xl:gap-8">
          <article className="min-w-0 rounded-[34px] bg-white px-4 py-7 ring-1 ring-black/[0.05] sm:px-10 sm:py-10 xl:px-14 xl:py-12">
            <header className="border-b border-black/[0.08] pb-7">
              <p className={KICK}>Code</p>
              {page ? (
                <h2 className="bh-serif mt-2 text-[clamp(32px,3.4vw,48px)] leading-[1.08]">{page.title}</h2>
              ) : (
                <div className="mt-3 h-10 w-3/4 animate-pulse rounded-lg bg-slate-100" aria-hidden />
              )}
              {page && (
                <p className="mt-3 text-[14px] text-[#6b6879]">
                  {page.parts.length} notebooks · {page.cells.code} code cells · Python {page.python}
                </p>
              )}
            </header>
            {toc.length > 0 && <TocBar toc={toc} under={under} active={active} onPick={pick} />}
            {failed ? (
              <p className="py-10 text-[16px] text-slate-600">The notebooks did not load. Refresh the page to try again.</p>
            ) : page ? (
              <>
                <Body html={page.html} bodyRef={bodyRef} />
                <RunIt />
              </>
            ) : (
              <Skeleton />
            )}
          </article>
          {toc.length > 0 && (
            <aside className="hidden xl:block">
              <TocPanel toc={toc} under={under} active={active} onPick={pick} />
            </aside>
          )}
        </div>
      </div>

      <Credits />
    </main>
  );
}

const KICK = 'text-[clamp(12px,1vw,14px)] font-semibold uppercase tracking-[.08em] text-violet-700';
const BTN = 'inline-flex items-center gap-2 rounded-full px-5 py-3 text-[15px] font-semibold transition-colors';

interface TocProps {
  toc: TocItem[];
  under: Map<string, string[]>;
  active: string | null;
  onPick: (id: string) => void;
}

/** "On this page" on wide screens: every part and section, and the subsections of the section being read. */
function TocPanel({ toc, under, active, onPick }: TocProps) {
  const chain = new Set(active ? [active, ...(under.get(active) ?? [])] : []);
  const shown = toc.filter((t) => t.level < 3 || chain.has(t.id) || chain.has((under.get(t.id) ?? []).at(-1) ?? ''));
  return (
    <nav aria-label="On this page" className="sticky top-[88px] max-h-[calc(100dvh-108px)] overflow-y-auto rounded-[24px] bg-white/80 px-4 pb-3 pt-4 ring-1 ring-black/[0.06] backdrop-blur-xl">
      <p className="mb-2.5 pl-1 text-[12px] font-semibold uppercase tracking-[0.14em] text-slate-500">On this page</p>
      <ul className="border-l border-slate-900/10">
        <AnimatePresence initial={false}>
          {shown.map((t) => {
            const on = t.id === active;
            return (
              <motion.li
                key={t.id}
                layout="position"
                initial={t.level === 3 ? { opacity: 0, height: 0 } : false}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.18 }}
                className={cx('relative', t.level === 1 && 'mt-2 first:mt-0')}
              >
                {on && <motion.span layoutId="nb-toc-bar" className="absolute -left-px bottom-1 top-1 w-[2px] rounded-full bg-violet-600" transition={SPRING_TAB} aria-hidden />}
                <a
                  href={`#${t.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    onPick(t.id);
                  }}
                  aria-current={on ? 'location' : undefined}
                  className={cx(
                    'block py-[5px] pr-1 text-[13px] leading-snug transition-colors',
                    t.level === 1 ? 'pl-3 font-semibold' : t.level === 2 ? 'pl-5' : 'pl-8 text-[12.5px]',
                    on ? 'text-violet-700' : chain.has(t.id) ? 'text-slate-900' : t.level === 1 ? 'text-slate-700 hover:text-slate-900' : 'text-slate-500 hover:text-slate-900',
                  )}
                >
                  {t.text}
                </a>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      <button type="button" onClick={() => onPick('top')} className="mt-3 inline-flex items-center gap-1.5 pl-1 text-[12px] font-semibold text-slate-500 hover:text-slate-900">
        <ArrowUp className="h-3.5 w-3.5" /> Back to top
      </button>
    </nav>
  );
}

/** "On this page" on smaller screens: a bar that stays in view and opens the full list. */
function TocBar({ toc, under, active, onPick }: TocProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const cur = toc.find((t) => t.id === active);
  const part = active ? toc.find((t) => t.level === 1 && (t.id === active || (under.get(active) ?? []).includes(t.id))) : undefined;

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div ref={box} className="sticky top-[80px] z-30 mt-5 xl:hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2.5 rounded-full bg-white/90 py-2 pl-3.5 pr-3 text-left text-[13px] shadow-[0_10px_30px_-14px_rgba(50,40,110,.45)] ring-1 ring-slate-900/10 backdrop-blur-xl"
      >
        <ListTree className="h-4 w-4 shrink-0 text-violet-700" aria-hidden />
        <span className="shrink-0 font-semibold text-slate-900">On this page</span>
        <span className="min-w-0 flex-1 truncate text-slate-500">{cur ? (part && part.id !== cur.id ? `${part.text} · ${cur.text}` : cur.text) : ''}</span>
        <ChevronDown className={cx('h-4 w-4 shrink-0 text-slate-500 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      <AnimatePresence>
        {open && (
          <motion.nav
            aria-label="On this page"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            className="absolute inset-x-0 top-full mt-2 max-h-[min(60dvh,520px)] origin-top overflow-y-auto rounded-[20px] bg-white/[0.97] p-2 shadow-[0_24px_48px_-20px_rgba(50,40,110,.45)] ring-1 ring-slate-900/10 backdrop-blur-xl"
          >
            <ul>
              {toc.map((t) => (
                <li key={t.id}>
                  <a
                    href={`#${t.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      setOpen(false);
                      onPick(t.id);
                    }}
                    aria-current={t.id === active ? 'location' : undefined}
                    className={cx(
                      'block rounded-xl py-1.5 pr-2 text-[13px] leading-snug',
                      t.level === 1 ? 'mt-1 pl-2.5 font-semibold first:mt-0' : t.level === 2 ? 'pl-5' : 'pl-8 text-[12.5px]',
                      t.id === active ? 'bg-violet-50 text-violet-800' : t.level === 1 ? 'text-slate-800' : 'text-slate-600',
                    )}
                  >
                    {t.text}
                  </a>
                </li>
              ))}
            </ul>
          </motion.nav>
        )}
      </AnimatePresence>
    </div>
  );
}

/** How to run it, closing the page in the notebooks' own code style. */
function RunIt() {
  const [copied, setCopied] = useState(false);
  const text = RUN.map((r) => r.cmd).join('\n');
  const copy = () => {
    navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      },
      () => undefined,
    );
  };
  return (
    <div className="nb-doc">
      <section id={RUN_ID}>
        <h1>Run it yourself</h1>
        <p>
          Every output above is as saved in the notebooks. To run them again, clone the{' '}
          <a href={REPO_HREF} target="_blank" rel="noreferrer">
            repository
          </a>{' '}
          and run these lines from its folder.
        </p>
        <div className="cell">
          <div className="code-copy-outer-scaffold">
            <div className="sourceCode">
              <pre className="sourceCode">
                <code>
                  {RUN.map((r) => (
                    <span key={r.cmd} className="block">
                      {r.cmd}
                      {r.note && <span className="co">{`   # ${r.note}`}</span>}
                    </span>
                  ))}
                </code>
              </pre>
            </div>
            <button type="button" onClick={copy} className={cx('nb-copy', copied && 'is-done')} aria-label="Copy the commands" title="Copy the commands">
              {copied ? <Check className="h-[15px] w-[15px]" /> : <Copy className="h-[15px] w-[15px]" />}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="space-y-3 pt-8" aria-label="Loading the notebooks">
      {[92, 80, 86, 40].map((w, i) => (
        <div key={i} className="h-3.5 animate-pulse rounded bg-slate-100" style={{ width: `${w}%` }} />
      ))}
      <div className="!mt-6 h-28 animate-pulse rounded bg-slate-100/80" />
    </div>
  );
}

function Credits() {
  const A = 'underline underline-offset-2 hover:text-[#141414]';
  return (
    <footer className="space-y-1.5 px-[clamp(20px,5vw,88px)] pb-6 pt-4 text-[13px] leading-relaxed text-[#6b6879]">
      <p>
        Map data © <a className={A} href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors (ODbL). Basemap <a className={A} href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a>. Search <a className={A} href="https://photon.komoot.io/" target="_blank" rel="noreferrer">Photon</a> by komoot. Building outlines © Microsoft (ODbL). Parcels: City of Philadelphia, Allegheny County. Aerial imagery: PEMA, via PASDA. Map by <a className={A} href="https://maplibre.org/" target="_blank" rel="noreferrer">MapLibre</a>.
      </p>
      <p>AI use: Claude Code wrote the scripts, tool, docs, and notebook code at my request. I set the question, design, and checks.</p>
      <p>Ye Zhang · MUSA 6950 · Fall 2026 · Apache-2.0</p>
    </footer>
  );
}

/** The GitHub mark. */
function Github({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="currentColor" aria-hidden>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}
