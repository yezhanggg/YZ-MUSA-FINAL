// Bedroom: beds (twin, full, queen, king), nightstand, wardrobe, dresser, tall chest, bed bench, crib.
import { def, sz } from './define';
import type { Kit } from './kit';
import { cushion, fronts, legs4, sqLegs } from './parts';
import type { Plan } from './plan2d';

// ------------------------------------------------------------------------------------------------ beds
function bedDims(w: number, d: number, h: number) {
  const hb = 0.075;
  const frameTop = Math.min(0.36, h * 0.33);
  const mt = Math.min(0.25, h * 0.23);
  const mattBot = frameTop - 0.08;
  const mattTop = mattBot + mt;
  const len = d - hb;
  const dd = len * 0.66; // duvet length from the foot
  return { hb, frameTop, mt, mattBot, mattTop, len, dd, np: w >= 1.3 ? 2 : 1 };
}

function bed(k: Kit) {
  const { w, d, h } = k;
  const b = bedDims(w, d, h);
  const zc = -d / 2 + b.hb + b.len / 2;
  // plinth (recessed) + side rails + headboard
  k.box('wood', w - 0.12, 0.08, b.len - 0.12, 0, 0, zc);
  k.rbox('wood', w, b.frameTop - 0.08, b.len, 0, 0.08, zc, 0.012);
  k.rbox('fabric', w, h, b.hb, 0, 0, -d / 2 + b.hb / 2, 0.02);
  if (k.lod > 0) {
    const n = Math.max(3, Math.round(w / 0.28));
    const sw = (w - 0.06) / n;
    const y0 = b.mattTop - 0.08, ch = h - 0.07 - y0;
    for (let i = 0; i < n; i++) k.rbox('fabric', sw - 0.008, ch, 0.03, -w / 2 + 0.03 + sw * (i + 0.5), y0, -d / 2 + b.hb + 0.012, 0.012);
  }
  // mattress, duvet with a turned-down edge, a runner at the foot
  k.rbox('mattress', w - 0.05, b.mt, b.len - 0.04, 0, b.mattBot, zc, 0.04);
  const dz = d / 2 - b.dd / 2;
  k.rbox('fabric', w + 0.012, b.mt * 0.82 + 0.03, b.dd, 0, b.mattTop - b.mt * 0.82, dz, 0.03);
  k.rbox('mattress', w + 0.02, 0.035, 0.22, 0, b.mattTop + 0.005, d / 2 - b.dd + 0.11, 0.015);
  if (k.lod > 0) k.rbox('accent', w + 0.026, b.mt * 0.82 + 0.045, 0.38, 0, b.mattTop - b.mt * 0.82 - 0.003, d / 2 - 0.3, 0.02);
  // pillows lean on the headboard; a small accent cushion in front
  const pw = (w - 0.16 - (b.np - 1) * 0.06) / b.np;
  for (let i = 0; i < b.np; i++) {
    const x = -w / 2 + 0.08 + pw / 2 + i * (pw + 0.06);
    cushion(k, 'mattress', pw, 0.14, 0.44, x, b.mattTop - 0.01, -d / 2 + b.hb + 0.3, 0.32, 0, 0.06);
  }
  if (k.lod > 0) cushion(k, 'accent', Math.min(0.5, w * 0.35), 0.28, 0.1, 0, b.mattTop + 0.02, -d / 2 + b.hb + 0.58, -0.5, 0, 0.04);
}

function bedPlan(p: Plan, h: number) {
  const { w, d } = p;
  const b = bedDims(w, d, h);
  p.outline(0.03);
  p.rect(0, -d / 2 + b.hb / 2, w, b.hb, 0.01);
  const pw = (w - 0.16 - (b.np - 1) * 0.06) / b.np;
  for (let i = 0; i < b.np; i++) p.rect(-w / 2 + 0.08 + pw / 2 + i * (pw + 0.06), -d / 2 + b.hb + 0.27, pw, 0.4, 0.08, 'body', 'thin');
  const top = d / 2 - b.dd;
  p.box(-w / 2, top, w / 2, d / 2, 0.025);
  p.line(-w / 2, top + 0.22, w / 2, top + 0.22, 'thin');
  const f = Math.min(0.42, w * 0.28);
  p.poly([[w / 2 - f, top + 0.22], [w / 2, top + 0.22], [w / 2, top + 0.22 + f]], true, 'body', 'thin');
  p.line(-w / 2, d / 2 - 0.49, w / 2, d / 2 - 0.49, 'dash');
}

// ------------------------------------------------------------------------------------------------ casegoods
function nightstand(k: Kit) {
  const { w, d, h } = k;
  const lh = Math.min(0.12, h * 0.2), top = 0.022;
  legs4(k, 'wood', w, d, lh, 0.04, 0.014);
  k.box('wood', w, h - lh - top, d - 0.019, 0, lh, -0.0095);
  k.rbox('wood', w + 0.01, top, d, 0, h - top, 0, 0.005);
  fronts(k, 'wood', -w / 2 + 0.015, lh + 0.012, w - 0.03, h - lh - top - 0.024, d / 2 - 0.019, 1, 2, 'bar');
}

