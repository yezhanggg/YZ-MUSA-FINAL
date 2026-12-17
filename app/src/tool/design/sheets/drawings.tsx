// Drawing sheets: the drawings themselves (plan, elevation, section, axonometric) in sheet points, one ink.
// Plans reuse the plan view's geometry and symbols (plan/core.ts walls + rooms, plan/symbols.ts openings, the
// catalog's plan() shapes, plan/dims.ts dimension chains, D8 hatches) but stroke in print points, not screen px.
import type { ReactElement } from 'react';
import type { DesignDoc, Id, Item, Vec2, Wall } from '../model';
import { catalogItem, planShapes } from '../plan/catalogLink';
import { exteriorSides, planRooms, planWallData } from '../plan/core';
import { dimPoint, exteriorDims } from '../plan/dims';
import { pathOf, r4, wallFrame, wallPt } from '../plan/geom';
import { fallbackSymbol, openingSymbol } from '../plan/symbols';
import { ftIn, sqftText } from '../plan/units';
import { HatchDefs, hatchFill, hatchPattern } from '../finishes/hatches';
import type { FinishDef } from '../finishes/finishes';
import { glazedDoor } from '../exterior';
import type { AxonScene } from './axon';
import { FOOTING, GRADE, SLAB, type Elevation, type ElevOpening, type P2, type Section } from './elevation';
import { Dim, FAINT, INK, LevelMark, LW, PAPER, SOFT, Txt } from './kit';

const deg = (r: number) => (r * 180) / Math.PI;
const n2 = (x: number) => Math.round(x * 100) / 100;

// ------------------------------------------------------------------ items (plan symbols), in item-local metres
/** An item's plan symbol in item-local metres; `k` = metres per point (line weights). */
export function ItemGlyph({ item, k, overhead }: { item: Item; k: number; overhead?: boolean }) {
  const shapes = planShapes(item);
  const dash = overhead ? `${4 * k} ${2.5 * k}` : undefined;
  const body = item.accent ? INK : PAPER;
  const line = LW.thin * k, thin = LW.hair * k;
  if (shapes) {
    return (
      <g>
        {shapes.map((sh, i) => {
          const fill = sh.fill === 'body' ? body : sh.fill === 'accent' ? INK : sh.fill === 'glass' ? 'rgba(43,58,158,0.10)' : 'none';
          const ink = item.accent && sh.fill !== 'body' && i > 0 ? PAPER : INK;
          const st = sh.stroke ?? 'line';
          return (
            <path
              key={i}
              d={sh.d}
              fill={fill}
              stroke={st === 'none' ? 'none' : ink}
              strokeWidth={st === 'thin' ? thin : line}
              strokeDasharray={st === 'dash' ? `${3 * k} ${2 * k}` : dash}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          );
        })}
      </g>
    );
  }
  const fb = fallbackSymbol(item.size.w, item.size.d);
  return (
    <g>
      <path d={fb.box} fill={body} stroke={INK} strokeWidth={line} strokeDasharray={dash} />
      <path d={fb.x} fill="none" stroke={item.accent ? PAPER : INK} strokeOpacity={0.4} strokeWidth={thin} />
      <path d={fb.front} fill="none" stroke={item.accent ? PAPER : INK} strokeWidth={LW.line * k} />
    </g>
  );
}

function isOverhead(item: Item): boolean {
  const c = catalogItem(item.type);
  if (c?.mount === 'ceiling') return true;
  if (c?.mount === 'wall') return item.elev >= 1.0;
  return item.elev >= 1.2;
}

// ------------------------------------------------------------------ plan
export interface SectionMark { label: string; sheet: string; axis: 'x' | 'y'; at: number }

export interface PlanProps {
  doc: DesignDoc;
  level: number;
  /** Sheet position of plan (0, 0) (the footprint's outer top-left corner). */
  ox: number;
  oy: number;
  /** Points per metre. */
  S: number;
  uid: string;
  markOf?: Map<Id, string>;
  sections?: SectionMark[];
}

