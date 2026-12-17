// Plan view symbols for openings (door leaves + swing arcs, sliders, pockets, windows with glass lines and sill)
// and the fallback item symbol. Pure: wall + opening in, SVG path data in plan metres out.
import type { Opening, Vec2, Wall } from '../model';
import { add, cross, mul, pathOf, r4, wallFrame, wallPt } from './geom';

export interface OpeningSymbol {
  /** Paper-filled areas (window frames sit in the wall gap). */
  paper: string;
  /** Leaf outlines (filled with paper, stroked with the line weight). */
  leaf: string;
  /** Thin lines: glass, faces, swing arcs, sills. */
  thin: string;
  /** Dashed lines: pocket leaves inside the wall, barn tracks, open-arch headers. */
  dash: string;
  /** The rectangle the opening covers in the wall (hit area, selection outline). */
  box: Vec2[];
  /** Swing side face point for the flip control, metres. */
  handle: Vec2;
}

export type DoorStyle = 'swing' | 'double' | 'pocket' | 'barn' | 'slider' | 'bifold' | 'open';
export type WindowStyle = 'standard' | 'slider' | 'picture' | 'casement';

export function doorStyle(o: Pick<Opening, 'kind' | 'type'>): DoorStyle {
  const t = o.type.toLowerCase();
  if (o.kind === 'opening' || /arch|opening|cased/.test(t)) return 'open';
  if (/pocket/.test(t)) return 'pocket';
  if (/barn/.test(t)) return 'barn';
  if (/slid|patio/.test(t)) return 'slider';
  if (/bifold|bi-fold/.test(t)) return 'bifold';
  if (/double|french/.test(t)) return 'double';
  return 'swing';
}

export function windowStyle(o: Pick<Opening, 'type'>): WindowStyle {
  const t = o.type.toLowerCase();
  if (/slid/.test(t)) return 'slider';
  if (/picture|fixed/.test(t)) return 'picture';
  if (/casement|awning/.test(t)) return 'casement';
  return 'standard';
}

const seg = (a: Vec2, b: Vec2) => `M${r4(a.x)} ${r4(a.y)}L${r4(b.x)} ${r4(b.y)}`;
const arc = (from: Vec2, to: Vec2, r: number, sweep: boolean) =>
  `M${r4(from.x)} ${r4(from.y)}A${r4(r)} ${r4(r)} 0 0 ${sweep ? 1 : 0} ${r4(to.x)} ${r4(to.y)}`;

/**
 * The symbol of one opening. `outN` is the n side (wallFrame) that faces outdoors for exterior walls (+1/-1),
 * or 0 for interior walls (no sill).
 */
