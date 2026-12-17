import { describe, expect, it } from 'vitest';
import { blankDoc } from '../model';
import { AXON_DIR, TOP_DIR } from './cameraMath';
import { calloutRoomOf, calloutTop, cutKey, docLevels, drawnTopOf, eaveOf, fitPointsOf, kneeHeight, viewSpec, wallHeight, wallTop } from './sceneView';
import { endsOf } from './wallMesh';
import { AXON_DIR as AX, basisOf, fitPoints } from './cameraMath';

const doc = blankDoc({ w: 7.3, d: 6.1 });
const [top, right, bottom, left] = doc.walls;

describe('viewSpec', () => {
  it('no cut-away: every level, full walls, roof on', () => {
    const s = viewSpec(doc, { cutaway: null, level: 0, camera: 'axon' }, AXON_DIR.theta);
    expect(s).toMatchObject({ levels: [0], cut: null, showRoof: true });
    expect(wallTop(doc, bottom, s)).toBeCloseTo(2.74, 9);
  });
  it('axon cut-away: front and left walls low, back and right walls full', () => {
    const s = viewSpec(doc, { cutaway: 1.2, level: 0, camera: 'axon' }, AXON_DIR.theta);
    expect(s.showRoof).toBe(false);
    expect(wallTop(doc, bottom, s)).toBeCloseTo(1.2, 9);
    expect(wallTop(doc, left, s)).toBeCloseTo(1.2, 9);
    expect(wallTop(doc, top, s)).toBeCloseTo(2.74, 9);
    expect(wallTop(doc, right, s)).toBeCloseTo(2.74, 9);
    expect(cutKey(doc, s).split(',').sort()).toEqual([bottom.id, left.id].sort());
  });
  it('turning round to the back cuts the back walls instead', () => {
    const s = viewSpec(doc, { cutaway: 1.2, level: 0, camera: 'orbit' }, AXON_DIR.theta + Math.PI);
    expect(wallTop(doc, top, s)).toBeCloseTo(1.2, 9);
    expect(wallTop(doc, bottom, s)).toBeCloseTo(2.74, 9);
  });
  it('from the top every wall is cut', () => {
    const s = viewSpec(doc, { cutaway: 1.2, level: 0, camera: 'top' }, TOP_DIR.theta);
    for (const w of doc.walls) expect(wallTop(doc, w, s)).toBeCloseTo(1.2, 9);
  });
  it('interior walls are cut on the cut level', () => {
    const inner = { ...top, id: 'wi', kind: 'interior' as const, a: { x: 3, y: 0.1 }, b: { x: 3, y: 6 } };
    const s = viewSpec(doc, { cutaway: 1.2, level: 0, camera: 'axon' }, AXON_DIR.theta);
    expect(wallTop(doc, inner, s)).toBeCloseTo(1.2, 9);
  });
  it('two storeys: the active level is cut, the one above is not drawn', () => {
    const two = blankDoc({ w: 7.3, d: 6.1, stories: 2 });
    expect(docLevels(two)).toEqual([0, 1]);
    const s = viewSpec(two, { cutaway: 1.2, level: 0, camera: 'axon' }, AXON_DIR.theta);
    expect(s.levels).toEqual([0]);
    const s1 = viewSpec(two, { cutaway: 1.2, level: 1, camera: 'axon' }, AXON_DIR.theta);
    expect(s1.levels).toEqual([0, 1]);
    const lower = two.walls.find((w) => w.level === 0 && w.id === two.walls[2].id)!;
    expect(wallTop(two, lower, s1)).toBeCloseTo(2.74, 9); // levels below the cut stay full
  });
  it('walking: full walls everywhere', () => {
    const s = viewSpec(doc, { cutaway: 1.2, level: 0, camera: 'walk' }, 0);
    expect(s.cut).toBeNull();
  });
});

describe('heights', () => {
  it('eave sits on the top level walls; a 1.5 storey loft adds a knee wall', () => {
    expect(eaveOf(doc).eave).toBeCloseTo(2.74, 9);
    expect(eaveOf(blankDoc({ w: 7.3, d: 6.1, stories: 2 })).eave).toBeCloseTo(2.74 * 2 + 0.3, 9);
    const loft = eaveOf(blankDoc({ w: 7.3, d: 6.1, stories: 1.5 }));
    expect(loft.kneeFrom).toBeCloseTo(2.74, 9);
    expect(loft.eave).toBeGreaterThan(2.74 + 0.3);
  });
});

