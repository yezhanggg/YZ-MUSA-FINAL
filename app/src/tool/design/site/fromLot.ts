// The yard's context from the lot the design came from: the lot line, its edges with roles, the setback lines
// (dashed), the main house and the other buildings, the lot's limits; then, a moment later (loadSiteExtras), the
// trees from the place's tree tiles and the ground's heights from the place's terrain. Read only: lib/lot and render/
// are imported, never changed.
import type { AreaGeom, LotRecord, Rules, Scenario } from '../../../lib/lot/types';
import type { DesignDoc, Vec2 } from '../model';
import { planFrame, type PlanFrame } from './frame';
import { boundsOf, clipSegToRing, offsetInward, ringArea, signedArea } from './geom';
import { emptySite, getSite, type SiteBuilding, type SiteDoc, type SiteEdge, type SiteGround, type SiteSetback, type SiteTree } from './model';

const FT = 0.3048;
const SQFT = FT * FT;

/** The outer ring of an area (the largest part of a MultiPolygon), lon/lat, open. */
export function outerRing(g: AreaGeom | null | undefined): number[][] {
  if (!g) return [];
  const rings = g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => p[0]);
  let best: number[][] = [];
  let bestA = -1;
  for (const r of rings) {
    if (!r?.length) continue;
    const pts = r.map((p) => ({ x: p[0], y: p[1] }));
    const a = Math.abs(signedArea(pts));
    if (a > bestA) {
      bestA = a;
      best = r as number[][];
    }
  }
  const open = best.length > 1 && best[0][0] === best[best.length - 1][0] && best[0][1] === best[best.length - 1][1] ? best.slice(0, -1) : best;
  return open;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const rp = (p: Vec2): Vec2 => ({ x: r3(p.x), y: r3(p.y) });

/** The rules that apply under a scenario (today's when the scenario has none). */
export function rulesOf(record: LotRecord, scenario?: Scenario | null): Rules | null {
  return (scenario && record.rules?.[scenario]) || record.rules?.today || Object.values(record.rules ?? {})[0] || null;
}

/** Setback (ft) of an edge role under the rules. */
export function setbackFt(rules: Rules | null, role: SiteEdge['role'], alley = false): number | null {
  if (!rules) return null;
  const v = role === 'front' ? rules.setback_front_ft : role === 'side' ? rules.setback_side_ft : (rules.setback_rear_effective_ft ?? (alley ? rules.setback_rear_alley_ft ?? rules.setback_rear_ft : rules.setback_rear_ft));
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

export interface SiteFromLotOptions {
  scenario?: Scenario | null;
  /** Where the cottage's front should look (east, north). Default: toward the main house, else the long side. */
  facing?: readonly [number, number] | null;
}

/** The box the cottage stands in, as Test Site holds it (LotResult.site.unit) or any lon/lat ring of 4 corners. */
export type BoxLike = { ring: readonly (readonly number[])[] } | readonly (readonly number[])[];
const ringOfBox = (b: BoxLike) => ('ring' in b ? b.ring : b) as readonly (readonly number[])[];

/** Direction (east, north metres) from the box centre to the main house's centre, or null. */
export function towardHouse(record: LotRecord, boxRing: readonly (readonly number[])[]): [number, number] | null {
  const main = (record.buildings ?? []).filter((b) => b.role === 'main').sort((a, b) => b.area_sqft - a.area_sqft)[0];
  const ring = outerRing(main?.polygon);
  if (!ring.length || boxRing.length < 4) return null;
  const c = boxRing.slice(0, 4).reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]);
  const h = ring.reduce((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length], [0, 0]);
  const mx = 111320 * Math.cos((c[1] * Math.PI) / 180), my = 110540;
  const e = (h[0] - c[0]) * mx, n = (h[1] - c[1]) * my;
  return Math.hypot(e, n) > 0.5 ? [e, n] : null;
}

