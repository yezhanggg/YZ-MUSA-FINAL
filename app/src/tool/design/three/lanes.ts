// three/'s links to the lanes it builds on, which land on their own schedule. Each module is read through an eager
// glob: a file that is not there yet gives an empty glob (no build error) and the scene uses its local fallback.
// When the file lands, Vite re-runs the glob and the real one takes over.
//   catalog/index.ts (D5): CatalogItem.build(item, ctx) for furniture, doors and windows
//   style/index.ts   (D4): makeBuildCtx(mode, finishes) + the <DesignStyle> layer (lights, lines, post)
//   style/export.ts  (D4): exportPNG for the picker's snapshot
//   walk/index.ts    (D9): <WalkLayer/> mounted inside the Canvas (it reaches the scene through Design3DContext)
// Core (D1: geometry.ts, ops.ts) is imported directly: it is the contract.
import type { ComponentType } from 'react';
import type * as THREE from 'three';
import type { BuildCtx, CatalogItem, StyleMode } from '../contracts';
import type { CatalogId, DesignDoc } from '../model';

type Mod = Record<string, unknown>;
const first = (g: Record<string, unknown>): Mod | null => (Object.values(g)[0] as Mod | undefined) ?? null;

const CAT = first(import.meta.glob('../catalog/index.ts', { eager: true }));
/** Until catalog/index.ts is there: every catalog module (pieces found in their exported lists). */
const CAT_PARTS = CAT ? {} : (import.meta.glob(['../catalog/*.ts', '!../catalog/*.test.ts', '!../catalog/index.ts'], { eager: true }) as Record<string, Mod>);
const STYLE = first(import.meta.glob('../style/index.ts', { eager: true }));
const EXPORT = first(import.meta.glob('../style/export.ts', { eager: true }));
const WALK = first(import.meta.glob('../walk/index.ts', { eager: true }));

const fn = <T>(mod: Mod | null, names: string[]): T | null => {
  if (!mod) return null;
  for (const n of names) if (typeof mod[n] === 'function') return mod[n] as T;
  return null;
};

const isItem = (v: unknown): v is CatalogItem =>
  !!v && typeof v === 'object' && typeof (v as CatalogItem).id === 'string' && typeof (v as CatalogItem).build === 'function';

let byId: Map<string, CatalogItem> | null = null;
function catalogMap(): Map<string, CatalogItem> {
  if (byId) return byId;
  byId = new Map();
  if (!CAT) {
    for (const m of Object.values(CAT_PARTS))
      for (const v of Object.values(m)) {
        const list = Array.isArray(v) ? v : v instanceof Map ? [...v.values()] : [];
        for (const c of list) if (isItem(c)) byId.set(c.id, c);
      }
    return byId;
  }
  for (const k of ['CATALOG', 'catalog', 'ITEMS', 'items', 'CATALOG_ITEMS', 'BY_ID', 'default', 'all']) {
    let v = CAT[k];
    if (typeof v === 'function' && !isItem(v)) {
      try {
        v = (v as () => unknown)();
      } catch {
        continue;
      }
    }
    const list = v instanceof Map ? [...v.values()] : Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : [];
    for (const c of list) if (isItem(c)) byId.set(c.id, c);
    if (byId.size) break;
  }
  return byId;
}

/** The catalog piece for an id (D5), or null (the scene then draws a plain box / a stand-in door or window). */
export function catalogItem(id: CatalogId): CatalogItem | null {
  const get = fn<(id: string) => unknown>(CAT, ['getItem', 'catalogItem', 'getCatalogItem', 'itemById', 'byId', 'get']);
  if (get) {
    try {
      const v = get(id);
      if (isItem(v)) return v;
    } catch {
      /* other shape */
    }
  }
  return catalogMap().get(id) ?? null;
}

export const hasCatalog = () => !!CAT || catalogMap().size > 0;

/** D4's material factory for a mode, or null. */
export function styleCtx(mode: StyleMode, doc: DesignDoc): BuildCtx | null {
  const make = fn<(mode: StyleMode, finishes?: unknown) => BuildCtx>(STYLE, ['makeBuildCtx', 'buildCtxFor', 'createBuildCtx']);
  if (!make) return null;
  try {
    return make(mode, doc.finishes);
  } catch (e) {
    console.warn('[design 3d] style makeBuildCtx failed', e);
    return null;
  }
}

/** D4's scene layer (lights, environment, line pass, callouts), or null. */
export function styleLayer(): ComponentType<{ mode: StyleMode }> | null {
  return fn<ComponentType<{ mode: StyleMode }>>(STYLE, ['DesignStyle', 'StyleLayer', 'Style']);
}

/** D4's picture export: (gl, scene, camera, { scale, transparent }) → PNG blob, drawn through the style's passes. */
export function styleExport(): ((gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, o: { scale?: number; transparent?: boolean }) => Promise<Blob>) | null {
  return fn(EXPORT, ['exportPNG']);
}

/** D9's in-Canvas layer (walk camera + controls, tour camera, door leaves), or null. Read at render time. */
export function walkLayer(): ComponentType | null {
  return fn<ComponentType>(WALK, ['WalkLayer']);
}

/** Which lanes three/ found (the harness and the report). */
export const laneInfo = () => ({ catalog: !!CAT, catalogItems: catalogMap().size, style: !!STYLE, styleLayer: !!styleLayer(), exportPNG: !!styleExport(), walk: !!walkLayer() });
