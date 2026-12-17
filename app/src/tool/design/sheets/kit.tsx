// Drawing sheets: the sheet frame, title block, tables, symbols and scales every sheet uses.
// Sheet space is points (1/72 in) on a Tabloid 17 x 11 in landscape page: 1224 x 792. One ink (#2b3a9e) on white.
import type { ReactNode } from 'react';
import { BLUEPRINT } from '../contracts';

export const PAGE_W = 1224;
export const PAGE_H = 792;
export const INK = BLUEPRINT.ink;
export const PAPER = '#ffffff';
export const SOFT = 'rgba(43,58,158,0.55)';
export const FAINT = 'rgba(43,58,158,0.14)';
export const FONT = "'DM Sans', 'Helvetica Neue', Helvetica, Arial, sans-serif";

/** Frame and title block geometry. */
export const M = 22; // outer margin
export const TB_W = 186; // title block strip width
export const AREA = { x: M + 10, y: M + 10, w: PAGE_W - 2 * M - TB_W - 26, h: PAGE_H - 2 * M - 20 };
export const TB_X = PAGE_W - M - TB_W;

/** Line weights, pt. */
export const LW = { heavy: 1.5, cut: 1.2, line: 0.75, thin: 0.45, hair: 0.3 };

// ------------------------------------------------------------------ scales
export interface Scale { inPerFt: number; label: string; ptPerM: number }
const SCALES: [number, string][] = [
  [0.5, '1/2" = 1\'-0"'],
  [3 / 8, '3/8" = 1\'-0"'],
  [0.25, '1/4" = 1\'-0"'],
  [3 / 16, '3/16" = 1\'-0"'],
  [0.125, '1/8" = 1\'-0"'],
  [3 / 32, '3/32" = 1\'-0"'],
  [1 / 16, '1/16" = 1\'-0"'],
];
export const scaleOf = (inPerFt: number, label: string): Scale => ({ inPerFt, label, ptPerM: (inPerFt * 72) / 0.3048 });
export const QUARTER = scaleOf(0.25, SCALES[2][1]);

/** The largest standard scale (at most `max` in/ft) at which w x h metres fit in availW x availH points. */
export function fitScale(wM: number, hM: number, availW: number, availH: number, max = 0.25): Scale {
  for (const [ipf, label] of SCALES) {
    if (ipf > max + 1e-9) continue;
    const s = scaleOf(ipf, label);
    if (wM * s.ptPerM <= availW && hM * s.ptPerM <= availH) return s;
  }
  const [ipf, label] = SCALES[SCALES.length - 1];
  return scaleOf(ipf, label);
}

// ------------------------------------------------------------------ text
export function Txt({
  x, y, children, size = 7, weight = 500, anchor = 'start', track = 0, fill = INK, rotate, caps, opacity, halo,
}: {
  x: number; y: number; children: ReactNode; size?: number; weight?: number; anchor?: 'start' | 'middle' | 'end'; track?: number;
  fill?: string; rotate?: number; caps?: boolean; opacity?: number; halo?: boolean;
}) {
  const content = caps && typeof children === 'string' ? children.toUpperCase() : children;
  return (
    <text
      x={x}
      y={y}
      fontFamily={FONT}
      fontSize={size}
      fontWeight={weight}
      textAnchor={anchor}
      letterSpacing={track ? `${track}em` : undefined}
      fill={fill}
      opacity={opacity}
      transform={rotate ? `rotate(${rotate} ${x} ${y})` : undefined}
      stroke={halo ? PAPER : undefined}
      strokeWidth={halo ? size * 0.32 : undefined}
      paintOrder={halo ? 'stroke' : undefined}
    >
      {content}
    </text>
  );
}

