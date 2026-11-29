// The talk: five plain slides. Arrow keys, space or the buttons move; Esc goes home. The slide number is in the
// address (#/slides/3), so a link opens on that slide.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import figModel from '../../../musa6950/docs/figures/03_example_prediction.png';
import figLots from '../../../musa6950/docs/figures/09_pittsburgh_lot_sheet.png';
import { FACTS, PLACE_BARS } from './slideFacts';
import { HOME_HREF, TOOL_HREF, slideOf } from '../lib/router';
import { cx } from '../lib/cx';

const H = 'font-display font-bold tracking-tight text-slate-900 text-[clamp(30px,min(4.6vw,7.4vh),60px)] leading-[1.05]';
const LEAD = 'text-[clamp(18px,2vw,26px)] leading-snug text-slate-600';
const KICK = 'text-[clamp(13px,1.2vw,16px)] font-semibold tracking-wide text-violet-700 uppercase';

function Point({ n, title, children }: { n?: string; title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-4">
      {n && <span className="mt-1 grid size-[clamp(28px,2.6vw,38px)] shrink-0 place-items-center rounded-full bg-violet-600 font-display text-[clamp(14px,1.4vw,19px)] font-bold text-white">{n}</span>}
      <div>
        <p className="text-[clamp(19px,2.1vw,28px)] leading-snug font-semibold text-slate-900">{title}</p>
        {children && <p className="mt-1 text-[clamp(15px,1.5vw,20px)] leading-snug text-slate-600">{children}</p>}
      </div>
    </li>
  );
}

function Big({ value, label, tone = 'slate' }: { value: string; label: string; tone?: 'slate' | 'violet' }) {
  return (
    <div className={cx('rounded-2xl p-5 ring-1 [@media(max-height:760px)]:p-4', tone === 'violet' ? 'bg-violet-50 ring-violet-200' : 'bg-white ring-black/5')}>
      <p className={cx('font-display text-[clamp(34px,min(4.4vw,6.6vh),58px)] leading-none font-bold', tone === 'violet' ? 'text-violet-700' : 'text-slate-900')}>{value}</p>
      <p className="mt-2 text-[clamp(14px,1.4vw,18px)] leading-snug text-slate-600">{label}</p>
    </div>
  );
}

