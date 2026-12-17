// Kitchen: base / drawer / wall / tall cabinets, counter run, island, sink base, range, hood, fridges,
// dishwasher, microwave, espresso machine, counter + bar stools. US standard: counter 36 in, base depth 24 in +
// 1 in counter overhang, toe kick 4 x 3 in, wall cabinets 12-13 in deep hung at 54 in.
import type { Part } from '../contracts';
import { def, inch, sz } from './define';
import { rrectPts, shapeOf, type Kit } from './kit';
import { fronts, knob } from './parts';
import type { Plan } from './plan2d';

export const TOE = 0.1, TOE_IN = 0.075, CT = 0.032, OVER = 0.025, FT = 0.019;
const COUNTER = inch(36);
export type Bay = 'doors' | 'drawers' | 'sink' | 'blank';

/** Carcass + toe kick + fronts in its own frame: back at -d/2, front faces at +d/2, top at `top`. No counter. */
export function cabinets(k: Kit, w: number, d: number, top: number, bays: Bay[], part: Part = 'body') {
  const cd = d - FT;
  k.box(part, w - 0.006, TOE, cd - TOE_IN, 0, 0, -d / 2 + (cd - TOE_IN) / 2);
  k.box(part, w, top - TOE, cd, 0, TOE, -d / 2 + cd / 2);
  const bw = w / bays.length, fz = -d / 2 + cd, H = top - TOE - 0.003;
  bays.forEach((bay, i) => {
    const x0 = -w / 2 + bw * i;
    if (bay === 'drawers') fronts(k, part, x0, TOE, bw, H, fz, 1, 3, 'bar');
    else if (bay === 'blank') fronts(k, part, x0, TOE, bw, H, fz, 1, 1, 'none');
    else {
      const dh = Math.min(0.16, H * 0.2);
      fronts(k, part, x0, TOE + H - dh, bw, dh, fz, 1, 1, bay === 'sink' ? 'none' : 'bar');
      fronts(k, part, x0, TOE, bw, H - dh, fz, bw > 0.55 ? 2 : 1, 1, 'bar', { handleY: TOE + H - dh - 0.09, hingeRight: i % 2 === 1 });
    }
  });
}

const bayCount = (w: number) => Math.max(1, Math.round(w / 0.6));
const runBays = (w: number): Bay[] => Array.from({ length: bayCount(w) }, (_, i) => (i % 3 === 1 ? 'drawers' : 'doors'));

/** A base cabinet run with its counter on top (counter overhangs the fronts by 1 in). */
function baseRun(k: Kit, bays: Bay[]) {
  const { w, d, h } = k;
  k.at({ z: -OVER / 2 }, () => cabinets(k, w, d - OVER, h - CT, bays));
  k.rbox('stone', w, CT, d, 0, h - CT, 0, 0.004);
}

function runPlan(p: Plan, bays: number) {
  const { w, d } = p;
  p.outline(0);
  p.line(-w / 2, d / 2 - OVER, w / 2, d / 2 - OVER, 'dash');
  for (let i = 1; i < bays; i++) p.line(-w / 2 + (w / bays) * i, d / 2 - OVER - 0.08, -w / 2 + (w / bays) * i, d / 2 - OVER, 'thin');
}

// ------------------------------------------------------------------------------------------------ sink base
function sinkDims(w: number, d: number) {
  const bw = Math.min(0.8, w - 0.14), bd = Math.min(0.44, d - 0.17), zc = -0.01;
  return { bw, bd, zc };
}

function faucet(k: Kit, x: number, y: number, z: number, reach: number, rise: number) {
  k.cyl('chrome', 0.024, 0.027, 0.035, x, y, z, 20);
  k.tube('chrome', [[x, y + 0.03, z], [x, y + rise * 0.82, z], [x, y + rise, z + reach * 0.4], [x, y + rise * 0.9, z + reach * 0.85], [x, y + rise * 0.68, z + reach]], 0.011, 28, 8);
  k.rod('chrome', [x + 0.03, y + 0.06, z], [x + 0.07, y + 0.1, z + 0.01], 0.006, 0.006, 6);
}

