import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTransform, channelStats, LEAF_OFF, LIFT, liftGain, limiter, loadRing, matchTransform, mergeStats, MIX_LIMIT, ringSource, shadeLift, tilePxM, withRetry } from './aerialPolicy';
import { aerialCredits } from './sceneData';

const keys = (n: number) => Array.from({ length: n }, (_, i) => i);
const opts = () => ({ pemaQueue: limiter(6), fallbackQueue: limiter(6) });

describe('ringSource', () => {
  it('stays on PEMA up to the limit and switches past it', () => {
    expect(MIX_LIMIT).toBe(0.15);
    expect(ringSource(100, 0)).toBe('pema');
    expect(ringSource(100, 15)).toBe('pema');
    expect(ringSource(100, 16)).toBe('fallback');
    expect(ringSource(20, 4)).toBe('fallback');
    expect(ringSource(0, 0)).toBe('pema');
  });
});

describe('withRetry and limiter (fake timers)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('retries after 400 ms and then 1200 ms, then gives up', async () => {
    const times: number[] = [];
    const t0 = Date.now();
    const p = withRetry(() => {
      times.push(Date.now() - t0);
      return Promise.reject(new Error('x'));
    });
    const seen = p.catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(399);
    expect(times).toEqual([0]);
    await vi.advanceTimersByTimeAsync(1);
    expect(times).toEqual([0, 400]);
    await vi.advanceTimersByTimeAsync(1199);
    expect(times).toEqual([0, 400]);
    await vi.advanceTimersByTimeAsync(1);
    expect(times).toEqual([0, 400, 1600]);
    expect(await seen).toBe('x');
  });

  it('returns the first success and stops on abort', async () => {
    let n = 0;
    const ok = withRetry(() => (++n < 2 ? Promise.reject(new Error('x')) : Promise.resolve('tile')));
    await vi.advanceTimersByTimeAsync(400);
    expect(await ok).toBe('tile');
    const ctl = new AbortController();
    const p = withRetry(() => Promise.reject(new Error('x')), [400, 1200], ctl.signal).catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(100);
    ctl.abort();
    expect(await p).toBe('aborted');
  });

  it('runs at most k jobs at once, first in first out', async () => {
    const q = limiter(2);
    let live = 0, most = 0;
    const order: number[] = [];
    const job = (i: number) => () => {
      live++;
      most = Math.max(most, live);
      return new Promise<number>((res) => setTimeout(() => (live--, order.push(i), res(i)), 100));
    };
    const all = Promise.all(keys(5).map((i) => q(job(i))));
    await vi.advanceTimersByTimeAsync(300);
    expect(await all).toEqual([0, 1, 2, 3, 4]);
    expect(most).toBe(2);
    expect(order).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('loadRing (fake timers)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const tile = (ms = 10) => <K,>(k: K) => new Promise<string>((res) => setTimeout(() => res(`t${k}`), ms));
  const fail = (ms = 10) => () => new Promise<string>((_, rej) => setTimeout(() => rej(new Error('down')), ms));

  it('a ring with a few PEMA gaps stays PEMA; the gaps come from PEMA parents, never the fallback', async () => {
    const fb = vi.fn(tile());
    const pema = (k: number) => (k % 10 === 0 ? fail()() : tile()(k));
    const p = loadRing(keys(40), { pema, fallback: fb, pemaGap: (k) => tile()(`p${k}`) }, opts());
    await vi.advanceTimersByTimeAsync(10_000);
    const r = await p;
    expect(r.source).toBe('pema');
    expect(fb).not.toHaveBeenCalled();
    expect(r.got.size).toBe(40);
    expect(r.got.get(10)).toBe('tp10');
    expect(r.missing).toEqual([]);
  });

  it('past the limit the whole ring is the fallback, and PEMA is no longer asked', async () => {
    const pema = vi.fn((k: number) => (k % 3 === 0 ? fail()() : tile()(k)));
    const p = loadRing(keys(40), { pema, fallback: (k) => tile()(`e${k}`) }, opts());
    await vi.advanceTimersByTimeAsync(20_000);
    const r = await p;
    expect(r.source).toBe('fallback');
    expect([...r.got.values()].every((v) => v.startsWith('te'))).toBe(true);
    expect(r.got.size).toBe(40);
    // the PEMA tiles that did load are kept for the colour match only
    expect(r.pemaGot.size).toBeGreaterThan(0);
    expect(pema.mock.calls.length).toBeLessThan(40 * 3);
  });

  it('past the limit, PEMA parents bring the ring back: it stays PEMA and the fallback is never asked', async () => {
    const fb = vi.fn(tile());
    const pema = (k: number) => (k % 3 === 0 ? fail()() : tile()(k));
    const p = loadRing(keys(40), { pema, fallback: fb, pemaGap: (k) => tile()(`p${k}`) }, opts());
    await vi.advanceTimersByTimeAsync(20_000);
    const r = await p;
    expect(r.source).toBe('pema');
    expect(fb).not.toHaveBeenCalled();
    expect(r.missing).toEqual([]);
    expect([...r.got.values()].some((v) => v.startsWith('tp'))).toBe(true);
  });

  it('past the limit with the parents failing too, the whole ring is the fallback', async () => {
    const pema = (k: number) => (k % 3 === 0 ? fail()() : tile()(k));
    const p = loadRing(keys(40), { pema, fallback: (k) => tile()(`e${k}`), pemaGap: fail() }, opts());
    await vi.advanceTimersByTimeAsync(30_000);
    const r = await p;
    expect(r.source).toBe('fallback');
    expect([...r.got.values()].every((v) => v.startsWith('te'))).toBe(true);
  });

  it('a PASDA outage skips the parents and goes straight to the fallback', async () => {
    const gap = vi.fn(tile());
    const p = loadRing(keys(20), { pema: fail(50), fallback: (k) => tile()(`e${k}`), pemaGap: gap }, opts());
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await p).source).toBe('fallback');
    expect(gap).not.toHaveBeenCalled();
  });

  it('a server that hangs costs the deadline, not minutes', async () => {
    const hang = () => new Promise<string>(() => undefined);
    const p = loadRing(keys(49), { pema: hang, fallback: (k) => tile()(`e${k}`) }, { ...opts(), pemaMs: 4000, fallbackMs: 4000 });
    let r: Awaited<typeof p> | null = null;
    void p.then((x) => (r = x));
    await vi.advanceTimersByTimeAsync(3999);
    expect(r).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect(r!.source).toBe('fallback');
    expect(r!.got.size).toBe(49);
  });

  it('tiles still arriving at the deadline get a little more time', async () => {
    const at = [3900, 4500, 4600, 4700];
    const p = loadRing(keys(4), { pema: (k) => tile(at[k])(k), fallback: tile() }, { ...opts(), pemaMs: 4000 });
    await vi.advanceTimersByTimeAsync(10_000);
    const r = await p;
    expect(r.source).toBe('pema');
    expect(r.got.size).toBe(4);
  });

  it('fallback tiles past the deadline still come in later, through onLate', async () => {
    const lateSeen: number[] = [];
    const slow = (k: number) => tile(k === 3 ? 30_000 : 10)(`e${k}`);
    const p = loadRing(keys(4), { pema: fail(), fallback: slow, onLate: (k) => lateSeen.push(k) }, { ...opts(), pemaMs: 1000, fallbackMs: 2000 });
    await vi.advanceTimersByTimeAsync(10_000);
    const r = await p;
    expect(r.source).toBe('fallback');
    expect(r.missing).toEqual([3]);
    expect(lateSeen).toEqual([]);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(lateSeen).toEqual([3]);
  });

  it('a PASDA outage (fast failures) switches after a couple of retry waves', async () => {
    const p = loadRing(keys(49), { pema: fail(50), fallback: (k) => tile()(`e${k}`) }, opts());
    let at = -1;
    const t0 = Date.now();
    void p.then(() => (at = Date.now() - t0));
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await p).source).toBe('fallback');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(5000);
  });

  it('reports tiles as they arrive with their source', async () => {
    const seen: string[] = [];
    const p = loadRing(keys(4), { pema: tile(), fallback: tile(), onTile: (k, _t, s) => seen.push(`${k}:${s}`) }, opts());
    await vi.advanceTimersByTimeAsync(100);
    await p;
    expect(seen.sort()).toEqual(['0:pema', '1:pema', '2:pema', '3:pema']);
  });

  it('rejects when the scene closes', async () => {
    const ctl = new AbortController();
    const p = loadRing(keys(10), { pema: tile(1000), fallback: tile() }, { ...opts(), signal: ctl.signal }).catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(10);
    ctl.abort();
    await vi.advanceTimersByTimeAsync(10);
    expect(await p).toBe('aborted');
  });
});

