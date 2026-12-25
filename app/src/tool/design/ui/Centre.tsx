// The middle of the studio: Plan, 3D, or both side by side with a divider to drag. The shell owns dropping and
// click-to-place for both views: it finds the view under the pointer (data-design-pane), asks that view's picker
// for the plan point (store.pickers), and adds the piece. While a piece is armed the shell takes the click before
// the view sees it, so a view only needs to show where the piece would go (it may read store.placing for that).
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Box, Eye, Footprints, Layers, Loader2, Orbit, Scissors, Square, X } from 'lucide-react';
import { cx } from '../../../lib/cx';
import type { Vec2 } from '../model';
import { useDesign, type CameraMode } from '../store';
import { placeCatalog } from './actions';
import { DND_TYPE } from './CatalogPanel';
import SimplePlan from './SimplePlan';
import { ComingSoon, LaneSlot, SafeArea } from './Slot';
import { pick, present } from './lanes';
import { useLane } from './useLane';
import { useStudio } from './shell';
import { useCatalog } from './useCatalog';
import { fmtFtIn } from './units';
import { EmptyHint, FirstRunTips } from './Tips';
import { Tip } from './Tip';

type PaneKind = 'plan' | '3d';

/** Views that handle store.placing clicks on their own (so the shell must not take the click). */
const VIEW_PLACES: Record<PaneKind, () => boolean> = {
  plan: () => present('plan'),
  '3d': () => false,
};

/** Which view is under a screen point, and the plan point there (null when off the drawing or no picker). */
export function pickAt(x: number, y: number): { pane: PaneKind | null; at: Vec2 | null } {
  const el = document.elementsFromPoint(x, y).find((e) => e instanceof HTMLElement && e.dataset.designPane) as HTMLElement | undefined;
  const pane = (el?.dataset.designPane as PaneKind | undefined) ?? null;
  if (!pane) return { pane: null, at: null };
  const s = useDesign.getState();
  const picker = pane === '3d' ? (s.camera === 'walk' ? s.pickers.walk ?? s.pickers['3d'] : s.pickers['3d']) : s.pickers.plan;
  let at: Vec2 | null = null;
  try {
    at = picker?.screenToPlan(x, y) ?? null;
  } catch (e) {
    console.warn('[design] picker failed', e);
  }
  return { pane, at };
}

/** `simple`: the simple shell (ui/SimpleStudio.tsx) draws its own few controls over the view, so the view's own
 *  bars, tips and switches stay away; the plan keeps clear of the shell's two side cards and its top row (--bh-side-l, --bh-side-r, --bh-top). */
