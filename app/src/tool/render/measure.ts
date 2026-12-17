// The measurements of the full-screen 3D view: architectural dimension lines on the ground for the cottage's two
// sides, a vertical one for its ridge, and the shortest distances from its walls to the nearest lot line and to the
// main house. The distances are lib/lot/verdict.ts unitMeasures: the same box, the same functions and so the same
// numbers as the panel's Setbacks and Distance from the house checks. Pure: plan metres in, segments and labels out
// (LiveScene draws them).
import type { UnitMeasures, MeasuredGap } from '../../lib/lot/verdict';
import type { Pt } from '../../lib/fitBox';

export type P2 = [number, number];
export type P3 = [number, number, number];

const FT = 0.3048;
/** Dimension line this far out from the wall, extension lines from EXT_GAP off the wall to a little past it. */
const OFFSET_M = 1.1;
const EXT_GAP_M = 0.25;
const EXT_PAST_M = 0.3;
/** Half the length of the 45 degree end ticks. */
const TICK_M = 0.28;
/** Lines float this far above the ground. */
const LIFT_M = 0.08;

/** "30 ft" for a whole number, else one decimal: "22.4 ft". */
export const sideText = (ft: number) => `${Math.abs(ft - Math.round(ft)) < 0.05 ? Math.round(ft) : ft.toFixed(1)} ft`;
/** Always one decimal: "6.2 ft". */
export const gapText = (ft: number) => `${ft.toFixed(1)} ft`;

/** Plain-words name of a measured lot line. */
export const lineWord = (g: MeasuredGap) => (g.role ? `${g.role} lot line` : 'lot line');

export interface DimLabel {
  kind: 'side' | 'ridge' | 'lot' | 'setback' | 'house';
  pos: P3;
  text: string;
}

export interface Dimensions {
  /** Pairs of points (plan metres, z up), each pair one straight piece. */
  segments: P3[];
  labels: DimLabel[];
}

export interface DimInput {
  m: UnitMeasures;
  /** Verdict feet to lon / lat (m.frame.toLonLat) then to the scene's plan metres. */
  toPlan: (ft: Pt) => P2;
  /** Ground height (scene datum) at a plan point. */
  ground: (x: number, y: number) => number;
  /** Ridge height, ft, above the cottage's base (z = 0). */
  ridgeFt: number;
  /** Plan direction toward the viewer: the sides facing it get the dimension lines. */
  toward: P2;
}

const add = (a: P2, b: P2, k = 1): P2 => [a[0] + b[0] * k, a[1] + b[1] * k];
const unit = (a: P2): P2 => {
  const l = Math.hypot(a[0], a[1]) || 1;
  return [a[0] / l, a[1] / l];
};

/** A 45 degree tick through p on the ground, across a line running along `dir`. */
function tick(out: P3[], p: P2, dir: P2, nrm: P2, z: (q: P2) => number) {
  const d = unit(add(dir, nrm));
  const a = add(p, d, -TICK_M), b = add(p, d, TICK_M);
  out.push([a[0], a[1], z(a)], [b[0], b[1], z(b)]);
}

/** A straight piece on the ground from a to b (the ground under each end). */
function piece(out: P3[], a: P2, b: P2, z: (q: P2) => number) {
  out.push([a[0], a[1], z(a)], [b[0], b[1], z(b)]);
}

/** The dimension lines and labels. */
export function dimensions({ m, toPlan, ground, ridgeFt, toward }: DimInput): Dimensions {
  const segments: P3[] = [];
  const labels: DimLabel[] = [];
  const z = (q: P2) => ground(q[0], q[1]) + LIFT_M;
  const c = m.corners.map(toPlan);
  const mid: P2 = [c.reduce((s, p) => s + p[0], 0) / 4, c.reduce((s, p) => s + p[1], 0) / 4];
  const tw = unit(toward);
  // The four sides with their outward normals and lengths (ft, from the box); corners 0-1 and 2-3 are the long sides.
  const sides = [0, 1, 2, 3].map((i) => {
    const a = c[i], b = c[(i + 1) % 4];
    const em: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const n = unit([em[0] - mid[0], em[1] - mid[1]]);
    return { i, a, b, n, ft: i % 2 === 0 ? m.box.depth : m.box.width, face: n[0] * tw[0] + n[1] * tw[1] };
  });
  const long = [sides[0], sides[2]].sort((x, y) => y.face - x.face)[0];
  const short = [sides[1], sides[3]].sort((x, y) => y.face - x.face)[0];
  for (const s of [long, short]) {
    const dir = unit([s.b[0] - s.a[0], s.b[1] - s.a[1]]);
    const a = add(s.a, s.n, OFFSET_M), b = add(s.b, s.n, OFFSET_M);
    piece(segments, a, b, z);
    for (const p of [s.a, s.b]) piece(segments, add(p, s.n, EXT_GAP_M), add(p, s.n, OFFSET_M + EXT_PAST_M), z);
    tick(segments, a, dir, s.n, z);
    tick(segments, b, dir, s.n, z);
    const lm: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    labels.push({ kind: 'side', pos: [lm[0], lm[1], z(lm) + 0.25], text: sideText(s.ft) });
  }
  // Ridge: a vertical dimension at the corner the two dimensioned sides share, out on the diagonal.
  const shared = [long.a, long.b].find((p) => p === short.a || p === short.b) ?? long.b;
  const diag = unit(add(long.n, short.n));
  const foot = add(shared, diag, OFFSET_M * 1.2);
  const top = ridgeFt * FT;
  const nrm = unit([-diag[1], diag[0]]);
  segments.push([foot[0], foot[1], 0], [foot[0], foot[1], top]);
  for (const h of [0, top]) {
    const p = add(foot, nrm, -TICK_M), q = add(foot, nrm, TICK_M);
    segments.push([p[0], p[1], h - TICK_M * 0.7], [q[0], q[1], h + TICK_M * 0.7]);
    // A short extension line out from the wall at the base and the ridge.
    const w = add(shared, diag, EXT_GAP_M);
    const e = add(foot, diag, EXT_PAST_M);
    segments.push([w[0], w[1], h], [e[0], e[1], h]);
  }
  // Its label above the top, clear of the labels on the ground.
  labels.push({ kind: 'ridge', pos: [foot[0], foot[1], top + 0.75], text: sideText(ridgeFt) });
  // The distances, wall to lot line and wall to house.
  const gaps: [DimLabel['kind'], MeasuredGap | null, (g: MeasuredGap) => string][] = [
    ['lot', m.lotLine, (g) => `${gapText(g.dist)} · ${lineWord(g)}`],
    ['setback', m.setback, (g) => `${gapText(g.dist)} · ${lineWord(g)}`],
    ['house', m.house, (g) => `${gapText(g.dist)} · house`],
  ];
  for (const [kind, g, text] of gaps) {
    if (!g?.from || !g.to) continue;
    const a = toPlan(g.from), b = toPlan(g.to);
    const dir = unit([b[0] - a[0], b[1] - a[1]]);
    const n: P2 = [-dir[1], dir[0]];
    piece(segments, a, b, z);
    tick(segments, a, dir, n, z);
    tick(segments, b, dir, n, z);
    // A lot line's label just past the line (the middle is where the side dimensions run); the house's in the middle.
    const lm: P2 = kind === 'house' ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : add(b, dir, 1.4);
    labels.push({ kind, pos: [lm[0], lm[1], z(lm) + 0.25], text: text(g) });
  }
  return { segments, labels };
}
