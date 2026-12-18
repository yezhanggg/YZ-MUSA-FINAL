// Windows (category 'window'): casement, double-hung, picture, slider, grid-pane (the reference drawing's
// window), awning, and a skylight (a ceiling piece, not a wall opening). US sizes, sills per IRC R310 egress
// (bedroom windows: sill <= 44 in, clear opening >= 5.7 sq ft) where it matters.
import { def, inch } from './define';
import { rrectPts, type Kit } from './kit';
import { CASE_W, frameAndCasing, glazed, JAMB, SILL_D, windowBox } from './opening';
import type { Plan } from './plan2d';

const SASH_T = 0.045;
const WIN_ROOMS = ['living', 'kitchen', 'dining', 'bedroom', 'bath', 'office', 'studio', 'hall', 'laundry'] as const;

/** Frame + casings + one or more sashes laid out by `layout`. */
function windowWith(k: Kit, layout: (k: Kit, x0: number, y0: number, iw: number, ih: number) => void) {
  const { w, h } = k;
  frameAndCasing(k, 'window');
  layout(k, -w / 2 + JAMB, JAMB, w - 2 * JAMB, h - 2 * JAMB);
}

function crank(k: Kit, x: number, z: number) {
  k.box('metal', 0.06, 0.025, 0.03, x, JAMB, z);
  k.rod('metal', [x, JAMB + 0.02, z + 0.01], [x + 0.06, JAMB + 0.045, z + 0.05], 0.005, 0.005, 6);
}

function casement(k: Kit) {
  windowWith(k, (k, x0, y0, iw, ih) => {
    const n = iw > 0.95 ? 2 : 1, mull = 0.04, sw = (iw - (n - 1) * mull) / n;
    for (let i = 0; i < n; i++) {
      glazed(k, x0 + sw / 2 + i * (sw + mull), y0, sw, ih, 0, SASH_T, { st: 0.055 });
      if (k.lod > 0) crank(k, x0 + sw / 2 + i * (sw + mull), k.d / 2 - 0.005);
    }
    if (n === 2) k.box('body', mull, ih, k.d * 0.8, x0 + sw + mull / 2, y0, 0);
  });
}

function doubleHung(k: Kit) {
  windowWith(k, (k, x0, y0, iw, ih) => {
    const sh = ih / 2 + 0.02, cx = x0 + iw / 2;
    glazed(k, cx, y0 + ih - sh, iw, sh, -0.024, SASH_T * 0.9, { st: 0.05, bot: 0.04 });
    glazed(k, cx, y0, iw, sh, 0.024, SASH_T * 0.9, { st: 0.05, top: 0.04, bot: 0.07 });
    if (k.lod > 0) {
      k.rbox('metal', 0.07, 0.014, 0.025, cx, y0 + sh - 0.002, 0.03, 0.004);
      for (const s of [-1, 1]) k.box('metal', 0.04, 0.012, 0.014, cx + s * iw * 0.3, y0 + 0.02, 0.024 + SASH_T * 0.45 + 0.007);
    }
  });
}

function picture(k: Kit) {
  windowWith(k, (k, x0, y0, iw, ih) => glazed(k, x0 + iw / 2, y0, iw, ih, 0, SASH_T, { st: 0.06 }));
}

function slider(k: Kit) {
  windowWith(k, (k, x0, y0, iw, ih) => {
    const sw = iw / 2 + 0.025;
    glazed(k, x0 + sw / 2, y0, sw, ih, -0.024, SASH_T * 0.85, { st: 0.05 });
    glazed(k, x0 + iw - sw / 2, y0, sw, ih, 0.024, SASH_T * 0.85, { st: 0.05 });
    if (k.lod > 0) k.rbox('metal', 0.02, 0.12, 0.018, x0 + iw - sw + 0.03, y0 + ih / 2 - 0.06, 0.024 + SASH_T * 0.425 + 0.009, 0.005);
  });
}

/** The reference drawing's window: a fixed frame divided into a regular grid of small panes. */
function grid(k: Kit) {
  windowWith(k, (k, x0, y0, iw, ih) => {
    const cols = Math.max(2, Math.round(iw / 0.3)), rows = Math.max(2, Math.round(ih / 0.3));
    glazed(k, x0 + iw / 2, y0, iw, ih, 0, SASH_T, { st: 0.055, cols, rows, m: 0.024 });
  });
}