function sinkBase(k: Kit) {
  const { w, d } = k;
  const s = sinkDims(w, d);
  k.at({ z: -OVER / 2 }, () => cabinets(k, w, d - OVER, COUNTER - CT, ['sink']));
  k.slab('stone', rrectPts(w, d, 0.004, 2), CT, COUNTER - CT, [rrectPts(s.bw, s.bd, 0.035, 4, 0, s.zc)]);
  const depth = 0.2, yb = COUNTER - CT - depth;
  k.slab('metal', rrectPts(s.bw + 0.02, s.bd + 0.02, 0.04, 4, 0, s.zc), depth, yb, [rrectPts(s.bw, s.bd, 0.035, 4, 0, s.zc)]);
  k.box('metal', s.bw, 0.006, s.bd, 0, yb, s.zc);
  k.disc('chrome', 0.035, 0, yb + 0.007, s.zc + 0.06, 'y', 20);
  faucet(k, 0, COUNTER, s.zc - s.bd / 2 - 0.055, 0.2, 0.33);
}

function sinkPlan(p: Plan) {
  const { w, d } = p;
  const s = sinkDims(w, d);
  p.outline(0);
  p.rect(0, s.zc, s.bw, s.bd, 0.04, 'body', 'line');
  p.rect(0, s.zc, s.bw - 0.05, s.bd - 0.05, 0.03, 'none', 'thin');
  p.circle(0, s.zc + 0.06, 0.025, 'none', 'thin');
  p.circle(0, s.zc - s.bd / 2 - 0.055, 0.025, 'body', 'thin');
  p.line(0, s.zc - s.bd / 2 - 0.055, 0, s.zc - s.bd / 2 + 0.12, 'thin');
}

// ------------------------------------------------------------------------------------------------ appliances
/** A vertical bar handle with two standoffs, from y0 to y1, on a face at z. */
function vbar(k: Kit, x: number, y0: number, y1: number, z: number, part: Part = 'chrome') {
  k.rbox(part, 0.02, y1 - y0, 0.02, x, y0, z + 0.035, 0.008);
  for (const y of [y0 + 0.04, y1 - 0.06]) k.box(part, 0.014, 0.02, 0.026, x, y, z + 0.013);
}
function hbar(k: Kit, x0: number, x1: number, y: number, z: number, part: Part = 'chrome') {
  k.rbox(part, x1 - x0, 0.02, 0.02, (x0 + x1) / 2, y - 0.01, z + 0.035, 0.008);
  for (const x of [x0 + 0.04, x1 - 0.04]) k.box(part, 0.02, 0.014, 0.026, x, y - 0.007, z + 0.013);
}

function rangeDims(w: number, d: number, h: number) {
  const top = Math.min(COUNTER, h - 0.03);
  const fz = d / 2 - 0.07; // front face of the body (door + handle stand proud of it)
  const bg = 0.05; // backguard depth
  return { top, fz, bg, burners: [[-w / 4, -0.02 - (d - bg) * 0.18], [w / 4, -0.02 - (d - bg) * 0.18], [-w / 4, (d - bg) * 0.2], [w / 4, (d - bg) * 0.2]] as const };
}

