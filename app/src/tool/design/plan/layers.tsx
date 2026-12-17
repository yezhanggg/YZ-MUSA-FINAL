// Plan view drawing layers. Geometry is in plan metres inside one transformed group; strokes are non-scaling, so
// zooming never re-renders the walls or the items. Each layer is memoised on the doc arrays it reads: a drag of one
// item re-renders only that item's symbol.
import { memo } from 'react';
import type { DesignDoc, Item, Opening, Room, Vec2, Wall } from '../model';
import { catalogItem, itemName, planShapes } from './catalogLink';
import { dimPoint, type DimChain } from './dims';
import { pathOf, pointInPoly, r4, wallFrame, wallPt, type Box, type WallGeom } from './geom';
import { FONT, type PlanLook } from './look';
import { floorOf } from '../finishes/finishes';
import { HatchDefs, hatchFill } from '../finishes/hatches';
import { fallbackSymbol, fitLabel, openingSymbol } from './symbols';
import { ftIn, sqftText } from './units';

const NS = 'non-scaling-stroke';
const FT = 0.3048;

// ------------------------------------------------------------------ defs (hatches, floor patterns, shadow)
export const Defs = memo(function Defs({ uid, s, look }: { uid: string; s: number; look: PlanLook }) {
  const g = 5.5 / s; // hatch gap: 5.5 px on screen at any zoom
  return (
    <defs>
      <pattern id={`${uid}-hatch`} patternUnits="userSpaceOnUse" width={g} height={g} patternTransform="rotate(45)">
        <rect width={g} height={g} fill={look.wallInt} />
        <line x1={0} y1={0} x2={0} y2={g} stroke={look.hatchInk} strokeWidth={1.3 / s} />
      </pattern>
      <filter id={`${uid}-shadow`} x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow dx={0} dy={0.02} stdDeviation={0.03} floodColor="#2a1d10" floodOpacity={0.22} />
      </filter>
    </defs>
  );
});

// ------------------------------------------------------------------ grid
export const GridLayer = memo(function GridLayer({ vis, s, look }: { vis: Box; s: number; look: PlanLook }) {
  const ftPx = FT * s;
  const minor = ftPx >= 7 ? FT : ftPx * 5 >= 7 ? FT * 5 : FT * 10;
  const major = minor === FT ? FT * 5 : minor * 2;
  const lines = (step: number) => {
    let d = '';
    const x0 = Math.floor(vis.x0 / step) * step;
    const y0 = Math.floor(vis.y0 / step) * step;
    for (let x = x0; x <= vis.x1; x += step) d += `M${r4(x)} ${r4(vis.y0)}V${r4(vis.y1)}`;
    for (let y = y0; y <= vis.y1; y += step) d += `M${r4(vis.x0)} ${r4(y)}H${r4(vis.x1)}`;
    return d;
  };
  return (
    <g pointerEvents="none">
      <path d={lines(minor)} stroke={look.grid} strokeWidth={1} vectorEffect={NS} fill="none" />
      <path d={lines(major)} stroke={look.gridMajor} strokeWidth={1} vectorEffect={NS} fill="none" />
    </g>
  );
});

// ------------------------------------------------------------------ rooms
export interface RoomInfo {
  room: Room;
  net: Vec2[] | null;
  holes: Vec2[][];
  area: number | null;
  at: Vec2;
  /** Size of the room box, metres (hides labels that would not fit). */
  w: number;
}

/** Floor finish ids the plan hatches: blueprint only where a finish was chosen (room or doc default); photo always
 *  (finishes floorOf: the room's, the doc default, else the standard for the room kind, as 3D and cost use). */
export function floorIds(doc: DesignDoc, rooms: RoomInfo[], look: PlanLook): Map<string, string | undefined> {
  const m = new Map<string, string | undefined>();
  for (const r of rooms) m.set(r.room.id, look.roomFill ? floorOf(doc, r.room).id : (r.room.floor ?? doc.finishes.defaultFloor));
  return m;
}

/** Pattern ids are per plan instance (two plans on a page, or the finish picker's swatches, never collide). */
export const hatchPrefix = (uid: string) => `${uid}h`;

export const FloorHatchDefs = memo(function FloorHatchDefs({ ids, s, look, uid }: { ids: (string | undefined)[]; s: number; look: PlanLook; uid: string }) {
  if (!ids.some(Boolean)) return null;
  return <HatchDefs ids={ids} unit={1} screenWidth={look.mode === 'blueprint' ? 0.55 : 0.6} pxPerUnit={s} prefix={hatchPrefix(uid)} ink={look.mode === 'blueprint' ? look.ink : '#5a4630'} opacity={look.mode === 'blueprint' ? 0.32 : 0.28} />;
});

