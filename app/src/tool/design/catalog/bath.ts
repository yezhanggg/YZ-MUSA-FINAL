// Bath: toilet, vanities (single / double), pedestal sink, shower, alcove + freestanding tubs, mirror, towel bar.
// US sizes: toilet 15 in from centre to a side wall and 21 in clear in front (IRC R307), tub 60 x 30, shower 36 x 36.
import { def, inch, sz } from './define';
import { ellipsePts, rrectPts, type Kit } from './kit';
import { cabinets, faucet } from './kitchen';
import type { Plan } from './plan2d';

// ------------------------------------------------------------------------------------------------ toilet
function toiletDims(w: number, d: number, h: number) {
  const seatY = Math.min(0.42, h * 0.53);
  const tankD = Math.min(0.2, d * 0.28);
  const Rz = (d - tankD + 0.05) / 2, Rx = (w / 2) * 0.9;
  return { seatY, tankD, Rz, Rx, zc: d / 2 - Rz };
}

function toilet(k: Kit) {
  const { w, d, h } = k;
  const t = toiletDims(w, d, h);
  const tankY = t.seatY + 0.02, tankW = w * 0.96;
  k.rbox('ceramic', tankW - 0.01, h - 0.03 - tankY, t.tankD, 0, tankY, -d / 2 + t.tankD / 2, 0.03);
  k.rbox('ceramic', tankW, 0.03, t.tankD + 0.012, 0, h - 0.03, -d / 2 + t.tankD / 2 + 0.003, 0.01);
  k.box('chrome', 0.05, 0.012, 0.03, -tankW / 2 + 0.07, h - 0.1, -d / 2 + t.tankD + 0.012);
  k.rbox('ceramic', w * 0.5, tankY, t.tankD + 0.08, 0, 0, -d / 2 + (t.tankD + 0.08) / 2, 0.04);
  k.at({ z: t.zc, s: [t.Rx, 1, t.Rz] }, () => {
    k.lathe('ceramic', [[0.5, 0], [0.56, 0.02], [0.5, 0.1], [0.55, 0.2], [0.8, t.seatY - 0.085], [1.0, t.seatY - 0.045]], 0, 0, 0, 40);
  });
  const outer = ellipsePts(t.Rx * 1.01, t.Rz * 1.01, k.seg(40), 0, t.zc);
  k.slab('ceramic', outer, 0.022, t.seatY - 0.045, [ellipsePts(t.Rx * 0.6, t.Rz * 0.62, k.seg(32), 0, t.zc + t.Rz * 0.08)]);
  k.slab('ceramic', ellipsePts(t.Rx * 0.98, t.Rz * 0.98, k.seg(40), 0, t.zc + 0.005), 0.02, t.seatY - 0.022);
  for (const s of [-1, 1]) k.box('chrome', 0.03, 0.02, 0.03, s * w * 0.18, t.seatY - 0.03, t.zc - t.Rz + 0.01);
}

function toiletPlan(p: Plan, h: number) {
  const { w, d } = p;
  const t = toiletDims(w, d, h);
  p.ellipse(0, t.zc, t.Rx * 1.01, t.Rz * 1.01);
  p.ellipse(0, t.zc + t.Rz * 0.08, t.Rx * 0.6, t.Rz * 0.62, 'none', 'thin');
  p.rect(0, -d / 2 + t.tankD / 2 + 0.003, w * 0.96, t.tankD + 0.012, 0.025);
}

// ------------------------------------------------------------------------------------------------ vanities
function vanityDims(w: number, d: number, h: number, nb: number) {
  const top = h - 0.22;
  const bw = Math.min(0.46, w / nb - 0.2), bd = Math.min(0.34, d - 0.21);
  const xs = nb === 1 ? [0] : [-w / 4, w / 4];
  return { top, bw, bd, xs, zc: 0.025 };
}

function basin(k: Kit, x: number, top: number, z: number, bw: number, bd: number) {
  k.at({ x, z, s: [bw / 2, 1, bd / 2] }, () => k.lathe('ceramic', [[1, top], [0.96, top - 0.05], [0.78, top - 0.12], [0.4, top - 0.16], [0.001, top - 0.165]], 0, 0, 0, 40));
  k.disc('chrome', 0.022, x, top - 0.163, z, 'y', 16);
}

