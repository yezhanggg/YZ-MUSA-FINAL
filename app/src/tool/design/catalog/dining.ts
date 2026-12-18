// Dining: rectangular, round and small tables, dining chair, slatted bench, sideboard.
import { def, sz } from './define';
import type { Kit } from './kit';
import { fronts, legs4, sqLegs } from './parts';
import type { Plan } from './plan2d';

function diningTable(k: Kit) {
  const { w, d, h } = k;
  const t = 0.035, ap = 0.08, leg = 0.06, inset = 0.05;
  k.rbox('wood', w, t, d, 0, h - t, 0, 0.01);
  const ax = w - 2 * inset, az = d - 2 * inset;
  k.box('wood', ax - 2 * leg, ap, 0.022, 0, h - t - ap, -az / 2 + 0.011 + 0.01);
  k.box('wood', ax - 2 * leg, ap, 0.022, 0, h - t - ap, az / 2 - 0.011 - 0.01);
  k.box('wood', 0.022, ap, az - 2 * leg, -ax / 2 + 0.011 + 0.01, h - t - ap, 0);
  k.box('wood', 0.022, ap, az - 2 * leg, ax / 2 - 0.011 - 0.01, h - t - ap, 0);
  // slightly tapered square legs (4-sided rods)
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    const x = a * (w / 2 - inset - leg / 2), z = b * (d / 2 - inset - leg / 2);
    k.prism('wood', 4, (leg / 2) * Math.SQRT2, (leg / 2) * Math.SQRT2 * 0.7, h - t, x, 0, z);
  }
}

function roundTable(k: Kit) {
  const { w, d, h } = k;
  const r = Math.min(w, d) / 2, t = 0.035, b = Math.min(0.28, r * 0.55);
  k.lathe('wood', [[b, 0], [b, 0.025], [b * 0.55, 0.06], [0.07, 0.11], [0.06, h * 0.55], [0.075, h - t - 0.06], [r * 0.38, h - t - 0.02], [r * 0.38, h - t]], 0, 0, 0, 40, true);
  k.at({ s: [1, 1, d / w] }, () => k.cyl('wood', r, r, t, 0, h - t, 0, 56));
}

function chair(k: Kit) {
  const { w, d, h } = k;
  const sh = Math.min(0.47, h * 0.54), t = 0.034, st = 0.035;
  const zb0 = -d / 2 + t / 2 + 0.035, zb1 = -d / 2 + t / 2;
  const back = (y: number) => zb0 + (zb1 - zb0) * (y / h);
  for (const s of [-1, 1]) {
    const x = s * (w / 2 - t / 2 - 0.01);
    k.box('wood', t, sh - st, t, x, 0, d / 2 - t / 2 - 0.015);
    k.bar('wood', [x, 0, zb0], [x, h, zb1], t);
    k.box('wood', 0.02, 0.022, d - 0.1, x, 0.16, 0.0);
  }
  k.box('wood', w - 0.06, 0.022, 0.02, 0, 0.16, d / 2 - 0.04);
  k.rbox('wood', w, st, d - 0.02, 0, sh - st, 0.01, 0.008);
  if (k.lod > 0) k.rbox('fabric', w - 0.05, 0.022, d - 0.1, 0, sh, 0.03, 0.01);
  const railW = w - 2 * (t + 0.01);
  for (const [y, rh] of [[h - 0.13, 0.11], [sh + 0.17, 0.035]] as const) {
    k.at({ x: 0, y, z: back(y + rh / 2) + 0.006, rx: -0.04 }, () => k.rbox('wood', railW, rh, 0.022, 0, 0, 0, 0.008));
  }
}

function chairPlan(p: Plan) {
  const { w, d } = p;
  p.rect(0, 0.01, w, d - 0.02, 0.03, 'body', 'line');
  p.rect(0, -d / 2 + 0.035, w, 0.07, 0.02, 'body', 'line');
  p.rect(0, 0.03, w - 0.06, d - 0.14, 0.03, 'none', 'thin');
}

/** The slatted bench from the reference drawing: slats along the length on two leg frames. */
function slattedBench(k: Kit) {
  const { w, d, h } = k;
  const st = 0.03, gap = 0.012, n = Math.max(3, Math.round(d / 0.075));
  const sw = (d - (n - 1) * gap) / n;
  for (let i = 0; i < n; i++) k.rbox('wood', w, st, sw, 0, h - st, -d / 2 + sw / 2 + i * (sw + gap), 0.004);
  const fx = w / 2 - Math.min(0.12, w * 0.1), t = 0.04;
  for (const s of [-1, 1]) {
    const x = s * fx;
    for (const z of [-d / 2 + t / 2 + 0.015, d / 2 - t / 2 - 0.015]) k.box('wood', t, h - st, t, x, 0, z);
    k.box('wood', t, 0.05, d - 0.03, x, h - st - 0.05, 0);
    k.box('wood', t * 0.8, 0.035, d - 0.06, x, 0.07, 0);
  }
  if (k.lod > 0) k.box('wood', 2 * fx - t, 0.035, 0.03, 0, 0.12, 0);
}