/** Open ground (metres, up to `cap`) from a point along a direction to the lot line (local east/north metres). */
function roomToward(lot: number[][], p: [number, number], dir: [number, number], cap = 12): number {
  let best = cap;
  for (let i = 0; i < lot.length; i++) {
    const a = lot[i], b = lot[(i + 1) % lot.length];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const den = dir[0] * ey - dir[1] * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / den;
    const u = ((a[0] - p[0]) * dir[1] - (a[1] - p[1]) * dir[0]) / den;
    if (t > 0 && u >= 0 && u <= 1) best = Math.min(best, t);
  }
  return best;
}

/**
 * Which way the cottage's front (its door side) should look: among the box sides as long as the design's width, the
 * one with open yard in front of it (at least a deck's depth), leaning toward the main house. East, north metres.
 */
export function chooseFacing(record: LotRecord, boxRing: readonly (readonly number[])[], w: number): [number, number] | null {
  const r = boxRing.slice(0, 4).map((p) => [p[0], p[1]]);
  if (r.length < 4) return null;
  const c = r.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]);
  const mx = 111320 * Math.cos((c[1] * Math.PI) / 180), my = 110540;
  const loc = r.map((p) => [(p[0] - c[0]) * mx, (p[1] - c[1]) * my] as [number, number]);
  const lot = outerRing(record.lot.polygon).map((p) => [(p[0] - c[0]) * mx, (p[1] - c[1]) * my]);
  const house = towardHouse(record, boxRing);
  const hl = house ? Math.hypot(house[0], house[1]) : 1;
  let best: { n: [number, number]; score: number } | null = null;
  for (let k = 0; k < 4; k++) {
    const a = loc[k], b = loc[(k + 1) % 4];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // outward: away from the box centre (0, 0)
    let n: [number, number] = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
    if (n[0] * mid[0] + n[1] * mid[1] < 0) n = [-n[0], -n[1]];
    const size = -Math.max(0, Math.abs(L - w) - 0.6) * 10;
    const room = lot.length >= 3 ? roomToward(lot, mid, n) : 12;
    const toward = house ? (n[0] * house[0] + n[1] * house[1]) / hl : 0;
    const score = size + Math.min(room, 6) / 1.5 + toward;
    if (!best || score > best.score) best = { n, score };
  }
  return best?.n ?? null;
}

/** The plan frame for a doc standing in a box on a lot (front toward open yard and the house unless told otherwise). */
export function frameForLot(record: LotRecord, box: BoxLike, doc: Pick<DesignDoc, 'footprint'>, facing?: readonly [number, number] | null): PlanFrame {
  const ring = ringOfBox(box);
  return planFrame(ring, doc.footprint.w, doc.footprint.d, facing ?? chooseFacing(record, ring, doc.footprint.w) ?? towardHouse(record, ring));
}

function buildingOf(b: LotRecord['buildings'][number], f: PlanFrame): SiteBuilding | null {
  const ring = outerRing(b.polygon).map((p) => rp(f.toPlan(p)));
  if (ring.length < 3) return null;
  const h = typeof b.height_ft === 'number' && b.height_ft > 0 ? b.height_ft * FT : b.role === 'main' ? 8.5 : b.role === 'garage' ? 4.2 : 3;
  return { ring, height: r3(Math.max(2.2, Math.min(30, h))), role: b.role };
}

/**
 * The site context for a doc opened from a lot: lot line, edges, setback lines, buildings and limits in the doc's
 * plan metres (no trees or ground yet: loadSiteExtras). The doc's own surfaces, fences and plants are kept.
 */