function vanity(k: Kit, nb: number) {
  const { w, d, h } = k;
  const v = vanityDims(w, d, h, nb);
  const ct = 0.025;
  const bays = nb === 1 ? (['sink'] as const) : w > 1.3 ? (['sink', 'drawers', 'sink'] as const) : (['sink', 'sink'] as const);
  k.at({ z: -0.0125 }, () => cabinets(k, w, d - 0.025, v.top - ct, [...bays]));
  k.slab('stone', rrectPts(w, d, 0.004, 2), ct, v.top - ct, v.xs.map((x) => ellipsePts(v.bw / 2, v.bd / 2, k.seg(32), x, v.zc)));
  for (const x of v.xs) {
    basin(k, x, v.top - ct, v.zc, v.bw, v.bd);
    faucet(k, x, v.top, v.zc - v.bd / 2 - 0.045, 0.12, 0.2);
  }
}

function vanityPlan(p: Plan, h: number, nb: number) {
  const { w, d } = p;
  const v = vanityDims(w, d, h, nb);
  p.outline(0.005);
  for (const x of v.xs) {
    p.ellipse(x, v.zc, v.bw / 2, v.bd / 2, 'body', 'line');
    p.ellipse(x, v.zc, v.bw / 2 - 0.03, v.bd / 2 - 0.03, 'none', 'thin');
    p.circle(x, v.zc - v.bd / 2 - 0.045, 0.022, 'body', 'thin');
  }
}

function pedestalSink(k: Kit) {
  const { w, d, h } = k;
  const top = h - 0.2, bh = 0.17, bw = Math.min(0.4, w - 0.14), bd = Math.min(0.3, d - 0.15), zc = 0.02;
  k.lathe('ceramic', [[0.13, 0], [0.13, 0.02], [0.085, 0.08], [0.075, top - bh - 0.05], [0.12, top - bh]], 0, 0, -d / 2 + 0.17, 32, true);
  k.slab('ceramic', rrectPts(w, d, 0.07, 6, 0, 0), bh, top - bh, [ellipsePts(bw / 2, bd / 2, k.seg(32), 0, zc)]);
  basin(k, 0, top, zc, bw, bd);
  faucet(k, 0, top, zc - bd / 2 - 0.045, 0.12, 0.18);
}

// ------------------------------------------------------------------------------------------------ shower + tubs
function showerDims(w: number) {
  const post = 0.022, dw = Math.min(0.61, (w - 2 * post) * 0.6);
  return { post, dw };
}

function shower(k: Kit) {
  const { w, d, h } = k;
  const tray = 0.06, gt = 0.008;
  const { post, dw } = showerDims(w);
  k.rbox('ceramic', w, tray, d, 0, 0, 0, 0.008);
  k.disc('chrome', 0.045, 0, tray + 0.001, 0, 'y', 20);
  const gy = tray, gh = h - tray - post;
  const zf = d / 2 - post / 2, xr = w / 2 - post / 2;
  // glass: door + fixed panel on the front, one side panel
  const fixedW = w - 2 * post - dw - 0.01;
  k.box('glass', dw - 0.006, gh - 0.01, gt, -w / 2 + post + dw / 2, gy + 0.005, zf);
  k.box('glass', fixedW, gh, gt, w / 2 - post - fixedW / 2, gy, zf);
  k.box('glass', gt, gh, d - 2 * post, xr, gy, 0);
  // frame (metal): corner posts, top rails, door stile + handle
  for (const [x, z] of [[-w / 2 + post / 2, zf], [xr, zf], [xr, -d / 2 + post / 2]] as const) k.box('metal', post, h - tray, post, x, tray, z);
  k.box('metal', w, post, post, 0, h - post, zf);
  k.box('metal', post, post, d, xr, h - post, 0);
  k.box('metal', 0.012, gh, 0.016, -w / 2 + post + dw, gy, zf);
  for (const s of [-1, 1]) k.rbox('metal', 0.016, 0.3, 0.016, -w / 2 + post + dw - 0.06, 0.9, zf + s * 0.035, 0.006);
  k.box('metal', 0.012, 0.02, 0.06, -w / 2 + post + dw - 0.06, 1.0, zf);
  // shower head on an arm from the back wall, mixing valve
  const hx = -w * 0.1;
  k.tube('chrome', [[hx, h - 0.2, -d / 2 + 0.002], [hx, h - 0.17, -d / 2 + 0.1], [hx, h - 0.17, -d / 2 + 0.22]], 0.01, 12, 6);
  k.cyl('chrome', 0.1, 0.1, 0.015, hx, h - 0.2, -d / 2 + 0.24, 32);
  k.at({ x: hx, y: 1.15, z: -d / 2, rx: Math.PI / 2 }, () => {
    k.cyl('chrome', 0.075, 0.075, 0.012, 0, 0, 0, 28);
    k.cyl('chrome', 0.02, 0.025, 0.04, 0, 0.012, 0, 12);
  });
  k.box('chrome', 0.12, 0.016, 0.016, hx + 0.05, 1.15 - 0.008, -d / 2 + 0.045);
}

