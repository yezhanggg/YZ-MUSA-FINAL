// Drawing sheets: the schedules (doors + windows, rooms, finishes, areas) worked out from the doc. Pure.
// Door and window marks are by type: every opening with the same kind, catalog type and size (to the inch) shares a
// mark (D1, D2… / W1, W2…), numbered front to back in the order exterior.ts sorts the outside, then inside ones.
import type { DesignDoc, Id, Opening, Room } from '../model';
import { levelZ } from '../model';
import { sideOf, type ExteriorSide } from '../exterior';
import { exteriorOf, floorOf, roofOf, trimOf, wallFinishOf, backsplashOf, bathTileOf, cabinetsOf, countersOf, type FinishDef } from '../finishes/finishes';

const IN = 0.0254;
const SQFT_PER_M2 = 1 / (0.3048 * 0.3048);

export interface OpeningMark {
  mark: string;
  kind: Opening['kind'];
  type: string;
  /** Readable type name ("Casement window"). */
  name: string;
  width: number;
  height: number;
  sill: number;
  count: number;
  ids: Id[];
  /** Outside sides it appears on ("front, left") or "interior". */
  where: string;
  exterior: boolean;
}

export const inches = (m: number) => Math.round(m / IN);
/** 3'-0" x 6'-8" style size (whole inches). */
export function sizeText(m: number): string {
  const i = inches(m);
  const ft = Math.floor(i / 12);
  const r = i - ft * 12;
  return `${ft}'-${r}"`;
}

