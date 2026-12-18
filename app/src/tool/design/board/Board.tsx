// Presentation board: the sheet itself, one SVG in board units (px at 1x). Pictures come in as data URLs (the 3D
// renders, shots.tsx); the floor plan is the drawing sheets' vector plan (sheets/drawings PlanDrawing), so it stays
// sharp at any export size. One ink: the blueprint pictures and the plan are drawn in the studio blue and mapped to
// the chosen ink and paper by an SVG colour matrix (data.ts inkMatrix); text and rules use the ink directly.
import { memo, type ReactNode } from 'react';
import type { DesignDoc } from '../model';
import { PlanDrawing } from '../sheets/drawings';
import { boardFrame, ftIn, inkMatrix, isIdentityInk, moneyShort, storiesText, wrapText, type BoardOptions, type BoardPiece, type BoardStats, type Rect, type ShotKind } from './data';

export const BOARD_FONT = "'DM Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";

let measureCtx: CanvasRenderingContext2D | null = null;
/** Text width in board units (canvas measure in the app font; a rough estimate without a DOM). */
export function textWidth(s: string, size: number, weight = 400, track = 0): number {
  if (typeof document !== 'undefined') {
    measureCtx ??= document.createElement('canvas').getContext('2d');
    if (measureCtx) {
      measureCtx.font = `${weight} ${size}px ${BOARD_FONT}`;
      return measureCtx.measureText(s).width + track * size * Math.max(0, s.length - 1);
    }
  }
  return s.length * size * (0.5 + track);
}

/** The biggest size (down to `min`) at which `text` fits `maxW` in `maxLines` lines. */
function fitTitle(text: string, maxW: number, size: number, min: number, maxLines: number, weight: number) {
  for (let s = size; s >= min; s -= 2) {
    const lines = wrapText(text, maxW, (t) => textWidth(t, s, weight, -0.01), 99);
    if (lines.length <= maxLines) return { size: s, lines };
  }
  return { size: min, lines: wrapText(text, maxW, (t) => textWidth(t, min, weight, -0.01), maxLines) };
}

export interface BoardProps {
  doc: DesignDoc;
  opts: BoardOptions;
  stats: BoardStats;
  pieces: BoardPiece[];
  /** Picture per kind (data URL) once rendered. */
  shots: Partial<Record<ShotKind, string>>;
  address?: string;
  date?: Date;
  /** Unique id prefix for defs (several boards on a page). */
  uid?: string;
  className?: string;
  style?: React.CSSProperties;
}

interface Ctx { ink: string; paper: string; uid: string; filter?: string }

function Caps({ x, y, children, size = 9, weight = 600, track = 0.16, fill, opacity, anchor = 'start' }: { x: number; y: number; children: ReactNode; size?: number; weight?: number; track?: number; fill: string; opacity?: number; anchor?: 'start' | 'middle' | 'end' }) {
  return (
    <text x={x} y={y} fontFamily={BOARD_FONT} fontSize={size} fontWeight={weight} letterSpacing={`${track}em`} fill={fill} opacity={opacity} textAnchor={anchor}>
      {typeof children === 'string' ? children.toUpperCase() : children}
    </text>
  );
}

function Lines({ x, y, lines, size, lh, weight = 400, fill, opacity, track }: { x: number; y: number; lines: string[]; size: number; lh: number; weight?: number; fill: string; opacity?: number; track?: number }) {
  return (
    <text x={x} y={y} fontFamily={BOARD_FONT} fontSize={size} fontWeight={weight} fill={fill} opacity={opacity} letterSpacing={track ? `${track}em` : undefined}>
      {lines.map((l, i) => (
        <tspan key={i} x={x} dy={i ? lh : 0}>
          {l}
        </tspan>
      ))}
    </text>
  );
}

