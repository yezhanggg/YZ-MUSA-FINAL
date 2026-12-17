// Lighting + climate: paper lantern, dome and linear pendants, floor / arc / table lamps, sconce, flush mount,
// ceiling fan, ductless mini-split. Ceiling pieces are modelled from their lowest point (y = 0) up to the ceiling
// fixing at y = h (so elev = ceiling height - h).
import { def, sz } from './define';
import * as THREE from 'three';
import type { Kit, P2 } from './kit';
import { shade } from './parts';
import type { Plan } from './plan2d';

/** A thin closed dome shade (outer surface, rim, inner surface), rim radius R at y, height H. */
function dome(k: Kit, R: number, H: number, y: number, x = 0, t = 0.004) {
  const prof = (s: number): P2[] => [[R * s, 0], [R * 0.97 * s, H * 0.18], [R * 0.82 * s, H * 0.52], [R * 0.5 * s, H * 0.86], [0.03, H]];
  k.lathe('metal', prof(1), x, y, 0, 40);
  k.lathe('metal', [[R, 0], [R - t, 0]], x, y, 0, 40, true);
  k.lathe('metal', prof((R - t) / R).reverse(), x, y - t * 0.5, 0, 40);
}

function canopy(k: Kit, h: number, r = 0.06) {
  k.cyl('metal', r, r * 0.9, 0.025, 0, h - 0.025, 0, 24);
}

function lantern(k: Kit) {
  const { w, d, h } = k;
  const R = Math.min(w, d) / 2, cy = R * 0.98;
  // Close up (lod 2) the paper bands bulge a little between wire ribs: each rib is a crease (a clean line in the
  // drawing). At overview zoom those creases are a millimetre or two of normal change and the line pass breaks them
  // into dots, so lower lods draw one smooth paper globe instead.
  if (k.lod < 2) {
    const pts: P2[] = [];
    const n = 16;
    for (let j = 0; j <= n; j++) {
      const lat = -Math.PI / 2 + (j * Math.PI) / n;
      pts.push([Math.max(0.001, Math.cos(lat) * R * 0.97), cy + Math.sin(lat) * R * 0.98]);
    }
    k.lathe('paper', pts, 0, 0, 0, 40);
  }
  const bands = k.lod < 2 ? 0 : 8, sub = 4;
  for (let i = 0; i < bands; i++) {
    const pts: P2[] = [];
    for (let j = 0; j <= sub; j++) {
      const t = j / sub, lat = -Math.PI / 2 + ((i + t) * Math.PI) / bands;
      const bulge = i === 0 || i === bands - 1 ? 1 : 1 + 0.085 * Math.sin(Math.PI * t);
      pts.push([Math.max(0.001, Math.cos(lat) * R * bulge * 0.94), cy + Math.sin(lat) * R * 0.98]);
    }
    k.lathe('paper', pts, 0, 0, 0, 40);
  }
  const top = cy * 2;
  // Cap, cord and ceiling canopy are one body of revolution, so the cord's outline runs unbroken from the globe to the
  // ceiling. At overview zoom (lod 0/1, the lifted callout copy) a 1 cm cord fell under the line pass and the canopy
  // drew as a detached dot over the globe: the cord is thicker there.
  const cap = R * 0.16, cr = k.lod < 2 ? 0.012 : 0.005, cb = h - 0.025;
  if (cb > top + 0.004) {
    k.lathe('metal', [[0.001, top - 0.01], [cap, top - 0.01], [cap, top + 0.002], [cr, top + 0.002], [cr, cb], [0.054, cb], [0.06, h], [0.001, h]], 0, 0, 0, 20, true);
  } else {
    k.cyl('metal', cap, cap, 0.012, 0, top - 0.01, 0, 20);
    canopy(k, h);
  }
}

function domePendant(k: Kit) {
  const { w, d, h } = k;
  const R = Math.min(w, d) / 2, H = Math.min(R * 0.9, h * 0.4);
  dome(k, R, H, 0.0);
  const br = Math.min(0.045, R * 0.3);
  k.ball('light', br, br * 1.1, br, 0, Math.max(H * 0.35, br * 1.1), 0, 16);
  k.cyl('metal', 0.005, 0.005, h - H - 0.02, 0, H, 0, 6);
  canopy(k, h);
}

function linearPendant(k: Kit) {
  const { w, d, h } = k;
  const bh = 0.06, bd = Math.min(0.08, d);
  k.rbox('metal', w, bh, bd, 0, 0.006, 0, 0.01);
  k.box('light', w - 0.03, 0.006, bd - 0.03, 0, 0, 0);
  for (const s of [-1, 1]) {
    const x = s * (w / 2 - 0.12);
    k.cyl('metal', 0.004, 0.004, h - bh - 0.03, x, bh + 0.006, 0, 6);
    k.cyl('metal', 0.045, 0.04, 0.02, x, h - 0.02, 0, 20);
  }
}

