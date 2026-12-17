// Auto fly-through. TourCamera (inside the Canvas) plays the precomputed path (tourPath.ts) and records it;
// TourBar (DOM, over the view) is play/pause, the scrubber with a mark per room, and "Record video".
//
// Recording: the canvas is switched to 1920×1080 at pixel ratio 1 (shown letterboxed in the view meanwhile) and the
// tour is drawn from the top. Where the browser has WebCodecs H.264 (Chrome, Edge, Safari 16.4+) it is frame-locked:
// tour frame i is drawn, then encoded as video frame i at exactly i/30 s, and written to an MP4 (mp4.ts) — smooth at
// 30 fps however fast the machine draws. Elsewhere MediaRecorder captures the canvas in real time (MP4 where the
// browser can, else WebM). The file downloads at the end and the canvas goes back to its own size.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { addAfterEffect, useFrame, useThree } from '@react-three/fiber';
import { PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import { Circle, Download, Loader2, Pause, Play, Square, X } from 'lucide-react';
import { cx } from '../../../lib/cx';
import { GLASS } from '../../../components/primitives';
import { useDesign } from '../store';
import { enterImmersive, refreshTour, stopTour } from './actions';
import { useSceneApi } from './sceneLink';
import { canRecord, download, extOf, recordCanvas, safeName, type Recording } from './recorder';
import { FrameRecorder, frameConfig } from './frameRecorder';
import { tourAt } from './tourPath';
import { playTour, sceneLeaves, seekTour, tourClock, useWalk } from './walkStore';

export const REC_W = 1920;
export const REC_H = 1080;
const INK = '#2b3a9e';
const FOV = 62;
const FPS = 30;

// ------------------------------------------------------------------ in the Canvas
interface RecRun {
  /** Frame-locked encoder (WebCodecs H.264 → MP4), or the MediaRecorder stream; neither until ready. */
  fr: FrameRecorder | null;
  r: Recording | null;
  /** Encoder config: undefined while asking the browser, null = no WebCodecs H.264 (use MediaRecorder). */
  cfg: VideoEncoderConfig | null | undefined;
  /** Frame mode: the frame just drawn is the next one to encode. */
  capture: boolean;
  saving: boolean;
  prev: { w: number; h: number; top: number; left: number; dpr: number; fit: string; cw: string; ch: string };
  wait: number;
  tail: number;
}

export function TourCamera() {
  const api = useSceneApi();
  const sceneCam = api?.camera() ?? null;
  const ownRef = useRef<THREE.PerspectiveCamera>(null);
  const camRef = useRef<THREE.PerspectiveCamera | null>(null);
  camRef.current = sceneCam ?? ownRef.current;
  const get = useThree((s) => s.get);
  // the route was planned before the door models were found: plan it again once they are
  const needsLeaves = useRef(sceneLeaves.open.size === 0);
  const uiT = useRef(0);
  const rec = useRef<RecRun | null>(null);

  useLayoutEffect(() => {
    const leave = enterImmersive();
    const tour = useWalk.getState().tour;
    const d = useDesign.getState();
    if (tour && d.level !== tour.level) d.setLevel(tour.level);
    place(0);
    return () => {
      endRecording(false);
      leave();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const place = (t: number) => {
    const cam = (camRef.current = sceneCam ?? ownRef.current);
    const tour = useWalk.getState().tour;
    if (!cam || !tour) return;
    const { size } = get();
    const aspect = size.width / Math.max(1, size.height);
    if (Math.abs(cam.aspect - aspect) > 1e-4 || cam.fov !== FOV || cam.near !== 0.05) {
      cam.aspect = aspect;
      cam.fov = FOV;
      cam.near = 0.05;
      cam.far = Math.max(cam.far, 500);
      cam.updateProjectionMatrix();
    }
    const p = tourAt(tour, t);
    cam.position.set(p.pos[0], p.pos[1], p.pos[2]);
    cam.lookAt(p.target[0], p.target[1], p.target[2]);
  };

  const sizeTo = (w: number, h: number, dpr: number, top = 0, left = 0) => {
    const st = get();
    if (st.viewport.dpr !== dpr) st.setDpr(dpr);
    if (st.size.width !== w || st.size.height !== h) st.setSize(w, h, top, left);
  };

  const beginRecording = () => {
    if (rec.current) return;
    const st = get();
    const c = st.gl.domElement;
    const R: RecRun = {
      fr: null,
      r: null,
      cfg: undefined,
      capture: false,
      saving: false,
      prev: { w: st.size.width, h: st.size.height, top: st.size.top, left: st.size.left, dpr: st.viewport.dpr, fit: c.style.objectFit, cw: c.style.width, ch: c.style.height },
      wait: 0,
      tail: 0,
    };
    rec.current = R;
    let forceStream = false;
    try {
      forceStream = !!localStorage.getItem('walk:recordType');
    } catch {
      /* no storage */
    }
    if (forceStream) R.cfg = null;
    else void frameConfig({ width: REC_W, height: REC_H, fps: FPS }).then((cfg) => rec.current === R && (R.cfg = cfg));
    sizeTo(REC_W, REC_H, 1);
    // show the 1920×1080 frame letterboxed inside the view while it records
    c.style.width = '100%';
    c.style.height = '100%';
    c.style.objectFit = 'contain';
    tourClock.t = 0;
    tourClock.playing = false;
    place(0);
  };

  const endRecording = (save: boolean) => {
    const R = rec.current;
    if (!R) return;
    rec.current = null;
    const st = get();
    const c = st.gl.domElement;
    const restore = () => {
      sizeTo(R.prev.w, R.prev.h, R.prev.dpr, R.prev.top, R.prev.left);
      c.style.objectFit = R.prev.fit;
      c.style.width = R.prev.cw || `${R.prev.w}px`;
      c.style.height = R.prev.ch || `${R.prev.h}px`;
    };
    if (!save || (!R.fr && !R.r)) {
      R.fr?.cancel();
      R.r?.cancel();
      restore();
      return;
    }
    const mime = R.fr ? R.fr.mime : R.r!.mime;
    useWalk.setState((s) => ({ rec: s.rec ? { ...s.rec, phase: 'saving', progress: 1 } : null }));
    const done = R.fr ? R.fr.finish() : R.r!.stop();
    void done.then(
      (blob) => {
        restore();
        const doc = useDesign.getState().doc;
        const style = useDesign.getState().style;
        const fileName = `${safeName(doc.name)}-tour-${style}.${extOf(mime)}`;
        const prevUrl = useWalk.getState().lastVideo?.url;
        if (prevUrl) URL.revokeObjectURL(prevUrl);
        const url = URL.createObjectURL(blob);
        useWalk.setState({ rec: null, lastVideo: { url, fileName, mime, bytes: blob.size } });
        download(url, fileName);
      },
      (e: unknown) => {
        console.warn('[walk] saving the video failed', e);
        restore();
        useWalk.setState({ rec: null, error: 'The video could not be saved.' });
      },
    );
  };

  // the bar asks for a recording by setting rec.phase = 'prep'; clearing rec cancels it
  useEffect(
    () =>
      useWalk.subscribe((s, p) => {
        if (s.rec?.phase === 'prep' && p.rec?.phase !== 'prep') beginRecording();
        if (!s.rec && p.rec && p.rec.phase !== 'saving') endRecording(false);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Frame mode: once everything has drawn this frame, hand the canvas to the encoder.
  useEffect(
    () =>
      addAfterEffect(() => {
        const R = rec.current;
        if (!R?.fr || !R.capture) return;
        R.capture = false;
        const c = get().gl.domElement;
        if (c.width === REC_W && c.height === REC_H) R.fr.add(c);
      }),
    [get],
  );

  useFrame((_, dtRaw) => {
    if (needsLeaves.current && sceneLeaves.open.size > 0) {
      needsLeaves.current = false;
      if (!rec.current && tourClock.t < 4) refreshTour();
    }
    const w = useWalk.getState();
    const tour = w.tour;
    if (!tour) return;
    const R = rec.current;
    if (R && !R.saving) {
      // keep the recording size even if the Canvas re-renders with its own dpr
      sizeTo(REC_W, REC_H, 1, R.prev.top, R.prev.left);
      if (!R.fr && !R.r) {
        // wait for the encoder check, and give the renderer and post-processing a few frames at the new size
        if (++R.wait < 3 || R.cfg === undefined) {
          place(0);
          return;
        }
        try {
          if (R.cfg) R.fr = new FrameRecorder(R.cfg, { width: REC_W, height: REC_H, fps: FPS });
          else R.r = recordCanvas(get().gl.domElement, { fps: FPS });
        } catch (e) {
          console.warn('[walk] recording failed', e);
          useWalk.setState({ rec: null, error: 'This browser could not record the view.' });
          endRecording(false);
          return;
        }
        useWalk.setState({ rec: { phase: 'recording', progress: 0, mime: R.fr ? R.fr.mime : R.r!.mime }, tourPlaying: true });
        tourClock.t = 0;
        tourClock.playing = !R.fr;
      }
      if (R.fr) {
        // frame-locked: tour frame i is drawn and encoded as video frame i, at whatever speed the machine manages
        if (R.fr.error) {
          console.warn('[walk] encoder failed', R.fr.error);
          useWalk.setState({ rec: null, error: 'The video encoder stopped.' });
          endRecording(false);
          return;
        }
        const total = Math.ceil((tour.duration + 0.5) * FPS);
        if (R.fr.frames >= total) {
          R.saving = true;
          endRecording(true);
          return;
        }
        if (R.fr.queue <= 4) {
          tourClock.t = Math.min(tour.duration, R.fr.frames / FPS);
          R.capture = true;
        }
        place(tourClock.t);
        uiT.current += dtRaw;
        if (uiT.current > 0.1) {
          uiT.current = 0;
          if (w.rec?.phase === 'recording') useWalk.setState({ rec: { ...w.rec, progress: R.fr.frames / total }, tourT: tourClock.t });
        }
        return;
      }
    }
    if (tourClock.playing) {
      tourClock.t = Math.min(tour.duration, tourClock.t + Math.min(dtRaw, R ? 0.25 : 0.1));
      if (tourClock.t >= tour.duration) {
        if (R?.r) {
          // hold the last frame a moment, then save
          R.tail += dtRaw;
          if (R.tail > 0.4) {
            tourClock.playing = false;
            useWalk.setState({ tourPlaying: false, tourT: tourClock.t });
            endRecording(true);
          }
        } else {
          tourClock.playing = false;
          useWalk.setState({ tourPlaying: false, tourT: tourClock.t });
        }
      }
    }
    place(tourClock.t);
    uiT.current += dtRaw;
    if (uiT.current > 0.08) {
      uiT.current = 0;
      if (Math.abs(w.tourT - tourClock.t) > 1e-3) useWalk.setState({ tourT: tourClock.t });
      if (R?.r && w.rec?.phase === 'recording') useWalk.setState({ rec: { ...w.rec, progress: tourClock.t / tour.duration } });
    }
  });

  return sceneCam ? null : <PerspectiveCamera ref={ownRef} makeDefault fov={FOV} near={0.05} far={500} />;
}

// ------------------------------------------------------------------ DOM bar
const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const mb = (b: number) => `${(b / 1e6).toFixed(b > 1e7 ? 0 : 1)} MB`;

export function TourBar({ className }: { className?: string }) {
  const tour = useWalk((s) => s.tour);
  const t = useWalk((s) => s.tourT);
  const playing = useWalk((s) => s.tourPlaying);
  const recState = useWalk((s) => s.rec);
  const last = useWalk((s) => s.lastVideo);
  const err = useWalk((s) => s.error);
  const [resume, setResume] = useState(false);
  const recordable = canRecord();

  // Space plays/pauses, ←/→ skip a room, while the tour is on (never while typing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (!useWalk.getState().tourOn || (el && (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range')) || el?.isContentEditable) return;
      const s = useWalk.getState();
      if (!s.tour || s.rec) return;
      if (e.code === 'Space') {
        e.preventDefault();
        e.stopPropagation();
        playTour(!s.tourPlaying);
      } else if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        const marks = s.tour.marks.map((m) => m.t);
        const now = tourClock.t;
        const nt = e.code === 'ArrowRight' ? (marks.find((m) => m > now + 0.2) ?? s.tour.duration) : ([...marks].reverse().find((m) => m < now - 0.6) ?? 0);
        seekTour(nt);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  if (!tour) return null;
  const chapter = [...tour.marks].reverse().find((m) => m.t <= t + 0.05) ?? tour.marks[0];
  const recording = !!recState;

  return (
    <div className={cx('pointer-events-auto w-[min(640px,calc(100%-24px))] rounded-2xl px-3 py-2', GLASS, className)} role="group" aria-label="Tour">
      {recording ? (
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-caption font-semibold text-rose-600">
            <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500 motion-reduce:animate-none" aria-hidden />
            {recState.phase === 'prep' ? 'Getting ready' : recState.phase === 'saving' ? 'Saving' : 'Recording'}
          </span>
          <span className="text-caption tabular-nums text-slate-500">{REC_W}×{REC_H}</span>
          <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(recState.progress * 100)} aria-label="Recording progress">
            <div className="absolute inset-y-0 left-0 rounded-full bg-rose-500 transition-[width] duration-100" style={{ width: `${recState.progress * 100}%` }} />
          </div>
          <span className="w-9 text-right text-caption tabular-nums text-slate-600">{Math.round(recState.progress * 100)}%</span>
          {recState.phase === 'saving' ? (
            <Loader2 className="h-4 w-4 animate-spin text-slate-500 motion-reduce:animate-none" aria-label="Saving" />
          ) : (
            <button type="button" onClick={() => useWalk.setState({ rec: null })} className="tap inline-flex items-center gap-1 rounded-lg px-2 py-1 text-caption font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-white focus-visible:outline-2 focus-visible:outline-violet-500">
              <Square className="h-3 w-3" aria-hidden /> Cancel
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => playTour(!playing)}
              aria-label={playing ? 'Pause tour' : 'Play tour'}
              className="tap grid h-8 w-8 shrink-0 place-items-center rounded-full text-white shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500"
              style={{ background: INK }}
            >
              {playing ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4 translate-x-px" aria-hidden />}
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-small font-semibold text-slate-800">{chapter?.name ?? 'Tour'}</span>
                <span className="shrink-0 text-caption tabular-nums text-slate-500">
                  {fmt(t)} / {fmt(tour.duration)}
                </span>
              </div>
              <div className="relative mt-1 h-4">
                {tour.marks.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    title={m.name}
                    aria-label={`Go to ${m.name}`}
                    onClick={() => seekTour(m.t)}
                    className="absolute top-0 h-4 w-2 -translate-x-1/2 focus-visible:outline-2 focus-visible:outline-violet-500"
                    style={{ left: `${(m.t / tour.duration) * 100}%` }}
                  >
                    <span className="mx-auto block h-1.5 w-[2px] rounded-full bg-slate-400" aria-hidden />
                  </button>
                ))}
                <input
                  type="range"
                  min={0}
                  max={tour.duration}
                  step={1 / 30}
                  value={t}
                  aria-label="Tour position"
                  aria-valuetext={`${fmt(t)}, ${chapter?.name ?? ''}`}
                  onPointerDown={() => {
                    setResume(useWalk.getState().tourPlaying);
                    playTour(false);
                  }}
                  onPointerUp={() => resume && playTour(true)}
                  onChange={(e) => seekTour(Number(e.target.value))}
                  className="absolute inset-x-0 bottom-0 h-1.5 w-full cursor-pointer accent-[#2b3a9e]"
                />
              </div>
            </div>
            {recordable && (
              <button
                type="button"
                onClick={() => useWalk.setState({ rec: { phase: 'prep', progress: 0, mime: '' }, error: null })}
                title={`Record the whole tour as a ${REC_W}×${REC_H} video`}
                className="tap inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-caption font-semibold text-slate-800 ring-1 ring-slate-300 hover:bg-white focus-visible:outline-2 focus-visible:outline-violet-500"
              >
                <Circle className="h-3 w-3 fill-rose-500 text-rose-500" aria-hidden /> Record video
              </button>
            )}
            <button type="button" onClick={() => stopTour()} aria-label="Close tour" className="tap grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-white hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-violet-500">
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
          {(last || err) && (
            <div className="mt-1.5 flex items-center gap-2 border-t border-slate-200/70 pt-1.5 text-caption text-slate-600" role="status">
              {err ? (
                <span className="text-rose-700">{err}</span>
              ) : last ? (
                <>
                  <span className="truncate">
                    Saved <span className="font-semibold text-slate-800">{last.fileName}</span> · {mb(last.bytes)}
                  </span>
                  <button type="button" onClick={() => download(last.url, last.fileName)} className="tap ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-semibold hover:bg-white focus-visible:outline-2 focus-visible:outline-violet-500" style={{ color: INK }}>
                    <Download className="h-3.5 w-3.5" aria-hidden /> Download again
                  </button>
                </>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );
}
