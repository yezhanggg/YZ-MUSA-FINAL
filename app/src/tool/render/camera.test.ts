import { describe, expect, it } from 'vitest';
import { bearingOf, DEFAULT_VIEW, defaultCamera, growRect, inView, minAreaRect, readViewSpec, type P2, type P3 } from './camera';

const rot = ([x, y]: P2, deg: number): P2 => {
  const a = (deg * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};

describe('minimum-area rectangle', () => {
  it('finds a turned rectangle and its long side toward the south', () => {
    const lot: P2[] = [[-5, -15], [5, -15], [5, 15], [-5, 15]].map((p) => rot(p as P2, 30));
    const r = minAreaRect([...lot, [0, 0], [1, 2]]);
    expect(r.length).toBeCloseTo(30, 6);
    expect(r.width).toBeCloseTo(10, 6);
    expect(r.long[1]).toBeLessThan(0);
    // The long axis is the north axis turned 30 degrees counter-clockwise: toward the south, bearing 180 - 30.
    expect(bearingOf(r.long)).toBeCloseTo(150, 6);
  });

  it('grows by the margin on every side', () => {
    const r = minAreaRect([[0, 0], [20, 0], [20, 10], [0, 10]]);
    const g = growRect(r, 2);
    const xs = g.map((p) => p[0]), ys = g.map((p) => p[1]);
    expect(Math.min(...xs)).toBeCloseTo(-2);
    expect(Math.max(...xs)).toBeCloseTo(22);
    expect(Math.min(...ys)).toBeCloseTo(-2);
    expect(Math.max(...ys)).toBeCloseTo(12);
  });
});

describe('default camera', () => {
  // A north-south lot, house at the north end, cottage in the south backyard.
  const lot: P2[] = [[-5, -15], [5, -15], [5, 15], [-5, 15]];
  const flat = () => 3;
  const cot: P2[] = [[-2, -12], [2, -12], [2, -8], [-2, -8]];
  const main: P2 = [0, 9];

  it('stands at the backyard end, on the sun side, 35 degrees up, looking at the ground', () => {
    const cam = defaultCamera(DEFAULT_VIEW, lot, cot, flat, 1.6, { main });
    // Long side signed from the house toward the cottage: south.
    expect(cam.longBearingDeg).toBeCloseTo(180);
    // South turned 35 degrees toward the south-west sun.
    expect(cam.cameraBearingDeg).toBeCloseTo(215);
    const [dx, dy, dz] = [cam.eye[0] - cam.target[0], cam.eye[1] - cam.target[1], cam.eye[2] - cam.target[2]];
    expect(dx).toBeLessThan(0);
    expect(dy).toBeLessThan(0);
    expect((Math.atan2(dz, Math.hypot(dx, dy)) * 180) / Math.PI).toBeCloseTo(35, 6);
    expect(cam.target[2]).toBe(3);
  });

  it('a cottage at the north end puts the camera at the north end; a morning sun turns it east', () => {
    const north: P2[] = cot.map(([x, y]) => [x, -y]);
    const cam = defaultCamera(DEFAULT_VIEW, lot, north, flat, 1.6, { main: [0, -9], sunDir: [0.6, 0.5, -0.6] });
    expect(cam.longBearingDeg).toBeCloseTo(0);
    expect(cam.cameraBearingDeg).toBeCloseTo(35);
  });

  it('is the closest camera that keeps the grown rectangle in view', () => {
    const slope = ([, y]: P2) => 0.2 * y;
    const cam = defaultCamera(DEFAULT_VIEW, lot, cot, slope, 1.6, { main });
    const corners: P3[] = growRect(minAreaRect(lot), 12).map(([x, y]) => [x, y, 0.2 * y]);
    expect(inView(cam.eye, cam.target, corners, 38, 1.6)).toBe(true);
    const k = (cam.distance - 0.05) / cam.distance;
    const nearer: P3 = [cam.target[0] + (cam.eye[0] - cam.target[0]) * k, cam.target[1] + (cam.eye[1] - cam.target[1]) * k, cam.target[2] + (cam.eye[2] - cam.target[2]) * k];
    expect(inView(nearer, cam.target, corners, 38, 1.6)).toBe(false);
  });

  it('keeps the main building in view at its height', () => {
    const base = defaultCamera(DEFAULT_VIEW, lot, cot, flat, 1.6, { main });
    const house: P3[] = [[-4, 6, 13], [4, 6, 13], [4, 14, 13], [-4, 14, 13]];
    const cam = defaultCamera(DEFAULT_VIEW, lot, cot, flat, 1.6, { main, keep: house });
    expect(cam.distance).toBeGreaterThanOrEqual(base.distance);
    expect(inView(cam.eye, cam.target, house, 38, 1.6)).toBe(true);
  });

  it('a narrow screen moves the camera back; a wide one keeps the stills distance', () => {
    const wide = defaultCamera(DEFAULT_VIEW, lot, cot, flat, 2.4, { main });
    const still = defaultCamera(DEFAULT_VIEW, lot, cot, flat, 1.6, { main });
    const tall = defaultCamera(DEFAULT_VIEW, lot, cot, flat, 0.8, { main });
    expect(wide.distance).toBeCloseTo(still.distance, 6);
    expect(tall.distance).toBeGreaterThan(still.distance);
  });

  it('the target takes the cottage corners into the centroid', () => {
    const cam = defaultCamera(DEFAULT_VIEW, lot, [[0, 10], [2, 10], [2, 14], [0, 14]], flat);
    expect(cam.target[0]).toBeCloseTo(0.5);
    expect(cam.target[1]).toBeCloseTo(6);
  });

  it('reads view.json and fills gaps from the defaults', () => {
    const v = readViewSpec({ camera: { elevationDeg: 40 }, sun: { dir: [0, 1, 0], intensity: 'x' } });
    expect(v.camera.elevationDeg).toBe(40);
    expect(v.camera.vFovDeg).toBe(38);
    expect(v.sun.dir).toEqual([0, 1, 0]);
    expect(v.sun.intensity).toBe(4);
    expect(readViewSpec(null)).toEqual(DEFAULT_VIEW);
  });
});
