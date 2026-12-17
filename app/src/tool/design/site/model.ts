// The yard around the cottage (lane D15): what `doc.site` holds. Plain JSON, plan metres, same axes as the cottage
// (model.ts): x right, y down the screen, the cottage's footprint at 0..w x 0..d, its front (door side) at y = d.
// three.js: X = x, Z = y, Y up; the cottage's ground floor is at Y = 0 and the ground at the cottage is GRADE below.
//
// Two kinds of content:
// - context, read from the lot (siteFromLot): the lot line, its edges with roles and the setback lines, the main house
//   and other buildings, trees, the ground's heights and the lot's limits. Never edited by hand; rebuilt from the lot.
// - the design: surfaces (deck, patio, path, lawn, gravel, garden bed), fences and plants / outdoor furniture.
import type { FinishId, Id, Item, Vec2 } from '../model';

/** Ground at the cottage, metres below its ground floor (three/ Building draws the ground slab 0.25 m deep). */
export const GRADE = -0.25;

export type SurfaceKind = 'deck' | 'patio' | 'path' | 'lawn' | 'gravel' | 'garden';
export const SURFACE_KINDS: SurfaceKind[] = ['deck', 'patio', 'path', 'lawn', 'gravel', 'garden'];

export interface SiteSurface {
  id: Id;
  kind: SurfaceKind;
  /** Outline, plan metres, open ring (paths: the outline of `line` at `width`, kept in step by the ops). */
  ring: Vec2[];
  finish?: FinishId;
  /**
   * Height of the top. Deck: metres above the cottage's ground floor (Y; a deck at the door is a step below the
   * floor). Other kinds: metres above the ground where they lie (0 = flush; a raised garden bed 0.3).
   */
  elev?: number;
  /** Paths: centre line and width (metres). */
  line?: Vec2[];
  width?: number;
  /** Decks: steps down to the ground on one edge (edge i = ring[i] → ring[i+1], t = centre along it 0..1). */
  steps?: { edge: number; t: number; width: number } | null;
  label?: string;
}

export type FenceStyle = 'privacy' | 'picket' | 'rail' | 'wire';
export const FENCE_STYLES: FenceStyle[] = ['privacy', 'picket', 'rail', 'wire'];

export interface SiteFence {
  id: Id;
  /** Polyline, plan metres. */
  line: Vec2[];
  /** Metres. */
  height: number;
  style: FenceStyle;
  finish?: FinishId;
}

export interface SiteEdge {
  a: Vec2;
  b: Vec2;
  role: 'front' | 'rear' | 'side';
  party?: boolean;
}

export interface SiteSetback {
  a: Vec2;
  b: Vec2;
  role: 'front' | 'rear' | 'side';
  ft: number;
}

export interface SiteBuilding {
  ring: Vec2[];
  /** Metres to the roof top. */
  height: number;
  role: 'main' | 'garage' | 'shed' | 'other';
}

export interface SiteTree {
  x: number;
  y: number;
  /** Metres, base to top. */
  h: number;
  /** Crown radius, metres. */
  r: number;
}

/** Ground heights on a grid, metres relative to the cottage's grade (0 = the ground at the cottage). */
export interface SiteGround {
  x0: number;
  y0: number;
  step: number;
  nx: number;
  ny: number;
  /** Row-major (y then x), nx * ny values. */
  z: number[];
}

export interface SiteLimits {
  lotAreaM2: number;
  /** Share of the lot (0..1) the rules allow to be impervious / covered by buildings; null = no limit known. */
  maxImpervious?: number | null;
  maxCoverage?: number | null;
}

export interface SiteDoc {
  // ---- context from the lot (siteFromLot)
  lotId?: string;
  /** Lot line, open ring. */
  lot?: Vec2[];
  edges?: SiteEdge[];
  setbacks?: SiteSetback[];
  /** The main house (largest 'main' building). */
  house?: SiteBuilding | null;
  /** Garages, sheds and other buildings on the lot. */
  buildings?: SiteBuilding[];
  trees?: SiteTree[];
  ground?: SiteGround | null;
  limits?: SiteLimits;
  /**
   * Where the plan sits on the map: the cottage box centre (lon, lat), the plan's +x as a compass bearing (deg), and
   * the footprint (w, d) the plan was laid out for: the box centre is plan (w/2, d/2), so a resized cottage shifts the
   * yard by half the change (alignSite).
   */
  geo?: { center: [number, number]; bearingX: number; w: number; d: number };
  // ---- the design
  surfaces: SiteSurface[];
  fences: SiteFence[];
  /** Plants and outdoor furniture (catalog ids; site/plants.ts adds landscape plants). Level 0, elev above the ground or deck. */
  plants: Item[];
}

