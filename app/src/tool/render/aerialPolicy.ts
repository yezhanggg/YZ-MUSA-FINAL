// How the full-screen 3D view loads its aerial photo (ground.ts stitches it). The PASDA server that serves the PEMA
// leaf-off photo is slow and drops requests under load, and the old per-tile fallback left a patchwork of grey-brown
// PEMA tiles and bright green summer Esri tiles. The policy here:
//   - every tile is tried a few times (RETRY_DELAYS) through a per-host queue (POOL at a time) before it counts as
//     failed;
//   - each ring of the ground (the fine inner square, the coarse outer square) is one source only: PEMA gaps are
//     filled from PEMA's own parent tile (still PEMA, half the detail); only if more than MIX_LIMIT of the ring is
//     still missing after that does the whole ring come from Esri World Imagery (summer, and at most z19). Under load
//     PASDA drops a fifth to a third of the z20 tiles while their parents load, so this keeps a wooded lot on the
//     leaf-off photo instead of a green, upscaled summer one. Never two sources in one ring;
//   - each phase has a deadline, so a server that hangs costs seconds, not minutes;
//   - a ring that ends on Esri gets a gentle colour match toward PEMA's leaf-off look (matchTransform): from both
//     sources' statistics over the tiles that loaded from both, or else a fixed transform (LEAF_OFF). It is a display
//     adjustment only, named in the credits.
// The logic is pure (any tile type, any loader) so it is tested without a browser (aerialPolicy.test.ts).

export const RETRY_DELAYS = [400, 1200] as const;
export const POOL = 6;
/** More than this share of a ring's PEMA tiles failing: the whole ring comes from the fallback. */
export const MIX_LIMIT = 0.15;

export type Source = 'pema' | 'fallback';

const aborted = () => new Error('aborted');

/** Wait `ms`, or reject at once when the signal aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((res, rej) => {
    if (signal?.aborted) return rej(aborted());
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      res();
    }, ms);
    const stop = () => {
      clearTimeout(t);
      rej(aborted());
    };
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/** Try `attempt`; after a failure wait delays[0], try again, wait delays[1], ... Rejects with the last error. */
export async function withRetry<T>(attempt: () => Promise<T>, delays: readonly number[] = RETRY_DELAYS, signal?: AbortSignal): Promise<T> {
  for (let i = 0; ; i++) {
    if (signal?.aborted) throw aborted();
    try {
      return await attempt();
    } catch (e) {
      if (signal?.aborted || i >= delays.length) throw e;
      await sleep(delays[i], signal);
    }
  }
}

export type Limiter = <T>(job: () => Promise<T>) => Promise<T>;

/** A first-in first-out queue running at most `k` jobs at once. */
export function limiter(k: number): Limiter {
  let running = 0;
  const waiting: (() => void)[] = [];
  const done = () => {
    running--;
    waiting.shift()?.();
  };
  return <T>(job: () => Promise<T>) =>
    new Promise<T>((res, rej) => {
      const go = () => {
        running++;
        job().then(res, rej).finally(done);
      };
      if (running < k) go();
      else waiting.push(go);
    });
}

/** The ring's source from its PEMA failures. */
export const ringSource = (total: number, failed: number, limit = MIX_LIMIT): Source => (total > 0 && failed / total > limit ? 'fallback' : 'pema');

export interface RingIO<K, T> {
  pema: (k: K, signal: AbortSignal) => Promise<T>;
  fallback: (k: K, signal: AbortSignal) => Promise<T>;
  /** Fill a PEMA gap from PEMA itself (a coarser tile), so a PEMA ring stays PEMA. */
  pemaGap?: (k: K, signal: AbortSignal) => Promise<T>;
  /** A tile arrived (for progressive drawing). */
  onTile?: (k: K, t: T, src: Source) => void;
  /** A tile of the ring's chosen source that arrived after its deadline (it was counted missing). */
  onLate?: (k: K, t: T) => void;
}

export interface RingOpts {
  pemaQueue: Limiter;
  fallbackQueue: Limiter;
  signal?: AbortSignal;
  /** Deadlines of the PEMA phase and the fallback phase (ms). */
  pemaMs?: number;
  fallbackMs?: number;
  limit?: number;
  delays?: readonly number[];
}