function showerPlan(p: Plan) {
  const { w, d } = p;
  const { post, dw } = showerDims(w);
  p.outline(0.005);
  p.rect(0, 0, w - 0.05, d - 0.05, 0.02, 'none', 'thin');
  p.cross(0, 0, w - 0.05, d - 0.05, 'thin');
  p.circle(0, 0, 0.045, 'body', 'thin');
  p.line(-w / 2, d / 2 - post / 2, w / 2, d / 2 - post / 2, 'line');
  p.line(w / 2 - post / 2, -d / 2, w / 2 - post / 2, d / 2, 'line');
  const hx = -w / 2 + post;
  p.line(hx, d / 2, hx, d / 2 + dw, 'line');
  p.arc(hx, d / 2, dw, 0, Math.PI / 2, 'dash');
}

function tubDims(w: number, d: number) {
  const iw = w - 0.17, id = d - 0.14;
  return { iw, id, r: Math.min(0.22, id / 2 - 0.01), cx: 0.02 };
}

function tub(k: Kit) {
  const { w, d, h } = k;
  const t = tubDims(w, d);
  const inner = rrectPts(t.iw, t.id, t.r, 6, t.cx, 0.0);
  k.slab('ceramic', rrectPts(w, d, 0.01, 2), h, 0, [inner]);
  k.slab('ceramic', inner, 0.08, 0);
  k.disc('chrome', 0.03, -w / 2 + 0.25, 0.081, 0, 'y', 20);
  k.tube('chrome', [[-w / 2 + 0.004, h + 0.12, 0], [-w / 2 + 0.08, h + 0.12, 0], [-w / 2 + 0.14, h + 0.085, 0]], 0.014, 12, 8);
  k.at({ x: -w / 2 + 0.002, y: h + 0.12, z: 0, rz: -Math.PI / 2 }, () => k.cyl('chrome', 0.03, 0.03, 0.02, 0, 0, 0, 16));
}

function freeTub(k: Kit) {
  const { w, d, h } = k;
  const cx = 0.1, rx = (w - 0.2) / 2, rz = d / 2;
  k.at({ x: cx, s: [rx, 1, rz] }, () => {
    k.lathe('ceramic', [[0.8, 0], [0.9, 0.05], [0.97, h * 0.45], [1.0, h]], 0, 0, 0, 48);
    k.lathe('ceramic', [[1.0, h], [0.93, h]], 0, 0, 0, 48);
    k.lathe('ceramic', [[0.93, h], [0.9, h * 0.45], [0.8, 0.13], [0.001, 0.12]], 0, 0, 0, 48);
    k.disc('ceramic', 0.8, 0, 0.0005, 0, '-y', 32);
  });
  const fx = -w / 2 + 0.04, top = h + 0.2;
  k.cyl('chrome', 0.04, 0.045, 0.012, fx, 0, 0, 20);
  k.tube('chrome', [[fx, 0.01, 0], [fx, top - 0.06, 0], [fx + 0.04, top, 0], [fx + 0.14, top - 0.04, 0], [fx + 0.18, top - 0.1, 0]], 0.014, 28, 8);
}