// ------------------------------------------------------------------ defs shared by sheets (pattern units = pt)
export function SheetDefs({ uid }: { uid: string }) {
  return (
    <defs>
      <pattern id={`${uid}-diag`} patternUnits="userSpaceOnUse" width={3.2} height={3.2} patternTransform="rotate(45)">
        <rect width={3.2} height={3.2} fill={PAPER} />
        <line x1={0} y1={0} x2={0} y2={3.2} stroke={INK} strokeWidth={0.4} />
      </pattern>
      <pattern id={`${uid}-wood`} patternUnits="userSpaceOnUse" width={4} height={4} patternTransform="rotate(-45)">
        <rect width={4} height={4} fill={PAPER} />
        <line x1={0} y1={0} x2={0} y2={4} stroke={INK} strokeWidth={0.35} />
        <line x1={2} y1={0} x2={2} y2={4} stroke={INK} strokeWidth={0.2} strokeDasharray="1 1" />
      </pattern>
      <pattern id={`${uid}-earth`} patternUnits="userSpaceOnUse" width={9} height={9}>
        <path d="M0 9L9 0M-2 2L2 -2M7 11L11 7" stroke={INK} strokeWidth={0.4} />
        <path d="M2 9L9 2" stroke={INK} strokeWidth={0.25} strokeOpacity={0.6} />
      </pattern>
      <pattern id={`${uid}-conc`} patternUnits="userSpaceOnUse" width={14} height={14}>
        <rect width={14} height={14} fill={PAPER} />
        {[[2, 3, 0.45], [8, 2, 0.35], [11, 8, 0.5], [4, 10, 0.4], [7, 6.5, 0.3], [12.5, 12.5, 0.35], [1, 13, 0.3]].map(([x, y, r], i) => (
          <circle key={i} cx={x} cy={y} r={r} fill={INK} />
        ))}
        <path d="M5 4l1.6 0.5l-0.9 1.1z M10 11l1.4 0.4l-0.8 1z" fill="none" stroke={INK} strokeWidth={0.3} />
      </pattern>
    </defs>
  );
}

// ------------------------------------------------------------------ title block
export interface TitleInfo {
  project: string;
  address: string[];
  date: string;
  sheet: string;
  title: string;
  scale: string;
  index: number;
  total: number;
  facts: [string, string][];
  sheets: { sheet: string; title: string }[];
}

