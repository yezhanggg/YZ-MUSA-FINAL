// Design Studio finishes: every material a design can wear (floors, paint, tile, cabinets, worktops, fabrics, woods,
// metals, siding, roofing, trim), what it looks like (colour, PBR, a procedural texture recipe, a plan hatch) and what it
// costs installed in Pennsylvania. Plain data: no THREE, no DOM, so cost.ts and the tests can import it anywhere.
//
// COST BASIS (cost = installed: material + labour + the installer's overhead, new construction, no tear-off)
// - Mid = a mid-grade product put in by a contractor, 2026 dollars, at the Pennsylvania reference cost area (the same
//   area the lot page's build cost uses: cost.area_cost_factor reference 1.09 over the 96-city average). cost.ts scales
//   by place (Philadelphia 1.17 / 1.09) exactly like lib/money.ts aduCost.
// - Built from the national installed ranges in the 2025 consumer cost guides (HomeGuide, Angi/HomeAdvisor, Homewyse,
//   Fixr, This Old House Reviews), +3% to 2026, then the PA reference factor, then ROUNDED DOWN: the mids sit in the
//   lower half of each published range on purpose (conservative), low/high span the published range.
// - Units: floors, paint, tile, siding, roofing and worktops per sq ft of finished surface; cabinets per linear foot of
//   base cabinet (cost.ts prices uppers at 0.75x, tall units at 2.2x); trim per linear foot. Fabrics, woods and metals
//   have no unit cost: they scale the furniture allowance of the item they are on (`factor`).
// - Waste is added in cost.ts per finish (`waste`): planks 7%, herringbone and mosaics 12-15%, tile 10%, siding 8%,
//   roofing 10% (the wy51ai/floorplan-3d estimate used a flat 5% on floors; real installers order 7-15%).
import type { Finish } from '../contracts';
import type { DesignDoc, FinishId, Room, RoomKind, Wall } from '../model';

/** Procedural texture recipe (textures.ts paints it; hatches.ts reads the sizes). Sizes in metres. */
export type Tex =
  | { t: 'plank'; w: number; l: number; tone: number; grain: 'oak' | 'walnut' | 'maple' | 'lvp' | 'cork' }
  | { t: 'herring'; w: number; l: number; tone: number }
  | { t: 'tile'; w: number; h: number; grout: string; gw: number; bond: 0 | 0.5 | 0.333; tone: number; gloss?: boolean; zellige?: boolean; vein?: string }
  | { t: 'hex'; s: number; grout: string; gw: number; tone: number }
  | { t: 'terrazzo'; chips: string[] }
  | { t: 'concrete'; tone: number }
  | { t: 'carpet' }
  | { t: 'paint'; deep?: boolean }
  | { t: 'board'; s: number; bw: number }
  | { t: 'lap'; e: number; vinyl?: boolean }
  | { t: 'shingle'; e: number; w: number; tone: number; kind: 'cedar' | 'asphalt' | 'slate' | 'shake' }
  | { t: 'brick'; mortar: string; tone: number; painted?: boolean }
  | { t: 'stucco' }
  | { t: 'seam'; s: number; galv?: boolean }
  | { t: 'membrane' }
  | { t: 'slab'; speck?: string[]; vein?: string; cloud?: number }
  | { t: 'butcher'; w: number }
  | { t: 'cabinet'; door: 'shaker' | 'slab'; grain?: boolean }
  | { t: 'weave'; kind: 'linen' | 'boucle' | 'wool' | 'velvet' | 'canvas' }
  | { t: 'leather' }
  | { t: 'grain'; dark?: boolean }
  | { t: 'metal'; brushed: boolean };

/** A Finish (contracts.ts) plus what this lane needs to paint, hatch and price it. */
export interface FinishDef extends Finish {
  tex: Tex;
  /** Extra material ordered over the measured area (0.07 = 7%). */
  waste?: number;
  /** Furniture allowance multiplier for items wearing this finish (fabrics, woods, metals). */
  factor?: number;
  /** One short line for the picker ("Engineered, 7½ in planks"). */
  note?: string;
}

export type FinishKind = 'floor' | 'wall' | 'tile' | 'cabinet' | 'counter' | 'fabric' | 'wood' | 'metal' | 'exterior' | 'roof' | 'trim';
export const FINISH_KINDS: FinishKind[] = ['floor', 'wall', 'tile', 'cabinet', 'counter', 'fabric', 'wood', 'metal', 'exterior', 'roof', 'trim'];
export const KIND_LABEL: Record<FinishKind, string> = {
  floor: 'Floors', wall: 'Paint', tile: 'Tile', cabinet: 'Cabinets', counter: 'Worktops', fabric: 'Fabrics', wood: 'Woods',
  metal: 'Metals', exterior: 'Siding', roof: 'Roofing', trim: 'Trim',
};

const IN = 0.0254;
const sq = (usd: number, low: number, high: number) => ({ unit: 'sqft' as const, usd, low, high });
const lf = (usd: number, low: number, high: number) => ({ unit: 'lf' as const, usd, low, high });