function range(k: Kit) {
  const { w, d, h } = k;
  const r = rangeDims(w, d, h);
  const bodyD = r.fz + d / 2;
  k.box('metal', w - 0.004, r.top - 0.012, bodyD, 0, 0, -d / 2 + bodyD / 2);
  const doorY = 0.16, doorH = (r.top - 0.012) * 0.56;
  k.rbox('metal', w - 0.02, doorH, 0.022, 0, doorY, r.fz + 0.011, 0.006);
  k.rbox('glass', w * 0.62, doorH * 0.42, 0.004, 0, doorY + doorH * 0.3, r.fz + 0.021, 0.01);
  hbar(k, -w * 0.4, w * 0.4, doorY + doorH - 0.045, r.fz + 0.022);
  k.rbox('metal', w - 0.02, doorY - 0.05, 0.02, 0, 0.035, r.fz + 0.01, 0.004);
  const cbY = doorY + doorH + 0.012, cbH = r.top - 0.012 - cbY;
  if (cbH > 0.03) for (let i = 0; i < 5; i++) knob(k, -w * 0.36 + (w * 0.72 * i) / 4, cbY + cbH / 2, r.fz, 0.017);
  // cooktop, cast-iron grates (accent: solid in the blueprint), burner caps, backguard
  k.box('metal', w, 0.012, d - 0.03, 0, r.top - 0.012, -0.015);
  const gd = d - 0.03 - r.bg - 0.02, gz = -d / 2 + r.bg + 0.01 + gd / 2 - 0.0;
  for (const g of [-1, 1]) {
    const xc = (g * w) / 4, gw = w / 2 - 0.025, t = 0.012, gh = 0.022;
    if (k.lod === 0) {
      k.box('accent', gw, gh, gd, xc, r.top, gz);
      continue;
    }
    k.box('accent', gw, gh, t, xc, r.top, gz - gd / 2 + t / 2);
    k.box('accent', gw, gh, t, xc, r.top, gz + gd / 2 - t / 2);
    k.box('accent', t, gh, gd, xc - gw / 2 + t / 2, r.top, gz);
    k.box('accent', t, gh, gd, xc + gw / 2 - t / 2, r.top, gz);
    k.box('accent', gw, gh, t, xc, r.top, gz);
    k.box('accent', t, gh, gd, xc, r.top, gz);
  }
  for (const [x, z] of r.burners) {
    k.cyl('metal', 0.045, 0.05, 0.012, x, r.top, z, 24);
    k.cyl('accent', 0.026, 0.026, 0.016, x, r.top + 0.006, z, 16);
  }
  k.box('metal', w, h - r.top, r.bg, 0, r.top, -d / 2 + r.bg / 2);
}

function rangePlan(p: Plan, h: number) {
  const { w, d } = p;
  const r = rangeDims(w, d, h);
  p.outline(0.01);
  p.box(-w / 2, -d / 2, w / 2, -d / 2 + r.bg, 0, 'body', 'line');
  for (const [x, z] of r.burners) {
    p.circle(x, z, Math.min(0.1, w * 0.13), 'none', 'thin');
    p.circle(x, z, 0.03, 'accent', 'thin');
  }
  for (let i = 0; i < 5; i++) p.circle(-w * 0.36 + (w * 0.72 * i) / 4, d / 2 - 0.035, 0.012, 'body', 'thin');
}

function hood(k: Kit) {
  const { w, d, h } = k;
  const ch = Math.min(0.32, h * 0.4), y0 = 0.006;
  const prof = shapeOf([[-d / 2, 0], [d / 2, 0], [d / 2, 0.06], [-d / 2 + Math.min(0.26, d * 0.55), ch - y0], [-d / 2, ch - y0]]);
  k.extrude('metal', prof, w, 'zy', 0, y0);
  const cw = Math.min(0.32, w * 0.42), cd = Math.min(0.26, d * 0.55);
  k.box('metal', cw, h - ch, cd, 0, ch, -d / 2 + cd / 2);
  // baffle filter + two lamps under the canopy
  k.box('accent', w - 0.06, y0, d - 0.1, 0, 0, -0.01);
  for (const s of [-1, 1]) k.box('light', 0.06, y0, 0.06, s * w * 0.36, 0, d * 0.3);
}

