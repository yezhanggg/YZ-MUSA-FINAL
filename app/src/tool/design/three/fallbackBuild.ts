// Stand-ins for catalog pieces the catalog (D5) does not have (or has not loaded): a box for furniture, and a
// framed leaf or framed glass for doors and windows. Item space as the catalog's: origin at the bottom centre of
// the footprint, X = width, Y = up, Z = depth with +Z the front. Openings use the catalog's opening frame
// (wallMesh openingItem): X along the wall, +Z = the room side; swing side s and hinge end hs as catalog swingOf().
import * as THREE from 'three';
import type { BuildCtx, Part } from '../contracts';
import type { Item } from '../model';

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);

function mesh(geo: THREE.BufferGeometry, ctx: BuildCtx, part: Part, finish?: string): THREE.Mesh {
  const m = new THREE.Mesh(geo, ctx.mat(part, finish));
  m.userData.tag = { kind: 'item', part };
  return m;
}

const partOfType = (type: string): Part =>
  /plant|tree|fern|palm/.test(type) ? 'plant' : /rug|carpet/.test(type) ? 'fabric' : /lamp|light|pendant/.test(type) ? 'light' : 'body';

export function fallbackItem(item: Item, ctx: BuildCtx): THREE.Object3D {
  const g = new THREE.Group();
  const { w, d, h } = item.size;
  g.add(mesh(box(Math.max(0.02, w), Math.max(0.01, h), Math.max(0.02, d), 0, 0, 0), ctx, partOfType(item.type), item.finish));
  return g;
}

/** Swing side (+1 = local +z) and hinge end (-1 = the a end, local -x), as the catalog reads them. */
const swingOf = (it: Item & { swingLeft?: boolean; hinge?: 'a' | 'b' }) => ({ s: it.swingLeft ? -1 : 1, hs: it.hinge === 'b' ? 1 : -1 });

/** A door: casing round the opening and a leaf swung part way open to its swing side, on its hinge end. */
export function fallbackDoor(item: Item, ctx: BuildCtx, openDeg = 70): THREE.Object3D {
  const g = new THREE.Group();
  const { w, d, h } = item.size;
  const { s, hs } = swingOf(item);
  const c = 0.05; // casing width
  const depth = d + 0.02;
  const frame = [box(c, h, depth, -w / 2 + c / 2, 0, 0), box(c, h, depth, w / 2 - c / 2, 0, 0), box(w, c, depth, 0, h - c, 0)];
  for (const f of frame) g.add(mesh(f, ctx, 'body'));
  const lw = w - 2 * c, lh = h - c - 0.01, lt = 0.04;
  const leaf = new THREE.Group();
  leaf.name = 'leaf';
  // Hinge at x = hs·(w/2 − c) on the swing face; the leaf runs from the hinge toward −hs and turns out toward s.
  leaf.position.set(hs * (w / 2 - c), 0, s * (d / 2 - lt / 2));
  leaf.rotation.y = s * hs * ((openDeg * Math.PI) / 180);
  leaf.add(mesh(box(lw, lh, lt, -hs * (lw / 2), 0.01, 0), ctx, 'wood', item.finish));
  leaf.userData.leaf = true;
  g.add(leaf);
  return g;
}

/** A window: frame, a glass pane, a mullion when wide, and a sill on the outside (local −z). */
export function fallbackWindow(item: Item, ctx: BuildCtx): THREE.Object3D {
  const g = new THREE.Group();
  const { w, d, h } = item.size;
  const f = 0.05, fd = Math.min(d, 0.09);
  for (const geo of [box(f, h, fd, -w / 2 + f / 2, 0, 0), box(f, h, fd, w / 2 - f / 2, 0, 0), box(w, f, fd, 0, 0, 0), box(w, f, fd, 0, h - f, 0)]) g.add(mesh(geo, ctx, 'body'));
  if (w > 1.1) g.add(mesh(box(0.035, h - 2 * f, fd * 0.8, 0, f, 0), ctx, 'body'));
  g.add(mesh(box(w - 2 * f, h - 2 * f, 0.01, 0, f, 0), ctx, 'glass'));
  g.add(mesh(box(w + 0.08, 0.035, d / 2 + 0.05, 0, -0.035, -(d / 4 + 0.025)), ctx, 'body'));
  return g;
}

export function fallbackOpening(item: Item, kind: 'door' | 'window' | 'opening', ctx: BuildCtx): THREE.Object3D {
  if (kind === 'window') return fallbackWindow(item, ctx);
  if (kind === 'door' && !/arch|opening|cased/.test(item.type)) return fallbackDoor(item, ctx);
  return new THREE.Group(); // a plain opening: the wall's reveals are all there is
}
