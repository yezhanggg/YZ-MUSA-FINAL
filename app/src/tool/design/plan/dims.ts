// Plan view dimension strings: chains along the outside of the footprint (corners, opening edges, interior wall
// centre lines) and the overall size, per side. Pure: walls/openings in, measured points out; the view places the
// lines at a fixed screen distance outside the walls.
import type { Opening, Vec2, Wall } from '../model';
import { add, dot, near, sub, type WallGeom } from './geom';

export type Side = 'top' | 'bottom' | 'left' | 'right';

export interface DimChain {
  side: Side;
  /** Coordinates along the side's axis (x for top/bottom, y for left/right), sorted. */
  stops: number[];
  /** Where each stop sits on the wall face (the extension line starts there). */
  from: Vec2[];
  /** The outer face line of the footprint on this side (y for top/bottom, x for left/right). */
  face: number;
  tier: 1 | 2;
}

const OUT: Record<Side, Vec2> = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

/** Dimension chains for the exterior walls of one level. Tier 1 = segments (only when a side has breaks), tier 2 = overall. */
export function exteriorDims(walls: Wall[], openings: Opening[], geoms: Map<string, WallGeom>, outSide?: Map<string, 1 | -1 | 0>): DimChain[] {
  const ext = walls.filter((w) => w.kind === 'exterior' && geoms.has(w.id));
  if (!ext.length) return [];
  const all = ext.flatMap((w) => geoms.get(w.id)!.outline);
  const x0 = Math.min(...all.map((p) => p.x));
  const x1 = Math.max(...all.map((p) => p.x));
  const y0 = Math.min(...all.map((p) => p.y));
  const y1 = Math.max(...all.map((p) => p.y));
  const c = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  const out: DimChain[] = [];
  for (const side of ['top', 'bottom', 'left', 'right'] as Side[]) {
    const o = OUT[side];
    const horiz = side === 'top' || side === 'bottom';
    const axis = (p: Vec2) => (horiz ? p.x : p.y);
    const face = side === 'top' ? y0 : side === 'bottom' ? y1 : side === 'left' ? x0 : x1;
    const stops: { s: number; at: Vec2 }[] = [];
    for (const w of ext) {
      const g = geoms.get(w.id)!;
      const f = g.f;
      // straight walls facing this side only
      if (Math.abs(dot(f.n, o)) < 0.999) continue;
      // which side is outdoors: from the caller (room loops), else away from the middle of the footprint
      const outN = outSide?.get(w.id) || (dot(sub(add(w.a, f.n, 0.01), c), f.n) > 0 ? 1 : -1);
      const faceSign = dot(f.n, o) * outN;
      if (faceSign < 0) continue; // this wall's outside faces the other way
      const outer = outN > 0 ? [g.aP, g.bP] : [g.aM, g.bM];
      for (const p of outer) stops.push({ s: axis(p), at: p });
      const off = outN * f.h;
      for (const op of openings) {
        if (op.wallId !== w.id) continue;
        for (const s of [op.t - op.width / 2, op.t + op.width / 2]) {
          const p = add(add(w.a, f.u, s), f.n, off);
          stops.push({ s: axis(p), at: p });
        }
      }
      // interior walls meeting this wall
      for (const iw of walls) {
        if (iw.kind === 'exterior' || iw.level !== w.level) continue;
        for (const e of [iw.a, iw.b]) {
          const q = sub(e, w.a);
          const s = dot(q, f.u);
          if (s <= 0.01 || s >= f.L - 0.01 || Math.abs(dot(q, f.n)) > f.h + iw.thickness / 2 + 0.01) continue;
          const p = add(add(w.a, f.u, s), f.n, off);
          stops.push({ s: axis(p), at: p });
        }
      }
    }
    if (stops.length < 2) continue;
    stops.sort((p, q) => p.s - q.s);
    const uniq: { s: number; at: Vec2 }[] = [];
    for (const st of stops) {
      const last = uniq[uniq.length - 1];
      if (last && Math.abs(st.s - last.s) < 0.01) {
        // keep the stop nearest the dimension line
        if (dot(st.at, o) > dot(last.at, o)) uniq[uniq.length - 1] = st;
      } else uniq.push(st);
    }
    const first = uniq[0];
    const last = uniq[uniq.length - 1];
    if (uniq.length > 2) out.push({ side, stops: uniq.map((u) => u.s), from: uniq.map((u) => u.at), face, tier: 1 });
    out.push({ side, stops: [first.s, last.s], from: [first.at, last.at], face, tier: 2 });
  }
  return out;
}

/** Where a stop sits on its dimension line, `dist` metres outside the face. */
export function dimPoint(ch: DimChain, s: number, dist: number): Vec2 {
  switch (ch.side) {
    case 'top':
      return { x: s, y: ch.face - dist };
    case 'bottom':
      return { x: s, y: ch.face + dist };
    case 'left':
      return { x: ch.face - dist, y: s };
    case 'right':
      return { x: ch.face + dist, y: s };
  }
}

/** Lengths of a chain's segments, metres. */
export const chainLengths = (ch: DimChain) => ch.stops.slice(1).map((s, i) => s - ch.stops[i]);

/** Same point within 1 cm (re-export for tests). */
export const samePt = near;
