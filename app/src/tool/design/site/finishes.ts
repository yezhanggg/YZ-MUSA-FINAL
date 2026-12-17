// Yard finishes: decking, paving, loose ground covers, planting and fences. Same shape as finishes/ (FinishDef: colour,
// PBR, a procedural texture recipe that finishes/paint.ts paints, a plan hatch, an installed cost at the PA mid level).
// finishes/ has no outdoor finishes, so they live here; finishes/'s painter and texture cache are reused as they are.
// Lawn and soil get their own small painter (site/textures.ts) since finishes/ has no grass.
//
// Installed costs, PA mid level, 2026 (per sq ft unless noted): pressure-treated deck 22-40 (framing, footings,
// boards, rails), cedar 30-50, composite 35-60, ipe 50-80; concrete pavers on a gravel base 12-25, brick pavers
// 16-30, flagstone 20-40, broom-finish concrete 7-14; pea gravel / crushed stone 2.50-6 (4 in over fabric); mulch
// bed 1-3, planted bed 8-18; sod 1-2.50, seed 0.25-0.75. Fences per linear foot: wood privacy 6 ft 25-50, picket
// 4 ft 20-38, split rail 12-25, welded wire on posts 8-16.
import type { FinishDef } from '../finishes/finishes';
import type { FinishId } from '../model';
import type { FenceStyle, SurfaceKind } from './model';

const IN = 0.0254;
const sq = (usd: number, low: number, high: number) => ({ unit: 'sqft' as const, usd, low, high });
const lf = (usd: number, low: number, high: number) => ({ unit: 'lf' as const, usd, low, high });

export type SiteFinishKind = 'site.deck' | 'site.paving' | 'site.loose' | 'site.planting' | 'site.fence';
export const SITE_KIND_LABEL: Record<SiteFinishKind, string> = {
  'site.deck': 'Decking', 'site.paving': 'Paving', 'site.loose': 'Gravel', 'site.planting': 'Planting', 'site.fence': 'Fences',
};

/** Own painter for these (site/textures.ts); finishes/ paints the rest from `tex`. */
export type SitePaint = 'lawn' | 'soil' | 'mulch' | null;

export interface SiteFinishDef extends FinishDef {
  kind: SiteFinishKind;
  paint?: SitePaint;
  /** Counts toward impervious cover (rules.max_impervious). */
  impervious: boolean;
}

