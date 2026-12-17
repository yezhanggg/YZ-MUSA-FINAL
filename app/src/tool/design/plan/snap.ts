// Plan view snapping extras. Point, item and opening snapping come from design/geometry.ts (snapPoint, snapItem,
// openingTarget); this adds the live "gap" dimensions from a moving box to the walls around it.
import type { Vec2, Wall } from '../model';
import { v, wallFrame, type Box } from './geom';

/** A guide line to draw while snapping, plan metres (geometry.ts SnapGuide fits: kind 'face' | 'wall' draws solid). */
export interface Guide { a: Vec2; b: Vec2; kind?: string }

/**
 * Clear distances from a box to the nearest straight wall face in each axis direction (for the live "gap" dims
 * while an item moves). Only walls whose face overlaps the box across the ray count.
 */
export function wallGaps(box: Box, walls: Wall[], max = 6): Guide[] {
  const cx = (box.x0 + box.x1) / 2;
  const cy = (box.y0 + box.y1) / 2;
  let left = -Infinity;
  let right = Infinity;
  let up = -Infinity;
  let down = Infinity;
  for (const w of walls) {
    const f = wallFrame(w);
    if (Math.abs(f.u.x) < 1e-6) {
      // vertical wall: faces at x ± h, spanning y
      const y0 = Math.min(w.a.y, w.b.y);
      const y1 = Math.max(w.a.y, w.b.y);
      if (cy < y0 || cy > y1) continue;
      const xr = w.a.x - f.h;
      const xl = w.a.x + f.h;
      if (xr >= box.x1 - 1e-6 && xr < right) right = xr;
      if (xl <= box.x0 + 1e-6 && xl > left) left = xl;
    } else if (Math.abs(f.u.y) < 1e-6) {
      const x0 = Math.min(w.a.x, w.b.x);
      const x1 = Math.max(w.a.x, w.b.x);
      if (cx < x0 || cx > x1) continue;
      const yd = w.a.y - f.h;
      const yu = w.a.y + f.h;
      if (yd >= box.y1 - 1e-6 && yd < down) down = yd;
      if (yu <= box.y0 + 1e-6 && yu > up) up = yu;
    }
  }
  const out: Guide[] = [];
  if (Number.isFinite(left) && box.x0 - left > 0.005 && box.x0 - left < max) out.push({ a: v(left, cy), b: v(box.x0, cy) });
  if (Number.isFinite(right) && right - box.x1 > 0.005 && right - box.x1 < max) out.push({ a: v(box.x1, cy), b: v(right, cy) });
  if (Number.isFinite(up) && box.y0 - up > 0.005 && box.y0 - up < max) out.push({ a: v(cx, up), b: v(cx, box.y0) });
  if (Number.isFinite(down) && down - box.y1 > 0.005 && down - box.y1 < max) out.push({ a: v(cx, box.y1), b: v(cx, down) });
  return out;
}
