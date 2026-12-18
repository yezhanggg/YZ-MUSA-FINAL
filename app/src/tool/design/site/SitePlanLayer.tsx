// The yard as a plan drawing: an SVG <g> in plan metres, for any plan whose world group is in metres
// (`translate(tx ty) scale(s)`, like D2's PlanView and our SitePlanView). Strokes do not scale (vector-effect), text
// and dashes are sized from `s` (screen pixels per metre).
//
// Drawn bottom to top: the lot (fill), ground contours, surfaces (hatched by finish), the house and other buildings
// (poché), the lot's trees (dashed canopies), fences, plants and outdoor furniture (catalog plan symbols), setback
// lines and the lot line (dashed), labels (kind + area), the selection with its vertex handles.
import { useMemo } from 'react';
import { BLUEPRINT } from '../contracts';
import type { DesignDoc, Id, Vec2 } from '../model';
import { FONT } from '../plan/look';
import { fenceFinish, surfaceFinish } from './finishes';
import { boundsOf, centroidOf, contours, lineLength, pointInPoly, ringArea } from './geom';
import { getSite, type SiteSurface } from './model';
import { verticesOf } from './ops';
import { sitePiece } from './plants';
import type { PlanShape, StyleMode } from '../contracts';

const SQFT = 0.09290304;
const NS = { vectorEffect: 'non-scaling-stroke' as const };

export interface SiteLook {
  paper: string;
  ink: string;
  soft: string;
  lot: string;
  outside: string;
  select: string;
  fills: Record<SiteSurface['kind'], string>;
  house: string;
  canopy: string;
}

export const SITE_LOOKS: Record<StyleMode, SiteLook> = {
  blueprint: {
    paper: BLUEPRINT.paper, ink: BLUEPRINT.ink, soft: 'rgba(43,58,158,0.55)', lot: '#ffffff', outside: '#f6f7fc', select: '#e8590c',
    fills: { deck: '#ffffff', patio: '#ffffff', path: '#ffffff', lawn: '#ffffff', gravel: '#ffffff', garden: '#ffffff' },
    house: 'rgba(43,58,158,0.10)', canopy: 'rgba(43,58,158,0.05)',
  },
  photo: {
    paper: '#f4f1ec', ink: '#3b3835', soft: 'rgba(59,56,53,0.6)', lot: '#e4ead6', outside: '#eeece6', select: '#e8590c',
    fills: { deck: '#c9a57a', patio: '#cfcac0', path: '#c4c0b6', lawn: '#a9c07f', gravel: '#ddd3c1', garden: '#8a6a50' },
    house: '#d9d2c5', canopy: 'rgba(84,120,60,0.22)',
  },
};

const d = (pts: readonly Vec2[], close = true) => (pts.length ? `M${pts.map((p) => `${p.x.toFixed(3)} ${p.y.toFixed(3)}`).join('L')}${close ? 'Z' : ''}` : '');

/** Hatch patterns in metres for the surface finishes (blueprint: ink lines; photo: soft colour patterns). */
function Patterns({ uid, look, blueprint }: { uid: string; look: SiteLook; blueprint: boolean }) {
  const ink = look.ink;
  const op = blueprint ? 0.55 : 0.35;
  return (
    <defs>
      <pattern id={`${uid}-planks`} patternUnits="userSpaceOnUse" width={2.4} height={0.14}>
        <path d="M0 0.14H2.4M1.2 0V0.14" stroke={ink} strokeOpacity={op} strokeWidth={0.6} {...NS} />
      </pattern>
      <pattern id={`${uid}-grid`} patternUnits="userSpaceOnUse" width={0.4} height={0.2}>
        <path d="M0 0.2H0.4M0.2 0V0.2" stroke={ink} strokeOpacity={op * 0.8} strokeWidth={0.5} {...NS} />
      </pattern>
      <pattern id={`${uid}-flag`} patternUnits="userSpaceOnUse" width={1.2} height={0.9}>
        <path d="M0 0.45H1.2M0 0.9H1.2M0.6 0V0.45M0.2 0.45V0.9M0.95 0.45V0.9" stroke={ink} strokeOpacity={op} strokeWidth={0.5} {...NS} />
      </pattern>
      <pattern id={`${uid}-dots`} patternUnits="userSpaceOnUse" width={0.25} height={0.25}>
        <circle cx={0.06} cy={0.07} r={0.022} fill={ink} fillOpacity={op} />
        <circle cx={0.19} cy={0.18} r={0.016} fill={ink} fillOpacity={op} />
      </pattern>
      <pattern id={`${uid}-lawn`} patternUnits="userSpaceOnUse" width={0.8} height={0.8}>
        <path d="M0.1 0.3l0.05-0.12l0.05 0.12M0.5 0.7l0.05-0.12l0.05 0.12" fill="none" stroke={ink} strokeOpacity={blueprint ? 0.4 : 0.25} strokeWidth={0.5} {...NS} />
      </pattern>
      <pattern id={`${uid}-soil`} patternUnits="userSpaceOnUse" width={0.5} height={0.5}>
        <circle cx={0.12} cy={0.12} r={0.05} fill="none" stroke={ink} strokeOpacity={op} strokeWidth={0.5} {...NS} />
        <circle cx={0.36} cy={0.34} r={0.035} fill="none" stroke={ink} strokeOpacity={op} strokeWidth={0.5} {...NS} />
      </pattern>
      <pattern id={`${uid}-poche`} patternUnits="userSpaceOnUse" width={0.5} height={0.5} patternTransform="rotate(45)">
        <path d="M0 0V0.5" stroke={ink} strokeOpacity={blueprint ? 0.5 : 0.25} strokeWidth={0.6} {...NS} />
      </pattern>
    </defs>
  );
}