export function PlanDrawing({ doc, level, ox, oy, S, uid, markOf, sections = [] }: PlanProps) {
  const k = 1 / S;
  const walls = doc.walls.filter((w) => w.level === level);
  const wallIds = new Set(walls.map((w) => w.id));
  const openings = doc.openings.filter((o) => wallIds.has(o.wallId));
  const items = doc.items.filter((i) => i.level === level);
  const rooms = doc.rooms.filter((r) => r.level === level);
  const wd = planWallData(doc, level, walls, openings);
  const rinfo = planRooms(doc, level, rooms, walls);
  const outSide = exteriorSides(doc, level, walls);
  const chains = exteriorDims(walls, openings, wd.geoms, outSide);
  const byId = new Map<string, Wall>(walls.map((w) => [w.id, w]));
  const floorIds = new Map(rinfo.map((r) => [r.room.id, r.room.floor ?? doc.finishes.defaultFloor]));
  const hp = `${uid}h`;
  const X = (x: number) => ox + x * S;
  const Y = (y: number) => oy + y * S;
  const pieces = { ext: [] as string[], int: [] as string[] };
  for (const g of wd.geoms.values()) for (const pc of g.pieces) (g.wall.kind === 'exterior' ? pieces.ext : pieces.int).push(pathOf(pc));
  const hatchG = 2.6 * k;

  // Dimension chains in sheet points.
  const dimEls: ReactElement[] = [];
  const sidesT1 = new Set(chains.filter((c) => c.tier === 1).map((c) => c.side));
  chains.forEach((ch, ci) => {
    const offPt = ch.tier === 1 || !sidesT1.has(ch.side) ? 22 : 37;
    const off = offPt * k;
    const vert = ch.side === 'left' || ch.side === 'right';
    for (let i = 1; i < ch.stops.length; i++) {
      const a = dimPoint(ch, ch.stops[i - 1], off), b = dimPoint(ch, ch.stops[i], off);
      const fa = ch.from[i - 1], fb = ch.from[i];
      const extA = vert ? [X(fa.x) + Math.sign(a.x - fa.x) * 4, Y(a.y)] : [X(a.x), Y(fa.y) + Math.sign(a.y - fa.y) * 4];
      const extB = vert ? [X(fb.x) + Math.sign(b.x - fb.x) * 4, Y(b.y)] : [X(b.x), Y(fb.y) + Math.sign(b.y - fb.y) * 4];
      const showExt = ch.tier === 1 || !sidesT1.has(ch.side);
      dimEls.push(
        <Dim
          key={`${ci}-${i}`}
          x1={X(a.x)} y1={Y(a.y)} x2={X(b.x)} y2={Y(b.y)}
          text={ftIn(ch.stops[i] - ch.stops[i - 1])}
          size={5.8}
          ext={showExt ? [extA[0], extA[1], extB[0], extB[1]] : undefined}
        />,
      );
    }
  });

  // Door / window tags.
  const tags: ReactElement[] = [];
  for (const o of openings) {
    const mark = markOf?.get(o.id);
    const w = byId.get(o.wallId);
    if (!mark || !w) continue;
    const f = wallFrame(w);
    const out = outSide.get(w.id) ?? 0;
    let p: Vec2;
    if (out) p = wallPt(w, f, o.t, out * (f.h + 6.5 * k));
    else {
      const swing = o.swingLeft ? -1 : 1;
      p = wallPt(w, f, o.t, -swing * (f.h + 0.32));
    }
    const cx = X(p.x), cy = Y(p.y);
    const win = o.kind === 'window';
    const r = 5;
    const hex = Array.from({ length: 6 }, (_, i) => {
      const a = (Math.PI / 3) * i;
      return `${n2(cx + r * 1.1 * Math.cos(a))} ${n2(cy + r * 1.1 * Math.sin(a))}`;
    });
    tags.push(
      <g key={o.id}>
        {win ? <path d={`M${hex.join('L')}Z`} fill={PAPER} stroke={INK} strokeWidth={LW.thin} /> : <circle cx={cx} cy={cy} r={r} fill={PAPER} stroke={INK} strokeWidth={LW.thin} />}
        <Txt x={cx} y={cy + 1.9} size={4.9} weight={700} anchor="middle">{mark}</Txt>
      </g>,
    );
  }

  // Section cut markers.
  const secEls = sections.map((s) => {
    const { w, d } = doc.footprint;
    const ext = 62 * k; // bubbles just outside the dimension strings
    const a = s.axis === 'x' ? { x: -ext, y: s.at } : { x: s.at, y: -ext };
    const b = s.axis === 'x' ? { x: w + ext, y: s.at } : { x: s.at, y: d + ext };
    // Looking toward the back (-y) for axis x, toward the right (+x) for axis y.
    const look = s.axis === 'x' ? { x: 0, y: -1 } : { x: 1, y: 0 };
    const bubble = (p: Vec2, key: string) => {
      const cx = X(p.x), cy = Y(p.y);
      const r = 8;
      const tip = { x: cx + look.x * (r + 6), y: cy + look.y * (r + 6) };
      const side = { x: -look.y * r, y: look.x * r };
      return (
        <g key={key}>
          <path d={`M${n2(cx + side.x)} ${n2(cy + side.y)}L${n2(tip.x)} ${n2(tip.y)}L${n2(cx - side.x)} ${n2(cy - side.y)}Z`} fill={INK} />
          <circle cx={cx} cy={cy} r={r} fill={PAPER} stroke={INK} strokeWidth={LW.line} />
          <line x1={cx - r} x2={cx + r} y1={cy} y2={cy} stroke={INK} strokeWidth={LW.hair} />
          <Txt x={cx} y={cy - 1.8} size={6.4} weight={700} anchor="middle">{s.label}</Txt>
          <Txt x={cx} y={cy + 6.4} size={4.8} weight={600} anchor="middle">{s.sheet}</Txt>
        </g>
      );
    };
    return (
      <g key={s.label}>
        {/* short cut-line tails from each bubble toward the building */}
        <line x1={X(a.x)} y1={Y(a.y)} x2={X(a.x) + (s.axis === 'x' ? 14 : 0)} y2={Y(a.y) + (s.axis === 'x' ? 0 : 14)} stroke={INK} strokeWidth={LW.cut} />
        <line x1={X(b.x)} y1={Y(b.y)} x2={X(b.x) - (s.axis === 'x' ? 14 : 0)} y2={Y(b.y) - (s.axis === 'x' ? 0 : 14)} stroke={INK} strokeWidth={LW.cut} />
        {bubble(a, 'a')}
        {bubble(b, 'b')}
      </g>
    );
  });

  return (
    <g>
      <defs>
        <HatchDefs ids={[...floorIds.values()]} unit={1} width={0.32 * k} prefix={hp} ink={INK} opacity={0.3} />
        <pattern id={`${uid}-wh`} patternUnits="userSpaceOnUse" width={hatchG} height={hatchG} patternTransform="rotate(45)">
          <rect width={hatchG} height={hatchG} fill={PAPER} />
          <line x1={0} y1={0} x2={0} y2={hatchG} stroke={INK} strokeWidth={0.4 * k} />
        </pattern>
      </defs>
      <g transform={`translate(${n2(ox)} ${n2(oy)}) scale(${r4(S)})`}>
        {rinfo.map((r) => {
          if (!r.net) return null;
          const fill = hatchFill(floorIds.get(r.room.id), hp);
          if (fill === 'none') return null;
          return <path key={r.room.id} d={pathOf(r.net) + r.holes.map((h) => pathOf(h)).join('')} fill={fill} fillRule="evenodd" />;
        })}
        {items.map((it) => (
          <g key={it.id} transform={`translate(${r4(it.pos.x)} ${r4(it.pos.y)}) rotate(${r4(deg(it.rot))})`}>
            <ItemGlyph item={it} k={k} overhead={isOverhead(it)} />
          </g>
        ))}
        <path d={pieces.int.join('')} fill={`url(#${uid}-wh)`} />
        <path d={pieces.ext.join('')} fill={INK} stroke={INK} strokeWidth={0.3 * k} />
        {wd.edges !== null ? (
          <path d={wd.edges} fill="none" stroke={INK} strokeWidth={LW.cut * k} strokeLinecap="square" />
        ) : (
          <path d={[...pieces.ext, ...pieces.int].join('')} fill="none" stroke={INK} strokeWidth={LW.cut * k} />
        )}
        {openings.map((o) => {
          const w = byId.get(o.wallId);
          if (!w) return null;
          const sym = openingSymbol(w, o, outSide.get(w.id) ?? 0);
          return (
            <g key={o.id}>
              {sym.paper && <path d={sym.paper} fill={PAPER} />}
              {sym.paper && <path d={sym.paper} fill="rgba(43,58,158,0.08)" />}
              {sym.thin && <path d={sym.thin} fill="none" stroke={INK} strokeWidth={LW.hair * k} />}
              {sym.leaf && <path d={sym.leaf} fill={PAPER} stroke={INK} strokeWidth={LW.thin * k} />}
              {sym.dash && <path d={sym.dash} fill="none" stroke={INK} strokeWidth={LW.hair * k} strokeDasharray={`${3 * k} ${2 * k}`} />}
            </g>
          );
        })}
      </g>
      {rinfo.map((r) => {
        if (r.w * S < 34) return null;
        const big = r.w * S > 80;
        return (
          <g key={r.room.id}>
            <Txt x={X(r.at.x)} y={Y(r.at.y) - (r.area != null ? 1 : -2)} size={big ? 7.4 : 6.2} weight={700} anchor="middle" track={0.14} halo>
              {r.room.name.toUpperCase()}
            </Txt>
            {r.area != null && (
              <Txt x={X(r.at.x)} y={Y(r.at.y) + 8} size={big ? 6 : 5.4} anchor="middle" fill={SOFT} halo>
                {sqftText(r.area)}
              </Txt>
            )}
          </g>
        );
      })}
      {dimEls}
      {tags}
      {secEls}
    </g>
  );
}

