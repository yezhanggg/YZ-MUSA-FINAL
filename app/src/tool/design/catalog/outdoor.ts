// Outdoor: Adirondack chair, slatted patio table, market umbrella, chaise lounger, planter box, gas grill, fire pit.
import { def, sz } from './define';
import { leaf, leafSegs, LEAF, shingle } from './foliage';
import { shapeOf, type Kit, type V3 } from './kit';
import { pull, SOIL, sqLegs } from './parts';

function adirondack(k: Kit) {
  const { w, d, h } = k;
  const zb = -d / 2, zf = d / 2;
  const armY = h * 0.58, seatF = h * 0.38, seatB = h * 0.24, t = 0.022;
  // side stringers (seat rails) sloping down to the back, front legs, back legs
  for (const s of [-1, 1]) {
    const x = s * (w / 2 - 0.12);
    k.bar('wood', [x, seatF, zf - 0.05], [x, seatB, zb + 0.24], 0.035, 0.09);
    k.box('wood', 0.04, armY, 0.09, s * (w / 2 - 0.1), 0, zf - 0.14);
    k.bar('wood', [x, 0.012, zb + 0.32], [x, seatB + 0.05, zb + 0.24], 0.035, 0.08);
    k.rbox('wood', 0.14, t, d * 0.72, s * (w / 2 - 0.07), armY, zf - d * 0.36, 0.008);
  }
  // seat slats following the slope
  const n = 6;
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1), z = zf - 0.06 - f * (zf - 0.06 - (zb + 0.28)), y = seatF + (seatB - seatF) * f + 0.03;
    k.rbox('wood', w - 0.2, t, 0.06, 0, y, z, 0.006);
  }
  // fanned back slats leaning back, rounded tops
  const nb = 5, L = h - seatB - 0.06, tilt = Math.atan2(Math.min(0.26, d * 0.3), L);
  for (let i = 0; i < nb; i++) {
    const u = i / (nb - 1) - 0.5;
    const len = L * (1 - Math.abs(u) * 0.35);
    k.at({ x: u * (w - 0.34), y: seatB - 0.02, z: zb + 0.28, rx: -tilt, rz: -u * 0.22 }, () => {
      k.rbox('wood', 0.075, len, t, 0, 0, 0, 0.012);
    });
  }
  k.at({ y: seatB + 0.3, z: zb + 0.28 - Math.sin(tilt) * 0.32, rx: -tilt }, () => k.rbox('wood', w - 0.3, 0.05, t, 0, 0, -t, 0.006));
}

function patioTable(k: Kit) {
  const { w, d, h } = k;
  const t = 0.022, n = Math.max(5, Math.round(w / 0.09)), gap = 0.008, sw = (w - (n - 1) * gap) / n;
  for (let i = 0; i < n; i++) k.rbox('wood', sw, t, d, -w / 2 + sw / 2 + i * (sw + gap), h - t, 0, 0.004);
  sqLegs(k, 'metal', w, d, h - t, 0.04, 0.035);
  k.box('metal', w - 0.1, 0.04, 0.02, 0, h - t - 0.04, -d / 2 + 0.05);
  k.box('metal', w - 0.1, 0.04, 0.02, 0, h - t - 0.04, d / 2 - 0.05);
  k.box('metal', 0.02, 0.04, d - 0.1, -w / 2 + 0.05, h - t - 0.04, 0);
  k.box('metal', 0.02, 0.04, d - 0.1, w / 2 - 0.05, h - t - 0.04, 0);
}

function umbrella(k: Kit) {
  const { w, d, h } = k;
  const R = Math.min(w, d) / 2, ch = Math.min(0.45, R * 0.32);
  k.cyl('metal', 0.25, 0.28, 0.06, 0, 0, 0, 24);
  k.cyl('metal', 0.02, 0.02, h - 0.06, 0, 0.06, 0, 10);
  // eight flat canopy panels (crisp ribs in line art) + a valance
  k.prism('fabric', 8, 0.03, R, ch, 0, h - ch - 0.05, 0, 0);
  k.prism('fabric', 8, R, R, 0.08, 0, h - ch - 0.13, 0, 0);
  k.ball('metal', 0.035, 0.05, 0.035, 0, h - 0.05, 0, 12);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    k.rod('metal', [Math.sin(a) * R * 0.95, h - ch - 0.05, Math.cos(a) * R * 0.95], [0, h - ch - 0.6, 0], 0.006, 0.006, 4);
  }
}