// ------------------------------------------------------------------ floors (per sq ft of floor)
// Hardwood installed 6-18 (engineered prefinished 9-15, solid site-finished 12-20); herringbone +30-50% labour;
// LVP 3-10; porcelain 9-22; mosaics 14-30; terrazzo tile 15-35 (poured 30-50); polished slab 3-12 (grind, densify,
// seal a new slab-on-grade); cork 7-14; carpet + pad 3-8; slate 12-25.
const FLOORS: FinishDef[] = [
  { id: 'floor.oak', name: 'White oak', kind: 'floor', color: '#c9a57a', roughness: 0.55, pattern: 'plank', hatch: 'planks', note: 'Engineered, 7½ in planks', waste: 0.07, cost: sq(12.5, 9.5, 17), tex: { t: 'plank', w: 7.5 * IN, l: 1.5, tone: 0.1, grain: 'oak' } },
  { id: 'floor.oak.herringbone', name: 'Oak herringbone', kind: 'floor', color: '#c49a6c', roughness: 0.55, pattern: 'herringbone', hatch: 'planks', note: '3½ × 18 in, laid at 45°', waste: 0.12, cost: sq(17, 13, 24), tex: { t: 'herring', w: 3.5 * IN, l: 17.5 * IN, tone: 0.12 } },
  { id: 'floor.walnut', name: 'Walnut', kind: 'floor', color: '#6e4a33', roughness: 0.5, pattern: 'plank', hatch: 'planks', note: 'Engineered, 6 in planks', waste: 0.07, cost: sq(15, 11, 21), tex: { t: 'plank', w: 6 * IN, l: 1.2, tone: 0.16, grain: 'walnut' } },
  { id: 'floor.maple', name: 'Maple', kind: 'floor', color: '#dcc39b', roughness: 0.5, pattern: 'plank', hatch: 'planks', note: 'Solid, 3¼ in strips', waste: 0.07, cost: sq(11.5, 8.5, 15), tex: { t: 'plank', w: 3.25 * IN, l: 0.9, tone: 0.07, grain: 'maple' } },
  { id: 'floor.lvp.light', name: 'Vinyl plank, light', kind: 'floor', color: '#cdb89a', roughness: 0.62, pattern: 'plank', hatch: 'planks', note: 'Rigid core, waterproof', waste: 0.07, cost: sq(6, 4.25, 8.5), tex: { t: 'plank', w: 7 * IN, l: 1.22, tone: 0.06, grain: 'lvp' } },
  { id: 'floor.lvp.dark', name: 'Vinyl plank, dark', kind: 'floor', color: '#6f5a48', roughness: 0.62, pattern: 'plank', hatch: 'planks', note: 'Rigid core, waterproof', waste: 0.07, cost: sq(6, 4.25, 8.5), tex: { t: 'plank', w: 7 * IN, l: 1.22, tone: 0.07, grain: 'lvp' } },
  { id: 'floor.porcelain.light', name: 'Porcelain 12×24, light', kind: 'floor', color: '#e4e0d8', roughness: 0.42, pattern: 'tile', hatch: 'grid', note: 'Third offset, 1/16 in grout', waste: 0.1, cost: sq(15, 11, 21), tex: { t: 'tile', w: 24 * IN, h: 12 * IN, grout: '#cbc6bc', gw: 0.003, bond: 0.333, tone: 0.025 } },
  { id: 'floor.porcelain.dark', name: 'Porcelain 12×24, dark', kind: 'floor', color: '#5d5d5b', roughness: 0.45, pattern: 'tile', hatch: 'grid', note: 'Third offset, charcoal grout', waste: 0.1, cost: sq(15, 11, 21), tex: { t: 'tile', w: 24 * IN, h: 12 * IN, grout: '#444442', gw: 0.003, bond: 0.333, tone: 0.03 } },
  { id: 'floor.hex', name: 'Hex mosaic, white', kind: 'floor', color: '#efede8', roughness: 0.35, pattern: 'tile', hatch: 'grid', note: '2 in porcelain hexes', waste: 0.12, cost: sq(19, 14, 28), tex: { t: 'hex', s: 2 * IN, grout: '#b9b6b0', gw: 0.0022, tone: 0.02 } },
  { id: 'floor.terrazzo', name: 'Terrazzo', kind: 'floor', color: '#e6e0d6', roughness: 0.3, pattern: 'concrete', hatch: 'dots', note: 'Terrazzo tile, honed', waste: 0.1, cost: sq(22, 15, 34), tex: { t: 'terrazzo', chips: ['#9b9590', '#d8cfc2', '#c28f6e', '#6f7c74', '#f7f4ee', '#3f3d3a'] } },
  { id: 'floor.concrete', name: 'Polished concrete', kind: 'floor', color: '#a9a69f', roughness: 0.38, pattern: 'concrete', hatch: 'dots', note: 'Ground + sealed slab', waste: 0, cost: sq(6.5, 4, 11), tex: { t: 'concrete', tone: 0.06 } },
  { id: 'floor.cork', name: 'Cork', kind: 'floor', color: '#b58a5c', roughness: 0.7, pattern: 'plank', hatch: 'planks', note: 'Floating 12 × 36 in planks', waste: 0.07, cost: sq(9, 7, 13), tex: { t: 'plank', w: 12 * IN, l: 36 * IN, tone: 0.05, grain: 'cork' } },
  { id: 'floor.carpet', name: 'Carpet, oat', kind: 'floor', color: '#c9bda9', roughness: 0.95, pattern: 'carpet', hatch: 'dots', note: 'Wool-blend loop + pad', waste: 0.1, cost: sq(4.75, 3.25, 7.5), tex: { t: 'carpet' } },
  { id: 'floor.slate', name: 'Slate', kind: 'floor', color: '#55595a', roughness: 0.6, pattern: 'stone', hatch: 'grid', note: '12 × 12 in, cleft face', waste: 0.1, cost: sq(17, 12, 25), tex: { t: 'tile', w: 12 * IN, h: 12 * IN, grout: '#3d3f40', gw: 0.006, bond: 0, tone: 0.12 } },
];

