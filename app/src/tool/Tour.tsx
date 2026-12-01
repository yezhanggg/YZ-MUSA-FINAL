// A short tour of the tool, shown once on the first visit (localStorage), and again from the ? button by the map
// buttons (startTour). Each step dims the page, lights up one part of the screen and says what it is in one line.
// Two steps act on the tool: they turn on Testable Lots and open a sample lot (305 Alice St, Pittsburgh). Whenever the
// tour ends (Done, Skip, Esc), the tool goes back to how it was: the layer, the lot, the panels and the map view.
// It does not start by itself in automated browsers (navigator.webdriver), so the browser tests see the plain tool;
// #/?view=test&tour=1 starts it anyway.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { cx } from '../lib/cx';
import { clearSpot, openLot, reduced } from './actions';
import { mapRef, useTool } from './store';
import { useSides } from './layout';
import { FACTS } from '../pages/slideFacts';

const SEEN_KEY = 'bh.tourSeen.v1';
const START_EVENT = 'bh:tour';
/** The sample lot the tour opens: 305 Alice St, Pittsburgh (the home page and the slides use it too). */
const DEMO_LOT = '42003-0033F00236000000';
const DEMO_TRACT = '42003300100';

/** Open the tour from anywhere (the ? button). */
export function startTour() {
  window.dispatchEvent(new Event(START_EVENT));
}

interface Step {
  title: string;
  body: string;
  /** CSS selectors tried in order; the first one on screen is lit up. None: the card sits in the middle. */
  at?: string[];
  /** What the step does to the tool when it opens. */
  enter?: () => void;
}

const NAV = '.bh-float .bh-pill';
const lotsOn = () => useTool.getState().set({ lotsLayer: true });
const showLot = () => {
  lotsOn();
  if (useTool.getState().spot?.record?.lot.id !== DEMO_LOT) void openLot(DEMO_LOT, DEMO_TRACT);
};
/** Lots are colored only close in: show Pittsburgh's streets, so the layer is visible next to the boundaries. */
const PITTSBURGH: [number, number] = [-79.9236, 40.4381];
const lotsClose = () => {
  lotsOn();
  mapRef.current?.flyTo({ center: PITTSBURGH, zoom: 14.6, pitch: 0, bearing: 0, duration: reduced() ? 0 : 1600, essential: true });
};
const noLot = () => {
  if (useTool.getState().spot?.record?.lot.id === DEMO_LOT) clearSpot();
};

const WELCOME: Step = { title: '30 Second Tour of the Tool', body: '' };

const WIDE: Step[] = [
  WELCOME,
  { title: 'Search', body: 'An address, or a question for ParcelIQ.', at: ['[data-ask-dock]'], enter: noLot },
  {
    title: 'Boundaries',
    body: 'The rule for a whole area: county, town, tract or ZIP. All of Pennsylvania.',
    at: ['section[aria-label="Boundaries"]', 'aside[aria-label="Search and map controls"]'],
    enter: () => (noLot(), useSides.getState().setSide('left', true), useTool.getState().set({ lotsLayer: false })),
  },
  {
    title: 'Testable Lots',
    body: `The answer for each lot, in ${FACTS.places} places. Now on.`,
    at: ['section[aria-label="Testable Lots"]', 'aside[aria-label="Search and map controls"]'],
    enter: () => (noLot(), useSides.getState().setSide('left', true), lotsClose()),
  },
  { title: 'Click a lot', body: 'Here, 305 Alice St. The answer opens on the right.', at: ['aside[aria-label="Ask and report"]'], enter: showLot },
  { title: 'Map view', body: '2D, 3D and aerial photo. ? replays this tour.', at: ['[data-tour="map-controls"]'], enter: showLot },
  { title: 'Pages', body: 'Home, Slides and Method.', at: [NAV] },
];

const NARROW: Step[] = [
  WELCOME,
  { title: 'Search and layers', body: 'Boundaries: the rule by area. Testable Lots: the answer by lot.', at: ['[aria-label="Search and controls"]'], enter: noLot },
  { title: 'Tap a lot', body: 'Here, 305 Alice St. The answer opens below.', at: ['section[aria-label="Site sheet"]'], enter: showLot },
  { title: 'Map view', body: '2D, 3D and aerial photo. ? replays this tour.', at: ['[data-tour="map-controls"]'], enter: showLot },
  { title: 'Pages', body: 'Home, Slides and Method.', at: [NAV] },
];

