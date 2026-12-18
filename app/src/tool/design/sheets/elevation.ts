// Drawing sheets: the pure geometry of exterior elevations and building sections, from the doc.
//
// Axes follow model.ts. Elevation sides follow exterior.ts: front = the plan's bottom edge (y = d), back y = 0,
// left x = 0, right x = w. In an elevation `t` runs from the side's LEFT end as seen standing outside it:
//   front: t = x        back: t = w - x        left: t = y        right: t = d - y
// and z is metres above the level-0 finished floor (negative below it, grade sits at -GRADE).
//
// The roof is the same roof the 3D view builds (three/roofMesh.ts): the underside of every slope passes through the
// top OUTER edge of the eave walls at the eave height and keeps falling to the overhang; a slab ROOF_THICK thick
// (square to the slope) sits on it; a hip runs its ridge along the long side; a shed is high at the back (b = 0).
// Pure: no DOM, no THREE.
import type { DesignDoc, Opening, Vec2, Wall } from '../model';
import { levelZ } from '../model';
import { eaveOf, exteriorSpec, ridgeOf, type ExteriorSide } from '../exterior';

export const ROOF_THICK = 0.18;
/** Finished floor above grade, metres (the drawings show a plinth of this height). */
export const GRADE = 0.3;
/** Foundation depth below grade for the section's footings, metres. */
export const FOOTING = 0.9;
export const SLAB = 0.1;

export interface P3 { x: number; y: number; z: number }
export interface P2 { t: number; z: number }

// ------------------------------------------------------------------ roof
export interface RoofFace {
  /** slope = top surface; edge = fascia (along an eave) or rake board (along a gable). */
  kind: 'slope' | 'edge';
  pts: P3[];
}
export interface RoofModel {
  form: DesignDoc['footprint']['roof']['form'];
  /** Tangent of the pitch (0 for flat). */
  tp: number;
  /** Vertical slab thickness. */
  T: number;
  eave: number;
  overhang: number;
  /** Underside height of the roof above plan point (x, y) (inside the footprint plus overhang). */
  under(x: number, y: number): number;
  /** Highest point of the roof surface. */
  top: number;
  /** Ridge line height (underside at the ridge, the number the rules use: exterior.ts ridgeOf). */
  ridge: number;
  faces: RoofFace[];
}

