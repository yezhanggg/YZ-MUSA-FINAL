// Decor: framed art, grid-pane artwork panel, canvas, round mirror, floating shelf, curtains, vase, books.
import { def, inch } from './define';
import { rrectPts, shapeOf, type Kit, type P2 } from './kit';
import { books } from './parts';

/** A picture frame of moulding width f, depth d, filling w x h in the x-y plane (back against the wall). */
function frame(k: Kit, w: number, h: number, d: number, f: number, part: 'wood' | 'metal' | 'body' = 'wood') {
  k.extrude(part, shapeOf(rrectPts(w, h, 0, 1, 0, h / 2), [rrectPts(w - 2 * f, h - 2 * f, 0, 1, 0, h / 2)]), d, 'xy');
}

function artFrame(k: Kit) {
  const { w, d, h } = k;
  const f = Math.min(0.035, Math.min(w, h) * 0.06), mat = Math.min(0.08, Math.min(w, h) * 0.12);
  frame(k, w, h, d, f);
  k.box('paper', w - 2 * f, h - 2 * f, 0.004, 0, f, -d / 2 + 0.008);
  const aw = w - 2 * f - 2 * mat, ah = h - 2 * f - 2 * mat;
  k.box('accent', aw, ah, 0.002, 0, f + mat, -d / 2 + 0.011);
  if (k.lod > 0) k.disc('paper', Math.min(aw, ah) * 0.18, aw * 0.18, f + mat + ah * 0.62, -d / 2 + 0.0125, 'z', 24);
}

/** The grid-pane panel from the reference drawing ("key visual artwork"): a frame with a muntin grid. */
function artGrid(k: Kit) {
  const { w, d, h } = k;
  const f = Math.min(0.045, Math.min(w, h) * 0.05), m = 0.016;
  frame(k, w, h, d, f, 'body');
  const iw = w - 2 * f, ih = h - 2 * f;
  const nx = Math.max(2, Math.round(iw / 0.22)), ny = Math.max(2, Math.round(ih / 0.22));
  k.box('paper', iw, ih, 0.004, 0, f, -d / 2 + 0.006);
  for (let i = 1; i < nx; i++) k.box('body', m, ih, d * 0.6, -iw / 2 + (iw / nx) * i, f, -d * 0.2);
  for (let j = 1; j < ny; j++) k.box('body', iw, m, d * 0.6, 0, f + (ih / ny) * j - m / 2, -d * 0.2);
  if (k.lod === 0) return;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    if (k.rand() > 0.22) continue;
    k.box('accent', iw / nx - m - 0.01, ih / ny - m - 0.01, 0.002, -iw / 2 + (iw / nx) * (i + 0.5), f + (ih / ny) * j + m / 2 + 0.005, -d / 2 + 0.009);
  }
}

function canvas(k: Kit) {
  const { w, d, h } = k;
  k.rbox('paper', w, h, d, 0, 0, 0, 0.004);
  const r = Math.min(w, h) * 0.24;
  k.disc('accent', r, -w * 0.2, h * 0.58, d / 2 + 0.0008, 'z', 40);
  k.box('accent', w * 0.7, h * 0.05, 0.0015, w * 0.08, h * 0.22, d / 2 + 0.0008);
  if (k.lod > 0) k.box('accent', w * 0.04, h * 0.5, 0.0015, w * 0.3, h * 0.3, d / 2 + 0.0008);
}

function roundMirror(k: Kit) {
  const { w, d, h } = k;
  const R = Math.min(w, h) / 2, t = Math.min(0.02, d / 2);
  k.at({ s: [1, h / w, 1] }, () => {
    k.ring('metal', R - t, t, 0, R, 0, 'z', 64);
    k.disc('chrome', R - t, 0, R, 0, 'z', 48); // a mirror is a reflective surface, not see-through glass
  });
  k.box('metal', 0.04, 0.04, d - t, 0, h * 0.5, -t / 2 - 0.001);
}

function wallShelf(k: Kit) {
  const { w, d, h } = k;
  const t = 0.035;
  k.rbox('wood', w, t, d, 0, 0, 0, 0.004);
  if (k.lod === 0) return;
  books(k, -w / 2 + 0.03, -w / 2 + Math.min(0.45, w * 0.45), t, d / 2 - 0.01, d - 0.05, h - t - 0.01, 0.95);
  const vx = w * 0.18, vh = Math.min(0.19, h - t - 0.005), sc = vh / 0.19;
  k.lathe('ceramic', [[0.001, 0], [0.045 * sc, 0], [0.06 * sc, 0.06 * sc], [0.05 * sc, 0.13 * sc], [0.025 * sc, 0.17 * sc], [0.028 * sc, vh]], vx, t, 0, 24);
  if (h - t - vh > 0.06) {
    for (let i = 0; i < 3; i++) k.rod('plant', [vx, t + vh * 0.8, 0], [vx + (i - 1) * 0.04, h - 0.03 - (i % 2) * 0.02, (i - 1) * 0.02], 0.003, 0.002, 4);
    for (let i = 0; i < 3; i++) k.ball('plant', 0.02, 0.012, 0.02, vx + (i - 1) * 0.04, h - 0.03 - (i % 2) * 0.02, (i - 1) * 0.02, 8);
  }
  k.box('accent', 0.16, 0.025, 0.12, w / 2 - 0.15, t, 0);
  k.box('paper', 0.14, 0.022, 0.1, w / 2 - 0.15, t + 0.025, 0);
}

