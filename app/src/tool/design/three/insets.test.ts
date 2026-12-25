import { describe, expect, it } from 'vitest';
import { freeAspect, freeShift, useViewInsets } from './insets';

describe('the 3D pane with cards over its sides', () => {
  it('is the plain pane with nothing over it', () => {
    expect(freeAspect(1200, 800, 0, 0)).toBeCloseTo(1.5);
    expect(freeShift(0, 0)).toBe(0);
  });
  it('fits the cottage in the part left free and centres it there', () => {
    expect(freeAspect(1440, 800, 340, 340)).toBeCloseTo(760 / 800);
    expect(freeShift(340, 340)).toBe(0);
    // one card on the left only: the free part's middle is half a card to the right
    expect(freeAspect(1000, 800, 300, 0)).toBeCloseTo(700 / 800);
    expect(freeShift(300, 0)).toBe(150);
    expect(freeShift(0, 300)).toBe(-150);
  });
  it('never fits into nothing when the cards cover the pane', () => {
    expect(freeAspect(500, 800, 340, 340)).toBeCloseTo(160 / 800);
    expect(freeAspect(100, 800, 340, 340)).toBeCloseTo(100 / 800);
  });
  it('takes numbers that are not sizes as no cover', () => {
    expect(freeAspect(1200, 800, NaN, -50)).toBeCloseTo(1.5);
    expect(freeShift(NaN, -50)).toBe(0);
  });
  it('keeps whole pixels and leaves the store alone when nothing changed', () => {
    const s = useViewInsets.getState();
    s.set(300.4, 0);
    const a = useViewInsets.getState();
    expect([a.left, a.right]).toEqual([300, 0]);
    a.set(300.2, 0);
    expect(useViewInsets.getState()).toBe(a);
    a.set(0, 0);
    expect(useViewInsets.getState().left).toBe(0);
  });
});
