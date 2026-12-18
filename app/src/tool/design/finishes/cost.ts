// Live cost of a design. One rule keeps the studio and the lot page telling the same story:
//
//   a cottage drawn in the STANDARD spec (finishes.ts) costs exactly what the lot page says for its size.
//
// How: the lot page's build cost (lib/money.ts aduCost: cost.hard_psf.detached_new x size curve x area factor, PA
// 2026) is split into (1) structure & systems (foundation, framing, insulation, drywall, plumbing, wiring, HVAC,
// fixtures and appliances) and (2) the finishes this lane itemises. The split is measured, not guessed: price the
// standard finishes of a reference 600 sq ft one-bedroom (referenceCottage) with the same takeoff, divide by that
// cottage's build cost: that share comes off every build. Then each design pays for its own finishes, measured from
// its own rooms, walls, openings and fitted pieces, and for its roof framing against a 30° gable. Site work,
// utilities, design, permits, tap fees, survey, construction tax and contingency are then added on the design's own
// hard cost with the lot page's formulas (same assumptions file), so a standard design's all-in total matches to the
// dollar and every upgrade flows through the fees and contingency like it would on a real bid.
import { aduCost, ASSUMPTIONS, placeOf, Used, type Assumptions, type Case, type Place, type Range } from '../../../lib/money';
import type { CostLevel } from '../../../lib/adu';
import type { CostEstimate, CostLine } from '../contracts';
import { blankDoc, EXT_WALL, INT_WALL, type DesignDoc, type Item, type Opening, type Room, type Wall } from '../model';
import { type FinishDef } from './finishes';
import { takeoff, type CatalogLike, type PricedThing, type Qty, type Takeoff } from './takeoff';

export const SQFT_PER_M2 = 1 / (0.3048 * 0.3048);
const FT_PER_M = 1 / 0.3048;
const CASES: Case[] = ['low', 'mid', 'high'];

/** Roof framing (trusses or rafters, sheathing, underlayment), per sq ft of roof surface, installed. 6.50-12. */
export const ROOF_FRAMING: Range = { low: 6.5, mid: 8.5, high: 12 };
/** Extra framing labour for hips and valleys over a gable; a shed is simpler. */
const ROOF_FORM_FACTOR = { gable: 1, hip: 1.12, shed: 0.92, flat: 1 } as const;

export const GROUPS = [
  'Structure & systems', 'Exterior', 'Windows & doors', 'Floors', 'Walls & ceilings', 'Tile', 'Kitchen & bath', 'Furniture', 'Site, fees & contingency',
] as const;
export type CostGroup = (typeof GROUPS)[number];

export interface DesignCostLine extends CostLine {
  low: number;
  high: number;
  /** The same quantity in the standard spec, at the chosen level (finish lines only). */
  std?: number;
  /** Rooms or where it goes ("Living, Bedroom"). */
  detail?: string;
  finishId?: string;
}
export interface DesignCost extends CostEstimate {
  lines: DesignCostLine[];
  level: CostLevel;
  /** Gross floor area priced (footprint x stories), sq ft. */
  sqft: number;
  groups: { group: CostGroup; usd: number; low: number; high: number }[];
  /** Same design, every finish at the standard spec (same level, same options). */
  standard: number;
  /** What the lot page says for a unit this size (aduCost all-in total, standard finish). */
  lotPage: Range;
  /** Share of the build cost the itemised finishes take in the standard spec (the shell keeps the rest). */
  finishShare: Range;
  place: Place;
  basis: string[];
  notes: string[];
}

export interface EstimateOpts {
  /** 'philadelphia' | 'pittsburgh' | anything else = rest of PA. Default: doc.meta.place. */
  place?: string | null;
  /** lib/money.ts ADU type. Default 'detached_new'. */
  aduType?: string;
  /** Add a furniture allowance from the catalog price tiers (budget / mid / premium follow the level). Default false. */
  furniture?: boolean;
  /** Add site work, utilities, design, permits, fees and contingency like the lot page. Default true. */
  allIn?: boolean;
  /** Lot is not on public sewer. */
  septic?: boolean;
  assumptions?: Assumptions;
  /** Same as the `level` argument (for callers that pass one options object). */
  level?: CostLevel;
  /** Same as the `catalog` argument. */
  catalog?: CatalogLike | null;
}

const OPT_KEYS = ['place', 'aduType', 'furniture', 'allIn', 'septic', 'assumptions', 'level', 'catalog', 'county'];
const isOpts = (x: unknown): x is EstimateOpts =>
  !!x && typeof x === 'object' && !Array.isArray(x) && !(x instanceof Map) && OPT_KEYS.some((k) => k in (x as object));

