// Test Project (MUSA 6950, lot level): the unit the user draws, the money settings, and how both live in the
// address so a link opens the same lot, scenario and unit. Pure functions, tested in testState.test.ts.
import { ASSUMPTIONS } from '../lib/money';
import { ADU_TYPES, isAduType, isScenario, type AduType, type LotRecord, type RuleType, type Scenario } from '../lib/lot/types';
import { NO_GARAGE, garageMissing, lotCondition, missRing, suggestedUnit, unitVerdict, type UnitInput, type UnitVerdict } from '../lib/lot/verdict';
import { areaFeet, frameOf } from '../lib/lot/geometry';
import type { SiteData } from './siteLayers';
import { SCENARIO_PHRASE } from '../lib/lot/words';
import type { MoneyOptions } from '../lib/lot/summary';
import type { RentByBedroom } from '../lib/lot/types';
import type { TractProps } from './geo';
import { fitBox, type Pt } from '../lib/fitBox';

import { viewOf, type ToolView } from '../lib/router';

export interface UnitDraft {
  type: AduType;
  /** Short and long side of the footprint, ft. */
  width: number;
  depth: number;
  stories: 1 | 2;
  /** Peak height, ft. null = from the stories. */
  height: number | null;
  /** Long side direction, degrees counterclockwise from east. null = the tool picks. */
  angle: number | null;
  /** Center of the unit. null = the tool finds a spot. */
  at: { lon: number; lat: number } | null;
  /** New units on the lot, this one included. */
  units: 1 | 2;
}

export type Finish = 'basic' | 'standard' | 'premium';
export const FINISHES: Finish[] = ['basic', 'standard', 'premium'];

export interface MoneyDraft {
  /** Mid build cost per sq ft. null = the assumptions file. */
  psf: number | null;
  finish: Finish;
  /** Financing preset key in shared/assumptions.json. */
  preset: string;
  /** Loan rate. null = the preset's rate. */
  rate: number | null;
  /** Monthly rent. null = the market rent on file. */
  rent: number | null;
}

export const SIDE_MIN = 12;
export const SIDE_MAX = 60;
export const HEIGHT_MIN = 10;
export const HEIGHT_MAX = 35;
export const AREA_MIN = SIDE_MIN * SIDE_MIN;
export const AREA_MAX = 1500;

export const DEFAULT_UNIT: UnitDraft = { type: 'detached_new', width: 20, depth: 30, stories: 1, height: null, angle: null, at: null, units: 1 };

interface PresetRow {
  label: string;
}
const presetTable = () => ASSUMPTIONS.items['financing.presets'].table as Record<string, PresetRow>;
/** Financing presets for the picker, without the report-only test preset. */
export const PRESETS: { key: string; label: string }[] = Object.entries(presetTable())
  .filter(([k]) => k !== 'all_borrowed')
  .map(([key, p]) => ({ key, label: p.label }));
export const DEFAULT_PRESET = (ASSUMPTIONS.items['financing.default_preset'].table as { preset: string }).preset;

export const DEFAULT_MONEY: MoneyDraft = { psf: null, finish: 'standard', preset: DEFAULT_PRESET, rate: null, rent: null };

// ------------------------------------------------------------------ the address
export interface TestLink {
  view: ToolView;
  scenario: Scenario;
  unit: UnitDraft;
  /** The lot to open, with its tract (the lot id does not carry it). */
  lot: { id: string; tract: string } | null;
}

const KEYS = ['view', 'sc', 'ut', 'uw', 'ud', 'us', 'uh', 'ua', 'at', 'un', 'lot', 'tract'] as const;