export function roofModel(doc: Pick<DesignDoc, 'footprint' | 'walls'>): RoofModel {
  const fp = doc.footprint;
  const { w, d } = fp;
  const form = fp.roof.form;
  const o = Math.max(0, fp.roof.overhang);
  const pitch = (Math.min(60, Math.max(0, form === 'flat' ? 0 : fp.roof.pitchDeg)) * Math.PI) / 180;
  const tp = Math.tan(pitch);
  const eave = eaveOf(doc);
  const T = form === 'flat' ? ROOF_THICK : ROOF_THICK / Math.cos(pitch);
  const alongX = form === 'hip' ? w >= d : fp.roof.ridgeAxis === 'x';
  const La = alongX ? w : d;
  const Lb = alongX ? d : w;
  const ab = (x: number, y: number) => (alongX ? { a: x, b: y } : { a: y, b: x });
  const P = (a: number, b: number, z: number): P3 => (alongX ? { x: a, y: b, z } : { x: b, y: a, z });
  const zu = (a: number, b: number): number => {
    switch (form) {
      case 'gable':
        return eave + (Lb / 2 - Math.abs(b - Lb / 2)) * tp;
      case 'shed':
        return eave + (Lb - b) * tp;
      case 'hip':
        return eave + Math.min(a, La - a, b, Lb - b) * tp;
      default:
        return eave;
    }
  };
  const under = (x: number, y: number) => {
    const p = ab(x, y);
    return zu(p.a, p.b);
  };
  const a0 = -o, a1 = La + o, b0 = -o, b1 = Lb + o;
  const faces: RoofFace[] = [];
  const quad = (kind: RoofFace['kind'], pts: P3[]) => faces.push({ kind, pts });
  // A vertical band under a run of top-surface points (fascia / rake board).
  const band = (pts: [number, number][]) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [pa, pb] = [pts[i], pts[i + 1]];
      const za = zu(pa[0], pa[1]), zb = zu(pb[0], pb[1]);
      quad('edge', [P(pa[0], pa[1], za), P(pb[0], pb[1], zb), P(pb[0], pb[1], zb + T), P(pa[0], pa[1], za + T)]);
    }
  };
  const topOf = (pts: [number, number][]) => pts.map(([a, b]) => P(a, b, zu(a, b) + T));
  let top = eave + T;
  if (form === 'gable') {
    const mid = Lb / 2;
    quad('slope', topOf([[a0, b0], [a1, b0], [a1, mid], [a0, mid]]));
    quad('slope', topOf([[a0, mid], [a1, mid], [a1, b1], [a0, b1]]));
    band([[a0, b0], [a1, b0]]);
    band([[a0, b1], [a1, b1]]);
    band([[a0, b0], [a0, mid], [a0, b1]]);
    band([[a1, b0], [a1, mid], [a1, b1]]);
    top = zu(0, mid) + T;
  } else if (form === 'shed') {
    quad('slope', topOf([[a0, b0], [a1, b0], [a1, b1], [a0, b1]]));
    band([[a0, b0], [a1, b0]]);
    band([[a0, b1], [a1, b1]]);
    band([[a0, b0], [a0, b1]]);
    band([[a1, b0], [a1, b1]]);
    top = zu(0, b0) + T;
  } else if (form === 'hip') {
    const half = Lb / 2;
    const ra = Math.min(half, La / 2), rb = Math.max(La - half, La / 2);
    quad('slope', topOf([[a0, b0], [a1, b0], [rb, half], [ra, half]]));
    quad('slope', topOf([[a1, b1], [a0, b1], [ra, half], [rb, half]]));
    quad('slope', topOf([[a0, b1], [a0, b0], [ra, half]]));
    quad('slope', topOf([[a1, b0], [a1, b1], [rb, half]]));
    band([[a0, b0], [a1, b0], [a1, b1], [a0, b1], [a0, b0]]);
    top = zu(ra, half) + T;
  } else {
    quad('slope', topOf([[a0, b0], [a1, b0], [a1, b1], [a0, b1]]));
    band([[a0, b0], [a1, b0], [a1, b1], [a0, b1], [a0, b0]]);
  }
  return { form, tp, T, eave, overhang: o, under, top, ridge: ridgeOf(fp, eave), faces };
}

// ------------------------------------------------------------------ projection
export const SIDES: ExteriorSide[] = ['front', 'right', 'back', 'left'];
export const sideLength = (doc: Pick<DesignDoc, 'footprint'>, side: ExteriorSide) =>
  side === 'front' || side === 'back' ? doc.footprint.w : doc.footprint.d;

/** A plan point (+z) seen from outside `side`: t from the left end, z, and depth (metres behind the side's face). */
export function project(doc: Pick<DesignDoc, 'footprint'>, side: ExteriorSide, p: P3): { t: number; z: number; depth: number } {
  const { w, d } = doc.footprint;
  switch (side) {
    case 'front':
      return { t: p.x, z: p.z, depth: d - p.y };
    case 'back':
      return { t: w - p.x, z: p.z, depth: p.y };
    case 'left':
      return { t: p.y, z: p.z, depth: p.x };
    case 'right':
      return { t: d - p.y, z: p.z, depth: w - p.x };
  }
}

/** The plan point on a side's outer face at t. */
export function facePoint(doc: Pick<DesignDoc, 'footprint'>, side: ExteriorSide, t: number): Vec2 {
  const { w, d } = doc.footprint;
  switch (side) {
    case 'front':
      return { x: t, y: d };
    case 'back':
      return { x: w - t, y: 0 };
    case 'left':
      return { x: 0, y: t };
    case 'right':
      return { x: w, y: d - t };
  }
}

const area2 = (pts: P2[]) => {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a.t * b.z - b.t * a.z;
  }
  return s / 2;
};