// ------------------------------------------------------------------ pricing helpers
const unitPrice = (f: FinishDef, c: Case): number => {
  const k = f.cost;
  if (!k) return 0;
  return c === 'mid' ? k.usd : (k[c] ?? k.usd);
};
const expectedUnit = (q: Qty) => (q.measure === 'run' ? 'lf' : 'sqft');
/** The finish actually priced: the chosen one, or the standard one if the chosen one is priced in another unit. */
const priced = (q: Qty, std: boolean): FinishDef => {
  const f = std ? q.std : q.finish;
  return f.cost?.unit === expectedUnit(q) ? f : q.std;
};
const units = (q: Qty) => (q.measure === 'area' ? q.amount * SQFT_PER_M2 : q.amount * FT_PER_M);
const qtyCost = (q: Qty, c: Case, std: boolean, area: number) => {
  const f = priced(q, std);
  return units(q) * (q.waste ? 1 + (f.waste ?? 0) : 1) * unitPrice(f, c) * (q.mult ?? 1) * area;
};
const rangeOf = (fn: (c: Case) => number): Range => ({ low: fn('low'), mid: fn('mid'), high: fn('high') });

function roofFraming(doc: DesignDoc, c: Case, form = doc.footprint.roof.form, pitchDeg = doc.footprint.roof.pitchDeg): number {
  const { w, d, roof } = doc.footprint;
  const o = Math.max(0, roof.overhang);
  const th = form === 'flat' ? 0 : (Math.max(0, Math.min(pitchDeg, 75)) * Math.PI) / 180;
  const sqft = ((w + 2 * o) * (d + 2 * o) * SQFT_PER_M2) / Math.cos(th);
  return sqft * ROOF_FRAMING[c] * ROOF_FORM_FACTOR[form];
}

/** Site, utility, soft costs and contingency on a hard cost, the lot page's way (lib/money.ts aduCost). */
export function softCosts(hard: Range, place: Place, aduType: string, septic: boolean, a: Assumptions = ASSUMPTIONS): { key: string; label: string; r: Range }[] {
  const u = new Used(a);
  const site = u.table<Record<string, Range>>('cost.site_work')[aduType];
  const utility = u.table<Record<string, Range>>('cost.utility_connection')[aduType];
  const cont = u.range('cost.contingency');
  const design = u.range('soft.design');
  const permits = u.table<{ fixed: number; per_value: number; min: number; max: number }>(`soft.permits.${place}`);
  const survey = u.table<{ types: string[] }>('cost.survey_types').types.includes(aduType);
  const newService = u.table<{ types: string[] }>('cost.new_service_types').types.includes(aduType);
  const sep = (c: Case) => (septic ? u.range('cost.septic_upgrade')[c] : 0);
  return [
    { key: 'site_work', label: 'Site work', r: rangeOf((c) => site[c]) },
    { key: 'utility_connection', label: 'Utility connections', r: rangeOf((c) => utility[c]) },
    { key: 'septic_upgrade', label: 'Septic upgrade', r: rangeOf(sep) },
    { key: 'contingency', label: 'Contingency', r: rangeOf((c) => (hard[c] + site[c] + utility[c] + sep(c)) * cont[c]) },
    { key: 'design', label: 'Design & engineering', r: rangeOf((c) => hard[c] * design[c]) },
    { key: 'permits', label: 'Permits', r: rangeOf((c) => permits.fixed + Math.min(Math.max(hard[c] * permits.per_value, permits.min), permits.max)) },
    { key: 'tap_fees', label: 'Water & sewer tap fees', r: rangeOf((c) => (newService ? u.table<Record<string, Range>>('soft.tap_fees')[place][c] : 0)) },
    { key: 'survey', label: 'Boundary survey', r: rangeOf((c) => (survey ? u.range('soft.survey')[c] : 0)) },
    { key: 'construction_tax', label: 'Construction tax', r: rangeOf((c) => (place === 'philadelphia' ? hard[c] * u.range('soft.construction_tax.philadelphia')[c] : 0)) },
  ];
}

function areaFactor(place: Place, a: Assumptions): number {
  const acf = new Used(a).table<Record<string, number>>('cost.area_cost_factor');
  return acf[place] / acf.reference;
}

// ------------------------------------------------------------------ the reference cottage (calibration + tests)
/**
 * 25 x 24 ft (600 sq ft) one-bedroom, one story, 30° gable: an open living/kitchen, a bedroom, a bath with a tub,
 * a 10 ft kitchen run with 8 ft of uppers, five windows, one front door, two inside doors. Standard spec throughout.
 */