// ------------------------------------------------------------------ elevations
/** Siding pattern in points from the finish's texture sizes (lap reveal, board spacing, shingle courses, brick). */
function SidingPattern({ id, f, S, ox, oy }: { id: string; f: FinishDef; S: number; ox: number; oy: number }) {
  const t = f.tex;
  const tr = `translate(${n2(ox)} ${n2(oy)})`;
  const sw = 0.3;
  const op = 0.55;
  if (t.t === 'lap') {
    const h = Math.max(1.6, t.e * S);
    return (
      <pattern id={id} patternUnits="userSpaceOnUse" width={40} height={h} patternTransform={tr}>
        <line x1={0} x2={40} y1={0} y2={0} stroke={INK} strokeOpacity={op} strokeWidth={sw} />
      </pattern>
    );
  }
  if (t.t === 'board') {
    const w = Math.max(2, t.s * S), b = Math.max(0.8, t.bw * S);
    return (
      <pattern id={id} patternUnits="userSpaceOnUse" width={w} height={40} patternTransform={tr}>
        <line x1={0} x2={0} y1={0} y2={40} stroke={INK} strokeOpacity={op} strokeWidth={sw} />
        <line x1={b} x2={b} y1={0} y2={40} stroke={INK} strokeOpacity={op} strokeWidth={sw} />
      </pattern>
    );
  }
  if (t.t === 'shingle') {
    const h = Math.max(1.6, t.e * S), w = Math.max(2.4, t.w * S);
    return (
      <pattern id={id} patternUnits="userSpaceOnUse" width={w} height={2 * h} patternTransform={tr}>
        <path d={`M0 0H${w}M0 ${h}H${w}M0 0V${h}M${w / 2} ${h}V${2 * h}`} stroke={INK} strokeOpacity={op} strokeWidth={sw} />
      </pattern>
    );
  }
  if (t.t === 'brick') {
    const h = 0.0677 * S, w = 0.2032 * S;
    return (
      <pattern id={id} patternUnits="userSpaceOnUse" width={w} height={2 * h} patternTransform={tr}>
        <path d={`M0 0H${w}M0 ${h}H${w}M0 0V${h}M${w / 2} ${h}V${2 * h}`} stroke={INK} strokeOpacity={op * 0.8} strokeWidth={sw * 0.8} />
      </pattern>
    );
  }
  // Stucco and anything else: the finishes lane's hatch at this scale.
  const p = hatchPattern(f, { unit: S, width: 0.25 / S, prefix: id, opacity: 0.5 });
  return p ? <>{p}</> : null;
}
const sidingFill = (id: string, f: FinishDef) => (['lap', 'board', 'shingle', 'brick'].includes(f.tex.t) ? `url(#${id})` : hatchFill(f.id, id));

