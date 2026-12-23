// The full-screen 3D view of the tested lot, opened from the site view's Expand button (store renderOpen).
// Live: the three.js scene (LiveScene, its own chunk) on the aerial photo and the ground, the cottage from the tested
// rectangle; drag to turn, scroll to zoom, a sun slider by date and hour. Rendered: the Blender still, when one has
// been made for the lot, full-bleed with zoom and pan. Esc or the close button closes it and the focus goes back to
// the Expand button; Tab stays inside while it is open. Phones get no live 3D: the still if there is one, else nothing.
// Opening flies the camera in from a high, wide view (not with reduced motion; any input stops it). Measurements
// (M) draws the unit's sides, ridge and its distances to the nearest lot line and the house, the numbers of the
// panel's checks (unitMeasures). Save image (S) downloads the view, larger, with a caption strip. R resets the view,
// T switches Live / Rendered, ? lists the keys. Photoreal (P) traces the live view's light in the browser while the
// camera rests (photoreal.ts): soft shadows, skylight and bounced light in the surfaces' own colours, for any lot,
// with no server.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Box, Download, Globe2, ImageIcon, Keyboard, Loader2, RotateCcw, Ruler, Sparkles, Sun, X } from 'lucide-react';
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
import type { LiveApi, LiveStatus } from './LiveScene';
import type { PhotorealState } from './PhotorealPass';
import { googleKey } from './realFrame';
import { unitMeasures, type MeasuredGap } from '../../lib/lot/verdict';
import { gapText, lineWord, sideText } from './measure';
import { captioned, downloadPng, fileNameOf, loadImage, type Caption } from './saveImage';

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
/** "2026-12-15" -> "Dec 15, 2026". */
const dayText = (d: string) => {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};
/** The stills' sources (the Blender render uses the same photo, ground and trees as the live view). */
const STILL_CREDITS = ['Aerial PEMA via PASDA', 'Ground USGS 3DEP', 'Trees approx. from land cover', 'Rendered in Blender Cycles'];
const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName));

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
  const ridgeFt = unit ? Math.round(unit.heightFt * 10) / 10 : null;
  // The lot's saved studio design stands in for the tested box (designSite.ts): its own size.
  const des = unit?.design;
  const ftR = (m: number) => Math.round(m / 0.3048);
  const dims = cottage
    ? des
      ? `Your design · ${ftR(Math.max(des.w, des.d))} × ${ftR(Math.min(des.w, des.d))} ft · ${des.stories} ${des.stories === 1 ? 'story' : 'stories'} · ${ridgeFt} ft ridge`
      : `${r.unit.width} × ${r.unit.depth} ft · ${r.unit.stories} ${r.unit.stories === 2 ? 'stories' : 'story'} · ${ridgeFt} ft ridge`
    : null;
  const address = record.lot.address ?? record.lot.id;
  const live = tab === 'live' && !phone;
  const flyIn = useMemo(() => !reducedMotion(), []);

  // The light, in words (the sun line and the saved image's caption).
  const sunWords = sunSet && sunNow
    ? sunNow.elevationDeg > 0
      ? `${clock(sunSet.hour)} · sun ${compass(sunNow.azimuthDeg)}, ${Math.round(sunNow.elevationDeg)}° up`
      : `${clock(sunSet.hour)} · sun down`
    : viewSun
      ? `Default light · sun ${compass(viewSun.az)}, ${Math.round(viewSun.el)}° up`
      : 'Default light';
  const lightCaption = sunSet ? `${dayText(sunSet.date)} · ${sunWords}` : sunWords;

  // Measurements: the panel's own distances for the unit as tested.
  const [measureOn, setMeasureOn] = useState(false);
  const canMeasure = cottage && live;
  const measures = useMemo(() => (measureOn && cottage ? unitMeasures(record, r.input) : null), [measureOn, cottage, record, r.input]);
  const measure = useMemo(() => (measures && ridgeFt !== null ? { m: measures, ridgeFt } : null), [measures, ridgeFt]);

  // Photoreal: the live view's light, traced in the browser while the camera rests.
  const [photoreal, setPhotoreal] = useState(false);
  const [traced, setTraced] = useState<PhotorealState>({ phase: 'off', progress: 0 });
  useEffect(() => {
    if (traced.phase !== 'unsupported') return;
    setPhotoreal(false);
    setNote('This browser cannot trace light. The live view stays.');
  }, [traced.phase]);
  useEffect(() => {
    if (!photoreal || !live) setTraced({ phase: 'off', progress: 0 });
  }, [photoreal, live]);

  // Real surroundings: Google's 3D mesh round the cottage, only in a build with a key (realFrame.ts). It has its
  // own photographed light, so it and Photoreal are one or the other.
  const canReal = useMemo(() => !!googleKey(), []);
  const [real, setReal] = useState(false);
  const toggleReal = useCallback(() => {
    setReal((v) => !v);
    setPhotoreal(false);
  }, []);
  const realFail = useCallback(() => {
    setReal(false);
    setNote('The real surroundings could not be loaded. The live view stays.');
  }, []);
  const togglePhotoreal = useCallback(() => {
    setPhotoreal((v) => !v);
    setReal(false);
  }, []);

  // Save image.
  const api = useRef<LiveApi | null>(null);
  const onApi = useCallback((a: LiveApi | null) => void (api.current = a), []);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const canSave = tab === 'still' ? !!still : live && !!status?.photo;
  const save = useCallback(async () => {
    if (saving || !canSave) return;
    setSaving(true);
    setNote(null);
    const name = fileNameOf(address);
    try {
      const base: Omit<Caption, 'credits' | 'light'> = { title: address, dims };
      let out: HTMLCanvasElement;
      if (tab === 'still' && still) {
        const img = await loadImage(still);
        out = captioned(img, img.naturalWidth, img.naturalHeight, { ...base, light: sunWords.startsWith('Default') ? sunWords : 'Default light', credits: STILL_CREDITS });
      } else {
        if (!api.current) throw new Error('the 3D view is not ready');
        // Let the button's busy state paint first.
        await new Promise((res) => requestAnimationFrame(() => res(null)));
        const shot = api.current.capture(Math.max(2 * window.innerWidth, 2400));
        const credits = status?.credits.length ? status.credits : ['Aerial PEMA via PASDA'];
        out = captioned(shot, shot.width, shot.height, { ...base, light: lightCaption, credits: photoreal && traced.phase !== 'off' ? [...credits, 'Light path traced in the browser'] : credits });
      }
      await downloadPng(out, name);
      setNote(`Saved ${name}`);
    } catch {
      setNote('The image could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  }, [saving, canSave, address, dims, tab, still, sunWords, lightCaption, status, photoreal, traced.phase]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 3200);
    return () => clearTimeout(t);
  }, [note]);

  // Keys: Esc closes (the key list first, when open); Tab cycles inside; R, M, S, T and ? as listed.
  const [help, setHelp] = useState(false);
  const keys = useRef({ close, help, live, canMeasure, still, phone, save });
  keys.current = { close, help, live, canMeasure, still, phone, save };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      if (e.key === 'Escape') {
        // The overlay is modal: Esc is its own, not the page's underneath.
        e.preventDefault();
        e.stopPropagation();
        if (k.help) setHelp(false);
        else k.close();
        return;
      }
      if (e.key === 'Tab' && root.current) {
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
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      const key = e.key.toLowerCase();
      const act: Record<string, (() => void) | null> = {
        r: k.live ? () => setReset((n) => n + 1) : null,
        m: k.canMeasure ? () => setMeasureOn((v) => !v) : null,
        p: k.live ? togglePhotoreal : null,
        g: k.live && canReal ? toggleReal : null,
        s: () => void k.save(),
        t: k.still && !k.phone ? () => setTab((t) => (t === 'live' ? 'still' : 'live')) : null,
        '?': () => setHelp((h) => !h),
      };
      const fn = act[key];
      if (!fn) return;
      e.preventDefault();
      e.stopPropagation();
      fn();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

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
      {live ? (
        <div className="absolute inset-0" data-render-live>
          <Suspense fallback={<Shimmer loading>Loading the 3D view</Shimmer>}>
            <LiveScene record={record} unit={cottage ? unit : null} sun={sun} reset={reset} small={small} onStatus={setStatus} measure={measure} flyIn={flyIn} onApi={onApi} photoreal={photoreal} onPhotoreal={setTraced} real={real} onRealFail={realFail} />
          </Suspense>
          <Shimmer loading={!status?.photo}>{status ? 'Loading the aerial photo' : 'Loading the 3D view'}</Shimmer>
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
      {cottage && live && (
        <div className="pointer-events-none absolute left-3 top-[84px] flex flex-col items-start gap-2">
          <div className={cx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-caption font-semibold text-slate-800', GLASS)}>
            <span className="h-2 w-2 rounded-full" style={{ background: unit!.fits ? SITE_FIT : SITE_MISS }} />
            {des ? (unit!.fits ? 'Your design fits here' : 'Your design does not fit here') : unit!.fits ? 'Fits here' : 'Does not fit here'}
          </div>
          {measureOn && <MeasureCard m={measures} width={des ? ftR(Math.min(des.w, des.d)) : r.unit.width} depth={des ? ftR(Math.max(des.w, des.d)) : r.unit.depth} ridgeFt={ridgeFt} />}
        </div>
      )}

      {/* Bottom: sun and view controls, credits. */}
      {live && (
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
              {sunWords}
            </span>
            {sunSet && (
              <button type="button" onClick={() => setSunSet(null)} className="tap rounded-lg px-2 py-1 text-caption font-semibold text-violet-700 hover:bg-white/70 focus-visible:outline-2 focus-visible:outline-violet-500">
                Default light
              </button>
            )}
          </div>
          <ViewTools
            live
            canMeasure={canMeasure}
            photoreal={photoreal}
            traced={traced}
            onPhotoreal={togglePhotoreal}
            real={real}
            onReal={canReal ? toggleReal : undefined}
            measureOn={measureOn}
            onMeasure={() => setMeasureOn((v) => !v)}
            onReset={() => setReset((n) => n + 1)}
            onSave={() => void save()}
            saving={saving}
            canSave={canSave}
            help={help}
            setHelp={setHelp}
            hasStill={!!still && !phone}
          />
        </div>
      )}
      {tab === 'still' && still && (
        <div className="pointer-events-none absolute bottom-3 right-3">
          <ViewTools live={false} onSave={() => void save()} saving={saving} canSave={canSave} help={help} setHelp={setHelp} hasStill={!phone} />
        </div>
      )}
      <div aria-live="polite" className="pointer-events-none absolute inset-x-0 top-[76px] flex justify-center">
        {note && <span className={cx('rounded-full px-3 py-1.5 text-caption font-semibold text-slate-800', GLASS, !reducedMotion() && 'animate-[bh-fade_180ms_ease-out]')}>{note}</span>}
      </div>
      {live && (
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

/** While the ground tiles load: a soft sky-to-ground wash with a slow sheen and a note; it fades out once they are
 *  in (no blank flash). Still with reduced motion. */
function Shimmer({ loading, children }: { loading: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(loading);
  useEffect(() => {
    if (loading) return setShown(true);
    const t = setTimeout(() => setShown(false), 520);
    return () => clearTimeout(t);
  }, [loading]);
  if (!shown) return null;
  const still = reducedMotion();
  return (
    <div className={cx('pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-500 ease-out', loading ? 'opacity-100' : 'opacity-0')} aria-hidden={!loading}>
      <style>{'@keyframes bh-sheen{from{transform:translateX(-100%)}to{transform:translateX(100%)}}'}</style>
      {/* A still wash (a moving full-screen layer is costly where the browser draws without a GPU); the sheen runs
          only across the note. */}
      <div className="absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_35%,#dde3e8_0%,#d3d8d6_55%,#c9c7bf_100%)]" />
      {loading && (
        <div className="absolute inset-0 grid place-items-center" role="status">
          <span className="relative inline-flex items-center gap-2 overflow-hidden rounded-full bg-white/90 px-3.5 py-1.5 text-caption font-semibold text-slate-700 shadow-[0_6px_18px_-6px_rgba(15,23,42,0.35)] ring-1 ring-white/60">
            {!still && <span aria-hidden className="absolute inset-0 animate-[bh-sheen_1.6s_ease-in-out_infinite] bg-[linear-gradient(100deg,transparent_20%,rgba(255,255,255,0.75)_50%,transparent_80%)]" />}
            <Loader2 className={cx('relative h-3.5 w-3.5 text-slate-500', !still && 'animate-spin')} aria-hidden />
            <span className="relative">{children}</span>
          </span>
        </div>
      )}
    </div>
  );
}

const TOOL = cx('tap inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-caption font-semibold text-slate-800 transition-colors hover:bg-white/85 focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-45', GLASS);

/** The view's tools: measurements, save, reset and the key list. */
function ViewTools(p: { live: boolean; real?: boolean; onReal?: () => void; photoreal?: boolean; traced?: PhotorealState; onPhotoreal?: () => void; canMeasure?: boolean; measureOn?: boolean; onMeasure?: () => void; onReset?: () => void; onSave: () => void; saving: boolean; canSave: boolean; help: boolean; setHelp: (v: boolean) => void; hasStill: boolean }) {
  return (
    <div className="pointer-events-auto relative flex items-center gap-2">
      {p.live && p.onReal && (
        <button
          type="button"
          onClick={p.onReal}
          aria-label="Real surroundings"
          aria-pressed={!!p.real}
          title="The real street in 3D, from Google (G)"
          data-real-toggle
          className={cx(TOOL, p.real && 'bg-slate-900/85 text-white ring-slate-900/20 hover:bg-slate-900')}
        >
          <Globe2 className="h-4 w-4" aria-hidden />
          Real 3D
        </button>
      )}
      {p.live && p.onPhotoreal && (
        <button
          type="button"
          onClick={p.onPhotoreal}
          aria-label="Photoreal light"
          aria-pressed={!!p.photoreal}
          title="Photoreal light, traced in your browser while the view rests (P)"
          data-photoreal-toggle
          className={cx(TOOL, p.photoreal && 'bg-slate-900/85 text-white ring-slate-900/20 hover:bg-slate-900')}
        >
          {p.photoreal && p.traced?.phase === 'loading' ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Sparkles className="h-4 w-4" aria-hidden />}
          Photoreal
          {p.photoreal && p.traced && (p.traced.phase === 'tracing' || p.traced.phase === 'done') && (
            <span className="tabular-nums opacity-80" aria-live="off">
              {p.traced.phase === 'done' ? '100%' : `${Math.round(p.traced.progress * 100)}%`}
            </span>
          )}
        </button>
      )}
      {p.live && p.canMeasure && (
        <button type="button" onClick={p.onMeasure} aria-label="Show measurements" aria-pressed={!!p.measureOn} title="Measurements (M)" className={cx(TOOL, p.measureOn && 'bg-slate-900/85 text-white ring-slate-900/20 hover:bg-slate-900')}>
          <Ruler className="h-4 w-4" aria-hidden /> Measure
        </button>
      )}
      <button type="button" onClick={p.onSave} disabled={!p.canSave || p.saving} aria-label="Save image" title="Save image (S)" aria-busy={p.saving} className={TOOL}>
        {p.saving ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />} Save
      </button>
      {p.live && (
        <button type="button" onClick={p.onReset} className={TOOL} aria-label="Reset the view" title="Back to the default view (R)">
          <RotateCcw className="h-4 w-4" aria-hidden /> Reset view
        </button>
      )}
      <button type="button" onClick={() => p.setHelp(!p.help)} aria-label="Keyboard shortcuts" aria-expanded={p.help} aria-controls="bh-render-keys" title="Keyboard shortcuts (?)" className={cx(TOOL, 'w-10 justify-center px-0')}>
        <Keyboard className="h-4 w-4" aria-hidden />
      </button>
      {p.help && (
        <div id="bh-render-keys" role="dialog" aria-label="Keyboard shortcuts" className={cx('absolute bottom-12 right-0 w-60 rounded-2xl p-3 text-caption text-slate-700', GLASS, !reducedMotion() && 'animate-[bh-fade_140ms_ease-out]')}>
          <div className="mb-1.5 font-semibold text-slate-900">Keyboard shortcuts</div>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5">
            {[
              ['R', 'Reset the view', p.live],
              ['M', 'Measurements on or off', p.live && p.canMeasure],
              ['P', 'Photoreal light on or off', p.live],
              ['G', 'Real surroundings on or off', p.live && !!p.onReal],
              ['S', 'Save image', true],
              ['T', 'Live or Rendered', p.hasStill],
              ['Esc', 'Close', true],
            ]
              .filter((x) => x[2])
              .map(([k, t]) => (
                <div key={k as string} className="contents">
                  <dt><kbd className="inline-grid min-w-[22px] place-items-center rounded-md bg-white/90 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-slate-800 ring-1 ring-stone-300/80">{k}</kbd></dt>
                  <dd>{t}</dd>
                </div>
              ))}
          </dl>
          {p.live && <p className="mt-2 text-[11px] leading-snug text-slate-500">Drag to turn, right-drag to move, scroll to zoom.</p>}
        </div>
      )}
    </div>
  );
}

/** The measurements in words, next to the drawing: the same numbers as the panel's checks. */
function MeasureCard({ m, width, depth, ridgeFt }: { m: ReturnType<typeof unitMeasures>; width: number; depth: number; ridgeFt: number | null }) {
  const gap = (g: MeasuredGap | null | undefined, none: string) => (!g ? none : g.dist === 0 ? 'touching' : gapText(g.dist));
  const rows: [string, string][] = [
    ['Cottage', `${sideText(width)} × ${sideText(depth)}`.replace(' ft ×', ' ×')],
    ['Ridge', ridgeFt !== null ? sideText(ridgeFt) : 'unknown'],
  ];
  if (m) {
    rows.push([m.lotLine ? `Nearest ${lineWord(m.lotLine)}` : 'Nearest lot line', gap(m.lotLine, 'not measured')]);
    if (m.setback) rows.push([`${lineWord(m.setback)[0].toUpperCase()}${lineWord(m.setback).slice(1)} (setback check)`, gap(m.setback, '')]);
    rows.push(['Main house', gap(m.house, 'no outline on file')]);
  }
  return (
    <div className={cx('w-[236px] rounded-2xl px-3 py-2.5 text-caption text-slate-700', GLASS, !reducedMotion() && 'animate-[bh-fade_160ms_ease-out]')} data-measurements>
      <div className="mb-1 font-semibold text-slate-900">Measurements</div>
      {m ? (
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 tabular-nums">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="truncate">{k}</dt>
              <dd className="text-right font-semibold text-slate-900">{v}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p>There is no spot to measure from.</p>
      )}
      <p className="mt-1.5 text-[11px] leading-snug text-slate-500">Wall to line, as the panel&rsquo;s rule checks measure. Lot lines come from the county parcel map, so they are approximate.</p>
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
