// Harness only (temporary): a mock cut-away cottage to tune the style before the 3D scene (D3) and the catalog
// (D5) land. Walls are boxes cut around openings, items are tagged like the real scene (part meshes { kind, part },
// the item root { kind, id }). Catalog pieces are used when catalog/ has them, stand-ins otherwise.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { BuildCtx, CatalogItem, MeshTag, Part } from '../../contracts';
import { blankDoc, newId, type DesignDoc, type Item } from '../../model';
import type { StyleCtx } from '../materials';

// ------------------------------------------------------------------ catalog pieces, if catalog/ is there

const mods = import.meta.glob<Record<string, unknown>>(['../../catalog/*.ts', '!../../catalog/*.test.ts'], { eager: true });
const isCat = (v: unknown): v is CatalogItem => !!v && typeof v === 'object' && typeof (v as CatalogItem).build === 'function' && typeof (v as CatalogItem).id === 'string';
export const CATALOG = new Map<string, CatalogItem>();
for (const m of Object.values(mods))
  for (const v of Object.values(m)) if (Array.isArray(v)) for (const c of v) if (isCat(c)) CATALOG.set(c.id, c);

// ------------------------------------------------------------------ helpers

type Build = (it: Item, ctx: BuildCtx) => THREE.Object3D;

function part(g: THREE.Group, p: Part, ctx: BuildCtx, geo: THREE.BufferGeometry, x = 0, y = 0, z = 0, kind: MeshTag['kind'] = 'item') {
  const m = new THREE.Mesh(geo, ctx.mat(p));
  m.position.set(x, y, z);
  m.userData.tag = { kind, part: p };
  g.add(m);
  return m;
}
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const rbox = (w: number, h: number, d: number, r = 0.03) => new RoundedBoxGeometry(w, h, d, 2, r);

// ------------------------------------------------------------------ stand-ins