function RoofPattern({ id, f, S, pitchDeg }: { id: string; f: FinishDef; S: number; pitchDeg: number }) {
  const t = f.tex;
  if (t.t === 'seam') {
    const w = Math.max(2.5, t.s * S);
    return (
      <pattern id={id} patternUnits="userSpaceOnUse" width={w} height={40}>
        <line x1={0} x2={0} y1={0} y2={40} stroke={INK} strokeOpacity={0.6} strokeWidth={0.35} />
      </pattern>
    );
  }
  if (t.t === 'shingle') {
    const h = Math.max(1.4, t.e * S * Math.max(0.25, Math.sin((pitchDeg * Math.PI) / 180)));
    const w = Math.max(3, t.w * S);
    return (
      <pattern id={id} patternUnits="userSpaceOnUse" width={w} height={2 * h}>
        <path d={`M0 0H${w}M0 ${h}H${w}M0 0V${h}M${w / 2} ${h}V${2 * h}`} stroke={INK} strokeOpacity={0.45} strokeWidth={0.28} />
      </pattern>
    );
  }
  return null;
}

const ptsPath = (pts: P2[], T: (t: number) => number, Z: (z: number) => number) =>
  `M${pts.map((p) => `${n2(T(p.t))} ${n2(Z(p.z))}`).join('L')}Z`;