export interface RingResult<K, T> {
  source: Source;
  /** The tiles of the chosen source (and PEMA gap fills for a PEMA ring). */
  got: Map<K, T>;
  /** Tiles that loaded from nothing (filled with the ring's mean colour). */
  missing: K[];
  /** PEMA tiles that did load, for a fallback ring's colour match (empty for a PEMA ring). */
  pemaGot: Map<K, T>;
  /** PEMA tiles that failed after their retries (or were cut off by the deadline or the switch). */
  pemaFailed: number;
}

/** How long tiles of the ring's own source may still come in after its deadline (`onLate`). */
export const LATE_MS = 60_000;

/**
 * Run one phase: every key through `load` (with retries, via `queue`), until all settle, `ms` passes, or `giveUp`
 * says to stop. Returns what loaded; anything not loaded by then counts as failed. With `onLate`, the loads still
 * under way at the deadline go on (up to LATE_MS) and report there.
 */
async function phase<K, T>(keys: K[], load: (k: K, s: AbortSignal) => Promise<T>, queue: Limiter, o: { signal?: AbortSignal; ms: number; delays: readonly number[]; giveUp?: (failed: number) => boolean; onTile?: (k: K, t: T) => void; onLate?: (k: K, t: T) => void }) {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  o.signal?.addEventListener('abort', stop, { once: true });
  const got = new Map<K, T>();
  let failed = 0, last = 0, closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const all = Promise.all(
      keys.map((k) =>
        withRetry(() => (ctl.signal.aborted ? Promise.reject(aborted()) : queue(() => (ctl.signal.aborted ? Promise.reject(aborted()) : load(k, ctl.signal)))), o.delays, ctl.signal).then(
          (t) => {
            if (ctl.signal.aborted) return;
            if (closed) return o.onLate?.(k, t);
            got.set(k, t);
            last = Date.now();
            o.onTile?.(k, t);
          },
          () => {
            if (ctl.signal.aborted) return;
            failed++;
            if (o.giveUp?.(failed)) ctl.abort();
          },
        ),
      ),
    );
    // The deadline. A busy page (a slow GPU, a heavy scene build) can hold tiles that have already come in behind
    // the timer: when the timer itself runs late, or tiles are still arriving, it waits a little longer (in all at
    // most another `ms`) rather than cut off tiles that are there.
    const cut = new Promise<void>((res) => {
      let extra = 0, due = Date.now() + o.ms;
      const tick = () => {
        const now = Date.now(), lag = now - due;
        if ((lag > 300 || now - last < 1000) && extra < o.ms) {
          const more = Math.min(o.ms - extra, Math.max(1000, lag));
          extra += more;
          due = now + more;
          timer = setTimeout(tick, more);
          return;
        }
        res();
      };
      timer = setTimeout(tick, o.ms);
      ctl.signal.addEventListener('abort', () => res(), { once: true });
    });
    await Promise.race([all, cut]);
  } finally {
    clearTimeout(timer);
    closed = true;
    if (o.onLate && !ctl.signal.aborted && got.size + failed < keys.length) {
      const t = setTimeout(stop, LATE_MS);
      ctl.signal.addEventListener('abort', () => (clearTimeout(t), o.signal?.removeEventListener('abort', stop)), { once: true });
    } else {
      ctl.abort();
      o.signal?.removeEventListener('abort', stop);
    }
  }
  return { got: new Map(got), failed: keys.length - got.size };
}

