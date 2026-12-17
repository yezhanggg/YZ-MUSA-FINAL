// Storage: entry cabinet, cube organiser, closet system, coat rack, utility shelving, blanket chest.
import { def, sz } from './define';
import type { Kit } from './kit';
import { fronts, pull, sqLegs } from './parts';

function entryCabinet(k: Kit) {
  const { w, d, h } = k;
  const lh = Math.min(0.15, h * 0.17), top = 0.03;
  sqLegs(k, 'metal', w, d, lh, 0.05, 0.025);
  k.box('body', w, h - lh - top, d - 0.019, 0, lh, -0.0095);
  k.rbox('wood', w + 0.012, top, d + 0.006, 0, h - top, 0, 0.005);
  fronts(k, 'body', -w / 2 + 0.01, lh + 0.01, w - 0.02, h - lh - top - 0.02, d / 2 - 0.019, Math.max(2, Math.round(w / 0.45)), 1, 'edge');
}

function cubby(k: Kit) {
  const { w, d, h } = k;
  const t = 0.02;
  const nx = Math.max(1, Math.round((w - t) / 0.36)), ny = Math.max(1, Math.round((h - t) / 0.36));
  const cw = (w - t) / nx, ch = (h - t) / ny;
  k.box('wood', w, h, 0.006, 0, 0, -d / 2 + 0.003);
  for (let i = 0; i <= nx; i++) k.box('wood', t, h, d - 0.006, -w / 2 + t / 2 + cw * i, 0, 0.003);
  for (let j = 0; j <= ny; j++) k.box('wood', w - 2 * t, t, d - 0.006, 0, ch * j, 0.003);
  if (k.lod === 0) return;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const r = k.rand();
    if (r > 0.55) continue;
    const bx = -w / 2 + t + cw * i + (cw - t) / 2, by = t + ch * j;
    const bw = cw - t - 0.02, bh = ch - t - 0.03;
    k.rbox(r < 0.12 ? 'accent' : 'fabric', bw, bh, d - 0.04, bx, by, 0.0, 0.015);
    k.box('fabric', bw * 0.3, 0.025, 0.006, bx, by + bh * 0.72, (d - 0.04) / 2 + 0.003);
  }
}

function closetSystem(k: Kit) {
  const { w, d, h } = k;
  const t = 0.019, shelfY = Math.min(h - 0.25, 1.8), rodY = shelfY - 0.07;
  for (const s of [-1, 1]) k.box('body', t, h, d, s * (w / 2 - t / 2), 0, 0);
  k.box('body', w - 2 * t, t, d, 0, shelfY, 0);
  k.box('body', w - 2 * t, t, d, 0, h - t, 0);
  k.box('body', w - 2 * t, 0.08, d - 0.02, 0, 0, 0);
  k.rod('chrome', [-w / 2 + t, rodY, 0], [w / 2 - t, rodY, 0], 0.014, 0.014, 12);
  // hanging garments: slim leaning panels with hanger hooks
  if (k.lod > 0) {
    const n = Math.max(2, Math.floor((w - 0.1) / 0.09));
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + 0.08 + ((w - 0.16) * i) / Math.max(1, n - 1);
      const gl = 0.55 + k.rand() * 0.45, gw = d * (0.72 + k.rand() * 0.16);
      k.at({ x, y: rodY - 0.04, ry: (k.rand() - 0.5) * 0.25 }, () => {
        k.rbox(k.rand() < 0.2 ? 'accent' : 'fabric', 0.03, gl, gw, 0, -gl, 0, 0.012);
        k.tube('chrome', [[0, 0.0, -0.08], [0, 0.03, 0], [0, 0.0, 0.08]], 0.003, 8, 4);
      });
    }
    // boxes on the shelf
    for (let x = -w / 2 + 0.2; x < w / 2 - 0.2; x += 0.42) k.rbox('paper', 0.3, 0.2, d * 0.7, x, shelfY + t, 0, 0.008);
  }
}

