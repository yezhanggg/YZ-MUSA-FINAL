// Living room: sofas, sectional, chairs, tables, media, rugs, ottomans.
import { def, inch, sz } from './define';
import { ellipsePts, rrectPts, shapeOf, type Kit } from './kit';
import { bookcase } from './office';
import { cushion, fronts, legs4, sqLegs } from './parts';
import type { Plan } from './plan2d';

// ------------------------------------------------------------------------------------------------ sofas
/** Sofa proportions from the item size (shared by build and plan so they always agree). */
function sofaDims(w: number, d: number, h: number, n: number) {
  const a = Math.min(0.22, Math.max(0.11, w * (n === 1 ? 0.15 : 0.085)));
  const bd = Math.min(0.24, d * 0.25);
  const lh = Math.min(0.12, h * 0.14);
  const seatTop = h * 0.53;
  const ct = Math.min(0.14, seatTop * 0.3);
  return { a, bd, lh, seatTop, ct, deck: seatTop - ct, armH: h * 0.73, cw: (w - 2 * a) / n, sd: d - bd - 0.03 };
}

function sofa(k: Kit, n: number) {
  const { w, d, h } = k;
  const s = sofaDims(w, d, h, n);
  legs4(k, 'wood', w, d, s.lh, 0.07, 0.02);
  k.rbox('fabric', w, s.deck - s.lh, d - 0.01, 0, s.lh, 0, 0.025);
  k.rbox('fabric', w, h - s.lh, s.bd, 0, s.lh, -d / 2 + s.bd / 2, 0.05);
  for (const side of [-1, 1]) k.rbox('fabric', s.a, s.armH - s.lh, d, side * (w / 2 - s.a / 2), s.lh, 0, 0.06);
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + s.a + s.cw * (i + 0.5);
    k.rbox('fabric', s.cw - 0.012, s.ct, s.sd, x, s.deck, -d / 2 + s.bd + s.sd / 2, 0.045);
    const bh = (h - s.seatTop) * 0.86;
    cushion(k, 'fabric', s.cw - 0.03, bh, 0.15, x, s.seatTop - 0.01, -d / 2 + s.bd + 0.085, -0.15, 0, 0.06);
  }
  if (k.lod > 0) {
    const ps = Math.min(0.4, (h - s.seatTop) * 0.92);
    if (n >= 2) for (const side of [-1, 1]) cushion(k, 'accent', ps, ps, 0.12, side * (w / 2 - s.a - 0.24), s.seatTop - 0.01, -d / 2 + s.bd + 0.24, -0.3, side * -0.25, 0.05);
    else cushion(k, 'accent', Math.min(0.4, s.cw * 0.7), Math.min(0.26, ps * 0.7), 0.1, 0, s.seatTop - 0.01, -d / 2 + s.bd + 0.22, -0.25, 0, 0.04);
  }
}

function sofaPlan(p: Plan, n: number, h: number) {
  const { w, d } = p;
  const s = sofaDims(w, d, h, n);
  p.outline(0.04);
  for (let i = 0; i < n; i++) p.rect(-w / 2 + s.a + s.cw * (i + 0.5), -d / 2 + s.bd + s.sd / 2, s.cw - 0.012, s.sd, 0.035, 'body', 'thin');
  p.line(-w / 2 + s.a, -d / 2 + s.bd + 0.15, w / 2 - s.a, -d / 2 + s.bd + 0.15, 'dash');
  p.rect(0, -d / 2 + s.bd / 2, w, s.bd, 0.04);
  for (const side of [-1, 1]) p.rect(side * (w / 2 - s.a / 2), 0, s.a, d, 0.05);
}

/** L-shaped sectional: main run along the back, chaise return on the left coming forward. */
function sectionalDims(w: number, d: number, h: number) {
  const base = sofaDims(w, d, h, 3);
  const bd = Math.min(0.24, Math.min(w, d) * 0.12);
  const dm = Math.min(1.0, Math.max(0.82, d * 0.45));
  const rw = Math.min(1.0, Math.max(0.82, w * 0.36));
  const a = 0.2;
  const main0 = -w / 2 + rw, main1 = w / 2 - a;
  const m = Math.max(1, Math.round((main1 - main0) / 0.75));
  return { ...base, bd, dm, rw, a, main0, main1, m };
}

