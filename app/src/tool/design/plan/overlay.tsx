// Plan view overlay: selection and hover outlines, handles (resize, rotate, wall ends, door flips, opening widths),
// snapping guides, marquee, wall-tool rubber band, measure line and placing ghosts. Everything here is skipped by
// the PNG snapshot (data-export="skip"). Handles carry data-h="<kind>:<id>[:…]" for the view's pointer handler.
import type { Id, Item, Opening, Vec2, Wall } from '../model';
import { DimLine, ItemSym, OpeningSym, type RoomInfo } from './layers';
import { boxOf, itemCorners, pathOf, r4, rot, wallFrame, wallPt, type Box, type WallGeom } from './geom';
import { openingSymbol } from './symbols';
import type { Guide } from './snap';
import { FONT, type PlanLook } from './look';
import { ftIn } from './units';

const NS = 'non-scaling-stroke';

export interface PlanUi {
  guides?: Guide[];
  gaps?: Guide[];
  marquee?: { box: Box; crossing: boolean };
  draft?: { from: Vec2 | null; to: Vec2; guides: Guide[]; label: string; strong: boolean; chain: Vec2[] };
  measure?: { a: Vec2; b: Vec2; done: boolean };
  /** Kept measurements (until cleared). */
  measures?: { a: Vec2; b: Vec2 }[];
  ghost?: Item;
  opGhost?: { wall: Wall; o: Opening; out: 1 | -1 | 0; fits: boolean };
  angle?: { at: Vec2; deg: number };
}

const CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
const resizeCursor = (hx: number, hy: number, r: number) => {
  const a = Math.atan2(hy, hx) + r;
  const k = Math.round(((a * 180) / Math.PI) / 45);
  return CURSORS[((k % 4) + 4) % 4];
};

function Handle({ p, s, h, color, round, cursor, size = 8 }: { p: Vec2; s: number; h: string; color: string; round?: boolean; cursor: string; size?: number }) {
  const r = size / 2 / s;
  const hit = (size / 2 + 4) / s;
  return (
    <g data-h={h} style={{ cursor }}>
      <rect x={p.x - hit} y={p.y - hit} width={hit * 2} height={hit * 2} fill="transparent" />
      {round ? (
        <circle cx={p.x} cy={p.y} r={r} fill="#ffffff" stroke={color} strokeWidth={1.4} vectorEffect={NS} />
      ) : (
        <rect x={p.x - r} y={p.y - r} width={r * 2} height={r * 2} rx={1 / s} fill="#ffffff" stroke={color} strokeWidth={1.4} vectorEffect={NS} />
      )}
    </g>
  );
}

