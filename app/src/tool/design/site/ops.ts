// Yard edits. Pure: each takes a doc and returns the next one (the same doc for "no change"), like ops.ts (D1), so
// they go through store.edit() and get undo for free. Ids of new things are written to `out` when given.
import { pointInPoly, segIntersect, vAdd, vDist, vNorm, vScale, vSub } from '../geometry';
import { newId, type DesignDoc, type Id, type Item, type Opening, type Vec2, type Wall } from '../model';
import { FENCE_FINISH, SURFACE_FINISH } from './finishes';
import { centroidOf, pathRing, ringArea } from './geom';
import { getSite, GRADE, setSite, type FenceStyle, type SiteDoc, type SiteFence, type SiteSurface, type SurfaceKind } from './model';

type Out = { out?: Id[] };

const round = (v: number) => Math.round(v * 1000) / 1000;
const rp = (p: Vec2): Vec2 => ({ x: round(p.x), y: round(p.y) });

/** Default heights: deck top a step below the floor; a garden bed raised a little; the rest flush. */
export const DEFAULT_ELEV: Record<SurfaceKind, number> = { deck: -0.05, patio: 0.02, path: 0.02, lawn: 0, gravel: 0.02, garden: 0.15 };
export const DEFAULT_PATH_WIDTH = 1.0;
export const DEFAULT_FENCE_HEIGHT: Record<FenceStyle, number> = { privacy: 1.83, picket: 1.07, rail: 1.07, wire: 1.22 };

/** Add a surface (deck, patio, lawn, gravel, garden bed) with this outline. Fewer than 3 points or no area: no change. */
export function addSurface(doc: DesignDoc, kind: SurfaceKind, ring: readonly Vec2[], opts: Out & Partial<Omit<SiteSurface, 'id' | 'kind' | 'ring'>> = {}): DesignDoc {
  if (ring.length < 3 || ringArea(ring) < 0.05) return doc;
  const { out, ...rest } = opts;
  const s: SiteSurface = { id: newId('s'), kind, ring: ring.map(rp), finish: SURFACE_FINISH[kind], elev: DEFAULT_ELEV[kind], ...rest };
  out?.push(s.id);
  return setSite(doc, (site) => ({ ...site, surfaces: [...site.surfaces, s] }));
}

/** Add a path along a polyline, `width` metres wide. */
export function addPath(doc: DesignDoc, line: readonly Vec2[], width = DEFAULT_PATH_WIDTH, opts: Out & { finish?: string } = {}): DesignDoc {
  const ring = pathRing(line, width);
  if (ring.length < 3) return doc;
  const s: SiteSurface = { id: newId('s'), kind: 'path', ring: ring.map(rp), line: line.map(rp), width, finish: opts.finish ?? SURFACE_FINISH.path, elev: DEFAULT_ELEV.path };
  opts.out?.push(s.id);
  return setSite(doc, (site) => ({ ...site, surfaces: [...site.surfaces, s] }));
}

/** Add a fence along a polyline. */
export function addFence(doc: DesignDoc, line: readonly Vec2[], style: FenceStyle = 'privacy', opts: Out & { height?: number; finish?: string } = {}): DesignDoc {
  const pts = line.filter((p, i) => i === 0 || vDist(p, line[i - 1]) > 0.05);
  if (pts.length < 2) return doc;
  const f: SiteFence = { id: newId('f'), line: pts.map(rp), style, height: opts.height ?? DEFAULT_FENCE_HEIGHT[style], finish: opts.finish ?? FENCE_FINISH[style] };
  opts.out?.push(f.id);
  return setSite(doc, (site) => ({ ...site, fences: [...site.fences, f] }));
}

/** Add a plant or a piece of outdoor furniture (catalog id) at a plan point. */
export function addPlant(doc: DesignDoc, type: string, pos: Vec2, size: Item['size'], opts: Out & { rot?: number; elev?: number } = {}): DesignDoc {
  const it: Item = { id: newId('p'), type, level: 0, pos: rp(pos), rot: opts.rot ?? 0, size: { ...size }, elev: opts.elev ?? 0 };
  opts.out?.push(it.id);
  return setSite(doc, (site) => ({ ...site, plants: [...site.plants, it] }));
}

