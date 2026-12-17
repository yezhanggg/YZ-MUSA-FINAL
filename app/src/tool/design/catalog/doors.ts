// Doors (category 'door'): single swing, double (French), pocket, barn slider, patio slider, bifold, entry door,
// and the arched cased opening. Leaves are child groups with userData.leaf so setOpen() can swing / slide them.
import { def, inch } from './define';
import { shapeOf, type Kit, type P2 } from './kit';
import { arcPts, CASE_T, CASE_W, casedBox, doorBox, frameAndCasing, glazed, hinges, JAMB, lever, panelLeaf, rectPts, swingOf } from './opening';
import { knob, pull } from './parts';
import type { Plan } from './plan2d';

const LT = 0.035; // leaf thickness
const DOOR_ROOMS = ['living', 'kitchen', 'dining', 'bedroom', 'bath', 'laundry', 'closet', 'hall', 'office', 'studio', 'other'] as const;

/** Leaf width and closed z for a swing door with n leaves. */
function leafDims(w: number, d: number, h: number, n: number, s: number) {
  const lw = (w - 2 * JAMB - 0.003 * (n + 1)) / n, lh = h - JAMB - 0.012;
  const z = s * Math.max(0, d / 2 - LT / 2 - 0.012);
  return { lw, lh, z };
}

function swingDoor(k: Kit, leaf: (c: Kit, cx: number, lw: number, lh: number, hs: number) => void, n: 1 | 2) {
  const { w, d, h } = k;
  const { s, hs } = swingOf(k.item);
  frameAndCasing(k, 'door');
  const L = leafDims(w, d, h, n, s);
  const ends = n === 1 ? [hs] : [-1, 1];
  for (const e of ends) {
    k.child(`leaf${e < 0 ? 'A' : 'B'}`, { x: e * (w / 2 - JAMB - 0.003), y: 0.01, z: L.z }, { leaf: { type: 'swing', dir: s * e, max: Math.PI / 2 } }, (c) => {
      leaf(c, (-e * L.lw) / 2, L.lw, L.lh, e);
      hinges(c, 0, L.lh, LT);
    });
  }
  if (k.lod > 0) for (const x of [-1, 1]) k.box('body', 0.012, h - JAMB, 0.03, x * (w / 2 - JAMB - 0.006), 0, L.z - s * (LT / 2 + 0.015));
}

/** Plan: jambs, leaves drawn open at 90 degrees, swing arcs. */
function swingPlan(p: Plan, it: Parameters<typeof swingOf>[0], n: 1 | 2) {
  const { w, d } = p;
  const { s, hs } = swingOf(it);
  const L = leafDims(w, d, it.size.h, n, s);
  for (const x of [-1, 1]) p.rect(x * (w / 2 - JAMB / 2), 0, JAMB, d, 0, 'body', 'line');
  const ends = n === 1 ? [hs] : [-1, 1];
  for (const e of ends) {
    const hx = e * (w / 2 - JAMB), y0 = (s * d) / 2;
    p.box(hx, y0, hx - e * LT, y0 + s * L.lw, 0, 'body', 'line');
    const open = s > 0 ? Math.PI / 2 : -Math.PI / 2;
    const closed = e > 0 ? (s > 0 ? Math.PI : -Math.PI) : 0;
    p.arc(hx, y0, L.lw, Math.min(open, closed), Math.max(open, closed), 'thin');
  }
}

function shakerLeaf(c: Kit, cx: number, lw: number, lh: number, e: number) {
  panelLeaf(c, cx, lw, lh, LT);
  lever(c, -e * (lw - 0.065), 0.91, LT, e);
}

function frenchLeaf(c: Kit, cx: number, lw: number, lh: number, e: number) {
  const rows = Math.max(3, Math.round((lh - 0.35) / 0.3));
  glazed(c, cx, 0, lw, lh, 0, LT, { st: 0.1, top: 0.1, bot: 0.22, cols: lw > 0.6 ? 2 : 1, rows, m: 0.022, part: 'wood' });
  lever(c, -e * (lw - 0.065), 0.95, LT, e);
}

