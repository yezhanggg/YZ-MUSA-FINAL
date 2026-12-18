// Exploded callouts (blueprint): items marked `lift` are drawn again, raised above the building, with a dashed ink
// leader down to where they sit and a small uppercase label. This file is the pure part: where each lifted copy
// goes, and the label text and its picture.
import { levelZ, type DesignDoc } from '../model';

/** A world-space box (three.js axes: x, y up, z). */
export interface Box3Like { min: [number, number, number]; max: [number, number, number] }

export interface CalloutPlace {
  id: string;
  /** How far the copy is raised (metres): copy = real item moved up by this. */
  lift: number;
  /** World y of the copy's bottom and top. */
  bottom: number;
  top: number;
}

export interface CalloutLayout {
  /** World y of the top of the building as drawn (the cut-away height, or the eaves). */
  buildingTop: number;
  /** Space between the building top and the lowest copy. */
  clearance?: number;
  /** A copy floats at least this far above its own item. */
  minRise?: number;
  /** Vertical space between stacked copies. */
  gap?: number;
  /** Plan margin: copies closer than this in plan count as overlapping. */
  margin?: number;
}

const overlaps2D = (a: Box3Like, b: Box3Like, m: number) =>
  a.min[0] - m < b.max[0] && b.min[0] - m < a.max[0] && a.min[2] - m < b.max[2] && b.min[2] - m < a.max[2];

/**
 * Raise each item above the building, about 1–3 m over its spot, stacking copies whose plans overlap so no two
 * collide. Order is kept (first item lowest), so the drawing is stable while the user edits. `minBottom` (from the
 * view, see Callouts.tsx) lifts a copy further so it clears the building on screen.
 */
export function layoutCallouts(items: { id: string; box: Box3Like; minBottom?: number }[], o: CalloutLayout): CalloutPlace[] {
  const clearance = o.clearance ?? 0.9;
  const minRise = o.minRise ?? 1.4;
  const gap = o.gap ?? 0.35;
  const margin = o.margin ?? 0.12;
  const placed: (CalloutPlace & { box: Box3Like })[] = [];
  for (const { id, box, minBottom } of items) {
    const h = Math.max(0.01, box.max[1] - box.min[1]);
    let bottom = Math.max(o.buildingTop + clearance, box.max[1] + minRise, minBottom ?? -Infinity);
    // Push up past every placed copy it would collide with, until it is clear.
    for (let guard = 0; guard < 64; guard++) {
      const hit = placed.find((p) => overlaps2D(p.box, box, margin) && bottom < p.top + gap && p.bottom - gap < bottom + h);
      if (!hit) break;
      bottom = hit.top + gap;
    }
    const place = { id, lift: bottom - box.min[1], bottom, top: bottom + h, box };
    placed.push(place);
  }
  return placed.map(({ id, lift, bottom, top }) => ({ id, lift, bottom, top }));
}

/** World y of the top of the building as drawn: the ceiling when cut away, or the roof ridge with full walls. */
export function buildingTop(doc: DesignDoc, cutaway: number | null, level = 0): number {
  const fp = doc.footprint;
  const top = Math.max(level, Math.ceil(fp.stories) - 1);
  const base = levelZ(doc, top);
  // Cut away, the walls at the back stay full height (three/ sceneView), so copies clear the ceiling.
  if (cutaway !== null) return base + fp.ceiling;
  const span = fp.roof.ridgeAxis === 'x' ? fp.d : fp.w;
  const t = Math.tan((fp.roof.pitchDeg * Math.PI) / 180);
  const rise = fp.roof.form === 'flat' ? 0.3 : fp.roof.form === 'shed' ? span * t : (span / 2) * t;
  return base + fp.ceiling + rise;
}

/** The callout text: the item's own label, else the catalog name, in capitals. */
export const calloutText = (label: string | undefined, name: string) => (label?.trim() || name).toUpperCase();

/** Label size on screen, CSS pixels. */
export const LABEL_PX = 10.5;

/**
 * The label as a picture: uppercase, tracked out, ink on a thin paper halo so it reads over lines. `k` texture pixels
 * per CSS pixel keeps it sharp on a 2x screen and in a 4x export. Null outside the browser.
 */