function floorLamp(k: Kit) {
  const { w, d, h } = k;
  const r = Math.min(w, d) / 2, sh = Math.min(0.36, h * 0.24);
  k.cyl('metal', r * 0.6, r * 0.62, 0.025, 0, 0, 0, 32);
  k.rod('metal', [0, 0.02, 0], [0, h - sh * 0.4, 0], 0.011, 0.011, 10);
  shade(k, 'paper', r, r * 0.92, sh, 0, h - sh, 0, 0.004, 40);
  if (k.lod > 0) {
    k.disc('light', r * 0.9, 0, h - sh + 0.002, 0, '-y', 32);
    k.ring('metal', r * 0.92, 0.003, 0, h - 0.002, 0, 'y', 40);
  }
}

function arcLamp(k: Kit) {
  const { w, d, h } = k;
  const br = Math.min(0.17, d / 2), bx = -w / 2 + br;
  const R = Math.min(0.2, d / 2), sx = w / 2 - R, sh = R * 0.85;
  k.cyl('stone', br, br, 0.07, bx, 0, 0, 32);
  const top = h - sh - 0.16 + sh; // top of the shade
  k.tube('metal', [[bx, 0.07, 0], [bx + 0.03, h * 0.55, 0], [bx + (sx - bx) * 0.3, h - 0.045, 0], [bx + (sx - bx) * 0.75, h - 0.07, 0], [sx - 0.04, top + 0.03, 0], [sx, top - 0.01, 0]], 0.012, 48, 8);
  dome(k, R, sh, h - sh - 0.16, sx);
  k.ball('light', 0.04, 0.045, 0.04, sx, h - sh - 0.12, 0, 12);
}

function tableLamp(k: Kit) {
  const { w, d, h } = k;
  const r = Math.min(w, d) / 2, bh = h * 0.5, sh = h * 0.42;
  k.lathe('ceramic', [[0.001, 0], [r * 0.32, 0], [r * 0.4, bh * 0.08], [r * 0.5, bh * 0.45], [r * 0.38, bh * 0.85], [r * 0.12, bh * 0.94], [0.012, bh]], 0, 0, 0, 32);
  k.rod('metal', [0, bh, 0], [0, h - sh * 0.3, 0], 0.006, 0.006, 8);
  shade(k, 'paper', r, r * 0.72, sh, 0, h - sh, 0, 0.003, 36);
}

function sconce(k: Kit) {
  const { w, d, h } = k;
  const r = Math.min(w / 2, 0.08), sh = Math.min(h * 0.5, 0.16);
  k.rbox('metal', 0.08, Math.min(0.16, h * 0.55), 0.015, 0, 0, -d / 2 + 0.0075, 0.006);
  k.tube('metal', [[0, h * 0.25, -d / 2 + 0.01], [0, h * 0.25, -d / 2 + 0.06], [0, h - sh + 0.01, d / 2 - r - 0.01]], 0.007, 16, 6);
  shade(k, 'paper', r, r * 0.8, sh, 0, h - sh, d / 2 - r, 0.003, 32);
  k.ball('light', 0.025, 0.03, 0.025, 0, h - sh + 0.02, d / 2 - r, 10);
}

function flushMount(k: Kit) {
  const { w, d, h } = k;
  const r = Math.min(w, d) / 2;
  k.lathe('paper', [[0.001, 0], [r * 0.55, 0.005], [r * 0.85, h * 0.35], [r, h * 0.78]], 0, 0, 0, 40);
  k.cyl('metal', r, r, h * 0.22, 0, h * 0.78, 0, 40);
}

function ceilingFan(k: Kit) {
  const { w, d, h } = k;
  const R = Math.min(w, d) / 2, hub = 0.13;
  const motorY = Math.min(0.2, h * 0.45);
  k.lathe('paper', [[0.001, 0], [0.08, 0.012], [0.1, 0.05], [0.1, 0.06]], 0, 0, 0, 28);
  k.lathe('metal', [[0.1, 0.06], [0.13, 0.08], [0.13, motorY - 0.02], [0.09, motorY + 0.01], [0.03, motorY + 0.03]], 0, 0, 0, 32, true);
  k.cyl('metal', 0.014, 0.014, h - motorY - 0.06, 0, motorY + 0.03, 0, 10);
  k.lathe('metal', [[0.02, h - 0.07], [0.075, h - 0.03], [0.075, h]], 0, 0, 0, 24, true);
  const L = R - hub - 0.005;
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5 + Math.PI / 10;
    k.at({ ry: a, y: motorY - 0.045 }, () => {
      k.box('metal', 0.12, 0.012, 0.04, hub, 0, 0);
      k.at({ x: hub + 0.02 + L / 2, rx: 0.16 }, () => k.rbox('wood', L, 0.008, 0.13, 0, -0.004, 0, 0.003));
    });
  }
}

