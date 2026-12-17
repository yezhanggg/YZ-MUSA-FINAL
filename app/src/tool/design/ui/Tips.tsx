// First run: three short tips in a small card over the drawing (bottom left), one at a time. Dismissed once, gone
// for good in this browser. The empty-state line ("an empty box: ...") is here too; it shows over the plan while the
// design has no pieces.
import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, LayoutTemplate, Lightbulb, X } from 'lucide-react';
import { cx } from '../../../lib/cx';
import { useDesign } from '../store';
import { useStudio } from './shell';
import { Keys } from './Tip';

const KEY = 'bh-design-ui:tips-done';

const TIPS: { title: string; body: React.ReactNode }[] = [
  {
    title: 'Drop things in',
    body: <>Drag a piece from the catalog onto the plan or the 3D view. Or click it, then click where it goes.</>,
  },
  {
    title: 'Draw and edit',
    body: (
      <>
        <Keys keys="W" /> draws walls, <Keys keys="D" /> and <Keys keys="N" /> put doors and windows in them. Drag pieces to move them; the handles turn and resize.
      </>
    ),
  },
  {
    title: 'Look around',
    body: (
      <>
        Scroll to zoom, hold <Keys keys="Space" /> and drag to pan, <Keys keys="F" /> fits it all. <Keys keys="?" /> lists every key.
      </>
    ),
  },
];

const done = () => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return true;
  }
};

export function useTipsDone(): [boolean, () => void] {
  const [d, setD] = useState(done);
  const dismiss = () => {
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* private mode: gone for this visit */
    }
    setD(true);
  };
  return [d, dismiss];
}

export function FirstRunTips() {
  const [isDone, dismiss] = useTipsDone();
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(false);
  const reduce = useReducedMotion();
  const placing = useDesign((s) => !!s.placing);
  // A beat after the studio opens, so it does not compete with the drawing appearing.
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 700);
    return () => clearTimeout(t);
  }, []);
  // The first tip is "drop things in": once the user has dropped a piece (an edit that adds one), the tips have
  // done their job and are put away for good.
  useEffect(() => {
    if (isDone) return;
    return useDesign.subscribe((s, prev) => {
      if (s.past.length > 0 && !s.pending && s.doc.items.length > prev.doc.items.length && prev.doc.id === s.doc.id) dismiss();
    });
  }, [isDone]);
  const t = TIPS[i];
  return (
    <AnimatePresence>
      {!isDone && shown && !placing && (
        <motion.aside
          key="tips"
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
          transition={{ duration: reduce ? 0 : 0.18, ease: 'easeOut' }}
          aria-label="Tips"
          data-design-tips
          data-design-ui
          className="pointer-events-auto absolute bottom-[60px] left-3 z-20 w-[min(300px,calc(100%-24px))] rounded-2xl bg-white p-3 shadow-[0_14px_40px_-16px_rgba(15,23,42,0.45),0_1px_3px_rgba(15,23,42,0.08)] ring-1 ring-stone-200"
        >
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#2b3a9e]/[0.08] text-[#2b3a9e]">
              <Lightbulb className="h-4 w-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1" aria-live="polite">
              <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#2b3a9e]/80">
                Tip {i + 1} of {TIPS.length}
              </div>
              <div className="mt-0.5 text-small font-semibold text-slate-900">{t.title}</div>
              <p className="mt-0.5 text-caption leading-relaxed text-slate-600">{t.body}</p>
            </div>
            <button type="button" onClick={dismiss} aria-label="Dismiss the tips" className="tap -mr-1 -mt-1 grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-stone-100 hover:text-slate-700">
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
          <div className="mt-2.5 flex items-center justify-between pl-[38px]">
            <div className="flex gap-1" aria-hidden>
              {TIPS.map((_, k) => (
                <span key={k} className={cx('h-1.5 rounded-full transition-all', k === i ? 'w-4 bg-[#2b3a9e]' : 'w-1.5 bg-stone-300')} />
              ))}
            </div>
            {i < TIPS.length - 1 ? (
              <button type="button" onClick={() => setI(i + 1)} className="tap inline-flex h-7 items-center gap-1 rounded-lg px-2 text-caption font-semibold text-[#2b3a9e] hover:bg-[#2b3a9e]/[0.06]">
                Next <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </button>
            ) : (
              <button type="button" onClick={dismiss} className="tap inline-flex h-7 items-center rounded-lg bg-[#2b3a9e] px-2.5 text-caption font-semibold text-white hover:bg-[#24318a]">
                Got it
              </button>
            )}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

/** Over the plan while there are no pieces yet: what to do first. */
export function EmptyHint() {
  const empty = useDesign((s) => s.doc.items.length === 0);
  const tool = useDesign((s) => s.tool);
  const placing = useDesign((s) => !!s.placing);
  const reduce = useReducedMotion();
  const show = empty && tool === 'select' && !placing;
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="empty"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0 : 0.2 }}
          className="pointer-events-none absolute inset-x-0 top-[52px] z-[5] flex justify-center px-3"
          data-design-ui
          data-design-empty
        >
          <div className="pointer-events-auto flex max-w-[440px] items-center gap-2 rounded-full bg-white/90 py-1 pl-3.5 pr-1 text-caption text-slate-600 shadow-[0_4px_14px_-8px_rgba(15,23,42,0.35)] ring-1 ring-stone-200 backdrop-blur">
            <span className="min-w-0">
              <span className="font-semibold text-slate-800">An empty box.</span> Drag pieces in from the catalog, or start from a layout.
            </span>
            <button type="button" onClick={() => useStudio.getState().set({ panel: 'templates' })} aria-haspopup="dialog" aria-label="Start from a layout" className="tap inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[#2b3a9e] px-2.5 font-semibold text-white hover:bg-[#24318a]">
              <LayoutTemplate className="h-3.5 w-3.5" aria-hidden /> Templates
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