describe('fitting the drawing', () => {
  const ends = endsOf(doc.walls);
  it('cut-away points reach the back wall top but not over the cut front walls', () => {
    const spec = viewSpec(doc, { cutaway: 1.2, level: 0, camera: 'axon' }, AX.theta);
    const pts = fitPointsOf(doc, spec, ends);
    expect(Math.max(...pts.map((p) => p[1]))).toBeCloseTo(2.74, 6);
    const front = pts.filter((p) => p[2] > 6.05 && p[0] < 7.0); // the full right wall reaches the front-right corner
    expect(Math.max(...front.map((p) => p[1]))).toBeCloseTo(1.2, 6);
    expect(drawnTopOf(doc, spec)).toBeCloseTo(2.74, 6);
  });
  it('the points frame tighter than the bounding box', () => {
    const spec = viewSpec(doc, { cutaway: 1.2, level: 0, camera: 'axon' }, AX.theta);
    const pts = fitPointsOf(doc, spec, ends);
    const tight = fitPoints(pts, AX.theta, AX.phi, 0.6, 0);
    const box: [number, number, number][] = [];
    for (const x of [0, 7.3]) for (const y of [-0.25, 2.74]) for (const z of [0, 6.1]) box.push([x, y, z]);
    const loose = fitPoints(box, AX.theta, AX.phi, 0.6, 0);
    expect(tight.viewH).toBeLessThanOrEqual(loose.viewH + 1e-9);
    expect(basisOf(AX.theta, AX.phi).up[1]).toBeGreaterThan(0);
  });
  it('callouts clear the full back walls, not the cut height', () => {
    expect(calloutTop(doc, 1.2, 0)).toBeCloseTo(2.74, 6);
    expect(calloutTop(doc, 1.2, 0, 'top')).toBeCloseTo(1.2, 6);
    const lifted = { ...doc, items: [{ id: 'a', type: 'art.frame', level: 0, pos: { x: 3, y: 0.3 }, rot: 0, size: { w: 1, d: 0.04, h: 0.7 }, elev: 1.3, lift: true }] };
    const spec = viewSpec(lifted, { cutaway: 1.2, level: 0, camera: 'axon' }, AX.theta);
    const pts = fitPointsOf(lifted, spec, ends, { lifted: true });
    expect(Math.max(...pts.map((p) => p[1]))).toBeCloseTo(2.74 + 0.9 + 0.7 + 0.5, 6);
  });
});

describe('loft walls (1.5 storeys) and callout room', () => {
  const loft = () => {
    const d = blankDoc({ w: 8, d: 6, stories: 1.5 });
    const t = 0.075;
    const up = [
      { id: 'k1', level: 1, a: { x: t, y: t }, b: { x: 8 - t, y: t }, thickness: 0.15, kind: 'exterior' as const, height: 1.07 },
      { id: 'g1', level: 1, a: { x: 8 - t, y: t }, b: { x: 8 - t, y: 6 - t }, thickness: 0.15, kind: 'exterior' as const },
      { id: 'r1', level: 1, a: { x: 2, y: 2 }, b: { x: 5, y: 2 }, thickness: 0.1, kind: 'interior' as const, height: 0.91 },
    ];
    return { ...d, walls: [...d.walls, ...up] };
  };
  it('knee walls keep their height, gable ends stop at the knee, guard rails stay 0.91 m', () => {
    const doc = loft();
    expect(kneeHeight(doc)).toBe(1.07);
    expect(wallHeight(doc, doc.walls.find((w) => w.id === 'k1')!)).toBe(1.07);
    expect(wallHeight(doc, doc.walls.find((w) => w.id === 'g1')!)).toBe(1.07);
    expect(wallHeight(doc, doc.walls.find((w) => w.id === 'r1')!)).toBe(0.91);
    expect(wallHeight(doc, doc.walls[0])).toBe(doc.footprint.ceiling);
  });
  it('the eave sits on the knee walls', () => {
    const doc = loft();
    const fp = doc.footprint;
    expect(eaveOf(doc).eave).toBeCloseTo(fp.ceiling + fp.floorDepth + 1.07, 9);
    expect(eaveOf(doc).kneeFrom).toBeUndefined();
  });
  it('callout room covers the tallest lifted piece', () => {
    const d = blankDoc({ w: 6, d: 5 });
    const it = { id: 'a', type: 'x', level: 0, pos: { x: 1, y: 1 }, rot: 0, size: { w: 1, d: 1, h: 1.6 }, elev: 0, lift: true };
    const spec = viewSpec(d, { cutaway: 1.2, level: 0, camera: 'axon' }, AXON_DIR.theta);
    expect(calloutRoomOf({ ...d, items: [it] }, spec)).toBeCloseTo(0.9 + 1.6 + 0.5, 9);
  });
});