function awning(k: Kit) {
  windowWith(k, (k, x0, y0, iw, ih) => {
    glazed(k, x0 + iw / 2, y0, iw, ih, 0, SASH_T, { st: 0.055 });
    if (k.lod > 0) crank(k, x0 + iw / 2, k.d / 2 - 0.005);
  });
}

function skylight(k: Kit) {
  const { w, d, h } = k;
  const t = 0.02;
  for (const s of [-1, 1]) {
    k.box('body', t, h, d, s * (w / 2 - t / 2), 0, 0);
    k.box('body', w - 2 * t, h, t, 0, 0, s * (d / 2 - t / 2));
  }
  k.slab('body', rrectPts(w + 0.06, d + 0.06, 0), 0.015, 0, [rrectPts(w, d, 0)]);
  const fw = 0.05;
  k.box('body', w - 2 * t, fw * 0.6, fw, 0, h - fw * 0.6, -d / 2 + t + fw / 2);
  k.box('body', w - 2 * t, fw * 0.6, fw, 0, h - fw * 0.6, d / 2 - t - fw / 2);
  k.box('body', fw, fw * 0.6, d - 2 * t - 2 * fw, -w / 2 + t + fw / 2, h - fw * 0.6, 0);
  k.box('body', fw, fw * 0.6, d - 2 * t - 2 * fw, w / 2 - t - fw / 2, h - fw * 0.6, 0);
  k.box('glass', w - 2 * t - 2 * fw + 0.01, 0.006, d - 2 * t - 2 * fw + 0.01, 0, h - fw * 0.3, 0);
}

// ------------------------------------------------------------------------------------------------ plan symbols
function windowPlan(p: Plan, lines: (p: Plan) => void) {
  const { w, d } = p;
  p.rect(0, d / 2 + SILL_D / 2, w + 2 * CASE_W + 0.04, SILL_D, 0, 'body', 'thin');
  p.rect(0, -d / 2 - SILL_D / 2, w + 2 * CASE_W + 0.02, SILL_D, 0, 'body', 'thin');
  p.rect(0, 0, w, d, 0, 'body', 'line');
  for (const x of [-1, 1]) p.line(x * (w / 2 - JAMB), -d / 2, x * (w / 2 - JAMB), d / 2, 'thin');
  lines(p);
}

const glassLine = (p: Plan, x0: number, x1: number, y: number) => p.rect((x0 + x1) / 2, y, x1 - x0, 0.012, 0, 'glass', 'thin');