export function openingSymbol(w: Wall, o: Opening, outN: 1 | -1 | 0 = 0): OpeningSymbol {
  const f = wallFrame(w);
  const W = o.width;
  const s0 = o.t - W / 2;
  const s1 = o.t + W / 2;
  const h = f.h;
  const P = (s: number, off: number) => wallPt(w, f, s, off);
  const box = [P(s0, h), P(s1, h), P(s1, -h), P(s0, -h)];
  const thin: string[] = [];
  const dash: string[] = [];
  const leaf: string[] = [];
  let paper = '';
  // swing side: leftOf(u) = -n
  const sideSign = o.swingLeft ? -1 : 1;
  const sv = mul(f.n, sideSign);
  const faceOff = sideSign * h;
  const hingeA = (o.hinge ?? 'a') === 'a';
  const sH = hingeA ? s0 : s1;
  const sF = hingeA ? s1 : s0;
  let handle = add(P(o.t, faceOff), sv, Math.min(W * 0.5, 0.45));

  const swingLeaf = (sh: number, sf: number, width: number) => {
    const H = P(sh, faceOff);
    const dirFree = mul(f.u, sf > sh ? 1 : -1);
    const tip = add(H, sv, width);
    const T = 0.038;
    leaf.push(pathOf([H, tip, add(tip, dirFree, T), add(H, dirFree, T)]));
    const F = P(sh + (sf > sh ? width : -width), faceOff);
    thin.push(arc(tip, F, width, cross(sv, dirFree) > 0));
  };

  if (o.kind === 'window') {
    paper = pathOf(box);
    const ws = windowStyle(o);
    // the 3 lines: both faces and the glass
    thin.push(seg(P(s0, h), P(s1, h)), seg(P(s0, -h), P(s1, -h)));
    if (ws === 'slider') {
      thin.push(seg(P(s0, 0.018), P(o.t + 0.04, 0.018)), seg(P(o.t - 0.04, -0.018), P(s1, -0.018)));
    } else {
      thin.push(seg(P(s0, 0.012), P(s1, 0.012)), seg(P(s0, -0.012), P(s1, -0.012)));
      if (ws === 'standard' || ws === 'casement') thin.push(seg(P(o.t, 0.012), P(o.t, -0.012)));
    }
    // jambs
    thin.push(seg(P(s0, h), P(s0, -h)), seg(P(s1, h), P(s1, -h)));
    if (outN) {
      const so = outN * h;
      const sill = [P(s0 - 0.05, so), P(s1 + 0.05, so), P(s1 + 0.05, so + outN * 0.045), P(s0 - 0.05, so + outN * 0.045)];
      thin.push(pathOf(sill));
      handle = P(o.t, so + outN * 0.2);
    } else handle = P(o.t, h + 0.2);
    return { paper, leaf: leaf.join(''), thin: thin.join(''), dash: dash.join(''), box, handle };
  }

  const ds = doorStyle(o);
  if (ds === 'swing') swingLeaf(sH, sF, W);
  else if (ds === 'double') {
    swingLeaf(s0, s1, W / 2);
    swingLeaf(s1, s0, W / 2);
  } else if (ds === 'pocket') {
    // leaf a third of the way out of its pocket on the hinge side; the part inside the wall dashed
    const run = sF - sH;
    const out = sH + run * 0.35;
    const back = sH - run * 0.65;
    dash.push(pathOf([P(back, 0.02), P(sH, 0.02), P(sH, -0.02), P(back, -0.02)]));
    leaf.push(pathOf([P(sH, 0.02), P(out, 0.02), P(out, -0.02), P(sH, -0.02)]));
    thin.push(seg(P(out, 0), P(sF, 0)));
  } else if (ds === 'barn') {
    const off = faceOff + sideSign * 0.03;
    const shift = (sH - sF) * 0.45; // slid half open toward the hinge end
    const a = Math.min(s0, s1) - 0.05 + shift;
    const b = Math.max(s0, s1) + 0.05 + shift;
    leaf.push(pathOf([P(a, off), P(b, off), P(b, off + sideSign * 0.04), P(a, off + sideSign * 0.04)]));
    dash.push(seg(P(Math.min(s0, s1) - W, off + sideSign * 0.075), P(Math.max(s0, s1) + 0.05, off + sideSign * 0.075)));
  } else if (ds === 'slider') {
    leaf.push(pathOf([P(s0, 0.035), P(o.t + 0.04, 0.035), P(o.t + 0.04, 0.005), P(s0, 0.005)]));
    leaf.push(pathOf([P(o.t - 0.04, -0.005), P(s1, -0.005), P(s1, -0.035), P(o.t - 0.04, -0.035)]));
    thin.push(seg(P(s0, h), P(s1, h)), seg(P(s0, -h), P(s1, -h)));
  } else if (ds === 'bifold') {
    const n = 4;
    const pw = W / n;
    const depth = Math.sqrt(Math.max(0, pw * pw - (pw * 0.7) ** 2));
    const pts: Vec2[] = [];
    for (let i = 0; i <= n; i++) pts.push(add(P(s0 + (i * W) / n, faceOff), sv, i % 2 ? depth : 0));
    thin.push(pts.map((p, i) => `${i ? 'L' : 'M'}${r4(p.x)} ${r4(p.y)}`).join(''));
  } else {
    // cased opening / arch: header shown dashed across the gap
    dash.push(seg(P(s0, h), P(s1, h)), seg(P(s0, -h), P(s1, -h)));
  }
  return { paper, leaf: leaf.join(''), thin: thin.join(''), dash: dash.join(''), box, handle };
}

/** Fallback item symbol: the footprint box with an X, in item-local metres. */
export function fallbackSymbol(w: number, d: number): { box: string; x: string; front: string } {
  const hw = w / 2;
  const hd = d / 2;
  return {
    box: `M${r4(-hw)} ${r4(-hd)}H${r4(hw)}V${r4(hd)}H${r4(-hw)}Z`,
    x: `M${r4(-hw)} ${r4(-hd)}L${r4(hw)} ${r4(hd)}M${r4(hw)} ${r4(-hd)}L${r4(-hw)} ${r4(hd)}`,
    front: `M${r4(-hw * 0.6)} ${r4(hd)}L${r4(hw * 0.6)} ${r4(hd)}`,
  };
}

/**
 * Name for a fallback item box, in item-local metres: one line, or two when one would be too small. Text width is
 * estimated at 0.7 em a character (caps with the 0.08 em tracking). Returns no lines when even two would be unreadable.
 */
export function fitLabel(name: string, w: number, d: number): { lines: string[]; fs: number } {
  const maxW = w * 0.84;
  const cap = Math.min(0.13, d * 0.32);
  const one = Math.min(cap, maxW / (Math.max(3, name.length) * 0.7));
  let best = { lines: [name], fs: one };
  const words = name.split(' ');
  if (one < 0.075 && words.length > 1) {
    let split = 1;
    let bestDiff = Infinity;
    for (let i = 1; i < words.length; i++) {
      const diff = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
      if (diff < bestDiff) {
        bestDiff = diff;
        split = i;
      }
    }
    const lines = [words.slice(0, split).join(' '), words.slice(split).join(' ')];
    const longest = Math.max(...lines.map((l) => l.length));
    const two = Math.min(cap, maxW / (Math.max(3, longest) * 0.7), (d * 0.8) / 2.4);
    if (two > one * 1.15) best = { lines, fs: two };
  }
  return best.fs < 0.035 ? { lines: [], fs: best.fs } : best;
}