function sectional(k: Kit) {
  const { w, d, h } = k;
  const s = sectionalDims(w, d, h);
  const L: [number, number][] = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, -d / 2 + s.dm], [-w / 2 + s.rw, -d / 2 + s.dm], [-w / 2 + s.rw, d / 2], [-w / 2, d / 2]];
  const e = 0.07;
  const legAt: [number, number][] = [
    [-w / 2 + e, -d / 2 + e], [w / 2 - e, -d / 2 + e], [w / 2 - e, -d / 2 + s.dm - e],
    [-w / 2 + s.rw - e, -d / 2 + s.dm - e], [-w / 2 + s.rw - e, d / 2 - e], [-w / 2 + e, d / 2 - e],
  ];
  for (const [x, z] of legAt) k.rod('wood', [x, 0, z], [x, s.lh, z], 0.012, 0.02);
  const inset = L.map(([x, z]) => [x * 0.997, z * 0.997] as [number, number]);
  k.slab('fabric', inset, s.deck - s.lh, s.lh);
  k.rbox('fabric', w, h - s.lh, s.bd, 0, s.lh, -d / 2 + s.bd / 2, 0.05);
  k.rbox('fabric', s.bd, h - s.lh, d - s.bd + 0.02, -w / 2 + s.bd / 2, s.lh, (s.bd - 0.02) / 2, 0.05);
  k.rbox('fabric', s.a, s.armH - s.lh, s.dm, w / 2 - s.a / 2, s.lh, -d / 2 + s.dm / 2, 0.06);
  // seats: corner square, main seats, chaise
  const zMain = -d / 2 + s.bd + (s.dm - s.bd) / 2, dMain = s.dm - s.bd - 0.01;
  k.rbox('fabric', s.rw - s.bd - 0.012, s.ct, dMain, -w / 2 + s.bd + (s.rw - s.bd) / 2, s.deck, zMain, 0.045);
  const cw = (s.main1 - s.main0) / s.m;
  for (let i = 0; i < s.m; i++) k.rbox('fabric', cw - 0.012, s.ct, dMain, s.main0 + cw * (i + 0.5), s.deck, zMain, 0.045);
  const chaise = d / 2 - (-d / 2 + s.dm) - 0.02;
  k.rbox('fabric', s.rw - s.bd - 0.012, s.ct, chaise, -w / 2 + s.bd + (s.rw - s.bd) / 2, s.deck, -d / 2 + s.dm + 0.005 + chaise / 2, 0.045);
  // back cushions along the main back (incl. the corner) and along the left back
  const bh = (h - s.seatTop) * 0.86;
  const backs = [...Array(s.m + 1)].map((_, i) => (i === 0 ? [-w / 2 + s.bd + (s.rw - s.bd) / 2, s.rw - s.bd] : [s.main0 + cw * (i - 0.5), cw]));
  for (const [x, bw] of backs) cushion(k, 'fabric', bw - 0.03, bh, 0.15, x, s.seatTop - 0.01, -d / 2 + s.bd + 0.085, -0.15, 0, 0.06);
  const lz0 = -d / 2 + s.rw, lz1 = d / 2 - 0.35;
  if (lz1 - lz0 > 0.3) cushion(k, 'fabric', lz1 - lz0, bh, 0.15, -w / 2 + s.bd + 0.085, s.seatTop - 0.01, (lz0 + lz1) / 2, -0.15, Math.PI / 2, 0.06);
  if (k.lod > 0) {
    cushion(k, 'accent', 0.42, 0.42, 0.12, -w / 2 + s.bd + 0.32, s.seatTop - 0.01, -d / 2 + s.bd + 0.3, -0.3, 0.7, 0.05);
    cushion(k, 'accent', 0.4, 0.4, 0.12, w / 2 - s.a - 0.26, s.seatTop - 0.01, -d / 2 + s.bd + 0.24, -0.3, -0.25, 0.05);
  }
}

