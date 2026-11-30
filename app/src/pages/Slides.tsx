// The talk: seven slides in the home page's style, two panels that fill the screen. F or the button: full screen. Arrow keys, space or the buttons move; Esc goes home. The slide number is in the
// address (#/slides/3), so a link opens on that slide.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import figModel from '../../../musa6950/docs/figures/03_example_prediction.png';
import figLots from '../../../musa6950/docs/figures/09_pittsburgh_lot_sheet.png';
import { FACTS, PLACE_BARS } from './slideFacts';
import lotImage from '../assets/home_lot.jpg';
import siteAerial from '../assets/slide_aerial.jpg';
import site3d from '../assets/slide_3d.jpg';
import agentShot from '../assets/slide_agent.jpg';
import { ArrowLeft, ArrowRight, Maximize2, Minimize2 } from 'lucide-react';
import { FloatingNav, NAV_CSS, NAV_H, NAV_TOP } from '../components/ui/glass-nav';
import { HOME_HREF, slideOf } from '../lib/router';
import { cx } from '../lib/cx';

const H = 'serif text-[clamp(34px,min(4.4vw,8vh),72px)] leading-[1.02] text-[#141414]';
const LEAD = 'text-[clamp(17px,min(1.7vw,3vh),24px)] leading-snug text-[#3c3c3c]';
const KICK = 'text-[clamp(12px,1vw,14px)] font-semibold tracking-[.08em] text-violet-700 uppercase';
const SMALL = 'text-[clamp(12px,min(1.05vw,1.9vh),15px)] leading-snug text-[#5e5a6e]';

/** ParcelIQ's tools (agent/schema.ts TOOLS, Nov 29, 2026). */
export const AGENT_TOOLS = 25;

const SL_CSS = `
.sl{font-family:'DM Sans',system-ui,sans-serif;-webkit-font-smoothing:antialiased;letter-spacing:-.01em;color:#141414}
.sl .serif{font-family:Newsreader,'Times New Roman',serif;font-variation-settings:'opsz' 72;font-weight:450;letter-spacing:-.035em}
.sl .bh-pb:disabled{opacity:.3;pointer-events:none}
@media (max-width:640px){.sl .bh-float .bh-pill{flex-wrap:wrap;justify-content:center;border-radius:24px}.sl .bh-pb{height:38px;padding:0 12px;font-size:13px}}
`;

/** A numbered or plain point: a bold line and a short sentence, straight on the panel. */
function Point({ n, title, children }: { n?: string; title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-4">
      {n && <span className="mt-0.5 grid size-[clamp(28px,min(2.4vw,4.4vh),38px)] shrink-0 place-items-center rounded-full bg-[#141414] text-[clamp(13px,1.2vw,17px)] font-semibold text-white">{n}</span>}
      <div>
        <p className="text-[clamp(17px,min(1.75vw,3.2vh),26px)] leading-snug font-semibold">{title}</p>
        {children && <p className="mt-1 text-[clamp(14px,min(1.3vw,2.4vh),19px)] leading-snug text-[#4a4658]">{children}</p>}
      </div>
    </li>
  );
}

/** A big number and what it counts, divided by a thin line, no box. */
function Big({ value, label, violet }: { value: string; label: string; violet?: boolean }) {
  return (
    <div className="border-t border-black/10 pt-[clamp(12px,2.4vh,20px)]">
      <p className={cx('text-[clamp(28px,min(2.9vw,6.4vh),54px)] leading-none font-medium tracking-[-.04em] tabular-nums', violet ? 'text-violet-600' : 'text-[#141414]')}>{value}</p>
      <p className="mt-1.5 text-[clamp(13px,min(1.2vw,2.2vh),17px)] text-[#4a4658]">{label}</p>
    </div>
  );
}

const PANEL = 'flex min-h-0 flex-col justify-center rounded-[34px] px-[clamp(24px,4.4vw,80px)] py-[clamp(24px,4.4vh,56px)] max-lg:min-h-[60vh]';

