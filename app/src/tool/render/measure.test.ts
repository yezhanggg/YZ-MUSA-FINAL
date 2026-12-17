// The 3D view's measurements: the distances are the panel's (unitMeasures gives the Setbacks and Distance from the
// house checks' own numbers), the points they run between are that far apart, and the dimension drawing labels the
// unit's sides and ridge. The three showcase lots: Beacon and Venture from the fixtures, Alice from the lot records
// on disk when they are there.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixture } from '../../lib/lot/__fixtures__';
import { unitVerdict, unitMeasures, type UnitInput } from '../../lib/lot/verdict';
import { areaFeet, boxToArea, boxToLine, lineFeet } from '../../lib/lot/geometry';
import { loadLot, type Fetcher } from '../../lib/lot/load';
import type { LotRecord, Scenario } from '../../lib/lot/types';
import { DEFAULT_UNIT, unitInput } from '../testState';
import { dimensions, gapText, sideText } from './measure';
import { fileNameOf, slugOf } from './saveImage';

const LOTS = resolve(process.env.LOT_DATA_DIR ?? resolve(homedir(), 'musa-drive/lots'));
const BASE = 'file:///lots/';
const fileFetch: Fetcher = async (url) => {
  const path = resolve(LOTS, ...url.slice(BASE.length).split('/'));
  return path.startsWith(LOTS) && existsSync(path) ? new Response(readFileSync(path)) : new Response('missing', { status: 404 });
};
const ALICE = { lot: '42003-0033F00236000000', tract: '42003300100' };
const hasAlice = existsSync(resolve(LOTS, 'pittsburgh/detail', `${ALICE.tract}.json.gz`));

const input = (scenario: Scenario, over: Partial<UnitInput> = {}): UnitInput => ({ ...unitInput(DEFAULT_UNIT, scenario), ...over });

function checkLot(lot: LotRecord, scenario: Scenario) {
  const u = input(scenario);
  const v = unitVerdict(lot, u);
  const m = unitMeasures(lot, u);
  expect(m).not.toBeNull();
  const value = (k: string) => v.checks.find((c) => c.key === k)?.value ?? null;
  // The house: the Distance from the house check's own number.
  expect(m!.house?.dist ?? null).toBe(value('separation'));
  // The Setbacks check's number is the setback line's, or the nearest line's when they are the same.
  const sb = value('setbacks');
  if (sb !== null) expect(m!.setback?.dist ?? m!.lotLine!.dist).toBe(sb);
  // The nearest lot line: the shortest of the lot's lines, never farther than the setback line.
  const edges = (lot.lot.edges ?? []).map((e) => boxToLine(m!.box, lineFeet(e.line, m!.frame)));
  if (edges.length) expect(m!.lotLine!.dist).toBe(Math.min(...edges));
  if (sb !== null) expect(m!.lotLine!.dist).toBeLessThanOrEqual(sb);
  // The points are that far apart (feet).
  for (const g of [m!.lotLine, m!.setback, m!.house]) {
    if (!g?.from || !g.to) continue;
    expect(Math.hypot(g.to[0] - g.from[0], g.to[1] - g.from[1])).toBeCloseTo(g.dist, 6);
  }
  // The house distance is boxToArea's to a main building.
  const mains = lot.buildings.filter((b) => b.role === 'main');
  if (mains.length && m!.house) expect(m!.house.dist).toBe(Math.min(...mains.map((b) => boxToArea(m!.box, areaFeet(b.polygon, m!.frame)))));
  // The box is the unit the site view draws: its sides are the tested size.
  expect([m!.box.width, m!.box.depth].sort((a, b) => a - b)).toEqual([DEFAULT_UNIT.width, DEFAULT_UNIT.depth].sort((a, b) => a - b));
  return { v, m: m! };
}