export function siteFromLot(record: LotRecord, box: BoxLike, doc: Pick<DesignDoc, 'footprint' | 'site'>, opts: SiteFromLotOptions = {}): SiteDoc {
  const f = frameForLot(record, box, doc, opts.facing);
  const lot = outerRing(record.lot.polygon).map((p) => rp(f.toPlan(p)));
  const rules = rulesOf(record, opts.scenario);
  const edges: SiteEdge[] = [];
  const setbacks: SiteSetback[] = [];
  for (const e of record.lot.edges ?? []) {
    const line = (e.line?.coordinates ?? []).map((p) => f.toPlan(p));
    for (let i = 1; i < line.length; i++) {
      edges.push({ a: rp(line[i - 1]), b: rp(line[i]), role: e.role, ...(e.party_wall ? { party: true } : {}) });
      if (e.party_wall) continue; // no yard along a shared wall
      const ft = setbackFt(rules, e.role, record.lot.alley && e.role === 'rear');
      if (!ft || lot.length < 3) continue;
      const [a, b] = offsetInward(line[i - 1], line[i], ft * FT, lot);
      // Stretch the line a little past its ends so the corners meet, then keep what is inside the lot.
      const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, ext = ft * FT;
      const a2 = { x: a.x - (dx / L) * ext, y: a.y - (dy / L) * ext }, b2 = { x: b.x + (dx / L) * ext, y: b.y + (dy / L) * ext };
      for (const [p, q] of clipSegToRing(a2, b2, lot)) setbacks.push({ a: rp(p), b: rp(q), role: e.role, ft });
    }
  }
  const blds = (record.buildings ?? []).map((b) => ({ b, s: buildingOf(b, f) })).filter((x): x is { b: (typeof record.buildings)[number]; s: SiteBuilding } => !!x.s);
  const mains = blds.filter((x) => x.b.role === 'main').sort((a, b) => b.b.area_sqft - a.b.area_sqft);
  const house = mains[0]?.s ?? null;
  const buildings = blds.filter((x) => x.s !== house).map((x) => x.s);
  const lotArea = record.lot.area_sqft > 0 ? record.lot.area_sqft * SQFT : ringArea(lot);
  const frac = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? (v > 1 ? v / 100 : v) : null);
  const prev = getSite(doc);
  return {
    ...emptySite(),
    ...prev,
    lotId: record.lot.id,
    lot,
    edges,
    setbacks,
    house,
    buildings,
    trees: prev.lotId === record.lot.id ? prev.trees : undefined,
    ground: prev.lotId === record.lot.id ? prev.ground : undefined,
    limits: { lotAreaM2: r3(lotArea), maxImpervious: frac(rules?.max_impervious), maxCoverage: frac(rules?.max_building_coverage) },
    geo: { center: [f.center[0], f.center[1]], bearingX: f.bearingX, w: doc.footprint.w, d: doc.footprint.d },
  };
}

/** A grid over the lot (plus a margin) at about `step` metres, at most `maxNodes` nodes. */
export function groundGrid(lot: readonly Vec2[], margin = 6, step = 1, maxNodes = 12000) {
  const b = boundsOf(lot.length ? lot : [{ x: 0, y: 0 }]);
  const x0 = b.minX - margin, y0 = b.minY - margin;
  const W = b.maxX - b.minX + 2 * margin, H = b.maxY - b.minY + 2 * margin;
  let s = step;
  while ((Math.ceil(W / s) + 1) * (Math.ceil(H / s) + 1) > maxNodes) s *= 1.25;
  return { x0, y0, step: s, nx: Math.ceil(W / s) + 1, ny: Math.ceil(H / s) + 1 };
}

/** Sample a height function (absolute metres) on the lot's grid, relative to the height at the cottage's centre. */
export function sampleGround(lot: readonly Vec2[], center: Vec2, height: (p: Vec2) => number | null): SiteGround | null {
  const g = groundGrid(lot);
  const h0 = height(center);
  if (h0 === null || !Number.isFinite(h0)) return null;
  const z: number[] = [];
  let any = false;
  for (let j = 0; j < g.ny; j++)
    for (let i = 0; i < g.nx; i++) {
      const h = height({ x: g.x0 + i * g.step, y: g.y0 + j * g.step });
      if (h !== null && Number.isFinite(h)) any = true;
      z.push(h !== null && Number.isFinite(h) ? Math.round((h - h0) * 100) / 100 : 0);
    }
  return any ? { ...g, z } : null;
}