/** A small round button with a glyph (door flips). */
function GlyphButton({ p, s, h, color, glyph, title }: { p: Vec2; s: number; h: string; color: string; glyph: 'swing' | 'hinge'; title: string }) {
  const R = 9;
  const icon =
    glyph === 'swing'
      ? 'M-4 -1.5 L0 -5 L4 -1.5 M-4 1.5 L0 5 L4 1.5' // up/down chevrons
      : 'M-1.5 -4 L-5 0 L-1.5 4 M1.5 -4 L5 0 L1.5 4'; // left/right chevrons
  return (
    <g data-h={h} transform={`translate(${r4(p.x)} ${r4(p.y)}) scale(${1 / s})`} style={{ cursor: 'pointer' }}>
      <title>{title}</title>
      <circle r={R} fill="#ffffff" stroke={color} strokeWidth={1.3} />
      <path d={icon} fill="none" stroke={color} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

export function Overlay({
  s,
  look,
  items,
  walls,
  wallMap,
  geoms,
  openings,
  outSide,
  rooms,
  selection,
  hover,
  ui,
  dragging,
}: {
  s: number;
  look: PlanLook;
  items: Item[];
  walls: Wall[];
  wallMap: Map<Id, Wall>;
  geoms: Map<Id, WallGeom>;
  openings: Opening[];
  outSide: Map<Id, 1 | -1 | 0>;
  rooms: RoomInfo[];
  selection: Set<Id>;
  hover: Id | null;
  ui: PlanUi;
  dragging: boolean;
}) {
  const C = look.select;
  const selItems = items.filter((i) => selection.has(i.id));
  const selWalls = walls.filter((w) => selection.has(w.id));
  const selOpenings = openings.filter((o) => selection.has(o.id));
  const selRooms = rooms.filter((r) => selection.has(r.room.id));
  const hovItem = hover && !selection.has(hover) ? items.find((i) => i.id === hover) : undefined;
  const hovWall = hover && !selection.has(hover) ? geoms.get(hover) : undefined;
  const hovOpening = hover && !selection.has(hover) ? openings.find((o) => o.id === hover) : undefined;
  const hovRoom = hover && !selection.has(hover) ? rooms.find((r) => r.room.id === hover) : undefined;
  const px = (n: number) => n / s;
  const single = selItems.length === 1 && selection.size === 1 ? selItems[0] : null;

  return (
    <g data-export="skip">
      {/* rooms */}
      {selRooms.map((r) => r.net && <path key={r.room.id} d={pathOf(r.net)} fill={look.selectFill} stroke={C} strokeWidth={1.5} strokeDasharray="6 4" vectorEffect={NS} pointerEvents="none" />)}
      {hovRoom?.net && <path d={pathOf(hovRoom.net)} fill="none" stroke={C} strokeOpacity={0.5} strokeWidth={1} strokeDasharray="6 4" vectorEffect={NS} pointerEvents="none" />}

      {/* hover */}
      {hovItem && <path d={pathOf(itemCorners(hovItem, px(2)))} fill={look.selectFill} stroke={C} strokeOpacity={0.7} strokeWidth={1} vectorEffect={NS} pointerEvents="none" />}
      {hovWall && <path d={pathOf(hovWall.outline)} fill={look.selectFill} stroke={C} strokeOpacity={0.7} strokeWidth={1} vectorEffect={NS} pointerEvents="none" />}
      {hovOpening && wallMap.get(hovOpening.wallId) && (
        <path d={pathOf(openingSymbol(wallMap.get(hovOpening.wallId)!, hovOpening).box)} fill={look.selectFill} stroke={C} strokeOpacity={0.7} strokeWidth={1} vectorEffect={NS} pointerEvents="none" />
      )}

      {/* selected walls: outline, length, end handles */}
      {selWalls.map((w) => {
        const g = geoms.get(w.id);
        if (!g) return null;
        // dimension the face you see: the outdoor face of exterior walls, the +n face of interior ones
        const side = outSide.get(w.id) || 1;
        const a = side > 0 ? g.aP : g.aM;
        const b = side > 0 ? g.bP : g.bM;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        return (
          <g key={w.id}>
            <path d={pathOf(g.outline)} fill={look.selectFill} stroke={C} strokeWidth={1.6} vectorEffect={NS} pointerEvents="none" />
            <DimLine a={side > 0 ? b : a} b={side > 0 ? a : b} s={s} color={C} off={18} bold text={ftIn(len)} />
            {selection.size === 1 && (
              <>
                <Handle p={w.a} s={s} h={`we:${w.id}:a`} color={C} round cursor="move" size={10} />
                <Handle p={w.b} s={s} h={`we:${w.id}:b`} color={C} round cursor="move" size={10} />
              </>
            )}
          </g>
        );
      })}

      {/* selected openings: outline, width, flips, width handles */}
      {selOpenings.map((o) => {
        const w = wallMap.get(o.wallId);
        if (!w) return null;
        const f = wallFrame(w);
        const sym = openingSymbol(w, o, outSide.get(w.id) ?? 0);
        const side = (outSide.get(w.id) || 1) as number;
        const e0 = wallPt(w, f, o.t - o.width / 2, side * f.h);
        const e1 = wallPt(w, f, o.t + o.width / 2, side * f.h);
        const isDoor = o.kind !== 'window';
        const hingeAt = wallPt(w, f, o.t + (o.hinge === 'b' ? 1 : -1) * (o.width / 2 + px(16)), (o.swingLeft ? -1 : 1) * (f.h + px(12)));
        return (
          <g key={o.id}>
            <path d={pathOf(sym.box)} fill={look.selectFill} stroke={C} strokeWidth={1.6} vectorEffect={NS} pointerEvents="none" />
            <DimLine a={side > 0 ? e1 : e0} b={side > 0 ? e0 : e1} s={s} color={C} off={16} bold text={ftIn(o.width)} />
            {selection.size === 1 && (
              <>
                <Handle p={wallPt(w, f, o.t - o.width / 2, 0)} s={s} h={`ow:${o.id}:-1`} color={C} cursor={resizeCursor(1, 0, Math.atan2(f.u.y, f.u.x))} />
                <Handle p={wallPt(w, f, o.t + o.width / 2, 0)} s={s} h={`ow:${o.id}:1`} color={C} cursor={resizeCursor(1, 0, Math.atan2(f.u.y, f.u.x))} />
                {isDoor && !dragging && (
                  <>
                    <GlyphButton p={sym.handle} s={s} h={`flip:${o.id}`} color={C} glyph="swing" title="Flip swing side (X)" />
                    <GlyphButton p={hingeAt} s={s} h={`hinge:${o.id}`} color={C} glyph="hinge" title="Flip hinge side (Shift X)" />
                  </>
                )}
              </>
            )}
          </g>
        );
      })}

      {/* selected items */}
      {selItems.map((it) => (
        <path key={it.id} d={pathOf(itemCorners(it, px(2)))} fill={look.selectFill} stroke={C} strokeWidth={1.5} vectorEffect={NS} pointerEvents="none" />
      ))}
      {single && !single.locked && <ItemHandles it={single} s={s} color={C} />}
      {selItems.length > 1 && <GroupBox items={selItems} s={s} color={C} />}

      {/* live gaps to walls while moving one item */}
      {ui.gaps?.map((g, i) => (
        <DimLine key={`g${i}`} a={g.a} b={g.b} s={s} color={look.guide} />
      ))}

      {/* snapping guides */}
      {ui.guides && ui.guides.length > 0 && <Guides guides={ui.guides} color={look.guide} />}

      {/* rotation readout */}
      {ui.angle && (
        <text transform={`translate(${r4(ui.angle.at.x)} ${r4(ui.angle.at.y)}) scale(${1 / s})`} dy={-16} textAnchor="middle" fontFamily={FONT} fontSize={11} fontWeight={700} fill={C} stroke="#fff" strokeWidth={3} paintOrder="stroke">
          {`${Math.round(ui.angle.deg)}°`}
        </text>
      )}

      {/* wall tool */}
      {ui.draft && <WallDraft d={ui.draft} s={s} look={look} />}

      {/* door/window tool and placing ghosts */}
      {ui.opGhost && (
        <g pointerEvents="none">
          <path d={pathOf(openingSymbol(ui.opGhost.wall, ui.opGhost.o).box)} fill={ui.opGhost.fits ? look.selectFill : 'rgba(220,38,38,0.15)'} stroke={ui.opGhost.fits ? C : '#dc2626'} strokeWidth={1.2} vectorEffect={NS} />
          <OpeningSym w={ui.opGhost.wall} o={ui.opGhost.o} out={ui.opGhost.out} look={look} ghost />
        </g>
      )}
      {ui.ghost && (
        <g pointerEvents="none">
          <ItemSym item={ui.ghost} look={look} ghost />
          <path d={pathOf(itemCorners(ui.ghost))} fill="none" stroke={C} strokeWidth={1} strokeDasharray="4 3" vectorEffect={NS} />
        </g>
      )}

      {/* measure: the kept ones, then the one in progress */}
      {ui.measures?.map((m, i) => (
        <g key={i} pointerEvents="none" data-measure="">
          <DimLine a={m.a} b={m.b} s={s} color={look.guide} bold text={ftIn(Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y), 0.5)} />
          <circle cx={m.a.x} cy={m.a.y} r={px(3)} fill={look.guide} />
          <circle cx={m.b.x} cy={m.b.y} r={px(3)} fill={look.guide} />
        </g>
      ))}
      {ui.measure && (
        <g pointerEvents="none">
          <DimLine a={ui.measure.a} b={ui.measure.b} s={s} color={look.guide} bold text={ftIn(Math.hypot(ui.measure.b.x - ui.measure.a.x, ui.measure.b.y - ui.measure.a.y), 0.5)} />
          <circle cx={ui.measure.a.x} cy={ui.measure.a.y} r={px(3)} fill={look.guide} />
          <circle cx={ui.measure.b.x} cy={ui.measure.b.y} r={px(3)} fill={look.guide} />
        </g>
      )}

      {/* marquee */}
      {ui.marquee && (
        <rect
          x={ui.marquee.box.x0}
          y={ui.marquee.box.y0}
          width={ui.marquee.box.x1 - ui.marquee.box.x0}
          height={ui.marquee.box.y1 - ui.marquee.box.y0}
          fill={ui.marquee.crossing ? 'rgba(16,185,129,0.08)' : look.selectFill}
          stroke={ui.marquee.crossing ? '#10b981' : C}
          strokeWidth={1}
          strokeDasharray={ui.marquee.crossing ? '5 3' : undefined}
          vectorEffect={NS}
          pointerEvents="none"
        />
      )}
    </g>
  );
}

/** Eight resize handles and a rotate knob in front of the item (its +y side). */
function ItemHandles({ it, s, color }: { it: Item; s: number; color: string }) {
  const hw = it.size.w / 2;
  const hd = it.size.d / 2;
  const pad = 2 / s;
  const W = (lx: number, ly: number) => ({ x: it.pos.x + rot({ x: lx, y: ly }, it.rot).x, y: it.pos.y + rot({ x: lx, y: ly }, it.rot).y });
  const hs: [number, number][] = [
    [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0],
  ];
  const knobDist = hd + 26 / s;
  const knob = W(0, knobDist);
  const stem = W(0, hd + pad);
  const small = Math.min(it.size.w, it.size.d) * s < 26;
  return (
    <g>
      <path d={`M${r4(stem.x)} ${r4(stem.y)}L${r4(knob.x)} ${r4(knob.y)}`} stroke={color} strokeWidth={1.2} vectorEffect={NS} pointerEvents="none" />
      {hs.map(([hx, hy]) => {
        if (small && (hx === 0 || hy === 0)) return null;
        return <Handle key={`${hx}${hy}`} p={W(hx * (hw + pad), hy * (hd + pad))} s={s} h={`rs:${it.id}:${hx}:${hy}`} color={color} cursor={resizeCursor(hx, hy, it.rot)} size={7} />;
      })}
      <g data-h={`rot:${it.id}`} style={{ cursor: 'grab' }} transform={`translate(${r4(knob.x)} ${r4(knob.y)}) scale(${1 / s})`}>
        <title>Rotate (Shift for free angle)</title>
        <circle r={13} fill="transparent" />
        <circle r={7.5} fill="#ffffff" stroke={color} strokeWidth={1.4} />
        <path d="M-3.2 -1.8 A3.6 3.6 0 1 1 -2.2 2.9" fill="none" stroke={color} strokeWidth={1.3} strokeLinecap="round" />
        <path d="M-4.9 -3.3 L-3.2 -1.6 L-1.2 -3.1" fill="none" stroke={color} strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </g>
  );
}

function GroupBox({ items, s, color }: { items: Item[]; s: number; color: string }) {
  const b = boxOf(items.flatMap((i) => itemCorners(i)));
  const pad = 6 / s;
  const knob = { x: (b.x0 + b.x1) / 2, y: b.y1 + pad + 22 / s };
  return (
    <g>
      <rect x={b.x0 - pad} y={b.y0 - pad} width={b.x1 - b.x0 + pad * 2} height={b.y1 - b.y0 + pad * 2} fill="none" stroke={color} strokeWidth={1} strokeDasharray="6 4" vectorEffect={NS} pointerEvents="none" />
      <g data-h="rot:group" style={{ cursor: 'grab' }} transform={`translate(${r4(knob.x)} ${r4(knob.y)}) scale(${1 / s})`}>
        <circle r={13} fill="transparent" />
        <circle r={7.5} fill="#ffffff" stroke={color} strokeWidth={1.4} />
        <path d="M-3.2 -1.8 A3.6 3.6 0 1 1 -2.2 2.9" fill="none" stroke={color} strokeWidth={1.3} strokeLinecap="round" />
      </g>
    </g>
  );
}

function WallDraft({ d, s, look }: { d: NonNullable<PlanUi['draft']>; s: number; look: PlanLook }) {
  const C = look.select;
  const px = (n: number) => n / s;
  return (
    <g pointerEvents="none">
      {d.guides.length > 0 && <Guides guides={d.guides} color={look.guide} />}
      {d.chain.length > 1 && <path d={pathOf(d.chain, false)} stroke={C} strokeWidth={1} strokeOpacity={0.5} fill="none" vectorEffect={NS} />}
      {d.from && (
        <>
          <path d={`M${r4(d.from.x)} ${r4(d.from.y)}L${r4(d.to.x)} ${r4(d.to.y)}`} stroke={C} strokeWidth={Math.max(2, 0.1 * s)} strokeOpacity={0.35} strokeLinecap="butt" fill="none" vectorEffect={NS} />
          <path d={`M${r4(d.from.x)} ${r4(d.from.y)}L${r4(d.to.x)} ${r4(d.to.y)}`} stroke={C} strokeWidth={1.2} fill="none" vectorEffect={NS} />
          <DimLine a={d.from} b={d.to} s={s} color={C} off={14} bold />
        </>
      )}
      <circle cx={d.to.x} cy={d.to.y} r={px(d.strong ? 6 : 4)} fill={d.strong ? C : '#ffffff'} stroke={C} strokeWidth={1.4} vectorEffect={NS} />
      {d.label && (
        <text transform={`translate(${r4(d.to.x)} ${r4(d.to.y)}) scale(${1 / s})`} x={10} y={-8} fontFamily={FONT} fontSize={9.5} fontWeight={600} fill={C} letterSpacing="0.08em" stroke="#fff" strokeWidth={3} paintOrder="stroke">
          {d.label}
        </text>
      )}
    </g>
  );
}

/** Snap guides: wall faces/lines it locked onto solid, alignments and angle rays dashed. */
function Guides({ guides, color }: { guides: Guide[]; color: string }) {
  const seg = (g: Guide) => `M${r4(g.a.x)} ${r4(g.a.y)}L${r4(g.b.x)} ${r4(g.b.y)}`;
  const solid = guides.filter((g) => g.kind === 'face' || g.kind === 'wall');
  const dashed = guides.filter((g) => g.kind !== 'face' && g.kind !== 'wall');
  return (
    <g pointerEvents="none">
      {solid.length > 0 && <path d={solid.map(seg).join('')} stroke={color} strokeOpacity={0.85} strokeWidth={2} vectorEffect={NS} fill="none" />}
      {dashed.length > 0 && <path d={dashed.map(seg).join('')} stroke={color} strokeWidth={1} strokeDasharray="5 4" vectorEffect={NS} fill="none" />}
    </g>
  );
}