function wardrobe(k: Kit) {
  const { w, d, h } = k;
  const plinth = 0.08, crown = 0.035;
  k.box('body', w - 0.04, plinth, d - 0.06, 0, 0, -0.03);
  k.box('body', w, h - plinth - crown, d - 0.019, 0, plinth, -0.0095);
  k.rbox('body', w + 0.01, crown, d, 0, h - crown, 0, 0.004);
  const n = Math.max(1, Math.round(w / 0.5));
  fronts(k, 'body', -w / 2, plinth, w, h - plinth - crown, d / 2 - 0.019, n, 1, 'bar', { handleY: Math.min(1.1, h * 0.5) });
}

function wardrobePlan(p: Plan) {
  const { w, d } = p;
  p.outline(0);
  p.line(-w / 2, d / 2 - 0.022, w / 2, d / 2 - 0.022, 'line');
  p.line(-w / 2 + 0.04, -0.03, w / 2 - 0.04, -0.03, 'dash');
  if (p.w > 0.5) for (let x = -w / 2 + 0.14; x < w / 2 - 0.08; x += 0.16) p.line(x - 0.04, -0.03 - d * 0.28, x + 0.04, -0.03 + d * 0.28, 'thin');
}

function dresser(k: Kit, cols: number, rows: number, topRow: number) {
  const { w, d, h } = k;
  const lh = Math.min(0.14, h * 0.15), top = 0.025;
  legs4(k, 'wood', w, d, lh, 0.045, 0.018);
  k.box('wood', w, h - lh - top, d - 0.019, 0, lh, -0.0095);
  k.rbox('wood', w + 0.012, top, d + 0.005, 0, h - top, 0, 0.005);
  const body = h - lh - top - 0.02;
  const rowH = body / (rows + (topRow ? 1 : 0) * 0.7);
  const y0 = lh + 0.01;
  fronts(k, 'wood', -w / 2 + 0.012, y0, w - 0.024, rowH * rows, d / 2 - 0.019, cols, rows, 'knob');
  if (topRow) fronts(k, 'wood', -w / 2 + 0.012, y0 + rowH * rows, w - 0.024, body - rowH * rows, d / 2 - 0.019, topRow, 1, 'knob');
}

function bedBench(k: Kit) {
  const { w, d, h } = k;
  const t = 0.1;
  sqLegs(k, 'wood', w, d, h - t + 0.01, 0.02, 0.04);
  k.box('wood', w - 0.1, 0.03, d - 0.1, 0, 0.12, 0);
  const n = k.lod > 0 ? Math.max(1, Math.round(w / 0.6)) : 1, cw = w / n;
  for (let i = 0; i < n; i++) k.rbox('fabric', cw - (n > 1 ? 0.008 : 0), t, d, -w / 2 + cw * (i + 0.5), h - t, 0, 0.035);
}

function crib(k: Kit) {
  const { w, d, h } = k;
  const post = 0.045, railH = 0.035, y0 = 0.25;
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) k.rbox('wood', post, h, post, a * (w / 2 - post / 2), 0, b * (d / 2 - post / 2), 0.006);
  const step = k.lod === 0 ? 0.15 : 0.08;
  for (const s of [-1, 1]) {
    const z = s * (d / 2 - post / 2), x = s * (w / 2 - post / 2);
    k.box('wood', w - 2 * post, railH, 0.03, 0, h - railH - 0.02, z);
    k.box('wood', w - 2 * post, railH, 0.03, 0, y0, z);
    k.box('wood', 0.03, railH, d - 2 * post, x, h - railH - 0.02, 0);
    k.box('wood', 0.03, railH, d - 2 * post, x, y0, 0);
    for (let p = -w / 2 + post + step / 2; p < w / 2 - post; p += step) k.box('wood', 0.018, h - 0.02 - railH - y0 - railH, 0.018, p, y0 + railH, z);
    for (let p = -d / 2 + post + step / 2; p < d / 2 - post; p += step) k.box('wood', 0.018, h - 0.02 - railH - y0 - railH, 0.018, x, y0 + railH, p);
  }
  k.box('wood', w - 2 * post, 0.02, d - 2 * post, 0, y0 + 0.02, 0);
  k.rbox('mattress', w - 2 * post - 0.01, 0.12, d - 2 * post - 0.01, 0, y0 + 0.04, 0, 0.03);
  if (k.lod > 0) k.rbox('accent', (w - 2 * post) * 0.45, 0.025, d - 2 * post - 0.03, w * 0.15, y0 + 0.16, 0, 0.012);
}

const BED = (id: string, name: string, wIn: number, dIn: number, hIn: number, tags: string[]) =>
  def({
    id, name, category: 'bedroom', size: sz(wIn, dIn, hIn), min: { h: 0.75 }, max: { h: 1.4 },
    mount: 'floor', rooms: ['bedroom', 'studio'], clearance: { side: 0.61, front: 0.61 }, finishKinds: ['wood', 'fabric'], follows: ['wood', 'fabric'],
    tags: ['bed', 'sleep', ...tags],
    draw: bed,
    symbol: (p, it) => bedPlan(p, it.size.h),
  });