function miniSplit(k: Kit) {
  const { w, d, h } = k;
  const s = new THREE.Shape();
  s.moveTo(-d / 2, 0.035);
  s.lineTo(-d / 2, h);
  s.lineTo(d / 2 - 0.07, h);
  s.quadraticCurveTo(d / 2, h, d / 2, h - 0.07);
  s.lineTo(d / 2, h * 0.38);
  s.quadraticCurveTo(d / 2, 0.012, d / 2 - 0.09, 0.0);
  s.lineTo(-d / 2 + 0.05, 0);
  s.lineTo(-d / 2, 0.035);
  k.extrude('body', s, w, 'zy');
  k.at({ y: 0.018, z: d / 2 - 0.085, rx: 0.45 }, () => k.rbox('body', w - 0.1, 0.008, 0.075, 0, 0, 0, 0.003));
  k.box('accent', w - 0.1, 0.004, 0.05, 0, 0.004, d / 2 - 0.13);
  if (k.lod > 0) {
    k.box('light', 0.04, 0.008, 0.003, w * 0.32, h * 0.42, d / 2 + 0.0005);
    if (k.lod === 2) for (let i = 0; i < 4; i++) k.box('body', w - 0.1, 0.004, 0.01, 0, h - 0.002, -d / 2 + 0.035 + i * 0.026);
  }
}

const pendantPlan = (p: Plan) => {
  p.ellipse(0, 0, p.w / 2, p.d / 2, 'none', 'dash');
  p.circle(0, 0, Math.min(0.03, p.w * 0.08), 'accent', 'thin');
};

const ALL_ROOMS = ['living', 'kitchen', 'dining', 'bedroom', 'office', 'studio', 'hall'] as const;

