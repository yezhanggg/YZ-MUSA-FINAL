import { describe, expect, test } from 'vitest';
import { FINISHES } from './finishes';
import { fbm, paintFinish, tileOf } from './paint';
import { hatchDefsSvg, hatchFill, hatchId, hatchSpec } from './hatches';

/**
 * Colour step across the wrap edge, compared with the steps between neighbouring columns (rows) inside the tile.
 * A seam would be a step bigger than any inside one (plank joints and grout lines make big inside steps on purpose).
 */
function seamRatio(f: (typeof FINISHES)[number], axis: 'x' | 'y') {
  const { buf: B } = paintFinish(f, 160);
  const at = (x: number, y: number) => {
    const i = y * B.W + x;
    return B.r[i] + B.g[i] + B.b[i];
  };
  const N = axis === 'x' ? B.W : B.H, M = axis === 'x' ? B.H : B.W;
  const step = (k0: number, k1: number) => {
    let s = 0;
    for (let m = 0; m < M; m++) s += Math.abs(axis === 'x' ? at(k1, m) - at(k0, m) : at(m, k1) - at(m, k0));
    return s / M;
  };
  let maxInner = 0;
  for (let k = 0; k < N - 1; k++) maxInner = Math.max(maxInner, step(k, k + 1));
  return step(N - 1, 0) / Math.max(maxInner, 1e-6);
}

describe('procedural textures', () => {
  test('noise is periodic', () => {
    expect(fbm(0, 0.3, 3, 5, 4, 7)).toBeCloseTo(fbm(1, 0.3, 3, 5, 4, 7), 9);
    expect(fbm(0.2, 0, 3, 5, 4, 7)).toBeCloseTo(fbm(0.2, 1, 3, 5, 4, 7), 9);
  });

  test('every finish paints, deterministically, in range', () => {
    for (const f of FINISHES) {
      const a = paintFinish(f, 64), b = paintFinish(f, 64);
      expect(a.buf.r, f.id).toEqual(b.buf.r);
      let bad = 0;
      for (let i = 0; i < a.buf.r.length; i++) if (!(a.buf.r[i] >= 0 && a.buf.r[i] <= 1.3 && Number.isFinite(a.buf.h[i]))) bad++;
      expect(bad, f.id).toBe(0);
      const t = tileOf(f.tex);
      expect(t.w, f.id).toBeGreaterThan(0.05);
      expect(t.h, f.id).toBeGreaterThan(0.05);
    }
  });

  test('textures tile without a seam', () => {
    for (const f of FINISHES) {
      expect(seamRatio(f, 'x'), `${f.id} x`).toBeLessThanOrEqual(1.05);
      expect(seamRatio(f, 'y'), `${f.id} y`).toBeLessThanOrEqual(1.05);
    }
  });

  test('real sizes: an oak plank row is 7.5 in, a subway tile 6 x 3 in', () => {
    const oak = FINISHES.find((f) => f.id === 'floor.oak')!;
    expect(tileOf(oak.tex).h / 6).toBeCloseTo(7.5 * 0.0254, 6);
    const sub = FINISHES.find((f) => f.id === 'tile.subway.white')!;
    expect(tileOf(sub.tex).w).toBeCloseTo(8 * 6 * 0.0254, 6);
  });
});

describe('plan hatches', () => {
  test('patterns for hatched finishes, none for paint', () => {
    expect(hatchFill('floor.oak')).toBe(`url(#${hatchId('floor.oak')})`);
    expect(hatchFill('wall.paint.white')).toBe('none');
    expect(hatchFill(undefined)).toBe('none');
    const oak = hatchSpec('floor.oak', 100)!;
    expect(oak.h).toBeCloseTo(4 * 7.5 * 2.54, 3); // four 7.5 in rows, in cm
    expect(hatchSpec('floor.oak.herringbone')!.rotate).toBe(45);
    const svg = hatchDefsSvg(['floor.oak', 'floor.porcelain.light', 'floor.concrete'], { unit: 50 });
    expect(svg.match(/<pattern /g)).toHaveLength(3);
    expect(svg).toContain('#2b3a9e');
  });
});
