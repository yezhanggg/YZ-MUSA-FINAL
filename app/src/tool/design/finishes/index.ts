// Design Studio finishes + cost (lane D8). The shell (ui/lanes.ts), the style system (style/finishLink.ts) and the
// plan (plan/catalogLink.ts) read this module by name; keep these exports stable.
export * from './finishes';
export { estimate, referenceCottage, finishShare, softCosts, GROUPS, ROOF_FRAMING, usd, usdK, type DesignCost, type DesignCostLine, type EstimateOpts, type CostGroup } from './cost';
export { takeoff, levelAreas, itemRole, furniturePrice, openingPrice, lookupCatalog, innerSide, leftNormal, type CatalogLike, type Takeoff, type Qty } from './takeoff';
export { tileOf, paintFinish, type TileSize } from './paint';
export {
  finishTextures, finishMaterial, finishMaterialParams, applyFinish, setFinishAnisotropy, setFinishResolution, disposeFinishTextures, drawSwatch, swatchURL,
  setFinishPaint, onFinishPainted, finishPaintsPending, whenFinishesPainted,
} from './textures';
export { hatchSpec, hatchId, hatchFill, hatchPattern, HatchDefs, hatchDefsSvg, type HatchOpts, type HatchSpec } from './hatches';
export { FinishPanel, FinishPicker } from './FinishPanel';
export { CostPanel } from './CostPanel';

import { finishTextures } from './textures';
import type { FinishDef } from './finishes';
/** The colour map of a finish as a THREE texture (metre UVs; repeat already set). Size is ignored: one resolution. */
export const finishTexture = (f: FinishDef | string, _size?: number) => finishTextures(f).map;