function fridge(k: Kit, french: boolean) {
  const { w, d, h } = k;
  const doorT = 0.05, hd = 0.05;
  const bodyD = d - doorT - hd, fz = -d / 2 + bodyD;
  k.box('metal', w - 0.01, h - 0.004, bodyD, 0, 0, -d / 2 + bodyD / 2);
  if (french) {
    const split = h * 0.36;
    for (const s of [-1, 1]) {
      k.rbox('metal', w / 2 - 0.004, h - split - 0.008, doorT, (s * w) / 4, split + 0.004, fz + doorT / 2, 0.01);
      vbar(k, s * 0.045, split + (h - split) * 0.22, split + (h - split) * 0.82, fz + doorT);
    }
    k.rbox('metal', w - 0.004, split - 0.07, doorT, 0, 0.065, fz + doorT / 2, 0.01);
    hbar(k, -w * 0.32, w * 0.32, split - 0.06, fz + doorT);
    if (k.lod > 0) k.rbox('accent', 0.09, 0.14, 0.004, -w / 4, split + (h - split) * 0.55, fz + doorT + 0.001, 0.008);
  } else {
    const split = h * 0.34;
    k.rbox('metal', w - 0.004, h - split - 0.008, doorT, 0, split + 0.004, fz + doorT / 2, 0.01);
    k.rbox('metal', w - 0.004, split - 0.07, doorT, 0, 0.065, fz + doorT / 2, 0.01);
    vbar(k, -w / 2 + 0.05, split + 0.1, split + 0.1 + (h - split) * 0.5, fz + doorT);
    vbar(k, -w / 2 + 0.05, split - 0.3, split - 0.06, fz + doorT);
  }
  k.box('accent', w - 0.06, 0.05, 0.004, 0, 0.008, fz + 0.002);
}

function fridgePlan(p: Plan, french: boolean) {
  const { w, d } = p;
  p.outline(0.01);
  const fz = d / 2 - 0.1;
  p.line(-w / 2, fz, w / 2, fz, 'line');
  if (french) p.line(0, fz, 0, fz + 0.05, 'line');
  p.cross(0, (-d / 2 + fz) / 2, w - 0.08, fz + d / 2 - 0.08, 'thin');
}

function dishwasher(k: Kit) {
  const { w, d, h } = k;
  const top = Math.min(COUNTER, h) - CT;
  const bodyD = d - OVER - 0.022;
  k.box('metal', w - 0.01, top - 0.08, bodyD, 0, 0.08, -d / 2 + bodyD / 2);
  k.box('metal', w - 0.01, 0.08, bodyD - 0.06, 0, 0, -d / 2 + (bodyD - 0.06) / 2);
  const fz = -d / 2 + bodyD;
  k.rbox('metal', w - 0.006, top - 0.085, 0.022, 0, 0.082, fz + 0.011, 0.004);
  k.box('accent', w - 0.02, 0.05, 0.003, 0, top - 0.06, fz + 0.022);
  hbar(k, -w * 0.32, w * 0.32, top - 0.1, fz + 0.022);
  k.rbox('stone', w, CT, d, 0, top, 0, 0.004);
}

function microwave(k: Kit) {
  const { w, d, h } = k;
  k.rbox('metal', w, h, d - 0.012, 0, 0, -0.006, 0.01);
  const dw = w * 0.72;
  k.rbox('metal', dw, h - 0.02, 0.012, -w / 2 + 0.01 + dw / 2, 0.01, d / 2 - 0.006, 0.004);
  k.rbox('accent', dw * 0.78, (h - 0.02) * 0.62, 0.002, -w / 2 + 0.01 + dw * 0.45, 0.01 + (h - 0.02) * 0.19, d / 2 + 0.0005, 0.008);
  const kx = w / 2 - (w - dw - 0.02) / 2 - 0.005;
  k.box('body', w - dw - 0.03, h - 0.03, 0.004, kx, 0.015, d / 2 - 0.004);
  if (k.lod > 0) for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) k.box('metal', 0.016, 0.012, 0.003, kx - 0.025 + c * 0.025, h * 0.25 + r * 0.03, d / 2 - 0.001);
}

