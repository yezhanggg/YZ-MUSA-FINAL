// Plan image import: drop a floor plan picture or PDF -> the design assistant traces walls, doors, windows and rooms
// -> the cleaned trace is drawn over the picture -> check the scale on a wall you know ("this wall is __ ft") ->
// Use this plan (one undo step). Standalone: the shell mounts it in its Import card and passes onApply/onClose.
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { AlertTriangle, Check, CircleStop, FileImage, ImageUp, LoaderCircle, RefreshCw, Ruler } from 'lucide-react';
import { cx } from '../../../lib/cx';
import type { CatalogItem } from '../contracts';
import type { DesignDoc } from '../model';
import { useDesign } from '../store';
import { adoptImport, importPlan, type AiFailure, type ImportOk } from './client';
import { len, type Seg } from './geom';
import { prepareImage, PrepareError, accepted, type Prepared } from './raster';
import { planToDoc, scaleFromWall } from './repair';
import { ftIn, useAiSources } from './useSources';

const INK = '#2b3a9e';
const PICK = '#d97706';

export interface ImportPanelProps {
  catalog?: CatalogItem[];
  /** Called with { doc } when the user uses the plan (the shell puts it in as one undo step). */
  onApply?: (out: { doc: DesignDoc }) => void;
  onImport?: (out: { doc: DesignDoc }) => void;
  onClose?: () => void;
}

const SOURCE_TEXT: Record<string, string> = {
  dimension: 'read from a dimension on the plan',
  door: 'guessed from door widths',
  known_width: 'from the width you gave',
  assumed: 'assumed (no dimensions found)',
  user: 'from the wall you measured',
};