const num = (q: URLSearchParams, k: string, lo: number, hi: number): number | null => {
  const v = q.get(k);
  if (v === null || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};

/** Read the view, scenario, unit and lot from the hash query. Anything missing or odd falls back to the defaults. */
export function testFromHash(hash: string): TestLink {
  const q = new URLSearchParams(hash.split('?')[1] ?? '');
  const sc = q.get('sc');
  const ut = q.get('ut');
  const at = (q.get('at') ?? '').split(',').map(Number);
  const lot = q.get('lot');
  const tract = q.get('tract');
  return {
    view: viewOf(hash),
    scenario: isScenario(sc) ? sc : 'today',
    unit: {
      type: isAduType(ut) ? ut : DEFAULT_UNIT.type,
      width: num(q, 'uw', SIDE_MIN, SIDE_MAX) ?? DEFAULT_UNIT.width,
      depth: num(q, 'ud', SIDE_MIN, SIDE_MAX) ?? DEFAULT_UNIT.depth,
      stories: q.get('us') === '2' ? 2 : 1,
      height: num(q, 'uh', HEIGHT_MIN, HEIGHT_MAX),
      angle: num(q, 'ua', -360, 360),
      at: at.length === 2 && at.every(Number.isFinite) && Math.abs(at[0]) <= 180 && Math.abs(at[1]) <= 90 ? { lon: at[0], lat: at[1] } : null,
      units: q.get('un') === '2' ? 2 : 1,
    },
    lot: lot && tract && /^\d{11}$/.test(tract) ? { id: lot, tract } : null,
  };
}

const round = (v: number, d: number) => String(Number(v.toFixed(d)));

/** The hash with the testing state written in. Other keys (research, the projecting ADU) are kept. */
export function testHash(hash: string, s: TestLink): string {
  const q = new URLSearchParams(hash.split('?')[1] ?? '');
  for (const k of KEYS) q.delete(k);
  q.set('view', s.view);
  if (s.view === 'test') {
    const u = s.unit;
    q.set('sc', s.scenario);
    q.set('ut', u.type);
    q.set('uw', round(u.width, 1));
    q.set('ud', round(u.depth, 1));
    q.set('us', String(u.stories));
    if (u.height !== null) q.set('uh', round(u.height, 1));
    if (u.angle !== null) q.set('ua', round(u.angle, 1));
    if (u.at) q.set('at', `${round(u.at.lon, 7)},${round(u.at.lat, 7)}`);
    if (u.units === 2) q.set('un', '2');
    if (s.lot) {
      q.set('lot', s.lot.id);
      q.set('tract', s.lot.tract);
    }
  }
  return `#/?${q.toString()}`;
}

// ------------------------------------------------------------------ unit
/** The unit for the lot library. */
export const unitInput = (u: UnitDraft, scenario: Scenario): UnitInput => ({
  type: u.type,
  width_ft: u.width,
  depth_ft: u.depth,
  stories: u.stories,
  height_ft: u.height,
  angle_deg: u.angle,
  position: u.at ?? 'best',
  scenario,
  units: u.units,
});

/** Sides of a footprint from its area and how long it is (depth / width, 1 to 3). Each side stays in range. */
export function sidesFromArea(area: number, ratio: number): [number, number] {
  const r = Math.min(3, Math.max(1, ratio));
  const w = Math.sqrt(area / r);
  const clamp = (v: number) => Math.min(SIDE_MAX, Math.max(SIDE_MIN, Math.round(v * 2) / 2));
  return [clamp(w), clamp(w * r)];
}

export interface TypeOption {
  type: RuleType;
  enabled: boolean;
  /** Why it is off, in one sentence. */
  why: string | null;
  /** The same in one or two words, for the picker ("No garage", "Not allowed"). */
  tag: string | null;
}

/** The approval paths that count as allowed, in plain words. A variance is not one: it asks the board to set the rule aside. */
const ALLOWED_PATH: Record<string, string> = {
  by_right: 'by right (no hearing)',
  administrator_exception: "with an Administrator's Exception (the Zoning Administrator decides)",
  special_exception: 'with a special exception (zoning board hearing)',
  conditional_use: 'with conditional use approval (governing body hearing)',
};
export const VARIANCE_TEXT = 'Needs a variance (zoning board hearing).';

/** "Allowed here by right (no hearing)." for a rule path, the variance line for a variance. */
export function allowedPhrase(path: string | null): string {
  if (path === 'variance') return VARIANCE_TEXT;
  if (path === 'not_allowed') return 'Not allowed here: the hearing the code leaves is only a path to ask about.';
  if (path && path in ALLOWED_PATH) return `Allowed here ${ALLOWED_PATH[path]}.`;
  return 'The rules allow it here.';
}

const GARAGE_TYPES: ReadonlySet<RuleType> = new Set(['garage_conversion', 'over_garage']);

/** Unit types for the picker: on when the lot's rules allow them under the scenario, else off with the reason. */
export function typeOptions(lot: LotRecord, scenario: Scenario): TypeOption[] {
  const hasGarage = lot.buildings.some((b) => b.role === 'garage');
  const out: TypeOption[] = ADU_TYPES.map((type) => {
    const condition = lotCondition(lot, scenario, type);
    if (condition) return { type, enabled: false, why: `${allowedPhrase(condition.approval.path)} ${condition.text}`, tag: condition.text === NO_GARAGE ? 'No garage' : 'Not on this lot' };
    if (garageMissing(lot, scenario, type)) return { type, enabled: false, why: NO_GARAGE, tag: 'No garage' };
    const v = unitVerdict(lot, suggestedUnit(lot, type, scenario));
    if (v.status === 'not_allowed') return { type, enabled: false, why: v.limit?.text ?? 'Not allowed here.', tag: 'Not allowed' };
    if (GARAGE_TYPES.has(type) && !hasGarage) return { type, enabled: false, why: NO_GARAGE, tag: 'No garage' };
    return { type, enabled: true, why: null, tag: null };
  });
  const rules = lot.rules[scenario];
  const path = rules?.approval_by_type?.attached ?? (rules?.types_allowed?.includes('attached') ? rules.approval_path : null);
  // Only by right, an Administrator's Exception, a special exception or conditional use count as allowed.
  const allowed = !!rules?.allowed && !!path && path in ALLOWED_PATH;
  const why = allowed
    ? `${allowedPhrase(path)} The tool has no fit test for an attached addition yet.`
    : rules?.allowed && path === 'variance'
      ? `${VARIANCE_TEXT} The tool has no fit test for an attached addition yet.`
      : `Not allowed here ${SCENARIO_PHRASE[scenario]}.`;
  const tag = allowed ? 'No fit test' : rules?.allowed && path === 'variance' ? 'Variance only' : 'Not allowed';
  out.push({ type: 'attached', enabled: false, why, tag });
  return out;
}

/** The type to show on a new lot: the chosen one when allowed, else the first allowed one. */
export function typeFor(lot: LotRecord, scenario: Scenario, wanted: AduType): AduType {
  const opts = typeOptions(lot, scenario);
  if (opts.find((o) => o.type === wanted)?.enabled) return wanted;
  const first = opts.find((o): o is TypeOption & { type: AduType } => o.enabled && isAduType(o.type));
  return first?.type ?? wanted;
}

/** The pipeline's own spot size for a type, as a starting unit. */
export function startUnit(lot: LotRecord, scenario: Scenario, type: AduType, keep: UnitDraft): UnitDraft {
  const s = suggestedUnit(lot, type, scenario);
  const fit = lot.fit[scenario]?.[type];
  return fit?.fits ? { ...keep, type, width: s.width_ft, depth: s.depth_ft, at: null, angle: null } : { ...keep, type, at: null, angle: null };
}

/** Closed ring (lon / lat) of a box of the given sides centered on `center`, long side along `angle`. */
export function boxRing(lot: LotRecord, center: Pt, angleDeg: number, width: number, depth: number): Pt[] {
  const f = frameOf(lot);
  const [cx, cy] = f.toFeet(center);
  const a = (angleDeg * Math.PI) / 180;
  const ux = Math.cos(a), uy = Math.sin(a);
  const short = Math.min(width, depth), long = Math.max(width, depth);
  const hx = long / 2, hy = short / 2;
  return [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy], [-hx, -hy]].map(([s, t]) => f.toLonLat([cx + s * ux - t * uy, cy + s * uy + t * ux]));
}