/** A 3D picture in its slot; blueprint pictures go through the ink map. */
function Shot({ c, rect, href, ink, label, multiply }: { c: Ctx; rect: Rect; href?: string; ink: boolean; label: string; multiply?: boolean }) {
  if (!href)
    return (
      <g>
        <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} fill="none" stroke={c.ink} strokeOpacity={0.18} strokeDasharray="3 4" />
        <Caps x={rect.x + rect.w / 2} y={rect.y + rect.h / 2} fill={c.ink} opacity={0.45} anchor="middle">{`Drawing ${label}…`}</Caps>
      </g>
    );
  return (
    <image href={href} x={rect.x} y={rect.y} width={rect.w} height={rect.h} preserveAspectRatio="xMidYMid meet" filter={ink ? c.filter : undefined}
      style={multiply ? { mixBlendMode: 'multiply' } : undefined} />
  );
}

/** The floor plan fitted in a rect; without dimensions it is clipped to the walls. */
function Plan({ c, doc, rect, dims }: { c: Ctx; doc: DesignDoc; rect: Rect; dims: boolean }) {
  const fp = doc.footprint;
  const pad = dims ? 50 : 10;
  const S = Math.max(1, Math.min((rect.w - 2 * pad) / fp.w, (rect.h - 2 * pad) / fp.d));
  const ox = rect.x + (rect.w - fp.w * S) / 2, oy = rect.y + (rect.h - fp.d * S) / 2;
  const clip = `${c.uid}-planclip`;
  let body: ReactNode;
  try {
    body = <PlanDrawing doc={doc} level={0} ox={ox} oy={oy} S={S} uid={`${c.uid}p`} />;
  } catch (e) {
    console.warn('[board] plan drawing failed', e);
    body = <rect x={ox} y={oy} width={fp.w * S} height={fp.d * S} fill="none" stroke="#2b3a9e" strokeWidth={1.4} />;
  }
  return (
    <g>
      {!dims && (
        <defs>
          <clipPath id={clip}>
            <rect x={ox - 8} y={oy - 8} width={fp.w * S + 16} height={fp.d * S + 16} />
          </clipPath>
        </defs>
      )}
      <g filter={c.filter} clipPath={dims ? undefined : `url(#${clip})`}>
        {body}
      </g>
    </g>
  );
}

/** Scale bar in feet for a plan drawn at S units per metre, and a north arrow. */
function ScaleNorth({ c, x, y, S }: { c: Ctx; x: number; y: number; S: number }) {
  const ft = 0.3048 * S;
  const step = ft * 4 > 60 ? 2 : 4;
  const n = 4;
  return (
    <g>
      {Array.from({ length: n }, (_, i) => (
        <rect key={i} x={x + i * step * ft} y={y} width={step * ft} height={3.2} fill={i % 2 ? c.paper : c.ink} stroke={c.ink} strokeWidth={0.6} />
      ))}
      {[0, n].map((i) => (
        <text key={i} x={x + i * step * ft} y={y + 12} fontFamily={BOARD_FONT} fontSize={7} fill={c.ink} opacity={0.7} textAnchor="middle">
          {i * step}
          {i === n ? ' ft' : ''}
        </text>
      ))}
    </g>
  );
}

function planScale(doc: DesignDoc, rect: Rect, dims: boolean) {
  const pad = dims ? 50 : 10;
  return Math.max(1, Math.min((rect.w - 2 * pad) / doc.footprint.w, (rect.h - 2 * pad) / doc.footprint.d));
}

function North({ c, x, y, r = 9 }: { c: Ctx; x: number; y: number; r?: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={r} fill="none" stroke={c.ink} strokeWidth={0.7} />
      <path d={`M${x} ${y - r + 1.5}L${x + 3.6} ${y + 4}L${x} ${y + 2}Z`} fill={c.ink} />
      <path d={`M${x} ${y - r + 1.5}L${x - 3.6} ${y + 4}L${x} ${y + 2}Z`} fill="none" stroke={c.ink} strokeWidth={0.6} />
      <text x={x} y={y - r - 4} fontFamily={BOARD_FONT} fontSize={7} fontWeight={600} fill={c.ink} textAnchor="middle">N</text>
    </g>
  );
}

function statList(stats: BoardStats): { label: string; value: string }[] {
  return [
    { label: 'Floor area', value: `${stats.areaSqft.toLocaleString('en-US')} sq ft` },
    stats.beds === 0 ? { label: 'Layout', value: 'Studio' } : { label: stats.beds === 1 ? 'Bedroom' : 'Bedrooms', value: String(stats.beds) },
    { label: stats.baths === 1 ? 'Bath' : 'Baths', value: String(stats.baths) },
    { label: 'Est. cost', value: stats.cost ? moneyShort(stats.cost.total) : '—' },
  ];
}