export function Centre({ phone, simple = false }: { phone: boolean; simple?: boolean }) {
  const view = useDesign((s) => (phone ? 'plan' : s.view));
  const split = useStudio((s) => s.split);
  const placing = useDesign((s) => s.placing);
  const { byId } = useCatalog();
  const root = useRef<HTMLDivElement>(null);
  const [dropOn, setDropOn] = useState<PaneKind | null>(null);
  const swallow = useRef(false);

  const place = useCallback(
    (id: string, x: number, y: number, keep: boolean) => {
      const c = byId.get(id);
      if (!c) return false;
      const { pane, at } = pickAt(x, y);
      if (!pane) return false;
      // A view without a picker yet (its lane not there): drop in the middle of the cottage.
      const fp = useDesign.getState().doc.footprint;
      const pos = at ?? (useDesign.getState().pickers[pane === '3d' ? '3d' : 'plan'] ? null : { x: fp.w / 2, y: fp.d / 2 });
      if (!pos) {
        useStudio.getState().say('Drop it on the drawing.');
        return false;
      }
      const placed = placeCatalog(c, pos);
      if (placed && !keep) useDesign.getState().setPlacing(null);
      return !!placed;
    },
    [byId],
  );

  // Click-to-place: take the press before the view does, unless that view places pieces itself (the plan lane
  // does, with its ghost and wall snapping; see VIEW_PLACES).
  const onDownCapture = (e: React.PointerEvent) => {
    const armed = useDesign.getState().placing;
    if (!armed || e.button !== 0) return;
    const { pane } = pickAt(e.clientX, e.clientY);
    if (!pane || VIEW_PLACES[pane]()) return;
    // Let the view's own buttons (zoom, camera) work while armed.
    if ((e.target as Element).closest('button, input, select, [role="toolbar"], [data-design-ui]')) return;
    e.preventDefault();
    e.stopPropagation();
    swallow.current = true;
    setTimeout(() => void (swallow.current = false), 700); // no click came (the pointer slid off): stop eating
    place(armed, e.clientX, e.clientY, e.shiftKey);
  };
  const eat = (e: React.SyntheticEvent) => {
    if (!swallow.current) return;
    e.stopPropagation();
    if (e.type === 'click') swallow.current = false;
  };

  const onDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes(DND_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const { pane } = pickAt(e.clientX, e.clientY);
    if (pane !== dropOn) setDropOn(pane);
  };
  const onDrop = (e: React.DragEvent) => {
    const id = e.dataTransfer.getData(DND_TYPE);
    setDropOn(null);
    if (!id) return;
    e.preventDefault();
    place(id, e.clientX, e.clientY, false);
  };
  // Esc during a drag from the catalog: the browser cancels it; clear the highlight.
  useEffect(() => {
    const end = () => setDropOn(null);
    window.addEventListener('dragend', end);
    return () => window.removeEventListener('dragend', end);
  }, []);

  const fromLot = useStudio((s) => !!s.lot);
  const yard = useStudio((s) => s.yard && !!s.lot);
  const showPlan = view !== '3d';
  const show3d = view !== 'plan';
  const threeGo = useThreeWhenIdle(show3d, showPlan);
  const armed = placing ? byId.get(placing) : null;
  // The simple shell shows the rooms on their own (a neighbour's wall would stand in front of them); the yard and
  // the houses next door come with the whole house ("Outside") and through the windows on a walk.
  const withSite = useDesign((s) => !simple || s.cutaway === null || s.camera === 'walk');

  return (
    <div
      ref={root}
      className={cx('relative flex min-h-0 min-w-0 flex-1 bg-[#f4f4f0]', placing && 'cursor-crosshair')}
      style={simple && showPlan ? { paddingLeft: 'var(--bh-side-l, 0px)', paddingRight: 'var(--bh-side-r, 0px)', paddingTop: 'var(--bh-top, 44px)' } : undefined}
      data-simple={simple || undefined}
      onPointerDownCapture={onDownCapture}
      onPointerUpCapture={eat}
      onClickCapture={eat}
      onDragOver={onDragOver}
      onDragLeave={(e) => !root.current?.contains(e.relatedTarget as Node) && setDropOn(null)}
      onDrop={onDrop}
      data-design-centre
    >
      {showPlan && (
        <Pane kind="plan" label="Plan view" drop={dropOn === 'plan'} style={show3d ? { flexBasis: `${split * 100}%` } : undefined}>
          {yard && !simple ? (
            <LaneSlot lane="site" names={['SitePlanView']} title="Yard plan" note="The lot around the cottage: decks, patios, paths, fences and plants." props={{ className: 'absolute inset-x-0 bottom-0 top-11' }} />
          ) : (
            <LaneSlot lane="plan" names={['PlanView', 'default']} title="Plan view" fallback={<SimplePlan />} />
          )}
          {fromLot && !simple && <YardSwitch yard={yard} />}
          {!yard && !simple && <LevelSwitch />}
          {!phone && !simple && <EmptyHint />}
        </Pane>
      )}
      {showPlan && show3d && <Divider root={root} />}
      {show3d && (
        <Pane kind="3d" label="3D view" drop={dropOn === '3d'} style={showPlan ? { flexBasis: `${(1 - split) * 100}%` } : undefined}>
          {threeGo ? (
            <>
              <LaneSlot lane="three" names={['Design3D', 'default']} title="3D view" note="The cottage in 3D: blueprint line drawing or photoreal, with the walls cut away so you can see in." props={{ children: <><WalkInCanvas />{withSite && <SiteInCanvas />}</> }} />
              {!simple && <ThreeControls />}
              <WalkDom />
            </>
          ) : (
            <div className="grid h-full place-items-center" role="status" aria-label="Loading the 3D view" data-three-waiting>
              <span className="inline-flex items-center gap-2 text-caption text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> Drawing in 3D…
              </span>
            </div>
          )}
        </Pane>
      )}

      {!phone && !simple && <FirstRunTips />}
      {armed && (
        <div className={cx('pointer-events-none absolute inset-x-0 z-20 flex justify-center', simple ? 'bottom-14' : 'bottom-3')} data-design-ui>
          <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-[#2b3a9e] py-1 pl-3 pr-1 text-caption font-semibold text-white shadow-[0_8px_24px_-10px_rgba(43,58,158,0.7)]" role="status">
            Click where the {armed.name.toLowerCase()} goes · {fmtFtIn(armed.size.w)} × {fmtFtIn(armed.size.d)}
            <span className="font-normal opacity-75">Shift keeps placing</span>
            <button type="button" onClick={() => useDesign.getState().setPlacing(null)} aria-label="Stop placing" className="grid h-6 w-6 place-items-center rounded-full bg-white/15 hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-white">
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The 3D view is the heaviest part of the studio (three.js, the catalog's meshes, the line renderer). Beside the plan
 * it waits until the plan is up and taking input, then starts when the browser is idle (at most ~0.7 s later), so
 * the plan is usable first. On its own (3D view) it starts at once. Once started it stays.
 */
function useThreeWhenIdle(show3d: boolean, withPlan: boolean): boolean {
  const [go, setGo] = useState(() => show3d && !withPlan);
  const planUp = useDesign((s) => !!s.pickers.plan) || !present('plan');
  useEffect(() => {
    if (go || !show3d) return;
    if (!withPlan) return setGo(true);
    if (!planUp) return;
    const w = window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (n: number) => void };
    let idle = 0;
    const t = setTimeout(() => {
      if (w.requestIdleCallback) idle = w.requestIdleCallback(() => setGo(true), { timeout: 600 });
      else setGo(true);
    }, 60);
    return () => {
      clearTimeout(t);
      if (idle) w.cancelIdleCallback?.(idle);
    };
  }, [go, show3d, withPlan, planUp]);
  return go;
}

function Pane({ kind, label, drop, style, children }: { kind: PaneKind; label: string; drop: boolean; style?: React.CSSProperties; children: ReactNode }) {
  return (
    <section aria-label={label} data-design-pane={kind} style={style} className="@container/pane relative min-h-0 min-w-0 flex-1 overflow-hidden">
      {children}
      {drop && <div className="pointer-events-none absolute inset-1.5 z-10 rounded-xl border-2 border-dashed border-[#2b3a9e]/60 bg-[#2b3a9e]/[0.04]" aria-hidden />}
    </section>
  );
}

/** The walkthrough's scene part (walk camera, tour camera, door leaves), inside the 3D view's canvas. */
function WalkInCanvas() {
  const { mod } = useLane('walk');
  const W = pick<ComponentType>(mod, ['WalkLayer']);
  return W ? <W /> : null;
}

/** The yard (lane D15) inside the 3D view's canvas: the lot, its neighbours, decks, paths, fences, plants. It reads
 *  the lot the studio came from by itself; with no lot it draws only what was designed in the yard. */
function SiteInCanvas() {
  const { mod } = useLane('site');
  const S = pick<ComponentType>(mod, ['SiteLayer']);
  return S ? <S /> : null;
}

/** Opened from a lot: the plan pane shows the cottage or the yard around it (the inspector follows). */
function YardSwitch({ yard }: { yard: boolean }) {
  return (
    <div className="absolute left-3 top-3 z-10 inline-flex rounded-xl bg-white/90 p-0.5 shadow-sm ring-1 ring-stone-200 backdrop-blur" role="radiogroup" aria-label="Plan of" data-design-ui data-yard-switch>
      {([false, true] as const).map((v) => (
        <button key={String(v)} type="button" role="radio" aria-checked={yard === v} onClick={() => useStudio.getState().set({ yard: v })} className={cx('tap inline-flex h-7 items-center rounded-lg px-2.5 text-caption font-semibold', yard === v ? 'bg-[#2b3a9e] text-white' : 'text-slate-600 hover:text-slate-900')}>
          {v ? 'Yard' : 'Cottage'}
        </button>
      ))}
    </div>
  );
}

/** The walkthrough's screen part (crosshair, hint, joystick, tour bar): it shows itself while walking or touring.
 *  Without the lane, Walk shows a "coming soon" card. */
function WalkDom() {
  const camera = useDesign((s) => s.camera);
  const { mod, state } = useLane('walk');
  const W = pick<ComponentType>(mod, ['WalkControls', 'WalkOverlay', 'WalkPanel']);
  if (W)
    return (
      <SafeArea title="Walkthrough" compact>
        <W />
      </SafeArea>
    );
  if (camera !== 'walk' || state === 'loading') return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center" data-design-ui>
      <div className="pointer-events-auto">
        <ComingSoon title="Walkthrough" note="Walk through at eye height with WASD, or play a tour and record it." compact />
      </div>
    </div>
  );
}

/** The bar between Plan and 3D: drag it, or focus it and use the arrow keys. */
function Divider({ root }: { root: React.RefObject<HTMLDivElement | null> }) {
  const split = useStudio((s) => s.split);
  const set = (v: number) => useStudio.getState().set({ split: Math.min(0.75, Math.max(0.25, v)) });
  const [drag, setDrag] = useState(false);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize plan and 3D"
      aria-valuemin={25}
      aria-valuemax={75}
      aria-valuenow={Math.round(split * 100)}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') (e.preventDefault(), set(split - 0.05));
        if (e.key === 'ArrowRight') (e.preventDefault(), set(split + 0.05));
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag(true);
      }}
      onPointerMove={(e) => {
        if (!drag || !root.current) return;
        const r = root.current.getBoundingClientRect();
        set((e.clientX - r.left) / r.width);
      }}
      onPointerUp={() => setDrag(false)}
      onDoubleClick={() => set(0.5)}
      title="Drag to resize · double-click to centre"
      className="group relative z-20 w-[7px] shrink-0 cursor-col-resize touch-none bg-[#f4f4f0] focus-visible:outline-none"
    >
      <span className={cx('absolute inset-y-0 left-[3px] w-px bg-stone-300 transition-colors group-hover:bg-[#2b3a9e]/60 group-focus-visible:bg-[#2b3a9e]', drag && 'bg-[#2b3a9e]')} />
      <span className={cx('absolute left-1/2 top-1/2 h-8 w-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-1 ring-stone-300 transition-colors group-hover:ring-[#2b3a9e]/60', drag && 'ring-[#2b3a9e]')} />
    </div>
  );
}

/** Ground / upper level, when the cottage has more than one. */
function LevelSwitch() {
  const stories = useDesign((s) => s.doc.footprint.stories);
  const level = useDesign((s) => s.level);
  if (stories === 1) return null;
  return (
    <div className="absolute right-3 top-3 z-10 inline-flex rounded-xl bg-white/90 p-0.5 shadow-sm ring-1 ring-stone-200 backdrop-blur" role="radiogroup" aria-label="Level" data-design-ui>
      {[0, 1].map((l) => (
        <button key={l} type="button" role="radio" aria-checked={level === l} onClick={() => useDesign.getState().setLevel(l)} className={cx('tap inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-caption font-semibold', level === l ? 'bg-[#2b3a9e] text-white' : 'text-slate-600 hover:text-slate-900')}>
          <Layers className="h-3.5 w-3.5" aria-hidden />
          {l === 0 ? 'Ground' : stories === 1.5 ? 'Loft' : 'Upper'}
        </button>
      ))}
    </div>
  );
}

const CAMS: { id: CameraMode; label: string; icon: typeof Box; hint: string }[] = [
  { id: 'axon', label: 'Axon', icon: Box, hint: 'Axonometric: the drawing view' },
  { id: 'orbit', label: 'Orbit', icon: Orbit, hint: 'Turn around freely' },
  { id: 'top', label: 'Top', icon: Square, hint: 'Straight down' },
  { id: 'walk', label: 'Walk', icon: Footprints, hint: 'Walk through at eye height' },
];

// backdrop-blur makes each pill its own stacking context, so a pill's tooltip (Tip, z 60 inside it) would draw under the
// next pill (the cut-away bar wrapping onto a second row): the hovered or focused pill comes up over its neighbours.
const PILL = 'relative inline-flex items-center rounded-xl bg-white/90 p-0.5 shadow-[0_4px_14px_-8px_rgba(15,23,42,0.35)] ring-1 ring-stone-200 backdrop-blur hover:z-20 focus-within:z-20';
const SEG = 'tap inline-flex h-7 items-center gap-1 rounded-lg px-2 text-caption font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[#2b3a9e]';

/** Over the 3D view: Blueprint / Photo, the camera, lifted callouts, the cut-away height. */
function ThreeControls() {
  const style = useDesign((s) => s.style);
  const camera = useDesign((s) => s.camera);
  const explode = useDesign((s) => s.explode);
  const cutaway = useDesign((s) => s.cutaway);
  const ceiling = useDesign((s) => s.doc.footprint.ceiling);
  const d = useDesign.getState();
  return (
    <div className="pointer-events-none absolute inset-x-2.5 top-2.5 z-10 flex flex-wrap items-start gap-1.5" data-design-ui role="toolbar" aria-label="3D view controls">
      <div className={cx(PILL, 'pointer-events-auto')} role="radiogroup" aria-label="Style">
        {(['blueprint', 'photo'] as const).map((s) => (
          <Tip key={s} label={s === 'blueprint' ? 'Blue line drawing' : 'Photoreal materials and light'}>
            <button type="button" role="radio" aria-checked={style === s} onClick={() => d.setStyle(s)} className={cx(SEG, style === s ? 'bg-[#2b3a9e] text-white' : 'text-slate-600 hover:text-slate-900')}>
              {s === 'blueprint' ? 'Blueprint' : 'Photo'}
            </button>
          </Tip>
        ))}
      </div>
      <div className={cx(PILL, 'pointer-events-auto')} role="radiogroup" aria-label="Camera">
        {CAMS.map((c) => (
          <Tip key={c.id} label={c.hint}>
            <button type="button" role="radio" aria-checked={camera === c.id} aria-label={c.label} onClick={() => d.setCamera(c.id)} className={cx(SEG, camera === c.id ? 'bg-stone-900 text-white' : 'text-slate-600 hover:text-slate-900')}>
              <c.icon className="h-3.5 w-3.5" aria-hidden />
              <span className="hidden @[640px]/pane:inline">{c.label}</span>
            </button>
          </Tip>
        ))}
      </div>
      {style === 'blueprint' && (
        <button type="button" aria-pressed={explode} onClick={() => d.setExplode(!explode)} title="Lift labelled pieces above the drawing with dashed leaders" className={cx(PILL, SEG, 'pointer-events-auto h-8 px-2.5', explode ? 'text-[#2b3a9e]' : 'text-slate-600')}>
          <Eye className="h-3.5 w-3.5" aria-hidden /> <span className="hidden @[520px]/pane:inline">Callouts</span><span className="sr-only @[520px]/pane:hidden">Callouts</span>
        </button>
      )}
      <label className={cx(PILL, 'pointer-events-auto h-8 gap-2 px-2.5 text-caption font-semibold text-slate-600')} title="Cut the walls down to see inside">
        <Scissors className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="hidden @[760px]/pane:inline">Cut-away</span>
        <input
          type="range"
          min={0.6}
          max={ceiling + 0.01}
          step={0.05}
          value={cutaway ?? ceiling + 0.01}
          aria-label="Cut-away height"
          aria-valuetext={cutaway === null ? 'Full walls' : `Walls cut at ${fmtFtIn(cutaway)}`}
          onChange={(e) => {
            const v = Number(e.target.value);
            d.setCutaway(v >= ceiling ? null : v);
          }}
          className="w-20 accent-[#2b3a9e] @[760px]/pane:w-[120px]"
        />
        <span className="w-10 text-right tabular-nums text-slate-500">{cutaway === null ? 'Full' : fmtFtIn(cutaway)}</span>
      </label>
    </div>
  );
}