/** Load one ring of tiles under the policy above. Rejects only when `signal` aborts. */
export async function loadRing<K, T>(keys: K[], io: RingIO<K, T>, o: RingOpts): Promise<RingResult<K, T>> {
  const limit = o.limit ?? MIX_LIMIT;
  const delays = o.delays ?? RETRY_DELAYS;
  const maxFails = Math.floor(keys.length * limit);
  const pema = await phase(keys, io.pema, o.pemaQueue, {
    signal: o.signal,
    ms: o.pemaMs ?? 7000,
    delays,
    // Past the limit the ring is going to the fallback anyway: stop asking PEMA.
    giveUp: (f) => f > maxFails,
    onTile: (k, t) => io.onTile?.(k, t, 'pema'),
  });
  if (o.signal?.aborted) throw aborted();
  const pemaOk = ringSource(keys.length, pema.failed, limit) === 'pema';
  // The gaps from PEMA's parents: always for a PEMA ring; past the limit too while PASDA answers at all (some tiles
  // came), and the ring stays PEMA if the parents bring it back within the limit.
  if (io.pemaGap && (pemaOk || pema.got.size > 0)) {
    const gaps = keys.filter((k) => !pema.got.has(k));
    const got = new Map(pema.got);
    if (gaps.length) {
      const fill = await phase(gaps, io.pemaGap, o.pemaQueue, { signal: o.signal, ms: pemaOk ? 3000 : 4000, delays: delays.slice(0, 1), onLate: pemaOk ? io.onLate : undefined, onTile: pemaOk ? undefined : (k, t) => io.onTile?.(k, t, 'pema') });
      for (const [k, t] of fill.got) got.set(k, t);
    }
    if (o.signal?.aborted) throw aborted();
    const missing = keys.filter((k) => !got.has(k));
    if (pemaOk || ringSource(keys.length, missing.length, limit) === 'pema') return { source: 'pema', got, missing, pemaGot: new Map(), pemaFailed: pema.failed };
  } else if (pemaOk) {
    return { source: 'pema', got: new Map(pema.got), missing: keys.filter((k) => !pema.got.has(k)), pemaGot: new Map(), pemaFailed: pema.failed };
  }
  const fb = await phase(keys, io.fallback, o.fallbackQueue, { signal: o.signal, ms: o.fallbackMs ?? 6000, delays, onTile: (k, t) => io.onTile?.(k, t, 'fallback'), onLate: io.onLate });
  if (o.signal?.aborted) throw aborted();
  return { source: 'fallback', got: fb.got, missing: keys.filter((k) => !fb.got.has(k)), pemaGot: pema.got, pemaFailed: pema.failed };
}

// ------------------------------------------------------------------ colour match (display adjustment)

export interface Stats {
  mean: [number, number, number];
  std: [number, number, number];
  n: number;
}

/** Per-channel mean and standard deviation of RGBA pixels (every `step`-th pixel). */
export function channelStats(data: Uint8ClampedArray | Uint8Array, step = 1): Stats {
  const s = [0, 0, 0], q = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < data.length; i += 4 * step) {
    if (data[i + 3] === 0) continue;
    for (let c = 0; c < 3; c++) {
      s[c] += data[i + c];
      q[c] += data[i + c] * data[i + c];
    }
    n++;
  }
  const mean = s.map((v) => (n ? v / n : 0)) as Stats['mean'];
  const std = q.map((v, c) => (n ? Math.sqrt(Math.max(0, v / n - mean[c] * mean[c])) : 0)) as Stats['std'];
  return { mean, std, n };
}

/** Merge stats of several regions (pooled mean and variance). */
export function mergeStats(list: Stats[]): Stats {
  const n = list.reduce((a, s) => a + s.n, 0);
  if (!n) return { mean: [0, 0, 0], std: [0, 0, 0], n: 0 };
  const mean = [0, 1, 2].map((c) => list.reduce((a, s) => a + s.mean[c] * s.n, 0) / n) as Stats['mean'];
  const std = [0, 1, 2].map((c) => Math.sqrt(Math.max(0, list.reduce((a, s) => a + s.n * (s.std[c] ** 2 + s.mean[c] ** 2), 0) / n - mean[c] ** 2))) as Stats['std'];
  return { mean, std, n };
}

export interface ColourTransform {
  /** Saturation about the pixel's luma (1 = unchanged). */
  sat: number;
  gain: [number, number, number];
  offset: [number, number, number];
  kind: 'matched' | 'fixed';
}

/**
 * Esri's summer photo toward PEMA's leaf-off look when there is nothing to measure against: about 40 % less
 * saturation, a little less green and blue, a touch warmer (checked by eye on Beacon St against the PEMA photo).
 * Kept small on purpose: a display adjustment, not a re-creation of winter.
 */
export const LEAF_OFF: ColourTransform = { sat: 0.6, gain: [1.03, 0.95, 0.93], offset: [6, 3, 0], kind: 'fixed' };
/** How far the measured match moves toward PEMA (1 = all the way), and the bounds that keep it gentle. */
const MATCH = { strength: 0.7, gain: [0.85, 1.15], shift: 22, minSamples: 4000 };

/**
 * The transform taking `src` (Esri) statistics toward `ref` (PEMA) over the same ground: per channel, mean and
 * spread matched (Reinhard), moved `strength` of the way and clamped. Without enough overlap: LEAF_OFF.
 */
