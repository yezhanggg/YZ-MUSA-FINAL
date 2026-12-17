// A plain plan drawing the shell shows while the plan lane (D2) is not there: walls with their thickness, door
// and window symbols, the pieces' plan symbols, room names. Click to select, drag pieces to move them. It registers
// the 'plan' picker so dropping and click-to-place work. The real plan view replaces it as soon as it lands.
import { useEffect, useMemo, useRef } from 'react';
import { BLUEPRINT, type Picker, type PlanShape } from '../contracts';
import type { DesignDoc, Id, Item, Opening, Vec2, Wall } from '../model';
import { useDesign } from '../store';
import { planShapes } from './catalog';
import { useCatalog } from './useCatalog';
import { fmtFtIn } from './units';

const INK = BLUEPRINT.ink;
const FILL: Record<NonNullable<PlanShape['fill']>, string> = { none: 'none', body: '#fff', accent: INK, glass: '#dfe6fb' };

export default function SimplePlan() {
  const doc = useDesign((s) => s.doc);
  const level = useDesign((s) => s.level);
  const sel = useDesign((s) => s.selection);
  const svg = useRef<SVGSVGElement>(null);
  const { byId } = useCatalog();
  const fp = doc.footprint;
  const m = 1.4;
  const vb = `${-m} ${-m} ${fp.w + 2 * m} ${fp.d + 2 * m}`;
  const selected = useMemo(() => new Set(sel), [sel]);

  // The picker: screen -> plan through the SVG's own transform.
  useEffect(() => {
    const toPlan = (x: number, y: number): Vec2 | null => {
      const el = svg.current;
      const ctm = el?.getScreenCTM();
      if (!el || !ctm) return null;
      const r = el.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
      const p = new DOMPoint(x, y).matrixTransform(ctm.inverse());
      return { x: p.x, y: p.y };
    };
    const picker: Picker = {
      screenToPlan: toPlan,
      snapshot: (o) => snapshotSvg(svg.current!, o?.scale ?? 2),
    };
    useDesign.getState().registerPicker('plan', picker);
    return () => {
      if (useDesign.getState().pickers.plan === picker) useDesign.getState().registerPicker('plan', null);
    };
  }, []);

  // Drag a piece: transient edits while moving, one commit on release.
  const drag = useRef<{ id: Id; start: Vec2; pos: Vec2; moved: boolean; pointer: number } | null>(null);
  const planAt = (e: { clientX: number; clientY: number }) => {
    const ctm = svg.current?.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  };
  const down = (e: React.PointerEvent, id: Id | null, item?: Item) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const s = useDesign.getState();
    if (!id) return s.select([]);
    s.select([id], e.shiftKey);
    if (item && !item.locked) {
      const p = planAt(e);
      if (!p) return;
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      drag.current = { id, start: p, pos: item.pos, moved: false, pointer: e.pointerId };
    }
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const p = planAt(e);
    if (!p) return;
    const dx = p.x - d.start.x, dy = p.y - d.start.y;
    if (!d.moved && Math.hypot(dx, dy) < 0.03) return;
    d.moved = true;
    // Snap the centre to 1 inch.
    const snap = (v: number) => Math.round(v / 0.0254) * 0.0254;
    useDesign.getState().edit((doc) => ({ ...doc, items: doc.items.map((i) => (i.id === d.id ? { ...i, pos: { x: snap(d.pos.x + dx), y: snap(d.pos.y + dy) } } : i)) }), { transient: true });
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    drag.current = null;
    if (d.moved) useDesign.getState().commit();
  };

  const walls = doc.walls.filter((w) => w.level === level);
  const items = doc.items.filter((i) => i.level === level);
  const rooms = doc.rooms.filter((r) => r.level === level);

  return (
    <svg
      ref={svg}
      viewBox={vb}
      className="h-full w-full touch-none select-none bg-white"
      role="img"
      aria-label={`Plan of ${doc.name}, ${fmtFtIn(fp.w)} by ${fmtFtIn(fp.d)}`}
      data-simple-plan
      onPointerDown={(e) => down(e, null)}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <defs>
        <pattern id="bh-grid-ft" width={0.3048} height={0.3048} patternUnits="userSpaceOnUse">
          <path d="M0.3048 0H0V0.3048" fill="none" stroke="#e7e9f3" strokeWidth={0.6} vectorEffect="non-scaling-stroke" />
        </pattern>
        <pattern id="bh-grid-5" width={1.524} height={1.524} patternUnits="userSpaceOnUse">
          <rect width={1.524} height={1.524} fill="url(#bh-grid-ft)" />
          <path d="M1.524 0H0V1.524" fill="none" stroke="#d3d7ea" strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
        </pattern>
      </defs>
      <rect x={-m} y={-m} width={fp.w + 2 * m} height={fp.d + 2 * m} fill="url(#bh-grid-5)" />
      <rect x={0} y={0} width={fp.w} height={fp.d} fill="#fff" stroke={INK} strokeOpacity={0.25} strokeDasharray="4 3" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      <Dims doc={doc} />

      {rooms.map((r) => (
        <g key={r.id} onPointerDown={(e) => down(e, r.id)} className="cursor-pointer">
          <text x={r.seed.x} y={r.seed.y} textAnchor="middle" fontSize={0.2} letterSpacing={0.03} fill={selected.has(r.id) ? INK : '#64748b'} fontWeight={600} style={{ textTransform: 'uppercase' }}>
            {r.name.toUpperCase()}
          </text>
        </g>
      ))}

      {walls.map((w) => (
        <WallLine key={w.id} w={w} on={selected.has(w.id)} onDown={(e) => down(e, w.id)} />
      ))}
      {doc.openings.map((o) => {
        const w = walls.find((x) => x.id === o.wallId);
        return w ? <OpeningMark key={o.id} o={o} w={w} on={selected.has(o.id)} onDown={(e) => down(e, o.id)} /> : null;
      })}

      {items.map((it) => {
        const c = byId.get(it.type);
        const shapes = c ? planShapes(c, it) : [{ d: `M${-it.size.w / 2} ${-it.size.d / 2}h${it.size.w}v${it.size.d}h${-it.size.w}Z`, fill: 'body' as const, stroke: 'line' as const }];
        const on = selected.has(it.id);
        return (
          <g key={it.id} transform={`translate(${it.pos.x} ${it.pos.y}) rotate(${(it.rot * 180) / Math.PI})`} onPointerDown={(e) => down(e, it.id, it)} className={it.locked ? 'cursor-default' : 'cursor-move'} data-plan-item={it.type}>
            <rect x={-it.size.w / 2} y={-it.size.d / 2} width={it.size.w} height={it.size.d} fill="transparent" />
            {shapes.map((s, i) => (
              <path key={i} d={s.d} fill={it.accent && s.fill === 'body' ? INK : FILL[s.fill ?? 'none']} stroke={s.stroke === 'none' ? 'none' : INK} strokeWidth={s.stroke === 'thin' ? 0.8 : 1.3} strokeDasharray={s.stroke === 'dash' ? '4 3' : undefined} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
            ))}
            {on && <rect x={-it.size.w / 2 - 0.06} y={-it.size.d / 2 - 0.06} width={it.size.w + 0.12} height={it.size.d + 0.12} fill="none" stroke={INK} strokeWidth={1.2} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />}
            {it.label && (
              <text y={-it.size.d / 2 - 0.12} textAnchor="middle" fontSize={0.14} letterSpacing={0.02} fill={INK} fontWeight={600}>
                {it.label.toUpperCase()}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function WallLine({ w, on, onDown }: { w: Wall; on: boolean; onDown: (e: React.PointerEvent) => void }) {
  return (
    <g onPointerDown={onDown} className="cursor-pointer">
      <line x1={w.a.x} y1={w.a.y} x2={w.b.x} y2={w.b.y} stroke={on ? '#5b6bd6' : INK} strokeWidth={w.thickness} strokeLinecap="square" />
      {/* A wider invisible hit line for thin walls. */}
      <line x1={w.a.x} y1={w.a.y} x2={w.b.x} y2={w.b.y} stroke="transparent" strokeWidth={Math.max(w.thickness, 0.25)} />
    </g>
  );
}

function OpeningMark({ o, w, on, onDown }: { o: Opening; w: Wall; on: boolean; onDown: (e: React.PointerEvent) => void }) {
  const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
  const u = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
  const n = { x: u.y, y: -u.x }; // left of a->b
  const at = (t: number, off = 0) => ({ x: w.a.x + u.x * t + n.x * off, y: w.a.y + u.y * t + n.y * off });
  const p0 = at(o.t - o.width / 2), p1 = at(o.t + o.width / 2);
  const th = w.thickness;
  const stroke = on ? '#5b6bd6' : INK;
  let sym: React.ReactNode = null;
  if (o.kind === 'window') {
    const a0 = at(o.t - o.width / 2, th / 4), a1 = at(o.t + o.width / 2, th / 4), b0 = at(o.t - o.width / 2, -th / 4), b1 = at(o.t + o.width / 2, -th / 4);
    sym = (
      <>
        <path d={`M${a0.x} ${a0.y}L${a1.x} ${a1.y}M${b0.x} ${b0.y}L${b1.x} ${b1.y}`} stroke={stroke} strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <path d={`M${at(o.t - o.width / 2, th / 2).x} ${at(o.t - o.width / 2, th / 2).y}L${at(o.t - o.width / 2, -th / 2).x} ${at(o.t - o.width / 2, -th / 2).y}M${at(o.t + o.width / 2, th / 2).x} ${at(o.t + o.width / 2, th / 2).y}L${at(o.t + o.width / 2, -th / 2).x} ${at(o.t + o.width / 2, -th / 2).y}`} stroke={stroke} strokeWidth={1.2} vectorEffect="non-scaling-stroke" />
      </>
    );
  } else if (o.kind === 'door') {
    const side = o.swingLeft ? 1 : -1;
    const hingeT = o.hinge === 'b' ? o.t + o.width / 2 : o.t - o.width / 2;
    const freeT = o.hinge === 'b' ? o.t - o.width / 2 : o.t + o.width / 2;
    const h = at(hingeT, (side * th) / 2), f = at(freeT, (side * th) / 2);
    const leaf = at(hingeT, (side * th) / 2 + side * o.width);
    // Sweep: from the leaf tip to the free jamb, around the hinge.
    const cross = (leaf.x - h.x) * (f.y - h.y) - (leaf.y - h.y) * (f.x - h.x);
    sym = (
      <>
        <path d={`M${h.x} ${h.y}L${leaf.x} ${leaf.y}`} stroke={stroke} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
        <path d={`M${leaf.x} ${leaf.y}A${o.width} ${o.width} 0 0 ${cross > 0 ? 1 : 0} ${f.x} ${f.y}`} fill="none" stroke={stroke} strokeWidth={0.8} strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />
      </>
    );
  }
  return (
    <g onPointerDown={onDown} className="cursor-pointer" data-plan-opening={o.type}>
      <line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke="#fff" strokeWidth={th + 0.01} />
      <line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke="transparent" strokeWidth={Math.max(th, 0.3)} />
      {sym}
    </g>
  );
}

/** Overall dimension strings along the top and left, ft-in. */
function Dims({ doc }: { doc: DesignDoc }) {
  const { w, d } = doc.footprint;
  const off = 0.55;
  const t = 0.09;
  return (
    <g stroke={INK} strokeWidth={0.8} vectorEffect="non-scaling-stroke" fill="none" opacity={0.75}>
      <path d={`M0 ${-off}H${w}M0 ${-off - t}V${-off + t}M${w} ${-off - t}V${-off + t}`} vectorEffect="non-scaling-stroke" />
      <path d={`M${-off} 0V${d}M${-off - t} 0H${-off + t}M${-off - t} ${d}H${-off + t}`} vectorEffect="non-scaling-stroke" />
      <text x={w / 2} y={-off - 0.1} textAnchor="middle" fontSize={0.2} fill={INK} stroke="none" fontWeight={600}>
        {fmtFtIn(w)}
      </text>
      <text x={-off - 0.1} y={d / 2} textAnchor="middle" fontSize={0.2} fill={INK} stroke="none" fontWeight={600} transform={`rotate(-90 ${-off - 0.1} ${d / 2})`}>
        {fmtFtIn(d)}
      </text>
    </g>
  );
}

/** The SVG as a PNG (the plan drawing export). */
export async function snapshotSvg(el: SVGSVGElement, scale = 2): Promise<Blob> {
  const r = el.getBoundingClientRect();
  const clone = el.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('width', String(r.width));
  clone.setAttribute('height', String(r.height));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const text = new XMLSerializer().serializeToString(clone);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = Math.round(r.width * scale);
  c.height = Math.round(r.height * scale);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('no image'))), 'image/png'));
}