function hatchOf(s: SiteSurface): string {
  const f = surfaceFinish(s);
  if (f.paint === 'lawn') return 'lawn';
  if (f.paint === 'soil' || f.paint === 'mulch') return 'soil';
  if (f.kind === 'site.deck') return 'planks';
  if (f.id === 'site.flagstone' || f.id === 'site.paver.large') return 'flag';
  if (f.kind === 'site.loose' || f.pattern === 'concrete') return 'dots';
  return 'grid';
}

function PlanSymbol({ shapes, look }: { shapes: PlanShape[]; look: SiteLook }) {
  return (
    <>
      {shapes.map((sh, i) => (
        <path
          key={i}
          d={sh.d}
          fill={sh.fill === 'accent' ? look.ink : sh.fill === 'glass' ? 'rgba(43,58,158,0.1)' : sh.fill === 'none' ? 'none' : look.paper}
          fillOpacity={sh.fill === 'body' ? 0.9 : 1}
          stroke={sh.stroke === 'none' ? 'none' : look.ink}
          strokeWidth={sh.stroke === 'thin' ? 0.6 : 1}
          strokeDasharray={sh.stroke === 'dash' ? '3 2' : undefined}
          {...NS}
        />
      ))}
    </>
  );
}

export interface SitePlanLayerProps {
  doc: DesignDoc;
  /** Screen pixels per metre. */
  s: number;
  mode?: StyleMode;
  selection?: Id | null;
  hover?: Id | null;
  /** Draw the lot context (lot, contours, house, trees, setbacks). Default on. */
  context?: boolean;
  /** Draw the yard design. Default on. */
  design?: boolean;
  /** Unique prefix for pattern ids. */
  uid?: string;
  /** Pointer hooks for editing (SitePlanView): data-site-id and data-vertex attributes carry what was hit. */
  handles?: boolean;
}

