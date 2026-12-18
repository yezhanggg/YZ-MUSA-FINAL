import { describe, expect, it } from 'vitest';
import { blankDoc, EXT_WALL, newId, type DesignDoc, type Opening, type RoofForm } from '../model';
import { eaveOf, ridgeOf } from '../exterior';
import { axonScene, iso, isoDepth } from './axon';
import { elevationOf, facePoint, GRADE, longAxis, project, roofModel, sectionOf, SIDES } from './elevation';
import { areaSummary, openingSchedule, sizeText } from './schedules';
import { printHtml } from './exporter';

const H = EXT_WALL / 2;
/** 9 x 6 m box; blankDoc walls: 0 back (a left), 1 right, 2 front (a at the right), 3 left (a at the front). */
function doc(form: RoofForm = 'gable', ridgeAxis: 'x' | 'y' = 'x', stories: 1 | 2 = 1): DesignDoc {
  const d = blankDoc({ w: 9, d: 6, stories });
  d.footprint.roof = { form, pitchDeg: 30, ridgeAxis, overhang: 0.3 };
  return d;
}
const open = (d: DesignDoc, wall: number, t: number, o: Partial<Opening> = {}): Opening => ({
  id: newId('o'), wallId: d.walls[wall].id, kind: 'window', type: 'window.casement', t, width: 1, height: 1.2, sill: 0.9, ...o,
});
const k30 = Math.tan(Math.PI / 6);

describe('elevation projection', () => {
  it('maps sides the way exterior.ts does (front t = x, back t = w - x, left t = y, right t = d - y)', () => {
    const d = doc();
    const p = { x: 2, y: 1, z: 0.5 };
    expect(project(d, 'front', p)).toEqual({ t: 2, z: 0.5, depth: 5 });
    expect(project(d, 'back', p)).toEqual({ t: 7, z: 0.5, depth: 1 });
    expect(project(d, 'left', p)).toEqual({ t: 1, z: 0.5, depth: 2 });
    expect(project(d, 'right', p)).toEqual({ t: 5, z: 0.5, depth: 7 });
    for (const s of SIDES) {
      const fp = facePoint(d, s, 1.5);
      expect(project(d, s, { ...fp, z: 0 }).t).toBeCloseTo(1.5, 9);
      expect(project(d, s, { ...fp, z: 0 }).depth).toBeCloseTo(0, 9);
    }
  });

  it('puts openings on their side at the right t, sill and size', () => {
    const d = doc();
    d.openings = [
      open(d, 2, 3, { kind: 'door', type: 'door.single', width: 0.9, height: 2.03, sill: 0 }), // front, from the right end
      open(d, 0, 2), // back
      open(d, 3, 1), // left, from the front end going up the screen
    ];
    const front = elevationOf(d, 'front');
    expect(front.openings).toHaveLength(1);
    expect(front.openings[0].kind).toBe('door');
    expect(front.openings[0].t).toBeCloseTo(9 - H - 3, 6); // t = x
    const back = elevationOf(d, 'back');
    expect(back.openings[0].t).toBeCloseTo(9 - (H + 2), 6); // t = w - x
    const left = elevationOf(d, 'left');
    expect(left.openings[0].t).toBeCloseTo(6 - H - 1, 6); // t = y
    expect(left.openings[0].sill).toBeCloseTo(0.9, 6);
    expect(elevationOf(d, 'right').openings).toHaveLength(0);
  });

  it('adds the level height to sills on a second story', () => {
    const d = doc('gable', 'x', 2);
    const up = d.walls.findIndex((w) => w.level === 1 && w.a.y > 5); // upper front wall
    d.openings = [open(d, up, 2)];
    const e = elevationOf(d, 'front');
    expect(e.openings[0].sill).toBeCloseTo(d.footprint.ceiling + d.footprint.floorDepth + 0.9, 6);
    expect(e.floors).toEqual([d.footprint.ceiling + d.footprint.floorDepth]);
  });
});