export function referenceCottage(): DesignDoc {
  const W = 25 * 0.3048, D = 24 * 0.3048;
  const doc = blankDoc({ w: W, d: D }, 'Reference one-bedroom');
  const h = EXT_WALL / 2;
  const ext = doc.walls; // top, right, bottom, left (blankDoc order)
  const fixed = (w: Wall, id: string): Wall => ({ ...w, id });
  const [top, right, bottom, left] = ext.map((w, i) => fixed(w, `ref-w${i}`));
  const xi = 4.4, yb = 3.9, yh = 5.6;
  const inner: Wall[] = [
    { id: 'ref-i1', level: 0, a: { x: xi, y: h }, b: { x: xi, y: yh }, thickness: INT_WALL, kind: 'interior' },
    { id: 'ref-i2', level: 0, a: { x: xi, y: yb }, b: { x: W - h, y: yb }, thickness: INT_WALL, kind: 'interior' },
    { id: 'ref-i3', level: 0, a: { x: xi, y: yh }, b: { x: W - h, y: yh }, thickness: INT_WALL, kind: 'interior' },
  ];
  const win = (id: string, wallId: string, t: number, w = 0.9, hh = 1.2): Opening => ({ id, wallId, kind: 'window', type: 'window.casement', t, width: w, height: hh, sill: 0.9 });
  const openings: Opening[] = [
    { id: 'ref-o1', wallId: bottom.id, kind: 'door', type: 'door.single', t: 2.2, width: 0.91, height: 2.03, sill: 0 },
    win('ref-o2', top.id, 2.0), win('ref-o3', left.id, 3.5), win('ref-o4', bottom.id, 4.0),
    win('ref-o5', top.id, 6.0), win('ref-o6', right.id, 4.75, 0.6, 0.9),
    { id: 'ref-o7', wallId: 'ref-i1', kind: 'door', type: 'door.single', t: 2.0, width: 0.81, height: 2.03, sill: 0 },
    { id: 'ref-o8', wallId: 'ref-i1', kind: 'door', type: 'door.single', t: 4.6, width: 0.76, height: 2.03, sill: 0 },
  ];
  const item = (id: string, type: string, x: number, y: number, w: number, d: number, hh: number, elev = 0): Item => ({ id, type, level: 0, pos: { x, y }, rot: 0, size: { w, d, h: hh }, elev });
  const items: Item[] = [
    item('ref-k1', 'kitchen.base', 0.3 + 1.525, h + 0.075 + 0.305, 3.05, 0.61, 0.9),
    item('ref-k2', 'kitchen.upper', 0.3 + 1.22, h + 0.075 + 0.165, 2.44, 0.33, 0.76, 1.37),
    item('ref-k3', 'kitchen.fridge', 3.7, 0.5, 0.76, 0.76, 1.78),
    item('ref-b1', 'bath.vanity', 5.0, yb + 0.35, 0.91, 0.53, 0.86),
    item('ref-b2', 'bath.tub', W - h - 0.05 - 0.76, yb + 0.86, 1.52, 0.76, 0.5),
    item('ref-b3', 'bath.toilet', 6.0, yb + 0.35, 0.5, 0.7, 0.8),
  ];
  const rooms: Room[] = [
    { id: 'ref-r1', level: 0, name: 'Living + kitchen', kind: 'living', seed: { x: 2, y: 4 } },
    { id: 'ref-r2', level: 0, name: 'Bedroom', kind: 'bedroom', seed: { x: 6, y: 2 } },
    { id: 'ref-r3', level: 0, name: 'Bath', kind: 'bath', seed: { x: 6, y: 4.75 } },
  ];
  return { ...doc, id: 'ref-cottage', walls: [top, right, bottom, left, ...inner], openings, items, rooms };
}

const shareCache = new WeakMap<Assumptions, Range>();
/**
 * Share of the lot page's build cost that the standard finishes of the reference cottage take (low / mid / high case
 * prices over low / mid / high build). The shell uses the mid share in every case, so the shell itself rises from low
 * to high and the reference cottage lands exactly on the lot page at mid (the band is a little wider than the lot
 * page's, because finish prices spread more than one build rate does).
 */