/**
 * What the site view draws for a verdict. A backyard cottage is the box where the user put it: green when it fits
 * there (fitBox on the buildable ground, inside the lot test), red when not, with the tool's own spot dashed.
 * With no spot of the user's own, the tool's spot, or when nothing fits a red box clear of the buildings (missRing),
 * or no box when there is no room even for that.
 */
export function siteData(lot: LotRecord, u: UnitDraft, v: UnitVerdict): SiteData {
  const host = u.type === 'internal' ? 'main' : u.type === 'detached_new' ? null : 'garage';
  if (u.type !== 'detached_new' || v.status === 'not_allowed') return { lot, scenario: v.scenario, unit: null, best: null, host };
  const p = v.placed;
  const heightFt = v.height_ft ?? 15;
  if (p && (p.where === 'asked' || !u.at)) return { lot, scenario: v.scenario, unit: { ring: p.ring, fits: !p.needs_clearing, heightFt, stories: u.stories }, best: null, host };
  if (!u.at) {
    // No spot fits this size: an honest miss. The box in red where it stands clear of the buildings, or no box at all
    // when there is no such place. Never at the lot center on top of the house.
    const ring = missRing(lot, unitInput(u, v.scenario));
    return { lot, scenario: v.scenario, unit: ring ? { ring, fits: false, heightFt, stories: u.stories } : null, best: null, host };
  }
  const center: Pt = [u.at.lon, u.at.lat];
  const ring = boxRing(lot, center, u.angle ?? p?.angle_deg ?? 0, u.width, u.depth);
  return { lot, scenario: v.scenario, unit: { ring, fits: false, heightFt, stories: u.stories }, best: p?.ring ?? null, host };
}

/** The pipeline simplifies the saved buildable outline by up to 0.25 ft, so the box is tested this much smaller per side (as in verdict.ts). */
const OUTLINE_SLACK_FT = 0.25;