export const emptySite = (): SiteDoc => ({ surfaces: [], fences: [], plants: [] });

/** Anything that carries an optional `site` (the DesignDoc). */
export interface HasSite {
  site?: SiteDoc;
}

/** The doc's site, or an empty one (never null). */
export function getSite(doc: HasSite): SiteDoc {
  const s = doc.site;
  if (!s) return emptySite();
  return { ...s, surfaces: s.surfaces ?? [], fences: s.fences ?? [], plants: s.plants ?? [] };
}

/** A new doc with the site changed by `fn` (returns the same doc when `fn` returns the same site). */
export function setSite<D extends HasSite>(doc: D, fn: (s: SiteDoc) => SiteDoc): D {
  const cur = getSite(doc);
  const next = fn(cur);
  if (next === cur) return doc;
  return { ...doc, site: next };
}

/** Does the doc have a lot around it (context from siteFromLot)? */
export const hasLot = (doc: HasSite) => !!doc.site?.lot && doc.site.lot.length >= 3;

/** Every id in the site design. */
export function siteIds(s: SiteDoc): Set<Id> {
  return new Set([...s.surfaces.map((x) => x.id), ...s.fences.map((x) => x.id), ...s.plants.map((x) => x.id)]);
}

// ------------------------------------------------------------------ validation (persist.ts drops unknown fields)
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pt = (v: unknown): Vec2 | null => (isObj(v) && num(v.x) && num(v.y) && Math.abs(v.x) < 5000 && Math.abs(v.y) < 5000 ? { x: v.x, y: v.y } : null);
const pts = (v: unknown, min: number): Vec2[] | null => {
  if (!Array.isArray(v) || v.length > 2000) return null;
  const out = v.map(pt);
  return out.length >= min && out.every(Boolean) ? (out as Vec2[]) : null;
};
const str = (v: unknown, max = 80) => (typeof v === 'string' && v.length <= max ? v : undefined);

/**
 * A clean SiteDoc from untrusted JSON (a saved or imported design), or null. Unreadable entries are dropped; the
 * context is kept when it reads. For persist.ts's validateDoc (it does not know `site` yet).
 */
