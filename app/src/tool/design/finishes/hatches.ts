// Blueprint plan hatches per finish, as SVG <pattern>s for the plan view (D2): planks for wood floors (staggered end
// joints at real plank size), a tile grid at the real tile size and bond, hexes, herringbone at 45°, stipple for
// concrete / terrazzo / carpet, diagonal lines for siding and roofing in elevations. One ink colour (BLUEPRINT.ink).
//
// Use:  <HatchDefs ids={finishIdsInUse} unit={1} />  inside the plan <svg>, then  fill={hatchFill(room.floor)}.
// `unit` = SVG user units per metre (1 if the plan draws in metres, 100 if in cm, px-per-metre if in pixels).
import { createElement, type ReactElement } from 'react';
import { BLUEPRINT } from '../contracts';
import type { FinishId } from '../model';
import { FINISHES, resolveFinish, type FinishDef } from './finishes';

export interface HatchOpts {
  /** SVG user units per metre (default 1). */
  unit?: number;
  ink?: string;
  /** Line width in metres (default 0.012). Ignored when `screenWidth` is set. */
  width?: number;
  /** Line width in screen px; needs `pxPerUnit` (the plan's zoom) when the svg is scaled. */
  screenWidth?: number;
  /** Screen px per SVG user unit (the plan's current zoom), for screenWidth. Default 1. */
  pxPerUnit?: number;
  opacity?: number;
  /** Id prefix, if two plans share a page. */
  prefix?: string;
}

type Prim = { d: string } | { cx: number; cy: number; r: number };
export interface HatchSpec { w: number; h: number; rotate?: number; prims: Prim[]; filled?: boolean }

