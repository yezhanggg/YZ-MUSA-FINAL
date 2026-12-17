// Laundry: front-load washer and dryer, stacked pair, utility sink, water heater.
import { def, sz } from './define';
import { rrectPts, type Kit } from './kit';
import { faucet } from './kitchen';
import { knob } from './parts';

/** One front-loading machine of height hh standing at y0. */
function machine(k: Kit, dryer: boolean, y0: number, hh: number) {
  const { w, d } = k;
  const bodyD = d - 0.05, fz = -d / 2 + bodyD, kick = 0.07;
  k.box('body', w - 0.04, kick, bodyD - 0.03, 0, y0, -d / 2 + (bodyD - 0.03) / 2);
  k.rbox('body', w, hh - 0.004 - kick, bodyD, 0, y0 + kick, -d / 2 + bodyD / 2, 0.02);
  const ph = Math.min(0.13, hh * 0.14);
  k.box('body', w - 0.03, ph - 0.025, 0.008, 0, y0 + hh - ph + 0.005, fz + 0.004);
  if (!dryer) k.rbox('body', w * 0.26, ph - 0.045, 0.012, -w / 2 + 0.03 + w * 0.13, y0 + hh - ph + 0.015, fz + 0.006, 0.004);
  knob(k, w * 0.06, y0 + hh - ph / 2 - 0.005, fz + 0.006, 0.03);
  k.box('accent', 0.1, 0.028, 0.003, w * 0.3, y0 + hh - ph / 2 - 0.018, fz + 0.0075);
  const R = Math.min(w, hh - ph) * 0.29, cy = y0 + (hh - ph) * 0.5 + 0.01;
  k.ring('chrome', R, 0.024, 0, cy, fz + 0.024, 'z', 40);
  if (dryer) {
    k.disc('body', R, 0, cy, fz + 0.03, 'z', 40);
    k.ring('body', R * 0.7, 0.006, 0, cy, fz + 0.03, 'z', 32);
  } else k.disc('accent', R, 0, cy, fz + 0.03, 'z', 40);
  k.rbox('chrome', 0.03, 0.09, 0.025, R + 0.05, cy - 0.045, fz + 0.0125, 0.008);
}

function utilitySink(k: Kit) {
  const { w, d, h } = k;
  const top = h - 0.2, bh = 0.34;
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) k.cyl('metal', 0.016, 0.016, top - bh + 0.02, a * (w / 2 - 0.04), 0, b * (d / 2 - 0.04), 10);
  k.box('metal', w - 0.1, 0.02, 0.02, 0, 0.18, -d / 2 + 0.04);
  k.box('metal', w - 0.1, 0.02, 0.02, 0, 0.18, d / 2 - 0.04);
  const inner = rrectPts(w - 0.08, d - 0.1, 0.05, 4, 0, 0.01);
  k.slab('ceramic', rrectPts(w, d, 0.03, 4), bh, top - bh, [inner]);
  k.slab('ceramic', inner, 0.03, top - bh);
  k.disc('chrome', 0.03, 0, top - bh + 0.031, 0.05, 'y', 16);
  faucet(k, 0, top, -d / 2 + 0.035, 0.18, 0.2);
}

function waterHeater(k: Kit) {
  const { w, d, h } = k;
  const r = (Math.min(w, d) / 2) * 0.98, th = h - 0.12;
  k.lathe('body', [[r * 0.9, 0], [r, 0.04], [r, th - 0.06]], 0, 0, 0, 40);
  k.lathe('body', [[r, th - 0.06], [r * 0.9, th - 0.01], [r * 0.4, th], [0.001, th]], 0, 0, 0, 40, true);
  k.ring('body', r * 1.0, 0.008, 0, th - 0.06, 0, 'y', 40);
  k.disc('body', r * 0.9, 0, 0.001, 0, '-y', 32);
  for (const s of [-1, 1]) {
    k.cyl('metal', 0.016, 0.016, h - th, s * r * 0.45, th, 0, 10);
    k.cyl('metal', 0.024, 0.024, 0.04, s * r * 0.45, th + 0.01, 0, 10);
  }
  k.cyl('metal', 0.04, 0.04, 0.05, 0, th, -r * 0.4, 12);
  // T&P valve + discharge pipe down the side; burner/control box near the base
  const q = Math.SQRT1_2, pr = (r + 0.013) * q;
  k.at({ x: r * 0.95 * q, y: th - 0.2, z: r * 0.95 * q, ry: Math.PI / 4, rx: Math.PI / 2 }, () => k.cyl('metal', 0.018, 0.018, 0.035, 0, 0, 0, 10));
  k.rod('metal', [pr, th - 0.19, pr], [pr, 0.15, pr], 0.011, 0.011, 8);
  k.rbox('metal', 0.12, 0.12, 0.05, 0, 0.18, r - 0.005, 0.01);
}

