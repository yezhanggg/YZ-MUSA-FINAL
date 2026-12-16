import { describe, expect, it } from 'vitest';
import { BAND_M, bandMask, boxAverage } from './winterGround';
import type { P2 } from './ground';

describe('lot band mask', () => {
  const lot: P2[] = [[0, 0], [10, 0], [10, 30], [0, 30]];
  const at = (m: NonNullable<ReturnType<typeof bandMask>>, x: number, y: number) => {
    const i = Math.floor(((x - m.x0) / (m.x1 - m.x0)) * m.w), j = Math.floor(((y - m.y0) / (m.y1 - m.y0)) * m.h);
    return m.data[j * m.w + i];
  };

  it('is full inside the lot and falls smoothly to nothing 15 m out', () => {
    const m = bandMask([lot], BAND_M, 0.5)!;
    expect(m.x0).toBeCloseTo(-16);
    expect(m.y1).toBeCloseTo(46);
    expect(at(m, 5, 15)).toBe(255);
    expect(at(m, 0.3, 0.3)).toBe(255);
    const near = at(m, -2, 15), mid = at(m, -7.5, 15), far = at(m, -14, 15);
    expect(near).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(far);
    expect(mid).toBeGreaterThan(110);
    expect(mid).toBeLessThan(145);
    expect(at(m, -15.8, 15)).toBe(0);
    expect(at(m, 5, 45.8)).toBe(0);
  });

  it('takes every ring and refuses too few points', () => {
    const m = bandMask([lot, [[40, 0], [50, 0], [50, 10]]], BAND_M, 1)!;
    expect(at(m, 48, 2)).toBe(255);
    expect(at(m, 23, 15)).toBeGreaterThan(0);
    expect(bandMask([[[0, 0], [1, 1]]])).toBeNull();
  });
});

describe('box average', () => {
  it('means k x k blocks, ragged edges included', () => {
    const w = 3, h = 2;
    const px = new Uint8ClampedArray(w * h * 4);
    [10, 20, 90, 30, 40, 200].forEach((v, i) => px.set([v, v / 2, 0, 255], i * 4));
    const a = boxAverage(px, w, h, 2);
    expect([a.w, a.h]).toEqual([2, 1]);
    expect(a.data[0]).toBe(25);
    expect(a.data[1]).toBe(12);
    expect(a.data[4]).toBe(145);
    expect(a.data[7]).toBe(255);
  });
});