export const lighting = [
  def({
    id: 'light.lantern', name: 'Paper lantern pendant', category: 'lighting', size: { w: 0.46, d: 0.46, h: 0.9 }, min: { w: 0.3, d: 0.3, h: 0.5 }, max: { w: 0.9, d: 0.9, h: 1.6 },
    mount: 'ceiling', rooms: [...ALL_ROOMS], finishKinds: [], follows: ['paper'], tags: ['pendant', 'globe', 'rice paper', 'noguchi', 'ceiling light'],
    draw: lantern,
    symbol: pendantPlan,
  }),
  def({
    id: 'light.dome', name: 'Dome pendant', category: 'lighting', size: { w: 0.41, d: 0.41, h: 0.8 }, min: { w: 0.25, d: 0.25, h: 0.4 }, max: { w: 0.7, d: 0.7, h: 1.5 },
    mount: 'ceiling', rooms: ['kitchen', 'dining', 'living', 'studio'], finishKinds: ['metal'], follows: ['metal'], tags: ['pendant', 'island light', 'ceiling light'],
    draw: domePendant,
    symbol: pendantPlan,
  }),
  def({
    id: 'light.linear', name: 'Linear pendant', category: 'lighting', size: { w: 1.22, d: 0.1, h: 0.8 }, min: { w: 0.6, h: 0.3 }, max: { w: 2.4, h: 1.5 },
    mount: 'ceiling', rooms: ['kitchen', 'dining', 'office', 'studio'], finishKinds: ['metal'], follows: ['metal'], tags: ['pendant', 'bar light', 'island', 'ceiling light'],
    draw: linearPendant,
    symbol: (p) => {
      p.outline(0.01, 'none', 'dash');
      for (const s of [-1, 1]) p.circle(s * (p.w / 2 - 0.12), 0, 0.02, 'accent', 'thin');
    },
  }),
  def({
    id: 'light.floor', name: 'Floor lamp', category: 'lighting', size: sz(18, 18, 62), min: { h: 1.2 }, max: { h: 1.9 },
    mount: 'floor', rooms: [...ALL_ROOMS], finishKinds: ['metal'], follows: ['metal'], tags: ['lamp', 'drum shade', 'reading'],
    draw: floorLamp,
    symbol: (p) => {
      p.ellipse(0, 0, p.w / 2, p.d / 2, 'body', 'thin');
      p.ellipse(0, 0, p.w * 0.3, p.d * 0.3, 'none', 'dash');
      p.circle(0, 0, 0.015, 'accent', 'thin');
    },
  }),
  def({
    id: 'light.arc', name: 'Arc floor lamp', category: 'lighting', size: sz(55, 16, 80), min: { w: 1.0, h: 1.7 }, max: { w: 2.0, h: 2.3 },
    mount: 'floor', rooms: ['living', 'studio', 'bedroom'], finishKinds: ['metal'], follows: ['metal'], tags: ['lamp', 'arch', 'reading', 'over sofa'],
    draw: arcLamp,
    symbol: (p) => {
      const br = Math.min(0.17, p.d / 2), R = Math.min(0.2, p.d / 2);
      p.circle(-p.w / 2 + br, 0, br, 'body', 'line');
      p.line(-p.w / 2 + br, 0, p.w / 2 - R, 0, 'thin');
      p.circle(p.w / 2 - R, 0, R, 'none', 'dash');
    },
  }),
  def({
    id: 'light.table', name: 'Table lamp', category: 'lighting', size: sz(14, 14, 24), min: { h: 0.35 }, max: { h: 0.85 },
    mount: 'counter', defaultElev: 0.61, rooms: [...ALL_ROOMS], finishKinds: [], follows: ['ceramic'], tags: ['lamp', 'bedside', 'desk lamp'],
    draw: tableLamp,
    symbol: (p) => {
      p.ellipse(0, 0, p.w / 2, p.d / 2, 'body', 'thin');
      p.ellipse(0, 0, p.w * 0.36, p.d * 0.36, 'none', 'thin');
      p.circle(0, 0, 0.012, 'accent', 'thin');
    },
  }),
  def({
    id: 'light.sconce', name: 'Wall sconce', category: 'lighting', size: { w: 0.16, d: 0.2, h: 0.3 }, mount: 'wall', defaultElev: 1.6,
    rooms: [...ALL_ROOMS, 'bath'], finishKinds: ['metal'], follows: ['metal'], tags: ['wall light', 'reading light'],
    draw: sconce,
    symbol: (p) => {
      p.line(0, -p.d / 2, 0, p.d / 2 - 0.08, 'thin');
      p.circle(0, p.d / 2 - Math.min(p.w / 2, 0.08), Math.min(p.w / 2, 0.08), 'none', 'dash');
    },
  }),
  def({
    id: 'light.flush', name: 'Flush mount light', category: 'lighting', size: sz(14, 14, 5), min: { w: 0.25, d: 0.25 }, max: { w: 0.6, d: 0.6 },
    mount: 'ceiling', rooms: [...ALL_ROOMS, 'bath', 'laundry', 'closet'], finishKinds: [], follows: ['paper'], tags: ['ceiling light', 'dome'],
    draw: flushMount,
    symbol: (p) => {
      p.ellipse(0, 0, p.w / 2, p.d / 2, 'none', 'dash');
      p.cross(0, 0, p.w * 0.5, p.d * 0.5, 'dash');
    },
  }),
  def({
    id: 'fan.ceiling', name: 'Ceiling fan', category: 'lighting', size: sz(52, 52, 14), min: { w: 0.9, d: 0.9, h: 0.25 }, max: { w: 1.6, d: 1.6, h: 0.9 },
    mount: 'ceiling', rooms: ['living', 'bedroom', 'studio', 'office', 'dining'], finishKinds: ['wood'], follows: ['wood'], tags: ['fan', 'cooling', 'ceiling'],
    draw: ceilingFan,
    symbol: (p) => {
      const R = Math.min(p.w, p.d) / 2;
      p.circle(0, 0, 0.13, 'none', 'dash');
      for (let i = 0; i < 5; i++) {
        // same angles as the model (three ry = a turns +x toward plan -y)
        const a = (i * Math.PI * 2) / 5 + Math.PI / 10, c = Math.cos(a), s = -Math.sin(a);
        const pts = ([[0.15, -0.05], [R - 0.01, -0.065], [R - 0.01, 0.065], [0.15, 0.05]] as const).map(([u, v]) => [c * u - s * v, s * u + c * v] as [number, number]);
        p.poly(pts, true, 'none', 'dash');
      }
    },
  }),
  def({
    id: 'ac.minisplit', name: 'Mini-split AC', category: 'lighting', size: { w: 0.84, d: 0.22, h: 0.3 }, min: { w: 0.7 }, max: { w: 1.1 },
    mount: 'wall', defaultElev: 2.1, rooms: ['living', 'bedroom', 'studio', 'office', 'kitchen', 'dining'], finishKinds: [], follows: ['body'],
    tags: ['air conditioner', 'heat pump', 'ductless', 'hvac', 'climate', 'cooling', 'heating'],
    draw: miniSplit,
    symbol: (p) => {
      p.outline(0.03, 'none', 'dash');
      p.line(-p.w / 2 + 0.05, p.d / 2 - 0.09, p.w / 2 - 0.05, p.d / 2 - 0.09, 'dash');
    },
  }),
];

