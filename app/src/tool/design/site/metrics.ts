// Yard numbers: areas by kind, impervious cover and lot coverage against the lot's limits, and a cost estimate.
// Impervious = roofs (the cottage, the house, other buildings) + paving + gravel, counted once where they overlap
// and only inside the lot. Decks with gaps over soil and planted ground are pervious (PA stormwater practice; a town
// may count a deck: the note says so).
import type { DesignDoc, Vec2 } from '../model';
import { fenceFinish, surfaceFinish } from './finishes';
import { lineLength, ringArea, unionArea } from './geom';
import { getSite, type SurfaceKind } from './model';

const SQFT = 0.09290304;
const FT = 0.3048;

export interface SiteMetrics {
  lotM2: number | null;
  cottageM2: number;
  houseM2: number;
  otherBuildingsM2: number;
  /** Area of each surface kind (as drawn, overlaps counted twice). */
  byKind: Record<SurfaceKind, number>;
  /** Roofs of every building, counted once (inside the lot). */
  coverM2: number;
  /** Roofs + impervious surfaces, counted once (inside the lot). */
  imperviousM2: number;
  /** Shares of the lot (0..1), null with no lot. */
  coverShare: number | null;
  imperviousShare: number | null;
  maxCoverage: number | null;
  maxImpervious: number | null;
  /** null when there is no limit to compare with. */
  coverOk: boolean | null;
  imperviousOk: boolean | null;
  /** Impervious area left under the limit, m² (negative = over). */
  imperviousLeftM2: number | null;
  fenceM: number;
  notes: string[];
}

const cottageRing = (doc: Pick<DesignDoc, 'footprint'>): Vec2[] => [
  { x: 0, y: 0 }, { x: doc.footprint.w, y: 0 }, { x: doc.footprint.w, y: doc.footprint.d }, { x: 0, y: doc.footprint.d },
];

export function siteMetrics(doc: DesignDoc): SiteMetrics {
  const site = getSite(doc);
  const lot = site.lot && site.lot.length >= 3 ? site.lot : null;
  const lotM2 = site.limits?.lotAreaM2 ?? (lot ? ringArea(lot) : null);
  const byKind: Record<SurfaceKind, number> = { deck: 0, patio: 0, path: 0, lawn: 0, gravel: 0, garden: 0 };
  for (const s of site.surfaces) byKind[s.kind] += ringArea(s.ring);
  const roofs = [cottageRing(doc), ...(site.house ? [site.house.ring] : []), ...(site.buildings ?? []).map((b) => b.ring)];
  const hard = site.surfaces.filter((s) => surfaceFinish(s).impervious).map((s) => s.ring);
  const clip = lot ?? undefined;
  const coverM2 = unionArea(roofs, 0.1, clip);
  const imperviousM2 = unionArea([...roofs, ...hard], 0.1, clip);
  const share = (a: number) => (lotM2 && lotM2 > 0 ? a / lotM2 : null);
  const maxCoverage = site.limits?.maxCoverage ?? null;
  const maxImpervious = site.limits?.maxImpervious ?? null;
  const coverShare = share(coverM2), imperviousShare = share(imperviousM2);
  const notes: string[] = [];
  if (site.surfaces.some((s) => s.kind === 'deck')) notes.push('Decks are counted as pervious (gapped boards over soil); some towns count them.');
  if (site.surfaces.some((s) => s.kind === 'gravel' || surfaceFinish(s).kind === 'site.loose')) notes.push('Gravel is counted as impervious, as most PA stormwater rules do.');
  return {
    lotM2,
    cottageM2: doc.footprint.w * doc.footprint.d,
    houseM2: site.house ? ringArea(site.house.ring) : 0,
    otherBuildingsM2: (site.buildings ?? []).reduce((s, b) => s + ringArea(b.ring), 0),
    byKind,
    coverM2,
    imperviousM2,
    coverShare,
    imperviousShare,
    maxCoverage,
    maxImpervious,
    coverOk: maxCoverage !== null && coverShare !== null ? coverShare <= maxCoverage + 1e-9 : null,
    imperviousOk: maxImpervious !== null && imperviousShare !== null ? imperviousShare <= maxImpervious + 1e-9 : null,
    imperviousLeftM2: maxImpervious !== null && lotM2 ? maxImpervious * lotM2 - imperviousM2 : null,
    fenceM: site.fences.reduce((s, f) => s + lineLength(f.line), 0),
    notes,
  };
}

export interface SiteCostLine { label: string; qty: number; unit: 'sqft' | 'lf' | 'each'; usd: number; low: number; high: number }
export interface SiteCost { lines: SiteCostLine[]; total: number; low: number; high: number }

/** Allowance per plant / piece of outdoor furniture, by catalog id prefix (installed, PA mid). */
export function plantPrice(type: string): number {
  if (/^site\.tree/.test(type)) return 450;
  if (/^site\.shrub/.test(type)) return 85;
  if (/^site\.(grass|perennial)/.test(type)) return 25;
  if (/^plant\./.test(type)) return 120;
  if (/umbrella/.test(type)) return 350;
  if (/grill/.test(type)) return 900;
  if (/firepit/.test(type)) return 450;
  if (/lounger/.test(type)) return 400;
  if (/planter/.test(type)) return 250;
  if (/^outdoor\./.test(type)) return 300;
  return 150;
}

/** Installed cost of the yard design (surfaces by finish, fences by length, plants and furniture each). */
export function siteCost(doc: DesignDoc): SiteCost {
  const site = getSite(doc);
  const lines: SiteCostLine[] = [];
  const groups = new Map<string, SiteCostLine>();
  for (const s of site.surfaces) {
    const f = surfaceFinish(s);
    const sqft = ringArea(s.ring) / SQFT;
    const c = f.cost ?? { usd: 0, low: 0, high: 0 };
    const key = `${s.kind}|${f.id}`;
    const g = groups.get(key) ?? { label: `${s.kind[0].toUpperCase()}${s.kind.slice(1)}: ${f.name}`, qty: 0, unit: 'sqft' as const, usd: 0, low: 0, high: 0 };
    g.qty += sqft;
    g.usd += sqft * c.usd;
    g.low += sqft * (c.low ?? c.usd);
    g.high += sqft * (c.high ?? c.usd);
    groups.set(key, g);
  }
  for (const f of site.fences) {
    const fin = fenceFinish(f);
    const lf = lineLength(f.line) / FT;
    const c = fin.cost ?? { usd: 0, low: 0, high: 0 };
    const key = `fence|${fin.id}`;
    const g = groups.get(key) ?? { label: `Fence: ${fin.name}`, qty: 0, unit: 'lf' as const, usd: 0, low: 0, high: 0 };
    g.qty += lf;
    g.usd += lf * c.usd;
    g.low += lf * (c.low ?? c.usd);
    g.high += lf * (c.high ?? c.usd);
    groups.set(key, g);
  }
  if (site.plants.length) {
    const usd = site.plants.reduce((s, p) => s + plantPrice(p.type), 0);
    groups.set('plants', { label: 'Plants and outdoor furniture', qty: site.plants.length, unit: 'each', usd, low: usd * 0.7, high: usd * 1.4 });
  }
  for (const g of groups.values()) lines.push({ ...g, qty: Math.round(g.qty), usd: Math.round(g.usd), low: Math.round(g.low), high: Math.round(g.high) });
  return { lines, total: lines.reduce((s, l) => s + l.usd, 0), low: lines.reduce((s, l) => s + l.low, 0), high: lines.reduce((s, l) => s + l.high, 0) };
}
