// A small blueprint drawing of a doc (one level) for option thumbnails: walls in ink, door/window gaps, pieces with
// their catalog plan symbols (a plain outline when a piece has none), room names. Plain SVG in metres.
import { memo } from 'react';
import { BLUEPRINT, type CatalogItem, type PlanShape } from '../contracts';
import type { DesignDoc, Item } from '../model';

const INK = BLUEPRINT.ink;

function shapesFor(it: Item, cat?: Pick<CatalogItem, 'plan'>): PlanShape[] {
  if (cat) {
    try {
      const xs = cat.plan(it);
      if (Array.isArray(xs) && xs.length) return xs;
    } catch {
      /* fall back to the outline */
    }
  }
  const { w, d } = it.size;
  return [{ d: `M${-w / 2} ${-d / 2}H${w / 2}V${d / 2}H${-w / 2}Z`, fill: 'body', stroke: 'line' }];
}

export const MiniPlan = memo(function MiniPlan({ doc, level = 0, catalog, className, title }: { doc: DesignDoc; level?: number; catalog?: Map<string, Pick<CatalogItem, 'plan'>>; className?: string; title?: string }) {
  const { w, d } = doc.footprint;
  const pad = 0.35;
  const walls = doc.walls.filter((x) => x.level === level);
  const byId = new Map(walls.map((x) => [x.id, x]));
  const label = Math.max(0.22, Math.min(0.34, Math.min(w, d) / 22));
  return (
    <svg viewBox={`${-pad} ${-pad} ${w + 2 * pad} ${d + 2 * pad}`} className={className} role="img" aria-label={title ?? `Plan of ${doc.name}`} preserveAspectRatio="xMidYMid meet">
      <rect x={-pad} y={-pad} width={w + 2 * pad} height={d + 2 * pad} fill={BLUEPRINT.paper} />
      {doc.items
        .filter((i) => i.level === level)
        .map((i) => (
          <g key={i.id} transform={`translate(${i.pos.x} ${i.pos.y}) rotate(${(i.rot * 180) / Math.PI})`}>
            {shapesFor(i, catalog?.get(i.type)).map((s, k) => (
              <path
                key={k}
                d={s.d}
                fill={s.fill === 'accent' || (i.accent && s.fill === 'body') ? INK : s.fill === 'none' ? 'none' : '#fff'}
                fillOpacity={s.fill === 'glass' ? 0.3 : 1}
                stroke={s.stroke === 'none' ? 'none' : INK}
                strokeWidth={s.stroke === 'thin' || s.stroke === 'dash' ? 0.6 : 1}
                strokeDasharray={s.stroke === 'dash' ? '3 2' : undefined}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>
        ))}
      {walls.map((x) => (
        <line key={x.id} x1={x.a.x} y1={x.a.y} x2={x.b.x} y2={x.b.y} stroke={INK} strokeWidth={x.thickness} strokeLinecap="square" />
      ))}
      {doc.openings.map((o) => {
        const wl = byId.get(o.wallId);
        if (!wl) return null;
        const L = Math.hypot(wl.b.x - wl.a.x, wl.b.y - wl.a.y) || 1;
        const ux = (wl.b.x - wl.a.x) / L;
        const uy = (wl.b.y - wl.a.y) / L;
        const p = { x: wl.a.x + ux * (o.t - o.width / 2), y: wl.a.y + uy * (o.t - o.width / 2) };
        const q = { x: wl.a.x + ux * (o.t + o.width / 2), y: wl.a.y + uy * (o.t + o.width / 2) };
        return (
          <g key={o.id}>
            <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="#fff" strokeWidth={wl.thickness + 0.02} />
            {o.kind === 'window' && <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={INK} strokeWidth={0.025} />}
          </g>
        );
      })}
      {doc.rooms
        .filter((r) => r.level === level)
        .map((r) => (
          <text key={r.id} x={r.seed.x} y={r.seed.y} fontSize={label} textAnchor="middle" dominantBaseline="middle" fill={INK} fillOpacity={0.75} style={{ fontWeight: 600, letterSpacing: '0.04em', paintOrder: 'stroke', stroke: '#fff', strokeWidth: label * 0.35 }}>
            {r.name.toUpperCase()}
          </text>
        ))}
    </svg>
  );
});
