// Quantity takeoff for the cost estimate: how much floor, paint, tile, siding, roofing, trim, cabinet run, worktop,
// how many doors and windows, which furniture. Pure (no THREE, no DOM). Metres in, metres out; cost.ts converts.
//
// Room areas come from a small local adapter (rasterise the level's walls at 5 cm, flood-fill from each room seed) so
// this lane works before and without design/geometry.ts (D1). It is accurate to about 1% for closed rooms.
import type { CatalogItem } from '../contracts';
import { EXT_WALL, type CatalogId, type DesignDoc, type Item, type Opening, type Room, type Wall } from '../model';
import {
  backsplashOf, bathTileOf, cabinetsOf, ceilingOf, countersOf, exteriorOf, finishById, floorOf, FLOOR_BY_ROOM, resolveFinish,
  roofOf, STANDARD, trimOf, wallFinishOf, type FinishDef,
} from './finishes';

// ------------------------------------------------------------------ catalog adapter (D5 shape, optional)
export type CatalogLike =
  | ((id: CatalogId) => CatalogItem | undefined | null)
  | ReadonlyMap<CatalogId, CatalogItem>
  | Readonly<Record<CatalogId, CatalogItem>>
  | readonly CatalogItem[];

export function lookupCatalog(cat: CatalogLike | null | undefined, id: CatalogId): CatalogItem | undefined {
  if (!cat) return undefined;
  if (typeof cat === 'function') return cat(id) ?? undefined;
  if (cat instanceof Map) return cat.get(id);
  if (Array.isArray(cat)) return (cat as readonly CatalogItem[]).find((c) => c.id === id);
  return (cat as Record<CatalogId, CatalogItem>)[id];
}

// ------------------------------------------------------------------ small geometry
const len = (w: Pick<Wall, 'a' | 'b'>) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
const wallH = (doc: DesignDoc, w: Wall) => w.height ?? doc.footprint.ceiling;
const rad = (deg: number) => (Math.max(0, Math.min(deg, 75)) * Math.PI) / 180;

/** Left normal of a wall as model.ts means it: left of a→b on the plan, y down, so (dy, -dx). */
export function leftNormal(w: Pick<Wall, 'a' | 'b'>): { x: number; y: number } {
  const L = len(w) || 1;
  return { x: (w.b.y - w.a.y) / L, y: -(w.b.x - w.a.x) / L };
}

/** The face of an exterior wall that looks into the house (the footprint centre side). */
export function innerSide(doc: DesignDoc, w: Wall): 'left' | 'right' {
  const n = leftNormal(w);
  const mx = (w.a.x + w.b.x) / 2, my = (w.a.y + w.b.y) / 2;
  return n.x * (doc.footprint.w / 2 - mx) + n.y * (doc.footprint.d / 2 - my) >= 0 ? 'left' : 'right';
}

// ------------------------------------------------------------------ room areas (local adapter, see header)
export interface LevelAreas {
  /** m² per room id on this level. */
  rooms: Map<string, number>;
  /** Clear floor inside the walls (m²). */
  interior: number;
  /** Clear floor no room seed reaches (m²). */
  unassigned: number;
  /** Rooms whose walls do not close (their area is shared out of the open floor). */
  open: string[];
}