// ------------------------------------------------------------------ wall paint (per sq ft of wall, prime + 2 coats)
// New drywall, contractor painted: 1.50-4.00 per sq ft of wall. Deep colours need a tinted primer and a third coat
// (+0.30). Ceilings flat white 1.25-3.00.
const PAINT_STD = sq(2.4, 1.75, 3.5);
const PAINT_DEEP = sq(2.7, 2, 3.9);
const paint = (id: string, name: string, color: string, deep = false, note?: string): FinishDef => ({
  id: `wall.paint.${id}`, name, kind: 'wall', color, roughness: 0.88, pattern: 'none', hatch: 'none', note, cost: deep ? PAINT_DEEP : PAINT_STD, tex: { t: 'paint', deep },
});
const PAINTS: FinishDef[] = [
  paint('white', 'Warm white', '#f1ece2', false, 'Eggshell'),
  paint('chalk', 'Chalk white', '#f7f6f2', false, 'Eggshell, clean'),
  paint('greige', 'Greige', '#d3cabd'),
  paint('mushroom', 'Mushroom', '#bcae9e'),
  paint('grey', 'Stone grey', '#c9cac6'),
  paint('sage', 'Sage', '#b4bda4'),
  paint('forest', 'Forest green', '#3f5446', true),
  paint('blue', 'Powder blue', '#c3d2da'),
  paint('navy', 'Navy', '#2a3550', true),
  paint('terracotta', 'Terracotta', '#b8694a', true),
  paint('ochre', 'Ochre', '#c99a45', true),
  paint('charcoal', 'Charcoal', '#3e3f41', true),
  { ...paint('ceiling', 'Ceiling white', '#f6f5f1', false, 'Flat, ceilings'), cost: sq(2, 1.5, 3) },
];

// ------------------------------------------------------------------ wall tile (per sq ft of tiled wall)
// Ceramic subway 12-25; handmade zellige 25-50; large-format porcelain 18-38; glazed squares 12-24; terracotta 13-28;
// marble mosaic 25-50.
const TILES: FinishDef[] = [
  { id: 'tile.subway.white', name: 'Subway, white', kind: 'tile', color: '#f3f2ee', roughness: 0.18, pattern: 'tile', hatch: 'grid', note: '3 × 6 in gloss, running bond', waste: 0.1, cost: sq(15, 11, 22), tex: { t: 'tile', w: 6 * IN, h: 3 * IN, grout: '#d8d6d0', gw: 0.002, bond: 0.5, tone: 0.015, gloss: true } },
  { id: 'tile.zellige.green', name: 'Zellige, green', kind: 'tile', color: '#3f7764', roughness: 0.12, pattern: 'tile', hatch: 'grid', note: '4 in handmade, glossy', waste: 0.15, cost: sq(32, 24, 46), tex: { t: 'tile', w: 4 * IN, h: 4 * IN, grout: '#d9d4c8', gw: 0.0015, bond: 0, tone: 0.16, gloss: true, zellige: true } },
  { id: 'tile.zellige.white', name: 'Zellige, white', kind: 'tile', color: '#ece7dc', roughness: 0.12, pattern: 'tile', hatch: 'grid', note: '4 in handmade, glossy', waste: 0.15, cost: sq(32, 24, 46), tex: { t: 'tile', w: 4 * IN, h: 4 * IN, grout: '#e2ddd2', gw: 0.0015, bond: 0, tone: 0.06, gloss: true, zellige: true } },
  { id: 'tile.stone', name: 'Large-format stone', kind: 'tile', color: '#e7e3dc', roughness: 0.25, pattern: 'stone', hatch: 'grid', note: '24 × 48 in marble-look', waste: 0.1, cost: sq(24, 17, 36), tex: { t: 'tile', w: 48 * IN, h: 24 * IN, grout: '#d5d0c8', gw: 0.0015, bond: 0.5, tone: 0.01, vein: '#8f8a83' } },
  { id: 'tile.square.sage', name: 'Square, sage', kind: 'tile', color: '#a9b59c', roughness: 0.2, pattern: 'tile', hatch: 'grid', note: '4 × 4 in glazed, stacked', waste: 0.1, cost: sq(16, 12, 23), tex: { t: 'tile', w: 4 * IN, h: 4 * IN, grout: '#ece9e1', gw: 0.002, bond: 0, tone: 0.04, gloss: true } },
  { id: 'tile.terracotta', name: 'Terracotta', kind: 'tile', color: '#b9714f', roughness: 0.75, pattern: 'tile', hatch: 'grid', note: '8 × 8 in, sealed', waste: 0.1, cost: sq(18, 13, 27), tex: { t: 'tile', w: 8 * IN, h: 8 * IN, grout: '#d3c4b0', gw: 0.005, bond: 0, tone: 0.12 } },
  { id: 'tile.marble.herringbone', name: 'Marble herringbone', kind: 'tile', color: '#e9e7e3', roughness: 0.22, pattern: 'herringbone', hatch: 'planks', note: '1 × 3 in Carrara mosaic', waste: 0.15, cost: sq(34, 25, 50), tex: { t: 'herring', w: 1 * IN, l: 3 * IN, tone: 0.05 } },
];