/** Espresso machine: boxy body with an overhanging head, group head + portafilter, steam wand, drip tray, cup. */
function espresso(k: Kit) {
  const { w, d, h } = k;
  const zb = -d / 2, zf = d / 2;
  const headY = h * 0.55, bodyZ = zb + d * 0.58;
  k.extrude('metal', shapeOf([[zb, 0], [bodyZ, 0], [bodyZ, headY], [zf - 0.03, headY], [zf - 0.03, h - 0.018], [zb, h - 0.018]]), w, 'zy');
  k.rbox('metal', w - 0.01, 0.012, d - 0.05, 0, h - 0.018, -0.02, 0.004);
  if (k.lod > 0) for (let i = 0; i < 4; i++) k.box('chrome', w - 0.04, 0.006, 0.006, 0, h - 0.006, zb + 0.05 + i * 0.05);
  // drip tray + grate
  k.rbox('chrome', w * 0.86, 0.035, zf - bodyZ - 0.005, 0, 0, (bodyZ + zf) / 2, 0.006);
  // group head, portafilter (black handle = accent), cup
  const gz = (bodyZ + zf - 0.03) / 2;
  k.cyl('chrome', 0.04, 0.034, 0.04, 0, headY - 0.04, gz, 24);
  k.cyl('chrome', 0.034, 0.03, 0.028, 0, headY - 0.07, gz, 24);
  k.rod('accent', [0, headY - 0.058, gz + 0.03], [0, headY - 0.075, zf - 0.004], 0.012, 0.014, 10);
  k.lathe('ceramic', [[0.001, 0], [0.022, 0], [0.032, 0.05], [0.028, 0.05], [0.02, 0.006], [0.001, 0.006]], 0, 0.035, gz, 20, true);
  // steam wand + gauge
  k.tube('chrome', [[w / 2 - 0.035, headY, gz], [w / 2 - 0.035, headY - 0.08, gz + 0.02], [w / 2 - 0.03, headY - 0.17, gz + 0.04]], 0.005, 12, 6);
  k.ring('chrome', 0.03, 0.005, -w * 0.18, h * 0.8, zf - 0.03, 'z', 24);
  k.disc('accent', 0.026, -w * 0.18, h * 0.8, zf - 0.029, 'z', 20);
  for (let i = 0; i < 3; i++) k.rbox('chrome', 0.03, 0.018, 0.01, w * 0.08 + i * 0.045, h * 0.78, zf - 0.03, 0.004);
}

/** Counter / bar stool: round seat on four splayed legs with a foot ring. */
function stool(k: Kit) {
  const { w, d, h } = k;
  const r = Math.min(w, d) / 2;
  const st = 0.05;
  k.lathe('wood', [[0.001, h - st], [r * 0.92, h - st], [r, h - st * 0.55], [r * 0.97, h - 0.004], [r * 0.9, h], [0.001, h]], 0, 0, 0, 40, true);
  const R0 = r * 0.92, R1 = r * 0.46;
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    k.rod('metal', [Math.cos(a) * R0, 0, Math.sin(a) * R0], [Math.cos(a) * R1, h - st, Math.sin(a) * R1], 0.011, 0.012, 8);
  }
  const t = 0.34, fy = (h - st) * t;
  k.ring('metal', (R0 + (R1 - R0) * t) * 1.0, 0.009, 0, fy, 0, 'y', 32);
  k.cyl('metal', R1 + 0.02, R1 + 0.02, 0.015, 0, h - st - 0.015, 0, 24);
}

const KITCHEN = ['kitchen', 'studio'] as const;
const KCLEAR = { front: 1.07 };