/** Stats in a row with hairline separators. */
function StatRow({ c, x, y, w, stats, extra = [], size = 20 }: { c: Ctx; x: number; y: number; w: number; stats: BoardStats; extra?: { label: string; value: string }[]; size?: number }) {
  const list = [...statList(stats), ...extra];
  const cw = w / list.length;
  return (
    <g>
      {list.map((s, i) => (
        <g key={s.label}>
          {i > 0 && <line x1={x + i * cw - 14} x2={x + i * cw - 14} y1={y - size} y2={y + 16} stroke={c.ink} strokeOpacity={0.22} strokeWidth={0.75} />}
          <text x={x + i * cw} y={y} fontFamily={BOARD_FONT} fontSize={size} fontWeight={500} fill={c.ink} letterSpacing="-0.01em">
            {s.value}
          </text>
          <Caps x={x + i * cw} y={y + 15} size={Math.max(7.5, size * 0.38)} fill={c.ink} opacity={0.62}>{s.label}</Caps>
        </g>
      ))}
    </g>
  );
}

const dateText = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

function Defs({ c, w, h, grid }: { c: Ctx; w: number; h: number; grid: boolean }) {
  const m = c.filter ? inkMatrix(c.ink, c.paper) : null;
  return (
    <defs>
      {m && (
        <filter id={`${c.uid}-ink`} colorInterpolationFilters="sRGB" x="0" y="0" width="1" height="1" filterUnits="objectBoundingBox">
          <feColorMatrix type="matrix" values={m.map((v) => +v.toFixed(5)).join(' ')} />
        </filter>
      )}
      {grid && (
        <pattern id={`${c.uid}-grid`} patternUnits="userSpaceOnUse" width={100} height={100} x={0} y={0}>
          <path d={Array.from({ length: 5 }, (_, i) => `M${i * 20} 0V100M0 ${i * 20}H100`).join('')} stroke={c.ink} strokeOpacity={0.045} strokeWidth={0.5} fill="none" />
          <path d="M0 0V100M0 0H100" stroke={c.ink} strokeOpacity={0.075} strokeWidth={0.6} fill="none" />
        </pattern>
      )}
      <rect id={`${c.uid}-sheet`} width={w} height={h} />
    </defs>
  );
}

function Paper({ c, w, h, grid, inset = 18 }: { c: Ctx; w: number; h: number; grid: boolean; inset?: number }) {
  return (
    <g>
      <rect width={w} height={h} fill={c.paper} />
      {grid && <rect x={inset} y={inset} width={w - 2 * inset} height={h - 2 * inset} fill={`url(#${c.uid}-grid)`} />}
      <rect x={inset} y={inset} width={w - 2 * inset} height={h - 2 * inset} fill="none" stroke={c.ink} strokeOpacity={0.28} strokeWidth={0.75} />
    </g>
  );
}

// ------------------------------------------------------------------ layouts

const KICKER = 'Backyard cottage';

