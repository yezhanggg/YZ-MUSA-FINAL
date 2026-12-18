import { describe, expect, it } from 'vitest';
import { AXON_DIR, TOP_DIR, anglesOf, basisOf, boxCorners, calloutFitStep, dirOf, finitePoints, fitPoints, lerpAngle, lerpPose, perspDistance, planToward, positionOf, type Pose } from './cameraMath';

describe('camera directions', () => {
  it('axon looks from the front-left, above', () => {
    const o = dirOf(AXON_DIR.theta, AXON_DIR.phi);
    expect(o[0]).toBeLessThan(0); // left = −X
    expect(o[2]).toBeGreaterThan(0); // front = +Z (plan y = d)
    expect(Math.asin(o[1]) * (180 / Math.PI)).toBeCloseTo(35, 6); // elevation
  });
  it('top view keeps plan up at screen up', () => {
    const { up, right } = basisOf(TOP_DIR.theta, TOP_DIR.phi);
    expect(up[2]).toBeCloseTo(-1, 3); // screen up = −Z = plan y decreasing
    expect(right[0]).toBeCloseTo(1, 6);
  });
  it('basis is orthonormal', () => {
    const { right, up, fwd } = basisOf(-0.7, 0.9);
    const d = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    expect(d(right, up)).toBeCloseTo(0, 9);
    expect(d(right, fwd)).toBeCloseTo(0, 9);
    expect(d(up, fwd)).toBeCloseTo(0, 9);
    expect(d(up, up)).toBeCloseTo(1, 9);
  });
  it('anglesOf inverts positionOf', () => {
    const p: Pose = { target: [1, 2, 3], theta: -0.8, phi: 1.0, viewH: 10, fov: 40 };
    const a = anglesOf(positionOf(p), p.target);
    expect(a.theta).toBeCloseTo(-0.8, 9);
    expect(a.phi).toBeCloseTo(1.0, 9);
    expect(a.dist).toBeCloseTo(perspDistance(10, 40), 9);
  });
  it('planToward matches the camera side in plan', () => {
    const t = planToward(AXON_DIR.theta);
    expect(t.x).toBeLessThan(0);
    expect(t.y).toBeGreaterThan(0);
  });
});

describe('fitPoints', () => {
  const pts = boxCorners([0, 0, 0], [7.3, 2.74, 6.1]);
  it('every corner lands inside the view with the margin', () => {
    for (const aspect of [0.6, 1, 1.8]) {
      const { target, viewH } = fitPoints(pts, AXON_DIR.theta, AXON_DIR.phi, aspect, 0.1);
      const { right, up } = basisOf(AXON_DIR.theta, AXON_DIR.phi);
      for (const p of pts) {
        const q = [p[0] - target[0], p[1] - target[1], p[2] - target[2]];
        const r = q[0] * right[0] + q[1] * right[1] + q[2] * right[2];
        const u = q[0] * up[0] + q[1] * up[1] + q[2] * up[2];
        expect(Math.abs(u)).toBeLessThanOrEqual((viewH / 2) * 0.8 + 1e-9);
        expect(Math.abs(r)).toBeLessThanOrEqual(((viewH * aspect) / 2) * 0.8 + 1e-9);
      }
    }
  });
  it('a wide view is limited by height, a tall one by width', () => {
    const wide = fitPoints(pts, TOP_DIR.theta, TOP_DIR.phi, 3, 0);
    const tall = fitPoints(pts, TOP_DIR.theta, TOP_DIR.phi, 0.5, 0);
    expect(wide.viewH).toBeCloseTo(6.1, 3);
    expect(tall.viewH).toBeCloseTo(7.3 / 0.5, 3);
    expect(wide.target[0]).toBeCloseTo(3.65, 6);
    expect(wide.target[2]).toBeCloseTo(3.05, 3);
  });
});

describe('moves', () => {
  it('angles go the short way round', () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
    expect(lerpAngle(-0.5, 0.5, 0.5)).toBeCloseTo(0, 9);
  });
  it('pose ends match, orthographic ends use the stand-in fov', () => {
    const a: Pose = { target: [0, 0, 0], theta: -0.78, phi: 0.96, viewH: 12, fov: 0 };
    const b: Pose = { target: [1, 1, 1], theta: -0.5, phi: 1.1, viewH: 8, fov: 40 };
    expect(lerpPose(a, b, 0).fov).toBeCloseTo(3, 9);
    expect(lerpPose(a, b, 1).fov).toBeCloseTo(40, 9);
    expect(lerpPose(a, b, 1).viewH).toBeCloseTo(8, 9);
    expect(lerpPose(a, b, 0.5).viewH).toBeCloseTo(Math.sqrt(96), 9);
  });
});

