// Plan symbols: architectural top-down drawings of catalog pieces as SVG path strings, in item-local metres.
// Origin = centre of the item's footprint, x right, y DOWN the page, +y = the item's FRONT (so the back of a sofa
// is the top edge, y = -d/2). Shapes are drawn in order (painter's): outline first (fill 'body' hides what is
// under it), details on top. Only M L H V A Q C Z commands are used; numbers are rounded to 0.1 mm.
import type { PlanShape } from '../contracts';

type Fill = NonNullable<PlanShape['fill']>;
type Stroke = NonNullable<PlanShape['stroke']>;

export const f = (v: number) => {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) ? '0' : String(r);
};

/** Rounded (or square) rectangle centred at (cx, cy). */
export function rectD(cx: number, cy: number, w: number, h: number, r = 0): string {
  const x = cx - w / 2, y = cy - h / 2;
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  if (r < 1e-4) return `M${f(x)} ${f(y)}H${f(x + w)}V${f(y + h)}H${f(x)}Z`;
  return (
    `M${f(x + r)} ${f(y)}H${f(x + w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w)} ${f(y + r)}` +
    `V${f(y + h - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w - r)} ${f(y + h)}` +
    `H${f(x + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x)} ${f(y + h - r)}` +
    `V${f(y + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(y)}Z`
  );
}

export function ellipseD(cx: number, cy: number, rx: number, ry: number): string {
  return `M${f(cx - rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx + rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx - rx)} ${f(cy)}Z`;
}

export function polyD(pts: readonly (readonly [number, number])[], close = true): string {
  return pts.map(([x, y], i) => `${i ? 'L' : 'M'}${f(x)} ${f(y)}`).join('') + (close ? 'Z' : '');
}

/** Open arc of radius r around (cx, cy) from angle a0 to a1 (radians; 0 = +x, PI/2 = +y = down/front). */
export function arcD(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const p0 = [cx + Math.cos(a0) * r, cy + Math.sin(a0) * r];
  const p1 = [cx + Math.cos(a1) * r, cy + Math.sin(a1) * r];
  const large = Math.abs(a1 - a0) > Math.PI ? 1 : 0;
  const sweep = a1 > a0 ? 1 : 0;
  return `M${f(p0[0])} ${f(p0[1])}A${f(r)} ${f(r)} 0 ${large} ${sweep} ${f(p1[0])} ${f(p1[1])}`;
}

export class Plan {
  readonly shapes: PlanShape[] = [];
  constructor(readonly w: number, readonly d: number) {}

  add(d: string, fill: Fill = 'none', stroke: Stroke = 'line'): this {
    this.shapes.push({ d, fill, stroke });
    return this;
  }
  /** The whole footprint, filled white. */
  outline(r = 0.02, fill: Fill = 'body', stroke: Stroke = 'line'): this {
    return this.add(rectD(0, 0, this.w, this.d, r), fill, stroke);
  }
  rect(cx: number, cy: number, w: number, h: number, r = 0, fill: Fill = 'body', stroke: Stroke = 'line'): this {
    if (w <= 0 || h <= 0) return this;
    return this.add(rectD(cx, cy, w, h, r), fill, stroke);
  }
  /** Rectangle from edges (x0, y0) to (x1, y1). */
  box(x0: number, y0: number, x1: number, y1: number, r = 0, fill: Fill = 'body', stroke: Stroke = 'line'): this {
    return this.rect((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0), Math.abs(y1 - y0), r, fill, stroke);
  }
  circle(cx: number, cy: number, r: number, fill: Fill = 'body', stroke: Stroke = 'line'): this {
    if (r <= 0) return this;
    return this.add(ellipseD(cx, cy, r, r), fill, stroke);
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, fill: Fill = 'body', stroke: Stroke = 'line'): this {
    if (rx <= 0 || ry <= 0) return this;
    return this.add(ellipseD(cx, cy, rx, ry), fill, stroke);
  }
  line(x1: number, y1: number, x2: number, y2: number, stroke: Stroke = 'thin'): this {
    return this.add(`M${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}`, 'none', stroke);
  }
  poly(pts: readonly (readonly [number, number])[], close = true, fill: Fill = 'body', stroke: Stroke = 'line'): this {
    if (pts.length < 2) return this;
    return this.add(polyD(pts, close), close ? fill : 'none', stroke);
  }
  arc(cx: number, cy: number, r: number, a0: number, a1: number, stroke: Stroke = 'thin'): this {
    return this.add(arcD(cx, cy, r, a0, a1), 'none', stroke);
  }
  /** An X across a rectangle (overhead / tall-cabinet convention). */
  cross(cx: number, cy: number, w: number, h: number, stroke: Stroke = 'thin'): this {
    return this.line(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, stroke).line(cx + w / 2, cy - h / 2, cx - w / 2, cy + h / 2, stroke);
  }
}