export const RoomFills = memo(function RoomFills({ rooms, floors, doc, look, uid }: { rooms: RoomInfo[]; floors: Map<string, string | undefined>; doc: DesignDoc; look: PlanLook; uid: string }) {
  return (
    <g pointerEvents="none">
      {rooms.map((r) => {
        if (!r.net) return null;
        const fid = floors.get(r.room.id);
        const hatch = hatchFill(fid, hatchPrefix(uid));
        if (!look.roomFill && hatch === 'none') return null;
        const d = pathOf(r.net) + r.holes.map((h) => pathOf(h)).join('');
        return (
          <g key={r.room.id}>
            {look.roomFill && <path d={d} fill={floorOf(doc, r.room).color} fillRule="evenodd" />}
            {hatch !== 'none' && <path d={d} fill={hatch} fillRule="evenodd" />}
          </g>
        );
      })}
    </g>
  );
});

/**
 * Floors run through door openings (photo look, and blueprint where a floor hatch is set): each door or open gap in
 * a wall gets the floor of the room on each side of it, split at the wall's centre line, so the floor does not stop
 * at the wall face.
 */
export const OpeningFloors = memo(function OpeningFloors({ rooms, walls, openings, floors, doc, look, uid }: { rooms: RoomInfo[]; walls: Map<string, Wall>; openings: Opening[]; floors: Map<string, string | undefined>; doc: DesignDoc; look: PlanLook; uid: string }) {
  const nets = rooms.filter((r) => r.net);
  if (!nets.length) return null;
  const roomAt = (p: Vec2) => nets.find((r) => pointInPoly(p, r.net!) && !r.holes.some((h) => pointInPoly(p, h))) ?? null;
  const parts: { key: string; d: string; color?: string; hatch: string }[] = [];
  for (const o of openings) {
    if (o.kind === 'window') continue;
    const w = walls.get(o.wallId);
    if (!w) continue;
    const f = wallFrame(w);
    const s0 = Math.max(0, o.t - o.width / 2), s1 = Math.min(f.L, o.t + o.width / 2);
    if (s1 - s0 < 0.05) continue;
    for (const side of [1, -1] as const) {
      const r = roomAt(wallPt(w, f, o.t, side * (f.h + 0.12)));
      if (!r) continue;
      const fid = floors.get(r.room.id);
      const hatch = hatchFill(fid, hatchPrefix(uid));
      if (!look.roomFill && hatch === 'none') continue;
      // a hair past the wall face on the room side, so no seam shows against the room fill
      const a = side * (f.h + 0.01);
      const d = pathOf([wallPt(w, f, s0, 0), wallPt(w, f, s1, 0), wallPt(w, f, s1, a), wallPt(w, f, s0, a)]);
      parts.push({ key: `${o.id}${side}`, d, color: look.roomFill ? floorOf(doc, r.room).color : undefined, hatch });
    }
  }
  if (!parts.length) return null;
  return (
    <g pointerEvents="none" data-opening-floors="">
      {parts.map((p) => (
        <g key={p.key}>
          {p.color && <path d={p.d} fill={p.color} />}
          {p.hatch !== 'none' && <path d={p.d} fill={p.hatch} />}
        </g>
      ))}
    </g>
  );
});