// ------------------------------------------------------------------ cabinets (per linear foot of base cabinet, installed)
// Stock 150-350, semi-custom 300-700 per lf of base; a run of uppers is about 0.75x a base run; tall pantry 2.2x.
const CABINETS: FinishDef[] = [
  { id: 'cabinet.shaker.white', name: 'Shaker, white', kind: 'cabinet', color: '#efede7', roughness: 0.45, pattern: 'none', hatch: 'none', note: 'Painted maple, semi-stock', cost: lf(375, 225, 600), tex: { t: 'cabinet', door: 'shaker' } },
  { id: 'cabinet.slab.oak', name: 'Oak slab', kind: 'cabinet', color: '#c7a57c', roughness: 0.55, pattern: 'none', hatch: 'none', note: 'Rift white oak veneer', cost: lf(525, 350, 850), tex: { t: 'cabinet', door: 'slab', grain: true } },
  { id: 'cabinet.shaker.navy', name: 'Shaker, navy', kind: 'cabinet', color: '#2c3a55', roughness: 0.45, pattern: 'none', hatch: 'none', note: 'Painted, semi-custom', cost: lf(425, 275, 650), tex: { t: 'cabinet', door: 'shaker' } },
  { id: 'cabinet.slab.black', name: 'Slab, black', kind: 'cabinet', color: '#232323', roughness: 0.5, pattern: 'none', hatch: 'none', note: 'Matte, handleless', cost: lf(400, 250, 650), tex: { t: 'cabinet', door: 'slab' } },
  { id: 'cabinet.shaker.sage', name: 'Shaker, sage', kind: 'cabinet', color: '#9aa68c', roughness: 0.45, pattern: 'none', hatch: 'none', note: 'Painted, semi-custom', cost: lf(425, 275, 650), tex: { t: 'cabinet', door: 'shaker' } },
];

// ------------------------------------------------------------------ worktops (per sq ft, fabricated + installed)
// Quartz 55-120; butcher block 40-80; soapstone 70-125; cast concrete 70-135; laminate 20-45.
const COUNTERS: FinishDef[] = [
  { id: 'counter.quartz', name: 'Quartz, white', kind: 'counter', color: '#efeeea', roughness: 0.18, pattern: 'stone', hatch: 'none', note: '3 cm, eased edge', cost: sq(80, 58, 115), tex: { t: 'slab', speck: ['#d8d6d1', '#c9c7c2', '#fbfbf9'], vein: '#c8c5be', cloud: 0.02 } },
  { id: 'counter.butcher', name: 'Butcher block', kind: 'counter', color: '#c08e5c', roughness: 0.5, pattern: 'plank', hatch: 'none', note: 'Oiled maple staves', cost: sq(52, 38, 78), tex: { t: 'butcher', w: 1.5 * IN } },
  { id: 'counter.soapstone', name: 'Soapstone', kind: 'counter', color: '#3f4446', roughness: 0.4, pattern: 'stone', hatch: 'none', note: 'Honed, oiled', cost: sq(90, 68, 125), tex: { t: 'slab', vein: '#8d9696', cloud: 0.06 } },
  { id: 'counter.concrete', name: 'Concrete', kind: 'counter', color: '#a3a19b', roughness: 0.45, pattern: 'concrete', hatch: 'none', note: 'Cast, sealed', cost: sq(95, 70, 135), tex: { t: 'slab', speck: ['#8e8c87', '#b7b4ad'], cloud: 0.08 } },
  { id: 'counter.laminate', name: 'Laminate, stone', kind: 'counter', color: '#dcd8d0', roughness: 0.35, pattern: 'none', hatch: 'none', note: 'Post-formed, budget', cost: sq(30, 20, 45), tex: { t: 'slab', speck: ['#c7c2b8', '#ebe8e2'], cloud: 0.03 } },
];