export const bedroom = [
  BED('bed.twin', 'Twin bed', 41, 81, 40, ['single', '38x75 mattress']),
  BED('bed.full', 'Full bed', 56, 81, 44, ['double', '54x75 mattress']),
  BED('bed.queen', 'Queen bed', 63, 86, 46, ['60x80 mattress']),
  BED('bed.king', 'King bed', 79, 86, 48, ['76x80 mattress']),
  def({
    id: 'nightstand', name: 'Nightstand', category: 'bedroom', size: sz(20, 16, 24), min: { w: 0.35, d: 0.3, h: 0.45 }, max: { w: 0.8, d: 0.55, h: 0.8 },
    mount: 'floor', rooms: ['bedroom', 'studio'], finishKinds: ['wood', 'cabinet'], follows: ['wood'],
    tags: ['bedside table', 'drawers'],
    draw: nightstand,
    symbol: (p) => {
      p.outline(0.015);
      p.line(-p.w / 2 + 0.02, p.d / 2 - 0.03, p.w / 2 - 0.02, p.d / 2 - 0.03);
    },
  }),
  def({
    id: 'wardrobe', name: 'Wardrobe', category: 'bedroom', size: sz(48, 24, 84), min: { w: 0.5, d: 0.5, h: 1.6 }, max: { w: 3.6, d: 0.7, h: 2.6 },
    mount: 'floor', rooms: ['bedroom', 'closet', 'hall', 'studio'], clearance: { front: 0.91 }, finishKinds: ['cabinet', 'wood'], follows: ['body'],
    tags: ['armoire', 'closet', 'storage'],
    draw: wardrobe,
    symbol: wardrobePlan,
  }),
  def({
    id: 'dresser', name: 'Dresser', category: 'bedroom', size: sz(60, 19, 32), min: { w: 0.8, d: 0.4, h: 0.7 }, max: { w: 2.0, d: 0.6, h: 1.0 },
    mount: 'floor', rooms: ['bedroom', 'studio'], clearance: { front: 0.91 }, finishKinds: ['wood', 'cabinet'], follows: ['wood'],
    tags: ['drawers', 'chest', 'storage', '6 drawer'],
    draw: (k) => dresser(k, 2, 3, 0),
    symbol: (p) => {
      p.outline(0.01);
      p.line(-p.w / 2 + 0.02, p.d / 2 - 0.03, p.w / 2 - 0.02, p.d / 2 - 0.03);
      p.line(0, p.d / 2 - 0.03, 0, p.d / 2, 'thin');
    },
  }),
  def({
    id: 'chest.tall', name: 'Tall chest', category: 'bedroom', size: sz(34, 19, 48), min: { w: 0.6, h: 1.0 }, max: { w: 1.2, h: 1.5 },
    mount: 'floor', rooms: ['bedroom', 'closet', 'studio'], clearance: { front: 0.91 }, finishKinds: ['wood', 'cabinet'], follows: ['wood'],
    tags: ['drawers', 'highboy', 'storage'],
    draw: (k) => dresser(k, 1, 4, 2),
    symbol: (p) => {
      p.outline(0.01);
      p.line(-p.w / 2 + 0.02, p.d / 2 - 0.03, p.w / 2 - 0.02, p.d / 2 - 0.03);
    },
  }),
  def({
    id: 'bench.bed', name: 'Bed bench', category: 'bedroom', size: sz(48, 16, 18), min: { w: 0.7, d: 0.35 }, max: { w: 2.0, d: 0.6 },
    mount: 'floor', rooms: ['bedroom', 'hall', 'studio'], finishKinds: ['fabric', 'wood'], follows: ['fabric', 'wood'],
    tags: ['bench', 'end of bed', 'upholstered'],
    draw: bedBench,
    symbol: (p) => {
      p.outline(0.035);
      p.rect(0, 0, p.w - 0.06, p.d - 0.06, 0.03, 'none', 'thin');
    },
  }),
  def({
    id: 'crib', name: 'Crib', category: 'bedroom', size: sz(54, 30, 38), mount: 'floor', rooms: ['bedroom'], clearance: { front: 0.6 },
    finishKinds: ['wood'], follows: ['wood'], tags: ['baby', 'nursery', 'cot'],
    draw: crib,
    symbol: (p) => {
      p.outline(0.01);
      p.rect(0, 0, p.w - 0.09, p.d - 0.09, 0.02, 'body', 'thin');
      for (let x = -p.w / 2 + 0.08; x < p.w / 2 - 0.05; x += 0.08) {
        p.line(x, -p.d / 2, x, -p.d / 2 + 0.045, 'thin');
        p.line(x, p.d / 2 - 0.045, x, p.d / 2, 'thin');
      }
    },
  }),
];