/** A door or window seen from outside, in sheet points. */
function OpeningElev({ o, T, Z, S }: { o: ElevOpening; T: (t: number) => number; Z: (z: number) => number; S: number }) {
  const x0 = T(o.t - o.width / 2), x1 = T(o.t + o.width / 2);
  const yB = Z(o.sill), yT = Z(o.sill + o.height);
  const cas = 0.085 * S; // casing
  const fr = Math.max(1.4, 0.05 * S); // frame
  const w = x1 - x0, h = yB - yT;
  const els: ReactElement[] = [];
  const glass = 'rgba(43,58,158,0.07)';
  // casing + frame
  els.push(<rect key="cas" x={x0 - cas} y={yT - cas} width={w + 2 * cas} height={h + (o.kind === 'window' ? 2 * cas : cas)} fill={PAPER} stroke={INK} strokeWidth={LW.thin} />);
  els.push(<rect key="fr" x={x0} y={yT} width={w} height={h} fill={PAPER} stroke={INK} strokeWidth={LW.line} />);
  const t = o.type.toLowerCase();
  if (o.kind === 'window') {
    // sill nose
    els.push(<rect key="sill" x={x0 - cas - 0.04 * S} y={yB + cas - 0.6} width={w + 2 * cas + 0.08 * S} height={Math.max(1.6, 0.04 * S)} fill={PAPER} stroke={INK} strokeWidth={LW.thin} />);
    const gx0 = x0 + fr, gx1 = x1 - fr, gy0 = yT + fr, gy1 = yB - fr;
    const pane = (a: number, b: number, c: number, d: number, key: string) => (
      <rect key={key} x={a} y={c} width={Math.max(0, b - a)} height={Math.max(0, d - c)} fill={glass} stroke={INK} strokeWidth={LW.hair} />
    );
    if (/hung/.test(t)) {
      const m = (gy0 + gy1) / 2;
      els.push(pane(gx0, gx1, gy0, m - fr / 2, 'p1'), pane(gx0, gx1, m + fr / 2, gy1, 'p2'));
      els.push(<line key="rail" x1={x0} x2={x1} y1={m} y2={m} stroke={INK} strokeWidth={LW.thin} />);
    } else if (/slid/.test(t)) {
      const m = (gx0 + gx1) / 2;
      els.push(pane(gx0, m - fr / 2, gy0, gy1, 'p1'), pane(m + fr / 2, gx1, gy0, gy1, 'p2'));
      els.push(<line key="mul" x1={m} x2={m} y1={yT} y2={yB} stroke={INK} strokeWidth={LW.thin} />);
    } else if (/grid/.test(t)) {
      els.push(pane(gx0, gx1, gy0, gy1, 'p'));
      const cols = Math.max(2, Math.round((gx1 - gx0) / (0.38 * S))), rows = Math.max(2, Math.round((gy1 - gy0) / (0.42 * S)));
      let d = '';
      for (let i = 1; i < cols; i++) d += `M${n2(gx0 + ((gx1 - gx0) * i) / cols)} ${n2(gy0)}V${n2(gy1)}`;
      for (let i = 1; i < rows; i++) d += `M${n2(gx0)} ${n2(gy0 + ((gy1 - gy0) * i) / rows)}H${n2(gx1)}`;
      els.push(<path key="mun" d={d} stroke={INK} strokeWidth={LW.thin} fill="none" />);
    } else {
      els.push(pane(gx0, gx1, gy0, gy1, 'p'));
      // swing marks (casement hinged left, awning hinged at the top), dashed to the handle side
      if (/casement/.test(t)) els.push(<path key="sw" d={`M${n2(gx1)} ${n2(gy0)}L${n2(gx0)} ${n2((gy0 + gy1) / 2)}L${n2(gx1)} ${n2(gy1)}`} fill="none" stroke={INK} strokeWidth={LW.hair} strokeDasharray="3 2" />);
      if (/awning/.test(t)) els.push(<path key="sw" d={`M${n2(gx0)} ${n2(gy1)}L${n2((gx0 + gx1) / 2)} ${n2(gy0)}L${n2(gx1)} ${n2(gy1)}`} fill="none" stroke={INK} strokeWidth={LW.hair} strokeDasharray="3 2" />);
    }
    return <g>{els}</g>;
  }
  // doors
  if (/slid/.test(t)) {
    const m = (x0 + x1) / 2;
    els.push(<rect key="l" x={x0 + fr} y={yT + fr} width={m - x0 - 1.5 * fr} height={h - 2 * fr} fill={glass} stroke={INK} strokeWidth={LW.hair} />);
    els.push(<rect key="r" x={m + fr / 2} y={yT + fr} width={x1 - m - 1.5 * fr} height={h - 2 * fr} fill={glass} stroke={INK} strokeWidth={LW.hair} />);
    els.push(<line key="m" x1={m} x2={m} y1={yT} y2={yB} stroke={INK} strokeWidth={LW.line} />);
    els.push(<path key="arr" d={`M${n2(m + 0.25 * S)} ${n2(yT + h * 0.55)}h${n2(0.35 * S)}m-2 -1.6l2 1.6l-2 1.6`} fill="none" stroke={INK} strokeWidth={LW.hair} />);
  } else if (glazedDoor(o.type) || /double|french/.test(t)) {
    const m = (x0 + x1) / 2;
    for (const [a, b, key] of [[x0, m, 'l'], [m, x1, 'r']] as const) {
      els.push(<rect key={key} x={a + fr} y={yT + fr} width={b - a - 2 * fr} height={h * 0.78} fill={glass} stroke={INK} strokeWidth={LW.hair} />);
      const rows = 4;
      let d = '';
      for (let i = 1; i < rows; i++) d += `M${n2(a + fr)} ${n2(yT + fr + (h * 0.78 * i) / rows)}H${n2(b - fr)}`;
      els.push(<path key={`${key}m`} d={d} stroke={INK} strokeWidth={LW.hair} />);
    }
    els.push(<line key="m" x1={m} x2={m} y1={yT} y2={yB} stroke={INK} strokeWidth={LW.line} />);
  } else {
    // panel door with a small lite
    const px = x0 + w * 0.16, pw = w * 0.68;
    els.push(<rect key="lite" x={px} y={yT + h * 0.08} width={pw} height={h * 0.26} fill={glass} stroke={INK} strokeWidth={LW.hair} />);
    els.push(<rect key="p1" x={px} y={yT + h * 0.42} width={pw} height={h * 0.2} fill="none" stroke={INK} strokeWidth={LW.hair} />);
    els.push(<rect key="p2" x={px} y={yT + h * 0.68} width={pw} height={h * 0.24} fill="none" stroke={INK} strokeWidth={LW.hair} />);
    els.push(<circle key="knob" cx={x1 - w * 0.09} cy={yT + h * 0.52} r={Math.max(0.8, 0.03 * S)} fill={PAPER} stroke={INK} strokeWidth={LW.thin} />);
  }
  // threshold / step
  els.push(<rect key="step" x={x0 - cas} y={yB} width={w + 2 * cas} height={Math.max(1.4, 0.05 * S)} fill={PAPER} stroke={INK} strokeWidth={LW.thin} />);
  return <g>{els}</g>;
}

export interface ElevProps {
  e: Elevation;
  /** Sheet x of t = 0 and y of z = 0 (finished floor). */
  ox: number;
  oy: number;
  S: number;
  uid: string;
  siding: FinishDef;
  roofing: FinishDef;
  pitchDeg: number;
}

