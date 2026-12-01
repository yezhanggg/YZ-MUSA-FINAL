// The talk: six short slides with a live demo as slide 4 and ParcelIQ's recorded answers as slide 5. In the home page's style, two panels that fill the screen. F or the button: full screen. Arrow keys, space or the buttons move; Esc goes home. The slide number is in the
// address (#/slides/3), so a link opens on that slide.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import figModel from '../../../musa6950/docs/figures/03_example_prediction.png';
import figLots from '../../../musa6950/docs/figures/09_pittsburgh_lot_sheet.png';
import { FACTS, PLACE_BARS } from './slideFacts';
import lotImage from '../assets/home_lot.jpg';
import { AgentReplay, CountText, DemoClip, LIVE_CSS, PlaceChart, STAGGER_CSS } from './slideLive';
import { ArrowLeft, ArrowRight, ExternalLink, Maximize2, Minimize2 } from 'lucide-react';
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
function Point({ n, title, children, on, onPick }: { n?: string; title: string; children?: ReactNode; on?: boolean; onPick?: () => void }) {
  return (
    <li className={cx('flex gap-4 transition-opacity duration-500', on === false && 'opacity-45', onPick && 'cursor-pointer')} onMouseEnter={onPick} onClick={onPick}>
      {n && (
        <span className={cx('mt-0.5 grid size-[clamp(28px,min(2.4vw,4.4vh),38px)] shrink-0 place-items-center rounded-full text-[clamp(13px,1.2vw,17px)] font-semibold text-white transition-all duration-500', on ? 'scale-110 bg-violet-600 shadow-[0_0_0_6px_rgba(139,92,246,.18)]' : 'bg-[#141414]')}>
          {n}
        </span>
      )}
      <div>
        <p className="text-[clamp(17px,min(1.75vw,3.2vh),26px)] leading-snug font-semibold">{title}</p>
        {children && <p className="mt-1 text-[clamp(14px,min(1.3vw,2.4vh),19px)] leading-snug text-[#4a4658]">{children}</p>}
      </div>
    </li>
  );
}

/** A big number and what it counts, divided by a thin line, no box. */
function Big({ value, label, violet, delay = 400 }: { value: string; label: string; violet?: boolean; delay?: number }) {
  return (
    <div className="border-t border-black/10 pt-[clamp(12px,2.4vh,20px)]">
      <p className={cx('text-[clamp(28px,min(2.9vw,6.4vh),54px)] leading-none font-medium tracking-[-.04em] tabular-nums', violet ? 'text-violet-600' : 'text-[#141414]')}>
        <CountText value={value} delay={delay} />
      </p>
      <p className="mt-1.5 text-[clamp(13px,min(1.2vw,2.2vh),17px)] text-[#4a4658]">{label}</p>
    </div>
  );
}

const PANEL = 'flex min-h-0 flex-col justify-center px-[clamp(24px,4.4vw,80px)] py-[clamp(24px,4.4vh,56px)] max-lg:min-h-[60vh]';

/** Two columns side by side on the slide's one background: words at left, the picture at right. */
function Split({ left, right, wide = 'right' }: { left: ReactNode; right: ReactNode; wide?: 'left' | 'right' | 'even' }) {
  const cols = wide === 'right' ? 'lg:grid-cols-[1fr_1.12fr]' : wide === 'left' ? 'lg:grid-cols-[1.12fr_1fr]' : 'lg:grid-cols-2';
  return (
    <div className={cx('grid h-full max-lg:h-auto', cols)}>
      <div className={cx(PANEL, 'sl-st')}>{left}</div>
      <div className={cx(PANEL, 'sl-st [--b:.18s]')}>{right}</div>
    </div>
  );
}

const METHOD_STEPS = 3;

/** A method step as a few short lines, each with a small dot. Spans, since Point puts them in a <p>. */
function Lines({ items }: { items: ReactNode[] }) {
  return (
    <>
      {items.map((t, i) => (
        <span key={i} className={cx('flex gap-2.5 text-[clamp(13px,min(1.15vw,1.95vh),17px)]', i > 0 && 'mt-px')}>
          <span className="mt-[.6em] size-1.5 shrink-0 rounded-full bg-current opacity-50" />
          <span>{t}</span>
        </span>
      ))}
    </>
  );
}