export function labelCanvas(text: string, ink: string, paper = '#ffffff', k = 4): { canvas: HTMLCanvasElement; aspect: number } | null {
  if (typeof document === 'undefined') return null;
  // The app's sans (DM Sans), never the page default (a serif on bare pages).
  const fam = `'DM Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif`;
  const font = `600 ${LABEL_PX * k}px ${fam}`;
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  g.font = font;
  const track = LABEL_PX * k * 0.14;
  const chars = [...text];
  const textW = chars.reduce((s, ch) => s + g.measureText(ch).width, 0) + track * Math.max(0, chars.length - 1);
  const pad = 3 * k;
  c.width = Math.ceil(textW + pad * 2);
  c.height = Math.ceil(LABEL_PX * k * 1.5 + pad * 2);
  const h = c.getContext('2d')!;
  h.font = font;
  h.textBaseline = 'middle';
  h.lineJoin = 'round';
  let x = pad;
  const y = c.height / 2 + 0.5 * k;
  for (const ch of chars) {
    h.strokeStyle = paper;
    h.lineWidth = 3.2 * k;
    h.strokeText(ch, x, y);
    x += h.measureText(ch).width + track;
  }
  x = pad;
  h.fillStyle = ink;
  for (const ch of chars) {
    h.fillText(ch, x, y);
    x += h.measureText(ch).width + track;
  }
  return { canvas: c, aspect: c.width / c.height };
}

/** A point on screen (pixels, y down). */
export type P2 = [number, number];

/**
 * The top of a projected outline (pixels, y down) over the x range [x0, x1]: the smallest y of the outline's edges
 * there, or null when the outline does not reach that range.
 */
export function outlineTop(poly: P2[], x0: number, x1: number): number | null {
  let best: number | null = null;
  const take = (y: number) => (best = best === null ? y : Math.min(best, y));
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const lo = Math.max(x0, Math.min(a[0], b[0])), hi = Math.min(x1, Math.max(a[0], b[0]));
    if (lo > hi) continue;
    const at = (x: number) => (Math.abs(b[0] - a[0]) < 1e-9 ? Math.min(a[1], b[1]) : a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]));
    take(at(lo));
    take(at(hi));
  }
  return best;
}

/**
 * How far up (metres) a copy whose lowest point is at screen y `low` must go for that point to sit `margin` pixels
 * above `top`, when one metre up moves it `pxPerMetre` pixels up the screen. 0 when it is already clear.
 */
export const clearRise = (low: number, top: number, pxPerMetre: number, margin = 14) => (pxPerMetre > 1e-6 ? Math.max(0, (low - (top - margin)) / pxPerMetre) : 0);

/** What the reference drawing lifts: artwork, a pendant lantern, a plant or tree, then a feature seat. */
const KEY_PIECES: [RegExp, number][] = [
  [/^(art|decor\.art)|artwork|canvas|frame/, 10],
  [/lantern|pendant/, 9],
  [/plant\.tree|plant\.fiddle|tree|fig|olive|plant/, 8],
  [/chair\.lounge|chair\.arm|armchair|lounge/, 6],
  [/minisplit|mini-split|ac\./, 5],
  [/sofa|sectional|loveseat/, 4],
];

/**
 * With callouts on and nothing marked `lift`, the pieces to lift: up to `max` key pieces (one of each kind, the best
 * kinds first, accent pieces preferred), so a fresh design still reads like the reference drawing.
 */
export function autoLiftPicks<T extends { id: string; type: string; accent?: boolean; level: number }>(items: T[], level: number, max = 3): T[] {
  const scored = items
    .filter((it) => it.level === level)
    .map((it) => {
      const k = KEY_PIECES.findIndex(([re]) => re.test(it.type.toLowerCase()));
      return { it, kind: k, score: k < 0 ? -1 : KEY_PIECES[k][1] + (it.accent ? 0.5 : 0) };
    })
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score);
  const out: T[] = [];
  const kinds = new Set<number>();
  for (const x of scored) {
    if (out.length >= max) break;
    if (kinds.has(x.kind)) continue;
    kinds.add(x.kind);
    out.push(x.it);
  }
  return out;
}