export function ElevationDrawing({ e, ox, oy, S, uid, siding, roofing, pitchDeg }: ElevProps) {
  const T = (t: number) => ox + t * S;
  const Z = (z: number) => oy - z * S;
  const sid = `${uid}-sid`, rid = `${uid}-rf`;
  const gx0 = T(e.t0) - 0.9 * S, gx1 = T(e.t1) + 0.9 * S;
  const yG = Z(-GRADE);
  const roofFill = RoofPattern({ id: rid, f: roofing, S, pitchDeg }) ? `url(#${rid})` : 'none';
  const ft = (m: number) => ftIn(m);
  const rx = T(e.t1) + 16; // height dims
  const lx = T(e.t0) - 12; // level marks
  return (
    <g>
      <defs>
        <SidingPattern id={sid} f={siding} S={S} ox={ox} oy={oy} />
        <RoofPattern id={rid} f={roofing} S={S} pitchDeg={pitchDeg} />
      </defs>
      {/* level lines behind the drawing */}
      <LevelMark x={lx} y={Z(0)} label="FIN. FLOOR" value={`0'-0"`} lineTo={T(0)} />
      {e.floors.map((z) => <LevelMark key={z} x={lx} y={Z(z)} label="2ND FLOOR" value={ft(z)} lineTo={T(0)} />)}
      <LevelMark x={lx} y={Z(e.eave)} label="PLATE" value={ft(e.eave)} lineTo={T(0)} />
      {e.top - e.eave > 0.3 && <LevelMark x={lx} y={Z(e.top)} label="RIDGE" value={ft(e.top)} lineTo={T(e.t0)} />}
      {/* earth + grade */}
      <rect x={gx0} y={yG} width={gx1 - gx0} height={7} fill={`url(#${uid}-earth)`} />
      {/* plinth */}
      <rect x={T(0)} y={Z(0)} width={e.len * S} height={GRADE * S} fill={`url(#${uid}-conc)`} stroke={INK} strokeWidth={LW.line} />
      {/* wall */}
      <path d={ptsPath(e.wall, T, Z)} fill={PAPER} />
      <path d={ptsPath(e.wall, T, Z)} fill={sidingFill(sid, siding)} />
      {e.floors.map((z) => (
        <rect key={z} x={T(0)} y={Z(z) - 0.07 * S} width={e.len * S} height={0.14 * S} fill={PAPER} stroke={INK} strokeWidth={LW.thin} />
      ))}
      {/* corner boards */}
      <rect x={T(0)} y={Z(e.eave)} width={0.1 * S} height={e.eave * S} fill={PAPER} stroke={INK} strokeWidth={LW.thin} />
      <rect x={T(e.len) - 0.1 * S} y={Z(e.eave)} width={0.1 * S} height={e.eave * S} fill={PAPER} stroke={INK} strokeWidth={LW.thin} />
      <path d={ptsPath(e.wall, T, Z)} fill="none" stroke={INK} strokeWidth={LW.cut} strokeLinejoin="round" />
      {e.openings.map((o, i) => (
        <OpeningElev key={i} o={o} T={T} Z={Z} S={S} />
      ))}
      {/* roof, far faces first */}
      {e.roof.map((p, i) => (
        <g key={i}>
          <path d={ptsPath(p.pts, T, Z)} fill={PAPER} stroke={INK} strokeWidth={p.kind === 'edge' ? LW.line : LW.cut} strokeLinejoin="round" />
          {p.kind === 'slope' && roofFill !== 'none' && <path d={ptsPath(p.pts, T, Z)} fill={roofFill} />}
          {p.kind === 'slope' && <path d={ptsPath(p.pts, T, Z)} fill="none" stroke={INK} strokeWidth={LW.cut} strokeLinejoin="round" />}
        </g>
      ))}
      {/* grade line on top */}
      <line x1={gx0} x2={gx1} y1={yG} y2={yG} stroke={INK} strokeWidth={LW.heavy + 0.4} />
      {/* height dims */}
      <Dim x1={rx} y1={Z(0)} x2={rx} y2={Z(e.eave)} text={ft(e.eave)} ext={[T(e.len) + 3, Z(0), T(e.t1) + 3, Z(e.eave)]} />
      {e.top - e.eave > 0.3 && <Dim x1={rx} y1={Z(e.eave)} x2={rx} y2={Z(e.top)} text={ft(e.top - e.eave)} ext={[T(e.t1) + 3, Z(e.eave), T(e.t1) + 3, Z(e.top)]} />}
      {e.top - e.eave > 0.3 && <Dim x1={rx + 14} y1={Z(0)} x2={rx + 14} y2={Z(e.top)} text={ft(e.top)} />}
      {/* width */}
      <Dim x1={T(0)} y1={yG + 18} x2={T(e.len)} y2={yG + 18} text={ft(e.len)} ext={[T(0), Z(0) + 3, T(e.len), Z(0) + 3]} />
      {/* height limit from the lot */}
      {e.limit && (
        <g>
          <line x1={gx0} x2={gx1} y1={Z(e.limit.maxM)} y2={Z(e.limit.maxM)} stroke={INK} strokeWidth={LW.line} strokeDasharray="8 3 2 3" />
          <rect x={gx0} y={Z(e.limit.maxM) - 11} width={Math.min(gx1 - gx0, 182)} height={9.5} fill={e.limit.ok ? PAPER : INK} />
          <Txt x={gx0 + 3} y={Z(e.limit.maxM) - 3.8} size={5.6} weight={700} track={0.08} fill={e.limit.ok ? INK : PAPER}>
            {`MAX. HEIGHT ${ft(e.limit.maxM)} (LOT RULE) · ${e.limit.ok ? `CLEARS BY ${ft(e.limit.marginM)}` : `OVER BY ${ft(-e.limit.marginM)}`}`}
          </Txt>
        </g>
      )}
    </g>
  );
}