export function SitePlanLayer({ doc, s, mode = 'blueprint', selection = null, hover = null, context = true, design = true, uid = 'site', handles = false }: SitePlanLayerProps) {
  const site = useMemo(() => getSite(doc), [doc]);
  const look = SITE_LOOKS[mode];
  const bp = mode === 'blueprint';
  const fs = (px: number) => px / Math.max(1e-6, s);
  const lines = useMemo(() => contours(site.ground, 0.5), [site.ground]);
  const order = { lawn: 0, garden: 1, gravel: 2, path: 3, patio: 4, deck: 5 } as const;
  const surfaces = useMemo(() => [...site.surfaces].sort((a, b) => order[a.kind] - order[b.kind]), [site.surfaces]); // eslint-disable-line react-hooks/exhaustive-deps
  const sel = selection ? verticesOf(site, selection) : [];
  const selSurface = selection ? site.surfaces.find((x) => x.id === selection) : null;
  const labels = useMemo(() => placeLabels(site.surfaces, s, doc.footprint), [site.surfaces, s, doc.footprint]);

  return (
    <g fontFamily={FONT} data-site-layer>
      <Patterns uid={uid} look={look} blueprint={bp} />
      {context && site.lot && (
        <>
          <path d={d(site.lot)} fill={look.lot} stroke="none" />
          {lines.length > 0 && (
            <path
              d={lines.map((c) => `M${c.a.x.toFixed(2)} ${c.a.y.toFixed(2)}L${c.b.x.toFixed(2)} ${c.b.y.toFixed(2)}`).join('')}
              fill="none"
              stroke={look.ink}
              strokeOpacity={0.16}
              strokeWidth={0.6}
              {...NS}
              pointerEvents="none"
            />
          )}
        </>
      )}
      {design &&
        surfaces.map((x) => {
          const hl = x.id === selection || x.id === hover;
          const f = surfaceFinish(x);
          return (
            <g key={x.id} data-site-id={x.id} style={{ cursor: handles ? 'move' : undefined }}>
              <path d={d(x.ring)} fill={bp ? look.paper : look.fills[x.kind]} stroke="none" />
              <path d={d(x.ring)} fill={`url(#${uid}-${hatchOf(x)})`} stroke={hl ? look.select : look.ink} strokeWidth={x.kind === 'deck' ? 1.4 : 1} {...NS} />
              {x.kind === 'deck' && x.steps && <DeckStepsSymbol s={x} look={look} />}
              {x.kind === 'path' && x.line && <path d={d(x.line, false)} fill="none" stroke={look.ink} strokeOpacity={0.35} strokeDasharray="2 3" strokeWidth={0.6} {...NS} pointerEvents="none" />}
              {labels.has(x.id) && <SurfaceLabel x={x} at={labels.get(x.id)!} name={f.name} fs={fs} look={look} />}
            </g>
          );
        })}
      {context &&
        [...(site.house ? [site.house] : []), ...(site.buildings ?? [])].map((b, i) => {
          const c = centroidOf(b.ring);
          return (
            <g key={`b${i}`} pointerEvents="none">
              <path d={d(b.ring)} fill={look.house} stroke={look.ink} strokeWidth={1.4} {...NS} />
              <path d={d(b.ring)} fill={`url(#${uid}-poche)`} stroke="none" />
              {s > 3 && (
                <text x={c.x} y={c.y} fontSize={fs(b.role === 'main' ? 11 : 9)} fill={look.ink} textAnchor="middle" dominantBaseline="middle" letterSpacing={fs(1.2)} fontWeight={600}>
                  {b.role === 'main' ? 'MAIN HOUSE' : b.role.toUpperCase()}
                </text>
              )}
            </g>
          );
        })}
      {context &&
        (site.trees ?? []).map((t, i) => (
          <g key={`t${i}`} pointerEvents="none">
            <circle cx={t.x} cy={t.y} r={t.r} fill={look.canopy} stroke={look.ink} strokeOpacity={0.6} strokeWidth={0.7} strokeDasharray="4 3" {...NS} />
            <circle cx={t.x} cy={t.y} r={Math.max(0.12, t.r * 0.06)} fill={look.ink} fillOpacity={0.7} />
          </g>
        ))}
      {design &&
        site.fences.map((f) => {
          const hl = f.id === selection || f.id === hover;
          const fin = fenceFinish(f);
          return (
            <g key={f.id} data-site-id={f.id} style={{ cursor: handles ? 'move' : undefined }}>
              <path d={d(f.line, false)} fill="none" stroke="transparent" strokeWidth={10} {...NS} />
              <path d={d(f.line, false)} fill="none" stroke={hl ? look.select : look.ink} strokeWidth={f.style === 'privacy' ? 2.4 : 1.4} strokeDasharray={f.style === 'wire' ? '1 2' : f.style === 'rail' ? '6 2' : undefined} {...NS} />
              {f.line.map((p, i) => (
                <rect key={i} x={p.x - 0.06} y={p.y - 0.06} width={0.12} height={0.12} fill={look.ink} />
              ))}
              {s > 12 && f.line.length >= 2 && (
                <FenceLabel line={f.line} text={`${fin.name.toLowerCase()}`} fs={fs} look={look} away={{ x: doc.footprint.w / 2, y: doc.footprint.d / 2 }} />
              )}
            </g>
          );
        })}
      {design &&
        site.plants.map((p) => {
          const c = sitePiece(p.type);
          let shapes: PlanShape[] = [];
          try {
            shapes = c ? c.plan(p) : [];
          } catch {
            shapes = [];
          }
          const hl = p.id === selection || p.id === hover;
          const R = Math.max(p.size.w, p.size.d) / 2;
          return (
            <g key={p.id} data-site-id={p.id} transform={`translate(${p.pos.x} ${p.pos.y}) rotate(${(p.rot * 180) / Math.PI})`} style={{ cursor: handles ? 'move' : undefined }}>
              {shapes.length ? <PlanSymbol shapes={shapes} look={look} /> : <circle r={R} fill={look.paper} stroke={look.ink} strokeWidth={1} {...NS} />}
              {hl && <circle r={R + 0.12} fill="none" stroke={look.select} strokeWidth={1.4} {...NS} />}
            </g>
          );
        })}
      {context &&
        (site.setbacks ?? []).map((sb, i) => {
          const mid = { x: (sb.a.x + sb.b.x) / 2, y: (sb.a.y + sb.b.y) / 2 };
          const ang = (Math.atan2(sb.b.y - sb.a.y, sb.b.x - sb.a.x) * 180) / Math.PI;
          const up = ang > 90 || ang < -90 ? ang + 180 : ang;
          return (
            <g key={`sb${i}`} pointerEvents="none">
              <path d={d([sb.a, sb.b], false)} stroke={look.ink} strokeOpacity={0.55} strokeWidth={0.8} strokeDasharray="5 4" fill="none" {...NS} />
              {s > 4 && (
                <text transform={`translate(${mid.x} ${mid.y}) rotate(${up})`} y={-fs(3)} fontSize={fs(8)} fill={look.soft} textAnchor="middle" letterSpacing={fs(0.6)}>
                  {`${sb.ft} FT ${sb.role.toUpperCase()} SETBACK`}
                </text>
              )}
            </g>
          );
        })}
      {context && site.lot && (
        <path d={d(site.lot)} fill="none" stroke={look.ink} strokeWidth={1.8} strokeDasharray="14 4 3 4" {...NS} pointerEvents="none" />
      )}
      {handles &&
        sel.map((p, i) => (
          <rect
            key={`h${i}`}
            data-site-id={selection!}
            data-vertex={i}
            x={p.x - fs(5)}
            y={p.y - fs(5)}
            width={fs(10)}
            height={fs(10)}
            fill="#ffffff"
            stroke={look.select}
            strokeWidth={1.4}
            {...NS}
            style={{ cursor: 'crosshair' }}
          />
        ))}
      {selSurface && selSurface.kind !== 'path' && null}
    </g>
  );
}