export function levelAreas(doc: DesignDoc, level: number): LevelAreas {
  const { w: W, d: D } = doc.footprint;
  const walls = doc.walls.filter((w) => w.level === level && len(w) > 1e-3);
  const rooms = doc.rooms.filter((r) => r.level === level);
  const out: LevelAreas = { rooms: new Map(), interior: 0, unassigned: 0, open: [] };
  if (!(W > 0 && D > 0)) return out;
  if (!walls.length) {
    // No walls on this level (a loft under the roof, or nothing drawn yet): the clear footprint, half for a loft.
    const loft = doc.footprint.stories === 1.5 && level >= 1 ? 0.5 : 1;
    const clear = Math.max(0, (W - 2 * EXT_WALL) * (D - 2 * EXT_WALL)) * loft;
    out.interior = clear;
    if (rooms.length) for (const r of rooms) out.rooms.set(r.id, clear / rooms.length);
    else out.unassigned = clear;
    return out;
  }

  const cell = Math.max(0.05, Math.max(W, D) / 400);
  const nx = Math.ceil(W / cell) + 2, ny = Math.ceil(D / cell) + 2;
  const N = nx * ny;
  const wall = new Uint8Array(N);
  const cx = (i: number) => (i - 1 + 0.5) * cell, cy = (j: number) => (j - 1 + 0.5) * cell;
  for (const w of walls) {
    const r = w.thickness / 2 + 0.01; // +1 cm closes hairline gaps between walls that nearly meet
    const minI = Math.max(0, Math.floor(Math.min(w.a.x, w.b.x) / cell - r / cell)), maxI = Math.min(nx - 1, Math.ceil(Math.max(w.a.x, w.b.x) / cell + r / cell) + 1);
    const minJ = Math.max(0, Math.floor(Math.min(w.a.y, w.b.y) / cell - r / cell)), maxJ = Math.min(ny - 1, Math.ceil(Math.max(w.a.y, w.b.y) / cell + r / cell) + 1);
    const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y, L2 = dx * dx + dy * dy;
    for (let j = minJ; j <= maxJ; j++) {
      for (let i = minI; i <= maxI; i++) {
        const px = cx(i) - w.a.x, py = cy(j) - w.a.y;
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / L2));
        const ex = px - t * dx, ey = py - t * dy;
        if (ex * ex + ey * ey <= r * r) wall[j * nx + i] = 1;
      }
    }
  }
  const inside = (k: number) => {
    const i = k % nx, j = (k / nx) | 0;
    return i >= 1 && i <= nx - 2 && j >= 1 && j <= ny - 2 && cx(i) < W && cy(j) < D;
  };
  // Flood fill (4-connected) over free cells; region id per cell.
  const region = new Int32Array(N).fill(-1);
  const stack: number[] = [];
  const fill = (start: number, id: number) => {
    let n = 0;
    stack.length = 0;
    stack.push(start);
    region[start] = id;
    while (stack.length) {
      const k = stack.pop()!;
      n++;
      const i = k % nx;
      const nb = [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx];
      for (const m of nb) if (m >= 0 && m < N && !wall[m] && region[m] < 0) { region[m] = id; stack.push(m); }
    }
    return n;
  };
  fill(0, 0); // region 0 = outside (the padding ring and anything that leaks to it)
  let interiorCells = 0;
  for (let k = 0; k < N; k++) if (!wall[k] && inside(k)) interiorCells++;
  const cellA = cell * cell;
  out.interior = interiorCells * cellA;

  // Each room seed -> its region (nudged off a wall if the seed sits on one).
  const seedCell = (r: Room): number => {
    const i0 = Math.round(r.seed.x / cell - 0.5) + 1, j0 = Math.round(r.seed.y / cell - 0.5) + 1;
    for (let rr = 0; rr <= 4; rr++) {
      for (let dj = -rr; dj <= rr; dj++) for (let di = -rr; di <= rr; di++) {
        const i = i0 + di, j = j0 + dj;
        if (i < 1 || j < 1 || i > nx - 2 || j > ny - 2) continue;
        if (!wall[j * nx + i]) return j * nx + i;
      }
    }
    return -1;
  };
  const sizes = new Map<number, number>();
  const members = new Map<number, string[]>();
  let next = 1;
  for (const r of rooms) {
    const k = seedCell(r);
    if (k < 0) { out.open.push(r.id); continue; }
    let id = region[k];
    if (id < 0) { id = next++; sizes.set(id, fill(k, id)); }
    if (id === 0) { out.open.push(r.id); continue; }
    members.set(id, [...(members.get(id) ?? []), r.id]);
  }
  let claimed = 0;
  for (const [id, ids] of members) {
    const a = (sizes.get(id) ?? 0) * cellA;
    claimed += a;
    for (const rid of ids) out.rooms.set(rid, a / ids.length);
  }
  const rest = Math.max(0, out.interior - claimed);
  if (out.open.length) for (const rid of out.open) out.rooms.set(rid, rest / out.open.length);
  else out.unassigned = rest;
  return out;
}

