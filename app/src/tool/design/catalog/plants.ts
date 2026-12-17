// Plants: believable potted houseplants built from leaf cards (catalog/foliage.ts): an olive tree (twisting multi-stem
// trunk, clumps of narrow grey-green leaves), a clipped cone topiary in tiers, a fiddle-leaf fig (bare trunk, big
// violin-shaped leaves in a spiral), a snake plant (stiff folded blades) and a trailing pothos. All the foliage is
// one 'plant' slot (one merged mesh per LOD, solid cores inside the clumps), so blueprint draws each plant as one clean
// ink silhouette like the reference drawing; photo mode sees the individual leaves. LOD 0 (thumbnails, far away) keeps
// cores and a light leaf cover; LOD 2 adds leaves and segments.
import { def } from './define';
import { clump, leaf, leafSegs, LEAF, shingle } from './foliage';
import type { Kit, V3 } from './kit';
import { pot, SOIL } from './parts';
import type { Plan } from './plan2d';


function potSize(k: Kit) {
  const r = Math.min(k.w, k.d) * 0.3, h = Math.min(0.42, k.h * 0.24);
  return { r, h };
}

/** Leaf count for the detail level (`n` at LOD 1). */
const count = (k: Kit, n: number) => Math.max(1, Math.round(n * (k.lod === 0 ? 0.3 : k.lod === 2 ? 1.6 : 1)));

/** A wobbly path from a to b (trunks, stems), `bend` sideways at most. */
function wobble(k: Kit, a: V3, b: V3, n: number, bend: number): V3[] {
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, s = Math.sin(Math.PI * t);
    const jx = i === 0 || i === n ? 0 : (k.rand() - 0.5) * 2 * bend * s;
    const jz = i === 0 || i === n ? 0 : (k.rand() - 0.5) * 2 * bend * s;
    out.push([a[0] + (b[0] - a[0]) * t + jx, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t + jz]);
  }
  return out;
}

/** Olive tree: two or three stems twisting up from the pot, branching into clumps of narrow leaves. */
function oliveTree(k: Kit) {
  const { w, d, h } = k;
  const ps = potSize(k);
  const soil = pot(k, ps.r, ps.h);
  const R = Math.min(w, d) / 2;
  const y0 = soil + (h - soil) * 0.36; // underside of the crown
  const cy = (y0 + h) / 2, ry = (h - y0) / 2;
  const fork = y0 + ry * 0.15;
  // clumps: one high in the middle, a ring round it, a few lower and further out
  const lr = Math.min(0.1, R * 0.24, ry * 0.5);
  const cr = Math.min(R * 0.42, ry * 0.5);
  const cl: [number, number, number, number][] = [[0, cy + ry * 0.42, 0, cr * 0.9]];
  const ring = k.lod === 0 ? 4 : 6;
  for (let i = 0; i < ring; i++) {
    const a = i * ((Math.PI * 2) / ring) + 0.4 + (k.rand() - 0.5) * 0.5;
    const rr = Math.max(0, R - cr * 0.85 - lr * 0.5) * (0.85 + k.rand() * 0.15);
    cl.push([Math.cos(a) * rr, cy + ry * (i % 2 ? 0.12 : -0.18) + (k.rand() - 0.5) * ry * 0.15, Math.sin(a) * rr, cr * (0.8 + k.rand() * 0.25)]);
  }
  if (k.lod > 0) for (let i = 0; i < 2; i++) {
    const a = 1.3 + i * 3.1;
    cl.push([Math.cos(a) * R * 0.25, cy + ry * 0.05, Math.sin(a) * R * 0.25, cr * 0.85]);
  }
  // stems: two or three, twisting round each other up to the fork
  const stems = h > 1.2 ? 3 : 2;
  const tops: V3[] = [];
  for (let s = 0; s < stems; s++) {
    const a = (s / stems) * Math.PI * 2 + 0.3;
    const base: V3 = [Math.cos(a) * ps.r * 0.12, soil - 0.01, Math.sin(a) * ps.r * 0.12];
    const top: V3 = [Math.cos(a + 1.6) * 0.03, fork, Math.sin(a + 1.6) * 0.03];
    tops.push(top);
    const pts: V3[] = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6, tw = a + t * 2.2;
      const rr = 0.022 + 0.015 * Math.sin(Math.PI * t);
      pts.push([base[0] * (1 - t) + top[0] * t + Math.cos(tw) * rr * Math.sin(Math.PI * t), base[1] + (top[1] - base[1]) * t, base[2] * (1 - t) + top[2] * t + Math.sin(tw) * rr * Math.sin(Math.PI * t)]);
    }
    k.tube('wood', pts, Math.min(0.022, 0.012 + h * 0.004), 14, 7);
  }
  // branches from the fork to every clump
  cl.forEach(([x, y, z], i) => {
    const from = tops[i % tops.length];
    const mid: V3 = [(from[0] + x) * 0.5 + (k.rand() - 0.5) * 0.05, (from[1] + y) * 0.5 + 0.04, (from[2] + z) * 0.5 + (k.rand() - 0.5) * 0.05];
    k.tube('wood', [from, mid, [x, y, z]], 0.009, 8, 5);
  });
  const segs = leafSegs(k, 1);
  for (const [x, y, z, r] of cl) clump(k, [x, y, z], r, { n: count(k, Math.round(420 * (r / 0.2) ** 2)), len: [lr * 0.6, lr], widK: 0.27, shape: LEAF.lance, segs, droop: 0.2, cup: 0.25, core: 0.62, flat: 0.78, lift: -0.05, out: 0.3 });
}