/** Pleated curtains drawn open at both ends of a rod. */
function curtains(k: Kit) {
  const { w, d, h } = k;
  const rodY = h - 0.03, rz = -d / 2 + 0.09;
  k.rod('metal', [-w / 2 + 0.03, rodY, rz], [w / 2 - 0.03, rodY, rz], 0.012, 0.012, 12);
  for (const s of [-1, 1]) {
    k.ball('metal', 0.025, 0.025, 0.025, s * (w / 2 - 0.025), rodY, rz, 12);
    k.box('metal', 0.02, 0.03, 0.09, s * (w / 2 - 0.12), rodY - 0.015, -d / 2 + 0.045);
  }
  const pw = Math.min(0.5, w * 0.2), np = Math.max(3, Math.round(pw / 0.055)), amp = 0.03, t = 0.01;
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -w / 2 + 0.06 : w / 2 - 0.06 - pw;
    const front: P2[] = [];
    for (let i = 0; i <= np * 2; i++) front.push([x0 + (pw * i) / (np * 2), rz + (i % 2 ? amp : -amp) + amp * 0.2]);
    const back = front.map(([x, z]) => [x, z - t] as P2).reverse();
    k.slab('fabric', [...front, ...back], rodY - 0.03, 0.0);
  }
}

function vase(k: Kit) {
  const { w, d, h } = k;
  const r = (Math.min(w, d) / 2) * 0.55, vh = h * 0.5;
  k.lathe('ceramic', [[0.001, 0], [r * 0.7, 0], [r, vh * 0.35], [r * 0.85, vh * 0.75], [r * 0.4, vh * 0.92], [r * 0.48, vh], [r * 0.42, vh], [r * 0.38, vh * 0.95]], 0, 0, 0, 32);
  const R = Math.min(w, d) / 2;
  for (let i = 0; i < 5; i++) {
    const a = i * 1.26 + k.rand() * 0.4, rr = R * (0.72 + k.rand() * 0.2), top = h * (0.82 + k.rand() * 0.16);
    const tip: [number, number, number] = [Math.cos(a) * rr, top, Math.sin(a) * rr];
    k.tube('plant', [[0, vh * 0.8, 0], [tip[0] * 0.4, (vh + top) * 0.55, tip[2] * 0.4], tip], 0.003, 10, 4);
    if (k.lod > 0) for (let j = 0; j < 3; j++) {
      const f = 0.55 + j * 0.2;
      k.ball('plant', 0.028, 0.008, 0.016, tip[0] * f, vh + (top - vh) * f, tip[2] * f, 8);
    }
  }
}