/** Pattern geometry for a finish in user units (`scale` units per metre, default 1 = metres); null = no plan hatch. */
export function hatchSpec(fin: FinishDef | FinishId, scale = 1): HatchSpec | null {
  const n = (x: number) => Number((x * scale).toFixed(4));
  const seg = (x1: number, y1: number, x2: number, y2: number) => `M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}`;
  const rect = (x: number, y: number, w: number, h: number) => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`;
  const f = typeof fin === 'string' ? resolveFinish(fin) : fin;
  const t = f.tex;
  const kind = f.hatch ?? 'none';
  if (kind === 'none') return null;

  if (t.t === 'herring') {
    // mosaics are drawn at no less than a 15 cm module so the plan stays readable
    const k0 = Math.max(1, 0.15 / t.l);
    const w = t.w * k0, l = t.l * k0, P = 2 * l;
    const k = Math.round(l / w);
    const prims: Prim[] = [];
    const seen = new Set<string>();
    for (let s = -3; s <= 3; s++) for (let i = -3 * k - 3; i <= 3 * k + 3; i++) for (const vert of [true, false]) {
      let x = i * w + s * (l + w) + (vert ? 0 : w);
      let y = -i * w + s * (l - w) + (vert ? 0 : l - w);
      x = ((x % P) + P) % P;
      y = ((y % P) + P) % P;
      const key = `${vert}${Math.round(x * 1e4)}|${Math.round(y * 1e4)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const bw = vert ? w : l, bh = vert ? l : w;
      for (const ox of [0, -P]) for (const oy of [0, -P]) prims.push({ d: rect(x + ox, y + oy, bw, bh) });
    }
    return { w: n(P), h: n(P), rotate: f.kind === 'floor' ? 45 : 0, prims };
  }
  if (kind === 'planks' && t.t === 'plank') {
    const w = t.w, L = Math.min(t.l, 1.2);
    const rows = 4;
    const prims: Prim[] = [];
    for (let r = 0; r < rows; r++) {
      prims.push({ d: seg(0, r * w, L, r * w) });
      const jx = [0, 0.5, 0.25, 0.75][r] * L;
      prims.push({ d: seg(jx, r * w, jx, (r + 1) * w) });
      if (jx === 0) prims.push({ d: seg(L, r * w, L, (r + 1) * w) });
    }
    return { w: n(L), h: n(rows * w), prims };
  }
  if (t.t === 'hex') {
    const s = Math.max(t.s, 0.1), rowH = (s * Math.sqrt(3)) / 2, R = s / Math.sqrt(3);
    const prims: Prim[] = [];
    for (let j = -1; j <= 3; j++) for (let i = -1; i <= 2; i++) {
      const cx = i * s + (Math.abs(j) % 2 ? s / 2 : 0), cy = j * rowH;
      const pts = Array.from({ length: 6 }, (_, q) => {
        const a = Math.PI / 6 + (q * Math.PI) / 3;
        return `${n(cx + R * Math.cos(a))} ${n(cy + R * Math.sin(a))}`;
      });
      prims.push({ d: `M${pts.join('L')}z` });
    }
    return { w: n(s), h: n(2 * rowH), prims };
  }
  if (kind === 'grid' && t.t === 'tile') {
    const period = t.bond === 0 ? 1 : t.bond === 0.5 ? 2 : 3;
    const w = t.w, h = t.h;
    const prims: Prim[] = [];
    for (let r = 0; r < period; r++) {
      prims.push({ d: seg(0, r * h, w, r * h) });
      const off = ((r * t.bond) % 1) * w;
      prims.push({ d: seg(off, r * h, off, (r + 1) * h) });
      if (off === 0) prims.push({ d: seg(w, r * h, w, (r + 1) * h) });
    }
    return { w: n(w), h: n(period * h), prims };
  }
  if (kind === 'dots') {
    // stipple: a seeded scatter (concrete adds small aggregate triangles; carpet is fine and even)
    const size = 0.5;
    let s = 0;
    for (const ch of f.id) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const carpet = t.t === 'carpet', terr = t.t === 'terrazzo', conc = t.t === 'concrete' || t.t === 'stucco';
    const count = carpet ? 140 : terr ? 70 : 45;
    const prims: Prim[] = [];
    for (let i = 0; i < count; i++) {
      const x = rnd() * size, y = rnd() * size;
      const r = carpet ? 0.005 : terr ? 0.005 + rnd() * 0.012 : 0.004 + rnd() * 0.004;
      for (const ox of [0, -size, size]) for (const oy of [0, -size, size]) {
        if (x + ox + r < 0 || x + ox - r > size || y + oy + r < 0 || y + oy - r > size) continue;
        prims.push({ cx: n(x + ox), cy: n(y + oy), r: n(r) });
      }
      if (conc && i % 4 === 0) {
        const a = 0.018, tx = rnd() * size, ty = rnd() * size;
        prims.push({ d: `M${n(tx)} ${n(ty)}l${n(a)} ${n(a * 0.35)}l${n(-a * 0.55)} ${n(a * 0.6)}z` });
      }
    }
    return { w: n(size), h: n(size), prims, filled: true };
  }
  if (kind === 'diag' || kind === 'grid' || kind === 'planks') {
    const sp = t.t === 'board' ? t.s : t.t === 'lap' ? t.e : t.t === 'shingle' ? t.e : t.t === 'seam' ? t.s : 0.15;
    return { w: n(sp), h: n(sp), prims: [{ d: `${seg(0, sp, sp, 0)}${seg(-sp / 4, sp / 4, sp / 4, -sp / 4)}${seg((3 * sp) / 4, (5 * sp) / 4, (5 * sp) / 4, (3 * sp) / 4)}` }] };
  }
  return null;
}

const safe = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '_');
/** The pattern id for a finish. */
export const hatchId = (finishId: FinishId, prefix = 'dh') => `${prefix}-${safe(resolveFinish(finishId).id)}`;
/** `fill` value for a finish's hatch: url(#…), or 'none' if it has no plan hatch. */
export function hatchFill(finishId: FinishId | null | undefined, prefix = 'dh'): string {
  if (!finishId) return 'none';
  return hatchSpec(finishId) ? `url(#${hatchId(finishId, prefix)})` : 'none';
}