const STANDIN: Record<string, Build> = {
  // A round paper lantern on a cord.
  'light.lantern': (it, ctx) => {
    const g = new THREE.Group();
    const r = it.size.w / 2;
    part(g, 'paper', ctx, new THREE.SphereGeometry(r, 32, 20), 0, r, 0);
    // the paper ribs
    for (let k = -2; k <= 2; k++) {
      const yy = r + (k * r) / 3;
      const rr = Math.sqrt(Math.max(0, r * r - (yy - r) ** 2)) + 0.002;
      part(g, 'paper', ctx, new THREE.TorusGeometry(rr, 0.003, 4, 40).rotateX(Math.PI / 2), 0, yy, 0);
    }
    part(g, 'metal', ctx, new THREE.CylinderGeometry(0.004, 0.004, 0.6, 6), 0, r * 2 + 0.3, 0);
    part(g, 'light', ctx, new THREE.SphereGeometry(0.04, 12, 8), 0, r, 0);
    return g;
  },
  // A floor lamp: base, pole, drum shade.
  'light.floor': (it, ctx) => {
    const g = new THREE.Group();
    const h = it.size.h;
    part(g, 'metal', ctx, new THREE.CylinderGeometry(0.14, 0.15, 0.03, 32), 0, 0.015, 0);
    part(g, 'metal', ctx, new THREE.CylinderGeometry(0.012, 0.012, h - 0.3, 8), 0, (h - 0.3) / 2, 0);
    part(g, 'paper', ctx, new THREE.CylinderGeometry(0.17, 0.22, 0.3, 32, 1, true), 0, h - 0.15, 0).material = ctx.mat('paper');
    part(g, 'light', ctx, new THREE.SphereGeometry(0.05, 12, 8), 0, h - 0.18, 0);
    return g;
  },
  // A stylised tree in a pot (ink foliage like the reference).
  'plant.tree': (it, ctx) => {
    const g = new THREE.Group();
    const h = it.size.h;
    const pr = it.size.w * 0.28;
    part(g, 'pot', ctx, new THREE.CylinderGeometry(pr, pr * 0.8, pr * 1.6, 28), 0, pr * 0.8, 0);
    part(g, 'wood', ctx, new THREE.CylinderGeometry(0.02, 0.028, h * 0.55, 8), 0, pr * 1.6 + h * 0.27, 0);
    const blobs: [number, number, number, number][] = [
      [0, 0.72, 0, 0.26], [0.16, 0.62, 0.08, 0.2], [-0.15, 0.6, -0.05, 0.21], [0.05, 0.86, -0.1, 0.2], [-0.06, 0.8, 0.14, 0.18], [0.12, 0.9, 0.1, 0.15],
    ];
    for (const [x, y, z, r] of blobs) part(g, 'plant', ctx, new THREE.IcosahedronGeometry(r * it.size.w * 1.6, 1), x * it.size.w * 1.6, y * h, z * it.size.w * 1.6);
    return g;
  },
  // A framed artwork hanging on a wall; front = +z.
  'decor.art': (it, ctx) => {
    const g = new THREE.Group();
    const { w, h, d } = it.size;
    const f = 0.04;
    part(g, 'wood', ctx, box(w, f, d), 0, h - f / 2, 0);
    part(g, 'wood', ctx, box(w, f, d), 0, f / 2, 0);
    part(g, 'wood', ctx, box(f, h - 2 * f, d), -w / 2 + f / 2, h / 2, 0);
    part(g, 'wood', ctx, box(f, h - 2 * f, d), w / 2 - f / 2, h / 2, 0);
    part(g, 'body', ctx, box(w - 2 * f, h - 2 * f, d * 0.5), 0, h / 2, -d * 0.2);
    part(g, 'accent', ctx, new THREE.CircleGeometry(Math.min(w, h) * 0.26, 40), -w * 0.12, h * 0.52, d * 0.06);
    part(g, 'accent', ctx, box(w * 0.36, h * 0.12, 0.004), w * 0.16, h * 0.3, d * 0.06);
    return g;
  },
  // A wall mini-split AC; front = +z.
  'hvac.minisplit': (it, ctx) => {
    const g = new THREE.Group();
    const { w, h, d } = it.size;
    part(g, 'body', ctx, rbox(w, h, d, 0.035), 0, h / 2, 0);
    part(g, 'body', ctx, box(w * 0.86, 0.012, 0.02), 0, h * 0.2, d / 2);
    part(g, 'metal', ctx, box(0.05, 0.012, 0.004), w * 0.38, h * 0.7, d / 2 + 0.002);
    return g;
  },
  // A queen bed: base, mattress, two pillows, a throw.
  'bed.queen': (it, ctx) => {
    const g = new THREE.Group();
    const { w, d } = it.size;
    part(g, 'wood', ctx, box(w, 0.3, d), 0, 0.15, 0);
    part(g, 'wood', ctx, box(w, 0.9, 0.06), 0, 0.45, -d / 2 + 0.03);
    part(g, 'mattress', ctx, rbox(w - 0.06, 0.24, d - 0.12, 0.04), 0, 0.42, 0.03);
    for (const s of [-1, 1]) part(g, 'fabric', ctx, rbox(w * 0.38, 0.12, 0.36, 0.05), (s * w) / 4.4, 0.6, -d / 2 + 0.32);
    part(g, 'accent', ctx, rbox(w + 0.02, 0.05, d * 0.32, 0.02), 0, 0.55, d / 2 - d * 0.18);
    return g;
  },
  // A grid-pane window in a wall (opening); front = +z, centred on the wall thickness.
  'window.grid': (it, ctx) => {
    const g = new THREE.Group();
    const { w, h, d } = it.size;
    const f = 0.05;
    const add = (p: Part, geo: THREE.BufferGeometry, x: number, y: number, z: number) => part(g, p, ctx, geo, x, y, z, 'opening');
    add('body', box(w, f, d), 0, f / 2, 0);
    add('body', box(w, f, d), 0, h - f / 2, 0);
    add('body', box(f, h, d), -w / 2 + f / 2, h / 2, 0);
    add('body', box(f, h, d), w / 2 - f / 2, h / 2, 0);
    add('body', box(w + 0.1, 0.03, d + 0.08), 0, -0.015, 0.02);
    add('glass', box(w - 2 * f, h - 2 * f, 0.01), 0, h / 2, 0);
    const cols = Math.max(2, Math.round(w / 0.35)), rows = Math.max(2, Math.round(h / 0.4));
    for (let i = 1; i < cols; i++) add('body', box(0.02, h - 2 * f, 0.03), -w / 2 + f + ((w - 2 * f) * i) / cols, h / 2, 0);
    for (let j = 1; j < rows; j++) add('body', box(w - 2 * f, 0.02, 0.03), 0, f + ((h - 2 * f) * j) / rows, 0);
    return g;
  },
  // A single swing door, slightly open.
  'door.single': (it, ctx) => {
    const g = new THREE.Group();
    const { w, h, d } = it.size;
    const f = 0.04;
    const add = (p: Part, geo: THREE.BufferGeometry, x: number, y: number, z: number) => part(g, p, ctx, geo, x, y, z, 'opening');
    add('body', box(w, f, d + 0.02), 0, h - f / 2, 0);
    add('body', box(f, h, d + 0.02), -w / 2 + f / 2, h / 2, 0);
    add('body', box(f, h, d + 0.02), w / 2 - f / 2, h / 2, 0);
    const leaf = new THREE.Group();
    leaf.position.set(-w / 2 + f, 0, d / 2);
    leaf.rotation.y = -0.5;
    const lw = w - 2 * f;
    const m = new THREE.Mesh(box(lw, h - f, 0.04), ctx.mat('wood'));
    m.position.set(lw / 2, (h - f) / 2, 0.02);
    m.userData.tag = { kind: 'opening', part: 'wood' };
    leaf.add(m);
    const k = new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 8), ctx.mat('metal'));
    k.position.set(lw - 0.07, 1.0, 0.06);
    k.userData.tag = { kind: 'opening', part: 'metal' };
    leaf.add(k);
    g.add(leaf);
    return g;
  },
  // Plain stand-ins for catalog pieces that are not there yet.
  'sofa.3': (it, ctx) => {
    const g = new THREE.Group();
    const { w, d, h } = it.size;
    part(g, 'fabric', ctx, rbox(w, 0.42, d, 0.04), 0, 0.21, 0);
    part(g, 'fabric', ctx, rbox(w, h - 0.42, 0.2, 0.05), 0, 0.42 + (h - 0.42) / 2, -d / 2 + 0.1);
    for (const s of [-1, 1]) part(g, 'fabric', ctx, rbox(0.2, 0.62 - 0.42, d, 0.05), (s * (w - 0.2)) / 2, 0.52, 0);
    for (let i = 0; i < 3; i++) part(g, 'fabric', ctx, rbox((w - 0.4) / 3 - 0.01, 0.12, d - 0.3, 0.04), -w / 2 + 0.2 + ((w - 0.4) / 3) * (i + 0.5), 0.48, 0.08);
    return g;
  },
  'table.coffee': (it, ctx) => {
    const g = new THREE.Group();
    const { w, d, h } = it.size;
    part(g, 'wood', ctx, box(w, 0.04, d), 0, h - 0.02, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) part(g, 'wood', ctx, box(0.04, h - 0.04, 0.04), sx * (w / 2 - 0.06), (h - 0.04) / 2, sz * (d / 2 - 0.06));
    return g;
  },
  'chair.arm': (it, ctx) => {
    const g = new THREE.Group();
    const { w, d, h } = it.size;
    part(g, 'fabric', ctx, rbox(w, 0.4, d, 0.05), 0, 0.2, 0);
    part(g, 'fabric', ctx, rbox(w, h - 0.4, 0.16, 0.05), 0, 0.4 + (h - 0.4) / 2, -d / 2 + 0.08);
    for (const s of [-1, 1]) part(g, 'fabric', ctx, rbox(0.14, 0.22, d, 0.05), (s * (w - 0.14)) / 2, 0.51, 0);
    return g;
  },
  'table.round': (it, ctx) => {
    const g = new THREE.Group();
    const { w, h } = it.size;
    part(g, 'wood', ctx, new THREE.CylinderGeometry(w / 2, w / 2, 0.035, 48), 0, h - 0.0175, 0);
    part(g, 'wood', ctx, new THREE.CylinderGeometry(0.04, 0.05, h - 0.035, 16), 0, (h - 0.035) / 2, 0);
    part(g, 'wood', ctx, new THREE.CylinderGeometry(0.22, 0.25, 0.03, 32), 0, 0.015, 0);
    return g;
  },
  'chair.dining': (it, ctx) => {
    const g = new THREE.Group();
    const { w, d, h } = it.size;
    part(g, 'wood', ctx, box(w, 0.04, d), 0, 0.45, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) part(g, 'wood', ctx, box(0.03, 0.43, 0.03), sx * (w / 2 - 0.03), 0.215, sz * (d / 2 - 0.03));
    part(g, 'wood', ctx, box(w, h - 0.47, 0.03), 0, 0.47 + (h - 0.47) / 2, -d / 2 + 0.015);
    return g;
  },
  'rug.rect': (it, ctx) => {
    const g = new THREE.Group();
    part(g, 'fabric', ctx, box(it.size.w, 0.012, it.size.d), 0, 0.006, 0);
    return g;
  },
  'kitchen.base': (it, ctx) => {
    const g = new THREE.Group();
    const { w, d, h } = it.size;
    part(g, 'body', ctx, box(w, h - 0.04, d - 0.03), 0, (h - 0.04) / 2, -0.015);
    part(g, 'stone', ctx, box(w + 0.02, 0.04, d + 0.02), 0, h - 0.02, 0);
    const n = Math.max(1, Math.round(w / 0.6));
    for (let i = 0; i < n; i++) part(g, 'body', ctx, box(w / n - 0.006, h - 0.16, 0.02), -w / 2 + (w / n) * (i + 0.5), 0.1 + (h - 0.16) / 2, d / 2 - 0.02);
    return g;
  },
  'kitchen.wall': (it, ctx) => {
    const g = new THREE.Group();
    const { w, d, h } = it.size;
    const n = Math.max(1, Math.round(w / 0.6));
    for (let i = 0; i < n; i++) part(g, 'body', ctx, box(w / n - 0.006, h, d), -w / 2 + (w / n) * (i + 0.5), h / 2, 0);
    return g;
  },
  'bookshelf.low': (it, ctx) => {
    const g = new THREE.Group();
    const { w, d, h } = it.size;
    part(g, 'wood', ctx, box(w, 0.025, d), 0, h - 0.0125, 0);
    part(g, 'wood', ctx, box(w, 0.025, d), 0, 0.0125, 0);
    for (const s of [-1, 1]) part(g, 'wood', ctx, box(0.025, h, d), (s * (w - 0.025)) / 2, h / 2, 0);
    part(g, 'wood', ctx, box(w, 0.02, d), 0, h / 2, 0);
    for (let i = 0; i < 9; i++) part(g, i % 3 ? 'paper' : 'accent', ctx, box(0.03, 0.2 + (i % 4) * 0.03, d * 0.8), -w / 2 + 0.08 + i * 0.045, 0.025 + (0.2 + (i % 4) * 0.03) / 2, 0);
    return g;
  },
};