// ------------------------------------------------------------------ sections
export function SectionDrawing({ s, ox, oy, S, uid }: { s: Section; ox: number; oy: number; S: number; uid: string }) {
  const T = (t: number) => ox + t * S;
  const Z = (z: number) => oy - z * S;
  const path = (pts: P2[]) => ptsPath(pts, T, Z);
  const extW = s.cut.filter((c) => c.kind === 'footing');
  const left = extW.length ? Math.min(...extW.flatMap((c) => c.pts.map((p) => p.t))) : 0;
  const right = extW.length ? Math.max(...extW.flatMap((c) => c.pts.map((p) => p.t))) : s.len;
  const gx0 = T(s.t0) - 0.9 * S, gx1 = T(s.t1) + 0.9 * S;
  const fill = (k: string) =>
    k === 'wall' ? INK : k === 'slab' || k === 'footing' ? `url(#${uid}-conc)` : k === 'floor' ? `url(#${uid}-wood)` : `url(#${uid}-diag)`;
  const earth = `M${n2(gx0)} ${n2(Z(-GRADE))}H${n2(T(0))}V${n2(Z(-SLAB))}H${n2(T(s.len))}V${n2(Z(-GRADE))}H${n2(gx1)}V${n2(Z(-FOOTING - 0.12))}H${n2(gx0)}Z`;
  const rx = T(s.t1) + 14;
  const lv: { label: string; z: number }[] = [];
  for (const l of [...s.levels].sort((a, b) => a.z - b.z)) {
    const last = lv[lv.length - 1];
    if (last && Math.abs(last.z - l.z) < 0.03) last.label = `${last.label} / ${l.label}`;
    else lv.push({ ...l });
  }
  return (
    <g>
      {/* earth */}
      <path d={earth} fill={`url(#${uid}-earth)`} opacity={0.75} />
      <line x1={gx0} x2={T(0)} y1={Z(-GRADE)} y2={Z(-GRADE)} stroke={INK} strokeWidth={LW.heavy + 0.4} />
      <line x1={T(s.len)} x2={gx1} y1={Z(-GRADE)} y2={Z(-GRADE)} stroke={INK} strokeWidth={LW.heavy + 0.4} />
      {/* beyond */}
      <path d={path(s.beyondWall)} fill="none" stroke={INK} strokeWidth={LW.hair} />
      {s.beyond.map((o, i) => {
        const x0 = T(o.t - o.width / 2), x1 = T(o.t + o.width / 2);
        return (
          <g key={i}>
            <rect x={x0} y={Z(o.z1)} width={x1 - x0} height={(o.z1 - o.z0) * S} fill="none" stroke={INK} strokeWidth={LW.hair} />
            {o.kind === 'window' && <rect x={x0 + 0.05 * S} y={Z(o.z1) + 0.05 * S} width={x1 - x0 - 0.1 * S} height={(o.z1 - o.z0 - 0.1) * S} fill="rgba(43,58,158,0.05)" stroke={INK} strokeWidth={LW.hair} />}
          </g>
        );
      })}
      {s.ceilings.map((c, i) => (
        <line key={i} x1={T(c.t0)} x2={T(c.t1)} y1={Z(c.z)} y2={Z(c.z)} stroke={INK} strokeWidth={LW.line} />
      ))}
      {/* cut */}
      {s.cut.map((c, i) => (
        <path key={i} d={path(c.pts)} fill={fill(c.kind)} stroke={INK} strokeWidth={c.kind === 'wall' ? LW.line : LW.cut} strokeLinejoin="round" />
      ))}
      {s.cutOpenings.map((o, i) => {
        const x0 = T(o.t - o.width / 2), x1 = T(o.t + o.width / 2), m = T(o.t);
        return (
          <g key={i}>
            <rect x={x0} y={Z(o.z1)} width={x1 - x0} height={(o.z1 - o.z0) * S} fill={PAPER} />
            {o.kind === 'window' ? (
              <g>
                <rect x={m - 1.6} y={Z(o.z1)} width={3.2} height={(o.z1 - o.z0) * S} fill="rgba(43,58,158,0.10)" stroke={INK} strokeWidth={LW.thin} />
                <line x1={m} x2={m} y1={Z(o.z1)} y2={Z(o.z0)} stroke={INK} strokeWidth={LW.hair} />
                <rect x={x0 - 1.5} y={Z(o.z0)} width={x1 - x0 + 3} height={1.6} fill={PAPER} stroke={INK} strokeWidth={LW.thin} />
              </g>
            ) : (
              <line x1={x0} x2={x1} y1={Z(o.z1)} y2={Z(o.z1)} stroke={INK} strokeWidth={LW.thin} />
            )}
          </g>
        );
      })}
      {s.rooms.map((r, i) => (
        <Txt key={i} x={T(r.t)} y={Z(r.z)} size={6.6} weight={700} anchor="middle" track={0.14} halo>{r.name.toUpperCase()}</Txt>
      ))}
      {/* level marks (right) */}
      {lv.map((l) => (
        <LevelMark key={l.label} x={rx} y={Z(l.z)} label={l.label} value={Math.abs(l.z) < 0.003 ? `0'-0"` : ftIn(l.z)} side="right" lineTo={T(right) + 2} />
      ))}
      {/* heights */}
      {lv.slice(1).map((l, i) => (
        <Dim key={l.label} x1={T(left) - 12} y1={Z(lv[i].z)} x2={T(left) - 12} y2={Z(l.z)} text={ftIn(l.z - lv[i].z)} />
      ))}
      <Dim x1={T(0)} y1={Z(-FOOTING) + 16} x2={T(s.len)} y2={Z(-FOOTING) + 16} text={ftIn(s.len)} />
    </g>
  );
}