function coatRack(k: Kit) {
  const { w, d, h } = k;
  const r = Math.min(w, d) / 2;
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    k.rod('wood', [0, 0.18, 0], [Math.cos(a) * r * 0.95, 0.01, Math.sin(a) * r * 0.95], 0.014, 0.012, 8);
  }
  k.rod('wood', [0, 0, 0], [0, h - 0.04, 0], 0.022, 0.018, 12);
  k.ball('wood', 0.03, 0.04, 0.03, 0, h - 0.04, 0, 12);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI * 2) / 6 + 0.3, y = h - (i % 2 ? 0.24 : 0.14);
    k.tube('wood', [[0, y - 0.08, 0], [Math.cos(a) * 0.08, y - 0.03, Math.sin(a) * 0.08], [Math.cos(a) * 0.12, y + 0.02, Math.sin(a) * 0.12]], 0.009, 10, 6);
    k.ball('wood', 0.013, 0.013, 0.013, Math.cos(a) * 0.12, y + 0.02, Math.sin(a) * 0.12, 8);
  }
  if (k.lod > 0) k.rbox('accent', 0.32, 0.6, 0.05, 0.0, h - 0.82, 0.14, 0.02);
}

function wireShelving(k: Kit) {
  const { w, d, h } = k;
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) k.cyl('chrome', 0.0125, 0.0125, h, a * (w / 2 - 0.0125), 0, b * (d / 2 - 0.0125), 10);
  const n = Math.max(2, Math.round(h / 0.45));
  for (let i = 0; i < n; i++) {
    const y = 0.1 + ((h - 0.13) * i) / (n - 1);
    k.box('chrome', w - 0.02, 0.025, 0.006, 0, y, -d / 2 + 0.015);
    k.box('chrome', w - 0.02, 0.025, 0.006, 0, y, d / 2 - 0.015);
    k.box('chrome', 0.006, 0.025, d - 0.02, -w / 2 + 0.015, y, 0);
    k.box('chrome', 0.006, 0.025, d - 0.02, w / 2 - 0.015, y, 0);
    if (k.lod === 2) {
      const bars = Math.round(d / 0.03);
      for (let j = 1; j < bars; j++) k.box('chrome', w - 0.03, 0.004, 0.004, 0, y + 0.021, -d / 2 + 0.015 + ((d - 0.03) * j) / bars);
    } else k.box('chrome', w - 0.03, 0.004, d - 0.03, 0, y + 0.021, 0);
  }
}

function chest(k: Kit) {
  const { w, d, h } = k;
  const lh = 0.06, bw = w - 0.075;
  k.box('wood', bw - 0.04, lh, d - 0.04, 0, 0, 0);
  k.rbox('wood', bw, h - lh - 0.05, d - 0.01, 0, lh, 0, 0.006);
  k.box('wood', bw + 0.012, 0.05, d, 0, h - 0.05, 0);
  for (const s of [-1, 1]) k.at({ x: (s * bw) / 2, y: h * 0.6, ry: (s * Math.PI) / 2 }, () => pull(k, 0.14, false, 0, 0, 0));
  k.box('metal', 0.08, 0.06, 0.006, 0, h - 0.1, (d - 0.01) / 2 + 0.003);
}