/** Clipped topiary cone in three tiers: solid cones under a cover of small leaves. */
function coneTree(k: Kit) {
  const { w, d, h } = k;
  const ps = potSize(k);
  const soil = pot(k, ps.r, ps.h);
  const R = (Math.min(w, d) / 2) * 0.98;
  const trunk = soil + Math.min(0.15, (h - soil) * 0.12);
  k.rod('wood', [0, soil, 0], [0, trunk + 0.05, 0], 0.02, 0.018, 8);
  const span = h - trunk;
  const tiers = [[0, 0.5, 1.0], [0.3, 0.45, 0.78], [0.56, 0.44, 0.55]] as const;
  const lr = Math.min(0.06, R * 0.18);
  const segs = leafSegs(k, 1);
  for (const [y0, hh, rr] of tiers) {
    const base = trunk + span * y0, th = span * hh, rb = R * rr - lr * 0.7;
    k.cyl('plant', 0.001, rb * 0.9, th * 0.97, 0, base, 0, 16);
    // leaves on the cone's surface, pointing out and up (density by area)
    const n = count(k, Math.round(5200 * rb * th));
    for (let i = 0; i < n; i++) {
      const t = Math.sqrt(k.rand()) * 0.96; // more toward the wide bottom
      const y = base + th * (1 - t);
      const r0 = rb * t;
      const a = k.rand() * Math.PI * 2;
      const out: V3 = [Math.cos(a), 0, Math.sin(a)];
      const len = lr * (0.6 + 0.4 * k.rand());
      const nrm: V3 = [out[0], rb / th, out[2]];
      leaf(k, [out[0] * r0 * 0.92, y, out[2] * r0 * 0.92], shingle(nrm, k.rand, 0.25, 0.35), { len, wid: len * 0.55, shape: LEAF.oval, segs, droop: 0.08, cup: 0.3 }, nrm);
    }
  }
}

