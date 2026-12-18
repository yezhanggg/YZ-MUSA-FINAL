// How the style system reads the scene: MeshTags (contracts.ts) on objects, the Part a material was made for, and
// the ids and flags the blueprint line pass draws from.
//
// A tag is read from `object.userData.tag` (preferred) or from a flat `object.userData` that has a `kind`. A mesh
// without a tag takes the nearest tagged ancestor's (catalog models tag only the item's root group).
import type * as THREE from 'three';
import type { MeshTag, Part } from '../contracts';

/** The layer of things drawn on top of the blueprint lines (callout labels, leaders, gizmos that should stay clean). */
export const OVERLAY_LAYER = 31;

/** Bits of the blueprint flag channel. */
export const FLAG = {
  /** Filled solid ink (Part 'accent', item.accent, plants). Lines inside are drawn in paper colour. */
  INK: 1,
  /** Plant foliage: ink fill and no lines inside at all. */
  PLANT: 2,
  /** No lines of its own (the ground). Outlines of things against it are still drawn. */
  NOLINES: 4,
  SELECTED: 8,
  HOVER: 16,
  GLASS: 32,
} as const;

/** What the blueprint material of a part looks like: paper fill, ink fill, or plant (ink, no inner lines). */
export type InkFill = 'paper' | 'ink' | 'plant' | 'glass' | 'none';

export const fillOfPart = (part: Part | undefined): InkFill =>
  part === 'accent' ? 'ink' : part === 'plant' ? 'plant' : part === 'glass' || part === 'water' ? 'glass' : 'paper';

export const flagsOfFill = (fill: InkFill | undefined): number =>
  fill === 'ink' ? FLAG.INK : fill === 'plant' ? FLAG.INK | FLAG.PLANT : fill === 'glass' ? FLAG.GLASS : fill === 'none' ? FLAG.NOLINES : 0;

const isTag = (v: unknown): v is MeshTag => !!v && typeof v === 'object' && typeof (v as { kind?: unknown }).kind === 'string';

/** The tag set on this object itself, if any. */
export function ownTag(o: THREE.Object3D): MeshTag | null {
  const u = o.userData as Record<string, unknown> | undefined;
  if (!u) return null;
  if (isTag(u.tag)) return u.tag;
  if (isTag(u)) return u as unknown as MeshTag;
  return null;
}

/**
 * The object's tag, read up the tree: kind and part from the nearest tag, the doc id from the nearest tag that has
 * one (catalog builds tag each part mesh { kind, part } and the 3D view tags the item's root { kind, id }).
 * `owner` is the object carrying the id (or the nearest tag when there is no id).
 */
export function tagOf(o: THREE.Object3D): { tag: MeshTag; owner: THREE.Object3D } | null {
  let near: MeshTag | null = null;
  let nearOwner: THREE.Object3D | null = null;
  for (let p: THREE.Object3D | null = o; p; p = p.parent) {
    const t = ownTag(p);
    if (!t) continue;
    if (!near) {
      near = t;
      nearOwner = p;
    }
    if (t.id) return { tag: t === near ? t : { ...near, id: t.id, exterior: near.exterior ?? t.exterior }, owner: p };
  }
  return near && nearOwner ? { tag: near, owner: nearOwner } : null;
}

/** 32-bit FNV-1a of a string. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * The surface group a mesh belongs to for outlines: two touching surfaces of the same group show no line where
 * they meet (only creases and depth steps). Walls are one group (segments around openings and corner joins read as
 * one solid), floors one, roofs one; items, openings and anything untagged draw an outline around every mesh.
 * `userData.inkGroup` on a mesh or an ancestor overrides it.
 */
export function groupKey(mesh: THREE.Object3D, tag: MeshTag | null): string {
  for (let p: THREE.Object3D | null = mesh; p; p = p.parent) {
    const g = (p.userData as { inkGroup?: unknown } | undefined)?.inkGroup;
    if (typeof g === 'string' || typeof g === 'number') return `g:${g}`;
  }
  if (tag && (tag.kind === 'wall' || tag.kind === 'floor' || tag.kind === 'roof' || tag.kind === 'ceiling' || tag.kind === 'ground')) return `k:${tag.kind}`;
  return `m:${mesh.id}`;
}

/** An id for the line pass: an integer in 1..max (0 is the background). */
export const idOf = (key: string, max: number) => 1 + (hashString(key) % max);

/** The Part a material was made for (makeBuildCtx sets it), else the tag's. */
export function partOf(material: THREE.Material | null | undefined, tag: MeshTag | null): Part | undefined {
  const p = (material?.userData as { inkPart?: Part } | undefined)?.inkPart;
  return p ?? tag?.part;
}

/** The blueprint fill a material asked for (makeBuildCtx / styleForTag set userData.inkFill). */
export function fillOf(material: THREE.Material | null | undefined, tag: MeshTag | null): InkFill {
  const f = (material?.userData as { inkFill?: InkFill } | undefined)?.inkFill;
  if (f) return f;
  if (tag?.kind === 'ground') return 'none';
  return fillOfPart(partOf(material, tag));
}