const SLIDES: { title: string; body: ReactNode }[] = [
  {
    title: 'Room for a Backyard Home',
    body: (
      <div className="flex min-h-full flex-col justify-center">
        <p className={KICK}>MUSA 6950 · AI for Urban Sustainability</p>
        <h1 className="mt-4 font-display text-[clamp(40px,6.4vw,88px)] leading-[1] font-bold tracking-tight text-slate-900">Room for a Backyard Home</h1>
        <p className={cx(LEAD, 'mt-6 max-w-[34ch]')}>Which Pennsylvania home lots could fit a small second home?</p>
        <p className="mt-10 text-[clamp(15px,1.5vw,20px)] text-slate-500">Ye Zhang · Fall 2026</p>
      </div>
    ),
  },
  {
    title: 'Why: House Bill 2186',
    body: (
      <div className="flex min-h-full flex-col justify-center">
        <p className={KICK}>Why</p>
        <h2 className={cx(H, 'mt-3')}>House Bill 2186</h2>
        <p className={cx(LEAD, 'mt-4 max-w-[46ch]')}>Pennsylvania needs more homes. Most towns make an ADU, a small second home on a lot, hard or impossible to build.</p>
        <ul className="mt-8 grid gap-5 md:grid-cols-2">
          <Point title="One ADU on every home lot">By right: a building permit, no zoning hearing.</Point>
          <Point title="Towns cannot block it with small rules">They must allow at least 850 sq ft, ask for no more than 4 ft of side and rear yard, and ask for no parking. The owner does not have to live there.</Point>
          <Point title={`Passed the House ${FACTS.billVote}`}>June 2026. Then it sat in a Senate committee. It is not law.</Point>
          <Point title="Nobody knew how many lots have room">A rule on paper only matters if the unit fits on the ground.</Point>
        </ul>
      </div>
    ),
  },
  {
    title: 'The question',
    body: (
      <div className="flex min-h-full flex-col justify-center">
        <p className={KICK}>The question</p>
        <h2 className={cx(H, 'mt-3 max-w-[22ch]')}>How many lots have room for an ADU, today and under the bill?</h2>
        <ul className="mt-10 grid gap-6">
          <Point n="1" title="Is it legal?">Read each town's zoning rules: where an ADU is allowed and how far it must sit from the lot lines.</Point>
          <Point n="2" title="Does it fit?">Look at the lot from above: the house, other buildings, trees and open ground.</Point>
          <Point n="3" title="What changes under HB 2186?">Run the same test with the bill's rules.</Point>
        </ul>
      </div>
    ),
  },
  {
    title: 'Method',
    body: (
      <div className="flex min-h-full flex-col justify-center">
        <p className={KICK}>Method</p>
        <h2 className={cx(H, 'mt-3')}>Three steps</h2>
        <div className="mt-6 grid items-start gap-6 lg:grid-cols-[1fr_1.15fr]">
          <ul className="grid gap-5">
            <Point n="1" title="AI reads the aerial photo">A U-Net sorts each pixel of the 2022 aerial photos into building, tree or open ground. Test score {FACTS.miou} (mIoU), against {FACTS.rfMiou} for a Random Forest.</Point>
            <Point n="2" title="Rules from the zoning codes">{FACTS.towns} towns' rules, each with its citation: where an ADU is allowed, its size and its setbacks.</Point>
            <Point n="3" title="Fit test on every lot">Cut the setbacks off the lot line, take out the buildings, and look for the largest spot left for the unit.</Point>
          </ul>
          <div className="grid gap-3">
            <figure className="overflow-hidden rounded-xl bg-white ring-1 ring-black/5">
              <img src={figModel} alt="An aerial photo next to the label, the Random Forest and two U-Net results: buildings red, trees green, open ground yellow" className="w-full" />
              <figcaption className="px-3 py-2 text-[clamp(12px,1.1vw,14px)] text-slate-500">Step 1: the photo, the label, a Random Forest and the U-Net.</figcaption>
            </figure>
            <figure className="overflow-hidden rounded-xl bg-white ring-1 ring-black/5">
              <img src={figLots} alt="Pittsburgh lots with the house in grey and the largest spot for the unit in blue" className="max-h-[26vh] w-full object-cover object-top" />
              <figcaption className="px-3 py-2 text-[clamp(12px,1.1vw,14px)] text-slate-500">Step 3: house grey, the spot for the unit blue, lot lines red and orange.</figcaption>
            </figure>
          </div>
        </div>
      </div>
    ),
  },
  {
    title: 'What we found',
    body: (
      <div className="flex min-h-full flex-col justify-center">
        <p className={KICK}>What we found</p>
        <h2 className={cx(H, 'mt-3 max-w-[24ch]')}>The bill would roughly triple the lots with room</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-3 [@media(max-height:760px)]:mt-4">
          <Big value={FACTS.lots} label={`lots tested in ${FACTS.places} places`} />
          <Big value={FACTS.detachedToday} label="a backyard unit is legal and fits today" />
          <Big value={FACTS.detachedBill} label="the same under HB 2186" tone="violet" />
        </div>
        <div className="mt-5 grid gap-2.5 [@media(max-height:760px)]:mt-4 [@media(max-height:760px)]:gap-2">
          {PLACE_BARS.map((p) => (
            <div key={p.name} className="grid grid-cols-[minmax(120px,190px)_1fr_auto] items-center gap-3 max-sm:grid-cols-[96px_1fr_auto] max-sm:gap-2">
              <span className="text-[clamp(12px,1.3vw,17px)] leading-tight font-medium text-slate-700">{p.name}</span>
              <div className="relative h-[clamp(14px,1.8vw,22px)] rounded-full bg-stone-200/70">
                <div className="absolute inset-y-0 left-0 rounded-full bg-violet-300" style={{ width: `${p.bill}%` }} />
                <div className="absolute inset-y-0 left-0 rounded-full bg-slate-700" style={{ width: `${p.today}%` }} />
              </div>
              <span className="w-[clamp(84px,9vw,124px)] text-right text-[clamp(11px,1.1vw,14px)] font-semibold whitespace-nowrap text-slate-700 tabular-nums">
                {p.today}% → {p.bill}%
              </span>
            </div>
          ))}
          <p className="mt-1 text-[clamp(12px,1.1vw,14px)] text-slate-500">
            <span className="mr-1 inline-block size-2.5 rounded-full bg-slate-700" /> today
            <span className="mr-1 ml-4 inline-block size-2.5 rounded-full bg-violet-300" /> under HB 2186
          </p>
        </div>
        <p className="mt-4 max-w-[110ch] text-[clamp(14px,1.4vw,18px)] leading-snug text-slate-700">
          <span className="font-semibold">Checked by hand:</span> on 250 sample lots, a person and the tool agree on {FACTS.handPhilly} in Philadelphia and {FACTS.handPitt} in
          Pittsburgh. About half the misses are differences in definition; only {FACTS.handDataErrors} were real data errors (a shed, deck or house missing from the map).
        </p>
      </div>
    ),
  },
];