/**
 * Trees (the place's tree tiles, the lot's own list) and ground heights (the place's terrain), in plan metres. Loaded
 * lazily from render/ (network: a few tiles). Missing data gives no trees / flat ground, never an error.
 */
export async function loadSiteExtras(record: LotRecord, site: SiteDoc): Promise<{ trees: SiteTree[]; ground: SiteGround | null }> {
  if (!site.geo || !site.lot) return { trees: [], ground: null };
  const w = site.geo.w, d = site.geo.d;
  // Rebuild the frame from geo: the box centre and plan +x bearing.
  const [lon0, lat0] = site.geo.center;
  const mx = 111320 * Math.cos((lat0 * Math.PI) / 180), my = 110540;
  const br = (site.geo.bearingX * Math.PI) / 180;
  const u: [number, number] = [Math.sin(br), Math.cos(br)];
  const v: [number, number] = [-u[1], u[0]]; // plan −y (the back): u turned a quarter left
  const toLonLat = (p: Vec2): [number, number] => {
    const s = p.x - w / 2, t = d / 2 - p.y;
    return [lon0 + (s * u[0] + t * v[0]) / mx, lat0 + (s * u[1] + t * v[1]) / my];
  };
  const toPlan = (q: readonly number[]): Vec2 => {
    const e = (q[0] - lon0) * mx, n = (q[1] - lat0) * my;
    return { x: w / 2 + e * u[0] + n * u[1], y: d / 2 - (e * v[0] + n * v[1]) };
  };
  const b = boundsOf(site.lot);
  const pad = 15;
  const corners = [
    toLonLat({ x: b.minX - pad, y: b.minY - pad }), toLonLat({ x: b.maxX + pad, y: b.minY - pad }),
    toLonLat({ x: b.maxX + pad, y: b.maxY + pad }), toLonLat({ x: b.minX - pad, y: b.maxY + pad }),
  ];
  const box = [Math.min(...corners.map((c) => c[0])), Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1]))] as [number, number, number, number];
  const place = record.lot.place ?? null;

  const treesP = (async () => {
    try {
      const T = await import('../../render/trees');
      const G = await import('../../render/ground');
      const frame = G.makeFrame(lon0, lat0);
      const half = Math.max(b.maxX - b.minX, b.maxY - b.minY) / 2 + pad;
      const list = await T.loadTrees(record.lot.id, place, frame, box, half);
      return list
        .map((t) => ({ p: toPlan([t.lon, t.lat]), t }))
        .filter(({ p }) => p.x > b.minX - pad && p.x < b.maxX + pad && p.y > b.minY - pad && p.y < b.maxY + pad)
        // off the cottage (the tested box is cleared) and the buildings
        .filter(({ p, t }) => !(p.x > -t.crownR * 0.5 && p.x < w + t.crownR * 0.5 && p.y > -t.crownR * 0.5 && p.y < d + t.crownR * 0.5))
        .slice(0, 160)
        .map(({ p, t }) => ({ x: r3(p.x), y: r3(p.y), h: Math.round(t.height * 10) / 10, r: Math.round(t.crownR * 10) / 10 }));
    } catch (e) {
      console.warn('[site] trees not loaded', e);
      return [] as SiteTree[];
    }
  })();

  const groundP = (async () => {
    try {
      const TR = await import('../../terrain');
      const G = await import('../../render/ground');
      const info = (await TR.terrainInfo(place ?? TR.placeOfLot(record.lot.id))) ?? (await TR.terrainInfo(TR.placeOfLot(record.lot.id)));
      if (!info) return null;
      const hf = await G.loadHeights(info, box);
      if (!hf || hf.empty) return null;
      return sampleGround(site.lot!, { x: w / 2, y: d / 2 }, (p) => {
        const [lon, lat] = toLonLat(p);
        return hf.at(lon, lat);
      });
    } catch (e) {
      console.warn('[site] ground not loaded', e);
      return null;
    }
  })();

  const [trees, ground] = await Promise.all([treesP, groundP]);
  return { trees, ground };
}
