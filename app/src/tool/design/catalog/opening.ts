// Doors and windows sit in a wall gap. Their catalog item is the opening seen as an Item (openingItem() below):
// size.w = opening width, size.h = opening height, size.d = wall thickness; origin = centre of the gap at its
// bottom (the sill, so elev = opening.sill); local X runs along the wall from its a end (-x) to its b end (+x);
// local +Z (plan +y) is the RIGHT side of a->b, which is the room side for the clockwise exterior walls blankDoc()
// makes. Frames fill the gap, casings lap the wall faces, leaves are separate groups (setOpen() swings/slides them).
import * as THREE from 'three';
import type { Item, Opening, Wall } from '../model';
import type { Kit } from './kit';
import { shapeOf, type P2 } from './kit';

/** An opening as an item, plus the door swing fields catalog builders read. */
export interface OpeningItem extends Item {
  swingLeft?: boolean;
  hinge?: 'a' | 'b';
}

export const JAMB = 0.02;
export const CASE_W = 0.065;
export const CASE_T = 0.015;
export const SILL_D = 0.045;

/** The item an opening is built from (three/ positions it at pos / rot / elev like any item). */
export function openingItem(o: Opening, wall: Wall): OpeningItem {
  const L = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) || 1;
  const ux = (wall.b.x - wall.a.x) / L, uy = (wall.b.y - wall.a.y) / L;
  return {
    id: o.id,
    type: o.type,
    level: wall.level,
    pos: { x: wall.a.x + ux * o.t, y: wall.a.y + uy * o.t },
    rot: Math.atan2(uy, ux),
    size: { w: o.width, d: wall.thickness, h: o.height },
    elev: o.sill,
    swingLeft: o.swingLeft,
    hinge: o.hinge,
  };
}

/** Swing side s (+1 = local +z / plan +y, i.e. the right of a->b) and hinge end hs (-1 = the a end, at -x). */
export function swingOf(it: Item): { s: 1 | -1; hs: 1 | -1 } {
  const o = it as OpeningItem;
  return { s: o.swingLeft ? -1 : 1, hs: o.hinge === 'b' ? 1 : -1 };
}

/** Model bounds of a door (casings lap the wall by CASE_W; lever handles stand ~5 cm proud of both wall faces). */
export const doorBox = (s: { w: number; d: number; h: number }) => ({ w: s.w + 2 * CASE_W, d: s.d + 0.11, h: s.h + CASE_W });
/** Model bounds of a door with no lever (pocket, slider, bifold): just the casings. */
export const casedBox = (s: { w: number; d: number; h: number }) => ({ w: s.w + 2 * CASE_W, d: s.d + 2 * CASE_T, h: s.h + CASE_W });
/** Model bounds of a window (picture-frame casings both faces, a stool inside and a sill outside). */
export const windowBox = (s: { w: number; d: number; h: number }) => ({ w: s.w + 2 * CASE_W + 0.04, d: s.d + 2 * SILL_D, h: s.h + 2 * CASE_W });

/** Jamb liners through the wall, and casings on the faces: 'door' = legs to the floor + head, 'window' = 4 sides. */
export function frameAndCasing(k: Kit, kind: 'door' | 'window' | 'none') {
  const { w, d, h } = k;
  for (const s of [-1, 1]) k.box('body', JAMB, h, d, s * (w / 2 - JAMB / 2), 0, 0);
  k.box('body', w - 2 * JAMB, JAMB, d, 0, h - JAMB, 0);
  if (kind === 'window') k.box('body', w - 2 * JAMB, JAMB, d, 0, 0, 0);
  if (kind === 'none') return;
  for (const f of [-1, 1]) {
    const z = f * (d / 2 + CASE_T / 2);
    const y0 = kind === 'window' ? -CASE_W : 0;
    for (const s of [-1, 1]) k.box('body', CASE_W, h + CASE_W - y0, CASE_T, s * (w / 2 + CASE_W / 2), y0, z);
    k.box('body', w, CASE_W, CASE_T, 0, h, z);
    if (kind === 'window') k.box('body', w, CASE_W, CASE_T, 0, -CASE_W, z);
  }
  if (kind === 'window') {
    // stool inside, sill outside: their tops sit 12 mm above the casing bottoms (no coplanar faces)
    k.box('body', w + 2 * CASE_W + 0.04, 0.026, SILL_D, 0, -0.014, d / 2 + SILL_D / 2);
    k.box('body', w + 2 * CASE_W + 0.02, 0.034, SILL_D, 0, -0.022, -d / 2 - SILL_D / 2);
  }
}