export function matchTransform(ref: Stats | null, src: Stats | null): ColourTransform {
  if (!ref || !src || ref.n < MATCH.minSamples || src.n < MATCH.minSamples) return LEAF_OFF;
  const gain = [0, 0, 0] as ColourTransform['gain'], offset = [0, 0, 0] as ColourTransform['offset'];
  for (let c = 0; c < 3; c++) {
    const g0 = src.std[c] > 1 ? ref.std[c] / src.std[c] : 1;
    const g = Math.min(MATCH.gain[1], Math.max(MATCH.gain[0], 1 + (g0 - 1) * MATCH.strength));
    // out = (in - muS) * g + muS + shift, the shift strength * (muR - muS), at most MATCH.shift levels
    const shift = Math.min(MATCH.shift, Math.max(-MATCH.shift, MATCH.strength * (ref.mean[c] - src.mean[c])));
    gain[c] = g;
    offset[c] = src.mean[c] * (1 - g) + shift;
  }
  return { sat: 1, gain, offset, kind: 'matched' };
}

/** Apply a transform to RGBA pixels in place. */
export function applyTransform(data: Uint8ClampedArray, t: ColourTransform): void {
  const [gr, gg, gb] = t.gain, [or, og, ob] = t.offset, s = t.sat;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    data[i] = (y + s * (r - y)) * gr + or;
    data[i + 1] = (y + s * (g - y)) * gg + og;
    data[i + 2] = (y + s * (b - y)) * gb + ob;
  }
}

// ------------------------------------------------------------------ shade lift (display adjustment)

/**
 * A leaf-off wood seen straight down is mostly trunks, branches and their long winter shadows: its photo averages a
 * third darker than open ground (local luma about 70 against 110 on Beacon St), and draped as the ground it reads as
 * a dark mush. Where the photo's local mean (a `windowM` box) is below `target`, its pixels are scaled up by
 * (target / mean) ^ power, at most `max`: a smooth multiplier, so the photo's own detail, hue and contrast stay; open
 * ground, roofs and paving (mean above target) are untouched. sRGB levels. The stills do the same
 * (tools/blender/lot_data.py shade_lift, same numbers).
 */
export const LIFT = { target: 100, power: 0.6, max: 1.35, windowM: 5 } as const;

/** Mean over a 2r+1 window along rows (axis 0: along x) or columns, edges clamped. */
function box1d(src: Float32Array, w: number, h: number, r: number, alongX: boolean): Float32Array {
  const out = new Float32Array(w * h);
  const n = alongX ? w : h, lines = alongX ? h : w;
  const at = (line: number, i: number) => (alongX ? line * w + Math.min(n - 1, Math.max(0, i)) : Math.min(n - 1, Math.max(0, i)) * w + line);
  const d = 2 * r + 1;
  for (let line = 0; line < lines; line++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += src[at(line, i)];
    for (let i = 0; i < n; i++) {
      out[at(line, i)] = s / d;
      s += src[at(line, i + r + 1)] - src[at(line, i - r)];
    }
  }
  return out;
}

/** The lift's multiplier per pixel for RGBA pixels of `pxM` metres (transparent pixels count as their neighbours). */
export function liftGain(data: Uint8ClampedArray | Uint8Array, w: number, h: number, pxM: number): Float32Array {
  const luma = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) luma[i] = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
  const r = Math.max(1, Math.round(LIFT.windowM / pxM / 2));
  const m = box1d(box1d(luma, w, h, r, false), w, h, r, true);
  for (let i = 0; i < m.length; i++) m[i] = Math.min(LIFT.max, Math.max(1, (LIFT.target / Math.max(m[i], 1)) ** LIFT.power));
  return m;
}

/** Apply the shade lift to RGBA pixels in place. */
export function shadeLift(data: Uint8ClampedArray, w: number, h: number, pxM: number): void {
  const g = liftGain(data, w, h, pxM);
  for (let i = 0; i < w * h; i++) {
    if (g[i] === 1) continue;
    data[i * 4] = data[i * 4] * g[i] + 0.5;
    data[i * 4 + 1] = data[i * 4 + 1] * g[i] + 0.5;
    data[i * 4 + 2] = data[i * 4 + 2] * g[i] + 0.5;
  }
}

/** Ground size of one photo pixel at zoom z and latitude (m), 256-pixel tiles. */
export const tilePxM = (z: number, lat: number) => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / 2 ** z / 256;