/** Does the box fit the buildable ground (keeping sheds and trees) where it stands? The live test while dragging. */
export function fitsAt(lot: LotRecord, scenario: Scenario, center: Pt, angleDeg: number, width: number, depth: number): boolean {
  const keep = lot.buildable[scenario]?.keep;
  if (!keep) return false;
  const f = frameOf(lot);
  const [x, y] = f.toFeet(center);
  const slack = 2 * OUTLINE_SLACK_FT;
  return fitBox(areaFeet(keep, f), { x, y, width: Math.min(width, depth) - slack, depth: Math.max(width, depth) - slack, angle: angleDeg }).fits;
}

/** Market rents for a record that has none: the tract's ACS rents by bedrooms. */
export function tractRents(t: TractProps | null | undefined): RentByBedroom | null {
  if (!t) return null;
  const r = { b0: t.rent_b0 ?? null, b1: t.rent_b1 ?? null, b2: t.rent_b2 ?? null, b3: t.rent_b3 ?? null };
  return Object.values(r).some((v) => typeof v === 'number') ? r : null;
}

/** Money options for lotMoney from the screen settings. */
export function moneyOptions(lot: LotRecord, m: MoneyDraft, tract: TractProps | null | undefined): MoneyOptions {
  const own = lot.money?.rent_by_bedroom;
  return {
    rent_by_bedroom: own ? null : tractRents(tract),
    rent_source: own ? (lot.money?.rent_source ?? 'hud_safmr') : 'acs_tract',
    financing: { preset: m.preset, rate: m.rate },
    money: { rent: m.rent, hard_psf: m.psf },
    quality: m.finish,
  };
}

const WORD: Record<string, string> = {
  street: 'st', avenue: 'ave', road: 'rd', drive: 'dr', place: 'pl', boulevard: 'blvd', lane: 'ln', court: 'ct', terrace: 'ter',
  square: 'sq', parkway: 'pkwy', highway: 'hwy', circle: 'cir', north: 'n', south: 's', east: 'e', west: 'w',
};

/** "5459 Beacon Street" and "5459 BEACON ST" -> "5459 beacon st". */
export const normAddress = (a: string) =>
  a
    .toLowerCase()
    .replace(/[.,#]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => WORD[w] ?? w)
    .join(' ');

/**
 * The lot with this street address, when exactly one lot in the list has it. A search result often lands on the
 * street in front of the lot, so a searched address finds its lot by address when no lot outline contains the point.
 */
export function lotByAddress(label: string, lots: LotRecord[]): LotRecord | null {
  if (!/^\d+[a-z]?\s+\S/i.test(label.trim())) return null;
  const want = normAddress(label);
  const hits = lots.filter((l) => l.lot.address && normAddress(l.lot.address) === want);
  return hits.length === 1 ? hits[0] : null;
}

/**
 * The unit change an assistant call asks for, within the limits of the ADU Design controls. A floor area alone keeps the
 * shape of the unit on screen (size_sqft is the floor over all stories, so a two-story unit has half the footprint).
 * A new size or type drops the spot the user dragged to, so the tool looks for one.
 */
export function unitFromInput(cur: UnitDraft, input: { type?: unknown; width_ft?: number; depth_ft?: number; stories?: unknown; height_ft?: number; size_sqft?: number }): Partial<UnitDraft> {
  const out: Partial<UnitDraft> = {};
  const side = (v: number) => Math.min(SIDE_MAX, Math.max(SIDE_MIN, Math.round(v * 2) / 2));
  if (isAduType(input.type)) out.type = input.type;
  const stories = Number(input.stories) === 2 ? 2 : Number(input.stories) === 1 ? 1 : cur.stories;
  out.stories = stories;
  const w = typeof input.width_ft === 'number' && input.width_ft > 0 ? input.width_ft : null;
  const d = typeof input.depth_ft === 'number' && input.depth_ft > 0 ? input.depth_ft : null;
  if (w !== null || d !== null) {
    out.width = side(w ?? cur.width);
    out.depth = side(d ?? cur.depth);
  } else if (typeof input.size_sqft === 'number' && input.size_sqft > 0) {
    const foot = Math.min(AREA_MAX, Math.max(AREA_MIN, input.size_sqft / stories));
    const ratio = Math.max(1, cur.depth / cur.width);
    out.width = side(Math.sqrt(foot / ratio));
    out.depth = side(foot / out.width);
  }
  if (typeof input.height_ft === 'number' && input.height_ft > 0) out.height = Math.min(HEIGHT_MAX, Math.max(HEIGHT_MIN, Math.round(input.height_ft * 2) / 2));
  else if (out.stories !== cur.stories) out.height = null;
  if (out.type !== undefined || out.width !== undefined || out.depth !== undefined || out.stories !== cur.stories) out.at = null;
  return out;
}
