// The lot ↔ studio link. `docFromLot` turns the unit tested on a lot into a design: the footprint is the rectangle the
// fit engine placed (long side along plan x, the door side at y = d as on the lot's cottage), the walls and roof come
// from the same eave and ridge the 3D cottage uses (cottage.ts eaveFt, tested height = ridge), and the lot's size
// limits ride along in footprint.limits for the live checks. `checkFootprint` re-runs the existing lot fit read-only
// for a resized or re-storied footprint, so the studio can say "still fits this lot" as the user drags.
//
// Read only: lib/lot is imported, never changed. The tool's unit draft (testState.UnitDraft) is converted here with a
// small local adapter (the same mapping as testState.unitInput) so the studio chunk does not pull in the tool's state.
import { areaFeet, frameOf, longSideAngle, type Pt } from '../../../lib/lot/geometry';
import type { LotRecord, Scenario } from '../../../lib/lot/types';
import { MIN_SIDE_FT, STORY_HEIGHT_FT, unitVerdict, type Status, type UnitInput, type UnitVerdict, type VerdictCheck } from '../../../lib/lot/verdict';
import { eaveFt } from '../../cottage';
import type { UnitDraft } from '../../testState';
import { blankDoc, ftOf, mOf, newId, type DesignDoc, type Footprint, type Opening } from '../model';
import { wallAt, wallLeft } from './geom';
import type { CatalogLike } from './roles';
import { floorAreaM2, pitchForRise, ridgeM } from './shell';
import { applyTemplate, pickTemplate, type TemplateId } from './templates';

const SQFT = 0.09290304;

/** The unit as the tool holds it (UnitDraft), or as the lot engine takes it (UnitInput, scenario optional). */
export type LotUnit = UnitDraft | (Omit<UnitInput, 'scenario'> & { scenario?: Scenario });