/** Where a surface's label sits: the middle of a path's centre line, else the centroid (or a vertex mean when the
 * centroid falls outside a bent shape). */
function labelAnchor(x: SiteSurface): Vec2 {
  if (x.kind === 'path' && x.line && x.line.length >= 2) {
    let left = lineLength(x.line) / 2;
    for (let i = 1; i < x.line.length; i++) {
      const a = x.line[i - 1], b = x.line[i];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L >= left && L > 0) return { x: a.x + ((b.x - a.x) * left) / L, y: a.y + ((b.y - a.y) * left) / L };
      left -= L;
    }
  }
  const c = centroidOf(x.ring);
  if (pointInPoly(c, x.ring)) return c;
  const n = x.ring.length || 1;
  return x.ring.reduce((m, p) => ({ x: m.x + p.x / n, y: m.y + p.y / n }), { x: 0, y: 0 });
}

export interface LabelSpot { at: Vec2; sub: boolean }

/**
 * Greedy label placement (screen-size boxes in metres): small, designed pieces first (deck, patio, path, garden,
 * gravel, lawn); a label whose title would overlap one already placed or the cottage is skipped, and the second line
 * (area + finish) is dropped when it is wider than the piece or would collide. Nothing below 9 px/m.
 */
export function placeLabels(surfaces: readonly SiteSurface[], s: number, fp: { w: number; d: number }): Map<Id, LabelSpot> {
  const out = new Map<Id, LabelSpot>();
  if (s <= 9) return out;
  const px = 1 / s;
  const rank = { deck: 0, patio: 1, path: 2, garden: 3, gravel: 4, lawn: 5 } as const;
  const taken: { x0: number; y0: number; x1: number; y1: number }[] = [{ x0: 0.4, y0: 0.4, x1: fp.w - 0.4, y1: fp.d - 0.4 }];
  const hit = (b: (typeof taken)[number]) => taken.some((t) => b.x0 < t.x1 && b.x1 > t.x0 && b.y0 < t.y1 && b.y1 > t.y0);
  for (const x of [...surfaces].sort((a, b) => rank[a.kind] - rank[b.kind])) {
    if (x.ring.length < 3) continue;
    const at = labelAnchor(x);
    const title = (x.label ?? x.kind).length * 10 * 0.78 * px + 4 * px;
    const tb = { x0: at.x - title / 2, y0: at.y - 14 * px, x1: at.x + title / 2, y1: at.y + 1 * px };
    if (hit(tb)) continue;
    const bw = boundsOf(x.ring);
    const subW = 26 * 8.5 * 0.55 * px; // "123 sq ft · bluestone flagging" ≈ 26 chars
    const sb = { x0: at.x - subW / 2, y0: at.y + 1 * px, x1: at.x + subW / 2, y1: at.y + 12 * px };
    const sub = subW <= Math.max(bw.maxX - bw.minX, bw.maxY - bw.minY) * 1.05 && !hit(sb);
    taken.push(tb);
    if (sub) taken.push(sb);
    out.set(x.id, { at, sub });
  }
  return out;
}

