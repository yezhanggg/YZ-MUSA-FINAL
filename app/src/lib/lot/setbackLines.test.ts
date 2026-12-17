// The Setbacks check measures each lot line against the setback the pipeline cut the buildable ground with, and a
// measured shortfall fails even on ground the pipeline left open. Two Pittsburgh lots of tract 42003565200 (build of
// Dec 15, 2026, today scenario only, __fixtures__/setback_lines.json):
//  - 1104 W North Ave (42003-0022R00287000000): a row house, both side lines party walls (no side yard, 0 ft in the
//    pipeline). The check read "It is 0 ft from the side lot line. The rule asks for 10 ft." and passed.
//  - 1324 Marvista St (42003-0022B00093000000): a twin, one side line a party wall. A 16 x 24 ft unit at the tool's
//    spot stood 4.49 ft from the other side line (5 ft asked: the saved outline is simplified and the box is tested a
//    little smaller), and the check passed with a failing sentence.
import { describe, expect, it } from 'vitest';
import raw from './__fixtures__/setback_lines.json';
import { type BoxSpec } from '../fitBox';
import { boxToLine, frameOf, lineFeet, type Pt } from './geometry';
import { setNearBuildings } from './near';
import type { AreaGeom, LotRecord } from './types';
import { unitVerdict, type UnitInput } from './verdict';

const ROW = '42003-0022R00287000000';
const CREEP = '42003-0022B00093000000';
const FIX = raw as unknown as { lots: LotRecord[]; near: Record<string, AreaGeom[]> };

function lotOf(id: string): LotRecord {
  const lot = structuredClone(FIX.lots.find((l) => l.lot.id === id)!);
  setNearBuildings(lot, FIX.near[id]);
  return lot;
}

const cottage = (over: Partial<UnitInput> = {}): UnitInput => ({ type: 'detached_new', width_ft: 20, depth_ft: 30, position: 'best', scenario: 'today', ...over });
const setbacks = (lot: LotRecord, u: UnitInput) => unitVerdict(lot, u).checks.find((c) => c.key === 'setbacks')!;

function boxOfRing(lot: LotRecord, ring: Pt[]): BoxSpec {
  const f = frameOf(lot);
  const p = ring.slice(0, 4).map((c) => f.toFeet(c));
  const x = p.reduce((s, q) => s + q[0], 0) / 4, y = p.reduce((s, q) => s + q[1], 0) / 4;
  const a = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]), b = Math.hypot(p[2][0] - p[1][0], p[2][1] - p[1][1]);
  const along = a >= b ? [p[1][0] - p[0][0], p[1][1] - p[0][1]] : [p[2][0] - p[1][0], p[2][1] - p[1][1]];
  return { x, y, width: Math.min(a, b), depth: Math.max(a, b), angle: (Math.atan2(along[1], along[0]) * 180) / Math.PI };
}

/** Distance from the placed box to each lot line of a role, ft. */
function toLines(lot: LotRecord, ring: Pt[], role: 'side' | 'rear' | 'front'): number[] {
  const box = boxOfRing(lot, ring);
  return (lot.lot.edges ?? []).filter((e) => e.role === role).map((e) => boxToLine(box, lineFeet(e.line, frameOf(lot))));
}

describe('a party wall has no side yard (1104 W North Ave, a row house)', () => {
  it('the check passes and says why, never "the rule asks for 10 ft" with a pass', () => {
    const lot = lotOf(ROW);
    expect(lot.lot.edges!.filter((e) => e.role === 'side').every((e) => e.party_wall)).toBe(true);
    const v = unitVerdict(lot, cottage());
    expect(v.status).toBe('fits');
    const c = v.checks.find((x) => x.key === 'setbacks')!;
    expect(c.pass).toBe(true);
    expect(c.text).not.toMatch(/The rule asks for/);
    expect(c.text).toMatch(/party wall/);
  });

  it('a measured side setback below the rule fails, even on the open ground, when the line is not a party wall', () => {
    const at = unitVerdict(lotOf(ROW), cottage()).placed!;
    const lot = lotOf(ROW);
    for (const e of lot.lot.edges!) delete e.party_wall;
    // The same spot, which is on the pipeline's open ground, now measured against a 10 ft side yard.
    const c = setbacks(lot, cottage({ position: { lon: at.center[0], lat: at.center[1] }, angle_deg: at.angle_deg }));
    expect(c.pass).toBe(false);
    expect(c.text).toMatch(/from the side lot line\. The rule asks for 10 ft\./);
  });

  it('the rear setback still holds on a party-wall lot', () => {
    const lot = lotOf(ROW);
    const v = unitVerdict(lot, cottage());
    const rear = Math.min(...toLines(lot, v.placed!.ring as Pt[], 'rear'));
    expect(rear).toBeGreaterThanOrEqual(lot.rules.today!.setback_rear_ft! - 0.5);
  });
});

describe('the tool’s spot keeps every setback (1324 Marvista St)', () => {
  const small = (o: Partial<UnitInput> = {}) => cottage({ width_ft: 16, depth_ft: 24, ...o });
  it('the spot found keeps the side yard within the tolerance and the check agrees', () => {
    const lot = lotOf(CREEP);
    const v = unitVerdict(lot, small());
    expect(v.status).toBe('fits');
    const side = Math.min(...toLines(lot, v.placed!.ring as Pt[], 'side').filter((_, i) => !lot.lot.edges!.filter((e) => e.role === 'side')[i].party_wall));
    expect(side).toBeGreaterThanOrEqual(lot.rules.today!.setback_side_ft! - 0.5);
    const c = v.checks.find((x) => x.key === 'setbacks')!;
    expect(c.pass).toBe(true);
    expect(c.text).not.toMatch(/The rule asks for/);
  });

  it('a unit put by hand into the side yard fails the setbacks', () => {
    const lot = lotOf(CREEP);
    const v = unitVerdict(lot, small());
    const f = frameOf(lot);
    const side = lot.lot.edges!.find((e) => e.role === 'side' && !e.party_wall)!;
    const line = lineFeet(side.line, f);
    // Midpoint of the side line, moved 6 ft inward toward the placed spot: the 16 ft wide box reaches 2 ft from the line.
    const mid: Pt = [(line[0][0] + line[line.length - 1][0]) / 2, (line[0][1] + line[line.length - 1][1]) / 2];
    const spot = f.toFeet(v.placed!.center as Pt);
    const d = Math.hypot(spot[0] - mid[0], spot[1] - mid[1]);
    const at: Pt = [mid[0] + ((spot[0] - mid[0]) * 6) / d, mid[1] + ((spot[1] - mid[1]) * 6) / d];
    const [lon, lat] = f.toLonLat(at);
    const c = setbacks(lot, small({ position: { lon, lat }, angle_deg: v.placed!.angle_deg }));
    expect(c.pass).toBe(false);
    expect(c.text).toMatch(/side lot line\. The rule asks for 5 ft\./);
  });
});