/** Fiddle-leaf fig: a slim trunk bare at the bottom, big violin-shaped leaves spiralling up, the top ones upright. */
function fiddle(k: Kit) {
  const { w, d, h } = k;
  const ps = potSize(k);
  const soil = pot(k, ps.r, ps.h);
  const R = Math.min(w, d) / 2;
  const topY = h * 0.86;
  const trunk = wobble(k, [0, soil - 0.01, 0], [0.025, topY, -0.01], 5, 0.03);
  k.tube('wood', trunk, 0.014, 16, 7);
  const at = (y: number): V3 => {
    // the trunk's position at height y (linear between its points)
    for (let i = 0; i < trunk.length - 1; i++) {
      const [a, b] = [trunk[i], trunk[i + 1]];
      if (y <= b[1] || i === trunk.length - 2) {
        const t = Math.max(0, Math.min(1, (y - a[1]) / Math.max(1e-6, b[1] - a[1])));
        return [a[0] + (b[0] - a[0]) * t, y, a[2] + (b[2] - a[2]) * t];
      }
    }
    return trunk[trunk.length - 1];
  };
  const n = k.lod === 0 ? 12 : k.lod === 2 ? 46 : 34;
  const segs = leafSegs(k, 4);
  const y0 = soil + (h - soil) * 0.3;
  const big = Math.min(0.38, R * 0.95, (h - soil) * 0.26);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const y = y0 + (topY - y0) * Math.pow(t, 0.85);
    const a = i * 2.39996 + (k.rand() - 0.5) * 0.3;
    const out: V3 = [Math.cos(a), 0, Math.sin(a)];
    const len = big * (0.95 - 0.45 * t) * (0.85 + 0.3 * k.rand());
    // lower leaves held out and drooping, upper leaves rising, the topmost nearly upright
    const pitch = -0.25 + 1.25 * t * t + (k.rand() - 0.5) * 0.3;
    const c = at(y);
    const stalk = 0.035 + 0.02 * (1 - t);
    const base: V3 = [c[0] + out[0] * stalk, y + stalk * 0.5, c[2] + out[2] * stalk];
    if (k.lod > 0) k.rod('wood', c, base, 0.004, 0.003, 4);
    const dir: V3 = [out[0] * Math.cos(pitch), Math.sin(pitch), out[2] * Math.cos(pitch)];
    leaf(k, base, dir, { len, wid: len * 0.64, shape: LEAF.fiddle, segs, droop: 0.1 + 0.08 * (1 - t), cup: 0.16, roll: (k.rand() - 0.5) * 0.7 });
  }
  // the crown's last leaves: a small upright tuft
  for (let i = 0; i < (k.lod === 0 ? 2 : 4); i++) {
    const a = i * 1.7 + 0.5;
    const len = big * 0.42;
    leaf(k, trunk[trunk.length - 1], [Math.cos(a) * 0.35, 1, Math.sin(a) * 0.35], { len, wid: len * 0.6, shape: LEAF.fiddle, segs, droop: 0.05, cup: 0.3 }, [Math.cos(a), 0.2, Math.sin(a)]);
  }
}

/** Snake plant: stiff, folded blades of different heights, the outer ones leaning out a little. */
function snake(k: Kit) {
  const { w, d, h } = k;
  const r = Math.min(w, d) * 0.34, ph = Math.min(0.3, h * 0.32);
  k.lathe('pot', [[0.001, 0], [r * 0.95, 0], [r, 0.01], [r, ph], [r * 0.9, ph], [r * 0.9, ph - 0.01]], 0, 0, 0, 28, true);
  k.tinted(SOIL, 0.97, () => k.cyl('pot', r * 0.9, r * 0.9, 0.004, 0, ph - 0.014, 0, 24));
  const n = k.lod === 0 ? 6 : k.lod === 2 ? 15 : 11;
  const segs = leafSegs(k, 5);
  const R = Math.min(w, d) / 2;
  const bw = Math.min(0.075, R * 0.36);
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996 + (k.rand() - 0.5) * 0.4, rr = r * 0.62 * Math.sqrt((i + 0.5) / n);
    const out: V3 = [Math.cos(a), 0, Math.sin(a)];
    const inner = 1 - rr / (r * 0.62);
    const bh = (h - ph + 0.01) * (0.6 + 0.4 * inner) * (0.85 + 0.15 * k.rand());
    const lean = 0.06 + 0.24 * (1 - inner) * k.rand();
    const ok = leaf(k, [out[0] * rr, ph - 0.012, out[2] * rr], [out[0] * lean, 1, out[2] * lean], { len: bh, wid: bw * (0.75 + 0.35 * k.rand()), shape: LEAF.blade, segs, droop: -0.04, cup: 0.32, roll: (k.rand() - 0.5) * 1.6 }, [out[0], 0, out[2]]);
    if (!ok) leaf(k, [out[0] * rr * 0.5, ph - 0.012, out[2] * rr * 0.5], [0, 1, 0], { len: bh * 0.8, wid: bw * 0.8, shape: LEAF.blade, segs, droop: 0, cup: 0.32 }, [out[0], 0, out[2]]);
  }
}

