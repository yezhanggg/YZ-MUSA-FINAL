import { describe, expect, it } from 'vitest';
import { PATTERN_STEPS, patternScale } from './houseLook';

describe('patternScale', () => {
  it('is life size up close', () => {
    expect(patternScale(0.005)).toEqual([1, 1, 0]);
    expect(patternScale(0.015)).toEqual([1, 1, 0]);
  });
  it('stops at the largest step far away', () => {
    const top = PATTERN_STEPS[PATTERN_STEPS.length - 1];
    expect(patternScale(0.2)).toEqual([top, top, 0]);
    expect(patternScale(5)).toEqual([top, top, 0]);
  });
  it('draws two neighbouring steps in between, the share of the second from 0 to 1', () => {
    for (let m = 0.016; m < 0.05; m += 0.001) {
      const [a, b, k] = patternScale(m);
      expect(PATTERN_STEPS).toContain(a);
      expect(PATTERN_STEPS).toContain(b);
      expect(b).toBeGreaterThanOrEqual(a);
      expect(k).toBeGreaterThanOrEqual(0);
      expect(k).toBeLessThanOrEqual(1);
    }
  });
  it('never jumps: a step hands over to the next where its share reaches 1', () => {
    // the scale shown, as a blend of the two steps, only grows with distance and has no step in it
    const shown = (m: number) => {
      const [a, b, k] = patternScale(m);
      return a + (b - a) * k;
    };
    let last = shown(0.01);
    for (let m = 0.01; m < 0.08; m += 0.0002) {
      const v = shown(m);
      expect(v).toBeGreaterThanOrEqual(last - 1e-9);
      expect(v - last).toBeLessThan(0.05);
      last = v;
    }
  });
  it('falls back to life size for a size that is not a number', () => {
    expect(patternScale(NaN)).toEqual([1, 1, 0]);
    expect(patternScale(-1)).toEqual([1, 1, 0]);
  });
});