function sideboard(k: Kit) {
  const { w, d, h } = k;
  const lh = Math.min(0.16, h * 0.2), top = 0.028;
  legs4(k, 'wood', w, d, lh, 0.05, 0.02);
  k.box('wood', w, h - lh - top, d - 0.019, 0, lh, -0.0095);
  k.rbox('wood', w + 0.012, top, d + 0.004, 0, h - top, 0, 0.005);
  const n = Math.max(2, Math.round(w / 0.45));
  fronts(k, 'wood', -w / 2 + 0.012, lh + 0.012, w - 0.024, h - lh - top - 0.024, d / 2 - 0.019, n, 1, 'bar', { handleY: h - top - 0.12 });
}

export const dining = [
  def({
    id: 'table.dining', name: 'Dining table', category: 'dining', size: sz(72, 36, 30), min: { w: 0.9, d: 0.75, h: 0.7 }, max: { w: 3.2, d: 1.2, h: 0.78 },
    mount: 'floor', rooms: ['dining', 'kitchen', 'studio'], clearance: { front: 0.91, back: 0.91, side: 0.91 }, finishKinds: ['wood'], follows: ['wood'],
    tags: ['table', '6 seat', 'rectangular'],
    draw: diningTable,
    symbol: (p) => {
      p.outline(0.02);
      p.rect(0, 0, p.w - 0.1, p.d - 0.1, 0.015, 'none', 'dash');
    },
  }),
  def({
    id: 'table.round', name: 'Round dining table', category: 'dining', size: sz(42, 42, 30), min: { w: 0.7, d: 0.7 }, max: { w: 1.6, d: 1.6 },
    mount: 'floor', rooms: ['dining', 'kitchen', 'studio'], clearance: { front: 0.91, back: 0.91, side: 0.91 }, finishKinds: ['wood'], follows: ['wood'],
    tags: ['table', 'pedestal', '4 seat', 'circle'],
    draw: roundTable,
    symbol: (p) => {
      p.ellipse(0, 0, p.w / 2, p.d / 2);
      p.ellipse(0, 0, Math.min(0.28, p.w * 0.27), Math.min(0.28, p.d * 0.27), 'none', 'dash');
    },
  }),
  def({
    id: 'table.bistro', name: 'Bistro table', category: 'dining', size: sz(30, 30, 30), min: { w: 0.6, d: 0.6 }, max: { w: 1.0, d: 1.0 },
    mount: 'floor', rooms: ['dining', 'kitchen', 'studio', 'living'], clearance: { front: 0.76, side: 0.76 }, finishKinds: ['wood'], follows: ['wood'],
    tags: ['table', '2 seat', 'small', 'square'],
    draw: (k) => {
      const { w, d, h } = k;
      k.rbox('wood', w, 0.03, d, 0, h - 0.03, 0, 0.008);
      sqLegs(k, 'metal', w, d, h - 0.03, 0.03, 0.03);
      k.box('metal', w - 0.12, 0.025, 0.02, 0, h - 0.1, -d / 2 + 0.045);
      k.box('metal', w - 0.12, 0.025, 0.02, 0, h - 0.1, d / 2 - 0.045);
    },
    symbol: (p) => {
      p.outline(0.015);
    },
  }),
  def({
    id: 'chair.dining', name: 'Dining chair', category: 'dining', size: sz(18, 21, 33), min: { w: 0.4, d: 0.45 }, max: { w: 0.6, d: 0.62 },
    mount: 'floor', rooms: ['dining', 'kitchen', 'office', 'studio'], clearance: { back: 0.46 }, finishKinds: ['wood', 'fabric'], follows: ['wood'],
    tags: ['chair', 'seating', 'side chair'],
    draw: chair,
    symbol: chairPlan,
  }),
  def({
    id: 'bench.slatted', name: 'Slatted bench', category: 'dining', size: sz(60, 15, 18), min: { w: 0.6, d: 0.3 }, max: { w: 2.6, d: 0.5 },
    mount: 'floor', rooms: ['dining', 'hall', 'living', 'studio', 'bath'], finishKinds: ['wood'], follows: ['wood'],
    tags: ['bench', 'slats', 'seating', 'entry'],
    draw: slattedBench,
    symbol: (p) => {
      p.outline(0.005);
      const n = Math.max(3, Math.round(p.d / 0.075)), gap = 0.012, sw = (p.d - (n - 1) * gap) / n;
      for (let i = 1; i < n; i++) p.line(-p.w / 2, -p.d / 2 + i * (sw + gap) - gap / 2, p.w / 2, -p.d / 2 + i * (sw + gap) - gap / 2, 'thin');
    },
  }),
  def({
    id: 'sideboard', name: 'Sideboard', category: 'dining', size: sz(60, 18, 32), min: { w: 0.9, d: 0.35, h: 0.7 }, max: { w: 2.4, d: 0.55, h: 0.95 },
    mount: 'floor', rooms: ['dining', 'living', 'hall', 'studio'], clearance: { front: 0.76 }, finishKinds: ['wood', 'cabinet'], follows: ['wood'],
    tags: ['buffet', 'credenza', 'storage', 'cabinet'],
    draw: sideboard,
    symbol: (p) => {
      p.outline(0.01);
      p.line(-p.w / 2 + 0.01, p.d / 2 - 0.025, p.w / 2 - 0.01, p.d / 2 - 0.025);
    },
  }),
];
