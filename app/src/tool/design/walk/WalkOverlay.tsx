// DOM layer over the 3D view while walking or touring: crosshair, the one-line hint, exit and tour buttons,
// the touch joystick (left) and the tour bar. Mount it anywhere inside the 3D view's pane: it portals itself to
// the nearest [data-design-pane] (the studio) or [data-walk-host] (the harness) and covers it; with neither, it
// covers its own positioned parent.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Clapperboard, LogOut } from 'lucide-react';
import { cx } from '../../../lib/cx';
import { GLASS } from '../../../components/primitives';
import { useDesign } from '../store';
import { exitWalk, startTour } from './actions';
import { TourBar } from './Tour';
import { joy, useWalk } from './walkStore';

const INK = '#2b3a9e';

export function WalkOverlay() {
  const camera = useDesign((s) => s.camera);
  const view = useDesign((s) => s.view);
  const tourOn = useWalk((s) => s.tourOn);
  const anchor = useRef<HTMLSpanElement>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = anchor.current;
    setHost((el?.closest('[data-design-pane="3d"]') ?? el?.closest('[data-design-pane]') ?? el?.closest('[data-walk-host]') ?? null) as HTMLElement | null);
  }, []);
  const on = view !== 'plan' && (camera === 'walk' || tourOn);
  const layer = on ? (
    <div className="pointer-events-none absolute inset-0 z-20 select-none" data-walk-overlay>
      {tourOn ? (
        <div className="absolute inset-x-0 bottom-3 flex justify-center">
          <TourBar />
        </div>
      ) : (
        <WalkHud />
      )}
    </div>
  ) : null;
  return (
    <>
      <span ref={anchor} hidden />
      {layer && (host ? createPortal(layer, host) : layer)}
    </>
  );
}

function WalkHud() {
  const locked = useWalk((s) => s.locked);
  const touch = useWalk((s) => s.touch);
  const aim = useWalk((s) => s.aimDoor);
  const level = useWalk((s) => s.level);
  const stories = useDesign((s) => s.doc.footprint.stories);
  const style = useDesign((s) => s.style);
  const err = useWalk((s) => s.error);
  const [coarse] = useState(() => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches);
  const touchUi = touch || coarse;
  // the hint fades after a while of walking; it comes back while a door is under the crosshair
  const [fresh, setFresh] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setFresh(false), 7000);
    return () => clearTimeout(id);
  }, []);
  const aimOpen = useWalk((s) => (aim ? (s.doorTarget[aim] ?? 0) > 0.5 : false));
  const hint = aim
    ? `${touchUi ? 'Tap' : locked ? 'Click or press E' : 'Click or press E'} to ${aimOpen ? 'close' : 'open'} the door`
    : touchUi
      ? 'Stick to walk · drag to look · tap a door to open it'
      : locked
        ? 'WASD to walk · mouse to look · Shift to run · E for doors · Esc to exit'
        : 'WASD to walk · drag to look · Esc to exit · click to capture the mouse';
  const ink = style === 'blueprint' ? INK : '#ffffff';

  return (
    <>
      {/* crosshair */}
      {!touchUi && (
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" aria-hidden>
          <div
            className={cx('rounded-full transition-all duration-150', aim ? 'h-5 w-5 border-2' : 'h-2.5 w-2.5 border-[1.5px]')}
            style={{ borderColor: ink, boxShadow: style === 'photo' ? '0 0 0 1px rgba(15,23,42,.35)' : undefined }}
          />
        </div>
      )}

      {/* bottom row: hint in the middle, level + tour + exit on the right */}
      <div className="absolute inset-x-3 bottom-3 flex items-end justify-end gap-2">
        <div className="flex min-w-0 flex-1 justify-center" aria-live="polite">
          <div className={cx('max-w-full truncate rounded-full px-3.5 py-1.5 text-caption font-medium text-slate-700 transition-opacity duration-500 motion-reduce:transition-none', GLASS, fresh || aim || err ? 'opacity-100' : 'opacity-0')}>
            {err ?? hint}
          </div>
        </div>
        <div className="pointer-events-auto flex shrink-0 items-center gap-2">
          {stories > 1 && <span className={cx('rounded-lg px-2 py-1.5 text-caption font-semibold text-slate-700', GLASS)}>Level {level + 1}</span>}
          <button type="button" onClick={() => startTour()} title="Fly through every room; record it as a video" className={cx('tap inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-caption font-semibold text-slate-800 hover:bg-white/90 focus-visible:outline-2 focus-visible:outline-violet-500', GLASS)}>
            <Clapperboard className="h-3.5 w-3.5" aria-hidden /> Tour
          </button>
          <button type="button" onClick={() => exitWalk()} title="Back to the drawing (Esc)" className={cx('tap inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-caption font-semibold text-slate-800 hover:bg-white/90 focus-visible:outline-2 focus-visible:outline-violet-500', GLASS)}>
            <LogOut className="h-3.5 w-3.5" aria-hidden /> Exit walk
          </button>
        </div>
      </div>

      {touchUi && <Joystick />}
    </>
  );
}

/** Virtual stick, bottom left: writes `joy` (x right, y down, length ≤ 1) for WalkControls to read every frame. */
function Joystick() {
  const R = 46;
  const base = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const id = useRef<number | null>(null);
  const upd = (e: React.PointerEvent) => {
    const r = base.current!.getBoundingClientRect();
    let dx = e.clientX - (r.left + r.width / 2);
    let dy = e.clientY - (r.top + r.height / 2);
    const L = Math.hypot(dx, dy);
    if (L > R) {
      dx *= R / L;
      dy *= R / L;
    }
    joy.x = dx / R;
    joy.y = dy / R;
    setKnob({ x: dx, y: dy });
  };
  const end = (e: React.PointerEvent) => {
    if (e.pointerId !== id.current) return;
    id.current = null;
    joy.x = joy.y = 0;
    setKnob({ x: 0, y: 0 });
  };
  useEffect(
    () => () => {
      joy.x = joy.y = 0;
    },
    [],
  );
  return (
    <div
      ref={base}
      role="application"
      aria-label="Walk joystick"
      className={cx('pointer-events-auto absolute bottom-16 left-5 grid h-[120px] w-[120px] touch-none place-items-center rounded-full', GLASS)}
      onPointerDown={(e) => {
        e.preventDefault();
        id.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        useWalk.setState({ touch: true });
        upd(e);
      }}
      onPointerMove={(e) => e.pointerId === id.current && upd(e)}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div className="h-12 w-12 rounded-full shadow-md ring-2 ring-white/80" style={{ background: INK, transform: `translate(${knob.x}px, ${knob.y}px)` }} />
    </div>
  );
}