/** Drop points on a straight run (tolerance in metres). */
export function simplify(pts: P2[], tol = 1e-4): P2[] {
  const out: P2[] = [];
  for (const p of pts) {
    if (out.length && Math.abs(out[out.length - 1].t - p.t) < 1e-9 && Math.abs(out[out.length - 1].z - p.z) < 1e-9) continue;
    while (out.length >= 2) {
      const a = out[out.length - 2], b = out[out.length - 1];
      const cr = (b.t - a.t) * (p.z - a.z) - (b.z - a.z) * (p.t - a.t);
      const L = Math.hypot(p.t - a.t, p.z - a.z) || 1;
      if (Math.abs(cr) / L < tol) out.pop();
      else break;
    }
    out.push(p);
  }
  return out;
}

/** Sample f on [t0, t1] at the given kinks plus a fine grid, then drop straight runs. */
function profile(t0: number, t1: number, f: (t: number) => number, kinks: number[] = []): P2[] {
  const ts = new Set<number>([t0, t1, ...kinks.filter((k) => k > t0 && k < t1)]);
  const n = 64;
  for (let i = 1; i < n; i++) ts.add(t0 + ((t1 - t0) * i) / n);
  return simplify([...ts].sort((a, b) => a - b).map((t) => ({ t, z: f(t) })), 1e-5);
}

// ------------------------------------------------------------------ elevations
export interface ElevOpening {
  t: number;
  width: number;
  /** Bottom above the level-0 floor. */
  sill: number;
  height: number;
  type: string;
  kind: Opening['kind'];
  level: number;
}
export interface RoofPoly { kind: RoofFace['kind']; pts: P2[]; depth: number }
export interface Elevation {
  side: ExteriorSide;
  /** Outer length of this side. */
  len: number;
  /** Outside wall face: bottom at the floor (z = 0), top along the roof underside (gable triangles, shed walls). */
  wall: P2[];
  /** Roof faces seen from this side, far ones first (paint in order). */
  roof: RoofPoly[];
  openings: ElevOpening[];
  /** Floor lines between levels (z of each upper level's floor). */
  floors: number[];
  eave: number;
  /** Highest point of the roof surface. */
  top: number;
  /** Ridge as the rules count it (roof underside at the ridge). */
  ridge: number;
  /** Drawing extent in t (roof overhangs included) and z (grade to the top). */
  t0: number;
  t1: number;
  z0: number;
  z1: number;
  /** Max height from the lot, if any, and whether the roof clears it. */
  limit: { maxM: number; ok: boolean; marginM: number } | null;
}

export function elevationOf(doc: DesignDoc, side: ExteriorSide, roof: RoofModel = roofModel(doc), spec = exteriorSpec(doc)): Elevation {
  const len = sideLength(doc, side);
  const fp = doc.footprint;
  const wallTop = (t: number) => {
    const p = facePoint(doc, side, t);
    return Math.max(roof.eave, roof.under(p.x, p.y));
  };
  const topLine = profile(0, len, wallTop, [len / 2]);
  // Bottom left, up the left end, along the top, down the right end.
  const outline = simplify([{ t: 0, z: 0 }, ...topLine, { t: len, z: 0 }]);
  const polys: RoofPoly[] = [];
  for (const f of roof.faces) {
    const pr = f.pts.map((p) => project(doc, side, p));
    const pts = pr.map((p) => ({ t: p.t, z: p.z }));
    if (Math.abs(area2(pts)) < 1e-5) continue;
    polys.push({ kind: f.kind, pts, depth: pr.reduce((s, p) => s + p.depth, 0) / pr.length });
  }
  // Far first; at equal depth the slopes go under their edge bands.
  polys.sort((a, b) => b.depth - a.depth || (a.kind === b.kind ? 0 : a.kind === 'slope' ? -1 : 1));
  const openings: ElevOpening[] = spec.openings
    .filter((o) => o.wall === side)
    .map((o) => ({ t: o.t, width: o.width, sill: o.sill, height: o.height, type: o.type, kind: o.kind, level: o.level }));
  const floors: number[] = [];
  if (fp.stories !== 1) floors.push(levelZ(doc, 1));
  const ts = polys.flatMap((p) => p.pts.map((q) => q.t));
  const t0 = Math.min(0, ...ts);
  const t1 = Math.max(len, ...ts);
  const max = fp.limits?.maxHeightM;
  return {
    side,
    len,
    wall: outline,
    roof: polys,
    openings,
    floors,
    eave: roof.eave,
    top: roof.top,
    ridge: roof.ridge,
    t0,
    t1,
    z0: -GRADE,
    z1: roof.top,
    limit: max && max > 0 ? { maxM: max, ok: roof.top <= max + 1e-6, marginM: max - roof.top } : null,
  };
}