export function Frame({ uid, info, children }: { uid: string; info: TitleInfo; children: ReactNode }) {
  const x = TB_X, y = M, w = TB_W, h = PAGE_H - 2 * M;
  let cy = y;
  const row = (hgt: number) => {
    const top = cy;
    cy += hgt;
    return top;
  };
  const brandY = row(58);
  const projY = row(92);
  const factsY = row(18 + info.facts.length * 12.5);
  const indexY = row(18 + info.sheets.length * 11.5);
  const stampY = row(60);
  const metaY = row(70);
  const numY = cy;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${PAGE_W} ${PAGE_H}`} width={PAGE_W} height={PAGE_H} fontFamily={FONT} data-sheet={info.sheet} style={{ width: '100%', height: 'auto', display: 'block' }}>
      <SheetDefs uid={uid} />
      <rect width={PAGE_W} height={PAGE_H} fill={PAPER} />
      {/* border */}
      <rect x={M} y={M} width={PAGE_W - 2 * M} height={PAGE_H - 2 * M} fill="none" stroke={INK} strokeWidth={LW.heavy} />
      <rect x={M + 3} y={M + 3} width={PAGE_W - 2 * M - 6} height={PAGE_H - 2 * M - 6} fill="none" stroke={INK} strokeWidth={LW.hair} />
      {/* drawing area */}
      <g>{children}</g>
      {/* title block */}
      <rect x={x} y={y} width={w} height={h} fill={PAPER} stroke={INK} strokeWidth={LW.heavy} />
      {[projY, factsY, indexY, stampY, metaY, numY].map((yy, i) => (
        <line key={i} x1={x} x2={x + w} y1={yy} y2={yy} stroke={INK} strokeWidth={LW.line} />
      ))}
      <Txt x={x + 12} y={brandY + 22} size={6} weight={700} track={0.28}>DESIGN STUDIO</Txt>
      <Txt x={x + 12} y={brandY + 36} size={9.5} weight={700} track={0.02}>Cottage drawing set</Txt>
      <Txt x={x + 12} y={brandY + 47} size={5.6} fill={SOFT} track={0.04}>Generated live from the design</Txt>

      <Txt x={x + 12} y={projY + 16} size={5.4} weight={700} track={0.24} fill={SOFT}>PROJECT</Txt>
      {wrap(info.project, 24).slice(0, 2).map((l, i) => (
        <Txt key={i} x={x + 12} y={projY + 32 + i * 14} size={12} weight={700}>{l}</Txt>
      ))}
      {info.address.slice(0, 3).map((l, i) => (
        <Txt key={i} x={x + 12} y={projY + 60 + (wrap(info.project, 24).length > 1 ? 12 : 0) + i * 9.5} size={6.4} fill={SOFT}>{l}</Txt>
      ))}

      <Txt x={x + 12} y={factsY + 14} size={5.4} weight={700} track={0.24} fill={SOFT}>DESIGN</Txt>
      {info.facts.map(([k, v], i) => (
        <g key={k}>
          <Txt x={x + 12} y={factsY + 27 + i * 12.5} size={6.4} fill={SOFT}>{k}</Txt>
          <Txt x={x + w - 12} y={factsY + 27 + i * 12.5} size={6.6} weight={600} anchor="end">{v}</Txt>
        </g>
      ))}

      <Txt x={x + 12} y={indexY + 14} size={5.4} weight={700} track={0.24} fill={SOFT}>SHEETS</Txt>
      {info.sheets.map((s, i) => {
        const on = s.sheet === info.sheet;
        return (
          <g key={s.sheet}>
            {on && <rect x={x + 8} y={indexY + 19.5 + i * 11.5} width={w - 16} height={10.5} fill={INK} rx={1} />}
            <Txt x={x + 12} y={indexY + 27.3 + i * 11.5} size={6.3} weight={700} fill={on ? PAPER : INK}>{s.sheet}</Txt>
            <Txt x={x + 32} y={indexY + 27.3 + i * 11.5} size={6.3} fill={on ? PAPER : INK}>{s.title}</Txt>
          </g>
        );
      })}

      {/* stamp */}
      <rect x={x + 10} y={stampY + 10} width={w - 20} height={40} fill="none" stroke={INK} strokeWidth={LW.line} strokeDasharray="3 2" />
      <Txt x={x + w / 2} y={stampY + 26} size={7} weight={700} anchor="middle" track={0.12}>CONCEPT DESIGN</Txt>
      <Txt x={x + w / 2} y={stampY + 39} size={6} weight={600} anchor="middle" track={0.1}>NOT FOR CONSTRUCTION</Txt>

      <Txt x={x + 12} y={metaY + 15} size={5.4} weight={700} track={0.24} fill={SOFT}>DATE</Txt>
      <Txt x={x + 12} y={metaY + 27} size={7.2} weight={600}>{info.date}</Txt>
      <Txt x={x + 12} y={metaY + 45} size={5.4} weight={700} track={0.24} fill={SOFT}>SCALE</Txt>
      <Txt x={x + 12} y={metaY + 57} size={7.2} weight={600}>{info.scale}</Txt>

      <Txt x={x + 12} y={numY + 16} size={5.4} weight={700} track={0.24} fill={SOFT}>SHEET</Txt>
      {wrap(info.title.toUpperCase(), 26).slice(0, 2).map((l, i) => (
        <Txt key={i} x={x + 12} y={numY + 30 + i * 10} size={7.4} weight={700} track={0.08}>{l}</Txt>
      ))}
      <Txt x={x + 12} y={y + h - 16} size={44} weight={700} track={-0.02}>{info.sheet}</Txt>
      <Txt x={x + w - 12} y={y + h - 18} size={6.4} anchor="end" fill={SOFT}>{`${info.index} of ${info.total}`}</Txt>
    </svg>
  );
}

/** Greedy word wrap by character count. */
export function wrap(s: string, n: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of s.split(/\s+/)) {
    if (!w) continue;
    if (cur && (cur + ' ' + w).length > n) {
      out.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) out.push(cur);
  return out.length ? out : [''];
}

// ------------------------------------------------------------------ drawing titles, north arrow, scale bar
/** "1 / A2  FRONT ELEVATION" with the scale under it, like a set's drawing title. */
export function DrawingTitle({ x, y, n, sheet, title, scale, width = 200 }: { x: number; y: number; n: number | string; sheet: string; title: string; scale?: string; width?: number }) {
  const r = 10;
  return (
    <g>
      <circle cx={x + r} cy={y} r={r} fill={PAPER} stroke={INK} strokeWidth={LW.line} />
      <line x1={x} x2={x + 2 * r} y1={y} y2={y} stroke={INK} strokeWidth={LW.thin} />
      <Txt x={x + r} y={y - 2.6} size={6.6} weight={700} anchor="middle">{String(n)}</Txt>
      <Txt x={x + r} y={y + 7.4} size={5.4} weight={600} anchor="middle">{sheet}</Txt>
      <line x1={x + 2 * r + 4} x2={x + 2 * r + 4 + width} y1={y + 1} y2={y + 1} stroke={INK} strokeWidth={LW.cut} />
      <Txt x={x + 2 * r + 6} y={y - 3.5} size={8} weight={700} track={0.14}>{title.toUpperCase()}</Txt>
      {scale && <Txt x={x + 2 * r + 6} y={y + 10} size={6} fill={SOFT} track={0.06}>{`SCALE: ${scale}`}</Txt>}
    </g>
  );
}

export function NorthArrow({ x, y, r = 13, label = 'PLAN NORTH' }: { x: number; y: number; r?: number; label?: string }) {
  return (
    <g>
      <circle cx={x} cy={y} r={r} fill="none" stroke={INK} strokeWidth={LW.line} />
      <path d={`M${x} ${y - r - 4}L${x + r * 0.42} ${y + r * 0.55}L${x} ${y + r * 0.25}Z`} fill={INK} />
      <path d={`M${x} ${y - r - 4}L${x - r * 0.42} ${y + r * 0.55}L${x} ${y + r * 0.25}Z`} fill={PAPER} stroke={INK} strokeWidth={LW.thin} />
      <Txt x={x} y={y - r - 7} size={7} weight={700} anchor="middle">N</Txt>
      <Txt x={x} y={y + r + 9} size={4.8} weight={600} anchor="middle" track={0.16} fill={SOFT}>{label}</Txt>
    </g>
  );
}

/** Graphic scale in feet: 0, then alternating bars. */
export function ScaleBar({ x, y, s, feet = 16 }: { x: number; y: number; s: Scale; feet?: number }) {
  const ftPt = s.ptPerM * 0.3048;
  const step = feet <= 8 ? 1 : feet <= 20 ? 2 : 4;
  const n = Math.round(feet / step);
  return (
    <g>
      {Array.from({ length: n }, (_, i) => (
        <rect key={i} x={x + i * step * ftPt} y={y} width={step * ftPt} height={3.2} fill={i % 2 ? PAPER : INK} stroke={INK} strokeWidth={LW.thin} />
      ))}
      {[0, Math.round(n / 2) * step, n * step].map((f) => (
        <Txt key={f} x={x + f * ftPt} y={y - 2.5} size={5.2} anchor="middle">{`${f}'`}</Txt>
      ))}
    </g>
  );
}