const PAD = 8;
const CARD_W = 300;
const GAP = 14;

type Box = { x: number; y: number; w: number; h: number };

/** How the tool looked before the tour, to put back after it. */
interface Before {
  lotsLayer: boolean;
  lotId: string | null;
  left: boolean;
  right: boolean;
  resultsOpen: boolean;
  sheetOpen: boolean;
  camera: { center: [number, number]; zoom: number; bearing: number; pitch: number } | null;
}

function snapshot(): Before {
  const st = useTool.getState();
  const sides = useSides.getState();
  const map = mapRef.current;
  const c = map?.getCenter();
  return {
    lotsLayer: st.lotsLayer,
    lotId: st.spot?.record?.lot.id ?? null,
    left: sides.left,
    right: sides.right,
    resultsOpen: st.resultsOpen,
    sheetOpen: st.sheetOpen,
    camera: map && c ? { center: [c.lng, c.lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() } : null,
  };
}

function restore(b: Before) {
  const st = useTool.getState();
  // The tour's sample lot goes; a lot the user had open before stays.
  if (st.spot?.record?.lot.id === DEMO_LOT && b.lotId !== DEMO_LOT) clearSpot();
  st.set({ lotsLayer: b.lotsLayer, resultsOpen: b.resultsOpen, sheetOpen: b.sheetOpen });
  const sides = useSides.getState();
  if (sides.left !== b.left) sides.setSide('left', b.left);
  if (sides.right !== b.right) sides.setSide('right', b.right);
  // Back to the same view, after the panels have settled (ToolPage keeps the picture still while they move).
  const map = mapRef.current;
  if (map && b.camera) {
    const cam = b.camera;
    window.setTimeout(() => {
      map.stop();
      map.easeTo({ ...cam, duration: reduced() ? 0 : 700 });
    }, 350);
  }
}

function find(at: string[] | undefined): Box | null {
  for (const sel of at ?? []) {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    return { x: r.left - PAD, y: r.top - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2 };
  }
  return null;
}

/** Put the card next to the lit box, on the side with the most room, kept inside the window. */
function place(box: Box | null, cardH: number, vw: number, vh: number): { left: number; top: number } {
  const w = Math.min(CARD_W, vw - 24);
  if (!box) return { left: (vw - w) / 2, top: Math.max(12, (vh - cardH) / 2) };
  const room = { right: vw - (box.x + box.w), left: box.x, below: vh - (box.y + box.h), above: box.y };
  const clampX = (x: number) => Math.min(Math.max(12, x), vw - w - 12);
  const clampY = (y: number) => Math.min(Math.max(12, y), vh - cardH - 12);
  if (room.right >= w + GAP * 2) return { left: box.x + box.w + GAP, top: clampY(box.y) };
  if (room.left >= w + GAP * 2) return { left: box.x - w - GAP, top: clampY(box.y) };
  if (room.below >= cardH + GAP * 2) return { left: clampX(box.x + box.w / 2 - w / 2), top: box.y + box.h + GAP };
  if (room.above >= cardH + GAP * 2) return { left: clampX(box.x + box.w / 2 - w / 2), top: box.y - cardH - GAP };
  return { left: clampX(box.x + box.w / 2 - w / 2), top: clampY(vh - cardH - 24) };
}

export default function Tour({ narrow }: { narrow: boolean }) {
  const ready = useTool((s) => s.status === 'ready');
  const [step, setStep] = useState<number | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [size, setSize] = useState({ vw: window.innerWidth, vh: window.innerHeight });
  const [cardH, setCardH] = useState(140);
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const before = useRef<Before | null>(null);
  const steps = narrow ? NARROW : WIDE;
  const s = step === null ? null : steps[Math.min(step, steps.length - 1)];

  const open = useCallback(() => {
    if (!before.current) before.current = snapshot();
    setStep(0);
  }, []);

  // First visit: start once the map is ready. The ? button starts it any time.
  useEffect(() => {
    if (!ready) return;
    const forced = /[?&]tour=1\b/.test(window.location.hash);
    let seen = false;
    try {
      seen = localStorage.getItem(SEEN_KEY) === '1';
    } catch {
      /* private mode: show it */
    }
    if (forced || (!seen && !navigator.webdriver)) {
      const t = window.setTimeout(open, 600);
      return () => window.clearTimeout(t);
    }
  }, [ready, open]);
  useEffect(() => {
    window.addEventListener(START_EVENT, open);
    return () => window.removeEventListener(START_EVENT, open);
  }, [open]);

  const close = useCallback(() => {
    setStep(null);
    if (before.current) restore(before.current);
    before.current = null;
    // A forced start (#/?...&tour=1) is used up: a reload does not start it again.
    const h = window.location.hash;
    if (/[?&]tour=1\b/.test(h)) history.replaceState(null, '', h.replace(/([?&])tour=1(&|$)/, (_, a: string, b: string) => (b ? a : '')));
    try {
      localStorage.setItem(SEEN_KEY, '1');
    } catch {
      /* nothing to keep */
    }
  }, []);
  const go = useCallback(
    (d: number) => setStep((k) => (k === null ? k : k + d >= steps.length ? (window.setTimeout(close), k) : Math.max(0, k + d))),
    [steps.length, close],
  );

  // What the step does to the tool, once when it opens.
  useEffect(() => {
    if (s?.enter) s.enter();
  }, [s]);

  // Follow the lit part while panels slide, the lot loads or the window changes size.
  useLayoutEffect(() => {
    if (!s) return;
    const measure = () => {
      setBox(find(s.at));
      setSize({ vw: window.innerWidth, vh: window.innerHeight });
      if (card.current) setCardH(card.current.offsetHeight);
    };
    measure();
    const t = window.setInterval(measure, 200);
    window.addEventListener('resize', measure);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('resize', measure);
    };
  }, [s]);
  useEffect(() => {
    if (step !== null) next.current?.focus({ preventScroll: true });
  }, [step]);
  useEffect(() => {
    if (step === null) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') (e.stopPropagation(), close());
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [step, close, go]);

  const still = reduced();
  const pos = place(box, cardH, size.vw, size.vh);
  const last = step !== null && step >= steps.length - 1;
  const BTN = 'tap h-10 flex-1 rounded-full text-small font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500';

  return (
    <AnimatePresence>
      {s && step !== null && (
        <motion.div key="tour" className="fixed inset-0 z-[70]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: still ? 0 : 0.25 }}>
          {/* The dimmed page with a hole over the lit part (one box with a huge shadow), or plain dim. Clicks on it do nothing. */}
          <div
            aria-hidden
            className={cx('absolute rounded-2xl', !still && 'transition-all duration-300 ease-out')}
            style={
              box
                ? { left: box.x, top: box.y, width: box.w, height: box.h, boxShadow: '0 0 0 9999px rgba(15,23,42,.45), 0 0 0 3px rgba(139,92,246,.9)' }
                : { left: '50%', top: '50%', width: 0, height: 0, boxShadow: '0 0 0 9999px rgba(15,23,42,.45)' }
            }
          />
          <div
            ref={card}
            role="dialog"
            aria-modal="true"
            aria-labelledby="tour-title"
            className={cx('absolute rounded-2xl bg-white p-5 shadow-[0_30px_60px_-20px_rgba(15,23,42,.55)] ring-1 ring-black/5', !still && 'transition-[left,top] duration-300 ease-out')}
            style={{ left: pos.left, top: pos.top, width: Math.min(CARD_W, size.vw - 24) }}
          >
            {step > 0 && (
              <span className="flex gap-1" aria-label={`Step ${step} of ${steps.length - 1}`}>
                {steps.slice(1).map((_, i) => (
                  <i key={i} className={cx('h-1.5 rounded-full transition-all', i + 1 === step ? 'w-4 bg-violet-600' : 'w-1.5 bg-stone-300')} />
                ))}
              </span>
            )}
            <h2 id="tour-title" className={cx('text-[17px] font-semibold leading-snug text-slate-900', step > 0 && 'mt-2.5')}>
              {s.title}
            </h2>
            {s.body && <p className="mt-1 text-small leading-relaxed text-slate-600">{s.body}</p>}
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={close} className={cx(BTN, 'bg-stone-100 text-slate-700 hover:bg-stone-200 hover:text-slate-900')}>
                Skip
              </button>
              <button ref={next} type="button" onClick={() => go(1)} className={cx(BTN, 'bg-[#141414] text-white hover:bg-violet-700')}>
                {step === 0 ? 'Start tour' : last ? 'Done' : 'Next'}
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
