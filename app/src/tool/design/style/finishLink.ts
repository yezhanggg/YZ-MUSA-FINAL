// A small adapter to the finishes/ and catalog/ lanes, which land on their own schedule: their modules are read if
// they exist (an eager glob is empty when the file is missing, so the style system builds and runs without them),
// and everything here falls back to plain looks when they are not there or export other names.
import * as THREE from 'three';
import type { Finish } from '../contracts';
import type { CatalogId, FinishId } from '../model';

type Mod = Record<string, unknown>;
const first = (g: Record<string, Mod>): Mod => Object.values(g)[0] ?? {};
const FIN = first(import.meta.glob<Mod>('../finishes/index.ts', { eager: true }));
const CAT = first(import.meta.glob<Mod>('../catalog/index.ts', { eager: true }));

const isFinish = (v: unknown): v is Finish => !!v && typeof v === 'object' && typeof (v as Finish).id === 'string' && typeof (v as Finish).color === 'string';

/** Look a thing up in a module by trying the usual export shapes: a getter function, an array, a record or a Map. */
function lookup<T>(mod: Mod, fns: string[], lists: string[], id: string, ok: (v: unknown) => v is T): T | null {
  for (const f of fns) {
    const fn = mod[f];
    if (typeof fn === 'function') {
      try {
        const v = (fn as (id: string) => unknown)(id);
        if (ok(v)) return v;
      } catch {
        /* another shape */
      }
    }
  }
  for (const l of lists) {
    const v = mod[l];
    if (!v) continue;
    if (v instanceof Map && ok(v.get(id))) return v.get(id) as T;
    if (Array.isArray(v)) {
      const hit = v.find((x) => ok(x) && (x as { id: string }).id === id);
      if (hit) return hit as T;
    } else if (typeof v === 'object' && ok((v as Record<string, unknown>)[id])) return (v as Record<string, T>)[id];
  }
  return null;
}

// ------------------------------------------------------------------ finishes

/** A best guess from the id alone ('floor.oak', 'wall.paint.sage', 'counter.quartz'), until finishes/ is in. */
export function guessFinish(id: FinishId): Finish {
  const s = id.toLowerCase();
  const has = (...w: string[]) => w.some((x) => s.includes(x));
  const f = (color: string, roughness: number, pattern?: Finish['pattern'], patternScale?: number, metalness?: number): Finish => ({ id, name: id, kind: s.split('.')[0] || 'other', color, roughness, pattern, patternScale, metalness });
  if (has('walnut')) return f('#6b4a33', 0.55, s.startsWith('floor') ? 'plank' : 'none', 1.2);
  if (has('maple', 'birch', 'ash')) return f('#d4b88f', 0.55, s.startsWith('floor') ? 'plank' : 'none', 1.2);
  if (has('herringbone')) return f('#b98c5e', 0.55, 'herringbone', 0.9);
  if (has('oak', 'wood', 'plank', 'pine')) return f('#b98c5e', 0.55, s.startsWith('floor') ? 'plank' : 'none', 1.2);
  if (has('carpet', 'rug')) return f('#b9b2a6', 0.98, 'carpet', 0.5);
  if (has('concrete', 'cement')) return f('#a9a7a2', 0.8, 'concrete', 2);
  if (has('marble', 'quartz')) return f('#ece9e4', 0.2, 'stone', 1.2);
  if (has('granite', 'stone', 'slate')) return f('#8d8a85', 0.45, 'stone', 1.2);
  if (has('tile')) return f('#e9e6e0', 0.3, 'tile', 0.6);
  if (has('brick')) return f('#9c5a44', 0.85, 'tile', 0.5);
  if (has('shingle', 'asphalt')) return f('#4a4b4d', 0.9, 'board', 0.4);
  if (has('metal', 'steel', 'seam')) return f('#5c6166', 0.4, s.startsWith('roof') ? 'board' : 'none', 0.5, 0.8);
  if (has('lap', 'siding', 'clapboard')) return f('#e9e5dd', 0.85, 'lap', 0.15);
  if (has('board', 'batten')) return f('#e6e2d9', 0.85, 'board', 0.4);
  if (has('black', 'charcoal')) return f('#2d2e30', 0.6);
  if (has('navy', 'blue')) return f('#34466e', 0.7);
  if (has('sage', 'green')) return f('#9aa58c', 0.85);
  if (has('grey', 'gray')) return f('#a7a6a2', 0.85);
  if (has('linen', 'fabric', 'cream')) return f('#d8d0c2', 0.95, 'carpet', 0.3);
  if (has('leather')) return f('#8b5434', 0.48);
  if (has('brass', 'gold')) return f('#b8924a', 0.35, undefined, undefined, 1);
  if (has('chrome')) return f('#e3e4e6', 0.1, undefined, undefined, 1);
  return f('#efebe4', 0.88);
}

const KIND_HEADS: Record<string, string> = { ext: 'exterior' };

/**
 * The finish with this id: from finishes/ when it is there (an unknown id of a known kind gets that kind's default,
 * as finishes/ resolves it), else a guess from the id.
 */