/** The engine's input for a unit under a scenario (same mapping as testState.unitInput). */
export function unitFor(unit: LotUnit, scenario: Scenario): UnitInput {
  if ('width_ft' in unit) return { ...unit, scenario };
  return {
    type: unit.type,
    width_ft: unit.width,
    depth_ft: unit.depth,
    stories: unit.stories,
    height_ft: unit.height,
    angle_deg: unit.angle,
    position: unit.at ?? 'best',
    scenario,
    units: unit.units,
  };
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const limitOf = (checks: VerdictCheck[], key: VerdictCheck['key']) => {
  const c = checks.find((x) => x.key === key);
  return c && isNum(c.limit) ? c.limit : null;
};

/** Sides (long, short) of the garage the unit uses, ft, from its outline. */
function garageSides(lot: LotRecord): [number, number] | null {
  const g = lot.buildings.filter((b) => b.role === 'garage').sort((a, b) => b.area_sqft - a.area_sqft)[0];
  if (!g) return null;
  const ring = areaFeet(g.polygon, frameOf(lot))[0]?.[0] as Pt[] | undefined;
  if (!ring || ring.length < 3) return null;
  const a = (longSideAngle(ring) * Math.PI) / 180;
  const u: Pt = [Math.cos(a), Math.sin(a)], v: Pt = [-u[1], u[0]];
  const along = ring.map((p) => p[0] * u[0] + p[1] * u[1]), across = ring.map((p) => p[0] * v[0] + p[1] * v[1]);
  const L = Math.max(...along) - Math.min(...along), W = Math.max(...across) - Math.min(...across);
  return L > 0 && W > 0 ? [Math.max(L, W), Math.min(L, W)] : null;
}

/** What the lot says about this unit: the verdict, its sides (long, short, ft), stories and ridge height (ft). */
export interface LotFit {
  input: UnitInput;
  verdict: UnitVerdict;
  longFt: number;
  shortFt: number;
  stories: 1 | 2;
  heightFt: number;
}

export function lotFit(record: LotRecord, unit: LotUnit, scenario: Scenario): LotFit {
  const input = unitFor(unit, scenario);
  const verdict = unitVerdict(record, input);
  let long = Math.max(input.width_ft, input.depth_ft), short = Math.min(input.width_ft, input.depth_ft);
  if (input.type === 'detached_new' && verdict.placed) {
    long = Math.max(verdict.placed.width_ft, verdict.placed.depth_ft);
    short = Math.min(verdict.placed.width_ft, verdict.placed.depth_ft);
  } else if (input.type === 'garage_conversion' || input.type === 'over_garage') {
    const g = garageSides(record);
    if (g) [long, short] = g;
  }
  long = Math.max(MIN_SIDE_FT, long);
  short = Math.max(MIN_SIDE_FT, short);
  const stories = input.stories ?? 1;
  const heightFt = isNum(verdict.height_ft) ? verdict.height_ft : isNum(input.height_ft) ? input.height_ft : STORY_HEIGHT_FT[stories];
  return { input, verdict, longFt: long, shortFt: short, stories, heightFt };
}

/** The cottage's shell from the lot: walls up to the 3D cottage's eave, a gable along the long side up to the ridge. */
export function footprintFromLot(fit: Pick<LotFit, 'longFt' | 'shortFt' | 'stories' | 'heightFt'>): Footprint {
  const w = mOf(fit.longFt), d = mOf(fit.shortFt);
  const floorDepth = 0.3;
  const eave = mOf(eaveFt(fit.heightFt, fit.stories));
  const ceiling = round3(fit.stories === 2 ? (eave - floorDepth) / 2 : eave);
  const fp: Footprint = { w: round3(w), d: round3(d), stories: fit.stories, ceiling, floorDepth, roof: { form: 'gable', pitchDeg: 30, ridgeAxis: 'x', overhang: 0.3048 } };
  fp.roof.pitchDeg = Math.round(pitchForRise(fp, mOf(fit.heightFt) - eave) * 100) / 100;
  return fp;
}
const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** The lot's size limits for the design (metres): caps from the rules, footprint room left by coverage. */
export function lotLimits(record: LotRecord, fit: LotFit): NonNullable<Footprint['limits']> {
  const checks = fit.verdict.checks;
  const out: NonNullable<Footprint['limits']> = {};
  const caps = [limitOf(checks, 'size_cap'), limitOf(checks, 'share_of_house')].filter(isNum);
  if (caps.length) out.maxAreaM2 = round3(Math.min(...caps) * SQFT);
  const min = limitOf(checks, 'min_size');
  if (isNum(min)) out.minAreaM2 = round3(min * SQFT);
  const h = limitOf(checks, 'height');
  if (isNum(h) && fit.input.type === 'detached_new') out.maxHeightM = round3(mOf(h));
  if (fit.input.type === 'detached_new') {
    // Ground the cottage may cover: the town's footprint cap, and what lot coverage leaves after the buildings there.
    const area = record.lot.area_sqft;
    const built = record.buildings.reduce((s, b) => s + b.area_sqft, 0);
    const foot = [limitOf(checks, 'footprint_cap')];
    const cov = limitOf(checks, 'building_coverage');
    if (isNum(cov)) foot.push(cov * area - built);
    const imp = limitOf(checks, 'impervious');
    if (isNum(imp)) foot.push(imp * area - built);
    const f = foot.filter(isNum);
    if (f.length) out.maxFootprintM2 = round3(Math.max(0, Math.min(...f)) * SQFT);
  }
  return out;
}

/** Does a unit of these sides find room in the yard (room, setbacks, spacing), size caps aside? */
function roomFor(record: LotRecord, input: UnitInput, a: number, b: number): boolean {
  const v = unitVerdict(record, { ...input, width_ft: Math.min(a, b), depth_ft: Math.max(a, b) });
  const by = (k: VerdictCheck['key']) => v.checks.find((c) => c.key === k)?.pass;
  return by('room') === true && by('setbacks') !== false && by('separation') !== false;
}

/** The longest a side can grow with the other kept, ft, up to `cap` (binary search on the lot's own fit, to 1 ft). */
function longestSide(record: LotRecord, input: UnitInput, grow: number, keep: number, cap: number): number | null {
  if (!roomFor(record, input, grow, keep)) return null;
  let lo = grow, hi = Math.max(grow, cap);
  if (hi - lo < 0.5 || roomFor(record, input, hi, keep)) return hi;
  while (hi - lo > 1) {
    const mid = (lo + hi) / 2;
    if (roomFor(record, input, mid, keep)) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo * 2) / 2;
}

export interface DocFromLotOptions {
  catalog?: CatalogLike;
  /** Starter layout; 'none' for the bare shell with a front door and windows. Default: by size (pickTemplate). */
  template?: TemplateId | 'none';
  name?: string;
  /** Measure how far each side may grow on this lot (footprint.limits.maxW/maxD). A few more fit runs. Default on. */
  measureRoom?: boolean;
}

/**
 * A design for the unit tested on the lot: footprint from the placed box, shell heights from the tested height, the
 * lot's limits, meta (lot id, place, tract) and a starter layout. A unit the lot cannot hold still opens (with its
 * own sides), and the checks show what breaks.
 */
export function docFromLot(record: LotRecord, unit: LotUnit, scenario: Scenario, opts: DocFromLotOptions = {}): DesignDoc {
  const fit = lotFit(record, unit, scenario);
  const fp = footprintFromLot(fit);
  const limits = lotLimits(record, fit);
  if (opts.measureRoom !== false && fit.input.type === 'detached_new' && fit.verdict.placed) {
    // No need to look past what the area and footprint caps allow, nor past the pipeline's largest spot.
    const areaFt = Math.min(...[limits.maxAreaM2, limits.maxFootprintM2].filter(isNum).map((m) => m / SQFT), fit.verdict.largest_sqft ?? Infinity, 2000);
    const maxL = longestSide(record, fit.input, fit.longFt, fit.shortFt, Math.min(fit.longFt + 24, areaFt / fit.shortFt));
    const maxS = longestSide(record, fit.input, fit.shortFt, fit.longFt, Math.min(fit.shortFt + 16, areaFt / fit.longFt));
    if (isNum(maxL)) limits.maxW = round3(mOf(maxL));
    if (isNum(maxS)) limits.maxD = round3(mOf(maxS));
  }
  fp.limits = limits;
  const address = record.lot.address?.trim();
  const base = blankDoc(fp, opts.name ?? (address ? `Cottage at ${titleCase(address)}` : 'Backyard cottage'));
  const doc: DesignDoc = {
    ...base,
    footprint: { ...base.footprint, ...fp },
    meta: {
      ...base.meta,
      source: 'lot',
      lotId: record.lot.id,
      place: record.lot.municipality ?? record.lot.place ?? undefined,
      tract: record.lot.tract ?? undefined,
    },
  };
  const tpl = opts.template ?? pickTemplate(doc.footprint);
  const laid = tpl === 'none' ? null : applyTemplate(doc, tpl, { catalog: opts.catalog });
  return laid ?? withDefaultOpenings(doc);
}

const titleCase = (s: string) => (s === s.toUpperCase() ? s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : s);

/**
 * A bare shell's openings: the front door centred on the y = d wall of the ground floor, and windows on every outside
 * wall of every level (one per ~2.4 m, kept off the corners and the door).
 */
export function withDefaultOpenings(doc: DesignDoc): DesignDoc {
  const openings: Opening[] = [];
  const front = doc.walls.find((w) => w.level === 0 && w.kind === 'exterior' && Math.abs(w.a.y - w.b.y) < 1e-6 && Math.abs(w.a.y - (doc.footprint.d - 0.075)) < 0.05);
  for (const w of doc.walls) {
    if (w.kind !== 'exterior') continue;
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    const isFront = w === front;
    const door = isFront ? { t: L / 2, width: 0.914 } : null;
    if (door) {
      // Opens into the cottage: toward the middle of the footprint.
      const at = wallAt(w, door.t), n = wallLeft(w);
      const swingLeft = (doc.footprint.w / 2 - at.x) * n.x + (doc.footprint.d / 2 - at.y) * n.y > 0;
      openings.push({ id: newId('o'), wallId: w.id, kind: 'door', type: 'door.entry', t: round3(door.t), width: door.width, height: 2.03, sill: 0, swingLeft, hinge: 'a' });
    }
    // Windows in the stretches left over.
    const spans: [number, number][] = door ? [[0.45, door.t - door.width / 2 - 0.35], [door.t + door.width / 2 + 0.35, L - 0.45]] : [[0.45, L - 0.45]];
    for (const [a, b] of spans) {
      const n = Math.floor((b - a + 0.6) / 2.4) || (b - a >= 1.0 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const t = a + ((i + 0.5) * (b - a)) / n;
        openings.push({ id: newId('o'), wallId: w.id, kind: 'window', type: 'window.casement', t: round3(t), width: 0.914, height: 1.22, sill: 0.61 });
      }
    }
  }
  return { ...doc, openings: [...doc.openings, ...openings] };
}

export interface FootprintCheck {
  /** The footprint (with its stories and roof) fits this lot as the unit stands, with nothing to change. */
  fits: boolean;
  /** The lot engine's answer for it. */
  status: Status;
  /** Plain sentences: what does not fit, then what would make it work. Empty when it fits. */
  reasons: string[];
  /** What a "fits" leans on (a path in doubt, a limit the record cannot check). */
  notes: string[];
  headline: string;
  footprintSqft: number;
  floorSqft: number;
  heightFt: number;
}

const memo = new Map<string, FootprintCheck>();

/**
 * Re-run the lot's own fit for a resized or re-storied footprint (read only): the unit keeps its type, position and
 * direction; its sides, stories and ridge height come from the footprint. A loft (1.5 stories) is tested as one story
 * of its real height, and its loft floor (where the roof is 5 ft up) is added to the floor area the caps see.
 */
export function checkFootprint(record: LotRecord, unit: LotUnit, footprint: Footprint, scenario?: Scenario): FootprintCheck {
  const sc: Scenario = scenario ?? ('scenario' in unit && unit.scenario ? unit.scenario : 'today');
  const input = unitFor(unit, sc);
  const a = ftOf(footprint.w), b = ftOf(footprint.d);
  const heightFt = Math.round(ftOf(ridgeM(footprint)) * 100) / 100;
  const stories: 1 | 2 = footprint.stories === 2 ? 2 : 1;
  const key = JSON.stringify([record.lot.id, input, a, b, stories, heightFt, footprint.stories]);
  const hit = memo.get(key);
  if (hit) return hit;
  const v = unitVerdict(record, { ...input, width_ft: Math.min(a, b), depth_ft: Math.max(a, b), stories, height_ft: heightFt });
  const reasons = v.checks.filter((c) => c.pass === false).map((c) => c.text);
  let floorSqft = v.floor_sqft;
  let loftOver = false;
  if (footprint.stories === 1.5) {
    floorSqft = floorAreaM2(footprint) / SQFT;
    for (const k of ['size_cap', 'share_of_house'] as const) {
      const cap = limitOf(v.checks, k);
      if (isNum(cap) && floorSqft > cap + 0.5) {
        loftOver = true;
        reasons.push(`With the loft the floor area is ${Math.round(floorSqft).toLocaleString('en-US')} sq ft. The ${k === 'size_cap' ? 'size cap' : 'cap tied to the house'} is ${Math.round(cap).toLocaleString('en-US')} sq ft.`);
      }
    }
  }
  if (v.status === 'check_needed' && v.limit && !reasons.includes(v.limit.text)) reasons.push(v.limit.text);
  if (v.status === 'not_allowed' && v.limit && !reasons.includes(v.limit.text)) reasons.unshift(v.limit.text);
  for (const c of v.changes) if (!reasons.includes(c)) reasons.push(c);
  const fits = v.status === 'fits' && !loftOver;
  const out: FootprintCheck = {
    fits,
    status: loftOver && v.status === 'fits' ? 'fits_with_changes' : v.status,
    reasons: fits ? [] : reasons,
    notes: v.qualifiers.map((q) => q.text),
    headline: v.headline,
    footprintSqft: Math.round(a * b),
    floorSqft: Math.round(floorSqft),
    heightFt,
  };
  if (memo.size > 300) memo.clear();
  memo.set(key, out);
  return out;
}