/** The method slide: the three steps take turns (every 4 s, or the one under the mouse), and the figure of the step lights up. */
function MethodBody() {
  const [step, setStep] = useState(0);
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    if (!auto || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const h = window.setInterval(() => setStep((k) => (k + 1) % METHOD_STEPS), 4000);
    return () => window.clearInterval(h);
  }, [auto]);
  const pick = (k: number) => () => (setAuto(false), setStep(k));
  const fig = (k: number) => cx('relative overflow-hidden rounded-xl transition-all duration-700', step === k ? 'opacity-100 shadow-[0_24px_50px_-28px_rgba(50,40,110,.6)] ring-2 ring-violet-500/70' : 'opacity-40 saturate-50');
  return (
    <Split
      wide="left"
      left={
        <>
          <p className={KICK}>Method</p>
          <h2 className="serif mt-2 text-[clamp(30px,min(3.6vw,5.6vh),60px)] leading-[1.02] text-[#141414]">Three steps</h2>
          <ul className="mt-[clamp(10px,2vh,28px)] grid gap-[clamp(8px,1.5vh,20px)]">
            <Point n="1" title="Read the aerial photo" on={step === 0} onPick={pick(0)}>
              <Lines items={['U-Net (pretrained ResNet-34) on NAIP 2022, RGB + near-infrared', 'Trained on Chesapeake labels. Random Forest baseline', 'Each pixel: building, tree or open ground', 'Split by county, ~70 / 15 / 15 train, val, test']} />
            </Point>
            <Point n="2" title="Read the zoning codes" on={step === 1} onPick={pick(1)}>
              <Lines items={[`${FACTS.ruleFiles} zoning codes: Philadelphia, Pittsburgh + ${FACTS.ruleTowns} towns`, 'A rule file each: where allowed, approval, size, setbacks', 'Every value cited: code section + date checked', 'Three scenarios: today, the local bill, HB 2186']} />
            </Point>
            <Point n="3" title="Fit test on every lot" on={step === 2} onPick={pick(2)}>
              <Lines items={['Lot lines labeled front, side, rear from the streets', 'Setbacks cut off, buildings taken out with a clearance', 'Largest rectangle left = room for the unit', 'Checked by hand: I labeled 250 lots from aerial photos']} />
            </Point>
          </ul>
          {/* Results: the model on counties it never saw, the baseline, and the fit against the hand labels. */}
          <div className="mt-[clamp(10px,1.8vh,24px)] grid grid-cols-3 gap-[clamp(12px,1.6vw,24px)] border-t border-black/10 pt-[clamp(8px,1.8vh,16px)]">
            {[
              [FACTS.miou, 'U-Net mIoU, unseen counties', true],
              [FACTS.rfMiou, 'Random Forest baseline', false],
              [`${FACTS.handPhilly} / ${FACTS.handPitt}`, 'Hand check, Phila. / Pgh.', true],
            ].map(([v, l, violet]) => (
              <div key={String(l)}>
                <p className={cx('text-[clamp(20px,min(2vw,3.4vh),34px)] leading-none font-medium tracking-[-.03em] tabular-nums', violet ? 'text-violet-600' : 'text-[#141414]')}>{v}</p>
                <p className="mt-1 text-[clamp(11px,min(1vw,1.8vh),14px)] leading-snug text-[#5e5a6e]">{l}</p>
              </div>
            ))}
          </div>
        </>
      }
      right={
        <div className="relative flex h-full min-h-0 flex-col justify-center gap-[clamp(14px,3vh,28px)]">
          <figure className="shrink-0">
            <div className={fig(0)}>
              <img src={figModel} alt="An aerial photo next to the label, the Random Forest and two U-Net results: buildings red, trees green, open ground yellow" className={cx('w-full transition-transform duration-[4000ms] ease-out', step === 0 && 'scale-[1.04]')} />
              {step === 0 && <div className="sl-scan" aria-hidden />}
            </div>
            <figcaption className={cx(SMALL, 'mt-2')}>Step 1, a test box in Cumberland County. Image: NAIP 2022 (USDA). Label: Chesapeake Bay Program land cover. Then a Random Forest and two U-Nets.</figcaption>
          </figure>
          <figure className="flex min-h-0 flex-col max-lg:h-[50vh]">
            <div className={cx(fig(2), 'flex min-h-0 flex-1')}>
              <img src={figLots} alt="Pittsburgh lots with the house in grey and the largest spot for the unit in blue" className={cx('min-h-0 w-full flex-1 object-cover object-top transition-transform duration-[4000ms] ease-out', step === 2 && 'scale-[1.06]')} />
            </div>
            <figcaption className={cx(SMALL, 'mt-2')}>Step 3: house grey, the spot for the unit blue, lot lines red and orange.</figcaption>
          </figure>
          <AnimatePresence>
            {step === 1 && (
              <motion.div
                initial={{ opacity: 0, y: 16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.98 }}
                transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-x-[6%] top-1/2 -translate-y-1/2 rounded-[22px] bg-white/92 px-[clamp(18px,2.4vw,36px)] py-[clamp(16px,3vh,30px)] shadow-[0_30px_60px_-30px_rgba(50,40,110,.55)] backdrop-blur"
              >
                <p className={KICK}>Step 2 · rule files</p>
                <p className="mt-2 text-[clamp(32px,min(3.4vw,6.4vh),58px)] leading-none font-medium tracking-[-.04em] tabular-nums">
                  <CountText value={String(FACTS.ruleFiles)} ms={900} delay={100} /> <span className="text-[.45em] font-semibold tracking-normal text-[#5e5a6e]">zoning codes</span>
                </p>
                <ul className="mt-3 grid gap-1.5 text-[clamp(13px,min(1.2vw,2.2vh),17px)] text-[#3a3648]">
                  {['Where an ADU is allowed, and how it is approved', 'Its size cap and setbacks', 'Each rule with its code section and the date it was checked'].map((t, i) => (
                    <motion.li key={t} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.25 + i * 0.12 }} className="flex gap-2">
                      <span className="mt-[.45em] size-1.5 shrink-0 rounded-full bg-violet-600" />
                      {t}
                    </motion.li>
                  ))}
                </ul>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      }
    />
  );
}

