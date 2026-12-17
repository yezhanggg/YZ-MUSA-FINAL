// Landscape plants for the yard (in the ground, not in pots): shade and ornamental trees, a conifer, shrubs, ornamental
// grass, a perennial clump. Built with the catalog's Kit (catalog/kit.ts) in its style: few smooth shapes, so the
// blueprint drawing shows clean outlines and solid ink crowns like the reference image. Category 'outdoor'.
// Also the list of what can be dropped in the yard (these plus the catalog's outdoor furniture and potted plants).
import type { CatalogItem } from '../contracts';
import { def, type CatalogEntry } from '../catalog/define';
import type { Kit } from '../catalog/kit';
import type { Plan } from '../catalog/plan2d';
import { catalogItem } from '../three/lanes';

/** Shade tree: a tall trunk and a cloud of balls. */
function shadeTree(k: Kit) {
  const { w, d, h } = k;
  const R = Math.min(w, d) / 2;
  const crownH = h * 0.62;
  const base = h - crownH;
  k.rod('wood', [0, 0, 0], [0.04, base + crownH * 0.3, 0.02], Math.max(0.08, R * 0.05), Math.max(0.05, R * 0.03), 10);
  k.ball('plant', R * 0.78, crownH * 0.42, R * 0.78, 0, base + crownH * 0.55, 0, 24);
  if (k.lod > 0) {
    const lobes = [[30, 0.42, 0.5], [150, 0.38, 0.62], [260, 0.45, 0.45], [90, 0.3, 0.8]] as const;
    for (const [deg, rr, y] of lobes) {
      const a = (deg * Math.PI) / 180;
      k.ball('plant', R * rr * 1.1, crownH * rr * 0.75, R * rr * 1.1, Math.cos(a) * R * 0.5, base + crownH * y, Math.sin(a) * R * 0.5, 18);
    }
  }
}

/** Ornamental tree (dogwood, redbud): low branching, a wide flat crown. */
function ornamental(k: Kit) {
  const { w, d, h } = k;
  const R = Math.min(w, d) / 2;
  const fork = h * 0.32;
  k.rod('wood', [0, 0, 0], [0, fork, 0], 0.05, 0.04, 8);
  for (const a of [0.3, 2.4, 4.3]) k.rod('wood', [0, fork, 0], [Math.cos(a) * R * 0.45, h * 0.62, Math.sin(a) * R * 0.45], 0.035, 0.02, 6);
  k.ball('plant', R, (h - fork) * 0.38, R, 0, h * 0.68, 0, 24);
}

/** Conifer: stacked cones. */
function conifer(k: Kit) {
  const { w, d, h } = k;
  const R = Math.min(w, d) / 2;
  k.cyl('wood', 0.06, 0.08, h * 0.12, 0, 0, 0, 8);
  const tiers = [[0.08, 0.5, 1], [0.36, 0.42, 0.78], [0.6, 0.4, 0.55]] as const;
  for (const [y0, hh, rr] of tiers) k.cyl('plant', 0.001, R * rr, h * hh, 0, h * y0, 0, 24);
}

/** Shrub: a low mound of two or three balls. */
function shrub(k: Kit) {
  const { w, d, h } = k;
  k.ball('plant', w * 0.46, h * 0.55, d * 0.46, 0, h * 0.45, 0, 20);
  if (k.lod > 0) {
    k.ball('plant', w * 0.3, h * 0.42, d * 0.3, w * 0.2, h * 0.36, -d * 0.12, 16);
    k.ball('plant', w * 0.28, h * 0.4, d * 0.28, -w * 0.18, h * 0.34, d * 0.14, 16);
  }
}

/** Boxwood: a clipped, slightly rounded box. */
function boxwood(k: Kit) {
  const { w, d, h } = k;
  k.ball('plant', w * 0.5, h * 0.5, d * 0.5, 0, h * 0.5, 0, 6);
}

/** Ornamental grass: a fountain of thin cones. */
function grass(k: Kit) {
  const { w, d, h } = k;
  const R = Math.min(w, d) / 2;
  k.cyl('plant', R, R * 0.35, h * 0.55, 0, 0, 0, 16);
  if (k.lod > 0) for (let i = 0; i < 5; i++) {
    const a = i * 1.257;
    k.cyl('plant', 0.001, R * 0.3, h * 0.6, Math.cos(a) * R * 0.35, h * 0.4, Math.sin(a) * R * 0.35, 8);
  }
}

/** Perennial clump: a soft low dome. */
function perennial(k: Kit) {
  const { w, d, h } = k;
  k.ball('plant', w * 0.5, h * 0.7, d * 0.5, 0, h * 0.3, 0, 16);
}