/**
 * Keep a label box (pixels) inside the view: returns the shift (dx, dy) that brings it at least `pad` from every
 * edge (as far as it fits).
 */
export function keepInside(r: { x0: number; x1: number; y0: number; y1: number }, w: number, h: number, pad = 8): [number, number] {
  const dx = r.x0 < pad ? pad - r.x0 : r.x1 > w - pad ? Math.max(pad - r.x0, w - pad - r.x1) : 0;
  const dy = r.y0 < pad ? pad - r.y0 : r.y1 > h - pad ? Math.max(pad - r.y0, h - pad - r.y1) : 0;
  return [dx, dy];
}

export interface Rect { x0: number; x1: number; y0: number; y1: number }

/** Whether the segment a-b passes through the rectangle grown by `pad` (pixels). */
export function segHitsRect(a: P2, b: P2, r: Rect, pad = 2): boolean {
  const x0 = r.x0 - pad, x1 = r.x1 + pad, y0 = r.y0 - pad, y1 = r.y1 + pad;
  // Liang-Barsky clip of the segment to the box: any part left means a hit.
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy], q = [a[0] - x0, x1 - a[0], a[1] - y0, y1 - a[1]];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-12) {
      if (q[i] < 0) return false;
      continue;
    }
    const t = q[i] / p[i];
    if (p[i] < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

/** Whether a polyline (pixels) passes through the rectangle. */
export const lineHitsRect = (pts: readonly P2[], r: Rect, pad = 2) => pts.some((p, i) => i > 0 && segHitsRect(pts[i - 1], p, r, pad));

/**
 * Where a callout label goes (pixels): the first of its spots that is inside the view and clear of the boxes (copies,
 * labels placed before) and the leader lines, tried in order: the preferred side as is, the other side, then each
 * side moved down and up a label height at a time. Every try is first slid inside the view, so a narrow pane cannot
 * push a label back onto another. Nothing clear: the try with the fewest things in the way (ties: the first).
 * Returns the rect and whether it is on the preferred side.
 */
export function placeLabel(
  sides: { rect: Rect; preferred: boolean }[],
  boxes: readonly Rect[],
  lines: readonly (readonly P2[])[],
  view: { w: number; h: number },
  steps = 6,
): { rect: Rect; preferred: boolean; clear: boolean } {
  const hit = (a: Rect, q: Rect) => q.x0 < a.x1 && a.x0 < q.x1 && q.y0 < a.y1 - 3 && a.y0 + 3 < q.y1;
  const cost = (r: Rect) => boxes.reduce((n, q) => n + (hit(r, q) ? 1 : 0), 0) + lines.reduce((n, l) => n + (lineHitsRect(l, r) ? 1 : 0), 0);
  let best: { rect: Rect; preferred: boolean; c: number } | null = null;
  const offsets = [0];
  for (let k = 1; k <= steps; k++) offsets.push(k, -k);
  for (const k of offsets)
    for (const s of sides) {
      const h = s.rect.y1 - s.rect.y0;
      let r = { ...s.rect, y0: s.rect.y0 + k * h, y1: s.rect.y1 + k * h };
      const [dx, dy] = keepInside(r, view.w, view.h);
      r = { x0: r.x0 + dx, x1: r.x1 + dx, y0: r.y0 + dy, y1: r.y1 + dy };
      const c = cost(r);
      if (c === 0) return { rect: r, preferred: s.preferred, clear: true };
      if (!best || c < best.c) best = { rect: r, preferred: s.preferred, c };
    }
  return best ? { rect: best.rect, preferred: best.preferred, clear: false } : { rect: sides[0].rect, preferred: true, clear: false };
}

/**
 * The tier flag of a row of callouts, with hysteresis: up when the row is wider than the room, back down only once it
 * fits with `slack` px to spare (so a camera that refits on the copies does not make it flicker).
 */
export const nextTier = (on: boolean, n: number, rowW: number, room: number, slack = 40) => (n <= 2 ? false : on ? rowW >= room - slack : rowW > room);