// ------------------------------------------------------------------------------------------------ wall pieces
function mirror(k: Kit) {
  const { w, d, h } = k;
  const f = 0.025;
  k.rbox('metal', w, h, d * 0.6, 0, 0, -d * 0.2, 0.006);
  k.box('chrome', w - 2 * f, h - 2 * f, 0.004, 0, f, d * 0.1 + 0.002); // mirror: reflective, not transparent
}

function towelBar(k: Kit) {
  const { w, d, h } = k;
  const barY = h - 0.025, bz = -d / 2 + 0.06;
  for (const s of [-1, 1]) {
    k.cyl('chrome', 0.022, 0.022, 0.01, s * (w / 2 - 0.03), barY - 0.022, -d / 2 + 0.0, 16);
    k.rod('chrome', [s * (w / 2 - 0.03), barY, -d / 2 + 0.005], [s * (w / 2 - 0.03), barY, bz], 0.009);
  }
  k.rod('chrome', [-w / 2 + 0.03, barY, bz], [w / 2 - 0.03, barY, bz], 0.009, 0.009, 12);
  const tw = w * 0.62;
  k.rbox('fabric', tw, h - 0.03, 0.012, -w * 0.05, 0, bz - 0.014, 0.005);
  k.rbox('fabric', tw, (h - 0.03) * 0.78, 0.012, -w * 0.05, (h - 0.03) * 0.22, bz + 0.014, 0.005);
  if (k.lod > 0) k.box('accent', tw, 0.03, 0.004, -w * 0.05, (h - 0.03) * 0.3, bz + 0.0215);
}

// ------------------------------------------------------------------------------------------------ accessible
/** Wall-hung lavatory (knee space under it, ADA/ANSI 117.1): a ceramic shelf + bowl on the wall, the rim 34 in up. */
function wallSink(k: Kit) {
  const { w, d, h } = k;
  const top = h - 0.2, bh = Math.min(0.06, top * 0.3);
  const bw = Math.min(0.4, w - 0.12), bd = Math.min(0.3, d - 0.14), zc = 0.03;
  k.slab('ceramic', rrectPts(w, d, 0.05, 6, 0, 0), bh, top - bh, [ellipsePts(bw / 2, bd / 2, k.seg(32), 0, zc)]);
  basin(k, 0, top, zc, bw, bd);
  k.box('ceramic', w * 0.6, top * 0.5, 0.04, 0, top * 0.35, -d / 2 + 0.02);
  faucet(k, 0, top, zc - bd / 2 - 0.045, 0.11, 0.17);
}

/** Curbless roll-in shower (60 x 36 in): a sloped tile floor flush with the room, a trench drain, a curtain rod,
 * a fold-down seat and a grab bar. No glass, no curb. */
function rollInShower(k: Kit) {
  const { w, d, h } = k;
  k.box('ceramic', w, 0.012, d, 0, 0, 0);
  k.box('chrome', w - 0.1, 0.004, 0.05, 0, 0.012, -d / 2 + 0.12);
  k.rod('chrome', [-w / 2, h - 0.08, d / 2 - 0.03], [w / 2, h - 0.08, d / 2 - 0.03], 0.012);
  k.box('fabric', w * 0.3, h - 0.35, 0.02, -w / 2 + w * 0.15, 0.25, d / 2 - 0.04);
  k.box('wood', 0.4, 0.04, 0.38, w / 2 - 0.22, 0.45, -d / 2 + 0.2);
  k.rod('chrome', [-w / 2 + 0.15, 0.85, -d / 2 + 0.05], [w / 2 - 0.5, 0.85, -d / 2 + 0.05], 0.016);
  const hx = -w * 0.15;
  k.tube('chrome', [[hx, h - 0.25, -d / 2 + 0.002], [hx, h - 0.22, -d / 2 + 0.1], [hx, h - 0.22, -d / 2 + 0.2]], 0.01, 12, 6);
  k.cyl('chrome', 0.1, 0.1, 0.015, hx, h - 0.25, -d / 2 + 0.22, 32);
}