function canopy(p: Plan) {
  const R = Math.min(p.w, p.d) / 2;
  p.circle(0, 0, R, 'body', 'line');
  // scalloped canopy: a few arcs inside, the trunk dot
  p.arc(0, 0, R * 0.72, -2.6, -0.8, 'thin');
  p.arc(0, 0, R * 0.72, 0.5, 2.3, 'thin');
  p.circle(0, 0, Math.max(0.05, R * 0.06), 'accent', 'thin');
}
function star(p: Plan) {
  const R = Math.min(p.w, p.d) / 2;
  p.circle(0, 0, R, 'body', 'line');
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5;
    p.line(0, 0, Math.cos(a) * R * 0.85, Math.sin(a) * R * 0.85, 'thin');
  }
}
function blob(p: Plan) {
  const R = Math.min(p.w, p.d) / 2;
  p.circle(0, 0, R, 'body', 'line');
  p.circle(0, 0, R * 0.45, 'none', 'thin');
}

const OUT = ['other'] as const;

export const LANDSCAPE: CatalogEntry[] = [
  def({ id: 'site.tree.shade', name: 'Shade tree (maple, oak)', category: 'outdoor', size: { w: 6, d: 6, h: 9 }, min: { w: 2, d: 2, h: 4 }, max: { w: 14, d: 14, h: 22 }, mount: 'floor', rooms: [...OUT], finishKinds: [], tags: ['tree', 'landscape', 'maple', 'oak', 'shade'], draw: shadeTree, symbol: canopy }),
  def({ id: 'site.tree.ornamental', name: 'Ornamental tree (dogwood)', category: 'outdoor', size: { w: 4, d: 4, h: 5 }, min: { w: 1.5, d: 1.5, h: 2.5 }, max: { w: 8, d: 8, h: 9 }, mount: 'floor', rooms: [...OUT], finishKinds: [], tags: ['tree', 'landscape', 'dogwood', 'redbud', 'flowering'], draw: ornamental, symbol: canopy }),
  def({ id: 'site.tree.conifer', name: 'Conifer (spruce)', category: 'outdoor', size: { w: 3, d: 3, h: 7 }, min: { w: 1, d: 1, h: 2 }, max: { w: 7, d: 7, h: 18 }, mount: 'floor', rooms: [...OUT], finishKinds: [], tags: ['tree', 'landscape', 'spruce', 'pine', 'evergreen'], draw: conifer, symbol: star }),
  def({ id: 'site.shrub', name: 'Shrub (hydrangea)', category: 'outdoor', size: { w: 1.4, d: 1.4, h: 1.2 }, min: { w: 0.5, d: 0.5, h: 0.4 }, max: { w: 3, d: 3, h: 2.5 }, mount: 'floor', rooms: [...OUT], finishKinds: [], tags: ['shrub', 'bush', 'landscape', 'hydrangea'], draw: shrub, symbol: blob }),
  def({ id: 'site.shrub.box', name: 'Boxwood, clipped', category: 'outdoor', size: { w: 0.8, d: 0.8, h: 0.7 }, min: { w: 0.4, d: 0.4, h: 0.3 }, max: { w: 4, d: 1.5, h: 1.5 }, mount: 'floor', rooms: [...OUT], finishKinds: [], tags: ['shrub', 'hedge', 'boxwood', 'landscape'], draw: boxwood, symbol: (p) => void p.rect(0, 0, p.w, p.d, Math.min(p.w, p.d) * 0.25, 'body', 'line') }),
  def({ id: 'site.grass', name: 'Ornamental grass', category: 'outdoor', size: { w: 0.9, d: 0.9, h: 1.1 }, min: { w: 0.4, d: 0.4, h: 0.4 }, max: { w: 2, d: 2, h: 2.2 }, mount: 'floor', rooms: [...OUT], finishKinds: [], tags: ['grass', 'landscape', 'miscanthus'], draw: grass, symbol: star }),
  def({ id: 'site.perennial', name: 'Perennials (coneflower)', category: 'outdoor', size: { w: 0.6, d: 0.6, h: 0.6 }, min: { w: 0.3, d: 0.3, h: 0.2 }, max: { w: 1.5, d: 1.5, h: 1.2 }, mount: 'floor', rooms: [...OUT], finishKinds: [], tags: ['flowers', 'landscape', 'perennial'], draw: perennial, symbol: blob }),
];

const LANDSCAPE_BY_ID = new Map(LANDSCAPE.map((c) => [c.id, c]));

/** Catalog ids from catalog/ (D5) that make sense outside. */
export const CATALOG_OUTDOOR = ['outdoor.adirondack', 'outdoor.table', 'outdoor.umbrella', 'outdoor.lounger', 'outdoor.planter', 'outdoor.grill', 'outdoor.firepit', 'plant.tree', 'plant.cone'];

/** A yard piece by id: the landscape plants here, else the catalog (D5). */
export function sitePiece(id: string): CatalogItem | null {
  return LANDSCAPE_BY_ID.get(id) ?? catalogItem(id);
}

/** Everything that can be dropped in the yard, landscape first (catalog pieces only when the catalog has them). */
export function sitePieces(): CatalogItem[] {
  return [...LANDSCAPE, ...CATALOG_OUTDOOR.map((id) => catalogItem(id)).filter((c): c is CatalogItem => !!c)];
}
