import { describe, expect, it } from 'vitest';
import type { Pt } from '../../lib/fitBox';
import { cleanRing, cottageShadow } from './footprint';

const lat = 40.44;
const mx = 111320 * Math.cos((lat * Math.PI) / 180);
const my = 110540;
const toLL = (pts: [number, number][]): Pt[] => {
  const r = pts.map(([x, y]) => [-79.93 + x / mx, lat + y / my] as Pt);
  return [...r, r[0]];
};

describe('cleanRing', () => {
  it('drops small zig-zags and a spike, keeps the corners of a 10 x 8 m house', () => {
    const noisy = toLL([[0, 0], [3, 0.1], [5, -0.12], [7, 0.08], [10, 0], [10, 4], [10.05, 4.3], [10.9, 4.35], [10.05, 4.4], [10, 8], [0, 8]]);
    const out = cleanRing(noisy);
    expect(out[0]).toEqual(out[out.length - 1]);
    expect(out.length - 1).toBe(4);
  });

  it('leaves a clean rectangle alone and keeps an L shape', () => {
    const rect = toLL([[0, 0], [10, 0], [10, 8], [0, 8]]);
    expect(cleanRing(rect)).toHaveLength(5);
    const ell = toLL([[0, 0], [10, 0], [10, 4], [5, 4], [5, 8], [0, 8]]);
    expect(cleanRing(ell)).toHaveLength(7);
  });
});

describe('cottageShadow', () => {
  it('falls away from the sun and covers the footprint', () => {
    const ring = toLL([[0, 0], [9, 0], [9, 6], [0, 6]]);
    const s = cottageShadow(ring, 3, 5, 180, 45); // sun due south: the shadow runs north
    const ys = s.map((p) => (p[1] - lat) * my);
    expect(Math.max(...ys)).toBeCloseTo(6 + 3, 1); // the eave's shadow, 3 m past the north wall
    expect(Math.min(...ys)).toBeCloseTo(0, 6);
  });
});