describe('colour match', () => {
  const px = (rgb: number[][]) => new Uint8ClampedArray(rgb.flatMap((c) => [...c, 255]));

  it('statistics skip transparent pixels and merge', () => {
    const s = channelStats(new Uint8ClampedArray([10, 20, 30, 255, 30, 40, 50, 255, 200, 200, 200, 0]));
    expect(s.n).toBe(2);
    expect(s.mean).toEqual([20, 30, 40]);
    expect(s.std).toEqual([10, 10, 10]);
    const m = mergeStats([s, { mean: [40, 50, 60], std: [0, 0, 0], n: 2 }]);
    expect(m.n).toBe(4);
    expect(m.mean[0]).toBeCloseTo(30);
  });

  it('without overlap: the fixed leaf-off transform; it greys and warms a summer green', () => {
    expect(matchTransform(null, null)).toBe(LEAF_OFF);
    const d = px([[70, 120, 60]]);
    applyTransform(d, LEAF_OFF);
    const [r, g, b] = d;
    expect(g - r).toBeLessThan((120 - 70) / 2);
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(60 * 0.7);
    expect(Math.abs(g - 120)).toBeLessThan(20);
    expect(r).toBeGreaterThan(70);
  });

  it('with overlap: moves the fallback toward PEMA, gently and bounded', () => {
    const ref = { mean: [120, 115, 105] as [number, number, number], std: [40, 40, 40] as [number, number, number], n: 10000 };
    const src = { mean: [90, 130, 80] as [number, number, number], std: [40, 50, 40] as [number, number, number], n: 10000 };
    const t = matchTransform(ref, src);
    expect(t.kind).toBe('matched');
    const d = px([[90, 130, 80]]);
    applyTransform(d, t);
    // the mean pixel moves 70 % of the way, at most 22 levels
    expect(d[0]).toBe(90 + 21);
    expect(d[1]).toBeLessThan(130);
    expect(d[2]).toBeGreaterThan(80);
    for (const g of t.gain) expect(g).toBeGreaterThanOrEqual(0.85);
    const far = matchTransform({ ...ref, mean: [250, 0, 0] }, src);
    expect(Math.max(...far.offset.map((o, c) => Math.abs(src.mean[c] * far.gain[c] + o - src.mean[c])))).toBeLessThanOrEqual(22.0001);
  });
});