export function validateSite(x: unknown): SiteDoc | null {
  if (!isObj(x)) return null;
  const out = emptySite();
  const lot = pts(x.lot, 3);
  if (lot) out.lot = lot;
  if (str(x.lotId)) out.lotId = str(x.lotId);
  if (Array.isArray(x.edges))
    out.edges = x.edges.flatMap((e) => {
      if (!isObj(e)) return [];
      const a = pt(e.a), b = pt(e.b);
      const role = e.role === 'front' || e.role === 'rear' || e.role === 'side' ? e.role : null;
      return a && b && role ? [{ a, b, role, ...(e.party === true ? { party: true } : {}) }] : [];
    });
  if (Array.isArray(x.setbacks))
    out.setbacks = x.setbacks.flatMap((e) => {
      if (!isObj(e)) return [];
      const a = pt(e.a), b = pt(e.b);
      const role = e.role === 'front' || e.role === 'rear' || e.role === 'side' ? e.role : null;
      return a && b && role && num(e.ft) ? [{ a, b, role, ft: e.ft }] : [];
    });
  const bld = (v: unknown): SiteBuilding | null => {
    if (!isObj(v)) return null;
    const ring = pts(v.ring, 3);
    const role = v.role === 'main' || v.role === 'garage' || v.role === 'shed' || v.role === 'other' ? v.role : 'other';
    return ring && num(v.height) ? { ring, height: Math.max(1, Math.min(40, v.height)), role } : null;
  };
  if (x.house !== undefined) out.house = bld(x.house);
  if (Array.isArray(x.buildings)) out.buildings = x.buildings.map(bld).filter((b): b is SiteBuilding => !!b);
  if (Array.isArray(x.trees))
    out.trees = x.trees.flatMap((t) => (isObj(t) && num(t.x) && num(t.y) && num(t.h) && num(t.r) ? [{ x: t.x, y: t.y, h: t.h, r: t.r }] : [])).slice(0, 400);
  if (isObj(x.ground)) {
    const g = x.ground;
    if (num(g.x0) && num(g.y0) && num(g.step) && g.step > 0 && num(g.nx) && num(g.ny) && Array.isArray(g.z) && g.z.length === g.nx * g.ny && g.z.length <= 40000 && g.z.every(num))
      out.ground = { x0: g.x0, y0: g.y0, step: g.step, nx: g.nx, ny: g.ny, z: g.z as number[] };
  }
  if (isObj(x.limits) && num(x.limits.lotAreaM2))
    out.limits = {
      lotAreaM2: x.limits.lotAreaM2,
      maxImpervious: num(x.limits.maxImpervious) ? x.limits.maxImpervious : null,
      maxCoverage: num(x.limits.maxCoverage) ? x.limits.maxCoverage : null,
    };
  if (isObj(x.geo) && Array.isArray(x.geo.center) && num(x.geo.center[0]) && num(x.geo.center[1]) && num(x.geo.bearingX) && num(x.geo.w) && num(x.geo.d))
    out.geo = { center: [x.geo.center[0], x.geo.center[1]], bearingX: x.geo.bearingX, w: x.geo.w, d: x.geo.d };
  const seen = new Set<string>();
  const okId = (v: unknown) => {
    const id = str(v, 64);
    if (!id || seen.has(id)) return null;
    seen.add(id);
    return id;
  };
  if (Array.isArray(x.surfaces))
    out.surfaces = x.surfaces.flatMap((s): SiteSurface[] => {
      if (!isObj(s)) return [];
      const id = okId(s.id);
      const kind = SURFACE_KINDS.includes(s.kind as SurfaceKind) ? (s.kind as SurfaceKind) : null;
      const ring = pts(s.ring, 3);
      if (!id || !kind || !ring) return [];
      const o: SiteSurface = { id, kind, ring };
      if (str(s.finish)) o.finish = str(s.finish);
      if (num(s.elev)) o.elev = Math.max(-5, Math.min(5, s.elev));
      const line = pts(s.line, 2);
      if (line) o.line = line;
      if (num(s.width) && s.width > 0) o.width = Math.min(10, s.width);
      if (isObj(s.steps) && num(s.steps.edge) && num(s.steps.t) && num(s.steps.width))
        o.steps = { edge: Math.max(0, Math.floor(s.steps.edge)), t: Math.max(0, Math.min(1, s.steps.t)), width: Math.max(0.6, Math.min(6, s.steps.width)) };
      if (str(s.label)) o.label = str(s.label);
      return [o];
    });
  if (Array.isArray(x.fences))
    out.fences = x.fences.flatMap((f): SiteFence[] => {
      if (!isObj(f)) return [];
      const id = okId(f.id);
      const line = pts(f.line, 2);
      if (!id || !line) return [];
      const style = FENCE_STYLES.includes(f.style as FenceStyle) ? (f.style as FenceStyle) : 'privacy';
      const o: SiteFence = { id, line, height: num(f.height) ? Math.max(0.3, Math.min(3, f.height)) : 1.83, style };
      if (str(f.finish)) o.finish = str(f.finish);
      return [o];
    });
  if (Array.isArray(x.plants))
    out.plants = x.plants.flatMap((p): Item[] => {
      if (!isObj(p)) return [];
      const id = okId(p.id);
      const pos = pt(p.pos);
      const type = str(p.type);
      const sz = isObj(p.size) && num(p.size.w) && num(p.size.d) && num(p.size.h) ? { w: p.size.w, d: p.size.d, h: p.size.h } : null;
      if (!id || !pos || !type || !sz) return [];
      const o: Item = { id, type, level: 0, pos, rot: num(p.rot) ? p.rot : 0, size: sz, elev: num(p.elev) ? p.elev : 0 };
      if (str(p.finish)) o.finish = str(p.finish);
      if (str(p.label)) o.label = str(p.label);
      return [o];
    });
  return out;
}