/** What kind of site thing an id is. */
export function siteKindOf(site: SiteDoc, id: Id): 'surface' | 'fence' | 'plant' | null {
  if (site.surfaces.some((s) => s.id === id)) return 'surface';
  if (site.fences.some((s) => s.id === id)) return 'fence';
  if (site.plants.some((s) => s.id === id)) return 'plant';
  return null;
}

/** Change a surface. A path whose line or width changes gets its outline again. */
export function patchSurface(doc: DesignDoc, id: Id, patch: Partial<Omit<SiteSurface, 'id'>>): DesignDoc {
  const site = getSite(doc);
  const i = site.surfaces.findIndex((s) => s.id === id);
  if (i < 0) return doc;
  const cur = site.surfaces[i];
  const next: SiteSurface = { ...cur, ...patch };
  if (next.kind === 'path' && next.line && (patch.line || patch.width !== undefined)) next.ring = pathRing(next.line, next.width ?? DEFAULT_PATH_WIDTH).map(rp);
  if (patch.kind && patch.kind !== cur.kind && !patch.finish) next.finish = SURFACE_FINISH[patch.kind];
  const surfaces = site.surfaces.slice();
  surfaces[i] = next;
  return setSite(doc, (s) => ({ ...s, surfaces }));
}

export function patchFence(doc: DesignDoc, id: Id, patch: Partial<Omit<SiteFence, 'id'>>): DesignDoc {
  const site = getSite(doc);
  const i = site.fences.findIndex((s) => s.id === id);
  if (i < 0) return doc;
  const fences = site.fences.slice();
  const style = patch.style && patch.style !== fences[i].style ? patch.style : null;
  fences[i] = { ...fences[i], ...(style ? { finish: FENCE_FINISH[style], height: DEFAULT_FENCE_HEIGHT[style] } : {}), ...patch };
  return setSite(doc, (s) => ({ ...s, fences }));
}

export function patchPlant(doc: DesignDoc, id: Id, patch: Partial<Omit<Item, 'id'>>): DesignDoc {
  const site = getSite(doc);
  const i = site.plants.findIndex((s) => s.id === id);
  if (i < 0) return doc;
  const plants = site.plants.slice();
  plants[i] = { ...plants[i], ...patch };
  return setSite(doc, (s) => ({ ...s, plants }));
}

const shift = (p: Vec2, d: Vec2): Vec2 => rp(vAdd(p, d));

/** Move site things by a delta. */
export function moveSite(doc: DesignDoc, ids: readonly Id[], delta: Vec2): DesignDoc {
  if (!ids.length || (Math.abs(delta.x) < 1e-9 && Math.abs(delta.y) < 1e-9)) return doc;
  const set = new Set(ids);
  const site = getSite(doc);
  let hit = false;
  const surfaces = site.surfaces.map((s) => {
    if (!set.has(s.id)) return s;
    hit = true;
    return { ...s, ring: s.ring.map((p) => shift(p, delta)), ...(s.line ? { line: s.line.map((p) => shift(p, delta)) } : {}) };
  });
  const fences = site.fences.map((f) => (set.has(f.id) ? ((hit = true), { ...f, line: f.line.map((p) => shift(p, delta)) }) : f));
  const plants = site.plants.map((p) => (set.has(p.id) ? ((hit = true), { ...p, pos: shift(p.pos, delta) }) : p));
  if (!hit) return doc;
  return setSite(doc, (s) => ({ ...s, surfaces, fences, plants }));
}

/**
 * Move one vertex of a site thing: a surface's outline corner (a path's centre-line point), a fence's point. A plant
 * has no vertices (no change).
 */
