// The full-screen 3D view of the tested lot, opened from the site view's Expand button (store renderOpen).
// Live: the three.js scene (LiveScene, its own chunk) on the aerial photo and the ground, the cottage from the tested
// rectangle; drag to turn, scroll to zoom, a sun slider by date and hour. Rendered: the Blender still, when one has
// been made for the lot, full-bleed with zoom and pan. Esc or the close button closes it and the focus goes back to
// the Expand button; Tab stays inside while it is open. Phones get no live 3D: the still if there is one, else nothing.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Box, ImageIcon, RotateCcw, Sun, X } from 'lucide-react';
import { cx } from '../../lib/cx';
import { GLASS, GlassButton, Segmented } from '../../components/primitives';
import { useTool } from '../store';
import { useMode } from '../layout';
import { SITE_FIT, SITE_MISS } from '../siteLayers';
import type { LotRecord } from '../../lib/lot/types';
import type { LotResult } from '../test/useLotResult';
import { localInstant, sunDir, sunOfDir, sunPosition, sunStrength } from './sun';
import { useStill } from './still';
import { loadView } from './view';
import type { LiveStatus } from './LiveScene';

const LiveScene = lazy(() => import('./LiveScene'));

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Today in New York as YYYY-MM-DD. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const clock = (h: number) => {
  const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
  const am = hh < 12;
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${am ? 'am' : 'pm'}`;
};
const compass = (az: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(az / 45) % 8];

/** Lon, lat of the middle of the lot (for the sun). */
function lotCentre(record: LotRecord): [number, number] {
  const g = record.lot.polygon;
  const pts = (g.type === 'Polygon' ? g.coordinates[0] : g.coordinates.flatMap((p) => p[0])) as number[][];
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

export default function RenderOverlay({ record, r }: { record: LotRecord; r: LotResult }) {
  const setOpen = useTool((s) => s.setRenderOpen);
  const mode = useMode();
  const phone = mode === 'phone';
  const small = mode !== 'desktop' || (typeof window !== 'undefined' && window.innerWidth * (window.devicePixelRatio || 1) < 1800);
  const still = useStill(record.lot.id);
  const [tab, setTab] = useState<'live' | 'still'>('live');
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(typeof document !== 'undefined' ? document.activeElement : null);
  const close = useCallback(() => setOpen(false), [setOpen]);

  // Focus: into the dialog on open, back to the Expand button on close.
  useEffect(() => {
    const prev = opener.current;
    root.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    const body = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = body;
      // After the overlay has left the page (and anything else reacting to the same key has run).
      const restore = () => {
        // (Not when the overlay is only being remounted, as React's strict mode does in development.)
        if (useTool.getState().renderOpen) return;
        const back = prev instanceof HTMLElement && prev.isConnected ? prev : document.querySelector<HTMLElement>('[aria-label="Open full-screen 3D"]');
        back?.focus({ preventScroll: true });
      };
      restore();
      requestAnimationFrame(restore);
    };
  }, []);

  // Esc closes; Tab cycles inside.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // The overlay is modal: Esc is its own, not the page's underneath.
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key !== 'Tab' || !root.current) return;
      const els = [...root.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!els.length) return;
      const first = els[0], last = els[els.length - 1];
      if (e.shiftKey && (document.activeElement === first || !root.current.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !root.current.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close]);

  // Phones: the still or nothing.
  useEffect(() => {
    if (phone && still === null) close();
  }, [phone, still, close]);
  useEffect(() => {
    if (!still && tab === 'still') setTab('live');
  }, [still, tab]);

  // Sun: view.json's (as the still) until the slider is moved.
  const [sunSet, setSunSet] = useState<{ date: string; hour: number } | null>(null);
  const [viewSun, setViewSun] = useState<{ az: number; el: number } | null>(null);
  useEffect(() => {
    let alive = true;
    void loadView().then((v) => {
      if (!alive) return;
      const s = sunOfDir(v.sun.dir);
      setViewSun({ az: s.azimuthDeg, el: s.elevationDeg });
    });
    return () => void (alive = false);
  }, []);
  const centre = useMemo(() => lotCentre(record), [record]);
  const sunNow = useMemo(() => (sunSet ? sunPosition(localInstant(sunSet.date, sunSet.hour), centre[0], centre[1]) : null), [sunSet, centre]);
  const sun = useMemo(() => (sunNow ? { dir: sunDir({ ...sunNow, elevationDeg: Math.max(sunNow.elevationDeg, 0.5) }), intensity: 4 * sunStrength(sunNow.elevationDeg) } : null), [sunNow]);

  const [reset, setReset] = useState(0);
  const [status, setStatus] = useState<LiveStatus | null>(null);
  const unit = r.site.unit;
  const cottage = r.unit.type === 'detached_new' && !!unit;
  const dims = cottage ? `${r.unit.width} × ${r.unit.depth} ft · ${r.unit.stories} ${r.unit.stories === 2 ? 'stories' : 'story'} · ${Math.round(unit!.heightFt * 10) / 10} ft to the ridge` : null;
  const address = record.lot.address ?? record.lot.id;

  const content = (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={`Full-screen 3D view of ${address}`}
      data-render-overlay
      className={cx('fixed inset-0 z-[2000] overflow-hidden bg-[#d9dcd8] text-slate-900', !reducedMotion() && 'animate-[bh-fade_180ms_ease-out]')}
    >
      <style>{'@keyframes bh-fade{from{opacity:0}to{opacity:1}}'}</style>
      {tab === 'live' && !phone ? (
        <div className="absolute inset-0" data-render-live>
          <Suspense fallback={<Loading>Loading the 3D view</Loading>}>
            <LiveScene record={record} unit={cottage ? unit : null} sun={sun} reset={reset} small={small} onStatus={setStatus} />
          </Suspense>
          {status && !status.photo && <Loading>Loading the aerial photo</Loading>}
        </div>
      ) : still ? (
        <StillView url={still} alt={`Rendered view of ${address}`} />
      ) : null}

      {/* Top bar: what this is, Live / Rendered, close. */}
      <div className="pointer-events-none absolute inset-x-3 top-3 flex items-start justify-between gap-3">
        <div className={cx('pointer-events-auto max-w-[min(520px,60vw)] rounded-2xl px-3.5 py-2.5', GLASS)}>
          <div className="truncate text-small font-semibold text-slate-900">{address}</div>
          {dims && <div className="mt-0.5 text-caption tabular-nums text-slate-600">{dims}</div>}
        </div>
        <div className="pointer-events-auto flex items-center gap-2">
          {still && !phone && (
            <div className={cx('rounded-xl', GLASS)}>
              <Segmented<'live' | 'still'>
                label="3D view"
                value={tab}
                onChange={setTab}
                className="bg-transparent ring-0"
                options={[
                  { value: 'live', label: <span className="inline-flex items-center gap-1.5"><Box className="h-3.5 w-3.5" />Live</span> },
                  { value: 'still', label: <span className="inline-flex items-center gap-1.5"><ImageIcon className="h-3.5 w-3.5" />Rendered</span> },
                ]}
              />
            </div>
          )}
          <GlassButton data-autofocus onClick={close} aria-label="Close full-screen 3D" title="Close (Esc)" className="h-10 w-10">
            <X className="h-5 w-5" />
          </GlassButton>
        </div>
      </div>

      {/* Fit badge. */}
      {cottage && tab === 'live' && (
        <div className={cx('pointer-events-none absolute left-3 top-[84px] inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-caption font-semibold text-slate-800', GLASS)}>
          <span className="h-2 w-2 rounded-full" style={{ background: unit!.fits ? SITE_FIT : SITE_MISS }} />
          {unit!.fits ? 'Fits here' : 'Does not fit here'}
        </div>
      )}

      {/* Bottom: sun and view controls, credits. */}
      {tab === 'live' && !phone && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 flex flex-wrap items-end justify-between gap-3">
          <div className={cx('pointer-events-auto flex flex-wrap items-center gap-3 rounded-2xl px-3.5 py-2.5', GLASS)}>
            <Sun className="h-4 w-4 shrink-0 text-amber-600" aria-hidden />
            <label className="flex items-center gap-2 text-caption font-semibold text-slate-700">
              <span className="sr-only">Date</span>
              <input
                type="date"
                value={sunSet?.date ?? today()}
                onChange={(e) => e.target.value && setSunSet({ date: e.target.value, hour: sunSet?.hour ?? 15 })}
                className="tap rounded-lg bg-white/80 px-2 py-1 text-caption text-slate-800 ring-1 ring-stone-200 focus-visible:outline-2 focus-visible:outline-violet-500"
              />
            </label>
            <label className="flex items-center gap-2 text-caption font-semibold text-slate-700">
              <span className="sr-only">Time of day</span>
              <input
                type="range"
                min={5}
                max={21}
                step={0.25}
                value={sunSet?.hour ?? 15}
                onChange={(e) => setSunSet({ date: sunSet?.date ?? today(), hour: Number(e.target.value) })}
                aria-valuetext={sunSet ? clock(sunSet.hour) : 'Default light'}
                className="w-[min(260px,34vw)] accent-amber-500"
              />
            </label>
            <span className="min-w-[150px] text-caption tabular-nums text-slate-700" aria-live="polite">
              {sunSet && sunNow
                ? sunNow.elevationDeg > 0
                  ? `${clock(sunSet.hour)} · sun ${compass(sunNow.azimuthDeg)}, ${Math.round(sunNow.elevationDeg)}° up`
                  : `${clock(sunSet.hour)} · sun down`
                : viewSun
                  ? `Default light · sun ${compass(viewSun.az)}, ${Math.round(viewSun.el)}° up`
                  : 'Default light'}
            </span>
            {sunSet && (
              <button type="button" onClick={() => setSunSet(null)} className="tap rounded-lg px-2 py-1 text-caption font-semibold text-violet-700 hover:bg-white/70 focus-visible:outline-2 focus-visible:outline-violet-500">
                Default light
              </button>
            )}
          </div>
          <div className="pointer-events-auto flex items-center gap-2">
            <button type="button" onClick={() => setReset((n) => n + 1)} className={cx('tap inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-caption font-semibold text-slate-800 hover:bg-white/80 focus-visible:outline-2 focus-visible:outline-violet-500', GLASS)} aria-label="Reset the view" title="Back to the default view">
              <RotateCcw className="h-4 w-4" /> Reset view
            </button>
          </div>
        </div>
      )}
      {tab === 'live' && !phone && (
        <div className="pointer-events-none absolute bottom-[68px] right-3 text-right text-[11px] leading-tight text-white/90 [text-shadow:0_1px_2px_rgba(0,0,0,0.55)]">
          {(status?.credits.length ? status.credits : ['Aerial PEMA via PASDA']).join(' · ')}
          <div className="opacity-80">Drag to turn · right-drag to move · scroll to zoom</div>
        </div>
      )}
    </div>
  );
  if (phone && !still) return null;
  return createPortal(content, document.body);
}

function Loading({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center" role="status">
      <span className={cx('rounded-full px-3 py-1.5 text-caption font-semibold text-slate-700', GLASS)}>{children}</span>
    </div>
  );
}

/** The still, full-bleed: scroll or pinch to zoom around the pointer, drag to pan, double-click to fit. */
function StillView({ url, alt }: { url: string; alt: string }) {
  const [t, setT] = useState({ k: 1, x: 0, y: 0 });
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left - r.width / 2, py = e.clientY - r.top - r.height / 2;
      setT((s) => {
        const k = Math.min(6, Math.max(1, s.k * Math.exp(-e.deltaY * 0.0015)));
        const f = k / s.k;
        const x = k === 1 ? 0 : px - (px - s.x) * f, y = k === 1 ? 0 : py - (py - s.y) * f;
        return { k, x, y };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  return (
    <div
      ref={box}
      className="absolute inset-0 cursor-grab touch-none bg-[#1c1f22] active:cursor-grabbing"
      onPointerDown={(e) => {
        (e.target as Element).setPointerCapture?.(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, tx: t.x, ty: t.y };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d && t.k > 1) setT((s) => ({ ...s, x: d.tx + e.clientX - d.x, y: d.ty + e.clientY - d.y }));
      }}
      onPointerUp={() => void (drag.current = null)}
      onDoubleClick={() => setT({ k: 1, x: 0, y: 0 })}
    >
      <img src={url} alt={alt} draggable={false} className="absolute inset-0 h-full w-full select-none object-cover" style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${t.k})`, transformOrigin: 'center' }} />
    </div>
  );
}