/** Pothos: a mound of heart-shaped leaves on vines that arch over the rim and trail down the pot. */
function smallPlant(k: Kit) {
  const { w, d, h } = k;
  const r = Math.min(w, d) * 0.32, ph = h * 0.45;
  const soil = pot(k, r, ph);
  const R = Math.min(w, d) / 2;
  const lr = Math.min(0.075, R * 0.55, (h - soil) * 0.45);
  const segs = leafSegs(k, 4);
  // far away (LOD 0) a low mound stands in for the leaves under the top ones
  if (k.lod === 0) k.ball('plant', r * 0.6, (h - soil) * 0.3, r * 0.6, 0, soil + (h - soil) * 0.15, 0, 10);
  const vines = k.lod === 0 ? 4 : k.lod === 2 ? 8 : 6;
  for (let v = 0; v < vines; v++) {
    const a = (v / vines) * Math.PI * 2 + k.rand() * 0.6;
    const out: V3 = [Math.cos(a), 0, Math.sin(a)];
    const peak = soil + (h - soil) * (0.45 + 0.4 * k.rand());
    const trail = v % 2 === 1; // every other vine hangs over the rim
    const pts: V3[] = trail
      ? [[out[0] * r * 0.2, soil, out[2] * r * 0.2], [out[0] * r * 0.65, peak * 0.85 + soil * 0.15, out[2] * r * 0.65], [out[0] * (R - 0.012), soil - 0.005, out[2] * (R - 0.012)], [out[0] * (R - 0.014), Math.max(0.03, soil - ph * 0.6), out[2] * (R - 0.014)]]
      : [[out[0] * r * 0.15, soil, out[2] * r * 0.15], [out[0] * r * 0.4, (soil + peak) / 2, out[2] * r * 0.4], [out[0] * r * 0.7, peak, out[2] * r * 0.7]];
    if (k.lod > 0) k.tube('plant', pts, 0.0022, 10, 4);
    // leaves along the vine, alternating sides, facing up and out
    const nl = trail ? 4 : 3;
    for (let j = 0; j < nl; j++) {
      const s = (j + 0.6) / nl;
      const seg = Math.min(pts.length - 2, Math.floor(s * (pts.length - 1)));
      const f = s * (pts.length - 1) - seg;
      const p: V3 = [0, 1, 2].map((q) => pts[seg][q] + (pts[seg + 1][q] - pts[seg][q]) * f) as unknown as V3;
      const side = j % 2 ? 1 : -1;
      const tang: V3 = [-out[2] * side, 0, out[0] * side];
      const dir: V3 = [out[0] * 0.8 + tang[0] * 0.6, trail && s > 0.5 ? -0.9 : 0.25, out[2] * 0.8 + tang[2] * 0.6];
      const len = lr * (0.7 + 0.3 * k.rand()) * (trail && s > 0.6 ? 0.8 : 1);
      leaf(k, p, dir, { len, wid: len * 0.72, shape: LEAF.heart, segs, droop: 0.14, cup: 0.2, roll: (k.rand() - 0.5) * 0.8 }, trail && s > 0.5 ? out : [0, 1, 0]);
    }
  }
  // a few leaves on the top of the mound
  for (let i = 0; i < (k.lod === 0 ? 5 : k.lod === 2 ? 20 : 14); i++) {
    const a = i * 2.39996;
    const len = lr * (0.7 + 0.25 * k.rand());
    const up = 0.12 + 0.45 * ((i * 7) % 10) / 10;
    leaf(k, [Math.cos(a) * r * 0.35, soil + (h - soil) * up, Math.sin(a) * r * 0.3], [Math.cos(a), 0.55, Math.sin(a)], { len, wid: len * 0.72, shape: LEAF.heart, segs, droop: 0.15, cup: 0.2, roll: (k.rand() - 0.5) * 0.6 });
  }
}

function treePlan(p: Plan) {
  const R = Math.min(p.w, p.d) / 2;
  p.circle(0, 0, R, 'body', 'line');
  if (R > 0.15) {
    p.arc(0, 0, R * 0.62, -2.4, -0.6, 'thin');
    p.arc(0, 0, R * 0.62, 0.7, 2.2, 'thin');
  }
  p.circle(0, 0, Math.min(p.w, p.d) * 0.3, 'none', 'dash');
  p.circle(0, 0, 0.02, 'accent', 'thin');
}