// ------------------------------------------------------------------ fabrics, woods, metals (scale the furniture allowance)
const FABRICS: FinishDef[] = [
  { id: 'fabric.linen', name: 'Linen, natural', kind: 'fabric', color: '#d9cfbf', roughness: 0.92, pattern: 'none', hatch: 'none', factor: 1, tex: { t: 'weave', kind: 'linen' } },
  { id: 'fabric.boucle', name: 'Bouclé, ivory', kind: 'fabric', color: '#ece6da', roughness: 0.98, pattern: 'none', hatch: 'none', factor: 1.15, tex: { t: 'weave', kind: 'boucle' } },
  { id: 'fabric.leather', name: 'Leather, cognac', kind: 'fabric', color: '#9a5a32', roughness: 0.55, pattern: 'none', hatch: 'none', factor: 1.6, tex: { t: 'leather' } },
  { id: 'fabric.wool', name: 'Wool, grey', kind: 'fabric', color: '#8d8f90', roughness: 0.95, pattern: 'none', hatch: 'none', factor: 1.1, tex: { t: 'weave', kind: 'wool' } },
  { id: 'fabric.velvet', name: 'Velvet, moss', kind: 'fabric', color: '#5d6b45', roughness: 0.8, pattern: 'none', hatch: 'none', factor: 1.2, tex: { t: 'weave', kind: 'velvet' } },
  { id: 'fabric.canvas', name: 'Canvas, ecru', kind: 'fabric', color: '#e3dccd', roughness: 0.9, pattern: 'none', hatch: 'none', factor: 0.9, tex: { t: 'weave', kind: 'canvas' } },
];
const WOODS: FinishDef[] = [
  { id: 'wood.oak', name: 'Oak, natural', kind: 'wood', color: '#c9a57a', roughness: 0.6, pattern: 'none', hatch: 'none', factor: 1, tex: { t: 'grain' } },
  { id: 'wood.walnut', name: 'Walnut', kind: 'wood', color: '#6b4630', roughness: 0.55, pattern: 'none', hatch: 'none', factor: 1.3, tex: { t: 'grain', dark: true } },
  { id: 'wood.ash', name: 'Ash, pale', kind: 'wood', color: '#e0cba8', roughness: 0.6, pattern: 'none', hatch: 'none', factor: 0.95, tex: { t: 'grain' } },
  { id: 'wood.black', name: 'Ebonised oak', kind: 'wood', color: '#2a2725', roughness: 0.55, pattern: 'none', hatch: 'none', factor: 1, tex: { t: 'grain', dark: true } },
  { id: 'wood.teak', name: 'Teak', kind: 'wood', color: '#9c6b3f', roughness: 0.5, pattern: 'none', hatch: 'none', factor: 1.25, tex: { t: 'grain' } },
];
const METALS: FinishDef[] = [
  { id: 'metal.black', name: 'Black steel', kind: 'metal', color: '#2a2a2b', roughness: 0.45, metalness: 0.85, pattern: 'none', hatch: 'none', factor: 1, tex: { t: 'metal', brushed: false } },
  { id: 'metal.brass', name: 'Brushed brass', kind: 'metal', color: '#c4a062', roughness: 0.32, metalness: 1, pattern: 'none', hatch: 'none', factor: 1.15, tex: { t: 'metal', brushed: true } },
  { id: 'metal.chrome', name: 'Chrome', kind: 'metal', color: '#d9dcdf', roughness: 0.08, metalness: 1, pattern: 'none', hatch: 'none', factor: 1, tex: { t: 'metal', brushed: false } },
  { id: 'metal.nickel', name: 'Brushed nickel', kind: 'metal', color: '#b8b5ae', roughness: 0.3, metalness: 1, pattern: 'none', hatch: 'none', factor: 1.05, tex: { t: 'metal', brushed: true } },
];

