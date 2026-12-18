import { describe, expect, it } from 'vitest';
import { blankDoc, ftOf, mOf, newId, type Footprint } from '../model';
import { roleOf, doorClear, doorOp, windowClear } from './roles';
import { clearestPoint, levelPlan, wideArea } from './rooms';
import { KNEE_M, floorAreaM2, floorAreasM2, headroomAt, pitchForRise, ridgeM, roofRiseM, wallTopM } from './shell';
import { roofMesh } from '../three/roofMesh';

const fp = (over: Partial<Footprint> = {}): Footprint => ({ ...blankDoc({ w: mOf(30), d: mOf(20) }).footprint, ...over });

describe('shell heights and floor', () => {
  it('one story: walls to the ceiling, a gable over the short side', () => {
    const f = fp({ ceiling: mOf(9), roof: { form: 'gable', pitchDeg: 45, ridgeAxis: 'x', overhang: 0.3 } });
    expect(ftOf(wallTopM(f))).toBeCloseTo(9);
    expect(ftOf(roofRiseM(f))).toBeCloseTo(10); // half of 20 ft at 45 degrees
    expect(ftOf(ridgeM(f))).toBeCloseTo(19);
    expect(roofRiseM({ ...f, roof: { ...f.roof, form: 'shed' } })).toBeCloseTo(2 * roofRiseM(f));
    expect(roofRiseM({ ...f, roof: { ...f.roof, form: 'flat' } })).toBe(0);
  });
  it('pitchForRise inverts the rise', () => {
    const f = fp();
    const p = pitchForRise(f, 1.7);
    expect(roofRiseM({ ...f, roof: { ...f.roof, pitchDeg: p } })).toBeCloseTo(1.7, 6);
  });
  it('two stories double the floor; a loft counts only where the roof is 5 ft up', () => {
    const f = fp();
    expect(floorAreaM2({ ...f, stories: 2 })).toBeCloseTo(2 * f.w * f.d);
    const loft = { ...f, stories: 1.5 as const, roof: { form: 'gable' as const, pitchDeg: 45, ridgeAxis: 'x' as const, overhang: 0.3 } };
    const [, up] = floorAreasM2(loft);
    // 5 ft headroom from KNEE_M + s: s >= 1.524 - KNEE_M from each eave side.
    const band = f.d - 2 * (mOf(5) - KNEE_M);
    expect(up).toBeCloseTo(f.w * band, 0);
    expect(headroomAt(loft, 1, { x: 1, y: f.d / 2 })).toBeCloseTo(KNEE_M + f.d / 2);
    expect(headroomAt(loft, 0, { x: 1, y: 0.1 })).toBe(loft.ceiling);
  });
});

describe('rooms from walls', () => {
  it('a rectangular room is measured to the wall faces exactly', () => {
    const doc = blankDoc({ w: mOf(30), d: mOf(20) });
    const x = 0.15 + mOf(7) + 0.05;
    const withWall = { ...doc, walls: [...doc.walls, { id: newId('w'), level: 0, a: { x, y: 0.075 }, b: { x, y: doc.footprint.d - 0.075 }, thickness: 0.1, kind: 'interior' as const }] };
    const lp = levelPlan(withWall, 0);
    expect(lp.spaces).toHaveLength(2);
    const left = lp.spaces.find((s) => s.box.x0 < 1)!;
    expect(left.rect).toBe(true);
    expect(ftOf(left.box.x1 - left.box.x0)).toBeCloseTo(7, 3);
    expect(left.minDimM).toBeCloseTo(mOf(7), 4);
    expect(wideArea(lp, left.index, mOf(7))).toBeCloseTo(left.areaM2, 6);
    // The blank doc's room seed lands in the bigger space.
    expect(lp.roomSpace.size).toBe(1);
    expect(clearestPoint(lp, left.index, () => false).r).toBeCloseTo(mOf(7) / 2, 1);
  });
  it('the grid is cached per walls array (moving furniture does not redraw it)', () => {
    const doc = blankDoc({ w: 7, d: 6 });
    expect(levelPlan(doc, 0).label).toBe(levelPlan({ ...doc, items: [] }, 0).label);
  });
});