const PLANT_ROOMS = ['living', 'bedroom', 'dining', 'office', 'studio', 'hall', 'kitchen'] as const;

export const plants = [
  def({
    id: 'plant.tree', name: 'Potted tree, round', category: 'plants', size: { w: 0.8, d: 0.8, h: 1.8 }, min: { w: 0.35, d: 0.35, h: 0.9 }, max: { w: 1.2, d: 1.2, h: 2.6 },
    mount: 'floor', rooms: [...PLANT_ROOMS], finishKinds: [], follows: ['pot'], tags: ['tree', 'plant', 'olive', 'ficus', 'stylised'],
    draw: oliveTree,
    symbol: treePlan,
  }),
  def({
    id: 'plant.cone', name: 'Potted tree, cone', category: 'plants', size: { w: 0.5, d: 0.5, h: 1.5 }, min: { w: 0.3, d: 0.3, h: 0.7 }, max: { w: 1.0, d: 1.0, h: 2.4 },
    mount: 'floor', rooms: [...PLANT_ROOMS, 'other'], finishKinds: [], follows: ['pot'], tags: ['tree', 'plant', 'cypress', 'topiary', 'conifer'],
    draw: coneTree,
    symbol: (p) => {
      const R = Math.min(p.w, p.d) / 2;
      p.circle(0, 0, R, 'body', 'line');
      p.circle(0, 0, R * 0.55, 'none', 'thin');
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        p.line(Math.cos(a) * R * 0.55, Math.sin(a) * R * 0.55, Math.cos(a) * R, Math.sin(a) * R, 'thin');
      }
    },
  }),
  def({
    id: 'plant.fiddle', name: 'Fiddle-leaf fig', category: 'plants', size: { w: 0.7, d: 0.7, h: 1.7 }, min: { w: 0.4, d: 0.4, h: 0.9 }, max: { w: 1.2, d: 1.2, h: 2.4 },
    mount: 'floor', rooms: [...PLANT_ROOMS], finishKinds: [], follows: ['pot'], tags: ['plant', 'ficus', 'leaves', 'houseplant'],
    draw: fiddle,
    symbol: (p) => {
      const R = Math.min(p.w, p.d) / 2;
      for (let i = 0; i < 7; i++) {
        const a = (i * Math.PI * 2) / 7;
        p.ellipse(Math.cos(a) * R * 0.55, Math.sin(a) * R * 0.55, R * 0.32, R * 0.22, 'body', 'thin');
      }
      p.circle(0, 0, Math.min(p.w, p.d) * 0.3, 'body', 'line');
    },
  }),
  def({
    id: 'plant.snake', name: 'Snake plant', category: 'plants', size: { w: 0.4, d: 0.4, h: 0.95 }, min: { w: 0.25, d: 0.25, h: 0.5 }, max: { w: 0.7, d: 0.7, h: 1.4 },
    mount: 'floor', rooms: [...PLANT_ROOMS, 'bath'], finishKinds: [], follows: ['pot'], tags: ['plant', 'sansevieria', 'houseplant'],
    draw: snake,
    symbol: (p) => {
      const r = Math.min(p.w, p.d) * 0.34;
      p.circle(0, 0, r, 'body', 'line');
      for (let i = 0; i < 6; i++) {
        const a = i * 2.39996;
        p.ellipse(Math.cos(a) * r * 0.4, Math.sin(a) * r * 0.4, 0.03, 0.008, 'body', 'thin');
      }
    },
  }),
  def({
    id: 'plant.small', name: 'Tabletop plant', category: 'plants', size: { w: 0.22, d: 0.22, h: 0.32 }, min: { w: 0.12, d: 0.12, h: 0.15 }, max: { w: 0.5, d: 0.5, h: 0.7 },
    mount: 'counter', rooms: [...PLANT_ROOMS, 'bath'], finishKinds: [], follows: ['pot'], tags: ['plant', 'pothos', 'succulent', 'herb', 'tabletop', 'trailing'],
    draw: smallPlant,
    symbol: (p) => {
      p.circle(0, 0, Math.min(p.w, p.d) * 0.48, 'body', 'line');
      p.circle(0, 0, Math.min(p.w, p.d) * 0.32, 'none', 'dash');
    },
  }),
];