export function moveVertex(doc: DesignDoc, id: Id, index: number, p: Vec2): DesignDoc {
  const site = getSite(doc);
  const s = site.surfaces.find((x) => x.id === id);
  if (s) {
    if (s.kind === 'path' && s.line) {
      if (index < 0 || index >= s.line.length) return doc;
      const line = s.line.slice();
      line[index] = rp(p);
      return patchSurface(doc, id, { line });
    }
    if (index < 0 || index >= s.ring.length) return doc;
    const ring = s.ring.slice();
    ring[index] = rp(p);
    return patchSurface(doc, id, { ring });
  }
  const f = site.fences.find((x) => x.id === id);
  if (f) {
    if (index < 0 || index >= f.line.length) return doc;
    const line = f.line.slice();
    line[index] = rp(p);
    return patchFence(doc, id, { line });
  }
  return doc;
}

/** The points a vertex edit works on (outline corners; a path's centre line; a fence's line). */
export function verticesOf(site: SiteDoc, id: Id): Vec2[] {
  const s = site.surfaces.find((x) => x.id === id);
  if (s) return s.kind === 'path' && s.line ? s.line : s.ring;
  return site.fences.find((x) => x.id === id)?.line ?? [];
}

export function deleteSite(doc: DesignDoc, ids: readonly Id[]): DesignDoc {
  const set = new Set(ids);
  const site = getSite(doc);
  const n = site.surfaces.length + site.fences.length + site.plants.length;
  const surfaces = site.surfaces.filter((x) => !set.has(x.id));
  const fences = site.fences.filter((x) => !set.has(x.id));
  const plants = site.plants.filter((x) => !set.has(x.id));
  if (surfaces.length + fences.length + plants.length === n) return doc;
  return setSite(doc, (s) => ({ ...s, surfaces, fences, plants }));
}

/** Copies of site things, offset (default 1 m right and down). */
export function duplicateSite(doc: DesignDoc, ids: readonly Id[], opts: Out & { offset?: Vec2 } = {}): DesignDoc {
  const d = opts.offset ?? { x: 1, y: 1 };
  const site = getSite(doc);
  const set = new Set(ids);
  const ns = site.surfaces.filter((s) => set.has(s.id)).map((s) => ({ ...s, id: newId('s'), ring: s.ring.map((p) => shift(p, d)), ...(s.line ? { line: s.line.map((p) => shift(p, d)) } : {}) }));
  const nf = site.fences.filter((s) => set.has(s.id)).map((f) => ({ ...f, id: newId('f'), line: f.line.map((p) => shift(p, d)) }));
  const np = site.plants.filter((s) => set.has(s.id)).map((p) => ({ ...p, id: newId('p'), pos: shift(p.pos, d) }));
  if (!ns.length && !nf.length && !np.length) return doc;
  opts.out?.push(...ns.map((x) => x.id), ...nf.map((x) => x.id), ...np.map((x) => x.id));
  return setSite(doc, (s) => ({ ...s, surfaces: [...s.surfaces, ...ns], fences: [...s.fences, ...nf], plants: [...s.plants, ...np] }));
}

// ------------------------------------------------------------------ doors and the deck at the door

export interface DoorSpot {
  opening: Opening;
  wall: Wall;
  /** Centre of the door on the wall's outer face. */
  at: Vec2;
  /** Outward normal (away from the cottage). */
  out: Vec2;
  /** Along the wall, unit. */
  along: Vec2;
}

/** The cottage's outside doors on the ground floor, front (y = d) first. */
export function outsideDoors(doc: DesignDoc): DoorSpot[] {
  const c = { x: doc.footprint.w / 2, y: doc.footprint.d / 2 };
  const out: DoorSpot[] = [];
  for (const o of doc.openings) {
    if (o.kind !== 'door') continue;
    const wall = doc.walls.find((w) => w.id === o.wallId);
    if (!wall || wall.kind !== 'exterior' || wall.level !== 0) continue;
    const along = vNorm(vSub(wall.b, wall.a));
    const mid = vAdd(wall.a, vScale(along, o.t));
    let n = { x: -along.y, y: along.x };
    if ((mid.x + n.x - c.x) ** 2 + (mid.y + n.y - c.y) ** 2 < (mid.x - c.x) ** 2 + (mid.y - c.y) ** 2) n = { x: -n.x, y: -n.y };
    out.push({ opening: o, wall, at: vAdd(mid, vScale(n, wall.thickness / 2)), out: n, along });
  }
  return out.sort((a, b) => b.at.y - a.at.y);
}