describe('measurements match the panel', () => {
  for (const [name, fx] of [
    ['5459 Beacon St', 'easy_fit'],
    ['405 Venture St (steep)', 'steep_slope'],
  ] as const) {
    for (const sc of ['today', 'hb2186'] as Scenario[]) {
      it(`${name}, ${sc}`, () => {
        const lot = fixture(fx);
        if (!lot.rules[sc]) return;
        checkLot(lot, sc);
      });
    }
  }

  it.skipIf(!hasAlice)('305 Alice St (lot records on disk)', async () => {
    const lot = await loadLot(ALICE.lot, ALICE.tract, { baseUrl: BASE, fetch: fileFetch });
    checkLot(lot, 'today');
  });

  it('a spot the user dragged is measured where it stands', () => {
    const lot = fixture('easy_fit');
    const best = unitMeasures(lot, input('today'))!;
    const at = best.frame.toLonLat([best.box.x + 3, best.box.y - 2]);
    const u = input('today', { position: { lon: at[0], lat: at[1] }, angle_deg: best.box.angle });
    const m = unitMeasures(lot, u)!;
    expect(m.box.x).toBeCloseTo(best.box.x + 3, 6);
    const v = unitVerdict(lot, u);
    expect(m.house?.dist ?? null).toBe(v.checks.find((c) => c.key === 'separation')?.value ?? null);
  });

  it('nothing to measure for a unit inside the house', () => {
    expect(unitMeasures(fixture('easy_fit'), input('today', { type: 'internal' }))).toBeNull();
  });
});

describe('dimension drawing', () => {
  const lot = fixture('easy_fit');
  const m = unitMeasures(lot, input('today'))!;
  const FT = 0.3048;
  // Feet to plan metres (a flat frame is enough here).
  const toPlan = ([x, y]: [number, number]): [number, number] => [x * FT, y * FT];
  const d = dimensions({ m, toPlan, ground: () => 0, ridgeFt: 15, toward: [1, 1] });

  it('labels the two sides, the ridge and the distances', () => {
    const texts = d.labels.map((l) => l.text);
    expect(texts).toContain(sideText(m.box.depth));
    expect(texts).toContain(sideText(m.box.width));
    expect(d.labels.find((l) => l.kind === 'ridge')?.text).toBe('15 ft');
    if (m.house?.from) expect(d.labels.find((l) => l.kind === 'house')?.text).toBe(`${gapText(m.house.dist)} · house`);
    if (m.lotLine?.from) expect(d.labels.find((l) => l.kind === 'lot')?.text).toMatch(new RegExp(`^${gapText(m.lotLine.dist).replace('.', '\\.')} · `));
  });

  it('the side dimension lines are as long as the sides', () => {
    // The first piece of each side's group is the dimension line itself.
    const len = (i: number) => Math.hypot(d.segments[i + 1][0] - d.segments[i][0], d.segments[i + 1][1] - d.segments[i][1]) / FT;
    // Long side first, then the short side (each: line, 2 extension lines, 2 ticks = 10 points).
    expect(len(0)).toBeCloseTo(m.box.depth, 6);
    expect(len(10)).toBeCloseTo(m.box.width, 6);
  });

  it('the ridge line stands from the base to the ridge', () => {
    const v = d.segments.find((p, i) => i % 2 === 0 && p[2] === 0 && d.segments[i + 1][2] > 4 && p[0] === d.segments[i + 1][0]);
    expect(v).toBeDefined();
    const i = d.segments.indexOf(v!);
    expect(d.segments[i + 1][2]).toBeCloseTo(15 * FT, 9);
  });

  it('text: whole feet bare, distances to one decimal', () => {
    expect(sideText(20)).toBe('20 ft');
    expect(sideText(15.5)).toBe('15.5 ft');
    expect(gapText(6)).toBe('6.0 ft');
    expect(gapText(22.449)).toBe('22.4 ft');
  });
});

describe('saved image names', () => {
  it('slug of the address', () => {
    expect(slugOf('5459 Beacon St, Pittsburgh')).toBe('5459-beacon-st-pittsburgh');
    expect(fileNameOf('405 Venture St')).toBe('405-venture-st-3d.png');
    expect(slugOf('  ')).toBe('lot');
  });
});