function entryLeaf(c: Kit, cx: number, lw: number, lh: number, e: number) {
  const st = 0.11, litesTop = lh - 0.12, litesBot = lh * 0.62;
  const outer = rectPts(cx - lw / 2, 0, cx + lw / 2, lh);
  const n = 3, gap = 0.03, lwid = (lw - 2 * st - (n - 1) * gap) / n;
  const holes: P2[][] = Array.from({ length: n }, (_, i) => rectPts(cx - lw / 2 + st + i * (lwid + gap), litesBot, cx - lw / 2 + st + i * (lwid + gap) + lwid, litesTop));
  c.extrude('wood', shapeOf(outer, holes), LT, 'xy');
  c.box('glass', lw - 2 * st + 0.01, litesTop - litesBot + 0.01, 0.006, cx, litesBot - 0.005, 0);
  if (c.lod > 0) for (const f of [-1, 1]) {
    for (const i of [-1, 1]) c.raisedPanel('wood', (lw - 2 * st - 0.08) / 2, litesBot - 0.12 - 0.3, cx + (i * (lw - 2 * st + 0.08)) / 4, 0.3, (f * LT) / 2, f as 1 | -1);
    c.box('metal', lw - 0.06, 0.2, 0.004, cx, 0.02, f * (LT / 2 + 0.002));
  }
  const hx = -e * (lw - 0.065);
  lever(c, hx, 0.95, LT, e);
  for (const f of [-1, 1]) c.at({ x: hx, y: 1.12, z: (f * LT) / 2, rx: (f * Math.PI) / 2 }, () => c.cyl('chrome', 0.025, 0.025, 0.012, 0, 0, 0, 16));
}

function pocketDoor(k: Kit) {
  const { w, h } = k;
  const { hs } = swingOf(k.item);
  frameAndCasing(k, 'door');
  const lw = w - 2 * JAMB - 0.006, lh = h - JAMB - 0.012;
  k.child('leaf', { x: 0, y: 0.01, z: 0 }, { leaf: { type: 'slide', dir: hs, max: lw - 0.06 } }, (c) => {
    panelLeaf(c, 0, lw, lh, LT);
    if (c.lod > 0) for (const f of [-1, 1]) c.rbox('metal', 0.035, 0.11, 0.003, -hs * (lw / 2 - 0.06), 0.9, f * (LT / 2 + 0.0005), 0.004);
  });
}

function barnDoor(k: Kit) {
  const { w, d, h } = k;
  const { s, hs } = swingOf(k.item);
  frameAndCasing(k, 'none');
  const lw = w + 0.1, lh = h + 0.05, lt = 0.035, sd = hs;
  const face = (s * d) / 2, trackY = h + 0.1, trackZ = face + s * 0.012;
  k.box('metal', 2 * w + 0.1, 0.04, 0.012, (sd * w) / 2, trackY, trackZ);
  for (const x of [-sd * (w / 2), (sd * w) / 2, sd * (1.5 * w)]) k.at({ x, y: trackY + 0.02, z: face, rx: (s * Math.PI) / 2 }, () => k.cyl('metal', 0.012, 0.012, 0.012, 0, 0, 0, 8));
  const back = lt / 2 + 0.022; // leaf centre to rail centre
  const flip = s < 0 ? -1 : 1;
  k.child('leaf', { x: 0, y: 0, z: trackZ + s * back, ry: s < 0 ? Math.PI : 0 }, { leaf: { type: 'slide', dir: sd, max: w } }, (c) => {
    const n = Math.max(3, Math.round(lw / 0.14)), pw = lw / n;
    for (let i = 0; i < n; i++) c.box('wood', pw - 0.004, lh, lt * 0.6, -lw / 2 + pw * (i + 0.5), 0, -lt * 0.2);
    const bz = lt * 0.1 + 0.01;
    c.box('wood', lw - 0.02, 0.13, 0.02, 0, lh - 0.17, bz);
    c.box('wood', lw - 0.02, 0.13, 0.02, 0, 0.06, bz);
    c.bar('wood', [-lw / 2 + 0.1, 0.19, bz], [lw / 2 - 0.1, lh - 0.17, bz], 0.1, 0.02);
    for (const x of [-lw / 2 + 0.12, lw / 2 - 0.12]) {
      c.box('metal', 0.035, trackY + 0.085 - (lh - 0.22), 0.008, x, lh - 0.22, -(lt / 2 + 0.011));
      c.at({ x, y: trackY + 0.085, z: -back, rx: Math.PI / 2 }, () => c.cyl('metal', 0.045, 0.045, 0.012, 0, -0.006, 0, 20));
    }
    pull(c, 0.3, true, flip * -sd * (lw / 2 - 0.08), 1.0, bz + 0.01);
  });
}