/** Level marker: a quartered target, a leader line and "PLATE  9'-0"". */
export function LevelMark({ x, y, label, value, side = 'left', lineTo }: { x: number; y: number; label: string; value: string; side?: 'left' | 'right'; lineTo?: number }) {
  const r = 3.6;
  const dir = side === 'left' ? -1 : 1;
  const tx = x + dir * (r + 4);
  return (
    <g>
      {lineTo !== undefined && <line x1={x} x2={lineTo} y1={y} y2={y} stroke={INK} strokeWidth={LW.hair} strokeDasharray="6 2 1 2" />}
      <circle cx={x} cy={y} r={r} fill={PAPER} stroke={INK} strokeWidth={LW.thin} />
      <path d={`M${x} ${y}V${y - r}A${r} ${r} 0 0 1 ${x + r} ${y}Z M${x} ${y}V${y + r}A${r} ${r} 0 0 1 ${x - r} ${y}Z`} fill={INK} />
      <Txt x={tx} y={y - 1.6} size={5.6} weight={700} anchor={side === 'left' ? 'end' : 'start'} track={0.1}>{label}</Txt>
      <Txt x={tx} y={y + 6} size={5.6} anchor={side === 'left' ? 'end' : 'start'} fill={SOFT}>{value}</Txt>
    </g>
  );
}

/** A dimension between two points on a horizontal or vertical line, with ticks and the text. */
export function Dim({ x1, y1, x2, y2, text, ext, size = 6 }: { x1: number; y1: number; x2: number; y2: number; text: string; ext?: [number, number, number, number]; size?: number }) {
  const vert = Math.abs(x2 - x1) < Math.abs(y2 - y1);
  const t = 2.6;
  const tick = (x: number, y: number) => `M${x - t} ${y + t}L${x + t} ${y - t}`;
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const L = Math.hypot(x2 - x1, y2 - y1);
  const fits = L > text.length * size * 0.55 + 6;
  return (
    <g>
      {ext && <path d={`M${ext[0]} ${ext[1]}L${x1} ${y1}M${ext[2]} ${ext[3]}L${x2} ${y2}`} stroke={INK} strokeWidth={LW.hair} />}
      <path d={`M${x1} ${y1}L${x2} ${y2}`} stroke={INK} strokeWidth={LW.thin} />
      <path d={tick(x1, y1) + tick(x2, y2)} stroke={INK} strokeWidth={LW.line + 0.2} />
      {fits &&
        (vert ? (
          <Txt x={mx - 2.5} y={my} size={size} anchor="middle" rotate={-90}>{text}</Txt>
        ) : (
          <Txt x={mx} y={my - 2.5} size={size} anchor="middle">{text}</Txt>
        ))}
    </g>
  );
}