// ------------------------------------------------------------------------------------------------ validation
const ARITY: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, A: 7, Q: 4, C: 6, S: 4, T: 2, Z: 0 };

/** Is `d` a well-formed path of the commands above with finite numbers? (tests + a guard for other lanes) */
export function validPath(d: string): boolean {
  const toks = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!toks || !/^[Mm]$/.test(toks[0])) return false;
  const rest = d.replace(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|[\s,]/g, '');
  if (rest.length) return false;
  let i = 0;
  while (i < toks.length) {
    const c = toks[i++];
    const n = ARITY[c.toUpperCase()];
    if (n === undefined) return false;
    if (n === 0) continue;
    let k = 0;
    while (i < toks.length && !/^[a-zA-Z]$/.test(toks[i])) {
      if (!Number.isFinite(Number(toks[i]))) return false;
      i++;
      k++;
    }
    if (k === 0 || k % n !== 0) return false;
  }
  return true;
}

/** All coordinate pairs a path visits (M/L/A end points, H/V expanded; absolute commands only). For bounds tests. */
export function pathPoints(d: string): [number, number][] {
  const toks = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const out: [number, number][] = [];
  let x = 0, y = 0, i = 0, cmd = 'M';
  while (i < toks.length) {
    if (/^[a-zA-Z]$/.test(toks[i])) cmd = toks[i++];
    const num = () => Number(toks[i++]);
    switch (cmd) {
      case 'M': case 'L': case 'T': x = num(); y = num(); break;
      case 'H': x = num(); break;
      case 'V': y = num(); break;
      case 'A': i += 5; x = num(); y = num(); break;
      case 'Q': case 'S': i += 2; x = num(); y = num(); break;
      case 'C': i += 4; x = num(); y = num(); break;
      case 'Z': continue;
      default: i++; continue;
    }
    out.push([x, y]);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ SVG preview
export interface SvgStyle { ink?: string; paper?: string; glass?: string; px?: number; pad?: number; lineMm?: number }

/** A standalone SVG of a plan symbol (catalog tiles, the harness). Strokes are hairlines at any size. */
export function planSvg(shapes: readonly PlanShape[], w: number, d: number, s: SvgStyle = {}): string {
  const ink = s.ink ?? '#2b3a9e', paper = s.paper ?? '#ffffff', glass = s.glass ?? '#dfe5f6';
  const px = s.px ?? 128, pad = s.pad ?? 0.08;
  let x0 = -w / 2, y0 = -d / 2, x1 = w / 2, y1 = d / 2;
  for (const sh of shapes) for (const [x, y] of pathPoints(sh.d)) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
  const span = Math.max(x1 - x0, y1 - y0) * (1 + pad * 2);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const vb = `${f(cx - span / 2)} ${f(cy - span / 2)} ${f(span)} ${f(span)}`;
  const fillOf = (fl?: PlanShape['fill']) => (fl === 'body' ? paper : fl === 'accent' ? ink : fl === 'glass' ? glass : 'none');
  const body = shapes
    .map((sh) => {
      const st = sh.stroke ?? 'line';
      const sw = st === 'line' ? 1.4 : st === 'thin' ? 0.8 : st === 'dash' ? 0.8 : 0;
      const dash = st === 'dash' ? ' stroke-dasharray="4 3"' : '';
      return `<path d="${sh.d}" fill="${fillOf(sh.fill)}" stroke="${st === 'none' ? 'none' : ink}" stroke-width="${sw}"${dash} vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="${vb}">${body}</svg>`;
}