describe('finitePoints (refit guard, QA #3)', () => {
  it('treats a missing list as empty and drops non-finite points', () => {
    expect(finitePoints(undefined)).toEqual([]);
    expect(finitePoints(null)).toEqual([]);
    const ok: [number, number, number][] = [[0, 0, 0], [1, 2, 3]];
    expect(finitePoints(ok)).toBe(ok);
    expect(finitePoints([[0, 0, 0], [NaN, 1, 1], [1, Infinity, 0], [2, 2, 2]])).toEqual([[0, 0, 0], [2, 2, 2]]);
  });
  it('fitting nothing gives a usable default pose', () => {
    const f = fitPoints(finitePoints(undefined), AXON_DIR.theta, AXON_DIR.phi, 1.5);
    expect(f.target.every(Number.isFinite)).toBe(true);
    expect(f.viewH).toBeGreaterThan(0);
  });
});

describe('fitPoints with a top pad (callouts on, D16b)', () => {
  const pts = boxCorners([0, 0, 0], [7, 3, 5]);
  const screenY = (target: [number, number, number], viewH: number, p: [number, number, number]) => {
    const { up } = basisOf(AXON_DIR.theta, AXON_DIR.phi);
    const u = (p[0] - target[0]) * up[0] + (p[1] - target[1]) * up[1] + (p[2] - target[2]) * up[2];
    return 0.5 - u / viewH; // share of the view from the top
  };
  it('no pad is the plain fit', () => {
    expect(fitPoints(pts, AXON_DIR.theta, AXON_DIR.phi, 1.4, 0.05, 0)).toEqual(fitPoints(pts, AXON_DIR.theta, AXON_DIR.phi, 1.4, 0.05));
  });
  it('keeps the top band clear and the margin at the bottom', () => {
    const pad = 84 / 800;
    for (const aspect of [0.6, 1.1, 1.6, 2.4]) {
      const { target, viewH } = fitPoints(pts, AXON_DIR.theta, AXON_DIR.phi, aspect, 0.05, pad);
      const ys = pts.map((p) => screenY(target, viewH, p));
      expect(Math.min(...ys)).toBeGreaterThanOrEqual(0.05 + pad - 1e-9);
      expect(Math.max(...ys)).toBeLessThanOrEqual(1 - 0.05 + 1e-9);
    }
  });
  it('a pad zooms out no more than it needs', () => {
    const a = fitPoints(pts, AXON_DIR.theta, AXON_DIR.phi, 2.5, 0.05, 0);
    const b = fitPoints(pts, AXON_DIR.theta, AXON_DIR.phi, 2.5, 0.05, 0.1);
    expect(b.viewH).toBeGreaterThan(a.viewH);
    expect(b.viewH).toBeLessThanOrEqual(a.viewH * (0.9 / 0.8) + 1e-9);
  });
  it('a silly pad is clamped', () => {
    const f = fitPoints(pts, AXON_DIR.theta, AXON_DIR.phi, 1, 0.05, Number.NaN);
    expect(f).toEqual(fitPoints(pts, AXON_DIR.theta, AXON_DIR.phi, 1, 0.05));
    expect(Number.isFinite(fitPoints(pts, AXON_DIR.theta, AXON_DIR.phi, 1, 0.05, 5).viewH)).toBe(true);
  });
});

describe('calloutFitStep (no oscillation)', () => {
  const base = { topPx: 120, leftPx: 40, rightPx: 760, width: 800, padPx: 84 };
  it('a new set fits once; none resets', () => {
    expect(calloutFitStep({ key: '', grows: 0 }, { ...base, key: 'a,b' })).toBe('fit');
    expect(calloutFitStep({ key: 'a,b', grows: 0 }, { ...base, key: 'a,b,c' })).toBe('fit');
    expect(calloutFitStep({ key: 'a,b', grows: 2 }, { ...base, key: '' })).toBe('reset');
    expect(calloutFitStep({ key: '', grows: 0 }, { ...base, key: '' })).toBe('hold');
  });
  it('the same set grows only while crowded, inside a tolerance band', () => {
    const st = { key: 'a', grows: 0 };
    expect(calloutFitStep(st, { ...base, key: 'a' })).toBe('hold');
    expect(calloutFitStep(st, { ...base, key: 'a', topPx: 80 })).toBe('hold'); // within 6 px
    expect(calloutFitStep(st, { ...base, key: 'a', topPx: 40 })).toBe('grow');
    expect(calloutFitStep(st, { ...base, key: 'a', leftPx: -20 })).toBe('grow');
    expect(calloutFitStep(st, { ...base, key: 'a', rightPx: 830 })).toBe('grow');
  });
  it('never shrinks and stops after maxGrows', () => {
    expect(calloutFitStep({ key: 'a', grows: 3 }, { ...base, key: 'a', topPx: 10 })).toBe('hold');
    // Lots of room is not a reason to move for the same set.
    expect(calloutFitStep({ key: 'a', grows: 1 }, { ...base, key: 'a', topPx: 400 })).toBe('hold');
  });
  it('a loop of measurements settles', () => {
    let st = { key: '', grows: 0 };
    let top = 30, moves = 0;
    for (let i = 0; i < 50; i++) {
      const s = calloutFitStep(st, { ...base, key: 'x', topPx: top });
      if (s === 'hold') continue;
      moves++;
      st = s === 'fit' ? { key: 'x', grows: 0 } : { key: 'x', grows: st.grows + 1 };
      top = Math.min(110, top + 30); // each fit gives the row more room
    }
    expect(moves).toBeLessThanOrEqual(4);
  });
});