describe('roof outline per form', () => {
  it('gable along x: a rectangle from the eave side, a triangle from the gable end', () => {
    const d = doc('gable', 'x');
    const r = roofModel(d);
    const eave = eaveOf(d);
    expect(r.ridge).toBeCloseTo(ridgeOf(d.footprint, eave), 9);
    expect(r.ridge).toBeCloseTo(eave + 3 * k30, 9);
    expect(r.top).toBeCloseTo(r.ridge + 0.18 / Math.cos(Math.PI / 6), 9);
    const front = elevationOf(d, 'front');
    // Seen from the front the wall is a plain rectangle up to the eave.
    expect(Math.max(...front.wall.map((p) => p.z))).toBeCloseTo(eave, 9);
    // The roof spans the overhangs and reaches the top.
    expect(front.t0).toBeCloseTo(-0.3, 9);
    expect(front.t1).toBeCloseTo(9.3, 9);
    expect(Math.max(...front.roof.flatMap((p) => p.pts.map((q) => q.z)))).toBeCloseTo(r.top, 9);
    // From the left the wall rises to the gable apex at mid depth.
    const left = elevationOf(d, 'left');
    const apex = left.wall.reduce((a, b) => (b.z > a.z ? b : a));
    expect(apex.t).toBeCloseTo(3, 6);
    expect(apex.z).toBeCloseTo(eave + 3 * k30, 6);
  });

  it('gable along y turns the triangle to the front', () => {
    const d = doc('gable', 'y');
    const front = elevationOf(d, 'front');
    const apex = front.wall.reduce((a, b) => (b.z > a.z ? b : a));
    expect(apex.t).toBeCloseTo(4.5, 6);
    expect(apex.z).toBeCloseTo(eaveOf(d) + 4.5 * k30, 6);
  });

  it('hip: walls stop at the eave on every side, ridge from the short span', () => {
    const d = doc('hip');
    const r = roofModel(d);
    expect(r.ridge).toBeCloseTo(eaveOf(d) + 3 * k30, 9);
    for (const s of SIDES) expect(Math.max(...elevationOf(d, s, r).wall.map((p) => p.z))).toBeCloseTo(eaveOf(d), 9);
    expect(r.faces.filter((f) => f.kind === 'slope')).toHaveLength(4);
  });

  it('shed: high at the back, the side walls slope', () => {
    const d = doc('shed');
    const r = roofModel(d);
    expect(r.under(4, 0)).toBeCloseTo(eaveOf(d) + 6 * k30, 9);
    expect(r.under(4, 6)).toBeCloseTo(eaveOf(d), 9);
    const left = elevationOf(d, 'left');
    const hi = left.wall.reduce((a, b) => (b.z > a.z ? b : a));
    expect(hi.t).toBeCloseTo(0, 6); // left elevation t = y: the back is its left end
  });

  it('flat: the roof top is the slab over the eave', () => {
    const d = doc('flat');
    const r = roofModel(d);
    expect(r.top).toBeCloseTo(eaveOf(d) + 0.18, 9);
    expect(elevationOf(d, 'front').z0).toBeCloseTo(-GRADE, 9);
  });

  it('checks the lot height limit', () => {
    const d = doc();
    d.footprint.limits = { maxHeightM: 4 };
    const e = elevationOf(d, 'front');
    expect(e.limit?.ok).toBe(false);
    d.footprint.limits = { maxHeightM: 8 };
    expect(elevationOf(d, 'front').limit?.ok).toBe(true);
    expect(elevationOf(d, 'front').limit?.marginM).toBeCloseTo(8 - roofModel(d).top, 9);
  });
});