export const SLIDE_COUNT = SLIDES.length;

export default function Slides() {
  const [i, setI] = useState(() => Math.min(slideOf(window.location.hash), SLIDES.length - 1));
  const go = useCallback((n: number) => {
    const k = Math.max(0, Math.min(SLIDES.length - 1, n));
    setI(k);
    history.replaceState(null, '', `#/slides/${k + 1}`);
  }, []);

  useEffect(() => {
    document.title = `${SLIDES[i].title} · Room for a Backyard Home`;
  }, [i]);

  // A link or the back button that changes #/slides/N moves the slide too.
  useEffect(() => {
    const onHash = () => setI(Math.min(slideOf(window.location.hash), SLIDES.length - 1));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) (e.preventDefault(), go(i + 1));
      else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) (e.preventDefault(), go(i - 1));
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(SLIDES.length - 1);
      else if (e.key === 'Escape') window.location.hash = HOME_HREF;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [i, go]);

  return (
    <main className="flex h-dvh w-full flex-col bg-[#fbfaf8]">
      <header className="flex items-center justify-between px-6 pt-4 max-sm:px-4">
        <a href={HOME_HREF} className="text-small font-semibold text-slate-500 hover:text-slate-900">← Home</a>
        <a href={TOOL_HREF} className="text-small font-semibold text-violet-700 hover:text-violet-900">Open the tool →</a>
      </header>
      <section className="relative min-h-0 flex-1 overflow-y-auto">
        <AnimatePresence mode="wait">
          <motion.div
            key={i}
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -24 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="mx-auto flex min-h-full max-w-6xl flex-col px-[clamp(16px,6vw,96px)] py-6 [&>*]:flex-1"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${SLIDES.length}: ${SLIDES[i].title}`}
          >
            {SLIDES[i].body}
          </motion.div>
        </AnimatePresence>
      </section>
      <footer className="flex items-center justify-between gap-4 px-6 pb-4 max-sm:px-4">
        <button type="button" onClick={() => go(i - 1)} disabled={i === 0} className="tap rounded-lg px-3 py-2 text-body font-semibold text-slate-700 ring-1 ring-black/10 hover:bg-white disabled:opacity-30">← Back</button>
        <div className="flex items-center gap-2" aria-label="Slides">
          {SLIDES.map((s, k) => (
            <button key={s.title} type="button" onClick={() => go(k)} aria-label={`Slide ${k + 1}: ${s.title}`} aria-current={k === i ? 'step' : undefined} className={cx('h-2.5 rounded-full transition-all', k === i ? 'w-7 bg-violet-600' : 'w-2.5 bg-slate-300 hover:bg-slate-400')} />
          ))}
        </div>
        <button type="button" onClick={() => go(i + 1)} disabled={i === SLIDES.length - 1} className="tap rounded-lg bg-violet-600 px-3 py-2 text-body font-semibold text-white hover:bg-violet-700 disabled:opacity-30">Next →</button>
      </footer>
    </main>
  );
}
