import { describe, expect, it } from 'vitest';
import { blankDoc, EXT_WALL, newId, type DesignDoc, type Opening } from './model';
import { eaveOf, exteriorSpec, glazedDoor, ridgeOf, sideOf, sizeMatches } from './exterior';

const H = EXT_WALL / 2;
/** Blank 9 x 6 m box; walls in blankDoc order: back (y = h, a at the left), right, front (a at the right), left. */
function doc(stories: 1 | 2 = 1): DesignDoc {
  return blankDoc({ w: 9, d: 6, stories });
}
const open = (d: DesignDoc, wall: number, t: number, o: Partial<Opening> = {}): Opening => ({
  id: newId('o'), wallId: d.walls[wall].id, kind: 'window', type: 'window.casement', t, width: 1, height: 1.2, sill: 0.9, ...o,
});

describe('exteriorSpec', () => {
  it('puts each opening on its side with t from the left end seen from outside', () => {
    const d = doc();
    d.openings = [
      open(d, 2, 3, { kind: 'door', type: 'door.single', width: 0.9, height: 2.03, sill: 0 }), // front, a = right end
      open(d, 0, 2), // back, a = left end on the plan
      open(d, 3, 1), // left, from (h, d - h) up the screen
      open(d, 1, 1.5), // right, from (w - h, h) down
    ];
    const s = exteriorSpec(d);
    const by = Object.fromEntries(s.openings.map((o) => [o.wall, o]));
    // Front: t = x; the door sits 3 m from the right end's centre line point (w - h).
    expect(by.front.t).toBeCloseTo(9 - H - 3, 6);
    expect(by.front.kind).toBe('door');
    // Back: t = w - x.
    expect(by.back.t).toBeCloseTo(9 - (H + 2), 6);
    // Left: t = y (the wall runs from y = d - h upward).
    expect(by.left.t).toBeCloseTo(6 - H - 1, 6);
    // Right: t = d - y.
    expect(by.right.t).toBeCloseTo(6 - (H + 1.5), 6);
    expect(s.openings.map((o) => o.wall)).toEqual(['front', 'right', 'back', 'left']);
    expect(by.back.sill).toBeCloseTo(0.9, 6);
  });

  it('skips inside walls and keeps openings within their side', () => {
    const d = doc();
    d.walls.push({ id: 'in1', level: 0, a: { x: 4, y: H }, b: { x: 4, y: 6 - H }, thickness: 0.1, kind: 'interior' });
    d.openings = [{ id: 'o1', wallId: 'in1', kind: 'door', type: 'door.single', t: 2, width: 0.8, height: 2, sill: 0 }, open(d, 2, 0.1, { width: 2 })];
    const s = exteriorSpec(d);
    expect(s.openings).toHaveLength(1);
    expect(s.openings[0].t).toBeLessThanOrEqual(9 - 1 + 1e-9);
    expect(s.openings[0].t).toBeGreaterThanOrEqual(1 - 1e-9);
  });

  it('upper floor sills count from the ground floor', () => {
    const d = doc(2);
    const up = d.walls.findIndex((w) => w.level === 1);
    d.openings = [open(d, up, 3, { sill: 0.8 })];
    const s = exteriorSpec(d);
    expect(s.openings[0].level).toBe(1);
    expect(s.openings[0].sill).toBeCloseTo(2.74 + 0.3 + 0.8, 6);
    expect(s.eave).toBeCloseTo(2 * 2.74 + 0.3, 6);
  });

  it('roof: eave, ridge per form, pitch', () => {
    const d = doc();
    expect(eaveOf(d)).toBeCloseTo(2.74, 9);
    const t30 = Math.tan(Math.PI / 6);
    // blankDoc 9 x 6: ridge along x, across = d.
    expect(exteriorSpec(d).ridge).toBeCloseTo(2.74 + (t30 * 6) / 2, 3);
    expect(ridgeOf({ ...d.footprint, roof: { ...d.footprint.roof, form: 'shed' } }, 2.74)).toBeCloseTo(2.74 + t30 * 6, 6);
    expect(ridgeOf({ ...d.footprint, roof: { ...d.footprint.roof, form: 'flat' } }, 2.74)).toBe(2.74);
    expect(ridgeOf({ ...d.footprint, roof: { ...d.footprint.roof, form: 'hip', ridgeAxis: 'y' } }, 2.74)).toBeCloseTo(2.74 + t30 * 3, 6);
    const loft = { ...d, footprint: { ...d.footprint, stories: 1.5 as const } };
    expect(eaveOf(loft)).toBeCloseTo(2.74 + 0.3 + 1, 6);
    expect(exteriorSpec({ ...d, footprint: { ...d.footprint, roof: { ...d.footprint.roof, form: 'flat' } } }).roof.pitchDeg).toBe(0);
  });

  it('colours come from the finishes (unknown ids fall back to the standard)', () => {
    const d = doc();
    expect(exteriorSpec(d).colors.ids).toEqual({ exterior: 'ext.bnb.white', roof: 'roof.seam.charcoal', trim: 'trim.white' });
    d.finishes = { exterior: 'ext.brick.red', roof: 'roof.asphalt.brown', trim: 'trim.black' };
    const c = exteriorSpec(d).colors;
    expect(c.siding).toBe('#9a4b36');
    expect(c.roof).toBe('#6d6152');
    expect(c.trim).toBe('#232425');
    expect(c.sidingTex).toBe('brick');
    d.finishes = { exterior: 'ext.nope' };
    expect(exteriorSpec(d).colors.ids.exterior).toBe('ext.bnb.white');
  });

  it('sideOf, sizeMatches, glazedDoor', () => {
    const d = doc();
    expect(sideOf(d, d.walls[2], { t: 1 })?.wall).toBe('front');
    expect(sizeMatches({ w: 9, d: 6 }, 6.2, 8.8)).toBe(true);
    expect(sizeMatches({ w: 9, d: 6 }, 9, 7)).toBe(false);
    expect(glazedDoor('door.slider')).toBe(true);
    expect(glazedDoor('door.single')).toBe(false);
  });
});
