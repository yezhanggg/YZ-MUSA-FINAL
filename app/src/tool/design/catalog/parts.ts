// Shared furniture sub-assemblies: legs, cabinet fronts with real gaps + handles, shades, books, pots.
// All sizes in metres, item space (see kit.ts): +z = front, y up from the item's bottom.
import type { Part } from '../contracts';
import type { Kit, P2 } from './kit';

const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const;

/** Four tapered round legs from y0 up to y0 + h, `inset` from the edges. */
export function legs4(k: Kit, part: Part, w: number, d: number, h: number, inset = 0.05, r = 0.018, y0 = 0, splay = 0) {
  for (const [a, b] of CORNERS) {
    const x = a * (w / 2 - inset), z = b * (d / 2 - inset);
    k.rod(part, [x + a * splay, y0, z + b * splay], [x, y0 + h, z], r * 0.62, r, 10);
  }
}

/** Four square legs (crisp blueprint lines), side t. */
export function sqLegs(k: Kit, part: Part, w: number, d: number, h: number, inset = 0.03, t = 0.045, y0 = 0) {
  for (const [a, b] of CORNERS) k.box(part, t, h, t, a * (w / 2 - inset - t / 2), y0, b * (d / 2 - inset - t / 2));
}

/** A bar pull centred at (x, y) on a face at z (it stands proud toward +z by ~3 cm). */
export function pull(k: Kit, len: number, vertical: boolean, x: number, y: number, z: number) {
  const t = 0.011, off = 0.026;
  if (vertical) {
    k.box('metal', t, len, t, x, y - len / 2, z + off);
    for (const s of [-1, 1]) k.box('metal', 0.008, 0.008, off, x, y + s * (len / 2 - 0.015) - 0.004, z + off / 2);
  } else {
    k.box('metal', len, t, t, x, y - t / 2, z + off);
    for (const s of [-1, 1]) k.box('metal', 0.008, 0.008, off, x + s * (len / 2 - 0.015), y - 0.004, z + off / 2);
  }
}

/** A round knob at (x, y) on a face at z. */
export function knob(k: Kit, x: number, y: number, z: number, r = 0.014) {
  k.at({ x, y, z, rx: Math.PI / 2 }, () => {
    k.cyl('metal', r * 0.7, r * 0.55, 0.012, 0, 0, 0, 12);
    k.cyl('metal', r, r, 0.012, 0, 0.012, 0, 16);
  });
}

export type Handle = 'bar' | 'knob' | 'edge' | 'none';

/**
 * Door / drawer fronts filling x0..x0+w, y0..y0+h as an nx by ny grid, on the carcass face at z (fronts are
 * `t` thick, proud toward +z). Real 6 mm gaps, so the blueprint draws every front. Drawers (short + wide) get a
 * centred horizontal pull; doors get a vertical pull on the opening side (pairs meet in the middle).
 */
export function fronts(
  k: Kit, part: Part, x0: number, y0: number, w: number, h: number, z: number, nx: number, ny: number,
  handle: Handle = 'bar', o: { handleY?: number; t?: number; gap?: number; hingeRight?: boolean } = {},
) {
  const gap = o.gap ?? 0.006, t = o.t ?? 0.019;
  const pw = w / nx, ph = h / ny;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const cx = x0 + pw * (i + 0.5), yb = y0 + ph * j;
    k.rbox(part, pw - gap, ph - gap, t, cx, yb + gap / 2, z + t / 2, 0.003);
    if (handle === 'none') continue;
    const fz = z + t;
    const drawer = ph < 0.42 && pw >= ph * 0.8;
    if (handle === 'edge') {
      k.box('metal', Math.min(pw * 0.4, 0.2), 0.014, 0.012, cx, yb + ph - gap - 0.035, fz + 0.002);
      continue;
    }
    if (drawer) {
      if (handle === 'knob') {
        if (pw > 0.5) for (const s of [-1, 1]) knob(k, cx + s * pw * 0.25, yb + ph / 2, fz);
        else knob(k, cx, yb + ph / 2, fz);
      } else pull(k, Math.min(0.32, pw * 0.45), false, cx, yb + ph / 2, fz);
      continue;
    }
    const len = Math.min(0.32, ph * 0.3);
    // pairs meet in the middle; a last unpaired door (odd count) opens from its left edge
    const right = nx === 1 ? !o.hingeRight : i % 2 === 0 && !(nx % 2 === 1 && i === nx - 1);
    const hx = right ? cx + pw / 2 - 0.045 : cx - pw / 2 + 0.045;
    const want = o.handleY ?? yb + ph / 2;
    const hy = Math.min(yb + ph - 0.05 - len / 2, Math.max(yb + 0.05 + len / 2, want));
    if (handle === 'knob') knob(k, hx, hy, fz);
    else pull(k, len, true, hx, hy, fz);
  }
}

/**
 * A lamp shade or drum as a thin CLOSED shell (outer wall, rims, inner wall), so it reads solid from any side.
 * Radius rBot at y, rTop at y + h.
 */
export function shade(k: Kit, part: Part, rBot: number, rTop: number, h: number, x = 0, y = 0, z = 0, t = 0.004, seg = 32) {
  const pts: P2[] = [[rBot, 0], [rTop, h], [rTop - t, h], [rBot - t, 0], [rBot, 0]];
  k.lathe(part, pts, x, y, z, seg, true);
}

/** A row of books standing on a shelf from x0 to x1 at height y, backs toward -z, front edge at zFront. */
export function books(k: Kit, x0: number, x1: number, y: number, zFront: number, depth: number, maxH: number, fill = 0.8) {
  let x = x0;
  const R = k.rand;
  while (x < x1 - 0.02) {
    if (R() > fill) {
      x += 0.04 + R() * 0.12;
      continue;
    }
    const bw = 0.018 + R() * 0.028, bh = Math.min(maxH, maxH * (0.62 + R() * 0.36)), bd = depth * (0.7 + R() * 0.28);
    if (x + bw > x1) break;
    // Most spines plain, a few in the accent colour: reads as a book row in line art, not noise.
    k.box(R() < 0.22 ? 'accent' : 'paper', bw, bh, bd, x + bw / 2, y, zFront - bd / 2);
    x += bw + 0.002;
  }
}

/** Potting soil colour (photo mode; blueprint draws it in ink like the pot). */
export const SOIL = '#3a2a1f';

/** A planter pot: tapered, with a rim band, and a soil disc. Returns the soil height. */
export function pot(k: Kit, r: number, h: number, x = 0, y = 0, z = 0, part: Part = 'pot'): number {
  const rim = Math.min(0.04, h * 0.14);
  k.lathe(part, [[0.001, 0], [r * 0.74, 0], [r * 0.96, h - rim], [r, h - rim], [r, h], [r * 0.9, h], [r * 0.9, h - 0.012]], x, y, z, 28, true);
  // Soil: dark, crumbly-matte earth in the pot's own slot (not wood: wood wears a grain texture in photo/Blender).
  k.tinted(SOIL, 0.97, () => k.cyl(part, r * 0.9, r * 0.9, 0.004, x, y + h - 0.016, z, 24));
  return y + h - 0.012;
}

/** A pillow / cushion leaning back by `tilt` radians, bottom centre at (x, y, z). */
export function cushion(k: Kit, part: Part, w: number, h: number, t: number, x: number, y: number, z: number, tilt = -0.2, yaw = 0, r = 0.05) {
  k.at({ x, y, z, rx: tilt, ry: yaw }, () => k.rbox(part, w, h, t, 0, 0, 0, Math.min(r, t / 2)));
}