export const RoomLabels = memo(function RoomLabels({ rooms, s, look }: { rooms: RoomInfo[]; s: number; look: PlanLook }) {
  return (
    <g fontFamily={FONT}>
      {rooms.map((r) => {
        if (r.w * s < 46) return null;
        const big = r.w * s > 120;
        return (
          <g key={r.room.id} transform={`translate(${r4(r.at.x)} ${r4(r.at.y)}) scale(${1 / s})`} data-h={`room:${r.room.id}`} style={{ cursor: 'move' }}>
            <rect x={-44} y={-14} width={88} height={30} fill="transparent" />
            <text
              y={r.area != null ? -1 : 4}
              textAnchor="middle"
              fontSize={big ? 11.5 : 10}
              fontWeight={600}
              letterSpacing="0.14em"
              fill={look.text}
              stroke={look.mode === 'blueprint' ? look.paper : 'rgba(255,253,248,0.45)'}
              strokeWidth={3}
              paintOrder="stroke"
            >
              {r.room.name.toUpperCase()}
            </text>
            {r.area != null && (
              <text y={12} textAnchor="middle" fontSize={big ? 10 : 9} fill={look.textSoft} stroke={look.mode === 'blueprint' ? look.paper : 'rgba(255,253,248,0.45)'} strokeWidth={3} paintOrder="stroke" letterSpacing="0.04em">
                {sqftText(r.area)}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
});

// ------------------------------------------------------------------ walls
export const WallsLayer = memo(function WallsLayer({ geoms, edges, uid, look }: { geoms: Map<string, WallGeom>; edges: string | null; uid: string; look: PlanLook }) {
  const all: string[] = [];
  const ext: string[] = [];
  const int: string[] = [];
  for (const g of geoms.values())
    for (const pc of g.pieces) {
      const d = pathOf(pc);
      all.push(d);
      (g.wall.kind === 'exterior' ? ext : int).push(d);
    }
  if (edges !== null) {
    // Pieces tile exactly (geometry.ts): fill them, then stroke only the outline of their union.
    return (
      <g pointerEvents="none">
        <path d={int.join('')} fill={look.hatchWalls ? `url(#${uid}-hatch)` : look.wallInt} />
        <path d={ext.join('')} fill={look.wallExt} stroke={look.wallExt} strokeWidth={0.5} vectorEffect={NS} />
        <path d={edges} fill="none" stroke={look.ink} strokeWidth={look.heavy} strokeLinecap="square" vectorEffect={NS} />
      </g>
    );
  }
  // Fallback pieces overlap at joins: stroke every piece first, then fill on top so the fills hide the seams.
  return (
    <g pointerEvents="none">
      <path d={all.join('')} fill="none" stroke={look.ink} strokeWidth={look.heavy * 2} strokeLinejoin="miter" vectorEffect={NS} />
      <path d={int.join('')} fill={look.hatchWalls ? `url(#${uid}-hatch)` : look.wallInt} />
      <path d={ext.join('')} fill={look.wallExt} />
    </g>
  );
});

/** Walls of the level below, dashed, for lining up an upper floor. */
export const GhostWalls = memo(function GhostWalls({ geoms, look }: { geoms: Map<string, WallGeom> | null; look: PlanLook }) {
  if (!geoms) return null;
  const d = [...geoms.values()].map((g) => pathOf(g.outline)).join('');
  return <path d={d} fill="none" stroke={look.ink} strokeOpacity={0.35} strokeWidth={0.8} strokeDasharray="5 4" vectorEffect={NS} pointerEvents="none" />;
});

// ------------------------------------------------------------------ openings
export const OpeningsLayer = memo(function OpeningsLayer({
  walls,
  openings,
  outSide,
  look,
}: {
  walls: Map<string, Wall>;
  openings: Opening[];
  outSide: Map<string, 1 | -1 | 0>;
  look: PlanLook;
}) {
  return (
    <g pointerEvents="none">
      {openings.map((o) => {
        const w = walls.get(o.wallId);
        if (!w) return null;
        return <OpeningSym key={o.id} w={w} o={o} out={outSide.get(w.id) ?? 0} look={look} />;
      })}
    </g>
  );
});

export const OpeningSym = memo(function OpeningSym({ w, o, out, look, ghost }: { w: Wall; o: Opening; out: 1 | -1 | 0; look: PlanLook; ghost?: boolean }) {
  const sym = openingSymbol(w, o, out);
  return (
    <g opacity={ghost ? 0.75 : 1}>
      {sym.paper && <path d={sym.paper} fill={look.paper} />}
      {sym.paper && <path d={sym.paper} fill={look.glass} />}
      {sym.thin && <path d={sym.thin} fill="none" stroke={look.ink} strokeWidth={look.thin} vectorEffect={NS} />}
      {sym.leaf && <path d={sym.leaf} fill={look.paper} stroke={look.ink} strokeWidth={look.line} vectorEffect={NS} />}
      {sym.dash && <path d={sym.dash} fill="none" stroke={look.ink} strokeWidth={look.thin} strokeDasharray="4 3" vectorEffect={NS} />}
    </g>
  );
});

// ------------------------------------------------------------------ items
export const ItemsLayer = memo(function ItemsLayer({ items, look, uid }: { items: Item[]; look: PlanLook; uid: string }) {
  return (
    <g pointerEvents="none" filter={look.shadow ? `url(#${uid}-shadow)` : undefined}>
      {items.map((it) => (
        <ItemSym key={it.id} item={it} look={look} />
      ))}
    </g>
  );
});

const deg = (r: number) => (r * 180) / Math.PI;

/** Items above head height (wall cabinets, shelves, pendants) are drawn dashed, as plans show things overhead. */
export function isOverhead(item: Item): boolean {
  const c = catalogItem(item.type);
  if (c?.mount === 'ceiling') return true;
  if (c?.mount === 'wall') return item.elev >= 1.0;
  return item.elev >= 1.2;
}

export const ItemSym = memo(function ItemSym({ item, look, ghost }: { item: Item; look: PlanLook; ghost?: boolean }) {
  const shapes = planShapes(item);
  const dash = isOverhead(item) ? '5 3' : undefined;
  const body = item.accent ? look.accent : look.itemFill;
  const tr = `translate(${r4(item.pos.x)} ${r4(item.pos.y)}) rotate(${r4(deg(item.rot))})`;
  if (shapes) {
    return (
      <g transform={tr} opacity={ghost ? 0.6 : 1} data-item-id={ghost ? undefined : item.id} data-item-type={ghost ? undefined : item.type}>
        {shapes.map((sh, i) => {
          const fill = sh.fill === 'body' ? body : sh.fill === 'accent' ? look.accent : sh.fill === 'glass' ? look.glass : 'none';
          const onAccent = item.accent && sh.fill !== 'body' && i > 0;
          const ink = onAccent ? look.accentLine : look.itemInk;
          const st = sh.stroke ?? 'line';
          return (
            <path
              key={i}
              d={sh.d}
              fill={fill}
              stroke={st === 'none' ? 'none' : ink}
              strokeWidth={st === 'thin' ? look.thin : look.line}
              strokeDasharray={st === 'dash' ? '4 3' : dash}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect={NS}
            />
          );
        })}
      </g>
    );
  }
  const fb = fallbackSymbol(item.size.w, item.size.d);
  const name = (item.label || itemName(item.type)).toUpperCase();
  // Read along the item axis nearest the screen horizontal, never upside down.
  const alongX = Math.abs(Math.cos(item.rot)) >= Math.abs(Math.sin(item.rot));
  const lab = fitLabel(name, alongX ? item.size.w : item.size.d, alongX ? item.size.d : item.size.w);
  const fs = lab.fs;
  let screen = deg(item.rot) + (alongX ? 0 : 90);
  while (screen > 90) screen -= 180;
  while (screen <= -90) screen += 180;
  const textRot = screen - deg(item.rot);
  return (
    <g transform={tr} opacity={ghost ? 0.6 : 1} data-item-id={ghost ? undefined : item.id} data-item-type={ghost ? undefined : item.type}>
      <path d={fb.box} fill={body} stroke={look.itemInk} strokeWidth={look.line} strokeDasharray={dash} vectorEffect={NS} />
      <path d={fb.x} fill="none" stroke={look.itemInk} strokeOpacity={0.35} strokeWidth={look.thin} vectorEffect={NS} />
      <path d={fb.front} fill="none" stroke={item.accent ? look.accentLine : look.itemInk} strokeWidth={look.heavy} vectorEffect={NS} />
      {lab.lines.length > 0 && (
      <text
        transform={textRot ? `rotate(${r4(textRot)})` : undefined}
        y={fs * 0.35 - ((lab.lines.length - 1) * fs * 1.2) / 2}
        textAnchor="middle"
        fontFamily={FONT}
        fontSize={fs}
        fontWeight={600}
        letterSpacing={fs * 0.08}
        fill={item.accent ? look.accentLine : look.text}
        stroke={item.accent ? look.accent : look.itemFill}
        strokeWidth={fs * 0.25}
        paintOrder="stroke"
      >
        {lab.lines.map((l, i) => (
          <tspan key={i} x={0} dy={i ? fs * 1.2 : 0}>
            {l}
          </tspan>
        ))}
      </text>
      )}
    </g>
  );
});

// ------------------------------------------------------------------ dimension strings
export const DIM_T1 = 26;
export const DIM_T2 = 50;

export const DimsLayer = memo(function DimsLayer({ chains, s, look }: { chains: DimChain[]; s: number; look: PlanLook }) {
  const lines: string[] = [];
  const ticks: string[] = [];
  const labels: { x: number; y: number; rot: number; text: string; key: string; below: boolean }[] = [];
  const px = (n: number) => n / s;
  const sidesWithT1 = new Set(chains.filter((c) => c.tier === 1).map((c) => c.side));
  for (const ch of chains) {
    const off = px(ch.tier === 1 || !sidesWithT1.has(ch.side) ? DIM_T1 : DIM_T2);
    const vert = ch.side === 'left' || ch.side === 'right';
    const outSign = ch.side === 'top' || ch.side === 'left' ? -1 : 1;
    const p0 = dimPoint(ch, ch.stops[0], off);
    const p1 = dimPoint(ch, ch.stops[ch.stops.length - 1], off);
    lines.push(`M${r4(p0.x)} ${r4(p0.y)}L${r4(p1.x)} ${r4(p1.y)}`);
    ch.stops.forEach((st, i) => {
      const at = ch.from[i];
      const dp = dimPoint(ch, st, off);
      const over = dimPoint(ch, st, off + px(4));
      const start = vert ? { x: at.x + outSign * px(5), y: at.y } : { x: at.x, y: at.y + outSign * px(5) };
      // only extend from the wall when the tier-1 line does not already reach there
      if (ch.tier === 1 || !sidesWithT1.has(ch.side) || i === 0 || i === ch.stops.length - 1)
        lines.push(`M${r4(start.x)} ${r4(start.y)}L${r4(over.x)} ${r4(over.y)}`);
      const t = px(4);
      ticks.push(`M${r4(dp.x - t)} ${r4(dp.y + t)}L${r4(dp.x + t)} ${r4(dp.y - t)}`);
    });
    for (let i = 1; i < ch.stops.length; i++) {
      const L = ch.stops[i] - ch.stops[i - 1];
      const text = ftIn(L);
      const need = text.length * 5.6 + 8;
      if (L * s < need) continue;
      const mid = dimPoint(ch, (ch.stops[i] + ch.stops[i - 1]) / 2, off + px(4));
      labels.push({ x: mid.x, y: mid.y, rot: vert ? -90 : 0, text, key: `${ch.side}${ch.tier}${i}`, below: ch.side === 'bottom' || ch.side === 'right' });
    }
  }
  return (
    <g pointerEvents="none">
      <path d={lines.join('')} stroke={look.dim} strokeWidth={look.thin} fill="none" vectorEffect={NS} />
      <path d={ticks.join('')} stroke={look.dim} strokeWidth={look.line + 0.3} fill="none" vectorEffect={NS} />
      <g fontFamily={FONT} fontSize={10.5} fill={look.dim} textAnchor="middle" letterSpacing="0.02em">
        {labels.map((l) => (
          <text key={l.key} transform={`translate(${r4(l.x)} ${r4(l.y)}) scale(${1 / s}) rotate(${l.rot})`} y={0} dy={l.below ? '0.95em' : '-0.15em'}>
            {l.text}
          </text>
        ))}
      </g>
    </g>
  );
});

/** A single dimension (selected wall, item gaps, measure tool), screen px offset `off` to the left of a→b. */
export function DimLine({ a, b, s, color, off = 0, text, bold }: { a: Vec2; b: Vec2; s: number; color: string; off?: number; text?: string; bold?: boolean }) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L = Math.hypot(dx, dy);
  if (L < 1e-6) return null;
  const u = { x: dx / L, y: dy / L };
  const n = { x: u.y, y: -u.x };
  const o = off / s;
  const A = { x: a.x + n.x * o, y: a.y + n.y * o };
  const B = { x: b.x + n.x * o, y: b.y + n.y * o };
  const t = 4 / s;
  const tick = (p: Vec2) => `M${r4(p.x - t)} ${r4(p.y + t)}L${r4(p.x + t)} ${r4(p.y - t)}`;
  let ang = (Math.atan2(u.y, u.x) * 180) / Math.PI;
  if (ang > 90) ang -= 180;
  if (ang < -90) ang += 180;
  const mid = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
  const label = text ?? ftIn(L);
  return (
    <g pointerEvents="none">
      {off !== 0 && <path d={`M${r4(a.x)} ${r4(a.y)}L${r4(A.x + n.x * t)} ${r4(A.y + n.y * t)}M${r4(b.x)} ${r4(b.y)}L${r4(B.x + n.x * t)} ${r4(B.y + n.y * t)}`} stroke={color} strokeWidth={0.7} vectorEffect={NS} />}
      <path d={`M${r4(A.x)} ${r4(A.y)}L${r4(B.x)} ${r4(B.y)}`} stroke={color} strokeWidth={0.9} vectorEffect={NS} />
      <path d={tick(A) + tick(B)} stroke={color} strokeWidth={1.4} vectorEffect={NS} />
      <text
        transform={`translate(${r4(mid.x)} ${r4(mid.y)}) scale(${1 / s}) rotate(${r4(ang)})`}
        dy="-0.45em"
        textAnchor="middle"
        fontFamily={FONT}
        fontSize={bold ? 11.5 : 10.5}
        fontWeight={bold ? 700 : 500}
        fill={color}
        stroke="#ffffff"
        strokeWidth={3}
        paintOrder="stroke"
      >
        {label}
      </text>
    </g>
  );
}