export function finishOf(id: FinishId | undefined | null): Finish | null {
  if (!id) return null;
  const hit = lookup<Finish>(FIN, ['finishById', 'getFinish', 'findFinish'], ['FINISH_BY_ID', 'FINISHES', 'finishes', 'ALL_FINISHES', 'BY_ID'], id, isFinish);
  if (hit) return hit;
  const resolve = FIN.resolveFinish;
  if (typeof resolve === 'function') {
    try {
      const r = (resolve as (id: string) => unknown)(id);
      const head = id.split('.')[0];
      if (isFinish(r) && r.kind === (KIND_HEADS[head] ?? head)) return r;
    } catch {
      /* fall through */
    }
  }
  return guessFinish(id);
}

/** finishes/'s standard spec ids (exterior, roof, trim, floor, wall, ceiling...), if it has one. */
export function standardFinish(key: string): FinishId | undefined {
  const st = FIN.STANDARD as Record<string, unknown> | undefined;
  const v = st?.[key];
  return typeof v === 'string' ? v : undefined;
}

/** True when finishes/ is loaded (its ids resolve to real finishes with textures). */
export const hasFinishes = () => typeof FIN.finishTextures === 'function' || Array.isArray(FIN.FINISHES);

export interface TexSet {
  map: THREE.Texture;
  normalMap?: THREE.Texture | null;
  normalScale?: number;
  /** The texture's own repeat is 1 / tile metres: give it UVs in metres. Else one texture = one tile of the pattern. */
  metric: boolean;
  /** Shared and cached by finishes/: never dispose. */
  shared: boolean;
}

/** finishes/'s textures for a finish (colour + normal map, metric, cached by finishes/), or null. */
export function finishTexSet(f: Finish): TexSet | null {
  const fn = FIN.finishTextures;
  if (typeof fn === 'function') {
    try {
      const t = (fn as (f: Finish) => { map?: unknown; normalMap?: unknown; normalScale?: number })(f);
      if (t?.map instanceof THREE.Texture)
        return { map: t.map, normalMap: t.normalMap instanceof THREE.Texture ? t.normalMap : null, normalScale: t.normalScale ?? 1, metric: true, shared: true };
    } catch {
      /* fall through */
    }
  }
  const one = finishTextureOf(f, 512);
  return one ? { map: one, metric: false, shared: false } : null;
}

/** Calls `cb` each time a finish texture's real pixels land (they paint off the main thread); returns the unsubscribe. */
export function onFinishPainted(cb: () => void): () => void {
  const fn = FIN.onFinishPainted;
  return typeof fn === 'function' ? (fn as (cb: () => void) => () => void)(cb) : () => {};
}
/** How many finish textures still show their quick preview (0 when finishes/ paints synchronously or is not there). */
export function finishPaintsPending(): number {
  const fn = FIN.finishPaintsPending;
  return typeof fn === 'function' ? Number((fn as () => number)()) || 0 : 0;
}

/** finishes/'s own texture for a finish, if it exports a generator (a canvas or a texture), else null. */
export function finishTextureOf(f: Finish, size: number): THREE.Texture | null {
  const names = ['textureFor', 'makeFinishTexture', 'finishCanvas', 'patternCanvas', 'makeTexture'];
  for (const n of names) {
    const fn = FIN[n];
    if (typeof fn !== 'function') continue;
    for (const arg of [f, f.id]) {
      try {
        const v = (fn as (a: unknown, s?: number) => unknown)(arg, size);
        if (v instanceof THREE.Texture) return v;
        if (typeof HTMLCanvasElement !== 'undefined' && v instanceof HTMLCanvasElement) return new THREE.CanvasTexture(v);
        if (typeof OffscreenCanvas !== 'undefined' && v instanceof OffscreenCanvas) return new THREE.CanvasTexture(v as unknown as HTMLCanvasElement);
        const map = (v as { map?: unknown } | null)?.map;
        if (map instanceof THREE.Texture) return map;
      } catch {
        /* another shape */
      }
    }
  }
  return null;
}

// ------------------------------------------------------------------ catalog names (callout labels)

const isNamed = (v: unknown): v is { id: string; name: string } => !!v && typeof v === 'object' && typeof (v as { name?: unknown }).name === 'string';

/** 'bed.queen' -> 'Queen bed' style fallback: the id's words, last first. */
export function nameFromId(id: CatalogId): string {
  const w = id.split(/[._-]+/).filter(Boolean);
  if (w.length > 1) w.unshift(w.pop()!);
  return w.join(' ');
}

/** The catalog's name for an item type, else words from the id. */
export function catalogName(id: CatalogId): string {
  const hit = lookup<{ id: string; name: string }>(CAT, ['getCatalogItem', 'catalogItem', 'getItem', 'byId', 'findItem'], ['CATALOG_BY_ID', 'CATALOG', 'catalog', 'ITEMS', 'BY_ID'], id, isNamed);
  return hit?.name ?? nameFromId(id);
}