describe('sections', () => {
  it('cuts along the long axis through both end walls, with slab, footings and roof', () => {
    const d = doc();
    expect(longAxis(d)).toBe('x');
    const s = sectionOf(d);
    const walls = s.cut.filter((c) => c.kind === 'wall').sort((a, b) => a.pts[0].t - b.pts[0].t);
    expect(walls).toHaveLength(2);
    const ts = walls.map((w) => Math.min(...w.pts.map((p) => p.t))).sort((a, b) => a - b);
    expect(ts[0]).toBeCloseTo(0, 6);
    expect(Math.max(...walls[1].pts.map((p) => p.t))).toBeCloseTo(9, 6);
    // The gable end walls rise to the roof underside at the cut (mid depth = the ridge).
    expect(Math.max(...walls[0].pts.map((p) => p.z))).toBeCloseTo(roofModel(d).under(0, 3), 6);
    expect(s.cut.some((c) => c.kind === 'slab')).toBe(true);
    expect(s.cut.filter((c) => c.kind === 'footing')).toHaveLength(4);
    expect(s.cut.some((c) => c.kind === 'roof')).toBe(true);
  });

  it('shows a window the cut passes through as a gap and openings beyond', () => {
    const d = doc();
    d.openings = [open(d, 1, 3), open(d, 0, 4.5)]; // right wall at the cut, back wall beyond
    const s = sectionOf(d, 'x', 3);
    expect(s.cutOpenings).toHaveLength(1);
    expect(s.cutOpenings[0].z0).toBeCloseTo(0.9, 6);
    expect(s.beyond).toHaveLength(1);
    expect(s.beyond[0].t).toBeCloseTo(H + 4.5, 6);
  });

  it('cross section of a gable shows the roof triangle', () => {
    const d = doc();
    const s = sectionOf(d, 'y');
    const roof = s.cut.find((c) => c.kind === 'roof')!;
    const top = roof.pts.reduce((a, b) => (b.z > a.z ? b : a));
    expect(top.t).toBeCloseTo(3, 6);
  });
});

describe('schedules', () => {
  it('groups openings by type and size into marks', () => {
    const d = doc();
    d.openings = [
      open(d, 2, 3, { kind: 'door', type: 'door.single', width: 0.9144, height: 2.032, sill: 0 }),
      open(d, 0, 2),
      open(d, 0, 5),
      open(d, 3, 2, { width: 1.2 }),
    ];
    const s = openingSchedule(d);
    expect(s.rows.map((r) => [r.mark, r.count])).toEqual([['D1', 1], ['W1', 2], ['W2', 1]]);
    expect(s.rows[0].where).toBe('front');
    expect(sizeText(0.9144)).toBe(`3'-0"`);
    expect(s.markOf.size).toBe(4);
  });

  it('reports lot limits in the area summary', () => {
    const d = doc();
    d.footprint.limits = { maxFootprintM2: 50, maxAreaM2: 60 };
    const a = areaSummary(d, () => 48);
    expect(a.grossM2).toBeCloseTo(54, 6);
    expect(a.limits.find((l) => l.label === 'Footprint')?.ok).toBe(false);
    expect(a.limits.find((l) => l.label === 'Floor area')?.ok).toBe(true);
  });
});

describe('axonometric', () => {
  it('projects isometrically and orders far things first', () => {
    expect(iso(1, 0, 0).y).toBeLessThan(iso(0, 0, 0).y); // +x runs up the page
    expect(iso(0, 1, 0).y).toBeGreaterThan(iso(0, 0, 0).y); // +y (toward the front) runs down
    expect(isoDepth(9, 0, 0)).toBeGreaterThan(isoDepth(0, 6, 0)); // back-right is farthest
    const d = doc();
    const sc = axonScene(d, { cut: 1.2 });
    const depths = sc.things.filter((t) => t.kind !== 'lifted' && t.kind !== 'leader').map((t) => t.depth);
    for (let i = 1; i < depths.length; i++) expect(depths[i]).toBeLessThanOrEqual(depths[i - 1]);
    expect(sc.bounds.x1).toBeGreaterThan(sc.bounds.x0);
  });
});

describe('print document', () => {
  it('has one Tabloid landscape page per sheet', () => {
    const html = printHtml(['<svg></svg>', '<svg></svg>'], 'Set');
    expect(html).toContain('@page { size: 17in 11in; margin: 0; }');
    expect(html.match(/class="page"/g)).toHaveLength(2);
  });
});