export const SITE_FINISHES: SiteFinishDef[] = [
  // decking (boards run along plan x by default)
  { id: 'site.deck.pt', name: 'Pressure-treated pine', kind: 'site.deck', color: '#a68a62', roughness: 0.78, pattern: 'plank', hatch: 'planks', note: '5/4 x 6 boards, stained', waste: 0.1, cost: sq(30, 22, 40), impervious: false, tex: { t: 'plank', w: 5.5 * IN, l: 2.4, tone: 0.16, grain: 'oak' } },
  { id: 'site.deck.cedar', name: 'Cedar decking', kind: 'site.deck', color: '#b07a4f', roughness: 0.72, pattern: 'plank', hatch: 'planks', note: 'Clear cedar, oiled', waste: 0.1, cost: sq(38, 30, 50), impervious: false, tex: { t: 'plank', w: 5.5 * IN, l: 2.4, tone: 0.2, grain: 'walnut' } },
  { id: 'site.deck.composite', name: 'Composite, driftwood grey', kind: 'site.deck', color: '#8d8a83', roughness: 0.66, pattern: 'plank', hatch: 'planks', note: 'Capped composite, hidden fasteners', waste: 0.08, cost: sq(45, 35, 60), impervious: false, tex: { t: 'plank', w: 5.5 * IN, l: 3.6, tone: 0.06, grain: 'lvp' } },
  { id: 'site.deck.ipe', name: 'Ipe hardwood', kind: 'site.deck', color: '#6b4430', roughness: 0.6, pattern: 'plank', hatch: 'planks', note: 'Tropical hardwood, 20+ years', waste: 0.1, cost: sq(62, 50, 80), impervious: false, tex: { t: 'plank', w: 3.5 * IN, l: 2.4, tone: 0.18, grain: 'walnut' } },
  // paving
  { id: 'site.paver.concrete', name: 'Concrete pavers, grey', kind: 'site.paving', color: '#a9a49b', roughness: 0.88, pattern: 'tile', hatch: 'grid', note: '4 x 8 in, running bond', waste: 0.08, cost: sq(18, 12, 25), impervious: true, tex: { t: 'tile', w: 8 * IN, h: 4 * IN, grout: '#7d786f', gw: 0.003, bond: 0.5, tone: 0.07 } },
  { id: 'site.paver.large', name: 'Large-format pavers', kind: 'site.paving', color: '#c2bdb2', roughness: 0.85, pattern: 'tile', hatch: 'grid', note: '24 x 24 in slabs', waste: 0.06, cost: sq(22, 15, 30), impervious: true, tex: { t: 'tile', w: 24 * IN, h: 24 * IN, grout: '#8f8a80', gw: 0.006, bond: 0, tone: 0.05 } },
  { id: 'site.paver.brick', name: 'Brick pavers', kind: 'site.paving', color: '#9c5440', roughness: 0.86, pattern: 'tile', hatch: 'grid', note: 'Clay, running bond', waste: 0.08, cost: sq(23, 16, 30), impervious: true, tex: { t: 'tile', w: 8 * IN, h: 4 * IN, grout: '#bdb3a2', gw: 0.004, bond: 0.5, tone: 0.14 } },
  { id: 'site.flagstone', name: 'Bluestone flagging', kind: 'site.paving', color: '#7d8489', roughness: 0.8, pattern: 'tile', hatch: 'grid', note: 'PA bluestone, dry laid', waste: 0.1, cost: sq(28, 20, 40), impervious: true, tex: { t: 'tile', w: 24 * IN, h: 18 * IN, grout: '#6b675f', gw: 0.012, bond: 0.333, tone: 0.16 } },
  { id: 'site.concrete', name: 'Broom-finish concrete', kind: 'site.paving', color: '#b5b1a9', roughness: 0.9, pattern: 'concrete', hatch: 'dots', note: '4 in slab on gravel', waste: 0, cost: sq(10, 7, 14), impervious: true, tex: { t: 'concrete', tone: 0.07 } },
  // loose
  { id: 'site.gravel.pea', name: 'Pea gravel', kind: 'site.loose', color: '#b7a993', roughness: 0.95, pattern: 'concrete', hatch: 'dots', note: '3/8 in, 3 in deep over fabric', waste: 0.1, cost: sq(4, 2.5, 6), impervious: true, tex: { t: 'terrazzo', chips: ['#8f8577', '#c9bba3', '#a0907a', '#d8cdb9', '#6f675d', '#b39f84'] } },
  { id: 'site.gravel.crushed', name: 'Crushed stone, grey', kind: 'site.loose', color: '#9a9893', roughness: 0.95, pattern: 'concrete', hatch: 'dots', note: '#57 stone, 4 in deep', waste: 0.1, cost: sq(4.5, 3, 6), impervious: true, tex: { t: 'terrazzo', chips: ['#6d6c68', '#b1afa9', '#85837e', '#c8c6c0', '#55544f'] } },
  // planting and lawn
  { id: 'site.mulch', name: 'Mulch bed', kind: 'site.planting', color: '#4b3426', roughness: 0.98, pattern: 'none', hatch: 'dots', note: 'Shredded hardwood, 3 in', waste: 0.1, cost: sq(2, 1, 3), impervious: false, paint: 'mulch', tex: { t: 'terrazzo', chips: ['#3a2a1f', '#5b4030', '#6e5038', '#2c2019'] } },
  { id: 'site.garden', name: 'Planted bed', kind: 'site.planting', color: '#4a3a2c', roughness: 0.98, pattern: 'none', hatch: 'dots', note: 'Amended soil, perennials, mulch', waste: 0.05, cost: sq(12, 8, 18), impervious: false, paint: 'soil', tex: { t: 'terrazzo', chips: ['#3a2a1f', '#5b4030', '#6e5038'] } },
  { id: 'site.lawn', name: 'Lawn, sod', kind: 'site.planting', color: '#6f8a46', roughness: 1, pattern: 'carpet', hatch: 'none', note: 'Tall fescue sod', waste: 0.05, cost: sq(1.75, 1, 2.5), impervious: false, paint: 'lawn', tex: { t: 'carpet' } },
  { id: 'site.lawn.seed', name: 'Lawn, seeded', kind: 'site.planting', color: '#7d9152', roughness: 1, pattern: 'carpet', hatch: 'none', note: 'Seed and straw', waste: 0, cost: sq(0.5, 0.25, 0.75), impervious: false, paint: 'lawn', tex: { t: 'carpet' } },
  // fences (per lf)
  { id: 'site.fence.cedar', name: 'Cedar privacy, 6 ft', kind: 'site.fence', color: '#a87850', roughness: 0.8, pattern: 'board', hatch: 'none', cost: lf(38, 25, 50), impervious: false, tex: { t: 'board', s: 0.14, bw: 0.0 } },
  { id: 'site.fence.white', name: 'Painted picket, white', kind: 'site.fence', color: '#eeeae1', roughness: 0.6, pattern: 'board', hatch: 'none', cost: lf(28, 20, 38), impervious: false, tex: { t: 'paint' } },
  { id: 'site.fence.black', name: 'Black steel / wire', kind: 'site.fence', color: '#2b2c2d', roughness: 0.5, metalness: 0.6, pattern: 'none', hatch: 'none', cost: lf(14, 8, 22), impervious: false, tex: { t: 'metal', brushed: false } },
  { id: 'site.fence.rail', name: 'Split rail, chestnut', kind: 'site.fence', color: '#8b6f55', roughness: 0.9, pattern: 'none', hatch: 'none', cost: lf(18, 12, 25), impervious: false, tex: { t: 'grain', dark: true } },
];