/** Points of an axis-aligned rectangle from (x0, y0) to (x1, y1). */
export const rectPts = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/**
 * A glazed frame (sash or door leaf): outer w x h at (cx, y0), stiles `st`, top/bottom rails, a cols x rows grid of
 * lites separated by muntins `m`, extruded `t` and centred on z. Glass fills the lites in the middle of the depth.
 */
export function glazed(
  k: Kit, cx: number, y0: number, w: number, h: number, z: number, t: number,
  o: { st?: number; top?: number; bot?: number; cols?: number; rows?: number; m?: number; part?: 'body' | 'wood' | 'metal'; litesTop?: number } = {},
) {
  const st = o.st ?? 0.05, top = o.top ?? st, bot = o.bot ?? st, cols = o.cols ?? 1, rows = o.rows ?? 1, m = o.m ?? 0.022;
  const gx0 = cx - w / 2 + st, gx1 = cx + w / 2 - st, gy0 = y0 + bot, gy1 = (o.litesTop ?? y0 + h - top);
  const lw = (gx1 - gx0 - (cols - 1) * m) / cols, lh = (gy1 - gy0 - (rows - 1) * m) / rows;
  const holes: P2[][] = [];
  if (lw > 0.01 && lh > 0.01) for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const x = gx0 + i * (lw + m), y = gy0 + j * (lh + m);
    holes.push(rectPts(x, y, x + lw, y + lh).reverse());
  }
  k.at({ z }, () => k.extrude(o.part ?? 'body', shapeOf(rectPts(cx - w / 2, y0, cx + w / 2, y0 + h), holes), t, 'xy'));
  if (holes.length) k.box('glass', gx1 - gx0 + 0.01, gy1 - gy0 + 0.01, 0.006, (gx0 + gx1) / 2, gy0 - 0.005, z);
}

/** A lever handle on both faces of a leaf of thickness t, at (x, y), lever pointing toward `toward` (+1/-1 x). */
export function lever(k: Kit, x: number, y: number, t: number, toward: number) {
  for (const f of [-1, 1]) {
    k.at({ x, y, z: (f * t) / 2, rx: (f * Math.PI) / 2 }, () => {
      k.cyl('chrome', 0.028, 0.028, 0.01, 0, 0, 0, 20);
      k.cyl('chrome', 0.009, 0.009, 0.05, 0, 0.01, 0, 10);
    });
    k.rbox('chrome', 0.12, 0.018, 0.018, x + toward * 0.05, y - 0.009, f * (t / 2 + 0.055), 0.008);
  }
}

/** Shaker-style panelled slab: two raised panels on each face. Centred at cx, from y = 0. */
export function panelLeaf(k: Kit, cx: number, lw: number, lh: number, lt: number, part: 'wood' | 'body' = 'wood') {
  k.rbox(part, lw, lh, lt, cx, 0, 0, 0.003);
  if (k.lod === 0) return;
  const st = Math.min(0.11, lw * 0.16), rail = 0.12, mid = lh * 0.52;
  for (const f of [-1, 1]) {
    const z = (f * lt) / 2, fc = f as 1 | -1;
    k.raisedPanel(part, lw - 2 * st, lh - mid - st - rail / 2, cx, mid + rail / 2, z, fc);
    k.raisedPanel(part, lw - 2 * st, mid - rail / 2 - st * 1.8, cx, st * 1.8, z, fc);
  }
}

/** Three butt hinges on a leaf's hinge edge at x (in the leaf group's frame). */
export function hinges(k: Kit, x: number, lh: number, lt: number) {
  if (k.lod === 0) return;
  for (const y of [0.18, lh - 0.27]) k.box('metal', 0.016, 0.1, lt * 0.8, x, y, 0);
}

/** Arch top as points: semicircle of radius r around (0, yc) from angle a0 to a1. */
export function arcPts(r: number, yc: number, a0: number, a1: number, n: number): P2[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [Math.cos(a) * r, yc + Math.sin(a) * r] as const;
  });
}

/** Swing / slide a built door's leaves: t = 0 closed, 1 fully open. Works on anything catalog build() returned. */
export function setOpen(root: THREE.Object3D, t: number) {
  const k = Math.max(0, Math.min(1, t));
  root.traverse((o) => {
    const leaf = o.userData.leaf as { type: 'swing' | 'slide'; dir: number; max: number } | undefined;
    const rest = o.userData.rest as { position: THREE.Vector3; rotation: THREE.Euler } | undefined;
    if (!leaf || !rest) return;
    if (leaf.type === 'swing') o.rotation.y = rest.rotation.y + leaf.dir * leaf.max * k;
    else o.position.x = rest.position.x + leaf.dir * leaf.max * k;
  });
}