const DEMO_HREF = '#/?view=test&lot=42003-0033F00236000000&tract=42003300100';

/** The live demo: what to show, in order, and the button that opens the tool on 305 Alice St in a new tab. */
function DemoBody() {
  return (
    <Split
      left={
        <>
          <p className={KICK}>Live demo · 3 minutes</p>
          <h2 className={cx(H, 'mt-4')}>One lot, start to finish</h2>
          <ul className="mt-[clamp(18px,4vh,40px)] grid gap-[clamp(12px,2.6vh,24px)]">
            <Point n="1" title="Search 305 Alice St, Pittsburgh">Legal today? Does it fit?</Point>
            <Point n="2" title="Turn on 3D">The cottage on the lot.</Point>
            <Point n="3" title="Click State Bill">What HB 2186 would change.</Point>
            <Point n="4" title="Ask ParcelIQ">“Can I build a backyard home here?”</Point>
          </ul>
          <a href={DEMO_HREF} target="_blank" rel="noreferrer" className="mt-[clamp(18px,4vh,40px)] inline-flex w-fit items-center gap-2 rounded-full bg-[#141414] px-6 py-3.5 text-[clamp(15px,1.3vw,18px)] font-semibold text-white shadow-[0_16px_36px_-18px_rgba(20,20,20,.7)] transition-transform hover:scale-[1.03]">
            Open the tool <ExternalLink size={17} />
          </a>
        </>
      }
      right={<DemoClip />}
    />
  );
}