/** Build one item: the catalog's piece if catalog/ has it (and `useCatalog`), else the stand-in, else a box. */
export function buildItem(it: Item, ctx: StyleCtx, useCatalog = true): THREE.Object3D {
  const c = useCatalog ? CATALOG.get(it.type) : undefined;
  let o: THREE.Object3D | null = null;
  if (c) {
    try {
      o = c.build(it, ctx.forItem(it));
    } catch (e) {
      console.warn('[harness] catalog build failed', it.type, e);
    }
  }
  if (!o && STANDIN[it.type]) o = STANDIN[it.type](it, ctx.forItem(it));
  if (!o) {
    o = new THREE.Group();
    part(o as THREE.Group, 'body', ctx.forItem(it), box(it.size.w, it.size.h, it.size.d), 0, it.size.h / 2, 0);
  }
  const root = new THREE.Group();
  root.add(o);
  root.position.set(it.pos.x, it.elev, it.pos.y);
  root.rotation.y = -it.rot;
  root.userData.tag = { kind: 'item', id: it.id } satisfies MeshTag;
  return root;
}

// ------------------------------------------------------------------ the doc

const item = (type: string, x: number, y: number, size: Item['size'], extra: Partial<Item> = {}): Item => ({
  id: newId('i'), type, level: 0, pos: { x, y }, rot: 0, size, elev: 0, ...extra,
});