export const bath = [
  def({
    id: 'bath.toilet', name: 'Toilet', category: 'bath', size: sz(19, 28, 31), mount: 'floor', rooms: ['bath'],
    clearance: { front: inch(21), side: inch(15) - inch(19) / 2 }, finishKinds: ['tile'], follows: ['ceramic'], tags: ['wc', 'water closet', 'commode'],
    draw: toilet,
    symbol: (p, it) => toiletPlan(p, it.size.h),
  }),
  def({
    id: 'bath.vanity', name: 'Vanity', category: 'bath', size: { w: inch(30), d: inch(22), h: 1.08 }, min: { w: 0.46 }, max: { w: 1.2 },
    mount: 'floor', rooms: ['bath'], clearance: { front: inch(21) }, finishKinds: ['cabinet', 'counter'], follows: ['body'], tags: ['sink', 'basin', 'cabinet', 'lavatory'],
    draw: (k) => vanity(k, 1),
    symbol: (p, it) => vanityPlan(p, it.size.h, 1),
  }),
  def({
    id: 'bath.vanity.double', name: 'Double vanity', category: 'bath', size: { w: inch(60), d: inch(22), h: 1.08 }, min: { w: 1.2 }, max: { w: 2.1 },
    mount: 'floor', rooms: ['bath'], clearance: { front: inch(21) }, finishKinds: ['cabinet', 'counter'], follows: ['body'], tags: ['sink', 'basin', 'cabinet', 'two sinks'],
    draw: (k) => vanity(k, 2),
    symbol: (p, it) => vanityPlan(p, it.size.h, 2),
  }),
  def({
    id: 'bath.pedestal', name: 'Pedestal sink', category: 'bath', size: { w: inch(22), d: inch(18), h: 1.06 }, min: { w: 0.45 }, max: { w: 0.7 },
    mount: 'floor', rooms: ['bath'], clearance: { front: inch(21) }, finishKinds: ['tile'], follows: ['ceramic'], tags: ['sink', 'basin', 'lavatory', 'powder room'],
    draw: pedestalSink,
    symbol: (p) => {
      p.rect(0, 0, p.w, p.d, 0.07);
      p.ellipse(0, 0.02, Math.min(0.4, p.w - 0.14) / 2, Math.min(0.3, p.d - 0.15) / 2, 'none', 'thin');
      p.circle(0, 0.02 - Math.min(0.3, p.d - 0.15) / 2 - 0.045, 0.02, 'body', 'thin');
    },
  }),
  def({
    id: 'bath.shower', name: 'Shower, glass', category: 'bath', size: sz(36, 36, 80), min: { w: 0.81, d: 0.81 }, max: { w: 1.83, d: 1.22 },
    mount: 'floor', rooms: ['bath'], clearance: { front: inch(24) }, finishKinds: ['tile', 'metal'], follows: ['ceramic'], tags: ['shower', 'stall', 'glass door'],
    draw: shower,
    symbol: showerPlan,
  }),
  def({
    id: 'bath.tub', name: 'Bathtub', category: 'bath', size: sz(60, 30, 20), min: { w: 1.37, d: 0.76 }, max: { w: 1.83, d: 0.91 },
    mount: 'floor', rooms: ['bath'], clearance: { front: inch(21) }, finishKinds: ['tile'], follows: ['ceramic'], tags: ['tub', 'alcove', 'bath'],
    bbox: (s) => ({ ...s, h: s.h + 0.15 }),
    draw: tub,
    symbol: (p) => {
      const t = tubDims(p.w, p.d);
      p.outline(0.01);
      p.rect(t.cx, 0, t.iw, t.id, t.r, 'body', 'thin');
      p.circle(-p.w / 2 + 0.25, 0, 0.03, 'none', 'thin');
    },
  }),
  def({
    id: 'bath.tub.free', name: 'Freestanding tub', category: 'bath', size: sz(66, 32, 24), min: { w: 1.4 }, max: { w: 1.9 },
    mount: 'floor', rooms: ['bath'], clearance: { front: inch(21), side: 0.15 }, finishKinds: ['tile'], follows: ['ceramic'], tags: ['tub', 'soaking', 'oval', 'bath'],
    bbox: (s) => ({ ...s, h: s.h + 0.214 }),
    draw: freeTub,
    symbol: (p) => {
      const rx = (p.w - 0.2) / 2;
      p.ellipse(0.1, 0, rx, p.d / 2);
      p.ellipse(0.1, 0, rx * 0.9, (p.d / 2) * 0.9, 'none', 'thin');
      p.circle(-p.w / 2 + 0.04, 0, 0.04, 'body', 'thin');
    },
  }),
  def({
    id: 'bath.mirror', name: 'Bath mirror', category: 'bath', size: { w: inch(24), d: 0.03, h: inch(32) }, min: { w: 0.4, h: 0.5 }, max: { w: 1.8, h: 1.2 },
    mount: 'wall', defaultElev: inch(40), rooms: ['bath', 'bedroom', 'hall'], finishKinds: ['metal'], follows: ['metal'], tags: ['mirror', 'medicine'],
    draw: mirror,
    symbol: (p) => {
      p.outline(0, 'glass', 'thin');
    },
  }),
  def({
    id: 'bath.towel', name: 'Towel bar', category: 'bath', size: { w: inch(24), d: 0.09, h: 0.5 }, min: { w: 0.4 }, max: { w: 0.9 },
    mount: 'wall', defaultElev: 0.85, rooms: ['bath', 'kitchen'], finishKinds: ['fabric'], follows: ['fabric'], tags: ['towel', 'rail', 'linen'],
    draw: towelBar,
    symbol: (p) => {
      p.line(-p.w / 2, -p.d / 2 + 0.06, p.w / 2, -p.d / 2 + 0.06, 'line');
      p.rect(-p.w * 0.05, -p.d / 2 + 0.06, p.w * 0.62, 0.04, 0.005, 'body', 'thin');
    },
  }),
  def({
    id: 'bath.sink.wall', name: 'Wall-hung sink', category: 'bath', size: { w: inch(20), d: inch(18), h: 0.4 }, min: { w: 0.4, d: 0.35, h: 0.38 }, max: { w: 0.7, d: 0.6, h: 0.45 },
    mount: 'wall', defaultElev: inch(34) - 0.2, rooms: ['bath'], clearance: { front: inch(30) }, finishKinds: ['tile'], follows: ['ceramic'],
    tags: ['sink', 'basin', 'lavatory', 'accessible', 'wall hung', 'ada'],
    draw: wallSink,
    symbol: (p) => {
      p.rect(0, 0, p.w, p.d, 0.05);
      p.ellipse(0, 0.03, Math.min(0.4, p.w - 0.12) / 2, Math.min(0.3, p.d - 0.14) / 2, 'none', 'thin');
    },
  }),
  def({
    id: 'bath.shower.rollin', name: 'Roll-in shower', category: 'bath', size: sz(60, 36, 80), min: { w: 1.5, d: 0.9 }, max: { w: 2.2, d: 1.6 },
    mount: 'floor', rooms: ['bath'], clearance: { front: inch(60) }, finishKinds: ['tile'], follows: ['ceramic'],
    tags: ['shower', 'roll-in', 'curbless', 'accessible', 'ada', 'wheelchair'],
    draw: rollInShower,
    symbol: (p) => {
      const { w, d } = p;
      p.rect(0, 0, w, d, 0, 'body', 'thin');
      p.line(-w / 2 + 0.05, -d / 2 + 0.12, w / 2 - 0.05, -d / 2 + 0.12, 'line');
      p.line(-w / 2, d / 2 - 0.03, w / 2, d / 2 - 0.03, 'line');
      p.rect(w / 2 - 0.22, -d / 2 + 0.2, 0.4, 0.38, 0, 'none', 'thin');
      p.circle(-w * 0.15, -d / 2 + 0.22, 0.05, 'body', 'thin');
    },
  }),
];