// ------------------------------------------------------------------ sections
export type SectionAxis = 'x' | 'y';
export type CutKind = 'wall' | 'slab' | 'footing' | 'floor' | 'roof';
export interface CutPoly { kind: CutKind; pts: P2[]; id?: string }
export interface SectionOpening { t: number; width: number; z0: number; z1: number; kind: Opening['kind']; type: string }
export interface Section {
  axis: SectionAxis;
  /** Where the cut runs: y = at for axis x, x = at for axis y. */
  at: number;
  /** Building length along the cut. */
  len: number;
  /** Cut (poché) pieces. */
  cut: CutPoly[];
  /** Openings the cut passes through (glass lines / door heads drawn in the wall gap). */
  cutOpenings: SectionOpening[];
  /** Doors and windows seen beyond the cut (thin lines). */
  beyond: SectionOpening[];
  /** The far outside wall's outline seen beyond (thin). */
  beyondWall: P2[];
  ceilings: { t0: number; t1: number; z: number }[];
  rooms: { name: string; t: number; z: number }[];
  levels: { label: string; z: number }[];
  t0: number;
  t1: number;
  z0: number;
  z1: number;
}

/** The long axis of the footprint ('x' when it is at least as wide as deep). */
export const longAxis = (doc: Pick<DesignDoc, 'footprint'>): SectionAxis => (doc.footprint.w >= doc.footprint.d ? 'x' : 'y');

/** A cut position near the middle that does not run inside a wall parallel to it. */
export function defaultCut(doc: DesignDoc, axis: SectionAxis): number {
  const mid = axis === 'x' ? doc.footprint.d / 2 : doc.footprint.w / 2;
  const inWall = (c: number) =>
    doc.walls.some((w) => {
      const par = axis === 'x' ? Math.abs(w.b.y - w.a.y) < 1e-6 : Math.abs(w.b.x - w.a.x) < 1e-6;
      if (!par) return false;
      const k = axis === 'x' ? w.a.y : w.a.x;
      return Math.abs(k - c) < w.thickness / 2 + 0.15;
    });
  for (const off of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9]) if (!inWall(mid + off)) return mid + off;
  return mid;
}

/**
 * A building section. Axis 'x' cuts along plan x at y = at and looks toward the back (t = x, like the front
 * elevation); axis 'y' cuts along plan y at x = at and looks toward the right side (t = y, like the left elevation).
 */
