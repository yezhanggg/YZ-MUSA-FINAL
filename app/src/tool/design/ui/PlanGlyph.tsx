// A catalog piece's plan symbol as a small SVG: the thumbnail when the catalog lane has no picture of its own.
// Drawn in the blueprint ink on white, front of the piece at the bottom (item-local +y), lines a constant width.
import { useMemo } from 'react';
import { BLUEPRINT, type CatalogItem, type PlanShape } from '../contracts';
import { planShapes } from './catalog';

const FILL: Record<NonNullable<PlanShape['fill']>, string> = { none: 'none', body: '#ffffff', accent: BLUEPRINT.ink, glass: '#dfe6fb' };

export function PlanGlyph({ item, className, stroke = 1.25 }: { item: CatalogItem; className?: string; stroke?: number }) {
  const shapes = useMemo(() => planShapes(item), [item]);
  const { w, d } = item.size;
  const pad = Math.max(w, d) * 0.08 + 0.02;
  // Doors and windows are thin: show them on a short stretch of wall so the symbol reads.
  const thin = d < 0.2;
  const vh = thin ? Math.max(d, w * 0.55) : d;
  return (
    <svg viewBox={`${-w / 2 - pad} ${-vh / 2 - pad} ${w + 2 * pad} ${vh + 2 * pad}`} className={className} aria-hidden preserveAspectRatio="xMidYMid meet">
      {shapes.map((s, i) => (
        <path
          key={i}
          d={s.d}
          fill={FILL[s.fill ?? 'none']}
          stroke={s.stroke === 'none' ? 'none' : BLUEPRINT.ink}
          strokeWidth={s.stroke === 'thin' ? stroke * 0.6 : stroke}
          strokeDasharray={s.stroke === 'dash' ? '3 2.5' : undefined}
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}