// ------------------------------------------------------------------ what each item is, for pricing
export type Role =
  | 'base' | 'upper' | 'tall' | 'island' | 'vanity' | 'sinkbase' | 'dishwasher' | 'shower' | 'tub' | 'system' | 'furniture' | 'skip';

const SYSTEM = /fridge|refrigerator|freezer|\brange\b|oven|cooktop|stove|\bhood\b|microwave|washer|dryer|toilet|\bwc\b|bidet|faucet|pedestal|mini.?split|heat.?pump|air.?cond|\bac\b|\bhvac\b|heater|radiator|thermostat|outlet|switch|\bsink\b/;
const SEAT = /\b(stool|chair|bench|sofa|couch|loveseat|sectional|bed|table|rug|lamp|ottoman|pouf|desk)\b/;

/** Classify an item from its catalog id (+ catalog entry when there is one: name, category, mount, tags). */
export function itemRole(item: Pick<Item, 'type' | 'size'>, cat?: CatalogItem): Role {
  const words = (s: string) => s.toLowerCase().replace(/[._/-]+/g, ' ');
  const core = words(`${item.type} ${cat?.name ?? ''}`); // id + name: what it is
  const tags = words((cat?.tags ?? []).join(' '));
  const category = cat?.category ?? item.type.split('.')[0];
  if (category === 'door' || category === 'window' || /^(door|window|opening|skylight)\b/.test(core)) return 'skip';
  if (/\btub\b|bathtub/.test(core) && /free|clawfoot|soaking/.test(core)) return 'system'; // freestanding: no surround to tile
  if (SEAT.test(core)) return 'furniture'; // a counter stool is not a counter
  if (/\bisland\b/.test(core)) return 'island';
  if (/\bvanity\b/.test(core)) return 'vanity';
  if (/shower/.test(core)) return 'shower';
  if (/\btub\b|bathtub/.test(core)) return 'tub';
  if (/dishwasher/.test(core)) return 'dishwasher';
  const cabby =
    /cabinet|\bcab\b|cupboard|pantry|larder|\bcounter\b|worktop|\bbase\b|\bupper\b|\bkitchen (base|wall|tall|drawers|counter|run)\b/.test(core) ||
    (category === 'kitchen' && /cabinet/.test(tags));
  if (cabby && /pantry|larder|\btall\b/.test(core)) return 'tall';
  if (cabby && (/\bupper\b|\bwall cab|\bkitchen wall\b|cabinet wall/.test(core) || (cat?.mount === 'wall' && /cab|cupboard/.test(core)))) return 'upper';
  if (/\bsink\b/.test(core) && category === 'kitchen' && cat?.mount !== 'counter' && item.size.h >= 0.75) return 'sinkbase';
  if (cabby && (category === 'kitchen' || /kitchen|counter|worktop/.test(core))) return 'base'; // a file cabinet is furniture
  if (SYSTEM.test(core) || (category === 'laundry' && !/shel|basket|hamper/.test(core))) return 'system';
  return 'furniture';
}