function lounger(k: Kit) {
  const { w, d, h } = k;
  const deck = 0.32, back = Math.min(0.75, d * 0.38);
  sqLegs(k, 'wood', w, d, deck - 0.05, 0.03, 0.05);
  k.box('wood', 0.04, 0.06, d, -w / 2 + 0.02, deck - 0.11, 0);
  k.box('wood', 0.04, 0.06, d, w / 2 - 0.02, deck - 0.11, 0);
  const n = Math.round((d - back) / 0.09);
  for (let i = 0; i < n; i++) k.box('wood', w - 0.08, 0.02, 0.07, 0, deck - 0.07, d / 2 - 0.05 - i * 0.09);
  k.rbox('fabric', w - 0.06, 0.07, d - back - 0.02, 0, deck - 0.05, d / 2 - (d - back) / 2 - 0.01, 0.025);
  const rise = h - (deck - 0.03) - 0.02, run = back - 0.03;
  const phi = Math.atan2(run, rise), L = Math.hypot(run, rise);
  k.at({ y: deck - 0.03, z: -d / 2 + back, rx: -phi }, () => {
    k.rbox('wood', w - 0.08, L, 0.03, 0, 0, -0.015, 0.006);
    k.rbox('fabric', w - 0.06, L - 0.08, 0.07, 0, 0.03, 0.035, 0.025);
  });
}

function planter(k: Kit) {
  const { w, d, h } = k;
  const bh = Math.min(h * 0.6, 0.5), bt = 0.02;
  const nb = Math.max(3, Math.round(w / 0.14));
  const bw = w / nb;
  for (let i = 0; i < nb; i++) {
    const x = -w / 2 + bw * (i + 0.5);
    k.box('wood', bw - 0.006, bh, bt, x, 0, d / 2 - bt / 2);
    k.box('wood', bw - 0.006, bh, bt, x, 0, -d / 2 + bt / 2);
  }
  for (const s of [-1, 1]) k.box('wood', bt, bh, d - 2 * bt, s * (w / 2 - bt / 2), 0, 0);
  k.box('wood', w + 0.016, 0.025, d + 0.016, 0, bh, 0);
  k.tinted(SOIL, 0.97, () => k.box('pot', w - 2 * bt, 0.01, d - 2 * bt, 0, bh - 0.04, 0)); // soil, not a wood board
  const n = Math.max(2, Math.round(w / 0.32));
  // boxwood-like shrubs: a solid core under small oval leaves (one 'plant' silhouette in blueprint)
  const segs = leafSegs(k, 1);
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + (w / n) * (i + 0.5), r = Math.min(d / 2 - 0.02, w / n / 2 + 0.005, h - bh);
    const ry = (h - bh + 0.03) * 0.55, lr = Math.min(0.045, r * 0.3);
    const cy = h - ry;
    const rc = r - lr * 0.8, ryc = ry - lr * 0.8;
    k.ball('plant', rc * 0.92, ryc * 0.92, rc * 0.9, x, cy, 0, 12);
    const m = Math.max(4, Math.round(r * r * 5000 * (k.lod === 0 ? 0.25 : k.lod === 2 ? 1.6 : 1)));
    for (let j = 0; j < m; j++) {
      const t = (j + 0.5) / m, yy = 1 - 1.6 * t; // upper part of the ball (the lower half is in the box)
      if (yy < -1) continue;
      const a = j * 2.39996 + k.rand() * 0.5, s = Math.sqrt(Math.max(0, 1 - yy * yy));
      const u: V3 = [Math.cos(a) * s, yy, Math.sin(a) * s];
      const dd = 0.9 + k.rand() * 0.1;
      const len = lr * (0.65 + 0.35 * k.rand());
      leaf(k, [x + u[0] * rc * dd, cy + u[1] * ryc * dd, u[2] * rc * dd * 0.95],
        shingle(u, k.rand, 0.1, 0.4), { len, wid: len * 0.6, shape: LEAF.oval, segs, droop: 0.08, cup: 0.3 }, u);
    }
  }
}