/** Marks per opening (by id) and the schedule rows, doors first. `nameOf` gives the catalog name for a type. */
export function openingSchedule(doc: DesignDoc, nameOf: (type: string) => string = defaultName): { rows: OpeningMark[]; markOf: Map<Id, string> } {
  const walls = new Map(doc.walls.map((w) => [w.id, w]));
  const ord: Record<ExteriorSide, number> = { front: 0, right: 1, back: 2, left: 3 };
  const info = doc.openings
    .map((o) => {
      const w = walls.get(o.wallId);
      const s = w ? sideOf(doc, w, o) : null;
      return { o, side: s?.wall ?? null, t: s?.t ?? 0, level: w?.level ?? 0 };
    })
    .sort((a, b) => {
      const ka = a.o.kind === 'window' ? 1 : 0, kb = b.o.kind === 'window' ? 1 : 0;
      if (ka !== kb) return ka - kb;
      const sa = a.side ? ord[a.side] : 9, sb = b.side ? ord[b.side] : 9;
      return a.level - b.level || sa - sb || a.t - b.t;
    });
  const groups = new Map<string, OpeningMark>();
  const markOf = new Map<Id, string>();
  let nd = 0, nw = 0;
  for (const { o, side } of info) {
    const isWin = o.kind === 'window';
    const key = `${isWin ? 'W' : 'D'}|${o.type}|${inches(o.width)}|${inches(o.height)}|${isWin ? inches(o.sill) : 0}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        mark: isWin ? `W${++nw}` : `D${++nd}`,
        kind: o.kind,
        type: o.type,
        name: nameOf(o.type),
        width: o.width,
        height: o.height,
        sill: isWin ? o.sill : 0,
        count: 0,
        ids: [],
        where: '',
        exterior: false,
      };
      groups.set(key, g);
    }
    g.count++;
    g.ids.push(o.id);
    const where = new Set(g.where ? g.where.split(', ') : []);
    where.add(side ?? 'interior');
    g.where = [...where].join(', ');
    g.exterior ||= !!side;
    markOf.set(o.id, g.mark);
  }
  return { rows: [...groups.values()], markOf };
}

function defaultName(type: string): string {
  const s = type.replace(/^(door|window)\./, '').replace(/[._-]+/g, ' ');
  const k = type.startsWith('window') ? 'window' : type.startsWith('door') ? 'door' : '';
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}${k && !s.includes(k) ? ` ${k}` : ''}`;
}

// ------------------------------------------------------------------ rooms
export interface RoomRow { id: Id; level: number; name: string; kind: Room['kind']; areaM2: number | null; floor: string; ceilingM: number }

export function roomSchedule(doc: DesignDoc, areaOf: (room: Room) => number | null): RoomRow[] {
  return doc.rooms
    .map((r) => ({
      id: r.id,
      level: r.level,
      name: r.name,
      kind: r.kind,
      areaM2: areaOf(r),
      floor: floorOf(doc, r).name,
      ceilingM: doc.footprint.stories === 1.5 && r.level === 1 ? NaN : doc.footprint.ceiling,
    }))
    .sort((a, b) => a.level - b.level || (b.areaM2 ?? 0) - (a.areaM2 ?? 0));
}

// ------------------------------------------------------------------ finishes
export interface FinishRow { group: string; where: string; name: string; id: string; note?: string }

export function finishSchedule(doc: DesignDoc): FinishRow[] {
  const rows: FinishRow[] = [];
  const add = (group: string, where: string, f: FinishDef) => rows.push({ group, where, name: f.name, id: f.id, note: f.note });
  add('Exterior', 'Siding', exteriorOf(doc));
  add('Exterior', 'Roofing', roofOf(doc));
  add('Exterior', 'Trim, fascia, casings', trimOf(doc));
  // Floors, grouped by finish.
  const floors = new Map<string, { f: FinishDef; rooms: string[] }>();
  for (const r of doc.rooms) {
    const f = floorOf(doc, r);
    const e = floors.get(f.id) ?? { f, rooms: [] };
    e.rooms.push(r.name);
    floors.set(f.id, e);
  }
  for (const e of floors.values()) add('Floors', e.rooms.join(', '), e.f);
  // Interior wall paint: the inside faces of the walls, grouped.
  const paints = new Map<string, FinishDef>();
  for (const w of doc.walls) for (const s of ['left', 'right'] as const) {
    if (w.kind === 'exterior' && !w.finish?.[s]) continue;
    const f = wallFinishOf(doc, w, s);
    paints.set(f.id, f);
  }
  if (!paints.size) {
    const f = wallFinishOf(doc, {}, 'left');
    paints.set(f.id, f);
  }
  for (const f of paints.values()) add('Walls', 'Interior walls', f);
  const kinds = new Set(doc.rooms.map((r) => r.kind));
  if (kinds.has('kitchen') || kinds.has('studio') || kinds.has('living')) {
    add('Kitchen', 'Cabinet fronts', cabinetsOf(doc));
    add('Kitchen', 'Worktops', countersOf(doc));
    add('Kitchen', 'Backsplash', backsplashOf(doc));
  }
  if (kinds.has('bath')) add('Bath', 'Shower / tub surround', bathTileOf(doc));
  return rows;
}

// ------------------------------------------------------------------ areas
export interface AreaSummary {
  footprintM2: number;
  /** Gross floor area per level (outer faces), metres². */
  levels: { level: number; label: string; grossM2: number; netM2: number }[];
  grossM2: number;
  netM2: number;
  limits: { label: string; value: string; ok: boolean | null }[];
}

export const sqft = (m2: number) => Math.round(m2 * SQFT_PER_M2);

export function areaSummary(doc: DesignDoc, netOf: (level: number) => number, height?: number): AreaSummary {
  const fp = doc.footprint;
  const foot = fp.w * fp.d;
  const lvls = fp.stories === 1 ? [0] : [0, 1];
  const levels = lvls.map((l) => ({
    level: l,
    label: l === 0 ? 'First floor' : fp.stories === 2 ? 'Second floor' : 'Loft',
    grossM2: foot,
    netM2: netOf(l),
  }));
  const grossM2 = levels.reduce((s, l) => s + l.grossM2, 0);
  const lim = fp.limits ?? {};
  const limits: AreaSummary['limits'] = [];
  const ft = (m: number) => sizeText(m);
  if (lim.maxFootprintM2) limits.push({ label: 'Footprint', value: `${sqft(foot)} of ${sqft(lim.maxFootprintM2)} sq ft max`, ok: foot <= lim.maxFootprintM2 + 1e-6 });
  if (lim.maxAreaM2) limits.push({ label: 'Floor area', value: `${sqft(grossM2)} of ${sqft(lim.maxAreaM2)} sq ft max`, ok: grossM2 <= lim.maxAreaM2 + 1e-6 });
  if (lim.minAreaM2) limits.push({ label: 'Min. floor area', value: `${sqft(grossM2)} / ${sqft(lim.minAreaM2)} sq ft min`, ok: grossM2 >= lim.minAreaM2 - 1e-6 });
  if (lim.maxW) limits.push({ label: 'Width', value: `${ft(fp.w)} of ${ft(lim.maxW)} max`, ok: fp.w <= lim.maxW + 1e-6 });
  if (lim.maxD) limits.push({ label: 'Depth', value: `${ft(fp.d)} of ${ft(lim.maxD)} max`, ok: fp.d <= lim.maxD + 1e-6 });
  if (lim.maxHeightM && height != null) limits.push({ label: 'Height', value: `${ft(height)} of ${ft(lim.maxHeightM)} max`, ok: height <= lim.maxHeightM + 1e-6 });
  return { footprintM2: foot, levels, grossM2, netM2: levels.reduce((s, l) => s + l.netM2, 0), limits };
}

/** The height of a level's floor, for labels. */
export const floorZ = levelZ;