function Hero({ c, p }: { c: Ctx; p: BoardProps }) {
  const f = boardFrame('hero');
  const { opts, stats, pieces, doc } = p;
  const colX = f.w - 44 - 300, colW = 300;
  const t = fitTitle(opts.title, colW, 34, 24, 3, 600);
  let y = 76;
  const els: ReactNode[] = [];
  els.push(<Caps key="k" x={colX} y={y} fill={c.ink} opacity={0.65} size={8.5}>{`${KICKER} · ${storiesText(doc.footprint.stories)}`}</Caps>);
  y += 14 + t.size;
  els.push(<Lines key="t" x={colX} y={y} lines={t.lines} size={t.size} lh={t.size * 1.08} weight={600} fill={c.ink} track={-0.015} />);
  y += (t.lines.length - 1) * t.size * 1.08 + 26;
  const sub = wrapText(opts.subtitle, colW, (s) => textWidth(s, 12.5), 5);
  if (opts.subtitle.trim()) {
    els.push(<Lines key="s" x={colX} y={y} lines={sub} size={12.5} lh={19} fill={c.ink} opacity={0.8} />);
    y += (sub.length - 1) * 19 + 22;
  }
  if (p.address) {
    els.push(<Caps key="a" x={colX} y={y} fill={c.ink} opacity={0.62} size={8}>{p.address}</Caps>);
    y += 20;
  }
  els.push(<line key="r1" x1={colX} x2={colX + colW} y1={y} y2={y} stroke={c.ink} strokeOpacity={0.35} strokeWidth={0.75} />);
  y += 34;
  const list = statList(stats);
  list.forEach((s, i) => {
    const cx = colX + (i % 2) * (colW / 2), cy = y + Math.floor(i / 2) * 50;
    els.push(
      <g key={`st${i}`}>
        <text x={cx} y={cy} fontFamily={BOARD_FONT} fontSize={23} fontWeight={500} fill={c.ink} letterSpacing="-0.01em">{s.value}</text>
        <Caps x={cx} y={cy + 15} size={8} fill={c.ink} opacity={0.6}>{s.label}</Caps>
      </g>,
    );
  });
  y += 50 * Math.ceil(list.length / 2) + 4;
  els.push(<line key="r2" x1={colX} x2={colX + colW} y1={y} y2={y} stroke={c.ink} strokeOpacity={0.35} strokeWidth={0.75} />);
  y += 26;
  if (pieces.length) {
    els.push(<Caps key="kp" x={colX} y={y} fill={c.ink} size={8.5} opacity={0.65}>Key pieces</Caps>);
    y += 22;
    pieces.slice(0, 6).forEach((pc, i) => {
      els.push(
        <g key={`p${pc.id}`}>
          <text x={colX} y={y} fontFamily={BOARD_FONT} fontSize={9} fontWeight={500} fill={c.ink} opacity={0.55} letterSpacing="0.06em">{String(i + 1).padStart(2, '0')}</text>
          <Caps x={colX + 24} y={y} fill={c.ink} size={9} track={0.14}>{pc.text.length > 30 ? `${pc.text.slice(0, 29)}…` : pc.text}</Caps>
          <text x={colX + colW} y={y} fontFamily={BOARD_FONT} fontSize={9} fill={c.ink} opacity={0.55} textAnchor="end">{pc.size}</text>
        </g>,
      );
      y += 19;
    });
    y += 8;
  }
  const bottom = f.h - 44 - 26;
  const planTop = Math.max(y + 16, Math.min(f.plan!.y, bottom - 300));
  const planRect: Rect = { x: colX, y: planTop + 14, w: colW, h: Math.max(80, bottom - planTop - 30) };
  const S = planScale(doc, planRect, opts.dims);
  const shot = f.shots[0];
  return (
    <g>
      <Shot c={c} rect={shot.rect} href={p.shots.axon} ink label="the axonometric" />
      {els}
      <Caps x={colX} y={planTop} fill={c.ink} size={8.5} opacity={0.65}>Ground floor plan</Caps>
      <Plan c={c} doc={doc} rect={planRect} dims={opts.dims} />
      <ScaleNorth c={c} x={colX} y={bottom - 2} S={S} />
      <North c={c} x={colX + colW - 10} y={bottom - 4} />
      <Caps x={44} y={f.h - 38} fill={c.ink} size={8} opacity={0.6}>{`Exploded axonometric · cut-away from the front left · ${ftIn(doc.footprint.w)} × ${ftIn(doc.footprint.d)}`}</Caps>
      <Caps x={colX + colW} y={f.h - 38} fill={c.ink} size={8} opacity={0.6} anchor="end">{dateText(p.date ?? new Date())}</Caps>
    </g>
  );
}