export const windows = [
  def({
    id: 'window.casement', name: 'Casement window', category: 'window', size: { w: inch(30), d: 0.15, h: inch(48) }, min: { w: 0.4, h: 0.5 }, max: { w: 1.8, h: 2.1 },
    mount: 'wall', rooms: [...WIN_ROOMS], finishKinds: ['trim'], follows: ['body'], opening: { kind: 'window', defaultSill: inch(36) },
    tags: ['window', 'crank', 'hinged', 'egress'],
    bbox: windowBox,
    draw: casement,
    symbol: (p) =>
      windowPlan(p, (p) => {
        const iw = p.w - 2 * JAMB, n = iw > 0.95 ? 2 : 1, sw = (iw - (n - 1) * 0.04) / n;
        glassLine(p, -iw / 2, iw / 2, 0);
        for (let i = 0; i < n; i++) {
          const hx = -iw / 2 + i * (sw + 0.04) + (i === 1 ? sw : 0);
          const dir = i === 1 ? -1 : 1;
          p.line(hx, -p.d / 2, hx + dir * sw * 0.7, -p.d / 2 - sw * 0.7, 'dash');
          p.arc(hx, -p.d / 2, sw, dir > 0 ? -Math.PI / 4 : -Math.PI, dir > 0 ? 0 : -(3 * Math.PI) / 4, 'dash');
        }
      }),
  }),
  def({
    id: 'window.doublehung', name: 'Double-hung window', category: 'window', size: { w: inch(36), d: 0.15, h: inch(60) }, min: { w: 0.45, h: 0.8 }, max: { w: 1.4, h: 2.1 },
    mount: 'wall', rooms: [...WIN_ROOMS], finishKinds: ['trim'], follows: ['body'], opening: { kind: 'window', defaultSill: inch(30) },
    tags: ['window', 'sash', 'traditional', 'hung'],
    bbox: windowBox,
    draw: doubleHung,
    symbol: (p) =>
      windowPlan(p, (p) => {
        const iw = p.w - 2 * JAMB;
        glassLine(p, -iw / 2, iw / 2, -0.024);
        glassLine(p, -iw / 2, iw / 2, 0.024);
      }),
  }),
  def({
    id: 'window.picture', name: 'Picture window', category: 'window', size: { w: inch(60), d: 0.15, h: inch(48) }, min: { w: 0.5, h: 0.5 }, max: { w: 3.0, h: 2.4 },
    mount: 'wall', rooms: [...WIN_ROOMS], finishKinds: ['trim'], follows: ['body'], opening: { kind: 'window', defaultSill: inch(24) },
    tags: ['window', 'fixed', 'view', 'large'],
    bbox: windowBox,
    draw: picture,
    symbol: (p) => windowPlan(p, (p) => glassLine(p, -p.w / 2 + JAMB, p.w / 2 - JAMB, 0)),
  }),
  def({
    id: 'window.slider', name: 'Sliding window', category: 'window', size: { w: inch(48), d: 0.15, h: inch(36) }, min: { w: 0.6, h: 0.4 }, max: { w: 2.4, h: 1.5 },
    mount: 'wall', rooms: [...WIN_ROOMS], finishKinds: ['trim'], follows: ['body'], opening: { kind: 'window', defaultSill: inch(42) },
    tags: ['window', 'glider', 'horizontal slider'],
    bbox: windowBox,
    draw: slider,
    symbol: (p) =>
      windowPlan(p, (p) => {
        const iw = p.w - 2 * JAMB, sw = iw / 2 + 0.025;
        glassLine(p, -iw / 2, -iw / 2 + sw, -0.024);
        glassLine(p, iw / 2 - sw, iw / 2, 0.024);
      }),
  }),
  def({
    id: 'window.grid', name: 'Grid-pane window', category: 'window', size: { w: inch(48), d: 0.15, h: inch(60) }, min: { w: 0.5, h: 0.5 }, max: { w: 3.0, h: 2.6 },
    mount: 'wall', rooms: [...WIN_ROOMS], finishKinds: ['trim', 'metal'], follows: ['body'], opening: { kind: 'window', defaultSill: inch(18) },
    tags: ['window', 'divided lites', 'muntins', 'steel', 'factory', 'fixed'],
    bbox: windowBox,
    draw: grid,
    symbol: (p) =>
      windowPlan(p, (p) => {
        const iw = p.w - 2 * JAMB;
        glassLine(p, -iw / 2, iw / 2, 0);
        const cols = Math.max(2, Math.round(iw / 0.3));
        for (let i = 1; i < cols; i++) p.line(-iw / 2 + (iw / cols) * i, -0.025, -iw / 2 + (iw / cols) * i, 0.025, 'thin');
      }),
  }),
  def({
    id: 'window.awning', name: 'Awning window', category: 'window', size: { w: inch(36), d: 0.15, h: inch(20) }, min: { w: 0.4, h: 0.3 }, max: { w: 1.5, h: 0.9 },
    mount: 'wall', rooms: [...WIN_ROOMS], finishKinds: ['trim'], follows: ['body'], opening: { kind: 'window', defaultSill: inch(60) },
    tags: ['window', 'top hinged', 'high', 'bath', 'ventilation'],
    bbox: windowBox,
    draw: awning,
    symbol: (p) =>
      windowPlan(p, (p) => {
        const iw = p.w - 2 * JAMB;
        glassLine(p, -iw / 2, iw / 2, 0);
        p.rect(0, -p.d / 2 - 0.12, iw, 0.02, 0, 'none', 'dash');
      }),
  }),
  def({
    id: 'window.skylight', name: 'Skylight', category: 'window', size: { w: inch(22), d: inch(46), h: 0.14 }, min: { w: 0.4, d: 0.5 }, max: { w: 1.4, d: 1.8 },
    mount: 'ceiling', rooms: [...WIN_ROOMS], finishKinds: ['trim'], follows: ['body'], tags: ['skylight', 'roof window', 'daylight', 'overhead'],
    bbox: (s) => ({ ...s, w: s.w + 0.06, d: s.d + 0.06 }),
    draw: skylight,
    symbol: (p) => {
      p.outline(0, 'none', 'dash');
      p.rect(0, 0, p.w - 0.14, p.d - 0.14, 0, 'none', 'dash');
      p.cross(0, 0, p.w - 0.14, p.d - 0.14, 'dash');
    },
  }),
];