export const decor = [
  def({
    id: 'art.frame', name: 'Framed art', category: 'decor', size: { w: inch(24), d: 0.03, h: inch(32) }, min: { w: 0.2, h: 0.2 }, max: { w: 2.0, h: 1.6 },
    mount: 'wall', defaultElev: 1.27, rooms: ['living', 'bedroom', 'dining', 'office', 'hall', 'studio', 'bath'], finishKinds: ['wood', 'metal'], follows: ['wood'],
    tags: ['art', 'picture', 'print', 'poster'],
    draw: artFrame,
    symbol: (p) => {
      p.outline(0, 'accent', 'thin');
    },
  }),
  def({
    id: 'art.grid', name: 'Grid art panel', category: 'decor', size: { w: inch(48), d: 0.045, h: inch(48) }, min: { w: 0.4, h: 0.4 }, max: { w: 2.4, h: 2.2 },
    mount: 'wall', defaultElev: 1.0, rooms: ['living', 'dining', 'studio', 'hall', 'office', 'bedroom'], finishKinds: ['trim', 'wood'], follows: ['body'],
    tags: ['art', 'key visual artwork', 'grid', 'panel', 'gallery', 'screen'],
    draw: artGrid,
    symbol: (p) => {
      p.outline(0, 'body', 'line');
      const n = Math.max(2, Math.round((p.w - 0.09) / 0.22));
      for (let i = 1; i < n; i++) p.line(-p.w / 2 + (p.w / n) * i, -p.d / 2, -p.w / 2 + (p.w / n) * i, p.d / 2, 'thin');
    },
  }),
  def({
    id: 'art.canvas', name: 'Canvas art', category: 'decor', size: { w: inch(48), d: 0.04, h: inch(30) }, min: { w: 0.3, h: 0.3 }, max: { w: 2.4, h: 1.6 },
    mount: 'wall', defaultElev: 1.2, rooms: ['living', 'bedroom', 'dining', 'office', 'hall', 'studio'], finishKinds: [], follows: [],
    tags: ['art', 'painting', 'abstract'],
    draw: canvas,
    symbol: (p) => {
      p.outline(0, 'body', 'thin');
    },
  }),
  def({
    id: 'mirror.round', name: 'Round mirror', category: 'decor', size: { w: inch(30), d: 0.03, h: inch(30) }, min: { w: 0.3, h: 0.3 }, max: { w: 1.2, h: 1.2 },
    mount: 'wall', defaultElev: 1.2, rooms: ['bath', 'hall', 'bedroom', 'living', 'studio'], finishKinds: ['metal', 'wood'], follows: ['metal'],
    tags: ['mirror', 'circle', 'vanity mirror'],
    draw: roundMirror,
    symbol: (p) => {
      p.outline(0, 'glass', 'thin');
    },
  }),
  def({
    id: 'shelf.wall', name: 'Floating shelf', category: 'decor', size: { w: inch(36), d: inch(10), h: 0.3 }, min: { w: 0.4, h: 0.12 }, max: { w: 2.4, h: 0.45 },
    mount: 'wall', defaultElev: 1.45, rooms: ['living', 'kitchen', 'bedroom', 'office', 'bath', 'studio'], finishKinds: ['wood'], follows: ['wood'],
    tags: ['shelf', 'open shelving', 'ledge', 'books'],
    draw: wallShelf,
    symbol: (p) => {
      p.outline(0, 'body', 'dash');
    },
  }),
  def({
    id: 'curtains', name: 'Curtains', category: 'decor', size: { w: inch(84), d: 0.16, h: 2.35 }, min: { w: 0.8, h: 1.2 }, max: { w: 4.0, h: 2.8 },
    mount: 'wall', defaultElev: 0.02, rooms: ['living', 'bedroom', 'dining', 'office', 'studio'], finishKinds: ['fabric'], follows: ['fabric'],
    tags: ['drapes', 'window treatment', 'curtain rod'],
    draw: curtains,
    symbol: (p) => {
      p.line(-p.w / 2, -p.d / 2 + 0.09, p.w / 2, -p.d / 2 + 0.09, 'thin');
      const pw = Math.min(0.5, p.w * 0.2), np = Math.max(3, Math.round(pw / 0.055));
      for (const s of [-1, 1]) {
        const x0 = s < 0 ? -p.w / 2 + 0.06 : p.w / 2 - 0.06 - pw;
        const pts: [number, number][] = [];
        for (let i = 0; i <= np * 2; i++) pts.push([x0 + (pw * i) / (np * 2), -p.d / 2 + 0.09 + (i % 2 ? 0.03 : -0.03)]);
        p.poly(pts, false, 'none', 'line');
      }
    },
  }),
  def({
    id: 'decor.vase', name: 'Vase with stems', category: 'decor', size: { w: 0.3, d: 0.3, h: 0.6 }, min: { h: 0.3 }, max: { h: 1.2 },
    mount: 'counter', rooms: ['living', 'kitchen', 'dining', 'bedroom', 'hall', 'studio'], finishKinds: [], follows: ['ceramic'], tags: ['vase', 'flowers', 'branches', 'tabletop'],
    draw: vase,
    symbol: (p) => {
      p.circle(0, 0, Math.min(p.w, p.d) * 0.275, 'body', 'thin');
      p.circle(0, 0, Math.min(p.w, p.d) / 2, 'none', 'dash');
    },
  }),
  def({
    id: 'decor.books', name: 'Book stack', category: 'decor', size: { w: 0.3, d: 0.22, h: 0.12 }, mount: 'counter', rooms: ['living', 'bedroom', 'office', 'studio'],
    finishKinds: [], follows: [], tags: ['books', 'coffee table books', 'tabletop'],
    draw: (k) => {
      const { w, d, h } = k;
      const n = 3, bh = h / n;
      for (let i = 0; i < n; i++) {
        const s = 1 - i * 0.1;
        k.at({ y: i * bh, ry: (i - 1) * 0.08 }, () => {
          k.box(i === 1 ? 'accent' : 'paper', w * s * 0.92, bh * 0.98, d * s * 0.92, 0, 0, 0);
        });
      }
    },
    symbol: (p) => {
      p.rect(0, 0, p.w * 0.92, p.d * 0.92, 0, 'body', 'thin');
      p.rect(0, 0, p.w * 0.74, p.d * 0.74, 0, 'none', 'thin');
    },
  }),
];