/** Title band for the landscape multi-picture sheets. */
function Header({ c, p, w }: { c: Ctx; p: BoardProps; w: number }) {
  const t = fitTitle(p.opts.title, 560, 34, 24, 1, 600);
  const subX = 660, subW = w - 44 - subX;
  const sub = wrapText(p.opts.subtitle, subW, (s) => textWidth(s, 12), 3);
  return (
    <g>
      <Caps x={44} y={64} fill={c.ink} opacity={0.65} size={8.5}>{[KICKER, storiesText(p.doc.footprint.stories), p.address].filter(Boolean).join(' · ')}</Caps>
      <Lines x={44} y={104} lines={t.lines} size={t.size} lh={t.size} weight={600} fill={c.ink} track={-0.015} />
      {p.opts.subtitle.trim() && <Lines x={subX} y={76} lines={sub} size={12} lh={18} fill={c.ink} opacity={0.8} />}
      <line x1={44} x2={w - 44} y1={124} y2={124} stroke={c.ink} strokeOpacity={0.35} strokeWidth={0.75} />
    </g>
  );
}

function Caption({ c, x, y, n, text }: { c: Ctx; x: number; y: number; n: string; text: string }) {
  return (
    <g>
      <text x={x} y={y} fontFamily={BOARD_FONT} fontSize={8.5} fontWeight={600} fill={c.ink} opacity={0.5} letterSpacing="0.08em">{n}</text>
      <Caps x={x + 20} y={y} fill={c.ink} size={8.5}>{text}</Caps>
    </g>
  );
}

function Footer({ c, p, w, h }: { c: Ctx; p: BoardProps; w: number; h: number }) {
  return (
    <g>
      <line x1={44} x2={w - 44} y1={h - 92} y2={h - 92} stroke={c.ink} strokeOpacity={0.35} strokeWidth={0.75} />
      <StatRow c={c} x={44} y={h - 56} w={w - 88 - 120} stats={p.stats} extra={[{ label: 'Footprint', value: `${ftIn(p.doc.footprint.w)} × ${ftIn(p.doc.footprint.d)}` }]} size={19} />
      <Caps x={w - 44} y={h - 41} fill={c.ink} size={8} opacity={0.6} anchor="end">{dateText(p.date ?? new Date())}</Caps>
    </g>
  );
}

function Triptych({ c, p }: { c: Ctx; p: BoardProps }) {
  const f = boardFrame('triptych');
  const [ax, eye] = f.shots;
  const plan = f.plan!;
  const planRect: Rect = { x: plan.x, y: plan.y, w: plan.w, h: plan.h - 6 };
  return (
    <g>
      <Header c={c} p={p} w={f.w} />
      <Shot c={c} rect={ax.rect} href={p.shots.axon} ink label="the axonometric" />
      <Caption c={c} x={ax.rect.x} y={ax.rect.y + ax.rect.h + 2} n="01" text="Exploded axonometric" />
      <Shot c={c} rect={eye.rect} href={p.shots.eye} ink={false} label="the view" />
      <Caption c={c} x={eye.rect.x} y={eye.rect.y + eye.rect.h + 18} n="02" text="View from the garden" />
      <Plan c={c} doc={p.doc} rect={planRect} dims={p.opts.dims} />
      <Caption c={c} x={plan.x} y={plan.y + plan.h + 2} n="03" text="Ground floor plan" />
      <North c={c} x={plan.x + plan.w - 10} y={plan.y + plan.h - 4} />
      <Footer c={c} p={p} w={f.w} h={f.h} />
    </g>
  );
}

function Diptych({ c, p }: { c: Ctx; p: BoardProps }) {
  const f = boardFrame('diptych');
  const [a, b] = f.shots;
  const mid = (a.rect.x + a.rect.w + b.rect.x) / 2;
  return (
    <g>
      <Header c={c} p={p} w={f.w} />
      <Shot c={c} rect={a.rect} href={p.shots.axon} ink label="the blueprint" />
      <Shot c={c} rect={b.rect} href={p.shots.photoAxon} ink={false} label="the photo" multiply />
      <line x1={mid} x2={mid} y1={a.rect.y + 20} y2={a.rect.y + a.rect.h - 20} stroke={c.ink} strokeOpacity={0.22} strokeWidth={0.75} />
      <Caption c={c} x={a.rect.x} y={a.rect.y + a.rect.h + 2} n="01" text="Blueprint · axonometric cut-away" />
      <Caption c={c} x={b.rect.x} y={b.rect.y + b.rect.h + 2} n="02" text="Photoreal · the same view" />
      <Footer c={c} p={p} w={f.w} h={f.h} />
    </g>
  );
}