export function sectionOf(doc: DesignDoc, axis: SectionAxis = longAxis(doc), at = defaultCut(doc, axis), roof: RoofModel = roofModel(doc), roomName?: (p: Vec2, level: number) => string | null): Section {
  const fp = doc.footprint;
  const len = axis === 'x' ? fp.w : fp.d;
  const tOf = (p: Vec2) => (axis === 'x' ? p.x : p.y);
  const across = (p: Vec2) => (axis === 'x' ? p.y : p.x);
  const ptAt = (t: number): Vec2 => (axis === 'x' ? { x: t, y: at } : { x: at, y: t });
  const cut: CutPoly[] = [];
  const cutOpenings: SectionOpening[] = [];
  const topLevel = Math.max(0, ...doc.walls.map((w) => w.level));
  const rect = (kind: CutKind, t0: number, t1: number, z0: number, z1: number, id?: string): CutPoly => ({
    kind, id, pts: [{ t: t0, z: z0 }, { t: t1, z: z0 }, { t: t1, z: z1 }, { t: t0, z: z1 }],
  });
  const crossings: { w: Wall; t: number; half: number }[] = [];

  for (const w of doc.walls) {
    const dA = across(w.a) - at, dB = across(w.b) - at;
    if (Math.abs(dA - dB) < 1e-6) continue; // parallel to the cut
    if ((dA > 1e-6 && dB > 1e-6) || (dA < -1e-6 && dB < -1e-6)) continue; // does not reach the cut
    const s = dA / (dA - dB);
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    const sin = Math.abs(dA - dB) / L;
    if (sin < 0.2) continue;
    const p = { x: w.a.x + (w.b.x - w.a.x) * s, y: w.a.y + (w.b.y - w.a.y) * s };
    const t = tOf(p);
    const half = w.thickness / 2 / sin;
    crossings.push({ w, t, half });
    const base = levelZ(doc, w.level);
    let top = base + (w.height ?? fp.ceiling);
    // Outside walls of a lower level run up through the floor structure to the next level.
    if (w.kind === 'exterior' && w.level < topLevel) top = levelZ(doc, w.level + 1);
    if (w.kind === 'exterior' && w.level === topLevel) {
      // Outside walls rise to the roof underside at their outer face (gable ends, the high wall of a shed).
      const outer = ptAt(t < len / 2 ? Math.max(0, t - half) : Math.min(len, t + half));
      top = Math.max(top, roof.eave, roof.under(outer.x, outer.y));
    }
    const tw = s * L;
    const o = doc.openings.find((q) => q.wallId === w.id && Math.abs(tw - q.t) < q.width / 2);
    if (o) {
      const z0 = base + Math.max(0, o.sill);
      const z1 = Math.min(top, z0 + o.height);
      if (z0 > base + 1e-3) cut.push(rect('wall', t - half, t + half, base, z0, w.id));
      if (z1 < top - 1e-3) cut.push(rect('wall', t - half, t + half, z1, top, w.id));
      cutOpenings.push({ t, width: half * 2, z0, z1, kind: o.kind, type: o.type });
    } else cut.push(rect('wall', t - half, t + half, base, top, w.id));
  }
  crossings.sort((a, b) => a.t - b.t);

  // Slab and footings.
  cut.push(rect('slab', 0, len, -SLAB, 0));
  for (const c of crossings.filter((c) => c.w.kind === 'exterior' && c.w.level === 0)) {
    cut.push(rect('footing', c.t - c.half, c.t + c.half, -FOOTING + 0.2, -SLAB));
    cut.push(rect('footing', c.t - c.half - 0.15, c.t + c.half + 0.15, -FOOTING, -FOOTING + 0.2));
  }
  // Inner faces of the outside walls along the cut.
  const ext = crossings.filter((c) => c.w.kind === 'exterior');
  const inL = ext.length ? Math.min(...ext.map((c) => c.t + c.half)) : 0;
  const inR = ext.length ? Math.max(...ext.map((c) => c.t - c.half)) : len;
  const inner0 = ext.length >= 2 ? inL : EXT_T;
  const inner1 = ext.length >= 2 ? inR : len - EXT_T;

  // Upper floor structure and ceilings.
  const ceilings: Section['ceilings'] = [];
  const levels: Section['levels'] = [{ label: 'FIN. FLOOR', z: 0 }];
  if (fp.stories !== 1) {
    const z = levelZ(doc, 1);
    cut.push(rect('floor', inner0, inner1, z - fp.floorDepth, z));
    ceilings.push({ t0: inner0, t1: inner1, z: z - fp.floorDepth });
    levels.push({ label: fp.stories === 2 ? 'SECOND FLOOR' : 'LOFT FLOOR', z });
  }
  if (fp.stories !== 1.5) {
    const lv = fp.stories === 2 ? 1 : 0;
    const z = levelZ(doc, lv) + fp.ceiling;
    // A flat ceiling under the roof, where the roof is higher than it.
    const under = (t: number) => {
      const p = ptAt(t);
      return roof.under(p.x, p.y);
    };
    if (under((inner0 + inner1) / 2) > z + 0.05) ceilings.push({ t0: inner0, t1: inner1, z });
    levels.push({ label: 'CEILING', z });
  }
  levels.push({ label: fp.roof.form === 'flat' ? 'TOP OF WALL' : 'PLATE', z: roof.eave });
  if (fp.roof.form !== 'flat') levels.push({ label: 'RIDGE', z: roof.top });

  // Roof cut along the cut line, overhangs included.
  const o = roof.overhang;
  const kinks = [0, len / 2, len, -o, len + o];
  for (const c of crossings) kinks.push(c.t);
  const und = profile(-o, len + o, (t) => {
    const p = ptAt(Math.min(len + o, Math.max(-o, t)));
    return roof.under(p.x, p.y);
  }, kinks);
  if (Math.abs(at) <= o + len && at >= -o) {
    const topL = und.map((p) => ({ t: p.t, z: p.z + roof.T }));
    cut.push({ kind: 'roof', pts: [...und, ...topL.reverse()] });
  }

  // Beyond: openings on walls parallel to the cut, behind it, the nearest wall at each place wins.
  const sideBeyond: ExteriorSide = axis === 'x' ? 'back' : 'right';
  const behind = (p: Vec2) => (axis === 'x' ? at - across(p) : across(p) - at); // > 0 = beyond the cut
  const par = doc.walls.filter((w) => {
    const dA = behind(w.a), dB = behind(w.b);
    return Math.abs(across(w.a) - across(w.b)) < 1e-6 && dA > 0.01 && dB > 0.01;
  });
  const beyond: SectionOpening[] = [];
  for (const w of par) {
    const dist = behind(w.a);
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    const base = levelZ(doc, w.level);
    for (const op of doc.openings.filter((q) => q.wallId === w.id)) {
      const p = { x: w.a.x + ((w.b.x - w.a.x) / L) * op.t, y: w.a.y + ((w.b.y - w.a.y) / L) * op.t };
      const t = tOf(p);
      const hidden = par.some((v) => {
        if (v === w || v.level !== w.level || behind(v.a) >= dist - 1e-6) return false;
        const lo = Math.min(tOf(v.a), tOf(v.b)), hi = Math.max(tOf(v.a), tOf(v.b));
        return t > lo && t < hi;
      });
      if (hidden) continue;
      beyond.push({ t, width: op.width, z0: base + op.sill, z1: base + op.sill + op.height, kind: op.kind, type: op.type });
    }
  }
  // The far outside wall's outline (gable triangle, shed wall), mirrored into this view's t.
  const farLen = sideLength(doc, sideBeyond);
  const farTop = profile(0, farLen, (tf) => {
    const p = facePoint(doc, sideBeyond, tf);
    return Math.max(roof.eave, roof.under(p.x, p.y));
  }, [farLen / 2]);
  const beyondWall = [{ t: 0, z: 0 }, ...farTop.map((p) => ({ t: farLen - p.t, z: p.z })).reverse(), { t: farLen, z: 0 }];

  // Room names between the walls the cut crosses, on each level.
  const rooms: Section['rooms'] = [];
  if (roomName) {
    const lvls = fp.stories === 1 ? [0] : [0, 1];
    for (const lv of lvls) {
      const cs = crossings.filter((c) => c.w.level === lv);
      const stops = [inner0, ...cs.map((c) => c.t), inner1].sort((a, b) => a - b);
      const seen = new Set<string>();
      for (let i = 0; i < stops.length - 1; i++) {
        const t = (stops[i] + stops[i + 1]) / 2;
        if (stops[i + 1] - stops[i] < 0.9) continue;
        const name = roomName(ptAt(t), lv);
        if (!name) continue;
        const key = `${lv}|${name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rooms.push({ name, t, z: levelZ(doc, lv) + 1.1 });
      }
    }
  }
  const allT = cut.flatMap((c) => c.pts.map((p) => p.t));
  return {
    axis,
    at,
    len,
    cut,
    cutOpenings,
    beyond,
    beyondWall,
    ceilings,
    rooms,
    levels,
    t0: Math.min(0, ...allT),
    t1: Math.max(len, ...allT),
    z0: -FOOTING,
    z1: roof.top,
  };
}
const EXT_T = 0.15;