/**
 * A deck outside a door: `depth` metres out from the wall, as wide as `width` (default the door plus 1.2 m either
 * side), top a step below the floor, steps down to the yard in the middle of its far edge. No outside door: a deck
 * along the front wall's middle.
 */
export function deckAtDoor(doc: DesignDoc, opts: Out & { doorId?: Id; width?: number; depth?: number; elev?: number } = {}): DesignDoc {
  const doors = outsideDoors(doc);
  const spot = (opts.doorId ? doors.find((d) => d.opening.id === opts.doorId) : null) ?? doors[0];
  const depth = opts.depth ?? 2.4;
  let at: Vec2, out: Vec2, along: Vec2, width: number;
  if (spot) {
    at = spot.at;
    out = spot.out;
    along = spot.along;
    width = opts.width ?? Math.max(3, spot.opening.width + 2.4);
  } else {
    at = { x: doc.footprint.w / 2, y: doc.footprint.d };
    out = { x: 0, y: 1 };
    along = { x: 1, y: 0 };
    width = opts.width ?? Math.min(doc.footprint.w, 4);
  }
  const h = width / 2;
  const lot = getSite(doc).lot;
  // On a tight lot: no deeper than the yard in front of the door allows (a narrow landing at least).
  let room = Infinity;
  if (lot && lot.length >= 3) {
    for (let i = 0; i < lot.length; i++) {
      const hit = segIntersect(at, vAdd(at, vScale(out, 100)), lot[i], lot[(i + 1) % lot.length]);
      if (hit) room = Math.min(room, hit.t * 100);
    }
  }
  const deep = opts.depth === undefined && Number.isFinite(room) ? Math.max(1.2, Math.min(depth, room - 0.3)) : depth;
  const p0 = vSub(at, vScale(along, h)), p1 = vAdd(at, vScale(along, h));
  // Outline: wall side first (p0 → p1), then out. The far edge is ring[2] → ring[3].
  const ring = [p0, p1, vAdd(p1, vScale(out, deep)), vAdd(p0, vScale(out, deep))];
  // Steps off the far edge, or off an end when the far edge has no room for them.
  let edge = 2;
  if (lot && lot.length >= 3 && room - deep < 1.1) {
    const endRoom = (e: number) => {
      const a = ring[e], b = ring[(e + 1) % 4];
      const mid = vScale(vAdd(a, b), 0.5);
      const dir = vNorm(vSub(mid, vAdd(at, vScale(out, deep / 2))));
      return pointInPoly(vAdd(mid, vScale(dir, 1.2)), lot) ? 1 : 0;
    };
    edge = endRoom(1) >= endRoom(3) ? 1 : 3;
  }
  const stepW = Math.min(1.5, (edge === 2 ? width : deep) - 0.3);
  return addSurface(doc, 'deck', ring, { out: opts.out, elev: opts.elev ?? DEFAULT_ELEV.deck, steps: { edge, t: 0.5, width: Math.max(0.9, stepW) }, label: 'Deck' });
}

// ------------------------------------------------------------------ steps

export interface StepRun {
  /** Top-front edge centre of the first tread (on the deck edge), along-edge unit, outward unit. */
  at: Vec2;
  along: Vec2;
  out: Vec2;
  width: number;
  /** Risers, the rise of each (m) and the tread depth (m). */
  count: number;
  rise: number;
  tread: number;
}

export const MAX_RISE = 0.19; // IRC R311.7.5.1: 7¾ in
export const TREAD = 0.28; // IRC: 10 in min; 11 in comfortable