describe('aerialCredits', () => {
  it('names only the sources shown, and the colour adjustment', () => {
    expect(aerialCredits([{ sources: new Set(['pema']), adjust: null }, null])).toEqual(['Aerial PEMA via PASDA']);
    expect(aerialCredits([{ sources: new Set(['fallback']), adjust: 'fixed' }, { sources: new Set(['fallback']), adjust: 'fixed' }])).toEqual(['Aerial Esri, Maxar, Earthstar Geographics (colour adjusted)']);
    expect(aerialCredits([{ sources: new Set(['pema']), adjust: null }, { sources: new Set(['fallback']), adjust: 'matched' }])).toHaveLength(2);
    expect(aerialCredits([null, null])).toEqual([]);
  });
});

describe('shade lift', () => {
  const img = (w: number, h: number, f: (x: number, y: number) => number) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = f(x, y), i = (y * w + x) * 4;
      d[i] = v;
      d[i + 1] = v * 0.9;
      d[i + 2] = v * 0.85;
      d[i + 3] = 255;
    }
    return d;
  };

  it('leaves open ground alone and lifts a dark wood, at most LIFT.max', () => {
    const bright = img(40, 40, () => 140);
    const before = bright.slice();
    shadeLift(bright, 40, 40, 0.5);
    expect(bright).toEqual(before);
    const g = liftGain(img(40, 40, () => 60), 40, 40, 0.5);
    expect(g[820]).toBeCloseTo(Math.min(LIFT.max, (LIFT.target / (60 * (0.2126 + 0.7152 * 0.9 + 0.0722 * 0.85))) ** LIFT.power), 2);
    expect(liftGain(img(10, 10, () => 5), 10, 10, 0.5)[55]).toBeCloseTo(LIFT.max, 5);
  });

  it('is a smooth multiplier: the detail and hue stay', () => {
    // dark stripes on a dark ground (trunk shadows): their ratio to the ground is kept
    const d = img(64, 64, (x) => (x % 8 < 2 ? 30 : 70));
    shadeLift(d, 64, 64, 0.11);
    const at = (x: number) => d[(32 * 64 + x) * 4];
    expect(at(33) / at(32)).toBeCloseTo(1, 1);
    expect(at(32) / at(34)).toBeGreaterThan(0.4);
    expect(at(32) / at(34)).toBeLessThan(0.5);
    expect(at(34)).toBeGreaterThan(70);
    const i = (32 * 64 + 34) * 4;
    expect(d[i + 1] / d[i]).toBeCloseTo(0.9, 1);
  });

  it('pixel size: about 11 cm at z20 in Pittsburgh', () => {
    expect(tilePxM(20, 40.45)).toBeCloseTo(0.1136, 3);
  });
});