export function mockDoc(): DesignDoc {
  const doc = blankDoc({ w: 7.3, d: 6.1 }, 'Harness cottage');
  doc.finishes = { defaultFloor: 'floor.oak' };
  doc.items = [
    // kitchen along the back wall
    item('kitchen.base', 1.45, 0.45, { w: 2.4, d: 0.62, h: 0.92 }),
    item('kitchen.wall', 1.45, 0.33, { w: 2.4, d: 0.35, h: 0.7 }, { elev: 1.45 }),
    // dining
    item('table.round', 1.9, 2.3, { w: 1.0, d: 1.0, h: 0.75 }),
    item('chair.dining', 1.9, 1.55, { w: 0.45, d: 0.5, h: 0.85 }),
    item('chair.dining', 1.15, 2.4, { w: 0.45, d: 0.5, h: 0.85 }, { rot: -Math.PI / 2 }),
    item('chair.dining', 2.65, 2.4, { w: 0.45, d: 0.5, h: 0.85 }, { rot: Math.PI / 2 }),
    item('light.lantern', 1.9, 2.3, { w: 0.55, d: 0.55, h: 0.55 }, { elev: 1.6, lift: true, label: 'Paper lantern' }),
    // living
    item('rug.rect', 2.1, 4.55, { w: 2.4, d: 1.7, h: 0.012 }),
    item('sofa.3', 2.1, 5.45, { w: 2.1, d: 0.92, h: 0.8 }, { rot: Math.PI }),
    item('table.coffee', 2.1, 4.45, { w: 1.1, d: 0.6, h: 0.42 }),
    item('chair.arm', 0.75, 4.2, { w: 0.8, d: 0.8, h: 0.78 }, { rot: -Math.PI / 2, accent: true, lift: true, label: 'Lounge chair' }),
    item('decor.art', 0.17, 4.5, { w: 1.1, d: 0.04, h: 0.8 }, { rot: -Math.PI / 2, elev: 1.25, lift: true, label: 'Key visual artwork' }),
    item('light.floor', 3.4, 5.5, { w: 0.44, d: 0.44, h: 1.6 }),
    // bedroom (back right)
    item('bed.queen', 5.75, 1.45, { w: 1.6, d: 2.1, h: 1.0 }),
    item('hvac.minisplit', 6.55, 0.18, { w: 0.85, d: 0.22, h: 0.3 }, { elev: 2.2, lift: true, label: 'Mini-split AC' }),
    // front right
    item('plant.tree', 6.6, 5.4, { w: 0.6, d: 0.6, h: 1.7 }),
    item('bookshelf.low', 5.4, 5.8, { w: 1.2, d: 0.32, h: 0.8 }, { rot: Math.PI }),
  ];
  return doc;
}