export function ImportPanel({ catalog: propCatalog, onApply, onImport, onClose }: ImportPanelProps) {
  const { catalog } = useAiSources(propCatalog);
  const [file, setFile] = useState<File | null>(null);
  const [prep, setPrep] = useState<Prepared | null>(null);
  const [widthFt, setWidthFt] = useState('');
  const [busy, setBusy] = useState<'prepare' | 'read' | null>(null);
  const [res, setRes] = useState<ImportOk | null>(null);
  const [err, setErr] = useState<AiFailure | null>(null);
  const [picked, setPicked] = useState<Seg | null>(null);
  const [ft, setFt] = useState('');
  const [inch, setInch] = useState('');
  const [done, setDone] = useState(false);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const stop = useRef<AbortController | null>(null);
  const limits = useDesign((s) => s.doc.footprint.limits);

  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => () => void (prep?.previewUrl && URL.revokeObjectURL(prep.previewUrl)), [prep]);

  const choose = async (f: File | undefined | null) => {
    if (!f) return;
    setErr(null);
    setRes(null);
    setDone(false);
    setPicked(null);
    if (!accepted(f)) return setErr({ ok: false, error: 'file', message: 'Use a PNG, JPG or PDF of the floor plan.' });
    setFile(f);
    setBusy('prepare');
    try {
      setPrep(await prepareImage(f));
    } catch (e) {
      setPrep(null);
      setErr({ ok: false, error: 'file', message: e instanceof PrepareError ? e.message : 'That file could not be read as an image.' });
    } finally {
      setBusy(null);
    }
  };

  const read = async () => {
    if (!file || !prep) return;
    stop.current?.abort();
    const ac = new AbortController();
    stop.current = ac;
    setBusy('read');
    setErr(null);
    setDone(false);
    const knownWidthM = Number(widthFt) > 0 ? Number(widthFt) * 0.3048 : undefined;
    const r = await importPlan(file, { prepared: prep, knownWidthM, catalog, signal: ac.signal });
    if (stop.current !== ac) return;
    setBusy(null);
    if (!r.ok) {
      if (r.error !== 'aborted') setErr(r);
      return;
    }
    setRes(r);
    const longest = r.outcome.overlay.walls.reduce<Seg | null>((p, q) => (!p || len(q) > len(p) ? q : p), null);
    setPicked(longest);
    const lenM = longest ? len(longest) * r.outcome.scale.metresPerPixel : 0;
    const totalIn = Math.round(lenM / 0.0254);
    setFt(String(Math.floor(totalIn / 12)));
    setInch(String(totalIn % 12));
  };

  // The overlay wall nearest to the picked one (ids change when the scale is re-run).
  const pickedIdx = useMemo(() => {
    if (!res || !picked) return -1;
    const mid = (s: Seg) => ({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 });
    const m = mid(picked);
    let best = -1;
    let bd = Infinity;
    res.outcome.overlay.walls.forEach((w, i) => {
      const q = mid(w);
      const d = Math.hypot(q.x - m.x, q.y - m.y) + Math.abs(len(w) - len(picked));
      if (d < bd) (bd = d), (best = i);
    });
    return best;
  }, [res, picked]);

  const setScale = () => {
    if (!res || pickedIdx < 0) return;
    const feet = (Number(ft) || 0) + (Number(inch) || 0) / 12;
    if (!(feet > 0)) return;
    const wall = res.outcome.overlay.walls[pickedIdx];
    const mpp = scaleFromWall(wall, feet);
    const outcome = planToDoc(res.raw, { metresPerPixel: mpp, catalog });
    setRes({ ...res, outcome });
    setPicked(wall);
    setDone(false);
  };

  const use = () => {
    if (!res) return;
    const next = adoptImport(res.outcome.doc, useDesign.getState().doc);
    const cb = onApply ?? onImport;
    if (cb) cb({ doc: next });
    else {
      useDesign.getState().edit(() => next);
      useDesign.getState().select([]);
    }
    setDone(true);
  };

  const reset = () => {
    stop.current?.abort();
    setFile(null);
    setPrep(null);
    setRes(null);
    setErr(null);
    setPicked(null);
    setDone(false);
    setBusy(null);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    void choose(e.dataTransfer.files?.[0]);
  };

  const out = res?.outcome;
  const fp = out?.doc.footprint;
  const over = fp && limits ? [limits.maxW && fp.w > limits.maxW + 0.01 ? `wider than the lot allows (${ftIn(limits.maxW)})` : null, limits.maxD && fp.d > limits.maxD + 0.01 ? `deeper than the lot allows (${ftIn(limits.maxD)})` : null, limits.maxAreaM2 && fp.w * fp.d > limits.maxAreaM2 ? 'larger in area than the lot allows' : null].filter(Boolean) : [];
  const W = res ? (prep?.width || res.raw.imageWidth) : prep?.width || 1;
  const H = res ? (prep?.height || res.raw.imageHeight) : prep?.height || 1;
  const mpp = out?.scale.metresPerPixel ?? 0.01;
  const px = (m: number) => m / mpp;

  return (
    <div className="space-y-3 px-2 py-1.5" data-design-ai="import">
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,application/pdf,.pdf" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => (void choose(e.target.files?.[0]), (e.target.value = ''))} />

      {!prep ? (
        <button
          type="button"
          onClick={() => input.current?.click()}
          onDragOver={(e) => (e.preventDefault(), setDrag(true))}
          onDragLeave={() => setDrag(false)}
          onDrop={onDrop}
          disabled={busy === 'prepare'}
          className={cx(
            'tap flex w-full flex-col items-center gap-1.5 rounded-2xl border-2 border-dashed px-4 py-7 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2b3a9e]',
            drag ? 'border-[#2b3a9e] bg-[#2b3a9e]/[0.06]' : 'border-[#2b3a9e]/30 bg-white hover:border-[#2b3a9e]/60 hover:bg-[#2b3a9e]/[0.03]',
          )}
        >
          {busy === 'prepare' ? <LoaderCircle className="h-6 w-6 animate-spin text-[#2b3a9e] motion-reduce:animate-none" aria-hidden /> : <ImageUp className="h-6 w-6 text-[#2b3a9e]" aria-hidden />}
          <span className="text-small font-semibold text-slate-900">{busy === 'prepare' ? 'Opening the file…' : 'Drop a floor plan here'}</span>
          <span className="text-caption text-slate-500">PNG, JPG or PDF (first page) · or click to choose</span>
        </button>
      ) : (
        <div className="space-y-2">
          {/* preview + overlay, in the image's own pixels */}
          <div className="relative overflow-hidden rounded-xl bg-white ring-1 ring-stone-200" style={{ aspectRatio: `${W} / ${H}`, maxHeight: 340 }}>
            <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full" role="img" aria-label={res ? 'Traced plan over the uploaded drawing' : 'Uploaded drawing'}>
              {prep.previewUrl ? <image href={prep.previewUrl} x={0} y={0} width={W} height={H} opacity={res ? 0.45 : 1} preserveAspectRatio="none" /> : <rect width={W} height={H} fill="#fafaf9" />}
              {out && (
                <g>
                  {out.overlay.walls.map((w, i) => (
                    <g key={w.id} onClick={() => setPicked(w)} className="cursor-pointer">
                      <line x1={w.a.x} y1={w.a.y} x2={w.b.x} y2={w.b.y} stroke="transparent" strokeWidth={Math.max(px(0.5), W / 60)} />
                      <line x1={w.a.x} y1={w.a.y} x2={w.b.x} y2={w.b.y} stroke={i === pickedIdx ? PICK : INK} strokeOpacity={0.9} strokeWidth={px(w.exterior ? 0.15 : 0.1)} strokeLinecap="square" />
                    </g>
                  ))}
                  {out.overlay.openings.map((o, i) => (
                    <circle key={i} cx={o.x} cy={o.y} r={Math.max(px(0.18), W / 160)} fill="#fff" stroke={o.kind === 'window' ? '#0ea5e9' : INK} strokeWidth={Math.max(px(0.05), W / 500)} />
                  ))}
                  {out.overlay.rooms.map((r, i) => (
                    <text key={i} x={r.x} y={r.y} fontSize={Math.max(px(0.3), W / 45)} textAnchor="middle" dominantBaseline="middle" fill={INK} style={{ fontWeight: 700, letterSpacing: '0.05em', paintOrder: 'stroke', stroke: '#fff', strokeWidth: Math.max(px(0.1), W / 140) }}>
                      {r.name.toUpperCase()}
                    </text>
                  ))}
                </g>
              )}
            </svg>
            {busy === 'read' && (
              <div className="absolute inset-0 grid place-items-center bg-white/55 backdrop-blur-[1px]">
                <div className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 shadow ring-1 ring-stone-200" role="status" aria-live="polite">
                  <LoaderCircle className="h-4 w-4 animate-spin text-[#2b3a9e] motion-reduce:animate-none" aria-hidden />
                  <span className="text-small text-slate-800">Tracing walls, doors and windows…</span>
                  <button type="button" onClick={() => (stop.current?.abort(), setBusy(null))} className="tap inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-caption font-semibold text-slate-600 hover:bg-stone-100" aria-label="Stop reading">
                    <CircleStop className="h-3.5 w-3.5" aria-hidden /> Stop
                  </button>
                </div>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 text-caption text-slate-500">
            <FileImage className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{file?.name}</span>
            <button type="button" onClick={reset} className="tap shrink-0 font-semibold text-[#2b3a9e] underline-offset-2 hover:underline">
              Other file
            </button>
          </div>
          {prep.note && <p className="text-caption text-slate-500">{prep.note}</p>}
        </div>
      )}

      {/* before reading: optional overall width, then read */}
      {prep && !res && (
        <>
          <label className="flex items-center justify-between gap-3 text-caption text-slate-600">
            <span>Overall outside width, if you know it</span>
            <span className="flex items-center gap-1">
              <input type="number" inputMode="decimal" min={0} step="0.5" value={widthFt} onChange={(e) => setWidthFt(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="—" className="h-8 w-20 rounded-lg bg-white px-2 text-right text-small tabular-nums ring-1 ring-stone-300 focus:outline-none focus:ring-2 focus:ring-[#2b3a9e]" aria-label="Overall width in feet" />
              <span>ft</span>
            </span>
          </label>
          <button type="button" onClick={() => void read()} disabled={busy !== null} className="tap flex h-10 w-full items-center justify-center gap-2 rounded-xl text-small font-semibold text-white shadow-sm hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2b3a9e] disabled:opacity-50" style={{ background: INK }}>
            {busy === 'read' ? <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <ImageUp className="h-4 w-4" aria-hidden />}
            {busy === 'read' ? 'Reading… up to a minute' : 'Read the plan'}
          </button>
        </>
      )}

      {err && (
        <div role="alert" className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-caption text-amber-900 ring-1 ring-amber-200">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{err.message}</span>
        </div>
      )}

      {/* result: size, scale step, notes, use */}
      {out && fp && res && (
        <div className="space-y-2.5">
          <div className="flex items-baseline justify-between gap-2 rounded-xl bg-stone-50 px-3 py-2 ring-1 ring-stone-200/70">
            <span className="text-small font-semibold tabular-nums text-slate-900">
              {ftIn(fp.w)} × {ftIn(fp.d)}
            </span>
            <span className="text-caption tabular-nums text-slate-500">
              {out.doc.walls.length} walls · {out.doc.openings.length} openings · {out.doc.rooms.length} rooms
            </span>
          </div>
          <Confidence value={out.confidence} />

          <div className="rounded-xl px-3 py-2.5 ring-1 ring-stone-200">
            <div className="flex items-center gap-1.5 text-caption font-semibold text-slate-800">
              <Ruler className="h-3.5 w-3.5 text-[#d97706]" aria-hidden /> Check the scale
            </div>
            <p className="mt-0.5 text-caption leading-snug text-slate-500">
              Scale {SOURCE_TEXT[out.scale.source] ?? out.scale.source}. Click a wall in the picture (orange), then type its real length.
            </p>
            <form
              className="mt-2 flex items-center gap-1.5 text-caption text-slate-600"
              onSubmit={(e) => {
                e.preventDefault();
                setScale();
              }}
            >
              <span className="shrink-0">This wall is</span>
              <input type="number" min={0} inputMode="numeric" value={ft} onChange={(e) => setFt(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className="h-8 w-14 rounded-lg bg-white px-2 text-right text-small tabular-nums ring-1 ring-stone-300 focus:outline-none focus:ring-2 focus:ring-[#2b3a9e]" aria-label="Wall length, feet" />
              <span>ft</span>
              <input type="number" min={0} max={11.99} step="any" inputMode="decimal" value={inch} onChange={(e) => setInch(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className="h-8 w-12 rounded-lg bg-white px-2 text-right text-small tabular-nums ring-1 ring-stone-300 focus:outline-none focus:ring-2 focus:ring-[#2b3a9e]" aria-label="Wall length, inches" />
              <span>in</span>
              <button type="submit" disabled={pickedIdx < 0} className="tap ml-auto h-8 rounded-lg px-2.5 font-semibold text-[#2b3a9e] ring-1 ring-[#2b3a9e]/30 hover:bg-[#2b3a9e]/5 focus-visible:outline-2 focus-visible:outline-[#2b3a9e] disabled:opacity-40">
                Set scale
              </button>
            </form>
          </div>

          {out.notes.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-caption leading-snug text-slate-600">
              {out.notes.slice(0, 6).map((n, k) => (
                <li key={k}>{n}</li>
              ))}
            </ul>
          )}
          {over.length > 0 && (
            <div role="alert" className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-caption text-amber-900 ring-1 ring-amber-200">
              <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>This plan is {over.join(', ')}.</span>
            </div>
          )}

          <div className="flex items-center gap-2">
            <button type="button" onClick={use} className="tap flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl text-small font-semibold text-white shadow-sm hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2b3a9e]" style={{ background: INK }}>
              <Check className="h-4 w-4" aria-hidden /> Use this plan
            </button>
            <button type="button" onClick={() => void read()} className="tap inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-small font-semibold text-slate-700 ring-1 ring-stone-300 hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-[#2b3a9e]">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Read again
            </button>
          </div>
          <p className="text-caption text-slate-500" role="status">
            {done ? (
              <>
                The plan is in. Undo (⌘Z) to go back.{' '}
                {onClose && (
                  <button type="button" onClick={onClose} className="font-semibold text-[#2b3a9e] underline-offset-2 hover:underline">
                    Close
                  </button>
                )}
              </>
            ) : (
              'Replaces the current plan; furniture is cleared. Undo brings it back.'
            )}
          </p>
        </div>
      )}
    </div>
  );
}

function Confidence({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const tone = pct >= 70 ? 'bg-emerald-500' : pct >= 40 ? 'bg-amber-500' : 'bg-rose-500';
  return (
    <div className="flex items-center gap-2 text-caption text-slate-600">
      <span className="shrink-0">Confidence</span>
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-stone-200" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Trace confidence">
        <span className={cx('block h-full rounded-full', tone)} style={{ width: `${Math.max(4, pct)}%` }} />
      </span>
      <span className="w-9 shrink-0 text-right font-semibold tabular-nums text-slate-800">{pct}%</span>
    </div>
  );
}

export default ImportPanel;