const SLIDES: { title: string; body: ReactNode }[] = [
  {
    title: 'Room for a Backyard Home',
    body: (
      <div className={cx(PANEL, 'h-full max-lg:h-auto')}>
        <div className="grid items-center gap-[clamp(24px,4vw,72px)] lg:grid-cols-[1.25fr_1fr]">
          <div className="sl-st">
            <p className={KICK}>MUSA 6950 · AI for Urban Sustainability</p>
            <h1 className="serif mt-5 text-[clamp(48px,min(7vw,13vh),124px)] leading-[.96] text-[#141414]">Room for a Backyard Home</h1>
            <p className={cx(LEAD, 'mt-7 max-w-[30ch]')}>Which Pennsylvania home lots could fit a small second home?</p>
            <p className="mt-[clamp(24px,6vh,64px)] text-[clamp(14px,1.3vw,18px)] text-[#5e5a6e]">Ye Zhang · Fall 2026</p>
          </div>
          <motion.figure className="max-lg:max-w-md" initial={{ opacity: 0, scale: 0.92, rotate: -2 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} transition={{ duration: 0.9, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}>
            <div className="overflow-hidden rounded-[24px] shadow-[0_30px_60px_-30px_rgba(50,40,110,.45)]">
              <img src={lotImage} alt="An aerial photo of 305 Alice St, Pittsburgh: the lot line in white, the house in yellow and the room for a unit in violet" className="sl-kb aspect-square max-h-[62vh] w-full object-cover" />
            </div>
            <figcaption className={cx(SMALL, 'mt-3')}>305 Alice St, Pittsburgh: lot line white, house yellow, room for the unit violet.</figcaption>
          </motion.figure>
        </div>
      </div>
    ),
  },
  {
    title: 'The question',
    body: (
      <Split
        wide="even"
        left={
          <>
            <p className={KICK}>Why</p>
            <h2 className={cx(H, 'mt-4 max-w-[15ch]')}>How many lots have room for a backyard home?</h2>
            <p className={cx(LEAD, 'mt-6 max-w-[30ch]')}>House Bill 2186 would allow one on every home lot in Pennsylvania.</p>
          </>
        }
        right={
          <ul className="grid gap-[clamp(18px,4vh,36px)]">
            <Point title="By right">A building permit, no zoning hearing.</Point>
            <Point title="850 sq ft, 4 ft setbacks, no parking">Towns could not ask for more.</Point>
            <Point title={`Passed the House ${FACTS.billVote}`}>Stuck in the Senate. Not law.</Point>
          </ul>
        }
      />
    ),
  },
  { title: 'Method', body: <MethodBody /> },
  { title: 'Live demo', body: <DemoBody /> },
  {
    title: 'ParcelIQ, the agent',
    body: <AgentReplay kicker="ParcelIQ, the agent in the tool" title="Ask in plain words" toolsCount={AGENT_TOOLS} />,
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
              <Big value={FACTS.lots} label={`lots tested in ${FACTS.places} places`} delay={350} />
              <Big value={FACTS.detachedToday} label="a backyard unit is legal and fits today" delay={600} />
              <Big value={FACTS.detachedBill} label="the same under HB 2186" violet delay={1100} />
            </div>
          </>
        }
        right={
          <>
            <PlaceChart bars={PLACE_BARS} />
            <p className="mt-[clamp(14px,3.4vh,32px)] border-t border-black/10 pt-[clamp(12px,2.6vh,24px)] text-[clamp(13px,min(1.2vw,2.3vh),17px)] leading-snug text-[#3a3648]">
              <span className="font-semibold">Hand check, 250 lots:</span> people and the tool agree on {FACTS.handPhilly} (Philadelphia) and {FACTS.handPitt} (Pittsburgh).
            </p>
          </>
        }
      />
    ),
  },
];

export const SLIDE_COUNT = SLIDES.length;

/** Slide change: the old slide slides out and blurs, the new one comes in from the side you are going to. */
const SLIDE_MOTION = {
  enter: (d: number) => ({ opacity: 0, x: d * 80, scale: 0.97, filter: 'blur(8px)' }),
  center: { opacity: 1, x: 0, scale: 1, filter: 'blur(0px)', transition: { duration: 0.55, ease: [0.22, 1, 0.36, 1] as const } },
  exit: (d: number) => ({ opacity: 0, x: d * -80, scale: 0.97, filter: 'blur(8px)', transition: { duration: 0.28, ease: [0.55, 0, 0.75, 0.2] as const } }),
};

export default function Slides() {
  const [i, setI] = useState(() => Math.min(slideOf(window.location.hash), SLIDES.length - 1));
  const [dir, setDir] = useState(1);
  const now = useRef(i);
  now.current = i;
  const go = useCallback((n: number) => {
    const k = Math.max(0, Math.min(SLIDES.length - 1, n));
    setDir(k >= now.current ? 1 : -1);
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
      <style>{NAV_CSS + SL_CSS + LIVE_CSS + STAGGER_CSS}</style>
      {/* The page bar: fixed at the same spot as on every page (FloatingNav); this keeps the slide clear of it. */}
      {!full && (
        <>
          <div className="shrink-0" style={{ height: NAV_TOP + NAV_H + 8 - 20 }} aria-hidden />
          <FloatingNav active="slides" />
        </>
      )}
      {/* One background for every slide; only the content moves on a slide change. */}
      <section className="bh-grad relative min-h-0 flex-1 overflow-y-auto rounded-[34px] lg:overflow-hidden">
        <AnimatePresence mode="wait" custom={dir}>
          <motion.div
            key={i}
            custom={dir}
            variants={SLIDE_MOTION}
            initial="enter"
            animate="center"
            exit="exit"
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