export const laundry = [
  def({
    id: 'laundry.washer', name: 'Washer', category: 'laundry', size: sz(27, 31, 39), mount: 'floor', rooms: ['laundry', 'bath', 'kitchen', 'closet'],
    clearance: { front: 0.91 }, finishKinds: [], follows: ['body'], tags: ['washing machine', 'front load', 'appliance'],
    draw: (k) => machine(k, false, 0, k.h),
    symbol: (p) => {
      p.outline(0.02);
      p.line(-p.w / 2, p.d / 2 - 0.05, p.w / 2, p.d / 2 - 0.05);
      p.circle(0, 0, Math.min(p.w, p.d) * 0.3, 'none', 'thin');
    },
  }),
  def({
    id: 'laundry.dryer', name: 'Dryer', category: 'laundry', size: sz(27, 31, 39), mount: 'floor', rooms: ['laundry', 'bath', 'kitchen', 'closet'],
    clearance: { front: 0.91 }, finishKinds: [], follows: ['body'], tags: ['clothes dryer', 'appliance', 'vent'],
    draw: (k) => machine(k, true, 0, k.h),
    symbol: (p) => {
      p.outline(0.02);
      p.line(-p.w / 2, p.d / 2 - 0.05, p.w / 2, p.d / 2 - 0.05);
      p.circle(0, 0, Math.min(p.w, p.d) * 0.3, 'none', 'dash');
    },
  }),
  def({
    id: 'laundry.stack', name: 'Stacked washer-dryer', category: 'laundry', size: sz(27, 32, 77), mount: 'floor', rooms: ['laundry', 'bath', 'closet', 'kitchen', 'hall'],
    clearance: { front: 0.91 }, finishKinds: [], follows: ['body'], tags: ['washer', 'dryer', 'stackable', 'appliance', 'closet laundry'],
    draw: (k) => {
      machine(k, false, 0, k.h / 2);
      machine(k, true, k.h / 2, k.h / 2);
    },
    symbol: (p) => {
      p.outline(0.02);
      p.line(-p.w / 2, p.d / 2 - 0.05, p.w / 2, p.d / 2 - 0.05);
      p.cross(0, -0.025, p.w, p.d - 0.05, 'thin');
    },
  }),
  def({
    id: 'laundry.sink', name: 'Utility sink', category: 'laundry', size: { w: sz(24, 22, 34).w, d: sz(24, 22, 34).d, h: 1.06 }, min: { w: 0.5 }, max: { w: 1.0 },
    mount: 'floor', rooms: ['laundry', 'other'], clearance: { front: 0.76 }, finishKinds: [], follows: ['ceramic'], tags: ['laundry tub', 'slop sink', 'basin'],
    draw: utilitySink,
    symbol: (p) => {
      p.outline(0.03);
      p.rect(0, 0.01, p.w - 0.08, p.d - 0.1, 0.05, 'none', 'thin');
      p.circle(0, -p.d / 2 + 0.035, 0.022, 'body', 'thin');
    },
  }),
  def({
    id: 'laundry.heater', name: 'Water heater', category: 'laundry', size: sz(22, 22, 60), min: { h: 1.2 }, max: { h: 1.9 },
    mount: 'floor', rooms: ['laundry', 'closet', 'other'], clearance: { front: 0.76 }, finishKinds: [], follows: ['body'], tags: ['tank', 'hot water', 'utility', '40 gallon'],
    draw: waterHeater,
    symbol: (p) => {
      const r = (Math.min(p.w, p.d) / 2) * 0.98;
      p.circle(0, 0, r);
      p.circle(0, 0, r * 0.7, 'none', 'dash');
      p.circle(0, -r * 0.4, 0.04, 'body', 'thin');
    },
  }),
];