// (vector-effect: non-scaling-stroke is not honoured inside <pattern> in Chrome, so widths are worked out here)
function attrs(f: FinishDef, spec: HatchSpec, o: HatchOpts) {
  const u = o.unit ?? 1;
  const ink = o.ink ?? BLUEPRINT.ink;
  const op = o.opacity ?? 0.42;
  const stroke = { strokeWidth: Number((o.screenWidth ? o.screenWidth / (o.pxPerUnit ?? 1) : (o.width ?? 0.012) * u).toFixed(5)) };
  const t = spec.rotate ? `rotate(${spec.rotate})` : undefined;
  return {
    pattern: { id: hatchId(f.id, o.prefix), patternUnits: 'userSpaceOnUse', width: spec.w, height: spec.h, ...(t ? { patternTransform: t } : {}) },
    stroke: { stroke: ink, strokeOpacity: op, fill: 'none', strokeLinecap: 'round', ...stroke },
    dot: { fill: ink, fillOpacity: op * 0.9, stroke: 'none' },
  };
}

/** One <pattern> element for a finish (or null). */
export function hatchPattern(fin: FinishDef | FinishId, opts: HatchOpts = {}): ReactElement | null {
  const f = typeof fin === 'string' ? resolveFinish(fin) : fin;
  const spec = hatchSpec(f, opts.unit ?? 1);
  if (!spec) return null;
  const a = attrs(f, spec, opts);
  return createElement(
    'pattern',
    { key: a.pattern.id, ...a.pattern },
    spec.prims.map((p, i) => ('d' in p ? createElement('path', { key: i, d: p.d, ...(spec.filled ? a.dot : a.stroke) }) : createElement('circle', { key: i, cx: p.cx, cy: p.cy, r: p.r, ...a.dot }))),
  );
}

/** <defs> with the hatch patterns for these finish ids (default: every finish that has one). */
export function HatchDefs({ ids, ...opts }: HatchOpts & { ids?: (FinishId | null | undefined)[] }): ReactElement {
  const list = ids ? [...new Set(ids.filter((x): x is FinishId => !!x).map((x) => resolveFinish(x).id))].map((x) => resolveFinish(x)) : FINISHES;
  return createElement('defs', null, list.map((f) => hatchPattern(f, opts)).filter(Boolean));
}

/** The same patterns as an SVG string (for non-React exports). */
export function hatchDefsSvg(ids?: FinishId[], opts: HatchOpts = {}): string {
  const list = ids ? [...new Set(ids.map((x) => resolveFinish(x).id))].map((x) => resolveFinish(x)) : FINISHES;
  const parts: string[] = [];
  for (const f of list) {
    const spec = hatchSpec(f, opts.unit ?? 1);
    if (!spec) continue;
    const a = attrs(f, spec, opts);
    const st = a.stroke;
    const strokeAttr = `stroke="${st.stroke}" stroke-opacity="${st.strokeOpacity}" fill="none" stroke-linecap="round" stroke-width="${st.strokeWidth}"`;
    const dotAttr = `fill="${a.dot.fill}" fill-opacity="${a.dot.fillOpacity}"`;
    const body = spec.prims.map((p) => ('d' in p ? `<path d="${p.d}" ${spec.filled ? dotAttr : strokeAttr}/>` : `<circle cx="${p.cx}" cy="${p.cy}" r="${p.r}" ${dotAttr}/>`)).join('');
    const tr = 'patternTransform' in a.pattern ? ` patternTransform="${a.pattern.patternTransform}"` : '';
    parts.push(`<pattern id="${a.pattern.id}" patternUnits="userSpaceOnUse" width="${a.pattern.width}" height="${a.pattern.height}"${tr}>${body}</pattern>`);
  }
  return `<defs>${parts.join('')}</defs>`;
}