export const kitchen = [
  def({
    id: 'kitchen.base', name: 'Base cabinet', category: 'kitchen', size: sz(24, 25, 36), min: { w: 0.23 }, max: { w: 1.22 },
    mount: 'floor', rooms: [...KITCHEN, 'laundry'], clearance: KCLEAR, finishKinds: ['cabinet', 'counter'], follows: ['body'],
    tags: ['cabinet', 'counter', 'lower'],
    draw: (k) => baseRun(k, ['doors']),
    symbol: (p) => runPlan(p, 1),
  }),
  def({
    id: 'kitchen.drawers', name: 'Drawer base', category: 'kitchen', size: sz(18, 25, 36), min: { w: 0.3 }, max: { w: 0.91 },
    mount: 'floor', rooms: [...KITCHEN], clearance: KCLEAR, finishKinds: ['cabinet', 'counter'], follows: ['body'],
    tags: ['cabinet', 'drawers', 'lower'],
    draw: (k) => baseRun(k, ['drawers']),
    symbol: (p) => runPlan(p, 1),
  }),
  def({
    id: 'kitchen.counter', name: 'Counter run', category: 'kitchen', size: sz(96, 25, 36), min: { w: 0.6 }, max: { w: 6.0 },
    mount: 'floor', rooms: [...KITCHEN, 'laundry'], clearance: KCLEAR, finishKinds: ['cabinet', 'counter'], follows: ['body'],
    tags: ['cabinets', 'counter', 'long counter', 'run', 'galley'],
    draw: (k) => baseRun(k, runBays(k.w)),
    symbol: (p) => runPlan(p, bayCount(p.w)),
  }),
  def({
    id: 'kitchen.wall', name: 'Wall cabinet', category: 'kitchen', size: sz(30, 13, 30), min: { w: 0.3, h: 0.3 }, max: { w: 1.22, h: 1.07 },
    mount: 'wall', defaultElev: inch(54), rooms: [...KITCHEN, 'laundry', 'bath'], finishKinds: ['cabinet'], follows: ['body'],
    tags: ['cabinet', 'upper'],
    draw: (k) => {
      const { w, d, h } = k;
      k.box('body', w, h, d - FT, 0, 0, -FT / 2);
      fronts(k, 'body', -w / 2, 0, w, h, d / 2 - FT, w > 0.6 ? 2 : 1, 1, 'bar', { handleY: 0.1 });
    },
    symbol: (p) => {
      p.outline(0, 'none', 'dash');
      p.cross(0, 0, p.w, p.d, 'dash');
    },
  }),
  def({
    id: 'kitchen.tall', name: 'Pantry cabinet', category: 'kitchen', size: sz(24, 24, 84), min: { w: 0.3, h: 1.8 }, max: { w: 1.22, h: 2.6 },
    mount: 'floor', rooms: [...KITCHEN, 'laundry'], clearance: KCLEAR, finishKinds: ['cabinet'], follows: ['body'],
    tags: ['cabinet', 'tall', 'pantry', 'storage'],
    draw: (k) => {
      const { w, d, h } = k;
      k.box('body', w - 0.006, TOE, d - FT - TOE_IN, 0, 0, -d / 2 + (d - FT - TOE_IN) / 2);
      k.box('body', w, h - TOE, d - FT, 0, TOE, -FT / 2);
      const n = w > 0.6 ? 2 : 1, low = Math.min(1.4, (h - TOE) * 0.62);
      fronts(k, 'body', -w / 2, TOE, w, low, d / 2 - FT, n, 1, 'bar', { handleY: TOE + low - 0.25 });
      fronts(k, 'body', -w / 2, TOE + low, w, h - TOE - low, d / 2 - FT, n, 1, 'bar', { handleY: TOE + low + 0.2 });
    },
    symbol: (p) => {
      p.outline(0);
      p.cross(0, -0.01, p.w, p.d - 0.02, 'thin');
    },
  }),
  def({
    id: 'kitchen.island', name: 'Kitchen island', category: 'kitchen', size: sz(72, 36, 36), min: { w: 1.0, d: 0.8 }, max: { w: 3.6, d: 1.4 },
    mount: 'floor', rooms: [...KITCHEN, 'dining'], clearance: { front: 0.91, back: 1.07, side: 0.91 }, finishKinds: ['cabinet', 'counter'], follows: ['body'],
    tags: ['island', 'counter', 'seating', 'waterfall'],
    draw: (k) => {
      const { w, d, h } = k;
      const seat = Math.min(0.32, d * 0.35), side = 0.04;
      const cd = d - seat - OVER, zc = -d / 2 + OVER + cd / 2;
      k.at({ ry: Math.PI, z: zc }, () => cabinets(k, w - 2 * side - 0.01, cd, h - CT, runBays(w - 2 * side)));
      k.box('stone', w, CT, d, 0, h - CT, 0);
      for (const s of [-1, 1]) k.box('stone', side, h - CT, d, s * (w / 2 - side / 2), 0, 0);
      // seating side: the cabinet back dressed with flat panels (shaker end panels)
      const back = -d / 2 + OVER + cd, np = Math.max(2, Math.round((w - 2 * side) / 0.6)), pw = (w - 2 * side - 0.01) / np;
      if (k.lod > 0) for (let i = 0; i < np; i++) k.box('body', pw - 0.1, h - CT - TOE - 0.16, 0.016, -w / 2 + side + 0.005 + pw * (i + 0.5), TOE + 0.08, back + 0.008);
    },
    symbol: (p) => {
      const seat = Math.min(0.32, p.d * 0.35);
      p.outline(0);
      p.line(-p.w / 2, p.d / 2 - seat, p.w / 2, p.d / 2 - seat, 'dash');
      p.line(-p.w / 2 + 0.04, -p.d / 2 + OVER, p.w / 2 - 0.04, -p.d / 2 + OVER, 'thin');
      p.line(-p.w / 2 + 0.04, -p.d / 2, -p.w / 2 + 0.04, p.d / 2, 'thin');
      p.line(p.w / 2 - 0.04, -p.d / 2, p.w / 2 - 0.04, p.d / 2, 'thin');
    },
  }),
  def({
    id: 'kitchen.sink', name: 'Sink base', category: 'kitchen', size: { w: inch(36), d: inch(25), h: 1.27 }, min: { w: 0.61 }, max: { w: 1.22 },
    mount: 'floor', rooms: [...KITCHEN, 'laundry'], clearance: KCLEAR, finishKinds: ['cabinet', 'counter'], follows: ['body'],
    tags: ['sink', 'faucet', 'basin', 'cabinet'],
    draw: sinkBase,
    symbol: sinkPlan,
  }),
  def({
    id: 'kitchen.range', name: 'Range, 30 in', category: 'kitchen', size: sz(30, 26, 38), min: { w: 0.6 }, max: { w: 1.22 },
    mount: 'floor', rooms: [...KITCHEN], clearance: KCLEAR, finishKinds: ['metal'], follows: ['metal'],
    tags: ['stove', 'oven', 'cooktop', 'appliance'],
    draw: range,
    symbol: (p, it) => rangePlan(p, it.size.h),
  }),
  def({
    id: 'kitchen.hood', name: 'Range hood', category: 'kitchen', size: sz(30, 20, 36), min: { w: 0.6, h: 0.4 }, max: { w: 1.22, h: 1.2 },
    mount: 'wall', defaultElev: inch(66), rooms: [...KITCHEN], finishKinds: ['metal'], follows: ['metal'],
    tags: ['hood', 'vent', 'chimney', 'appliance'],
    draw: hood,
    symbol: (p) => {
      p.outline(0, 'none', 'dash');
      p.cross(0, 0, p.w, p.d, 'dash');
    },
  }),
  def({
    id: 'kitchen.fridge', name: 'Fridge, French door', category: 'kitchen', size: sz(36, 31, 70), min: { w: 0.76, h: 1.6 }, max: { w: 1.0, h: 1.85 },
    mount: 'floor', rooms: [...KITCHEN], clearance: KCLEAR, finishKinds: ['metal'], follows: ['metal'],
    tags: ['refrigerator', 'fridge', 'freezer', 'appliance'],
    draw: (k) => fridge(k, true),
    symbol: (p) => fridgePlan(p, true),
  }),
  def({
    id: 'kitchen.fridge24', name: 'Fridge, 24 in', category: 'kitchen', size: sz(24, 28, 68), min: { h: 1.4 }, max: { h: 1.85 },
    mount: 'floor', rooms: [...KITCHEN], clearance: KCLEAR, finishKinds: ['metal'], follows: ['metal'],
    tags: ['refrigerator', 'fridge', 'compact', 'apartment', 'appliance'],
    draw: (k) => fridge(k, false),
    symbol: (p) => fridgePlan(p, false),
  }),
  def({
    id: 'kitchen.dishwasher', name: 'Dishwasher', category: 'kitchen', size: sz(24, 25, 36), mount: 'floor', rooms: [...KITCHEN],
    clearance: KCLEAR, finishKinds: ['metal', 'cabinet'], follows: ['metal'], tags: ['appliance', 'dw'],
    draw: dishwasher,
    symbol: (p) => {
      p.outline(0);
      p.line(-p.w / 2, p.d / 2 - OVER, p.w / 2, p.d / 2 - OVER, 'dash');
      p.line(-p.w * 0.3, p.d / 2 - 0.004, p.w * 0.3, p.d / 2 - 0.004, 'line');
    },
  }),
  def({
    id: 'kitchen.microwave', name: 'Microwave', category: 'kitchen', size: sz(20, 15, 12), mount: 'counter', rooms: [...KITCHEN],
    finishKinds: ['metal'], follows: ['metal'], tags: ['appliance', 'countertop'],
    draw: microwave,
    symbol: (p) => {
      p.outline(0.01);
      p.line(p.w * 0.22, -p.d / 2, p.w * 0.22, p.d / 2, 'thin');
    },
  }),
  def({
    id: 'kitchen.espresso', name: 'Espresso machine', category: 'kitchen', size: sz(12, 15, 15), mount: 'counter', rooms: [...KITCHEN],
    finishKinds: ['metal'], follows: ['metal'], tags: ['coffee', 'appliance', 'countertop', 'cafe'],
    draw: espresso,
    symbol: (p) => {
      p.outline(0.012);
      p.circle(0, p.d / 2 - p.d * 0.21, 0.035, 'body', 'thin');
      p.line(0, p.d / 2 - p.d * 0.21, 0, p.d / 2, 'line');
    },
  }),
  def({
    id: 'stool.counter', name: 'Counter stool', category: 'kitchen', size: sz(16, 16, 26), min: { h: 0.5 }, max: { h: 0.8 },
    mount: 'floor', rooms: [...KITCHEN, 'dining'], finishKinds: ['wood', 'metal'], follows: ['wood'], tags: ['stool', 'round seat', 'seating', 'island'],
    draw: stool,
    symbol: (p) => {
      p.ellipse(0, 0, p.w / 2, p.d / 2);
      p.ellipse(0, 0, p.w * 0.3, p.d * 0.3, 'none', 'thin');
    },
  }),
  def({
    id: 'stool.bar', name: 'Bar stool', category: 'kitchen', size: sz(16, 16, 30), min: { h: 0.6 }, max: { h: 0.86 },
    mount: 'floor', rooms: [...KITCHEN, 'dining'], finishKinds: ['wood', 'metal'], follows: ['wood'], tags: ['stool', 'round seat', 'seating', 'bar'],
    draw: stool,
    symbol: (p) => {
      p.ellipse(0, 0, p.w / 2, p.d / 2);
      p.ellipse(0, 0, p.w * 0.3, p.d * 0.3, 'none', 'thin');
    },
  }),
];

export { COUNTER, faucet };