function grill(k: Kit) {
  const { w, d, h } = k;
  const cw = Math.min(0.8, w * 0.6), cartH = Math.min(0.85, h * 0.73), r = Math.min(d / 2 - 0.02, h - cartH);
  sqLegs(k, 'metal', cw, d - 0.08, 0.12, 0.0, 0.04);
  k.box('metal', cw, cartH - 0.12, d - 0.08, 0, 0.12, -0.04);
  for (const s of [-1, 1]) {
    k.rbox('metal', cw / 2 - 0.006, cartH - 0.2, 0.018, (s * cw) / 4, 0.16, d / 2 - 0.04 + 0.009 - 0.04, 0.004);
    pull(k, 0.12, true, s * 0.05, cartH - 0.2, d / 2 - 0.062);
    k.box('metal', (w - cw) / 2, 0.025, d - 0.12, s * (cw / 2 + (w - cw) / 4), cartH, -0.04);
  }
  // hood: half cylinder along x, handle bar across the front
  const half = Array.from({ length: 13 }, (_, i) => {
    const a = (i / 12) * Math.PI;
    return [Math.cos(a) * r, Math.sin(a) * r] as const;
  });
  k.extrude('metal', shapeOf(half.map(([z, y]) => [z, y])), cw - 0.02, 'zy', 0, cartH, -0.04);
  k.rod('chrome', [-cw * 0.3, cartH + r * 0.55, r * 0.84], [cw * 0.3, cartH + r * 0.55, r * 0.84], 0.012, 0.012, 8);
  for (let i = 0; i < 4; i++) k.at({ x: -cw * 0.3 + i * cw * 0.2, y: cartH - 0.07, z: d / 2 - 0.08, rx: Math.PI / 2 }, () => k.cyl('accent', 0.02, 0.02, 0.03, 0, 0, 0, 12));
}

function firePit(k: Kit) {
  const { w, d, h } = k;
  const R = Math.min(w, d) / 2;
  k.lathe('stone', [[R * 0.75, 0], [R, 0.01], [R, h - 0.04], [R * 0.98, h], [R * 0.7, h], [R * 0.68, h - 0.02], [R * 0.66, 0.12], [0.001, 0.1]], 0, 0, 0, 48, true);
  if (k.lod > 0) {
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + 0.4;
      k.rod('wood', [Math.cos(a) * R * 0.4, 0.13, Math.sin(a) * R * 0.4], [Math.cos(a + Math.PI) * R * 0.15, 0.24, Math.sin(a + Math.PI) * R * 0.15], 0.035, 0.03, 8);
    }
  }
}

const OUT = ['other'] as const;

