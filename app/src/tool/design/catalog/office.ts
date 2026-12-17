// Office: desk, task chair, bookcase, file cabinet, monitor.
import { def, sz } from './define';
import type { Kit } from './kit';
import { books, cushion, fronts, pull } from './parts';

/** Open bookcase: sides, kick, top, shelves every ~34 cm, books on the shelves (lod >= 1). */
export function bookcase(k: Kit) {
  const { w, d, h } = k;
  const t = 0.022, kick = 0.06;
  k.box('wood', w, h, 0.01, 0, 0, -d / 2 + 0.005);
  for (const s of [-1, 1]) k.box('wood', t, h, d - 0.01, s * (w / 2 - t / 2), 0, 0.005);
  k.box('wood', w - 2 * t, kick, d - 0.03, 0, 0, 0);
  k.box('wood', w, t, d, 0, h - t, 0);
  const ns = Math.max(1, Math.round((h - kick) / 0.34));
  const sh = (h - kick - t) / ns;
  const cols = Math.max(1, Math.round(w / 0.8));
  for (let c = 1; c < cols; c++) k.box('wood', t, h - kick - t, d - 0.01, -w / 2 + (w / cols) * c, kick, 0.005);
  for (let s = 0; s < ns; s++) {
    const y = kick + s * sh;
    if (s > 0) k.box('wood', w - 2 * t, t, d - 0.01, 0, y, 0.005);
    if (k.lod > 0) for (let c = 0; c < cols; c++) {
      const x0 = -w / 2 + (w / cols) * c + t, x1 = -w / 2 + (w / cols) * (c + 1) - t;
      books(k, x0 + 0.01, x1 - 0.01, y + (s > 0 ? t : 0), d / 2 - 0.02, d - 0.05, sh - t - 0.03, 0.72);
    }
  }
}

function desk(k: Kit) {
  const { w, d, h } = k;
  const t = 0.03, ap = 0.1, leg = 0.05;
  k.rbox('wood', w, t, d, 0, h - t, 0, 0.006);
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const)
    k.prism('wood', 4, (leg / 2) * Math.SQRT2, (leg / 2) * Math.SQRT2 * 0.65, h - t, a * (w / 2 - 0.03 - leg / 2), 0, b * (d / 2 - 0.03 - leg / 2));
  k.box('wood', w - 0.12 - 2 * leg, ap, 0.02, 0, h - t - ap, -d / 2 + 0.05);
  for (const s of [-1, 1]) k.box('wood', 0.02, ap, d - 0.1 - 2 * leg, s * (w / 2 - 0.05), h - t - ap, 0);
  const dw = Math.min(0.6, w * 0.4);
  k.box('wood', (w - 0.12 - 2 * leg - dw) / 2, ap, 0.02, -(dw + (w - 0.12 - 2 * leg - dw) / 2) / 2, h - t - ap, d / 2 - 0.05);
  k.box('wood', (w - 0.12 - 2 * leg - dw) / 2, ap, 0.02, (dw + (w - 0.12 - 2 * leg - dw) / 2) / 2, h - t - ap, d / 2 - 0.05);
  fronts(k, 'wood', -dw / 2, h - t - ap, dw, ap, d / 2 - 0.06, 1, 1, 'none', { t: 0.02 });
  pull(k, 0.14, false, 0, h - t - ap / 2, d / 2 - 0.04);
}

function officeChair(k: Kit) {
  const { w, d, h } = k;
  const r = (Math.min(w, d) / 2) * 0.93;
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5;
    const tx = Math.sin(a) * r, tz = Math.cos(a) * r;
    k.rod('metal', [0, 0.1, 0], [tx * 0.92, 0.07, tz * 0.92], 0.02, 0.013, 8);
    k.ball('metal', 0.024, 0.024, 0.024, tx, 0.024, tz, 12);
  }
  k.cyl('metal', 0.05, 0.06, 0.05, 0, 0.07, 0, 20);
  k.cyl('chrome', 0.022, 0.022, 0.24, 0, 0.12, 0, 16);
  k.cyl('metal', 0.033, 0.033, 0.13, 0, 0.12, 0, 16);
  const seatY = Math.min(0.46, h * 0.43);
  k.rbox('metal', w * 0.42, 0.04, d * 0.42, 0, seatY - 0.1, 0.02, 0.01);
  k.rbox('metal', w * 0.74, 0.025, d * 0.66, 0, seatY - 0.065, 0.03, 0.01);
  k.rbox('fabric', w * 0.78, 0.075, d * 0.7, 0, seatY - 0.04, 0.04, 0.032);
  k.tube('metal', [[0, seatY - 0.06, -d * 0.18], [0, seatY - 0.04, -d / 2 + 0.11], [0, seatY + 0.14, -d / 2 + 0.1]], 0.02, 16, 8);
  cushion(k, 'fabric', w * 0.7, h - seatY - 0.1, 0.07, 0, seatY + 0.08, -d / 2 + 0.12, -0.12, 0, 0.03);
  for (const s of [-1, 1]) {
    k.box('metal', 0.03, 0.2, 0.03, s * w * 0.4, seatY - 0.04, 0.02);
    k.rbox('metal', 0.07, 0.03, d * 0.36, s * w * 0.4, seatY + 0.16, 0.04, 0.012);
  }
}