export function finishShare(a: Assumptions = ASSUMPTIONS): Range {
  const hit = shareCache.get(a);
  if (hit) return hit;
  const ref = referenceCottage();
  const t = takeoff(ref);
  const sqft = t.grossM2 * SQFT_PER_M2;
  const build = aduCost(sqft, 'detached_new', 'rest_of_pa', 'standard', {}, a).build_cost;
  const r = rangeOf((c) => {
    const fin = t.qtys.reduce((s, q) => s + qtyCost(q, c, true, 1), 0) + t.openings.reduce((s, o) => s + o.tier[c], 0);
    return fin / build[c];
  });
  shareCache.set(a, r);
  return r;
}

// ------------------------------------------------------------------ the estimate
interface Acc { group: CostGroup; label: string; unit: string; qty: number; r: Range; std?: Range; detail: Set<string>; finishId?: string }

/**
 * Live cost of a design. `catalog` (D5) sharpens item names and roles; without it, catalog ids are read by name.
 * `level` picks the headline case (the lot page's cost control); low/high are always the full band.
 */
export function estimate(doc: DesignDoc, catalogOrOpts?: CatalogLike | EstimateOpts | null, levelArg?: CostLevel, optsArg: EstimateOpts = {}): DesignCost {
  // estimate(doc, opts) works too (the studio shell passes { place }).
  const opts: EstimateOpts = isOpts(catalogOrOpts) ? { ...catalogOrOpts, ...optsArg } : optsArg;
  const catalog = isOpts(catalogOrOpts) ? (opts.catalog ?? null) : (catalogOrOpts ?? opts.catalog ?? null);
  const level: CostLevel = levelArg ?? opts.level ?? 'mid';
  const a = opts.assumptions ?? ASSUMPTIONS;
  const place = placeOf(opts.place ?? doc.meta.place ?? null);
  const aduType = opts.aduType ?? 'detached_new';
  const allIn = opts.allIn ?? true;
  const t: Takeoff = takeoff(doc, catalog);
  const sqft = t.grossM2 * SQFT_PER_M2;
  const share = finishShare(a);
  const af = areaFactor(place, a);
  const lot = sqft > 0 ? aduCost(sqft, aduType, place, 'standard', { septic: !!opts.septic }, a) : null;
  const build: Range = lot ? lot.build_cost : { low: 0, mid: 0, high: 0 };

  const acc = new Map<string, Acc>();
  const add = (key: string, init: Omit<Acc, 'r' | 'qty' | 'detail' | 'std'>, qty: number, r: Range, std?: Range, detail?: string) => {
    let e = acc.get(key);
    if (!e) { e = { ...init, qty: 0, r: { low: 0, mid: 0, high: 0 }, detail: new Set() }; acc.set(key, e); }
    e.qty += qty;
    for (const c of CASES) e.r[c] += r[c];
    if (std) { e.std ??= { low: 0, mid: 0, high: 0 }; for (const c of CASES) e.std[c] += std[c]; }
    if (detail) e.detail.add(detail);
  };

  // Structure & systems: the build less its standard finishes, roof framing priced on this roof.
  if (sqft > 0) {
    const refRoof = rangeOf((c) => roofFraming(doc, c, 'gable', 30) * af);
    const roof = rangeOf((c) => roofFraming(doc, c) * af);
    add('shell', { group: 'Structure & systems', label: 'Shell & systems', unit: 'sq ft' }, sqft, rangeOf((c) => build[c] * (1 - share.mid) - refRoof[c]), undefined, 'Foundation, framing, insulation, drywall, plumbing, wiring, heating and cooling, fixtures, appliances');
    const r = doc.footprint.roof;
    add('roof-frame', { group: 'Structure & systems', label: `Roof framing, ${r.form}${r.form === 'flat' ? '' : ` ${Math.round(r.pitchDeg)}°`}`, unit: 'sq ft' }, t.roofM2 * SQFT_PER_M2, roof);
  }
  // Finishes, measured.
  for (const q of t.qtys) {
    const f = priced(q, false);
    const key = q.group === 'Floors' ? `${q.group}|${f.id}` : `${q.group}|${q.what}|${f.id}|${q.mult ?? 1}`;
    const label = q.group === 'Floors' ? f.name : `${q.what} · ${f.name}`;
    const unit = q.measure === 'run' ? 'lf' : 'sq ft';
    add(key, { group: q.group as CostGroup, label, unit, finishId: f.id }, units(q), rangeOf((c) => qtyCost(q, c, false, af)), rangeOf((c) => qtyCost(q, c, true, af)), q.group === 'Floors' ? q.what : undefined);
  }
  // Doors and windows, each.
  const each = (things: PricedThing[], group: CostGroup) => {
    for (const p of things) {
      const label = p.name;
      add(`${group}|${p.key}`, { group, label, unit: 'each' }, 1, rangeOf((c) => p.tier[c] * p.factor * (group === 'Furniture' ? 1 : af)), rangeOf((c) => p.tier[c] * (group === 'Furniture' ? 1 : af)));
    }
  };
  each(t.openings, 'Windows & doors');
  if (opts.furniture) each(t.furniture, 'Furniture');

  // Hard cost (everything built), then the lot page's site, fees and contingency on top.
  const hardOf = (useStd: boolean) =>
    rangeOf((c) => [...acc.values()].filter((e) => e.group !== 'Furniture').reduce((s, e) => s + (useStd && e.std ? e.std[c] : e.r[c]), 0));
  const hard = hardOf(false);
  const hardStd = hardOf(true);
  const soft = allIn && sqft > 0 ? softCosts(hard, place, aduType, !!opts.septic, a) : [];
  const softStd = allIn && sqft > 0 ? softCosts(hardStd, place, aduType, !!opts.septic, a) : [];
  for (const s of soft) if (s.r.high > 0 || s.r.mid > 0) add(`soft|${s.key}`, { group: 'Site, fees & contingency', label: s.label, unit: 'lump' }, 1, s.r);

  const lines: DesignCostLine[] = [...acc.values()]
    .sort((x, y) => GROUPS.indexOf(x.group) - GROUPS.indexOf(y.group) || y.r.mid - x.r.mid)
    .map((e) => ({
      group: e.group,
      label: e.label,
      qty: e.unit === 'each' || e.unit === 'lump' ? e.qty : Math.round(e.qty),
      unit: e.unit,
      usd: Math.round(e.r[level]),
      low: Math.round(e.r.low),
      high: Math.round(e.r.high),
      ...(e.std && e.finishId ? { std: Math.round(e.std[level]) } : {}),
      ...(e.detail.size ? { detail: [...e.detail].join(', ') } : {}),
      ...(e.finishId ? { finishId: e.finishId } : {}),
    }));
  const total = rangeOf((c) => [...acc.values()].reduce((s, e) => s + e.r[c], 0));
  const furnStd = rangeOf((c) => [...acc.values()].filter((e) => e.group === 'Furniture').reduce((s, e) => s + (e.std?.[c] ?? e.r[c]), 0));
  const standard = rangeOf((c) => hardStd[c] + softStd.reduce((s, x) => s + x.r[c], 0) + furnStd[c]);
  const groups = GROUPS.map((g) => {
    const es = [...acc.values()].filter((e) => e.group === g);
    return { group: g, usd: Math.round(es.reduce((s, e) => s + e.r[level], 0)), low: Math.round(es.reduce((s, e) => s + e.r.low, 0)), high: Math.round(es.reduce((s, e) => s + e.r.high, 0)) };
  }).filter((g) => g.high > 0 || g.usd > 0);

  const psf = lot ? Math.round(build.mid / sqft) : 0;
  const basis = [
    `Shell from the lot page's build cost: ${place === 'rest_of_pa' ? 'Pennsylvania' : place === 'philadelphia' ? 'Philadelphia' : 'Pittsburgh'} ${'$'}${psf}/sq ft mid for ${Math.round(sqft).toLocaleString('en-US')} sq ft (cost.hard_psf.${aduType}, size curve, area factor), less the ${Math.round(share.mid * 100)}% that standard finishes take.`,
    'Finishes measured from this design (rooms, wall faces less openings, roof surface, cabinet runs) at Pennsylvania 2026 installed prices, waste included.',
    ...(allIn ? ['Site work, utilities, design, permits, fees and contingency as on the lot page.'] : ['Building only: no site work, utilities, fees or contingency.']),
    ...(opts.furniture ? ['Furniture at retail, budget / mid / premium by the cost level.'] : []),
  ];
  return {
    lines,
    total: Math.round(total[level]),
    low: Math.round(total.low),
    high: Math.round(total.high),
    perSqft: sqft > 0 ? Math.round(total[level] / sqft) : 0,
    level,
    sqft: Math.round(sqft),
    groups,
    standard: Math.round(standard[level]),
    lotPage: lot ? lot.total : { low: 0, mid: 0, high: 0 },
    finishShare: share,
    place,
    basis,
    notes: t.notes,
  };
}

export const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
/** $412,300 -> "$412k"; under 10k keeps the dollars. */
export const usdK = (n: number) => (Math.abs(n) >= 10000 ? `$${Math.round(n / 1000).toLocaleString('en-US')}k` : usd(n));
