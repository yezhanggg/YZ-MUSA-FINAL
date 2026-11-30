// The moving slides. DemoClip: a real screen recording of the tool's 3D site view at 305 Alice St (top view, up
// into 3D, once around). AgentReplay: three real ParcelIQ
// runs (agentRuns.ts) played back at their recorded speed: the question typed, each tool call, its result, then the
// answer word by word. Both show their last frame at once when the viewer asks for reduced motion.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUp, Check, Eraser, RotateCcw } from 'lucide-react';
import orbitVideo from '../assets/slide_orbit.mp4';
import orbitPoster from '../assets/slide_orbit_poster.jpg';
import { AGENT_RUNS, AGENT_TOOL_NAMES, type AgentRun } from './agentRuns';
import { cx } from '../lib/cx';

const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export const LIVE_CSS = `
@keyframes sl-scan{0%{top:-8%}100%{top:104%}}
.sl-scan{position:absolute;left:0;right:0;height:16%;pointer-events:none;background:linear-gradient(180deg,transparent,rgba(167,139,250,.28) 70%,rgba(196,181,253,.9) 96%,transparent);animation:sl-scan 1.8s cubic-bezier(.45,0,.55,1) infinite}
@keyframes sl-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.7)}}
.sl-dot{animation:sl-pulse 1.4s ease-in-out infinite}
@keyframes sl-blink{0%,100%{opacity:1}50%{opacity:0}}
.sl-caret{display:inline-block;width:2px;height:1em;margin-left:2px;vertical-align:-.12em;background:currentColor;animation:sl-blink .9s step-end infinite}
@keyframes sl-think{0%,80%,100%{opacity:.25;transform:translateY(0)}40%{opacity:1;transform:translateY(-3px)}}
.sl-think span{display:inline-block;width:6px;height:6px;margin:0 2px;border-radius:9px;background:#7c3aed;animation:sl-think 1.1s infinite}
.sl-think span:nth-child(2){animation-delay:.15s}.sl-think span:nth-child(3){animation-delay:.3s}
@keyframes sl-spin{to{transform:rotate(360deg)}}
.sl-spin{animation:sl-spin .8s linear infinite}
@media (prefers-reduced-motion:reduce){.sl-scan,.sl-dot,.sl-caret,.sl-think span,.sl-spin{animation:none}}
`;

/** Counts from 0 to `to` once, in `ms`. */
export function useCountUp(to: number, ms = 1400, delay = 300) {
  const [v, setV] = useState(() => (reduced() ? to : 0));
  useEffect(() => {
    if (reduced()) return;
    let raf = 0;
    const t0 = performance.now() + delay;
    const tick = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - t0) / ms));
      setV(to * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms, delay]);
  return v;
}

/** The demo slide's picture: the same 3D recording, playing on a loop, as a backup if the live tool cannot load. */
export function DemoClip() {
  return (
    <div className="flex h-full min-h-0 flex-col justify-center">
      <div className="relative overflow-hidden rounded-[26px] bg-[#1d1b26] shadow-[0_40px_80px_-40px_rgba(50,40,110,.6)]">
        <video src={orbitVideo} poster={orbitPoster} muted loop playsInline autoPlay={!reduced()} preload="auto" className="aspect-[1040/740] w-full object-cover" aria-label="The tool's 3D view of 305 Alice St, Pittsburgh, turning once around the house and the backyard cottage" />
        <div className="absolute top-3 left-3 flex items-center gap-2 rounded-full bg-white/85 px-3 py-1.5 text-[clamp(11px,.95vw,13px)] font-semibold text-[#141414] backdrop-blur">
          <span className="sl-dot size-2 rounded-full bg-red-500" />
          305 Alice St, Pittsburgh · in the tool
        </div>
      </div>
      <p className="mt-3 text-[clamp(12px,min(1.05vw,1.9vh),15px)] leading-snug text-[#5e5a6e]">Recorded in the tool. If the live tool is slow, talk over this.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// ParcelIQ replay

const TYPE_CPS = 42; // question typing, characters a second
const WORDS_PS = 34; // answer, words a second

/** **bold**, [text](lot) and paragraphs; an unclosed ** while the answer is still coming is closed. */
function Rich({ text }: { text: string }) {
  const fixed = (text.match(/\*\*/g)?.length ?? 0) % 2 ? `${text}**` : text;
  return (
    <>
      {fixed.split(/\n\n/).map((para, i) => (
        <p key={i} className={i ? 'mt-2.5' : ''}>
          {para.split(/(\*\*[^*]*\*\*|\[[^\]]+\]\([^)]+\))/).map((s, k) =>
            s.startsWith('**') ? (
              <b key={k} className="font-semibold text-[#141414]">
                {s.slice(2, -2)}
              </b>
            ) : s.startsWith('[') ? (
              <span key={k} className="font-medium text-violet-700 underline decoration-violet-300 underline-offset-2">
                {s.slice(1, s.indexOf(']'))}
              </span>
            ) : (
              s
            ),
          )}
        </p>
      ))}
    </>
  );
}