export const office = [
  def({
    id: 'desk', name: 'Desk', category: 'office', size: sz(54, 27, 30), min: { w: 0.8, d: 0.5, h: 0.7 }, max: { w: 2.2, d: 0.9, h: 1.15 },
    mount: 'floor', rooms: ['office', 'bedroom', 'studio', 'living'], clearance: { front: 0.91 }, finishKinds: ['wood'], follows: ['wood'],
    tags: ['writing desk', 'table', 'work', 'study'],
    draw: desk,
    symbol: (p) => {
      p.outline(0.01);
      const dw = Math.min(0.6, p.w * 0.4);
      p.rect(0, p.d / 2 - 0.08, dw, 0.06, 0, 'none', 'dash');
    },
  }),
  def({
    id: 'chair.office', name: 'Task chair', category: 'office', size: sz(26, 26, 40), min: { h: 0.9 }, max: { h: 1.25 },
    mount: 'floor', rooms: ['office', 'bedroom', 'studio'], finishKinds: ['fabric', 'leather'], follows: ['fabric'],
    tags: ['office chair', 'swivel', 'seating', 'desk chair'],
    draw: officeChair,
    symbol: (p) => {
      const r = (Math.min(p.w, p.d) / 2) * 0.93;
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5;
        p.line(0, 0, Math.sin(a) * r, Math.cos(a) * r, 'thin');
      }
      p.rect(0, 0.04, p.w * 0.78, p.d * 0.7, 0.07);
      p.rect(0, -p.d / 2 + 0.13, p.w * 0.7, 0.07, 0.03);
      for (const s of [-1, 1]) p.rect(s * p.w * 0.4, 0.04, 0.07, p.d * 0.36, 0.02, 'body', 'thin');
    },
  }),
  def({
    id: 'bookshelf', name: 'Bookcase', category: 'office', size: sz(36, 13, 72), min: { w: 0.5, d: 0.25, h: 0.8 }, max: { w: 2.8, d: 0.45, h: 2.6 },
    mount: 'floor', rooms: ['office', 'living', 'bedroom', 'studio', 'hall'], clearance: { front: 0.76 }, finishKinds: ['wood', 'cabinet'], follows: ['wood'],
    tags: ['shelves', 'books', 'library', 'storage'],
    draw: bookcase,
    symbol: (p) => {
      p.outline(0);
      p.line(-p.w / 2, -p.d / 2 + 0.012, p.w / 2, -p.d / 2 + 0.012);
      const cols = Math.max(1, Math.round(p.w / 0.8));
      for (let c = 1; c < cols; c++) p.line(-p.w / 2 + (p.w / cols) * c, -p.d / 2, -p.w / 2 + (p.w / cols) * c, p.d / 2);
    },
  }),
  def({
    id: 'office.file', name: 'File cabinet', category: 'office', size: sz(15, 21, 28), min: { h: 0.5 }, max: { h: 1.4 },
    mount: 'floor', rooms: ['office', 'studio'], clearance: { front: 0.76 }, finishKinds: ['metal', 'wood', 'cabinet'], follows: ['body'],
    tags: ['filing', 'drawers', 'pedestal', 'storage'],
    draw: (k) => {
      const { w, d, h } = k;
      k.box('body', w - 0.02, 0.06, d - 0.06, 0, 0, -0.03);
      k.box('body', w, h - 0.06 - 0.015, d - 0.019, 0, 0.06, -0.0095);
      k.rbox('body', w, 0.015, d, 0, h - 0.015, 0, 0.004);
      fronts(k, 'body', -w / 2, 0.06, w, h - 0.08, d / 2 - 0.019, 1, Math.max(2, Math.round((h - 0.08) / 0.3)), 'bar');
    },
    symbol: (p) => {
      p.outline(0.005);
      p.line(-p.w / 2, p.d / 2 - 0.02, p.w / 2, p.d / 2 - 0.02);
    },
  }),
  def({
    id: 'office.monitor', name: 'Monitor', category: 'office', size: sz(24, 8, 18), min: { w: 0.4 }, max: { w: 0.9 },
    mount: 'counter', defaultElev: 0.76, rooms: ['office', 'bedroom', 'studio'], finishKinds: [], follows: [],
    tags: ['screen', 'computer', 'display'],
    draw: (k) => {
      const { w, d, h } = k;
      const sh = Math.min(h - 0.08, w * 0.56), sy = h - sh;
      k.rbox('metal', 0.24, 0.012, Math.min(0.18, d), 0, 0, 0, 0.005);
      k.rod('metal', [0, 0.01, -0.03], [0, sy + sh * 0.4, -0.03], 0.016, 0.016, 10);
      k.rbox('metal', w, sh, 0.025, 0, sy, 0.0, 0.006);
      k.box('accent', w - 0.02, sh - 0.028, 0.002, 0, sy + 0.02, 0.0135);
    },
    symbol: (p) => {
      p.rect(0, 0.0, p.w, 0.025, 0, 'accent', 'line');
      p.rect(0, 0, 0.24, Math.min(0.18, p.d), 0.01, 'none', 'thin');
    },
  }),
];