function patioSlider(k: Kit) {
  const { w, d, h } = k;
  const { hs } = swingOf(k.item);
  frameAndCasing(k, 'door');
  k.box('body', w - 2 * JAMB, 0.03, d, 0, 0, 0);
  const pw = (w - 2 * JAMB) / 2 + 0.025, ph = h - JAMB - 0.035, t = 0.04;
  glazed(k, -hs * (w / 2 - JAMB - pw / 2), 0.03, pw, ph, -0.024, t, { st: 0.06, top: 0.06, bot: 0.09, part: 'body' });
  k.child('leaf', { x: hs * (w / 2 - JAMB - pw / 2), y: 0.03, z: 0.024 }, { leaf: { type: 'slide', dir: -hs, max: pw - 0.08 } }, (c) => {
    glazed(c, 0, 0, pw, ph, 0, t, { st: 0.06, top: 0.06, bot: 0.09, part: 'body' });
    c.rbox('metal', 0.025, 0.28, 0.02, hs * (pw / 2 - 0.03), 0.85, t / 2 + 0.01, 0.006);
  });
}

function bifold(k: Kit) {
  const { w, d, h } = k;
  const { s } = swingOf(k.item);
  frameAndCasing(k, 'door');
  const n = w > 1.05 ? 4 : 2, gap = 0.004;
  const pw = (w - 2 * JAMB - gap * (n + 1)) / n, lh = h - JAMB - 0.012;
  const z = s * Math.max(0, d / 2 - LT / 2 - 0.01);
  k.at({ y: 0.01, z }, () => {
    for (let i = 0; i < n; i++) panelLeaf(k, -w / 2 + JAMB + gap + pw / 2 + i * (pw + gap), pw, lh, LT);
    const cxs = Array.from({ length: n }, (_, i) => -w / 2 + JAMB + gap + pw / 2 + i * (pw + gap));
    const knobs = n === 4 ? [cxs[1] + pw / 2 - 0.04, cxs[2] - pw / 2 + 0.04] : [cxs[0] + pw / 2 - 0.04];
    for (const x of knobs) k.at({ ry: s < 0 ? Math.PI : 0 }, () => knob(k, s * x, 0.95, LT / 2));
  });
}

/** Arched cased opening: spandrels fill the top corners of the rectangular wall gap; an arched casing on both faces. */
function archDims(w: number, h: number) {
  const crown = h - 0.03, ys = Math.max(h * 0.55, crown - w / 2), rise = crown - ys;
  if (rise >= w / 2 - 1e-6) return { R: w / 2, yc: ys, ys, a0: 0, crown };
  const R = (w * w) / 4 / (2 * rise) + rise / 2; // segmental arch through the springing points and the crown
  const yc = crown - R;
  return { R, yc, ys, a0: Math.atan2(ys - yc, w / 2), crown };
}
const ARCH_CW = CASE_W * 0.85;

function arch(k: Kit) {
  const { w, d, h } = k;
  const a = archDims(w, h);
  const n = k.seg(24);
  for (const s of [-1, 1]) {
    const from = s < 0 ? Math.PI - a.a0 : a.a0;
    const arc = arcPts(a.R, a.yc, from, Math.PI / 2, n).reverse().slice(0, -1);
    const pts: P2[] = [[s * (w / 2), a.ys], [s * (w / 2), h], [0, h], ...arc];
    k.extrude('body', shapeOf(pts), d, 'xy');
  }
  const cw = ARCH_CW;
  const band: P2[] = [
    [-w / 2 - cw, 0], [-w / 2 - cw, a.ys], ...arcPts(a.R + cw, a.yc, Math.PI - a.a0, a.a0, n), [w / 2 + cw, a.ys], [w / 2 + cw, 0],
    [w / 2, 0], ...arcPts(a.R, a.yc, a.a0, Math.PI - a.a0, n), [-w / 2, 0],
  ];
  for (const f of [-1, 1]) k.extrude('body', shapeOf(band), CASE_T, 'xy', 0, 0, f * (d / 2 + CASE_T / 2));
}

