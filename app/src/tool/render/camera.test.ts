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
  const lot: P2[] = [[-5, -15], [5, -15], [5, 15], [-5, 15]];
  const flat = () => 3;

  it('stands south-west of a north-south lot, 35 degrees up, looking at the ground', () => {
    const cam = defaultCamera(DEFAULT_VIEW, lot, [], flat);
    expect(cam.longBearingDeg).toBeCloseTo(180);
    expect(cam.cameraBearingDeg).toBeCloseTo(215);
    expect(cam.target).toEqual([0, 0, 3]);
    const [dx, dy, dz] = [cam.eye[0] - cam.target[0], cam.eye[1] - cam.target[1], cam.eye[2] - cam.target[2]];
    expect(dx).toBeLessThan(0);
    expect(dy).toBeLessThan(0);
    expect((Math.atan2(dz, Math.hypot(dx, dy)) * 180) / Math.PI).toBeCloseTo(35, 6);
  });

  it('is the closest camera that keeps the grown rectangle in view', () => {
    const cam = defaultCamera(DEFAULT_VIEW, lot, [], flat);
    const corners: P3[] = growRect(minAreaRect(lot), 12).map(([x, y]) => [x, y, 3]);
    expect(inView(cam.eye, cam.target, corners, 38, 1.6)).toBe(true);
    const k = (cam.distance - 0.5) / cam.distance;
    const nearer: P3 = [cam.target[0] + (cam.eye[0] - cam.target[0]) * k, cam.target[1] + (cam.eye[1] - cam.target[1]) * k, cam.target[2] + (cam.eye[2] - cam.target[2]) * k];
    expect(inView(nearer, cam.target, corners, 38, 1.6)).toBe(false);
  });

  it('a narrow screen moves the camera back; a wide one keeps the stills distance', () => {
    const wide = defaultCamera(DEFAULT_VIEW, lot, [], flat, 2.4);
    const still = defaultCamera(DEFAULT_VIEW, lot, [], flat, 1.6);
    const tall = defaultCamera(DEFAULT_VIEW, lot, [], flat, 0.8);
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