export const outdoor = [
  def({
    id: 'outdoor.adirondack', name: 'Adirondack chair', category: 'outdoor', size: sz(30, 35, 38), mount: 'floor', rooms: [...OUT, 'living'],
    finishKinds: ['wood'], follows: ['wood'], tags: ['chair', 'patio', 'deck', 'porch'],
    draw: adirondack,
    symbol: (p) => {
      p.rect(0, 0.05, p.w - 0.2, p.d * 0.6, 0.01, 'body', 'line');
      for (const s of [-1, 1]) p.rect(s * (p.w / 2 - 0.07), p.d / 2 - p.d * 0.36, 0.14, p.d * 0.72, 0.01, 'body', 'line');
      p.poly([[-p.w / 2 + 0.17, -p.d / 2 + 0.28], [-p.w / 2 + 0.2, -p.d / 2], [p.w / 2 - 0.2, -p.d / 2], [p.w / 2 - 0.17, -p.d / 2 + 0.28]], true, 'body', 'thin');
    },
  }),
  def({
    id: 'outdoor.table', name: 'Patio table', category: 'outdoor', size: sz(36, 36, 29), min: { w: 0.6, d: 0.6 }, max: { w: 2.4, d: 1.2 },
    mount: 'floor', rooms: [...OUT, 'dining'], clearance: { front: 0.76, side: 0.76 }, finishKinds: ['wood'], follows: ['wood'], tags: ['table', 'patio', 'deck', 'slats'],
    draw: patioTable,
    symbol: (p) => {
      p.outline(0.005);
      const n = Math.max(5, Math.round(p.w / 0.09)), gap = 0.008, sw = (p.w - (n - 1) * gap) / n;
      for (let i = 1; i < n; i++) p.line(-p.w / 2 + i * (sw + gap) - gap / 2, -p.d / 2, -p.w / 2 + i * (sw + gap) - gap / 2, p.d / 2, 'thin');
    },
  }),
  def({
    id: 'outdoor.umbrella', name: 'Patio umbrella', category: 'outdoor', size: sz(108, 108, 96), min: { w: 1.5, d: 1.5, h: 2.0 }, max: { w: 3.6, d: 3.6, h: 2.8 },
    mount: 'floor', rooms: [...OUT], finishKinds: ['fabric'], follows: ['fabric'], tags: ['shade', 'parasol', 'market umbrella'],
    draw: umbrella,
    symbol: (p) => {
      const R = Math.min(p.w, p.d) / 2;
      const pts: [number, number][] = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4) * R, Math.sin((i * Math.PI) / 4) * R]);
      p.poly(pts, true, 'none', 'dash');
      for (const [x, y] of pts) p.line(0, 0, x, y, 'dash');
      p.circle(0, 0, 0.03, 'accent', 'thin');
    },
  }),
  def({
    id: 'outdoor.lounger', name: 'Chaise lounger', category: 'outdoor', size: sz(28, 78, 36), min: { d: 1.6 }, max: { d: 2.2 },
    mount: 'floor', rooms: [...OUT], finishKinds: ['wood', 'fabric'], follows: ['wood', 'fabric'], tags: ['lounge', 'pool', 'sun', 'deck'],
    draw: lounger,
    symbol: (p) => {
      const back = Math.min(0.75, p.d * 0.38);
      p.outline(0.02);
      p.rect(0, p.d / 2 - (p.d - back) / 2 - 0.01, p.w - 0.06, p.d - back - 0.02, 0.02, 'none', 'thin');
      p.line(-p.w / 2, -p.d / 2 + back, p.w / 2, -p.d / 2 + back, 'line');
    },
  }),
  def({
    id: 'outdoor.planter', name: 'Planter box', category: 'outdoor', size: sz(48, 16, 30), min: { w: 0.4, h: 0.4 }, max: { w: 3.0, h: 1.2 },
    mount: 'floor', rooms: [...OUT, 'living', 'hall'], finishKinds: ['wood'], follows: ['wood'], tags: ['planter', 'shrubs', 'garden', 'hedge'],
    draw: planter,
    symbol: (p) => {
      p.outline(0);
      const n = Math.max(2, Math.round(p.w / 0.32));
      for (let i = 0; i < n; i++) p.circle(-p.w / 2 + (p.w / n) * (i + 0.5), 0, Math.min(p.d / 2 - 0.02, p.w / n / 2 + 0.02), 'none', 'thin');
    },
  }),
  def({
    id: 'outdoor.grill', name: 'Gas grill', category: 'outdoor', size: sz(52, 24, 46), mount: 'floor', rooms: [...OUT], clearance: { front: 0.9, side: 0.3, back: 0.3 },
    finishKinds: ['metal'], follows: ['metal'], tags: ['bbq', 'barbecue', 'cooking', 'deck'],
    draw: grill,
    symbol: (p) => {
      const cw = Math.min(0.8, p.w * 0.6);
      p.outline(0.01);
      p.line(-cw / 2, -p.d / 2, -cw / 2, p.d / 2);
      p.line(cw / 2, -p.d / 2, cw / 2, p.d / 2);
      p.cross(0, -0.04, cw - 0.06, p.d - 0.16, 'thin');
    },
  }),
  def({
    id: 'outdoor.firepit', name: 'Fire pit', category: 'outdoor', size: sz(36, 36, 14), min: { w: 0.6, d: 0.6 }, max: { w: 1.5, d: 1.5 },
    mount: 'floor', rooms: [...OUT], clearance: { front: 0.9, side: 0.9, back: 0.9 }, finishKinds: ['stone'], follows: ['stone'], tags: ['fire', 'patio', 'stone ring'],
    draw: firePit,
    symbol: (p) => {
      const R = Math.min(p.w, p.d) / 2;
      p.circle(0, 0, R);
      p.circle(0, 0, R * 0.69, 'none', 'line');
      p.cross(0, 0, R * 0.5, R * 0.5, 'thin');
    },
  }),
];