// ------------------------------------------------------------------ furniture allowance (catalog price tiers)
export interface Tier { low: number; mid: number; high: number }
const T = (low: number, mid: number, high: number): Tier => ({ low, mid, high });
/** Retail price tiers (budget / mid / premium) for loose furniture and decor, 2026 USD. First match wins. */
const FURNITURE: { re: RegExp; name: string; tier: Tier; upholstered?: boolean; perM2?: boolean }[] = [
  { re: /sectional/, name: 'Sectional sofa', tier: T(1200, 2600, 6000), upholstered: true },
  { re: /sofa|couch|loveseat|settee/, name: 'Sofa', tier: T(600, 1400, 3500), upholstered: true },
  { re: /armchair|lounge chair|accent chair|club chair|recliner/, name: 'Armchair', tier: T(250, 650, 1800), upholstered: true },
  { re: /\bking\b/, name: 'King bed', tier: T(650, 1500, 4000), upholstered: true },
  { re: /\bqueen\b/, name: 'Queen bed', tier: T(450, 1100, 3000), upholstered: true },
  { re: /\bfull\b|\bdouble bed\b/, name: 'Full bed', tier: T(350, 800, 2200), upholstered: true },
  { re: /\btwin\b|\bsingle bed\b|bunk|daybed|crib/, name: 'Twin bed', tier: T(200, 450, 1200), upholstered: true },
  { re: /\bbed\b/, name: 'Bed', tier: T(450, 1100, 3000), upholstered: true },
  { re: /nightstand|bedside/, name: 'Nightstand', tier: T(80, 220, 700) },
  { re: /wardrobe|armoire|closet system/, name: 'Wardrobe', tier: T(300, 900, 2500) },
  { re: /dresser|chest|drawers/, name: 'Dresser', tier: T(250, 700, 2000) },
  { re: /\bdesk\b/, name: 'Desk', tier: T(120, 400, 1500) },
  { re: /dining.*table|table.*dining/, name: 'Dining table', tier: T(250, 800, 2500) },
  { re: /coffee table|cocktail table/, name: 'Coffee table', tier: T(120, 350, 1200) },
  { re: /side table|end table|console|accent table/, name: 'Side table', tier: T(60, 180, 600) },
  { re: /\btable\b/, name: 'Table', tier: T(150, 450, 1500) },
  { re: /stool/, name: 'Stool', tier: T(60, 160, 500), upholstered: true },
  { re: /\bbench\b/, name: 'Bench', tier: T(100, 300, 900), upholstered: true },
  { re: /\bchair\b/, name: 'Chair', tier: T(60, 180, 600), upholstered: true },
  { re: /bookshel|bookcase|shelving unit|etagere/, name: 'Bookshelf', tier: T(100, 300, 1200) },
  { re: /\bshel(f|ves)\b|ledge/, name: 'Wall shelf', tier: T(30, 90, 300) },
  { re: /\btv\b|television/, name: 'TV', tier: T(300, 600, 1500) },
  { re: /media|credenza|sideboard|buffet|tv unit|tv stand/, name: 'Media unit', tier: T(150, 450, 1500) },
  { re: /\brug\b|runner|carpet/, name: 'Rug', tier: T(15, 40, 150), perM2: true },
  { re: /floor lamp|table lamp|\blamp\b/, name: 'Lamp', tier: T(50, 180, 600) },
  { re: /pendant|chandelier|sconce|lantern|light/, name: 'Light fitting', tier: T(50, 220, 900) },
  { re: /plant|tree|planter|\bpot\b|fern|fig|monstera|olive/, name: 'Plant', tier: T(40, 120, 400) },
  { re: /\bart\b|artwork|frame|print|painting|poster|mirror/, name: 'Art', tier: T(50, 200, 1000) },
  { re: /espresso|coffee machine/, name: 'Espresso machine', tier: T(150, 600, 1500) },
  { re: /curtain|drape|blind/, name: 'Curtains', tier: T(40, 120, 400) },
  { re: /towel|hook|robe|paper holder|\bbooks?\b|vase|basket/, name: 'Accessory', tier: T(15, 50, 180) },
  { re: /ceiling fan|\bfan\b/, name: 'Ceiling fan', tier: T(120, 300, 800) },
];
const FURNITURE_DEFAULT = { name: 'Furniture', tier: T(100, 300, 900) };