// ------------------------------------------------------------------ the shell (walls cut around openings)

interface WallSpec { id: string; a: [number, number]; b: [number, number]; t: number; h: number; ext: boolean; holes: { t: number; w: number; sill: number; top: number; type: string }[] }

/** The cottage shell: floor slab, walls (front and right cut to `cut`), interior walls, windows and a door. */
export function buildShell(doc: DesignDoc, ctx: StyleCtx, cut: number | null): THREE.Group {
  const g = new THREE.Group();
  const { w, d, ceiling } = doc.footprint;
  const H = ceiling;
  const T = 0.15, h2 = T / 2;
  const low = cut ?? H;
  const walls: WallSpec[] = [
    { id: 'w-back', a: [h2, h2], b: [w - h2, h2], t: T, h: H, ext: true, holes: [{ t: 4.85, w: 1.3, sill: 0.9, top: 2.2, type: 'window.grid' }] },
    { id: 'w-left', a: [h2, h2], b: [h2, d - h2], t: T, h: H, ext: true, holes: [{ t: 2.4, w: 1.0, sill: 0.9, top: 2.2, type: 'window.grid' }] },
    { id: 'w-front', a: [h2, d - h2], b: [w - h2, d - h2], t: T, h: low, ext: true, holes: [{ t: 3.9, w: 0.9, sill: 0, top: 2.1, type: 'door.single' }] },
    { id: 'w-right', a: [w - h2, h2], b: [w - h2, d - h2], t: T, h: low, ext: true, holes: [{ t: 4.2, w: 1.0, sill: 0.9, top: 2.2, type: 'window.grid' }] },
    { id: 'w-bed1', a: [4.3, T], b: [4.3, 3.0], t: 0.1, h: low, ext: false, holes: [{ t: 2.3, w: 0.8, sill: 0, top: 2.05, type: '' }] },
    { id: 'w-bed2', a: [4.25, 3.0], b: [w - T, 3.0], t: 0.1, h: low, ext: false, holes: [] },
  ];
  // floor slab
  const slab = new THREE.Mesh(new THREE.BoxGeometry(w, 0.2, d), ctx.tag({ kind: 'floor', id: 'floor' }, doc.finishes.defaultFloor));
  slab.position.set(w / 2, -0.1, d / 2);
  slab.userData.tag = { kind: 'floor', id: 'floor' };
  g.add(slab);
  for (const s of walls) {
    const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
    const ang = Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]);
    const wg = new THREE.Group();
    wg.position.set(s.a[0], 0, s.a[1]);
    wg.rotation.y = -ang;
    const mat = ctx.tag({ kind: 'wall', id: s.id, exterior: s.ext });
    const seg = (x0: number, x1: number, y0: number, y1: number) => {
      if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3) return;
      // walls run past their ends by half a thickness so corners close
      const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, s.t), mat);
      m.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0);
      m.userData.tag = { kind: 'wall', id: s.id, exterior: s.ext };
      wg.add(m);
    };
    const ext = s.ext ? h2 : 0;
    let x = -ext;
    for (const hole of [...s.holes].sort((p, q) => p.t - q.t)) {
      const x0 = hole.t - hole.w / 2, x1 = hole.t + hole.w / 2;
      seg(x, x0, 0, s.h);
      seg(x0, x1, 0, Math.min(hole.sill, s.h));
      seg(x0, x1, Math.min(hole.top, s.h), s.h);
      x = x1;
      if (hole.type) {
        const it: Item = { id: `${s.id}-${hole.t}`, type: hole.type, level: 0, pos: { x: 0, y: 0 }, rot: 0, size: { w: hole.w, d: s.t, h: hole.top - hole.sill }, elev: hole.sill };
        const o = STANDIN[hole.type](it, ctx);
        // clip windows to the cut
        if (hole.sill >= s.h) continue;
        if (hole.top > s.h) o.scale.y = (s.h - hole.sill) / (hole.top - hole.sill);
        const root = new THREE.Group();
        root.add(o);
        root.position.set(hole.t, hole.sill, 0);
        root.userData.tag = { kind: 'opening', id: it.id } satisfies MeshTag;
        wg.add(root);
      }
    }
    seg(x, len + ext, 0, s.h);
    g.add(wg);
  }
  return g;
}