export const SITE_FINISH_BY_ID: ReadonlyMap<FinishId, SiteFinishDef> = new Map(SITE_FINISHES.map((f) => [f.id, f]));

/** Default finish per surface kind. */
export const SURFACE_FINISH: Record<SurfaceKind, FinishId> = {
  deck: 'site.deck.pt',
  patio: 'site.paver.concrete',
  path: 'site.flagstone',
  lawn: 'site.lawn',
  gravel: 'site.gravel.pea',
  garden: 'site.garden',
};

/** Which finishes suit a surface kind (the picker's list). */
export const SURFACE_FINISH_KINDS: Record<SurfaceKind, SiteFinishKind[]> = {
  deck: ['site.deck'],
  patio: ['site.paving', 'site.loose'],
  path: ['site.paving', 'site.loose', 'site.planting'],
  lawn: ['site.planting'],
  gravel: ['site.loose'],
  garden: ['site.planting'],
};

export const FENCE_FINISH: Record<FenceStyle, FinishId> = {
  privacy: 'site.fence.cedar',
  picket: 'site.fence.white',
  rail: 'site.fence.rail',
  wire: 'site.fence.black',
};

export const finishesFor = (kind: SurfaceKind): SiteFinishDef[] => SITE_FINISHES.filter((f) => SURFACE_FINISH_KINDS[kind].includes(f.kind));

/** The finish a surface wears (its own, else the kind's default). Unknown ids fall back to the default. */
export function surfaceFinish(s: { kind: SurfaceKind; finish?: FinishId }): SiteFinishDef {
  return SITE_FINISH_BY_ID.get(s.finish ?? '') ?? SITE_FINISH_BY_ID.get(SURFACE_FINISH[s.kind])!;
}

export function fenceFinish(f: { style: FenceStyle; finish?: FinishId }): SiteFinishDef {
  return SITE_FINISH_BY_ID.get(f.finish ?? '') ?? SITE_FINISH_BY_ID.get(FENCE_FINISH[f.style])!;
}