function useClock(key: string, running: boolean) {
  const [t, setT] = useState(() => (reduced() ? 999 : 0));
  useEffect(() => {
    if (reduced()) return setT(999);
    setT(0);
    if (!running) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      setT((now - t0) / 1000);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [key, running]);
  return t;
}

function timeline(run: AgentRun) {
  const typed = run.question.length / TYPE_CPS;
  const sent = typed + 0.35;
  const words = run.answer.split(/(\s+)/);
  const answerEnd = sent + run.answerAt + words.length / 2 / WORDS_PS;
  return { typed, sent, words, answerEnd };
}

/** The chat side: the question typed, the tool calls with their results, the answer word by word. */
function Replay({ run, t }: { run: AgentRun; t: number }) {
  const { sent, words } = timeline(run);
  const a = t - sent; // the agent's clock
  const shownWords = a < run.answerAt ? 0 : Math.floor((a - run.answerAt) * WORDS_PS * 2);
  const answer = words.slice(0, shownWords).join('');
  const steps = run.steps.filter((s) => a >= s.at);
  const thinking = a >= 0 && a < run.answerAt && !steps.some((s) => a < s.done);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  });

  return (
    <div ref={scroller} className="flex min-h-0 flex-1 flex-col gap-[clamp(8px,1.6vh,14px)] overflow-hidden bg-gradient-to-b from-stone-50/80 to-white px-[clamp(14px,1.6vw,24px)] py-[clamp(12px,2vh,20px)]" aria-live="polite">
      {a < 0 ? (
        <div className="mt-auto flex flex-col items-start gap-1 px-1 pb-1">
          <p className="text-[clamp(16px,1.5vw,21px)] font-semibold tracking-[-0.02em] text-slate-900">Hi there!</p>
          <p className="text-[clamp(12px,1vw,14px)] text-slate-500">Search an address or ask anything.</p>
        </div>
      ) : (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-violet-100 px-4 py-2.5 text-[clamp(14px,min(1.25vw,2.3vh),18px)] leading-snug text-violet-950 ring-1 ring-violet-200/80">
          {run.question}
        </motion.div>
      )}
      {steps.map((s) => {
        const done = a >= s.done;
        return (
          <motion.div key={s.tool} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="text-[clamp(12px,min(1.1vw,2vh),15px)] leading-snug">
            <div className="flex items-center gap-2">
              <span className={cx('grid size-5 shrink-0 place-items-center rounded-full', done ? 'bg-violet-600 text-white' : 'border-2 border-violet-300 border-t-violet-700 sl-spin')}>{done && <Check size={12} strokeWidth={3} />}</span>
              <code className="rounded-md bg-white/70 px-1.5 py-0.5 font-mono text-[.92em] font-semibold text-violet-800">{s.tool}</code>
              <span className="truncate text-[#5e5a6e]">{s.input}</span>
            </div>
            {done && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-1 ml-7 text-[#3a3648]">
                {s.result}
                {s.checks && (
                  <ul className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1 max-sm:grid-cols-1">
                    {s.checks.map((c, i) => (
                      <motion.li key={c.label} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.08 * i }} className="flex gap-1.5">
                        <Check size={14} strokeWidth={3} className="mt-0.5 shrink-0 text-green-600" />
                        <span>
                          <b className="font-semibold text-[#141414]">{c.label}:</b> {c.text}
                        </span>
                      </motion.li>
                    ))}
                  </ul>
                )}
              </motion.div>
            )}
          </motion.div>
        );
      })}
      {thinking && (
        <div className="sl-think ml-1 py-1" aria-label="ParcelIQ is working">
          <span />
          <span />
          <span />
        </div>
      )}
      {answer && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mr-6 rounded-2xl rounded-tl-md bg-white px-4 py-3 text-[clamp(13px,min(1.2vw,2.2vh),17px)] leading-snug text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.05)] ring-1 ring-stone-200/80">
          <Rich text={answer} />
        </motion.div>
      )}
    </div>
  );
}