// ------------------------------------------------------------------ siding (per sq ft of wall face)
// Fiber cement lap 7-13.50 (factory painted); board & batten (fiber cement panel + battens, painted) 8-15; cedar
// shingles 9-18; brick veneer 16-31 (+2 painted); 3-coat stucco 8-14; vinyl 4.25-8. The default board & batten white
// is the lot render's kit siding (cottage_kit.json: #ece6da, a batten every 0.40 m, 6.5 cm wide).
const BNB = sq(11, 8, 15);
const LAP = sq(10, 7.5, 13.5);
const EXTERIOR: FinishDef[] = [
  { id: 'ext.bnb.white', name: 'Board & batten, white', kind: 'exterior', color: '#ece6da', roughness: 0.78, pattern: 'board', hatch: 'diag', waste: 0.08, cost: BNB, tex: { t: 'board', s: 0.4, bw: 0.065 } },
  { id: 'ext.bnb.charcoal', name: 'Board & batten, charcoal', kind: 'exterior', color: '#3b3d3f', roughness: 0.75, pattern: 'board', hatch: 'diag', waste: 0.08, cost: BNB, tex: { t: 'board', s: 0.4, bw: 0.065 } },
  { id: 'ext.lap.white', name: 'Lap siding, white', kind: 'exterior', color: '#eeebe4', roughness: 0.72, pattern: 'lap', hatch: 'diag', note: 'Fiber cement, 7 in reveal', waste: 0.08, cost: LAP, tex: { t: 'lap', e: 7 * IN } },
  { id: 'ext.lap.sage', name: 'Lap siding, sage', kind: 'exterior', color: '#8f9b82', roughness: 0.72, pattern: 'lap', hatch: 'diag', note: 'Fiber cement, 7 in reveal', waste: 0.08, cost: LAP, tex: { t: 'lap', e: 7 * IN } },
  { id: 'ext.lap.blue', name: 'Lap siding, slate blue', kind: 'exterior', color: '#61758a', roughness: 0.72, pattern: 'lap', hatch: 'diag', note: 'Fiber cement, 7 in reveal', waste: 0.08, cost: LAP, tex: { t: 'lap', e: 7 * IN } },
  { id: 'ext.lap.grey', name: 'Lap siding, grey', kind: 'exterior', color: '#9a9b98', roughness: 0.72, pattern: 'lap', hatch: 'diag', note: 'Fiber cement, 7 in reveal', waste: 0.08, cost: LAP, tex: { t: 'lap', e: 7 * IN } },
  { id: 'ext.lap.cream', name: 'Lap siding, buttercream', kind: 'exterior', color: '#e8dcb5', roughness: 0.72, pattern: 'lap', hatch: 'diag', note: 'Fiber cement, 7 in reveal', waste: 0.08, cost: LAP, tex: { t: 'lap', e: 7 * IN } },
  { id: 'ext.lap.vinyl', name: 'Vinyl lap, white', kind: 'exterior', color: '#f0efea', roughness: 0.55, pattern: 'lap', hatch: 'diag', note: 'Double 4 in, budget', waste: 0.08, cost: sq(5.75, 4.25, 8), tex: { t: 'lap', e: 4 * IN, vinyl: true } },
  { id: 'ext.shingle.cedar', name: 'Cedar shingles', kind: 'exterior', color: '#a87b55', roughness: 0.85, pattern: 'lap', hatch: 'diag', note: 'Natural, 5 in exposure', waste: 0.1, cost: sq(13, 9.5, 18), tex: { t: 'shingle', e: 5 * IN, w: 0.16, tone: 0.18, kind: 'cedar' } },
  { id: 'ext.brick.red', name: 'Brick, red', kind: 'exterior', color: '#9a4b36', roughness: 0.85, pattern: 'tile', hatch: 'diag', note: 'Modular veneer, running bond', waste: 0.05, cost: sq(23, 16, 31), tex: { t: 'brick', mortar: '#c8c0b3', tone: 0.14 } },
  { id: 'ext.brick.white', name: 'Brick, painted white', kind: 'exterior', color: '#ebe8e1', roughness: 0.82, pattern: 'tile', hatch: 'diag', note: 'Modular veneer, painted', waste: 0.05, cost: sq(25, 18, 33), tex: { t: 'brick', mortar: '#dedad2', tone: 0.03, painted: true } },
  { id: 'ext.stucco', name: 'Stucco, white', kind: 'exterior', color: '#ebe6dc', roughness: 0.92, pattern: 'concrete', hatch: 'dots', note: '3-coat, sand finish', waste: 0, cost: sq(10.5, 8, 14), tex: { t: 'stucco' } },
];