// ------------------------------------------------------------------ tables
export interface Col { key: string; label: string; w: number; align?: 'start' | 'middle' | 'end' }
export function Table({ x, y, title, cols, rows, rowH = 11, size = 6.2, foot }: {
  x: number; y: number; title?: string; cols: Col[]; rows: (string | number)[][]; rowH?: number; size?: number; foot?: (string | number)[];
}) {
  const W = cols.reduce((s, c) => s + c.w, 0);
  const head = title ? 15 : 0;
  const all = foot ? [...rows, foot] : rows;
  const H = head + rowH + 2 + all.length * rowH;
  let cx = x;
  const xs = cols.map((c) => {
    const at = cx;
    cx += c.w;
    return at;
  });
  const tx = (i: number) => (cols[i].align === 'end' ? xs[i] + cols[i].w - 4 : cols[i].align === 'middle' ? xs[i] + cols[i].w / 2 : xs[i] + 4);
  return (
    <g>
      {title && <Txt x={x} y={y + 9} size={7.2} weight={700} track={0.16}>{title.toUpperCase()}</Txt>}
      <rect x={x} y={y + head} width={W} height={rowH + 2} fill={INK} />
      {cols.map((c, i) => (
        <Txt key={c.key} x={tx(i)} y={y + head + rowH - 1.8} size={size - 0.9} weight={700} anchor={c.align ?? 'start'} track={0.12} fill={PAPER}>{c.label.toUpperCase()}</Txt>
      ))}
      {all.map((r, j) => {
        const ry = y + head + rowH + 2 + j * rowH;
        const isFoot = !!foot && j === all.length - 1;
        return (
          <g key={j}>
            {isFoot ? (
              <line x1={x} x2={x + W} y1={ry} y2={ry} stroke={INK} strokeWidth={LW.line} />
            ) : (
              j > 0 && <line x1={x} x2={x + W} y1={ry} y2={ry} stroke={FAINT} strokeWidth={0.5} />
            )}
            {r.map((v, i) => (
              <Txt key={i} x={tx(i)} y={ry + rowH - 3.2} size={size} weight={isFoot || i === 0 ? 700 : 500} anchor={cols[i]?.align ?? 'start'}>
                {String(v)}
              </Txt>
            ))}
          </g>
        );
      })}
      <rect x={x} y={y + head} width={W} height={H - head} fill="none" stroke={INK} strokeWidth={LW.line} />
    </g>
  );
}
export const tableHeight = (n: number, title = true, rowH = 11, foot = false) => (title ? 15 : 0) + rowH + 2 + (n + (foot ? 1 : 0)) * rowH;

/** A framed note box with a heading and wrapped lines. */
export function NoteBox({ x, y, w, title, lines, size = 6.2 }: { x: number; y: number; w: number; title: string; lines: string[]; size?: number }) {
  const per = Math.max(10, Math.floor((w - 8) / (size * 0.5)));
  const wrapped = lines.flatMap((l, i) => wrap(l, per).map((s, k) => ({ s, first: k === 0, i })));
  return (
    <g>
      <Txt x={x} y={y + 9} size={7.2} weight={700} track={0.16}>{title.toUpperCase()}</Txt>
      {wrapped.map((l, j) => (
        <g key={j}>
          {l.first && <Txt x={x} y={y + 22 + j * (size + 3.4)} size={size} weight={700}>{`${l.i + 1}.`}</Txt>}
          <Txt x={x + 11} y={y + 22 + j * (size + 3.4)} size={size}>{l.s}</Txt>
        </g>
      ))}
    </g>
  );
}
export const noteHeight = (w: number, lines: string[], size = 6.2) => {
  const per = Math.max(10, Math.floor((w - 8) / (size * 0.5)));
  return 18 + lines.reduce((s, l) => s + wrap(l, per).length, 0) * (size + 3.4);
};