describe('roles and openings', () => {
  it('reads the id first, so tags cannot mislead it', () => {
    expect(roleOf('kitchen.sink', { id: 'kitchen.sink', name: 'Sink base', category: 'kitchen', tags: ['sink', 'basin'] } as never)).toBe('sink');
    expect(roleOf('bath.pedestal', { id: 'bath.pedestal', name: 'Pedestal sink', category: 'bath' } as never)).toBe('lav');
    expect(roleOf('bed.queen')).toBe('bed');
    expect(roleOf('light.table')).toBe('light');
    expect(roleOf('stool.counter')).toBe('stool');
    expect(roleOf('stair.ship')).toBe('ladder');
  });
  it('net clear openings by how a window opens', () => {
    expect(windowClear({ type: 'window.casement', width: 0.914, height: 1.22 }).op).toBe('casement');
    expect(windowClear({ type: 'window.doublehung', width: 0.914, height: 1.22 }).h).toBeCloseTo(0.53, 2);
    expect(windowClear({ type: 'window.picture', width: 2, height: 1.5 }).area).toBe(0);
  });
  it('door kinds by id: a single door swings even when tagged "passage"', () => {
    const cat = { id: 'door.single', name: 'Door', category: 'door', tags: ['door', 'swing', 'passage'], opening: { kind: 'door', defaultSill: 0, swing: true } } as never;
    expect(doorOp({ type: 'door.single', kind: 'door' }, false, cat)).toBe('swing');
    expect(doorOp({ type: 'door.pocket', kind: 'door' }, false)).toBe('pocket');
    expect(doorOp({ type: 'door.slider', kind: 'door' }, true)).toBe('patio');
    expect(doorOp({ type: 'opening.arch', kind: 'opening' }, false)).toBe('opening');
    expect(doorClear({ width: 0.914 }, 'swing')).toBeCloseTo(0.864, 3);
  });
});

describe('shell matches three/roofMesh (shed direction, hip span)', () => {
  const base = (form: 'shed' | 'hip' | 'gable', ridgeAxis: 'x' | 'y', w = 8, d = 6): Footprint => ({
    w, d, stories: 1.5, ceiling: 2.74, floorDepth: 0.3, roof: { form, pitchDeg: 30, ridgeAxis, overhang: 0.3 },
  });
  const meshTop = (fp: Footprint) => {
    const eave = wallTopM(fp);
    const r = roofMesh({ w: fp.w, d: fp.d, ...fp.roof, overhang: 0, eave, wallT: 0.15, thick: 0 });
    return r.top;
  };
  for (const ax of ['x', 'y'] as const) {
    it(`shed (${ax}): high at span 0, low at the far side; ridge = mesh top`, () => {
      const fp = base('shed', ax);
      const at0 = headroomAt(fp, 1, ax === 'x' ? { x: 4, y: 0 } : { x: 0, y: 3 });
      const atFar = headroomAt(fp, 1, ax === 'x' ? { x: 4, y: fp.d } : { x: fp.w, y: 3 });
      expect(at0).toBeGreaterThan(atFar);
      expect(atFar).toBeCloseTo(KNEE_M, 9);
      expect(ridgeM(fp)).toBeCloseTo(meshTop(fp), 6);
    });
    it(`hip (${ax}) uses min(w, d) whatever ridgeAxis says; ridge = mesh top`, () => {
      const fp = base('hip', ax);
      expect(roofRiseM(fp)).toBeCloseTo((Math.min(fp.w, fp.d) / 2) * Math.tan(Math.PI / 6), 9);
      expect(ridgeM(fp)).toBeCloseTo(meshTop(fp), 6);
      // the middle of the plan is under the ridge
      expect(headroomAt(fp, 1, { x: 4, y: 3 })).toBeCloseTo(KNEE_M + 3 * Math.tan(Math.PI / 6), 9);
    });
    it(`gable (${ax}): ridge = mesh top`, () => {
      const fp = base('gable', ax);
      expect(ridgeM(fp)).toBeCloseTo(meshTop(fp), 6);
    });
  }
});