function sectionalPlan(p: Plan, h: number) {
  const { w, d } = p;
  const s = sectionalDims(w, d, h);
  p.poly([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, -d / 2 + s.dm], [-w / 2 + s.rw, -d / 2 + s.dm], [-w / 2 + s.rw, d / 2], [-w / 2, d / 2]]);
  const cw = (s.main1 - s.main0) / s.m;
  p.box(-w / 2 + s.bd, -d / 2 + s.bd, -w / 2 + s.rw, -d / 2 + s.dm, 0.03, 'body', 'thin');
  for (let i = 0; i < s.m; i++) p.box(s.main0 + cw * i, -d / 2 + s.bd, s.main0 + cw * (i + 1), -d / 2 + s.dm, 0.03, 'body', 'thin');
  p.box(-w / 2 + s.bd, -d / 2 + s.dm, -w / 2 + s.rw, d / 2, 0.03, 'body', 'thin');
  p.box(-w / 2, -d / 2, w / 2, -d / 2 + s.bd, 0.03);
  p.box(-w / 2, -d / 2, -w / 2 + s.bd, d / 2, 0.03);
  p.box(w / 2 - s.a, -d / 2, w / 2, -d / 2 + s.dm, 0.04);
}

// ------------------------------------------------------------------------------------------------ chairs
/** Mid-century lounge chair: two open wooden side frames, loose seat and back cushions. */
function loungeChair(k: Kit) {
  const { w, d, h } = k;
  const t = 0.04, armY = h * 0.72, seatY = h * 0.42;
  const zb = -d / 2, zf = d / 2;
  const outer: [number, number][] = [[zb + 0.03, 0], [zf - 0.08, 0], [zf - 0.02, armY - 0.035], [zf, armY], [zb + 0.14, armY], [zb, 0.05]];
  const hole: [number, number][] = [[zb + 0.1, 0.06], [zf - 0.13, 0.06], [zf - 0.08, armY - 0.06], [zb + 0.17, armY - 0.06], [zb + 0.07, 0.1]];
  for (const s of [-1, 1]) k.extrude('wood', shapeOf(outer, [hole]), t, 'zy', s * (w / 2 - t / 2));
  // rails under the seat
  k.box('wood', w - 2 * t, 0.05, 0.04, 0, seatY - 0.09, zf - 0.12);
  k.box('wood', w - 2 * t, 0.05, 0.04, 0, seatY - 0.06, zb + 0.18);
  k.rbox('fabric', w - 2 * t - 0.01, 0.11, d * 0.62, 0, seatY - 0.06, zf - 0.07 - d * 0.31, 0.04);
  cushion(k, 'fabric', w - 2 * t - 0.03, h - seatY - 0.02, 0.11, 0, seatY + 0.02, zb + 0.21, -0.34, 0, 0.045);
}

function loungePlan(p: Plan) {
  const { w, d } = p;
  p.outline(0.02, 'body', 'thin');
  for (const s of [-1, 1]) p.rect(s * (w / 2 - 0.02), 0, 0.04, d, 0, 'body', 'line');
  p.rect(0, d / 2 - 0.07 - d * 0.31, w - 0.09, d * 0.62, 0.03, 'body', 'line');
  p.rect(0, -d / 2 + 0.12, w - 0.1, 0.12, 0.03, 'body', 'thin');
}

// ------------------------------------------------------------------------------------------------ tables
function coffeeTable(k: Kit) {
  const { w, d, h } = k;
  const t = 0.04;
  k.rbox('wood', w, t, d, 0, h - t, 0, 0.012);
  legs4(k, 'wood', w, d, h - t, 0.07, 0.024);
  if (k.lod > 0) {
    k.box('wood', w - 0.13, 0.018, d - 0.13, 0, 0.11, 0);
    if (w > 0.8) {
      k.box('accent', 0.3, 0.03, 0.22, -w * 0.2, 0.128, 0);
      k.box('paper', 0.26, 0.025, 0.19, -w * 0.2, 0.158, 0.005);
    }
  }
}

function sideTable(k: Kit) {
  const { w, d, h } = k;
  const r = Math.min(w, d) / 2;
  k.lathe('metal', [[r * 0.55, 0], [r * 0.55, 0.012], [0.025, 0.03], [0.016, h * 0.55], [0.022, h - 0.04], [r * 0.3, h - 0.025]], 0, 0, 0, 32);
  k.cyl('wood', r, r, 0.025, 0, h - 0.025, 0, 40);
}

