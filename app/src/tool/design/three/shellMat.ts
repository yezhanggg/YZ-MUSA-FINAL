// Materials for the parts of the building three/ makes itself, asked of the style's BuildCtx: its tag() when it has
// one (style/ makeBuildCtx), else the local fallback's surface(), else plain mat('body').
import type * as THREE from 'three';
import type { BuildCtx, MeshTag } from '../contracts';
import type { FinishId, Item } from '../model';

export type ShellSurface = 'wallIn' | 'wallOut' | 'wallCap' | 'floor' | 'slab' | 'roof' | 'roofUnder' | 'stair' | 'ground';

/** The tag each surface is asked for (trim = kind 'opening' in style/). */
const TAGS: Record<ShellSurface, MeshTag> = {
  wallIn: { kind: 'wall' },
  wallOut: { kind: 'wall', exterior: true },
  wallCap: { kind: 'wall' },
  floor: { kind: 'floor' },
  slab: { kind: 'wall' }, // the plinth band reads as a plain surface (no floor hatch); finish 'floor.concrete'
  roof: { kind: 'roof' },
  roofUnder: { kind: 'opening' },
  stair: { kind: 'floor' },
  ground: { kind: 'ground' },
};

export type SceneCtx = BuildCtx & { surface?(s: ShellSurface, finish?: FinishId): THREE.Material };

export function shellMat(ctx: SceneCtx, s: ShellSurface, finish?: FinishId): THREE.Material {
  if (ctx.tag) return ctx.tag(TAGS[s], finish);
  if (ctx.surface) return ctx.surface(s, finish);
  return ctx.mat(s === 'floor' || s === 'stair' ? 'wood' : 'body', finish);
}

/** The context to build one item with (blueprint accent = solid ink). */
export function itemCtx(ctx: SceneCtx, item: Pick<Item, 'accent' | 'finish'> & { type?: string }, blueprint: boolean): BuildCtx {
  // The whole item (with its type) goes to the style lane: it picks per-type looks from it.
  if (ctx.forItem) return (ctx.forItem as (it: typeof item) => BuildCtx)(item);
  if (!blueprint || !item.accent) return ctx;
  return { lod: ctx.lod, mat: (part, f) => ctx.mat(part === 'glass' || part === 'water' ? part : 'accent', f) };
}