export function furniturePrice(item: Pick<Item, 'type' | 'size' | 'finish'>, cat?: CatalogItem): { name: string; tier: Tier; factor: number } {
  const text = `${item.type} ${cat?.name ?? ''} ${(cat?.tags ?? []).join(' ')}`.toLowerCase().replace(/[._/-]+/g, ' ');
  const hit = FURNITURE.find((f) => f.re.test(text));
  const base = hit ?? FURNITURE_DEFAULT;
  let tier = base.tier;
  if (hit?.perM2) {
    const a = Math.max(0.5, item.size.w * item.size.d);
    tier = T(Math.max(40, tier.low * a), Math.max(60, tier.mid * a), Math.max(120, tier.high * a));
  }
  const fin = finishById(item.finish);
  let factor = fin?.factor ?? 1;
  if (fin?.kind === 'fabric' && hit && !hit.upholstered) factor = 1; // a fabric on a table does not reprice it
  return { name: cat?.name ?? base.name, tier, factor };
}

// ------------------------------------------------------------------ doors and windows (each, installed)
export interface OpeningPrice { name: string; tier: Tier }
const AREA_REF = 0.9 * 1.2; // the lot kit's window opening

export function openingPrice(o: Pick<Opening, 'kind' | 'type' | 'width' | 'height'>, exterior: boolean, cat?: CatalogItem): OpeningPrice {
  const t = `${o.type} ${cat?.name ?? ''}`.toLowerCase().replace(/[._/-]+/g, ' ');
  const named = (n: string) => cat?.name ?? n;
  if (o.kind === 'opening' || /arch|cased|opening/.test(t)) return { name: named('Cased opening'), tier: T(300, 420, 700) };
  if (o.kind === 'door') {
    if (exterior) {
      if (/double|french/.test(t)) return { name: named('Exterior double door'), tier: T(3400, 4800, 7500) };
      if (/slid|patio|glide/.test(t)) return { name: named('Patio slider'), tier: T(2500, 3600, 5800) };
      return { name: named('Exterior door'), tier: T(1700, 2400, 3800) };
    }
    if (/pocket/.test(t)) return { name: named('Pocket door'), tier: T(750, 1050, 1600) };
    if (/barn|slid/.test(t)) return { name: named('Barn slider'), tier: T(500, 800, 1400) };
    if (/double|french/.test(t)) return { name: named('Double door'), tier: T(650, 950, 1500) };
    if (/bifold|bi fold/.test(t)) return { name: named('Bifold door'), tier: T(280, 400, 650) };
    return { name: named('Interior door'), tier: T(325, 475, 750) };
  }
  // windows: priced for a 3 × 4 ft unit, scaled for size (frame and labour do not scale with glass area)
  let base: OpeningPrice;
  if (/skylight|roof window/.test(t)) base = { name: named('Skylight'), tier: T(1300, 1900, 3000) };
  else if (/casement/.test(t)) base = { name: named('Casement window'), tier: T(700, 950, 1400) };
  else if (/awning|hopper/.test(t)) base = { name: named('Awning window'), tier: T(650, 850, 1250) };
  else if (/hung/.test(t)) base = { name: named('Double-hung window'), tier: T(550, 750, 1150) };
  else if (/picture|fixed/.test(t)) base = { name: named('Picture window'), tier: T(500, 700, 1100) };
  else if (/slid/.test(t)) base = { name: named('Sliding window'), tier: T(500, 700, 1050) };
  else base = { name: named(/grid/.test(t) ? 'Grid window' : 'Window'), tier: T(600, 850, 1300) };
  const s = (0.55 + 0.45 * Math.max(0.2, (o.width * o.height) / AREA_REF)) * (/grid|divided|lite|mullion/.test(t) ? 1.15 : 1);
  return { name: base.name, tier: T(base.tier.low * s, base.tier.mid * s, base.tier.high * s) };
}

// ------------------------------------------------------------------ the takeoff
/** One measured quantity wearing one finish. `amount` is in m² (area) or m (run); `std` is the standard-spec finish. */
export interface Qty {
  group: string;
  what: string;
  finish: FinishDef;
  std: FinishDef;
  amount: number;
  measure: 'area' | 'run';
  /** Price multiplier on the finish's unit cost (0.75 for upper cabinets, 2.2 for tall units). */
  mult?: number;
  /** Apply the finish's waste allowance. */
  waste?: boolean;
}
export interface PricedThing { group: string; name: string; tier: Tier; factor: number; key: string }