function mediaConsole(k: Kit) {
  const { w, d, h } = k;
  const lh = Math.min(0.14, h * 0.25), top = 0.025;
  sqLegs(k, 'metal', w, d, lh, 0.06, 0.025);
  k.box('wood', w, h - lh - top, d - 0.019, 0, lh, -0.0095);
  k.rbox('wood', w, top, d, 0, h - top, 0, 0.004);
  const n = Math.max(2, Math.round(w / 0.5));
  fronts(k, 'wood', -w / 2 + 0.01, lh + 0.01, w - 0.02, h - lh - top - 0.015, d / 2 - 0.019, n, 1, 'edge');
}

function mediaPlan(p: Plan) {
  p.outline(0.01);
  p.line(-p.w / 2, p.d / 2 - 0.02, p.w / 2, p.d / 2 - 0.02);
}

/** A wall TV: thin panel, screen face in the accent colour (solid in the blueprint). */
function tv(k: Kit) {
  const { w, d, h } = k;
  k.box('metal', w * 0.5, h * 0.5, d * 0.5, 0, h * 0.25, -d / 4);
  k.rbox('metal', w, h, d * 0.5 - 0.004, 0, 0, d / 4 - 0.002, 0.006);
  k.box('accent', w - 0.02, h - 0.03, 0.003, 0, 0.02, d / 2 - 0.0015);
}

function rug(k: Kit, round: boolean) {
  const { w, d, h } = k;
  const b = Math.min(0.16, Math.min(w, d) * 0.08), band = Math.min(0.05, Math.min(w, d) * 0.025);
  if (round) {
    k.slab('fabric', ellipsePts(w / 2, d / 2, k.seg(48)), h * 0.7);
    k.slab('accent', ellipsePts(w / 2 - b, d / 2 - b, k.seg(48)), h * 0.3, h * 0.7, [ellipsePts(w / 2 - b - band, d / 2 - b - band, k.seg(48))]);
  } else {
    k.box('fabric', w, h * 0.7, d);
    k.slab('accent', rrectPts(w - 2 * b, d - 2 * b, 0), h * 0.3, h * 0.7, [rrectPts(w - 2 * b - 2 * band, d - 2 * b - 2 * band, 0)]);
  }
}

function rugPlan(p: Plan, round: boolean) {
  const { w, d } = p;
  const b = Math.min(0.16, Math.min(w, d) * 0.08);
  if (round) {
    p.ellipse(0, 0, w / 2, d / 2, 'none', 'thin');
    p.ellipse(0, 0, w / 2 - b, d / 2 - b, 'none', 'dash');
  } else {
    p.rect(0, 0, w, d, 0, 'none', 'thin');
    p.rect(0, 0, w - 2 * b, d - 2 * b, 0, 'none', 'dash');
  }
}

function pouf(k: Kit) {
  const { w, d, h } = k;
  const r = Math.min(w, d) / 2;
  k.at({ s: [1, 1, d / w] }, () => {
    k.lathe('fabric', [[0.001, 0], [r * 0.88, 0], [r * 0.99, h * 0.12], [r, h * 0.5], [r * 0.99, h * 0.9], [r * 0.93, h]], 0, 0, 0, 40);
    k.lathe('fabric', [[r * 0.93, h], [0.001, h]], 0, 0, 0, 40, true);
    if (k.lod > 0) k.cyl('fabric', 0.03, 0.03, 0.004, 0, h - 0.002, 0, 16);
  });
}

function ottoman(k: Kit) {
  const { w, d, h } = k;
  const lh = 0.1;
  legs4(k, 'wood', w, d, lh, 0.05, 0.018);
  const top = Math.min(0.12, (h - lh) * 0.4);
  k.rbox('fabric', w - 0.02, h - lh - top + 0.01, d - 0.02, 0, lh, 0, 0.03);
  k.rbox('fabric', w, top, d, 0, h - top, 0, 0.045);
}

const LIVING_ROOMS = ['living', 'studio'] as const;