/** Two panels side by side that fill the screen: words on grey at left, the picture on the gradient at right. */
function Split({ left, right, wide = 'right' }: { left: ReactNode; right: ReactNode; wide?: 'left' | 'right' | 'even' }) {
  const cols = wide === 'right' ? 'lg:grid-cols-[1fr_1.12fr]' : wide === 'left' ? 'lg:grid-cols-[1.12fr_1fr]' : 'lg:grid-cols-2';
  return (
    <div className={cx('grid h-full gap-[10px] max-lg:h-auto', cols)}>
      <div className={cx(PANEL, 'bg-[#f4f3f1]')}>{left}</div>
      <div className={cx(PANEL, 'bh-grad')}>{right}</div>
    </div>
  );
}

const SLIDES: { title: string; body: ReactNode }[] = [
  {
    title: 'Room for a Backyard Home',
    body: (
      <div className={cx(PANEL, 'bh-grad h-full max-lg:h-auto')}>
        <div className="grid items-center gap-[clamp(24px,4vw,72px)] lg:grid-cols-[1.25fr_1fr]">
          <div>
            <p className={KICK}>MUSA 6950 · AI for Urban Sustainability</p>
            <h1 className="serif mt-5 text-[clamp(48px,min(7vw,13vh),124px)] leading-[.96] text-[#141414]">Room for a Backyard Home</h1>
            <p className={cx(LEAD, 'mt-7 max-w-[30ch]')}>Which Pennsylvania home lots could fit a small second home?</p>
            <p className="mt-[clamp(24px,6vh,64px)] text-[clamp(14px,1.3vw,18px)] text-[#5e5a6e]">Ye Zhang · Fall 2026</p>
          </div>
          <figure className="max-lg:max-w-md">
            <img src={lotImage} alt="An aerial photo of 305 Alice St, Pittsburgh: the lot line in white, the house in yellow and the room for a unit in violet" className="aspect-square max-h-[62vh] w-full rounded-[24px] object-cover shadow-[0_30px_60px_-30px_rgba(50,40,110,.45)]" />
            <figcaption className={cx(SMALL, 'mt-3')}>305 Alice St, Pittsburgh: lot line white, house yellow, room for the unit violet.</figcaption>
          </figure>
        </div>
      </div>
    ),
  },
  {
    title: 'Why: House Bill 2186',
    body: (
      <Split
        wide="even"
        left={
          <>
            <p className={KICK}>Why</p>
            <h2 className={cx(H, 'mt-4')}>House Bill 2186</h2>
            <p className={cx(LEAD, 'mt-6 max-w-[34ch]')}>Pennsylvania needs more homes. Most towns make an ADU, a small second home on a lot, hard or impossible to build.</p>
          </>
        }
        right={
          <ul className="grid gap-[clamp(16px,3.4vh,32px)]">
            <Point title="One ADU on every home lot">By right: a building permit, no zoning hearing.</Point>
            <Point title="Towns cannot block it with small rules">They must allow at least 850 sq ft, ask for no more than 4 ft of side and rear yard, and ask for no parking. The owner does not have to live there.</Point>
            <Point title={`Passed the House ${FACTS.billVote}`}>June 2026. Then it sat in a Senate committee. It is not law.</Point>
            <Point title="Nobody knew how many lots have room">A rule on paper only matters if the unit fits on the ground.</Point>
          </ul>
        }
      />
    ),
  },
  {
    title: 'The question',
    body: (
      <Split
        wide="even"
        left={
          <>
            <p className={KICK}>The question</p>
            <h2 className={cx(H, 'mt-4 max-w-[16ch]')}>How many lots have room for an ADU, today and under the bill?</h2>
          </>
        }
        right={
          <ul className="grid gap-[clamp(20px,4.4vh,40px)]">
            <Point n="1" title="Is it legal?">Read each town's zoning rules: where an ADU is allowed and how far it must sit from the lot lines.</Point>
            <Point n="2" title="Does it fit?">Look at the lot from above: the house, other buildings, trees and open ground.</Point>
            <Point n="3" title="What changes under HB 2186?">Run the same test with the bill's rules.</Point>
          </ul>
        }
      />
    ),
  },
  {
    title: 'Method',
    body: (
      <Split
        left={
          <>
            <p className={KICK}>Method</p>
            <h2 className={cx(H, 'mt-4')}>Three steps</h2>
            <ul className="mt-[clamp(18px,4vh,40px)] grid gap-[clamp(14px,3vh,28px)]">
              <Point n="1" title="AI reads the aerial photo">A U-Net sorts each pixel of the 2022 aerial photos into building, tree or open ground. Test score {FACTS.miou} (mIoU), against {FACTS.rfMiou} for a Random Forest.</Point>
              <Point n="2" title="Rules from the zoning codes">{FACTS.towns} towns' rules, each with its citation: where an ADU is allowed, its size and its setbacks.</Point>
              <Point n="3" title="Fit test on every lot">Cut the setbacks off the lot line, take out the buildings, and look for the largest spot left for the unit.</Point>
            </ul>
          </>
        }
        right={
          <div className="flex h-full min-h-0 flex-col justify-center gap-[clamp(14px,3vh,28px)]">
            <figure className="shrink-0">
              <img src={figModel} alt="An aerial photo next to the label, the Random Forest and two U-Net results: buildings red, trees green, open ground yellow" className="w-full rounded-xl" />
              <figcaption className={cx(SMALL, 'mt-2')}>Step 1: the photo, the label, a Random Forest and the U-Net.</figcaption>
            </figure>
            <figure className="flex min-h-0 flex-col max-lg:h-[50vh]">
              <img src={figLots} alt="Pittsburgh lots with the house in grey and the largest spot for the unit in blue" className="min-h-0 w-full flex-1 rounded-xl object-cover object-top" />
              <figcaption className={cx(SMALL, 'mt-2')}>Step 3: house grey, the spot for the unit blue, lot lines red and orange.</figcaption>
            </figure>
          </div>
        }
      />
    ),
  },
  {
    title: 'One lot, photo to model',
    body: (
      <div className={cx(PANEL, 'bh-grad h-full max-lg:h-auto')}>
        <p className={KICK}>One lot: 305 Alice St, Pittsburgh</p>
        <h2 className={cx(H, 'mt-3')}>From the photo to a 3D model</h2>
        <div className="mt-[clamp(16px,3.6vh,36px)] grid items-start gap-[clamp(16px,2.4vw,36px)] lg:grid-cols-2">
          <figure>
            <img src={siteAerial} alt="Top view of the aerial photo of 305 Alice St: the lot line in white, the house in light grey and the open ground behind it in green, with the unit's outline" className="max-h-[46vh] w-full rounded-[20px] object-cover shadow-[0_30px_60px_-30px_rgba(50,40,110,.45)]" />
            <figcaption className="mt-3 flex gap-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#141414] text-[13px] font-semibold text-white">1</span>
              <span className={cx(SMALL, 'text-[clamp(13px,min(1.15vw,2.1vh),17px)]')}>
                <b className="text-[#141414]">The aerial photo, read.</b> Lot line (white), the house (grey), and the open ground left after the setbacks (green), where a 27 × 36 ft unit fits.
              </span>
            </figcaption>
          </figure>
          <figure>
            <img src={site3d} alt="The same lot in 3D on the ground model: the house as a grey block and a small green-roofed cottage in the back yard" className="max-h-[46vh] w-full rounded-[20px] object-cover shadow-[0_30px_60px_-30px_rgba(50,40,110,.45)]" />
            <figcaption className="mt-3 flex gap-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#141414] text-[13px] font-semibold text-white">2</span>
              <span className={cx(SMALL, 'text-[clamp(13px,min(1.15vw,2.1vh),17px)]')}>
                <b className="text-[#141414]">The same lot in 3D.</b> Buildings at their heights on the USGS 1 m ground model, with the backyard home drawn where the fit test placed it.
              </span>
            </figcaption>
          </figure>
        </div>
      </div>
    ),
  },
  {
    title: 'ParcelIQ, the agent',
    body: (
      <Split
        left={
          <>
            <p className={KICK}>ParcelIQ, the agent in the tool</p>
            <h2 className={cx(H, 'mt-4')}>Ask in plain words</h2>
            <ul className="mt-[clamp(18px,4vh,40px)] grid gap-[clamp(14px,3vh,28px)]">
              <Point n="1" title="It finds the lot">From an address or a question, it opens the lot and its town on the map.</Point>
              <Point n="2" title="It answers from the rule files">The answer cites the code section and the date the rule was checked. A town without a rule file gets the state baseline, never an invented rule.</Point>
              <Point n="3" title="It says what to do next">Who to call, which permit, and what to ask about.</Point>
            </ul>
            <p className={cx(SMALL, 'mt-[clamp(14px,3vh,28px)]')}>Claude (Haiku 5.5) with {AGENT_TOOLS} tools over the lot records, the rule files and the zoning text.</p>
          </>
        }
        right={
          <div className="mx-auto flex w-fit max-w-full flex-col">
            <p className="w-0 min-w-full rounded-2xl bg-[#141414] px-4 py-3 text-[clamp(13px,min(1.2vw,2.2vh),17px)] font-medium text-white">&ldquo;Can I build a backyard home at 305 Alice St in Pittsburgh?&rdquo;</p>
            <img src={agentShot} alt="ParcelIQ's answer: Yes, a 600 sq ft backyard cottage fits on this lot, as an Administrator's Exception under 925.06.G.1(i), and what to do next" className="mt-3 max-h-[50vh] w-auto max-w-full rounded-[20px] shadow-[0_30px_60px_-30px_rgba(50,40,110,.45)]" />
            <p className={cx(SMALL, 'mt-2 w-0 min-w-full')}>A real answer from the tool, Nov 29, 2026.</p>
          </div>
        }
      />
    ),
  },
  {
    title: 'What we found',
    body: (
      <Split
        wide="even"
        left={
          <>
            <p className={KICK}>What we found</p>
            <h2 className={cx(H, 'mt-4 max-w-[16ch]')}>The bill would nearly quadruple the lots with room</h2>
            <div className="mt-[clamp(20px,5vh,48px)] grid grid-cols-3 gap-[clamp(14px,2vw,28px)] max-sm:grid-cols-1">
              <Big value={FACTS.lots} label={`lots tested in ${FACTS.places} places`} />
              <Big value={FACTS.detachedToday} label="a backyard unit is legal and fits today" />
              <Big value={FACTS.detachedBill} label="the same under HB 2186" violet />
            </div>
          </>
        }
        right={
          <>
            <p className="text-[clamp(18px,min(1.7vw,3.2vh),26px)] font-semibold tracking-[-.02em]">A backyard home is legal and fits</p>
            <p className={cx(SMALL, 'mt-1')}>Share of lots, today and under HB 2186</p>
            <div className="mt-[clamp(14px,3.4vh,32px)] grid gap-[clamp(8px,2vh,18px)]">
              {PLACE_BARS.map((p) => (
                <div key={p.name} className="grid grid-cols-[minmax(110px,180px)_1fr_auto] items-center gap-3 max-sm:grid-cols-[92px_1fr_auto] max-sm:gap-2">
                  <span className="text-[clamp(12px,min(1.2vw,2.2vh),17px)] leading-tight font-medium text-[#222]">{p.name}</span>
                  <div className="relative h-[clamp(12px,min(1.5vw,2.6vh),22px)] rounded-full bg-white/60">
                    <div className="absolute inset-y-0 left-0 rounded-full bg-violet-300" style={{ width: `${p.bill}%` }} />
                    <div className="absolute inset-y-0 left-0 rounded-full bg-[#2b2838]" style={{ width: `${p.today}%` }} />
                  </div>
                  <span className="w-[clamp(84px,8.4vw,124px)] text-right text-[clamp(11px,min(1.1vw,2vh),15px)] font-semibold whitespace-nowrap text-[#333] tabular-nums">
                    {p.today}% → {p.bill}%
                  </span>
                </div>
              ))}
              <p className={SMALL}>
                <span className="mr-1 inline-block size-2.5 rounded-full bg-[#2b2838]" /> today
                <span className="mr-1 ml-4 inline-block size-2.5 rounded-full bg-violet-300" /> under HB 2186
              </p>
            </div>
            <p className="mt-[clamp(14px,3.4vh,32px)] border-t border-black/10 pt-[clamp(12px,2.6vh,24px)] text-[clamp(13px,min(1.2vw,2.3vh),17px)] leading-snug text-[#3a3648]">
              <span className="font-semibold">Checked by hand:</span> on 250 sample lots, a person and the tool agree on {FACTS.handPhilly} in Philadelphia and {FACTS.handPitt} in
              Pittsburgh. About half the misses are differences in definition; only {FACTS.handDataErrors} were real data errors (a shed, deck or house missing from the map).
            </p>
          </>
        }
      />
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

  // Full screen for the talk (the button or F): the top bar hides, the slide fills the display, and the controls
  // fade out until the mouse moves.
  const [full, setFull] = useState(() => !!document.fullscreenElement);
  const [idle, setIdle] = useState(false);
  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }, []);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  useEffect(() => {
    if (!full) return void setIdle(false);
    let t = window.setTimeout(() => setIdle(true), 2000);
    const wake = () => {
      setIdle(false);
      window.clearTimeout(t);
      t = window.setTimeout(() => setIdle(true), 2000);
    };
    window.addEventListener('mousemove', wake);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('mousemove', wake);
    };
  }, [full]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'f' || e.key === 'F') return toggleFull();
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) (e.preventDefault(), go(i + 1));
      else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) (e.preventDefault(), go(i - 1));
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(SLIDES.length - 1);
      else if (e.key === 'Escape' && !document.fullscreenElement) window.location.hash = HOME_HREF;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [i, go, toggleFull]);

  return (
    <main className={cx('sl relative flex h-dvh w-full flex-col gap-[10px] bg-[#fbfaf8] p-[10px]', full && idle && 'cursor-none')}>
      <style>{NAV_CSS + SL_CSS}</style>
      {/* The page bar: fixed at the same spot as on every page (FloatingNav); this keeps the slide clear of it. */}
      {!full && (
        <>
          <div className="shrink-0" style={{ height: NAV_TOP + NAV_H + 8 - 20 }} aria-hidden />
          <FloatingNav active="slides" />
        </>
      )}
      <section className="relative min-h-0 flex-1 overflow-y-auto lg:overflow-hidden">
        <AnimatePresence mode="wait">
          <motion.div
            key={i}
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -24 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="h-full max-lg:h-auto"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${SLIDES.length}: ${SLIDES[i].title}`}
          >
            {SLIDES[i].body}
          </motion.div>
        </AnimatePresence>
      </section>
      <footer className={cx('flex shrink-0 justify-center pb-1 transition-opacity duration-500', full && 'absolute inset-x-0 bottom-4 z-10', full && idle && 'pointer-events-none opacity-0')}>
        <div className="bh-pill items-center">
          <button type="button" onClick={() => go(i - 1)} disabled={i === 0} className="bh-pb" aria-label="Back">
            <ArrowLeft size={16} />
          </button>
          <div className="flex items-center gap-2 px-2" aria-label="Slides">
            {SLIDES.map((s, k) => (
              <button key={s.title} type="button" onClick={() => go(k)} aria-label={`Slide ${k + 1}: ${s.title}`} aria-current={k === i ? 'step' : undefined} className={cx('h-2.5 rounded-full transition-all', k === i ? 'w-7 bg-[#141414]' : 'w-2.5 bg-black/20 hover:bg-black/40')} />
            ))}
          </div>
          <span className="px-1 text-[13px] font-medium text-[#5e5a6e] tabular-nums">
            {i + 1} / {SLIDES.length}
          </span>
          <button type="button" onClick={() => go(i + 1)} disabled={i === SLIDES.length - 1} className="bh-pb on" aria-label="Next">
            Next <ArrowRight size={16} />
          </button>
          <button type="button" onClick={toggleFull} className="bh-pb max-sm:hidden" aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen (F)' : 'Full screen (F)'}>
            {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </footer>
    </main>
  );
}