// ------------------------------------------------------------------ roofing (per sq ft of roof surface)
// Architectural asphalt 4.25-7.50; standing seam steel 9.50-17; natural slate 18-38; cedar shake 9-16; TPO/EPDM
// membrane on a flat roof 6.50-12. The default charcoal standing seam is the lot render's kit roof (#3a3d40, a seam
// every 0.45 m).
const SEAM = sq(12.5, 9.5, 17);
const ASPHALT = sq(5.5, 4.25, 7.5);
const ROOFS: FinishDef[] = [
  { id: 'roof.seam.charcoal', name: 'Standing seam, charcoal', kind: 'roof', color: '#3a3d40', roughness: 0.42, metalness: 0.2, pattern: 'board', hatch: 'diag', waste: 0.05, cost: SEAM, tex: { t: 'seam', s: 0.45 } },
  { id: 'roof.seam.galvalume', name: 'Standing seam, Galvalume', kind: 'roof', color: '#a6a9a8', roughness: 0.32, metalness: 0.75, pattern: 'board', hatch: 'diag', waste: 0.05, cost: sq(11.5, 9, 16), tex: { t: 'seam', s: 0.45, galv: true } },
  { id: 'roof.asphalt.charcoal', name: 'Asphalt shingle, charcoal', kind: 'roof', color: '#47484a', roughness: 0.92, pattern: 'lap', hatch: 'diag', note: 'Architectural, 30-year', waste: 0.1, cost: ASPHALT, tex: { t: 'shingle', e: 5.625 * IN, w: 0.33, tone: 0.1, kind: 'asphalt' } },
  { id: 'roof.asphalt.brown', name: 'Asphalt shingle, weathered wood', kind: 'roof', color: '#6d6152', roughness: 0.92, pattern: 'lap', hatch: 'diag', note: 'Architectural, 30-year', waste: 0.1, cost: ASPHALT, tex: { t: 'shingle', e: 5.625 * IN, w: 0.33, tone: 0.12, kind: 'asphalt' } },
  { id: 'roof.slate', name: 'Slate', kind: 'roof', color: '#4c5258', roughness: 0.7, pattern: 'lap', hatch: 'diag', note: 'Natural, 7 in exposure', waste: 0.1, cost: sq(26, 18, 38), tex: { t: 'shingle', e: 7 * IN, w: 0.3, tone: 0.1, kind: 'slate' } },
  { id: 'roof.shake', name: 'Cedar shake', kind: 'roof', color: '#8a6c50', roughness: 0.9, pattern: 'lap', hatch: 'diag', note: 'Medium hand-split', waste: 0.1, cost: sq(12, 9, 16), tex: { t: 'shingle', e: 10 * IN, w: 0.2, tone: 0.2, kind: 'shake' } },
  { id: 'roof.membrane', name: 'Membrane, white', kind: 'roof', color: '#e9eae7', roughness: 0.6, pattern: 'none', hatch: 'dots', note: 'TPO, flat roofs', waste: 0.1, cost: sq(8.5, 6.5, 12), tex: { t: 'membrane' } },
];

// ------------------------------------------------------------------ exterior trim (per linear foot: corners, fascia, rakes, casings)
// PVC or primed 1x4-1x8, installed and painted: 6-14 per lf. Matches the kit trim paint (#efe9dd).
const TRIMS: FinishDef[] = [
  { id: 'trim.white', name: 'Trim, white', kind: 'trim', color: '#efe9dd', roughness: 0.48, pattern: 'none', hatch: 'none', cost: lf(9, 6.5, 13), tex: { t: 'paint' } },
  { id: 'trim.black', name: 'Trim, black', kind: 'trim', color: '#232425', roughness: 0.45, pattern: 'none', hatch: 'none', cost: lf(9, 6.5, 13), tex: { t: 'paint', deep: true } },
  { id: 'trim.charcoal', name: 'Trim, charcoal', kind: 'trim', color: '#3b3d3f', roughness: 0.45, pattern: 'none', hatch: 'none', cost: lf(9, 6.5, 13), tex: { t: 'paint', deep: true } },
  { id: 'trim.cedar', name: 'Trim, natural cedar', kind: 'trim', color: '#a8774c', roughness: 0.7, pattern: 'none', hatch: 'none', cost: lf(10.5, 7.5, 15), tex: { t: 'grain' } },
];

export const FINISHES: FinishDef[] = [...FLOORS, ...PAINTS, ...TILES, ...CABINETS, ...COUNTERS, ...FABRICS, ...WOODS, ...METALS, ...EXTERIOR, ...ROOFS, ...TRIMS];
export const FINISH_BY_ID: ReadonlyMap<FinishId, FinishDef> = new Map(FINISHES.map((f) => [f.id, f]));

// ------------------------------------------------------------------ the standard spec (what "standard finish" means)
/**
 * The house as the lot page prices it: the lot render's board & batten + charcoal standing seam, white oak floors,
 * hex tile in baths, warm white paint, white shaker + quartz kitchen with a subway backsplash. cost.ts calibrates the
 * shell so a typical cottage in this spec costs what the lot page says.
 */
export const STANDARD = {
  exterior: 'ext.bnb.white',
  roof: 'roof.seam.charcoal',
  flatRoof: 'roof.membrane',
  trim: 'trim.white',
  floor: 'floor.oak',
  wall: 'wall.paint.white',
  ceiling: 'wall.paint.ceiling',
  bathTile: 'tile.subway.white',
  backsplash: 'tile.subway.white',
  cabinets: 'cabinet.shaker.white',
  counters: 'counter.quartz',
} as const satisfies Record<string, FinishId>;

/** Default floor per room kind when the room has none and the doc has no default floor for it. */
export const FLOOR_BY_ROOM: Partial<Record<RoomKind, FinishId>> = { bath: 'floor.hex', laundry: 'floor.porcelain.light' };

const KIND_DEFAULT: Record<FinishKind, FinishId> = {
  floor: STANDARD.floor, wall: STANDARD.wall, tile: STANDARD.bathTile, cabinet: STANDARD.cabinets, counter: STANDARD.counters,
  fabric: 'fabric.linen', wood: 'wood.oak', metal: 'metal.black', exterior: STANDARD.exterior, roof: STANDARD.roof, trim: STANDARD.trim,
};