export interface Takeoff {
  /** Gross floor area the shell is priced on: footprint × stories (m²). */
  grossM2: number;
  /** Clear floor inside the walls, all levels (m²). */
  netM2: number;
  roomAreas: Map<string, number>;
  roofM2: number;
  qtys: Qty[];
  openings: PricedThing[];
  furniture: PricedThing[];
  notes: string[];
}

const STD = (id: string) => resolveFinish(id);

export function takeoff(doc: DesignDoc, catalog?: CatalogLike | null): Takeoff {
  const fp = doc.footprint;
  const { w: W, d: D } = fp;
  const stories = fp.stories;
  const notes: string[] = [];
  const qtys: Qty[] = [];
  const roomAreas = new Map<string, number>();
  if (!(W > 0 && D > 0)) return { grossM2: 0, netM2: 0, roomAreas, roofM2: 0, qtys, openings: [], furniture: [], notes };
  const levels = [...new Set([0, ...(stories === 2 || stories === 1.5 ? [1] : []), ...doc.walls.map((w) => w.level), ...doc.rooms.map((r) => r.level)])].sort((a, b) => a - b);

  // ---- floors + ceilings
  let netM2 = 0;
  for (const level of levels) {
    const la = levelAreas(doc, level);
    netM2 += la.interior;
    if (la.open.length) notes.push(`Walls do not close around ${la.open.length === 1 ? 'one room' : `${la.open.length} rooms`}: the open floor is shared between them.`);
    for (const r of doc.rooms.filter((x) => x.level === level)) {
      const a = la.rooms.get(r.id) ?? 0;
      roomAreas.set(r.id, a);
      if (a <= 0) continue;
      const std = STD(FLOOR_BY_ROOM[r.kind] ?? STANDARD.floor);
      qtys.push({ group: 'Floors', what: r.name || r.kind, finish: floorOf(doc, r), std, amount: a, measure: 'area', waste: true });
    }
    if (la.unassigned > 0.05) qtys.push({ group: 'Floors', what: 'Rest of the floor', finish: floorOf(doc, null), std: STD(STANDARD.floor), amount: la.unassigned, measure: 'area', waste: true });
  }
  const ceil = ceilingOf();
  if (netM2 > 0) qtys.push({ group: 'Walls & ceilings', what: 'Ceilings', finish: ceil, std: ceil, amount: netM2, measure: 'area' });

  // ---- wall faces: paint inside, siding outside
  const opsOn = new Map<string, Opening[]>();
  for (const o of doc.openings) opsOn.set(o.wallId, [...(opsOn.get(o.wallId) ?? []), o]);
  const holeArea = (w: Wall) => (opsOn.get(w.id) ?? []).reduce((s, o) => s + Math.max(0, o.width) * Math.max(0, o.height), 0);
  const ext = exteriorOf(doc);
  let sidingM2 = 0;
  let extHeights = 0; // sum over levels of the exterior wall height, for corner boards
  const extLevels = new Set<number>();
  for (const w of doc.walls) {
    const L = len(w);
    if (L < 1e-3) continue;
    const H = wallH(doc, w);
    const holes = Math.min(holeArea(w), L * H);
    const faceL = Math.max(0, L - w.thickness);
    const sides: ('left' | 'right')[] = w.kind === 'exterior' ? [innerSide(doc, w)] : ['left', 'right'];
    for (const side of sides) {
      const a = Math.max(0, faceL * H - holes);
      if (a > 0) qtys.push({ group: 'Walls & ceilings', what: 'Walls', finish: wallFinishOf(doc, w, side), std: STD(STANDARD.wall), amount: a, measure: 'area' });
    }
    if (w.kind === 'exterior') {
      sidingM2 += Math.max(0, (L + w.thickness) * (H + fp.floorDepth) - holes);
      if (!extLevels.has(w.level)) { extLevels.add(w.level); extHeights += H + fp.floorDepth; }
    }
  }
  if (!extLevels.size && W > 0 && D > 0) {
    // No exterior walls drawn: the footprint's own perimeter, every story.
    const levelsN = stories === 2 ? 2 : 1;
    sidingM2 = 2 * (W + D) * (fp.ceiling + fp.floorDepth) * levelsN;
    extHeights = (fp.ceiling + fp.floorDepth) * levelsN;
  }

  // ---- roof (surface area, gables), trim
  const r = fp.roof;
  const o = Math.max(0, r.overhang);
  const th = r.form === 'flat' ? 0 : rad(r.pitchDeg);
  const planM2 = (W + 2 * o) * (D + 2 * o);
  const roofM2 = W > 0 && D > 0 ? planM2 / Math.cos(th) : 0;
  const span = r.ridgeAxis === 'x' ? D : W; // the side the slope runs across
  const along = r.ridgeAxis === 'x' ? W : D;
  let gableM2 = 0;
  if (r.form === 'gable') gableM2 = 2 * 0.5 * span * (span / 2) * Math.tan(th);
  else if (r.form === 'shed') gableM2 = span * span * Math.tan(th) + along * span * Math.tan(th);
  sidingM2 += gableM2;
  if (sidingM2 > 0) qtys.push({ group: 'Exterior', what: 'Siding', finish: ext, std: STD(STANDARD.exterior), amount: sidingM2, measure: 'area', waste: true });
  const roofFin = roofOf(doc);
  if (roofM2 > 0) qtys.push({ group: 'Exterior', what: `Roofing, ${r.form}${r.form === 'flat' ? '' : ` ${Math.round(r.pitchDeg)}°`}`, finish: roofFin, std: STD(r.form === 'flat' ? STANDARD.flatRoof : STANDARD.roof), amount: roofM2, measure: 'area', waste: true });
  const slopeRun = (s: number) => (th > 0 ? s / Math.cos(th) : s);
  let edges: number;
  if (r.form === 'gable') edges = 2 * (along + 2 * o) + 4 * slopeRun(span / 2 + o);
  else if (r.form === 'shed') edges = 2 * (along + 2 * o) + 2 * slopeRun(span + 2 * o);
  else edges = 2 * (W + 2 * o) + 2 * (D + 2 * o);
  let casing = 0;
  for (const op of doc.openings) {
    const wall = doc.walls.find((x) => x.id === op.wallId);
    if (wall?.kind !== 'exterior') continue;
    casing += op.kind === 'window' ? 2 * (op.width + op.height) : 2 * op.height + op.width;
  }
  const trimLf = 4 * extHeights + edges + casing;
  if (trimLf > 0 && W > 0) qtys.push({ group: 'Exterior', what: 'Trim, fascia & casings', finish: trimOf(doc), std: STD(STANDARD.trim), amount: trimLf, measure: 'run' });
  // Roofing that does not suit the pitch.
  if (r.form !== 'flat') {
    const rise12 = 12 * Math.tan(th);
    if (/asphalt/.test(roofFin.id) && rise12 < 2) notes.push('Asphalt shingles need a pitch of at least 2:12 (IRC R905.2.2).');
    if (/slate|shake/.test(roofFin.id) && rise12 < 4) notes.push(`${roofFin.name} needs a pitch of at least ${/slate/.test(roofFin.id) ? '4:12 (IRC R905.6.2)' : '4:12 (IRC R905.8.2)'}.`);
  } else if (roofFin.id !== STANDARD.flatRoof && !/seam/.test(roofFin.id)) notes.push(`${roofFin.name} cannot go on a flat roof; a membrane is the usual choice.`);
  if (doc.rooms.some((x) => floorOf(doc, x).id === 'floor.concrete' && x.level > 0)) notes.push('Polished concrete upstairs means a poured topping on the framed floor: expect the high end.');

  // ---- doors and windows
  const openings: PricedThing[] = [];
  for (const op of doc.openings) {
    const wall = doc.walls.find((x) => x.id === op.wallId);
    const p = openingPrice(op, wall?.kind === 'exterior', lookupCatalog(catalog, op.type));
    openings.push({ group: 'Windows & doors', name: p.name, tier: p.tier, factor: 1, key: `${p.name}` });
  }

  // ---- fitted work + furniture
  const furniture: PricedThing[] = [];
  const cab = cabinetsOf(doc), ctr = countersOf(doc), spl = backsplashOf(doc), btl = bathTileOf(doc);
  const stdCab = STD(STANDARD.cabinets), stdCtr = STD(STANDARD.counters), stdTile = STD(STANDARD.bathTile), stdSpl = STD(STANDARD.backsplash);
  const DEPTH = 0.635; // 25½ in worktop
  let sawKitchen = false, sawWet = false;
  for (const it of doc.items) {
    const cat = lookupCatalog(catalog, it.type);
    const role = itemRole(it, cat);
    const { w, d } = it.size;
    const own = finishById(it.finish);
    const cabF = own?.kind === 'cabinet' ? own : cab;
    const ctrF = own?.kind === 'counter' ? own : ctr;
    const name = cat?.name;
    switch (role) {
      case 'base':
      case 'sinkbase':
      case 'island':
      case 'vanity': {
        if (role !== 'vanity') sawKitchen = true;
        const what = role === 'vanity' ? 'Vanity' : role === 'island' ? 'Island' : 'Base cabinets';
        qtys.push({ group: 'Kitchen & bath', what, finish: cabF, std: stdCab, amount: w, measure: 'run' });
        const top = role === 'island' || role === 'vanity' ? w * d : w * Math.max(d, DEPTH);
        qtys.push({ group: 'Kitchen & bath', what: role === 'vanity' ? 'Vanity top' : 'Worktop', finish: ctrF, std: stdCtr, amount: top, measure: 'area' });
        if (role === 'base' || role === 'sinkbase') {
          const splF = own?.kind === 'tile' ? own : spl;
          qtys.push({ group: 'Tile', what: 'Backsplash', finish: splF, std: stdSpl, amount: w * 0.457, measure: 'area', waste: true });
        }
        break;
      }
      case 'upper':
        qtys.push({ group: 'Kitchen & bath', what: 'Upper cabinets', finish: cabF, std: stdCab, amount: w, measure: 'run', mult: 0.75 });
        break;
      case 'tall':
        qtys.push({ group: 'Kitchen & bath', what: 'Tall cabinets', finish: cabF, std: stdCab, amount: w, measure: 'run', mult: 2.2 });
        break;
      case 'dishwasher':
        qtys.push({ group: 'Kitchen & bath', what: 'Worktop', finish: ctrF, std: stdCtr, amount: w * DEPTH, measure: 'area' });
        qtys.push({ group: 'Tile', what: 'Backsplash', finish: spl, std: stdSpl, amount: w * 0.457, measure: 'area', waste: true });
        break;
      case 'shower':
      case 'tub': {
        sawWet = true;
        const tileF = own?.kind === 'tile' ? own : btl;
        const h = role === 'shower' ? 2.13 : 1.52;
        const a = (Math.max(w, d) + 2 * Math.min(w, d)) * h + (role === 'shower' ? w * d : 0);
        qtys.push({ group: 'Tile', what: role === 'shower' ? 'Shower walls + pan' : 'Tub surround', finish: tileF, std: stdTile, amount: a, measure: 'area', waste: true });
        break;
      }
      case 'furniture': {
        const p = furniturePrice(it, cat);
        furniture.push({ group: 'Furniture', name: name ?? p.name, tier: p.tier, factor: p.factor, key: `${name ?? p.name}|${it.finish ?? ''}` });
        break;
      }
      default:
        break;
    }
  }
  // What the lot page's figure assumes but the drawing does not have yet.
  const missing = [!openings.length && 'doors or windows', !sawKitchen && 'kitchen cabinets', !sawWet && 'a tub or shower'].filter(Boolean);
  if (missing.length) notes.push(`Not drawn yet: ${missing.join(', ')}. The lot page's figure includes them.`);
  return { grossM2: Math.max(0, W * D * stories), netM2, roomAreas, roofM2, qtys, openings, furniture, notes };
}