function Square({ c, p }: { c: Ctx; p: BoardProps }) {
  const f = boardFrame('square');
  const t = fitTitle(p.opts.title, f.w - 120, 50, 32, 1, 600);
  const sub = wrapText(p.opts.subtitle, f.w - 120, (s) => textWidth(s, 16), 1);
  return (
    <g>
      <Caps x={60} y={78} fill={c.ink} opacity={0.65} size={11}>{[KICKER, storiesText(p.doc.footprint.stories)].join(' · ')}</Caps>
      <Lines x={60} y={78 + 16 + t.size} lines={t.lines} size={t.size} lh={t.size} weight={600} fill={c.ink} track={-0.02} />
      {p.opts.subtitle.trim() && <Lines x={60} y={78 + 16 + t.size + 34} lines={sub} size={16} lh={22} fill={c.ink} opacity={0.78} />}
      <Shot c={c} rect={f.shots[0].rect} href={p.shots.axon} ink label="the axonometric" />
      <line x1={60} x2={f.w - 60} y1={930} y2={930} stroke={c.ink} strokeOpacity={0.35} strokeWidth={1} />
      <StatRow c={c} x={60} y={985} w={f.w - 120} stats={p.stats} size={30} />
      <Caps x={f.w - 60} y={1040} fill={c.ink} size={10} opacity={0.55} anchor="end">{dateText(p.date ?? new Date())}</Caps>
    </g>
  );
}

function Story({ c, p }: { c: Ctx; p: BoardProps }) {
  const f = boardFrame('story');
  const t = fitTitle(p.opts.title, f.w - 140, 68, 44, 2, 600);
  const sub = wrapText(p.opts.subtitle, f.w - 140, (s) => textWidth(s, 21), 3);
  const ty = 150 + 18 + t.size;
  const sy = ty + (t.lines.length - 1) * t.size * 1.04 + 44;
  const [ax, eye] = f.shots;
  return (
    <g>
      <Caps x={70} y={150} fill={c.ink} opacity={0.65} size={14}>{[KICKER, storiesText(p.doc.footprint.stories)].join(' · ')}</Caps>
      <Lines x={70} y={ty} lines={t.lines} size={t.size} lh={t.size * 1.04} weight={600} fill={c.ink} track={-0.02} />
      {p.opts.subtitle.trim() && <Lines x={70} y={sy} lines={sub} size={21} lh={30} fill={c.ink} opacity={0.78} />}
      <Shot c={c} rect={ax.rect} href={p.shots.axon} ink label="the axonometric" />
      <Shot c={c} rect={eye.rect} href={p.shots.eye} ink={false} label="the view" />
      <line x1={70} x2={f.w - 70} y1={1712} y2={1712} stroke={c.ink} strokeOpacity={0.35} strokeWidth={1} />
      <StatRow c={c} x={70} y={1772} w={f.w - 140} stats={p.stats} size={34} />
      <Caps x={f.w / 2} y={1856} fill={c.ink} size={12} opacity={0.5} anchor="middle">{dateText(p.date ?? new Date())}</Caps>
    </g>
  );
}

export const Board = memo(function Board(p: BoardProps) {
  const { opts } = p;
  const f = boardFrame(opts.layout);
  const uid = p.uid ?? 'board';
  const c: Ctx = { ink: opts.ink, paper: opts.paper, uid, filter: isIdentityInk(opts.ink, opts.paper) ? undefined : `url(#${uid}-ink)` };
  const L = { hero: Hero, triptych: Triptych, diptych: Diptych, square: Square, story: Story }[opts.layout];
  const social = opts.layout === 'square' || opts.layout === 'story';
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${f.w} ${f.h}`}
      width={f.w}
      height={f.h}
      className={p.className}
      style={p.style}
      data-board={opts.layout}
      fontFamily={BOARD_FONT}
    >
      <Defs c={c} w={f.w} h={f.h} grid={opts.grid} />
      <Paper c={c} w={f.w} h={f.h} grid={opts.grid} inset={social ? 28 : 18} />
      <L c={c} p={p} />
    </svg>
  );
});