function slidePlan(p: Plan, it: Parameters<typeof swingOf>[0]) {
  const { w, d } = p;
  const { hs } = swingOf(it);
  const pw = (w - 2 * JAMB) / 2 + 0.025;
  for (const x of [-1, 1]) p.rect(x * (w / 2 - JAMB / 2), 0, JAMB, d, 0, 'body', 'line');
  p.rect(-hs * (w / 2 - JAMB - pw / 2), -0.024, pw, 0.04, 0, 'glass', 'line');
  p.rect(hs * (w / 2 - JAMB - pw / 2), 0.024, pw, 0.04, 0, 'glass', 'line');
}

export const doors = [
  def({
    id: 'door.single', name: 'Door', category: 'door', size: { w: inch(32), d: 0.1, h: inch(80) }, min: { w: 0.6, h: 1.9 }, max: { w: 1.07, h: 2.44 },
    mount: 'wall', rooms: [...DOOR_ROOMS], finishKinds: ['wood', 'trim'], follows: ['wood'], opening: { kind: 'door', defaultSill: 0, swing: true },
    tags: ['door', 'swing', 'interior', 'hinged', 'passage'],
    bbox: doorBox,
    draw: (k) => swingDoor(k, shakerLeaf, 1),
    symbol: (p, it) => swingPlan(p, it, 1),
  }),
  def({
    id: 'door.entry', name: 'Entry door', category: 'door', size: { w: inch(36), d: 0.15, h: inch(80) }, min: { w: 0.8, h: 1.95 }, max: { w: 1.07, h: 2.44 },
    mount: 'wall', rooms: ['living', 'hall', 'kitchen', 'studio'], finishKinds: ['wood', 'trim'], follows: ['wood'], opening: { kind: 'door', defaultSill: 0, swing: true },
    tags: ['door', 'front door', 'exterior', 'glass lites'],
    bbox: doorBox,
    draw: (k) => swingDoor(k, entryLeaf, 1),
    symbol: (p, it) => swingPlan(p, it, 1),
  }),
  def({
    id: 'door.double', name: 'French doors', category: 'door', size: { w: inch(60), d: 0.1, h: inch(80) }, min: { w: 1.1, h: 1.9 }, max: { w: 1.9, h: 2.44 },
    mount: 'wall', rooms: [...DOOR_ROOMS], finishKinds: ['wood', 'trim'], follows: ['wood'], opening: { kind: 'door', defaultSill: 0, swing: true },
    tags: ['door', 'double', 'french', 'glass', 'pair'],
    bbox: doorBox,
    draw: (k) => swingDoor(k, frenchLeaf, 2),
    symbol: (p, it) => swingPlan(p, it, 2),
  }),
  def({
    id: 'door.pocket', name: 'Pocket door', category: 'door', size: { w: inch(30), d: 0.1, h: inch(80) }, min: { w: 0.6, h: 1.9 }, max: { w: 1.07, h: 2.44 },
    mount: 'wall', rooms: [...DOOR_ROOMS], finishKinds: ['wood', 'trim'], follows: ['wood'], opening: { kind: 'door', defaultSill: 0 },
    tags: ['door', 'sliding', 'pocket', 'space saving'],
    bbox: casedBox,
    draw: pocketDoor,
    symbol: (p, it) => {
      const { w, d } = p;
      const { hs } = swingOf(it);
      const lw = w - 2 * JAMB - 0.006;
      for (const x of [-1, 1]) p.rect(x * (w / 2 - JAMB / 2), 0, JAMB, d, 0, 'body', 'line');
      p.box(hs * (w / 2), -LT, hs * (w / 2 + lw), LT, 0, 'none', 'dash');
      p.rect(-hs * lw * 0.18, 0, lw, LT, 0, 'body', 'line');
    },
  }),
  def({
    id: 'door.barn', name: 'Barn door', category: 'door', size: { w: inch(36), d: 0.1, h: inch(80) }, min: { w: 0.6, h: 1.9 }, max: { w: 1.4, h: 2.44 },
    mount: 'wall', rooms: [...DOOR_ROOMS], finishKinds: ['wood'], follows: ['wood'], opening: { kind: 'door', defaultSill: 0 },
    tags: ['door', 'sliding', 'barn', 'track', 'rustic'],
    bbox: (s) => ({ w: 2 * s.w + 0.1, d: s.d + 0.12, h: s.h + 0.23 }),
    draw: barnDoor,
    symbol: (p, it) => {
      const { w, d } = p;
      const { s, hs } = swingOf(it);
      for (const x of [-1, 1]) p.rect(x * (w / 2 - JAMB / 2), 0, JAMB, d, 0, 'body', 'line');
      const z = (s * d) / 2 + s * 0.042;
      p.line(-hs * (w / 2 + 0.05), (s * d) / 2 + s * 0.006, hs * (1.5 * w + 0.05), (s * d) / 2 + s * 0.006, 'dash');
      p.rect(0, z, w + 0.1, 0.035, 0, 'body', 'line');
      p.rect(hs * w, z, w + 0.1, 0.035, 0, 'none', 'dash');
    },
  }),
  def({
    id: 'door.slider', name: 'Patio slider', category: 'door', size: { w: inch(72), d: 0.15, h: inch(80) }, min: { w: 1.5, h: 1.95 }, max: { w: 3.0, h: 2.44 },
    mount: 'wall', rooms: ['living', 'dining', 'kitchen', 'bedroom', 'studio'], finishKinds: ['trim', 'metal'], follows: ['body'], opening: { kind: 'door', defaultSill: 0 },
    tags: ['door', 'sliding glass', 'patio', 'exterior'],
    bbox: casedBox,
    draw: patioSlider,
    symbol: (p, it) => slidePlan(p, it),
  }),
  def({
    id: 'door.bifold', name: 'Bifold closet door', category: 'door', size: { w: inch(48), d: 0.1, h: inch(80) }, min: { w: 0.6, h: 1.9 }, max: { w: 1.83, h: 2.44 },
    mount: 'wall', rooms: ['closet', 'bedroom', 'hall', 'laundry'], finishKinds: ['wood', 'trim'], follows: ['wood'], opening: { kind: 'door', defaultSill: 0 },
    tags: ['door', 'closet', 'folding', 'bifold'],
    bbox: casedBox,
    draw: bifold,
    symbol: (p, it) => {
      const { w, d } = p;
      const { s } = swingOf(it);
      for (const x of [-1, 1]) p.rect(x * (w / 2 - JAMB / 2), 0, JAMB, d, 0, 'body', 'line');
      const pairs = w > 1.05 ? 2 : 1, span = (w - 2 * JAMB) / (pairs === 2 ? 2 : 1), lp = span / 2;
      const y0 = (s * d) / 2, a = Math.PI / 3;
      const vs = pairs === 2 ? [-1, 1] : [-1];
      for (const e of vs) {
        const x0 = e * (w / 2 - JAMB);
        p.poly([[x0, y0], [x0 - e * lp * Math.cos(a), y0 + s * lp * Math.sin(a)], [x0 - e * 2 * lp * Math.cos(a), y0]], false, 'none', 'line');
      }
    },
  }),
  def({
    id: 'opening.arch', name: 'Arched opening', category: 'door', size: { w: inch(48), d: 0.1, h: inch(90) }, min: { w: 0.7, h: 1.9 }, max: { w: 3.0, h: 2.7 },
    mount: 'wall', rooms: [...DOOR_ROOMS], finishKinds: ['trim', 'wall'], follows: ['body'], opening: { kind: 'opening', defaultSill: 0 },
    tags: ['arch', 'cased opening', 'archway', 'passage'],
    bbox: (s) => ({ w: s.w + 2 * ARCH_CW, d: s.d + 2 * CASE_T, h: Math.max(s.h, archDims(s.w, s.h).crown + ARCH_CW) }),
    draw: arch,
    symbol: (p) => {
      const { w, d } = p;
      for (const x of [-1, 1]) p.rect(x * (w / 2 + ARCH_CW / 2), 0, ARCH_CW, d + 2 * CASE_T, 0, 'body', 'thin');
      p.line(-w / 2, -d / 2, w / 2, -d / 2, 'dash');
      p.line(-w / 2, d / 2, w / 2, d / 2, 'dash');
    },
  }),
];