export const living = [
  def({
    id: 'sofa.3', name: 'Sofa, 3 seat', category: 'living', size: sz(84, 37, 33), min: { w: 1.6, d: 0.8, h: 0.7 }, max: { w: 3.2, d: 1.1, h: 0.95 },
    mount: 'floor', rooms: [...LIVING_ROOMS], clearance: { front: 0.46 }, finishKinds: ['fabric', 'leather'], follows: ['fabric'],
    tags: ['couch', 'seating', 'sofa'],
    draw: (k) => sofa(k, k.w > 2.6 ? 4 : 3),
    symbol: (p, it) => sofaPlan(p, it.size.w > 2.6 ? 4 : 3, it.size.h),
  }),
  def({
    id: 'sofa.loveseat', name: 'Loveseat', category: 'living', size: sz(62, 36, 33), min: { w: 1.2, d: 0.8 }, max: { w: 1.9, d: 1.05 },
    mount: 'floor', rooms: [...LIVING_ROOMS, 'bedroom'], clearance: { front: 0.46 }, finishKinds: ['fabric', 'leather'], follows: ['fabric'],
    tags: ['couch', 'seating', 'sofa', '2 seat'],
    draw: (k) => sofa(k, 2),
    symbol: (p, it) => sofaPlan(p, 2, it.size.h),
  }),
  def({
    id: 'sofa.sectional', name: 'Sectional sofa', category: 'living', size: sz(108, 84, 33), min: { w: 2.3, d: 1.7 }, max: { w: 3.8, d: 2.8 },
    mount: 'floor', rooms: [...LIVING_ROOMS], clearance: { front: 0.46 }, finishKinds: ['fabric', 'leather'], follows: ['fabric'],
    tags: ['couch', 'seating', 'L shape', 'chaise'],
    draw: sectional,
    symbol: (p, it) => sectionalPlan(p, it.size.h),
  }),
  def({
    id: 'chair.arm', name: 'Armchair', category: 'living', size: sz(34, 34, 32), min: { w: 0.7, d: 0.7 }, max: { w: 1.1, d: 1.0 },
    mount: 'floor', rooms: [...LIVING_ROOMS, 'bedroom', 'office'], clearance: { front: 0.46 }, finishKinds: ['fabric', 'leather'], follows: ['fabric'],
    tags: ['seating', 'club chair'],
    draw: (k) => sofa(k, 1),
    symbol: (p, it) => sofaPlan(p, 1, it.size.h),
  }),
  def({
    id: 'chair.lounge', name: 'Lounge chair', category: 'living', size: sz(28, 32, 30), min: { w: 0.62, d: 0.7 }, max: { w: 0.85, d: 0.95 },
    mount: 'floor', rooms: [...LIVING_ROOMS, 'bedroom'], clearance: { front: 0.46 }, finishKinds: ['wood', 'fabric'], follows: ['wood', 'fabric'],
    tags: ['seating', 'accent chair', 'mid century'],
    draw: loungeChair,
    symbol: loungePlan,
  }),
  def({
    id: 'table.coffee', name: 'Coffee table', category: 'living', size: sz(48, 24, 17), min: { w: 0.6, d: 0.45, h: 0.3 }, max: { w: 1.8, d: 1.0, h: 0.5 },
    mount: 'floor', rooms: [...LIVING_ROOMS], clearance: { side: 0.3 }, finishKinds: ['wood'], follows: ['wood'],
    tags: ['table', 'cocktail table'],
    draw: coffeeTable,
    symbol: (p) => {
      p.outline(0.025);
      p.rect(0, 0, p.w - 0.12, p.d - 0.12, 0.015, 'none', 'dash');
    },
  }),
  def({
    id: 'table.side', name: 'Side table', category: 'living', size: sz(20, 20, 22), min: { w: 0.35, d: 0.35, h: 0.45 }, max: { w: 0.7, d: 0.7, h: 0.7 },
    mount: 'floor', rooms: [...LIVING_ROOMS, 'bedroom'], finishKinds: ['wood', 'metal'], follows: ['wood'],
    tags: ['table', 'end table', 'round'],
    draw: sideTable,
    symbol: (p) => {
      p.ellipse(0, 0, p.w / 2, p.d / 2);
      p.ellipse(0, 0, p.w * 0.16, p.d * 0.16, 'none', 'dash');
    },
  }),
  def({
    id: 'media.console', name: 'Media console', category: 'living', size: sz(72, 18, 22), min: { w: 0.9, d: 0.35, h: 0.45 }, max: { w: 2.8, d: 0.55, h: 0.8 },
    mount: 'floor', rooms: [...LIVING_ROOMS, 'bedroom'], clearance: { front: 0.6 }, finishKinds: ['wood', 'cabinet'], follows: ['wood'],
    tags: ['tv unit', 'tv stand', 'credenza', 'storage'],
    draw: mediaConsole,
    symbol: mediaPlan,
  }),
  def({
    id: 'tv.65', name: 'TV, 65 in', category: 'living', size: { w: 1.45, d: 0.06, h: 0.84 }, min: { w: 0.8, h: 0.46 }, max: { w: 2.1, h: 1.2 },
    mount: 'wall', defaultElev: 1.0, rooms: [...LIVING_ROOMS, 'bedroom'], finishKinds: [], follows: [],
    tags: ['television', 'screen', 'media'],
    draw: tv,
    symbol: (p) => {
      p.outline(0, 'accent', 'line');
    },
  }),
  def({
    id: 'rug.rect', name: 'Area rug', category: 'living', size: { w: inch(96), d: inch(72), h: 0.01 }, min: { w: 0.9, d: 0.6 }, max: { w: 4.0, d: 3.6 },
    mount: 'floor', rooms: [...LIVING_ROOMS, 'bedroom', 'dining', 'office'], finishKinds: ['fabric'], follows: ['fabric'],
    tags: ['carpet', 'rug', '8x6'],
    draw: (k) => rug(k, false),
    symbol: (p) => rugPlan(p, false),
  }),
  def({
    id: 'rug.round', name: 'Round rug', category: 'living', size: { w: inch(72), d: inch(72), h: 0.01 }, min: { w: 0.9, d: 0.9 }, max: { w: 3.6, d: 3.6 },
    mount: 'floor', rooms: [...LIVING_ROOMS, 'bedroom', 'dining'], finishKinds: ['fabric'], follows: ['fabric'],
    tags: ['carpet', 'rug', 'circle'],
    draw: (k) => rug(k, true),
    symbol: (p) => rugPlan(p, true),
  }),
  def({
    id: 'ottoman', name: 'Ottoman', category: 'living', size: sz(36, 24, 17), min: { w: 0.5, d: 0.45 }, max: { w: 1.4, d: 1.0 },
    mount: 'floor', rooms: [...LIVING_ROOMS, 'bedroom'], finishKinds: ['fabric', 'leather'], follows: ['fabric'],
    tags: ['footstool', 'bench', 'tufted'],
    draw: ottoman,
    symbol: (p) => {
      p.outline(0.05);
      p.rect(0, 0, p.w - 0.08, p.d - 0.08, 0.04, 'none', 'thin');
    },
  }),
  def({
    id: 'pouf', name: 'Pouf', category: 'living', size: sz(20, 20, 16), min: { w: 0.35, d: 0.35 }, max: { w: 0.8, d: 0.8 },
    mount: 'floor', rooms: [...LIVING_ROOMS, 'bedroom'], finishKinds: ['fabric', 'leather'], follows: ['fabric'],
    tags: ['footstool', 'round', 'seat'],
    draw: pouf,
    symbol: (p) => {
      p.ellipse(0, 0, p.w / 2, p.d / 2);
      p.ellipse(0, 0, p.w * 0.12, p.d * 0.12, 'none', 'thin');
    },
  }),
  def({
    id: 'bookshelf.low', name: 'Low bookcase', category: 'living', size: sz(48, 13, 30), min: { w: 0.6, h: 0.5 }, max: { w: 2.4, h: 1.1 },
    mount: 'floor', rooms: [...LIVING_ROOMS, 'office', 'bedroom'], clearance: { front: 0.6 }, finishKinds: ['wood', 'cabinet'], follows: ['wood'],
    tags: ['shelves', 'books', 'storage'],
    draw: bookcase,
    symbol: (p) => {
      p.outline(0);
      const cols = Math.max(1, Math.round(p.w / 0.8));
      for (let c = 1; c < cols; c++) p.line(-p.w / 2 + (p.w / cols) * c, -p.d / 2, -p.w / 2 + (p.w / cols) * c, p.d / 2);
      p.line(-p.w / 2, -p.d / 2 + 0.012, p.w / 2, -p.d / 2 + 0.012);
    },
  }),
];