/** Steps from a deck's top (Y = top) down to the ground (Y = ground) on its steps edge, or null. */
export function deckSteps(s: SiteSurface, top: number, ground: (p: Vec2) => number): StepRun | null {
  if (s.kind !== 'deck' || !s.steps || s.ring.length < 3) return null;
  const n = s.ring.length;
  const e = ((s.steps.edge % n) + n) % n;
  const a = s.ring[e], b = s.ring[(e + 1) % n];
  const along = vNorm(vSub(b, a));
  const mid = vAdd(a, vScale(vSub(b, a), s.steps.t));
  const c = centroidOf(s.ring);
  let out = { x: along.y, y: -along.x };
  if ((mid.x + out.x - c.x) ** 2 + (mid.y + out.y - c.y) ** 2 < (mid.x - c.x) ** 2 + (mid.y - c.y) ** 2) out = { x: -out.x, y: -out.y };
  // Ground where the steps land (a first guess two treads out; good enough on a gentle slope).
  const g = ground(vAdd(mid, vScale(out, 2 * TREAD)));
  const drop = top - g;
  if (drop < 0.1) return null;
  const count = Math.max(1, Math.ceil(drop / MAX_RISE));
  return { at: mid, along, out, width: Math.min(s.steps.width, vDist(a, b)), count, rise: drop / count, tread: TREAD };
}

/** The Y of a deck's top (its elev; flush with the ground if that is higher). */
export const deckTop = (s: SiteSurface) => s.elev ?? DEFAULT_ELEV.deck;

/** Y of a non-deck surface's top at a point given the ground there (ground + GRADE + elev). */
export const surfaceY = (s: SiteSurface, groundZ: number) => GRADE + groundZ + (s.elev ?? DEFAULT_ELEV[s.kind]);

// ------------------------------------------------------------------ keeping the yard with a resized cottage

/** Shift everything in the site (context and design) by a delta. */
export function shiftSite(site: SiteDoc, d: Vec2): SiteDoc {
  if (Math.abs(d.x) < 1e-9 && Math.abs(d.y) < 1e-9) return site;
  const m = (p: Vec2) => shift(p, d);
  return {
    ...site,
    lot: site.lot?.map(m),
    edges: site.edges?.map((e) => ({ ...e, a: m(e.a), b: m(e.b) })),
    setbacks: site.setbacks?.map((e) => ({ ...e, a: m(e.a), b: m(e.b) })),
    house: site.house ? { ...site.house, ring: site.house.ring.map(m) } : site.house,
    buildings: site.buildings?.map((b) => ({ ...b, ring: b.ring.map(m) })),
    trees: site.trees?.map((t) => ({ ...t, x: round(t.x + d.x), y: round(t.y + d.y) })),
    ground: site.ground ? { ...site.ground, x0: site.ground.x0 + d.x, y0: site.ground.y0 + d.y } : site.ground,
    surfaces: site.surfaces.map((s) => ({ ...s, ring: s.ring.map(m), ...(s.line ? { line: s.line.map(m) } : {}) })),
    fences: site.fences.map((f) => ({ ...f, line: f.line.map(m) })),
    plants: site.plants.map((p) => ({ ...p, pos: m(p.pos) })),
  };
}

/**
 * The cottage's box centre stays where it is on the lot when the footprint is resized (plan origin = its top-left
 * corner): shift the yard by half the change and record the new size. No geo or no change: the same doc.
 */
export function alignSite(doc: DesignDoc): DesignDoc {
  const site = doc.site;
  if (!site?.geo) return doc;
  const { w, d } = doc.footprint;
  const dx = (w - site.geo.w) / 2, dy = (d - site.geo.d) / 2;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return doc;
  const moved = shiftSite({ ...site, surfaces: site.surfaces ?? [], fences: site.fences ?? [], plants: site.plants ?? [] }, { x: dx, y: dy });
  return { ...doc, site: { ...moved, geo: { ...site.geo, w, d } } };
}