function SurfaceLabel({ x, at, name, fs, look }: { x: SiteSurface; at: LabelSpot; name: string; fs: (px: number) => number; look: SiteLook }) {
  const c = at.at;
  const sqft = Math.round(ringArea(x.ring) / SQFT);
  return (
    <g pointerEvents="none">
      <text x={c.x} y={c.y - fs(4)} fontSize={fs(10)} fill={look.ink} textAnchor="middle" fontWeight={700} letterSpacing={fs(1.2)} paintOrder="stroke" stroke={look.paper} strokeWidth={fs(3)} strokeLinejoin="round">
        {(x.label ?? x.kind).toUpperCase()}
      </text>
      {at.sub && (
        <text x={c.x} y={c.y + fs(8)} fontSize={fs(8.5)} fill={look.soft} textAnchor="middle" paintOrder="stroke" stroke={look.paper} strokeWidth={fs(3)} strokeLinejoin="round">
          {`${sqft.toLocaleString()} sq ft · ${name.toLowerCase()}`}
        </text>
      )}
    </g>
  );
}

/** A fence's name along its longest run, on the side away from the cottage (reads left to right). */
function FenceLabel({ line, text, fs, look, away }: { line: Vec2[]; text: string; fs: (px: number) => number; look: SiteLook; away: Vec2 }) {
  let i = 1, best = -1;
  for (let k = 1; k < line.length; k++) {
    const L = Math.hypot(line[k].x - line[k - 1].x, line[k].y - line[k - 1].y);
    if (L > best) { best = L; i = k; }
  }
  const a = line[i - 1], b = line[i];
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const up = ang > 90 || ang < -90 ? ang + 180 : ang;
  // text above the line (local -y) when that side is away from the cottage, else below
  const r = (up * Math.PI) / 180;
  const nUp = { x: Math.sin(r), y: -Math.cos(r) };
  const above = (mid.x - away.x) * nUp.x + (mid.y - away.y) * nUp.y > 0;
  return (
    <text transform={`translate(${mid.x} ${mid.y}) rotate(${up})`} y={above ? -fs(5) : fs(11)} fontSize={fs(8.5)} fill={look.soft} textAnchor="middle" pointerEvents="none" paintOrder="stroke" stroke={look.paper} strokeWidth={fs(3)} strokeLinejoin="round">
      {text}
    </text>
  );
}

function DeckStepsSymbol({ s, look }: { s: SiteSurface; look: SiteLook }) {
  if (!s.steps || s.ring.length < 3) return null;
  const n = s.ring.length;
  const e = ((s.steps.edge % n) + n) % n;
  const a = s.ring[e], b = s.ring[(e + 1) % n];
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const al = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const mid = { x: a.x + (b.x - a.x) * s.steps.t, y: a.y + (b.y - a.y) * s.steps.t };
  const c = centroidOf(s.ring);
  let out = { x: al.y, y: -al.x };
  if ((mid.x + out.x - c.x) ** 2 + (mid.y + out.y - c.y) ** 2 < (mid.x - c.x) ** 2 + (mid.y - c.y) ** 2) out = { x: -out.x, y: -out.y };
  const h = s.steps.width / 2, tread = 0.28, count = 3;
  const pts: string[] = [];
  for (let i = 0; i <= count; i++) {
    const o = { x: mid.x + out.x * tread * i, y: mid.y + out.y * tread * i };
    pts.push(`M${o.x - al.x * h} ${o.y - al.y * h}L${o.x + al.x * h} ${o.y + al.y * h}`);
  }
  const f = { x: mid.x + out.x * tread * count, y: mid.y + out.y * tread * count };
  pts.push(`M${mid.x - al.x * h} ${mid.y - al.y * h}L${f.x - al.x * h} ${f.y - al.y * h}M${mid.x + al.x * h} ${mid.y + al.y * h}L${f.x + al.x * h} ${f.y + al.y * h}`);
  return (
    <g pointerEvents="none">
      <path d={pts.join('')} fill={look.paper} stroke={look.ink} strokeWidth={0.9} {...NS} />
      <path d={`M${mid.x + out.x * 0.1} ${mid.y + out.y * 0.1}L${f.x - out.x * 0.08} ${f.y - out.y * 0.08}`} stroke={look.ink} strokeWidth={0.7} markerEnd="" {...NS} />
    </g>
  );
}

export default SitePlanLayer;
