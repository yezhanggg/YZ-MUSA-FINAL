import { describe, expect, it } from 'vitest';
import type { Pt } from '../../lib/fitBox';
import { blankDoc, type DesignDoc } from '../design/model';
import { saveDesign } from '../design/persist';
import { useDesign } from '../design/store';
import { defaultFacing, designForBox, duskGlow, lotDesign, orientRing, resizeRing, sidesOf, watchLotDesign } from './designCottage';

const lat = 40.44;
const mx = 111320 * Math.cos((lat * Math.PI) / 180);
const my = 110540;
const c: Pt = [-79.93, lat];
/** A w (east-west) x d (north-south) box, turned `deg` degrees, starting at `start`, clockwise or not. */
function box(w: number, d: number, deg = 0, start = 0, cw = false): Pt[] {
  const a = (deg * Math.PI) / 180;
  let pts = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  if (cw) pts = [pts[0], pts[3], pts[2], pts[1]];
  pts = [...pts.slice(start), ...pts.slice(0, start)];
  const r = pts.map(([x, y]) => [c[0] + (x * Math.cos(a) - y * Math.sin(a)) / mx, c[1] + (x * Math.sin(a) + y * Math.cos(a)) / my] as Pt);
  return [...r, r[0]];
}
const toM = (p: Pt) => [(p[0] - c[0]) * mx, (p[1] - c[1]) * my];
const lotDoc = (lotId: string, w = 9, d = 6): DesignDoc => {
  const doc = blankDoc({ w, d });
  return { ...doc, meta: { ...doc.meta, lotId } };
};

describe('orientRing', () => {
  for (const [start, cw] of [[0, false], [1, false], [2, true], [3, true]] as const) {
    it(`front on the side facing the camera (ring from corner ${start}, ${cw ? 'clockwise' : 'counter-clockwise'})`, () => {
      // Camera to the south: the 9 m south side is the front, west to east.
      const r = orientRing(box(9, 6, 0, start, cw), { w: 9, d: 6 }, [0, -1]);
      const [o, p1, , p3] = r.map(toM);
      expect(o[0]).toBeCloseTo(-4.5, 3);
      expect(o[1]).toBeCloseTo(-3, 3);
      expect(p1[0]).toBeCloseTo(4.5, 3);
      expect(p3[1]).toBeCloseTo(3, 3);
      // Camera to the north: the north side, east to west.
      const n = orientRing(box(9, 6, 0, start, cw), { w: 9, d: 6 }, [0.2, 1]).map(toM);
      expect(n[0][0]).toBeCloseTo(4.5, 3);
      expect(n[0][1]).toBeCloseTo(3, 3);
      expect(n[1][0]).toBeCloseTo(-4.5, 3);
    });
  }
  it('a design whose front is the short side puts it on a short side', () => {
    const r = orientRing(box(9, 6), { w: 6, d: 9 }, [1, -0.2]).map(toM);
    // The east side (6 m long), south to north.
    expect(r[0][0]).toBeCloseTo(4.5, 3);
    expect(r[0][1]).toBeCloseTo(-3, 3);
    expect(r[1][1]).toBeCloseTo(3, 3);
  });
  it('without a camera: today\'s door side', () => {
    const f = defaultFacing(box(9, 6));
    const r = orientRing(box(9, 6), { w: 9, d: 6 }).map(toM);
    const n = [r[1][1] - r[0][1], -(r[1][0] - r[0][0])];
    expect(n[0] * f[0] + n[1] * f[1]).toBeGreaterThan(0);
  });
});

describe('designForBox', () => {
  it('applies when the sizes match (either way round), not otherwise unless chosen', () => {
    expect(designForBox(lotDoc('L'), box(9, 6))).toBeTruthy();
    expect(designForBox(lotDoc('L'), box(6.2, 9.3))).toBeTruthy();
    expect(designForBox(lotDoc('L'), box(12, 6))).toBeNull();
    const own = designForBox(lotDoc('L'), box(12, 6), { useSize: true })!;
    expect(own.ownSize).toBe(true);
    const [a, b] = sidesOf(own.ring);
    expect([a, b].sort()).toEqual([expect.closeTo(6, 3), expect.closeTo(9, 3)]);
    expect(designForBox(null, box(9, 6))).toBeNull();
  });
  it('resizeRing keeps the centre and the orientation', () => {
    const r = resizeRing(box(12, 5, 30), { w: 9, d: 6 }).map(toM);
    const cx = (r[0][0] + r[2][0]) / 2, cy = (r[0][1] + r[2][1]) / 2;
    expect(cx).toBeCloseTo(0, 3);
    expect(cy).toBeCloseTo(0, 3);
    expect((Math.atan2(r[1][1] - r[0][1], r[1][0] - r[0][0]) * 180) / Math.PI).toBeCloseTo(30, 3);
    expect(Math.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1])).toBeCloseTo(9, 3);
  });
});

describe('the lot\'s design', () => {
  it('saved, or the studio\'s open doc when newer; live updates', async () => {
    const saved = lotDesign('nope');
    expect(saved).toBeNull();
    const d = lotDoc('LOT-1');
    saveDesign(d);
    expect(lotDesign('LOT-1')?.id).toBe(d.id);
    const seen: (string | undefined)[] = [];
    const stop = watchLotDesign('LOT-1', (x) => seen.push(x?.name), 5);
    useDesign.getState().load({ ...d, name: 'Edited', meta: { ...d.meta, updatedAt: new Date(Date.now() + 1000).toISOString() } });
    await new Promise((r) => setTimeout(r, 30));
    stop();
    expect(seen[0]).toBe(d.name);
    expect(seen.at(-1)).toBe('Edited');
  });
  it('dusk glow', () => {
    expect(duskGlow(1, 0.57)).toBe(0);
    expect(duskGlow(0.1, 0.05)).toBe(1);
    expect(duskGlow(0.4)).toBeGreaterThan(0);
  });
});