export const storage = [
  def({
    id: 'storage.entry', name: 'Entry cabinet', category: 'storage', size: sz(42, 14, 34), min: { w: 0.6, h: 0.6 }, max: { w: 2.0, h: 1.1 },
    mount: 'floor', rooms: ['hall', 'living', 'studio', 'dining'], clearance: { front: 0.76 }, finishKinds: ['cabinet', 'wood'], follows: ['body'],
    tags: ['shoe cabinet', 'console', 'mudroom', 'cabinet'],
    draw: entryCabinet,
    symbol: (p) => {
      p.outline(0.005);
      p.line(-p.w / 2, p.d / 2 - 0.022, p.w / 2, p.d / 2 - 0.022);
    },
  }),
  def({
    id: 'storage.cubby', name: 'Cube organizer', category: 'storage', size: sz(44, 15, 44), min: { w: 0.4, h: 0.4 }, max: { w: 2.2, h: 2.2 },
    mount: 'floor', rooms: ['living', 'bedroom', 'office', 'hall', 'closet', 'studio'], clearance: { front: 0.6 }, finishKinds: ['wood', 'cabinet'], follows: ['wood'],
    tags: ['cubes', 'bins', 'shelves', 'kallax'],
    draw: cubby,
    symbol: (p) => {
      p.outline(0);
      const nx = Math.max(1, Math.round((p.w - 0.02) / 0.36));
      for (let i = 1; i < nx; i++) p.line(-p.w / 2 + 0.01 + ((p.w - 0.02) / nx) * i, -p.d / 2, -p.w / 2 + 0.01 + ((p.w - 0.02) / nx) * i, p.d / 2);
    },
  }),
  def({
    id: 'storage.closet', name: 'Closet system', category: 'storage', size: sz(48, 24, 84), min: { w: 0.6, h: 1.6 }, max: { w: 3.6, h: 2.6 },
    mount: 'floor', rooms: ['closet', 'bedroom', 'hall'], clearance: { front: 0.61 }, finishKinds: ['cabinet', 'wood'], follows: ['body'],
    tags: ['rod', 'shelf', 'hanging', 'reach-in', 'walk-in'],
    draw: closetSystem,
    symbol: (p) => {
      p.outline(0, 'body', 'thin');
      p.line(-p.w / 2, 0, p.w / 2, 0, 'dash');
      p.line(-p.w / 2, -p.d / 2 + 0.3, p.w / 2, -p.d / 2 + 0.3, 'dash');
      for (let x = -p.w / 2 + 0.1; x < p.w / 2 - 0.05; x += 0.12) p.line(x, -p.d * 0.32, x, p.d * 0.32, 'thin');
    },
  }),
  def({
    id: 'storage.coat', name: 'Coat rack', category: 'storage', size: sz(18, 18, 70), min: { h: 1.4 }, max: { h: 2.0 },
    mount: 'floor', rooms: ['hall', 'bedroom', 'living', 'studio'], finishKinds: ['wood'], follows: ['wood'], tags: ['hall tree', 'hooks', 'entry'],
    draw: coatRack,
    symbol: (p) => {
      p.circle(0, 0, Math.min(p.w, p.d) * 0.35, 'body', 'thin');
      p.circle(0, 0, 0.025, 'accent', 'thin');
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3;
        p.line(0, 0, (Math.cos(a) * p.w) / 2, (Math.sin(a) * p.d) / 2, 'line');
      }
    },
  }),
  def({
    id: 'storage.shelving', name: 'Utility shelving', category: 'storage', size: sz(36, 18, 72), min: { w: 0.6, h: 0.8 }, max: { w: 1.8, h: 2.2 },
    mount: 'floor', rooms: ['laundry', 'closet', 'kitchen', 'other'], clearance: { front: 0.76 }, finishKinds: ['metal'], follows: ['chrome'],
    tags: ['wire shelf', 'pantry', 'garage', 'rack'],
    draw: wireShelving,
    symbol: (p) => {
      p.outline(0, 'body', 'thin');
      for (let i = 1; i < 6; i++) p.line(-p.w / 2, -p.d / 2 + (p.d * i) / 6, p.w / 2, -p.d / 2 + (p.d * i) / 6, 'thin');
    },
  }),
  def({
    id: 'storage.chest', name: 'Blanket chest', category: 'storage', size: sz(36, 18, 18), min: { w: 0.6 }, max: { w: 1.5 },
    mount: 'floor', rooms: ['bedroom', 'living', 'hall', 'studio'], finishKinds: ['wood'], follows: ['wood'], tags: ['trunk', 'toy box', 'bench'],
    draw: chest,
    symbol: (p) => {
      p.outline(0.01);
      p.rect(0, 0, p.w - 0.03, p.d - 0.03, 0.008, 'none', 'thin');
    },
  }),
];