export function AgentReplay({ toolsCount, title, kicker }: { toolsCount: number; title: ReactNode; kicker: string }) {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true); // plays the three in turn until a chip is clicked
  const [nonce, setNonce] = useState(0);
  const run = AGENT_RUNS[i];
  const t = useClock(`${run.id}-${nonce}`, true);
  const { sent, answerEnd } = timeline(run);
  const finished = t >= answerEnd;
  const pick = useCallback((k: number) => {
    setAuto(false);
    setI(k);
    setNonce((n) => n + 1);
  }, []);

  // In auto mode, the next question starts 5 s after an answer ends.
  useEffect(() => {
    if (!auto || !finished || reduced()) return;
    const h = window.setTimeout(() => setI((k) => (k + 1) % AGENT_RUNS.length), 5000);
    return () => window.clearTimeout(h);
  }, [auto, finished]);

  const a = t - sent;
  const lit = new Set(run.steps.filter((s) => a >= s.at).map((s) => s.tool));
  const calls = run.steps.length;
  const typed = run.question.slice(0, Math.floor(t * TYPE_CPS));

  return (
    <div className="grid h-full max-lg:h-auto lg:grid-cols-[1fr_1.18fr]">
      <div className="flex min-h-0 flex-col justify-center px-[clamp(24px,4vw,72px)] py-[clamp(22px,4vh,52px)] max-lg:min-h-[60vh]">
        <p className="text-[clamp(12px,1vw,14px)] font-semibold tracking-[.08em] text-violet-700 uppercase">{kicker}</p>
        <h2 className="serif mt-3 text-[clamp(32px,min(3.9vw,7.4vh),64px)] leading-[1.02] text-[#141414]">{title}</h2>
        <p className="mt-[clamp(10px,2vh,20px)] max-w-[40ch] text-[clamp(15px,min(1.4vw,2.6vh),20px)] leading-snug text-[#3c3c3c]">
          Claude (Haiku 5.5) with {toolsCount} tools over the lot records, the rule files and the zoning text. Every answer cites the code section and the date it was checked.
        </p>
        <p className="mt-[clamp(14px,3vh,28px)] text-[clamp(12px,1vw,14px)] font-semibold tracking-[.06em] text-[#5e5a6e] uppercase">Ask about</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {AGENT_RUNS.map((r, k) => (
            <button
              key={r.id}
              type="button"
              onClick={() => pick(k)}
              className={cx('rounded-full px-4 py-2 text-[clamp(13px,1.1vw,16px)] font-semibold transition-colors', k === i ? 'bg-[#141414] text-white' : 'bg-white text-[#141414] hover:bg-violet-50')}
            >
              {r.chip}
            </button>
          ))}
          <button type="button" onClick={() => pick(i)} aria-label="Play this answer again" className="grid size-10 place-items-center rounded-full bg-white text-[#141414] hover:bg-violet-50">
            <RotateCcw size={16} />
          </button>
        </div>
        <p className="mt-[clamp(16px,3.4vh,32px)] text-[clamp(12px,1vw,14px)] font-semibold tracking-[.06em] text-[#5e5a6e] uppercase">
          Its {toolsCount} tools <span className="font-medium tracking-normal normal-case">· the ones this answer calls light up</span>
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {AGENT_TOOL_NAMES.map((n) => (
            <motion.span
              key={n}
              animate={lit.has(n) ? { scale: [1, 1.12, 1] } : { scale: 1 }}
              transition={{ duration: 0.45 }}
              className={cx(
                'rounded-md px-1.5 py-0.5 font-mono text-[clamp(10px,.82vw,12px)] transition-colors duration-300',
                lit.has(n) ? 'bg-violet-600 text-white shadow-[0_0_0_3px_rgba(139,92,246,.25)]' : 'bg-black/[.05] text-[#7a7588]',
              )}
            >
              {n}
            </motion.span>
          ))}
        </div>
      </div>

      {/* The chat window, drawn like ParcelIQ's panel in the tool: header, messages, and the box you type in. */}
      <div className="flex min-h-0 flex-col justify-center px-[clamp(16px,2.6vw,48px)] py-[clamp(16px,3vh,36px)] max-lg:min-h-[70vh]">
        <div className="sl-st flex h-full max-h-[78vh] min-h-0 flex-col overflow-hidden rounded-2xl bg-white shadow-[0_30px_70px_-30px_rgba(50,40,110,.45),0_2px_6px_-2px_rgba(15,23,42,0.08)] ring-1 ring-slate-900/[0.06]">
          <header className="flex shrink-0 items-center gap-3 border-b border-stone-100 px-4 py-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-violet-600 text-[12px] font-bold text-white">IQ</span>
            <div className="min-w-0 flex-1">
              <p className="text-[clamp(14px,1.15vw,16px)] leading-5 font-semibold tracking-[-0.01em] text-slate-900">ParcelIQ</p>
              <p className="truncate text-[clamp(11px,.9vw,12.5px)] leading-4 text-slate-500">
                {finished ? `Real run, Nov 30, 2026 · ${calls} tool call${calls > 1 ? 's' : ''} · ${run.answerAt.toFixed(1)} s` : a >= 0 ? `Working… ${Math.min(a, run.answerAt).toFixed(1)} s` : 'Zoning and buildable answers for PA lots'}
              </p>
            </div>
            <span className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-semibold text-slate-500 ring-1 ring-stone-200" aria-hidden>
              <Eraser size={14} /> Clear Chat
            </span>
          </header>
          <AnimatePresence mode="wait">
            <motion.div key={`${run.id}-${nonce}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} className="flex min-h-0 flex-1 flex-col">
              <Replay run={run} t={t} />
            </motion.div>
          </AnimatePresence>
          <div className="shrink-0 border-t border-stone-100 p-3" aria-hidden>
            <div className={cx('flex items-center gap-2 rounded-xl px-3.5 py-2 ring-1 transition-colors', a < 0 ? 'ring-violet-400 shadow-[0_0_0_4px_rgba(139,92,246,.12)]' : 'ring-stone-200')}>
              <span className={cx('min-w-0 flex-1 truncate text-[clamp(13px,1.15vw,16px)]', a < 0 && t > 0 ? 'text-slate-900' : 'text-slate-400')}>
                {a < 0 && t > 0 ? (
                  <>
                    {typed}
                    <span className="sl-caret" />
                  </>
                ) : (
                  'Ask about this site'
                )}
              </span>
              <span className={cx('grid size-8 shrink-0 place-items-center rounded-lg text-white transition-colors', a < 0 && t > 0 ? 'bg-violet-600' : 'bg-slate-300')}>
                <ArrowUp size={16} strokeWidth={2.5} />
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Numbers and the results chart

/** A number written as text ("1,405,132", "13.7%") that counts up from 0, keeping its digits and suffix. */
export function CountText({ value, delay = 300, ms = 1500 }: { value: string; delay?: number; ms?: number }) {
  const m = /^([\d,]+(?:\.(\d+))?)(.*)$/.exec(value);
  const to = m ? Number(m[1].replace(/,/g, '')) : 0;
  const v = useCountUp(to, ms, delay);
  if (!m) return <>{value}</>;
  const digits = m[2]?.length ?? 0;
  return (
    <>
      {v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}
      {m[3]}
    </>
  );
}

type Mode = 'both' | 'today' | 'bill';
const MODES: { id: Mode; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'bill', label: 'Under HB 2186' },
  { id: 'both', label: 'Both' },
];

function Pct({ to, delay }: { to: number; delay: number }) {
  const v = useCountUp(to, 1100, delay);
  return <>{v.toFixed(1)}%</>;
}

/**
 * Share of lots where a backyard home is legal and fits, by place: today's bars grow first, then the bill's, and
 * each row shows its gain. Today / Under HB 2186 / Both switch the bars; a row under the mouse stays bright.
 */
export function PlaceChart({ bars }: { bars: { name: string; today: number; bill: number }[] }) {
  const [mode, setMode] = useState<Mode>('both');
  const [hover, setHover] = useState<string | null>(null);
  const [first, setFirst] = useState(true);
  const rm = reduced();
  const ease = [0.22, 1, 0.36, 1] as const;
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[clamp(18px,min(1.7vw,3.2vh),26px)] font-semibold tracking-[-.02em]">A backyard home is legal and fits</p>
          <p className="mt-1 text-[clamp(12px,min(1.05vw,1.9vh),15px)] leading-snug text-[#5e5a6e]">Share of lots, today and under HB 2186</p>
        </div>
        <div className="flex rounded-full bg-white/60 p-1" role="radiogroup" aria-label="Which rules">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              onClick={() => (setFirst(false), setMode(m.id))}
              className={cx('relative rounded-full px-3 py-1.5 text-[clamp(12px,1vw,14px)] font-semibold transition-colors', mode === m.id ? 'text-white' : 'text-[#3a3648] hover:text-[#141414]')}
            >
              {mode === m.id && <motion.span layoutId="chart-mode" className="absolute inset-0 rounded-full bg-[#141414]" transition={{ type: 'spring', stiffness: 400, damping: 34 }} />}
              <span className="relative">{m.label}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="mt-[clamp(14px,3.4vh,32px)] grid gap-[clamp(8px,2vh,18px)]" onMouseLeave={() => setHover(null)}>
        {bars.map((p, i) => {
          const dToday = rm ? 0 : first ? 0.35 + i * 0.09 : 0;
          const dBill = rm ? 0 : first ? 1.15 + i * 0.09 : 0;
          const gain = p.bill - p.today;
          const showT = mode !== 'bill';
          const showB = mode !== 'today';
          return (
            <div
              key={p.name}
              onMouseEnter={() => setHover(p.name)}
              className={cx('grid grid-cols-[minmax(110px,180px)_1fr_auto] items-center gap-3 transition-opacity duration-300 max-sm:grid-cols-[92px_1fr_auto] max-sm:gap-2', hover && hover !== p.name && 'opacity-40')}
            >
              <span className="text-[clamp(12px,min(1.2vw,2.2vh),17px)] leading-tight font-medium text-[#222]">{p.name}</span>
              <div className="relative h-[clamp(14px,min(1.7vw,2.9vh),24px)] rounded-full bg-white/60">
                <motion.div className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-violet-300 to-violet-400" initial={{ width: 0 }} animate={{ width: showB ? `${p.bill}%` : 0 }} transition={{ duration: rm ? 0 : 0.9, delay: dBill, ease }} />
                <motion.div className="absolute inset-y-0 left-0 rounded-full bg-[#2b2838]" initial={{ width: 0 }} animate={{ width: showT ? `${p.today}%` : 0 }} transition={{ duration: rm ? 0 : 0.8, delay: dToday, ease }} />
                <AnimatePresence>
                  {mode === 'both' && gain > 1 && (
                    <motion.span
                      initial={{ opacity: 0, x: -6 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ delay: first && !rm ? 2 + i * 0.09 : 0.25 }}
                      className={cx('absolute top-1/2 -translate-y-1/2 text-[clamp(10px,.9vw,13px)] font-bold whitespace-nowrap', p.bill > 72 ? 'pr-2 text-white' : 'pl-2 text-violet-700')}
                      style={p.bill > 72 ? { right: `${100 - p.bill}%` } : { left: `${p.bill}%` }}
                    >
                      +{gain.toFixed(0)} pts
                    </motion.span>
                  )}
                </AnimatePresence>
              </div>
              <span className="w-[clamp(84px,8.4vw,124px)] text-right text-[clamp(11px,min(1.1vw,2vh),15px)] font-semibold whitespace-nowrap text-[#333] tabular-nums">
                {mode === 'today' ? <Pct key="t" to={p.today} delay={0} /> : mode === 'bill' ? <Pct key="b" to={p.bill} delay={0} /> : (
                  <>
                    <Pct key="bt" to={p.today} delay={dToday * 1000} /> → <Pct key="bb" to={p.bill} delay={dBill * 1000} />
                  </>
                )}
              </span>
            </div>
          );
        })}
        <p className="text-[clamp(12px,min(1.05vw,1.9vh),15px)] leading-snug text-[#5e5a6e]">
          <span className="mr-1 inline-block size-2.5 rounded-full bg-[#2b2838]" /> today
          <span className="mr-1 ml-4 inline-block size-2.5 rounded-full bg-violet-300" /> under HB 2186
          <span className="ml-4 text-[#7a7588]">Point at a row to pick it out.</span>
        </p>
      </div>
    </div>
  );
}

/** Stagger and slide CSS: every direct child of a .sl-st panel rises in turn when the slide comes in. */
export const STAGGER_CSS = (() => {
  let css = `@keyframes sl-rise{from{opacity:0;transform:translateY(22px)}to{opacity:1;transform:none}}
.sl-st>*,.sl-st li{animation:sl-rise .7s cubic-bezier(.22,1,.36,1) both}
@keyframes sl-kb{from{transform:scale(1)}to{transform:scale(1.08) translate(-1%,-1%)}}
.sl-kb{animation:sl-kb 14s ease-in-out infinite alternate}
@media (prefers-reduced-motion:reduce){.sl-st>*,.sl-st li,.sl-kb{animation:none}}
`;
  for (let n = 1; n <= 10; n++) {
    css += `.sl-st>*:nth-child(${n}){animation-delay:calc(var(--b,0s) + ${(0.12 + n * 0.08).toFixed(2)}s)}`;
    css += `.sl-st li:nth-child(${n}){animation-delay:calc(var(--b,0s) + ${(0.35 + n * 0.1).toFixed(2)}s)}`;
  }
  return css;
})();