/** Old or AI-written ids that should still resolve. */
const ALIASES: Record<string, FinishId> = {
  'floor.wood': 'floor.oak', 'floor.whiteoak': 'floor.oak', 'floor.lvp': 'floor.lvp.light', 'floor.tile': 'floor.porcelain.light',
  'floor.porcelain': 'floor.porcelain.light', 'wall.white': 'wall.paint.white', 'wall.paint': 'wall.paint.white',
  'counter.quartz.white': 'counter.quartz', 'tile.subway': 'tile.subway.white', 'cabinet.white': 'cabinet.shaker.white',
  'exterior.white': 'ext.bnb.white', 'roof.metal': 'roof.seam.charcoal', 'roof.asphalt': 'roof.asphalt.charcoal',
};

const kindOfId = (id: string): FinishKind | null => {
  const head = id.split('.')[0];
  if (head === 'ext') return 'exterior';
  return (FINISH_KINDS as string[]).includes(head) ? (head as FinishKind) : null;
};

/** The finish for an id, or undefined. Accepts aliases. */
export function finishById(id: FinishId | null | undefined): FinishDef | undefined {
  if (!id) return undefined;
  return FINISH_BY_ID.get(id) ?? FINISH_BY_ID.get(ALIASES[id] ?? '');
}

/** Always a finish: the id if known, else the default of the id's kind (an AI typo never breaks a render), else `fallback`. */
export function resolveFinish(id: FinishId | null | undefined, fallback: FinishId = STANDARD.floor): FinishDef {
  const f = finishById(id);
  if (f) return f;
  const k = id ? kindOfId(id) : null;
  return FINISH_BY_ID.get(k ? KIND_DEFAULT[k] : fallback) ?? FINISHES[0];
}

export const finishesOfKind = (kind: string): FinishDef[] => FINISHES.filter((f) => f.kind === kind);

/** Is this id a finish of one of these kinds? */
export function isKind(id: FinishId | null | undefined, ...kinds: string[]): boolean {
  const f = finishById(id);
  return !!f && kinds.includes(f.kind);
}

// ------------------------------------------------------------------ what a doc is wearing (one answer for every view)
/** Floor finish of a room: its own, else the doc default (for living spaces), else the standard for its kind. */
export function floorOf(doc: DesignDoc, room: Pick<Room, 'floor' | 'kind'> | null | undefined): FinishDef {
  if (room?.floor && finishById(room.floor)) return finishById(room.floor)!;
  const byKind = room ? FLOOR_BY_ROOM[room.kind] : undefined;
  if (byKind) return resolveFinish(byKind);
  return resolveFinish(doc.finishes.defaultFloor, STANDARD.floor);
}

/**
 * Paint on one face of a wall. `side` follows model.ts: left/right of the a→b direction as seen on the plan (y down),
 * so the left normal is (dy, -dx). Exterior walls: the outside face wears the house siding (exteriorOf).
 */
export function wallFinishOf(doc: DesignDoc, wall: Pick<Wall, 'finish'>, side: 'left' | 'right'): FinishDef {
  const own = wall.finish?.[side];
  if (own && finishById(own)) return finishById(own)!;
  return resolveFinish(doc.finishes.defaultWall, STANDARD.wall);
}

export const exteriorOf = (doc: DesignDoc) => resolveFinish(doc.finishes.exterior, STANDARD.exterior);
export const roofOf = (doc: DesignDoc) =>
  resolveFinish(doc.finishes.roof, doc.footprint.roof.form === 'flat' ? STANDARD.flatRoof : STANDARD.roof);
export const trimOf = (doc: DesignDoc) => resolveFinish(doc.finishes.trim, STANDARD.trim);
export const bathTileOf = (doc: DesignDoc) => resolveFinish(doc.finishes.bathTile, STANDARD.bathTile);
export const backsplashOf = (doc: DesignDoc) => resolveFinish(doc.finishes.backsplash, STANDARD.backsplash);
export const cabinetsOf = (doc: DesignDoc) => resolveFinish(doc.finishes.cabinets, STANDARD.cabinets);
export const countersOf = (doc: DesignDoc) => resolveFinish(doc.finishes.counters, STANDARD.counters);
export const ceilingOf = () => FINISH_BY_ID.get(STANDARD.ceiling)!;

/** Short price text for a finish: "$12.50/sq ft", "$375/lf", "×1.15" for allowance factors. */
export function priceText(f: FinishDef): string {
  if (f.cost) {
    const u = f.cost.unit === 'sqft' ? 'sq ft' : f.cost.unit;
    const v = f.cost.usd;
    return `$${Number.isInteger(v) ? v : v.toFixed(2)}/${u}`;
  }
  if (f.factor !== undefined) return f.factor === 1 ? 'base price' : `${f.factor > 1 ? '+' : '−'}${Math.round(Math.abs(f.factor - 1) * 100)}% on the piece`;
  return '';
}
