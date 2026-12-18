// Design Studio contracts between lanes. Each folder owns its implementation; these shapes are shared.
// Change a shape here only additively (new optional fields), and say so in your report.
import type * as THREE from 'three';
import type { CatalogId, DesignDoc, FinishId, Id, Item, Opening, RoomKind, Size3, Vec2 } from './model';

// ------------------------------------------------------------------ catalog/ (furniture, fixtures, doors, windows)
export type Category =
  | 'living' | 'bedroom' | 'kitchen' | 'dining' | 'bath' | 'office' | 'storage' | 'laundry' | 'lighting' | 'decor' | 'plants'
  | 'outdoor' | 'door' | 'window';

/** A material slot inside a model. The style system maps slots to materials (blueprint: white/blue; photo: PBR). */
export type Part =
  | 'body' | 'accent' | 'wood' | 'fabric' | 'leather' | 'metal' | 'chrome' | 'glass' | 'ceramic' | 'stone' | 'plant' | 'pot'
  | 'light' | 'paper' | 'mattress' | 'water';

export interface BuildCtx {
  /** Material for a slot. `finish` is the item's finish (if the slot follows it). */
  mat(part: Part, finish?: FinishId): THREE.Material;
  /** Detail level: 0 = thumbnail/far, 1 = normal, 2 = close-up/walkthrough. */
  lod: 0 | 1 | 2;
  /**
   * Optional (style/ makeBuildCtx has it; three/ uses it for the building shell): material for a tagged surface
   * (walls, exterior walls, floors, roof, trim as kind 'opening', ground). Without it three/ uses mat('body', finish).
   */
  tag?(tag: MeshTag, finish?: FinishId): THREE.Material;
  /** Optional (style/): a context for one item (blueprint: item.accent draws every part but glass in solid ink). */
  forItem?(item: Pick<Item, 'accent' | 'finish'>): BuildCtx;
}

/** One plan symbol stroke/fill, in item-local metres, origin = item centre, +y = item front. */
export interface PlanShape {
  d: string; // SVG path data
  fill?: 'none' | 'body' | 'accent' | 'glass';
  stroke?: 'line' | 'thin' | 'dash' | 'none';
}

export interface CatalogItem {
  id: CatalogId;
  name: string;
  category: Category;
  /** Default size, metres. */
  size: Size3;
  min?: Partial<Size3>;
  max?: Partial<Size3>;
  /** floor = sits on the floor; wall = hangs on a wall at elev; ceiling; counter = on a counter. */
  mount: 'floor' | 'wall' | 'ceiling' | 'counter';
  defaultElev?: number;
  /** Rooms it belongs to (templates, AI, catalog filtering). */
  rooms?: RoomKind[];
  /** Free space it needs in front/sides/back, metres (rules/ checks it). */
  clearance?: { front?: number; side?: number; back?: number };
  /** Which finishes apply (finishes/ categories), e.g. ['wood','fabric']. */
  finishKinds?: string[];
  /** Openings only: door/window behaviour. */
  opening?: { kind: Opening['kind']; defaultSill: number; swing?: boolean };
  tags?: string[];
  plan(item: Item): PlanShape[];
  build(item: Item, ctx: BuildCtx): THREE.Object3D;
}

// ------------------------------------------------------------------ style/ (blueprint + photo)
export type StyleMode = 'blueprint' | 'photo';
export const BLUEPRINT = { ink: '#2b3a9e', paper: '#ffffff', accent: '#2b3a9e', dash: [6, 5] as const } as const;

/** Every mesh the 3D scene builds is tagged so the style system and pickers know what it is. */
export interface MeshTag {
  kind: 'wall' | 'floor' | 'ceiling' | 'roof' | 'item' | 'opening' | 'ground' | 'helper';
  id?: Id; // doc id of the wall/item/opening
  part?: Part;
  /** Walls only: faces the camera (cut-away hides or lowers it). */
  exterior?: boolean;
}

// ------------------------------------------------------------------ views (plan/, three/, walk/) ↔ Studio shell
/** Each mounted view registers one so the shell can drop catalog items where the pointer is. */
export interface Picker {
  /** Plan point under the screen point, on the active level's floor, or null if off the view. */
  screenToPlan(clientX: number, clientY: number): Vec2 | null;
  /** Bring this view to show the given ids. */
  frame?(ids: Id[]): void;
  /** PNG of the current view (blueprint export etc.). */
  snapshot?(opts?: { scale?: number; transparent?: boolean }): Promise<Blob>;
}

// ------------------------------------------------------------------ finishes/ (materials + cost)
export interface Finish {
  id: FinishId;
  name: string;
  /** 'floor' | 'wall' | 'cabinet' | 'counter' | 'fabric' | 'wood' | 'metal' | 'exterior' | 'roof' | 'trim' | 'tile' */
  kind: string;
  /** Photo mode: base colour + PBR. Texture is generated procedurally (no downloaded images). */
  color: string;
  roughness: number;
  metalness?: number;
  pattern?: 'plank' | 'tile' | 'herringbone' | 'board' | 'lap' | 'stone' | 'concrete' | 'carpet' | 'none';
  patternScale?: number;
  /** Plan hatch for blueprint mode. */
  hatch?: 'none' | 'planks' | 'grid' | 'diag' | 'dots';
  /** USD per unit, PA mid-cost level; unit = 'sqft' | 'lf' | 'each'. */
  cost?: { unit: 'sqft' | 'lf' | 'each'; usd: number; low?: number; high?: number };
}

export interface CostLine { label: string; qty: number; unit: string; usd: number; group: string }
export interface CostEstimate { lines: CostLine[]; total: number; low: number; high: number; perSqft: number }

// ------------------------------------------------------------------ rules/ (checks, templates, lot link)
export type Severity = 'error' | 'warn' | 'info';
export interface Check {
  id: string;
  severity: Severity;
  /** Short plain sentence: "Bedroom has no egress window". */
  text: string;
  /** Code reference, e.g. "IRC R310.1". */
  ref?: string;
  ids?: Id[];
  at?: Vec2;
}

// ------------------------------------------------------------------ ai/ (furnish + import)
export interface FurnishRequest { doc: DesignDoc; brief: string; rooms?: RoomKind[]; budgetUsd?: number }
export interface ImportResult { doc: DesignDoc; confidence: number; notes: string[] }