// ------------------------------------------------------------------ axonometric
export function AxonDrawing({ scene, x, y, k }: { scene: AxonScene; x: number; y: number; k: number }) {
  const b = scene.bounds;
  const P = (p: Vec2) => `${n2(x + (p.x - b.x0) * k)} ${n2(y + (p.y - b.y0) * k)}`;
  const fillOf = (f: string) => (f === 'ink' ? INK : f === 'glass' ? 'rgba(43,58,158,0.12)' : f === 'none' ? 'none' : PAPER);
  const W = (w?: string) => (w === 'heavy' ? LW.cut : w === 'thin' ? LW.hair : LW.thin);
  const els: ReactElement[] = [];
  scene.things.forEach((th, i) => {
    th.polys.forEach((p, j) => {
      const key = `${i}-${j}`;
      const dash = p.dash ? '3 2' : undefined;
      if (p.pts.length >= 2) {
        const d = `M${p.pts.map(P).join('L')}Z`;
        if (!p.edges) els.push(<path key={key} d={d} fill={fillOf(p.fill)} stroke={INK} strokeWidth={W(p.weight)} strokeDasharray={dash} strokeLinejoin="round" />);
        else {
          els.push(<path key={key} d={d} fill={fillOf(p.fill)} stroke={p.fill === 'ink' ? INK : 'none'} strokeWidth={0.2} />);
          let e = '';
          p.edges.forEach((on, q) => {
            if (on) e += `M${P(p.pts[q])}L${P(p.pts[(q + 1) % p.pts.length])}`;
          });
          if (e) els.push(<path key={`${key}e`} d={e} fill="none" stroke={INK} strokeWidth={W(p.weight)} strokeLinecap="round" />);
        }
      }
      if (p.lines?.length) {
        const e = p.lines.map(([a, c]) => `M${P(a)}L${P(c)}`).join('');
        els.push(<path key={`${key}l`} d={e} fill="none" stroke={INK} strokeWidth={W(p.weight)} strokeDasharray={dash} strokeLinecap="round" />);
      }
    });
    if (th.symbol) {
      const m = th.symbol.matrix;
      const tr = `translate(${n2(x - b.x0 * k)} ${n2(y - b.y0 * k)}) scale(${r4(k)}) matrix(${m.map((v) => r4(v)).join(' ')})`;
      els.push(
        <g key={`${i}s`} transform={tr}>
          <ItemGlyph item={th.symbol.item} k={0.8 / k} />
        </g>,
      );
    }
  });
  // Callouts: a dashed leader up from the lifted piece to its label; labels nudged apart.
  const cs = [...scene.callouts].sort((a, c) => a.top.x - c.top.x);
  const placed: { x: number; y: number; w: number }[] = [];
  const labels = cs.map((c) => {
    const cx = x + (c.top.x - b.x0) * k;
    let ly = y + (c.top.y - b.y0) * k - 16;
    const w = c.text.length * 4.6 + 8;
    while (placed.some((p) => Math.abs(p.x - cx) < (p.w + w) / 2 && Math.abs(p.y - ly) < 10)) ly -= 11;
    placed.push({ x: cx, y: ly, w });
    const ay = y + (c.top.y - b.y0) * k - 2;
    return (
      <g key={c.id}>
        <line x1={cx} x2={cx} y1={ay} y2={ly + 3} stroke={INK} strokeWidth={LW.hair} strokeDasharray="2 2" />
        <circle cx={cx} cy={ay} r={1.1} fill={INK} />
        <rect x={cx - w / 2} y={ly - 7.5} width={w} height={10} fill={PAPER} />
        <Txt x={cx} y={ly} size={6.2} weight={700} anchor="middle" track={0.14} halo>{c.text}</Txt>
      </g>
    );
  });
  return (
    <g>
      {els}
      {labels}
    </g>
  );
}

/** Light grid behind a drawing area (used for empty states). */
export function Placeholder({ x, y, w, h, title, lines }: { x: number; y: number; w: number; h: number; title: string; lines: string[] }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill="none" stroke={INK} strokeWidth={LW.thin} strokeDasharray="5 3" />
      <rect x={x} y={y} width={w} height={h} fill={FAINT} opacity={0.25} />
      <Txt x={x + w / 2} y={y + h / 2 - 6} size={9} weight={700} anchor="middle" track={0.16}>{title.toUpperCase()}</Txt>
      {lines.map((l, i) => (
        <Txt key={i} x={x + w / 2} y={y + h / 2 + 8 + i * 10} size={6.6} anchor="middle" fill={SOFT}>{l}</Txt>
      ))}
    </g>
  );
}
