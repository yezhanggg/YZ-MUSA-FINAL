// The yard plan: an SVG site plan of the whole lot with the cottage in it, edited directly. Its own pan / zoom; it
// frames the lot (useSiteUi.whole) or the cottage and its surroundings. Tools (useSiteUi.tool):
//   select   click a piece, drag to move it, drag a white handle to move a corner / a line point, Delete removes
//   deck, patio, lawn, gravel, garden   drag a rectangle, or click corners and double-click (or click the first) to close
//   path, fence   click points, double-click or Enter to finish (path width and fence style from the panel)
//   plant   click to drop the chosen piece
// Snaps to 0.1 m (hold Alt for free). Esc cancels a drawing, then clears the selection. Edits go through
// store.edit (drags are transient + commit: one undo step each).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { Vec2 } from '../model';
import { useDesign } from '../store';
import { FONT } from '../plan/look';
import { boundsOf, rectRing, snapPt, distToRing } from './geom';
import { getSite } from './model';
import { addFence, addPath, addPlant, addSurface, deleteSite, moveSite, moveVertex } from './ops';
import { sitePiece } from './plants';
import { SITE_LOOKS, SitePlanLayer } from './SitePlanLayer';
import { useSiteUi } from './state';
import { useSiteSync } from './sync';

interface View { s: number; tx: number; ty: number }
type Drag =
  | { k: 'pan'; x: number; y: number; v: View }
  | { k: 'move'; id: string; start: Vec2; moved: boolean }
  | { k: 'vertex'; id: string; i: number }
  | { k: 'rect'; start: Vec2; end: Vec2; sx: number; sy: number; moved: boolean };

const AREA_TOOLS = new Set(['deck', 'patio', 'lawn', 'gravel', 'garden']);

export function SitePlanView({ className, style }: { className?: string; style?: React.CSSProperties }) {
  useSiteSync();
  const doc = useDesign((s) => s.doc);
  const mode = useDesign((s) => s.style);
  const ui = useSiteUi();
  const look = SITE_LOOKS[mode];
  const site = useMemo(() => getSite(doc), [doc]);
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ s: 10, tx: 0, ty: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const drag = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<Vec2[]>([]);
  const [rect, setRect] = useState<[Vec2, Vec2] | null>(null);
  const [cursor, setCursor] = useState<Vec2 | null>(null);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.round(r.width), h: Math.round(r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Frame the lot or the cottage (and the deck / yard close by).
  const fit = useCallback(() => {
    if (!size.w || !size.h) return;
    const fp = doc.footprint;
    const pts: Vec2[] = ui.whole && site.lot ? [...site.lot, ...(site.house?.ring ?? [])] : [{ x: -6, y: -6 }, { x: fp.w + 6, y: fp.d + 8 }];
    const b = boundsOf(pts);
    const pad = 36;
    const s = Math.min((size.w - 2 * pad) / Math.max(1, b.maxX - b.minX), (size.h - 2 * pad) / Math.max(1, b.maxY - b.minY));
    setView({ s, tx: size.w / 2 - ((b.minX + b.maxX) / 2) * s, ty: size.h / 2 - ((b.minY + b.maxY) / 2) * s });
  }, [size.w, size.h, ui.whole, ui.frameTick, site.lot, site.house, doc.footprint.w, doc.footprint.d]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => fit(), [fit]);

  const toPlan = (cx: number, cy: number, free = false): Vec2 => {
    const r = wrap.current!.getBoundingClientRect();
    const v = viewRef.current;
    const p = { x: (cx - r.left - v.tx) / v.s, y: (cy - r.top - v.ty) / v.s };
    return free ? p : snapPt(p, 0.1);
  };

  const finishLine = useCallback(
    (pts: Vec2[]) => {
      const s = useDesign.getState();
      const t = useSiteUi.getState();
      const out: string[] = [];
      if (t.tool === 'path' && pts.length >= 2) s.edit((d) => addPath(d, pts, 1.0, { out }));
      else if (t.tool === 'fence' && pts.length >= 2) s.edit((d) => addFence(d, pts, t.fence, { out }));
      else if (AREA_TOOLS.has(t.tool) && pts.length >= 3) s.edit((d) => addSurface(d, t.tool as 'deck', pts, { out }));
      if (out[0]) t.select(out[0]);
      setDraft([]);
    },
    [],
  );

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (!wrap.current?.matches(':hover') && document.activeElement !== wrap.current) return;
      const t = useSiteUi.getState();
      if (e.key === 'Escape') {
        if (draft.length) setDraft([]);
        else if (t.tool !== 'select') t.setTool('select');
        else t.select(null);
      } else if (e.key === 'Enter' && draft.length) finishLine(draft);
      else if ((e.key === 'Delete' || e.key === 'Backspace') && t.selection) {
        e.preventDefault();
        e.stopPropagation();
        const id = t.selection;
        useDesign.getState().edit((d) => deleteSite(d, [id]));
        t.select(null);
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [draft, finishLine]);

  const hitOf = (e: RPointerEvent) => {
    const el = (e.target as Element).closest('[data-site-id]') as SVGElement | null;
    if (!el) return null;
    const v = el.getAttribute('data-vertex');
    return { id: el.getAttribute('data-site-id')!, vertex: v === null ? null : Number(v) };
  };

  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    const t = useSiteUi.getState();
    const p = toPlan(e.clientX, e.clientY, e.altKey);
    if (e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey && t.tool === 'select')) {
      drag.current = { k: 'pan', x: e.clientX, y: e.clientY, v: viewRef.current };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    if (t.tool === 'select') {
      const hit = hitOf(e);
      if (hit?.vertex !== null && hit?.vertex !== undefined) {
        drag.current = { k: 'vertex', id: hit.id, i: hit.vertex };
      } else if (hit) {
        t.select(hit.id);
        drag.current = { k: 'move', id: hit.id, start: p, moved: false };
      } else {
        t.select(null);
        drag.current = { k: 'pan', x: e.clientX, y: e.clientY, v: viewRef.current };
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (t.tool === 'plant') {
      const c = sitePiece(t.plant);
      if (!c) return;
      const out: string[] = [];
      useDesign.getState().edit((d) => addPlant(d, c.id, p, c.size, { out }));
      if (out[0]) t.select(out[0]);
      return;
    }
    if (AREA_TOOLS.has(t.tool) && !draft.length) {
      drag.current = { k: 'rect', start: p, end: p, sx: e.clientX, sy: e.clientY, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    const p = toPlan(e.clientX, e.clientY, e.altKey);
    setCursor(p);
    const g = drag.current;
    if (!g) return;
    if (g.k === 'pan') {
      setView({ ...g.v, tx: g.v.tx + e.clientX - g.x, ty: g.v.ty + e.clientY - g.y });
    } else if (g.k === 'move') {
      const dl = { x: p.x - g.start.x, y: p.y - g.start.y };
      if (!g.moved && Math.hypot(dl.x, dl.y) < 0.05) return;
      g.moved = true;
      useDesign.getState().edit((d) => moveSite(d, [g.id], dl), { transient: true });
      g.start = p;
    } else if (g.k === 'vertex') {
      useDesign.getState().edit((d) => moveVertex(d, g.id, g.i, p), { transient: true });
    } else if (g.k === 'rect') {
      g.end = p;
      if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 5) g.moved = true;
      if (g.moved) setRect([g.start, g.end]);
    }
  };

  const onUp = (e: RPointerEvent<HTMLDivElement>) => {
    const g = drag.current;
    drag.current = null;
    if (!g) return;
    if (g.k === 'move' || g.k === 'vertex') useDesign.getState().commit();
    if (g.k === 'rect') {
      setRect(null);
      const t = useSiteUi.getState();
      if (g.moved) {
        const [a, b] = [g.start, g.end];
        const ring = [{ x: a.x, y: a.y }, { x: b.x, y: a.y }, { x: b.x, y: b.y }, { x: a.x, y: b.y }];
        const out: string[] = [];
        useDesign.getState().edit((d) => addSurface(d, t.tool as 'deck', ring, { out }));
        if (out[0]) t.select(out[0]);
      } else {
        // a click: start / extend a polygon
        const p = toPlan(e.clientX, e.clientY, e.altKey);
        setDraft([p]);
      }
    }
  };

  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const t = useSiteUi.getState();
    if (t.tool === 'select' || t.tool === 'plant') return;
    if (AREA_TOOLS.has(t.tool) && draft.length === 0) return; // started on pointer up
    const p = toPlan(e.clientX, e.clientY, e.altKey);
    if (t.tool === 'path' || t.tool === 'fence') {
      setDraft((d) => (d.length && Math.hypot(d[d.length - 1].x - p.x, d[d.length - 1].y - p.y) < 0.05 ? d : [...d, p]));
      return;
    }
    if (AREA_TOOLS.has(t.tool) && draft.length) {
      if (draft.length >= 3 && Math.hypot(draft[0].x - p.x, draft[0].y - p.y) * viewRef.current.s < 10) return finishLine(draft);
      setDraft((d) => (d.length && Math.hypot(d[d.length - 1].x - p.x, d[d.length - 1].y - p.y) < 0.05 ? d : [...d, p]));
    }
  };

  const onDouble = () => {
    if (draft.length) finishLine(draft);
  };

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const r = wrap.current!.getBoundingClientRect();
    const v = viewRef.current;
    const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    const s = Math.max(1, Math.min(400, v.s * k));
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    setView({ s, tx: mx - ((mx - v.tx) / v.s) * s, ty: my - ((my - v.ty) / v.s) * s });
  };

  const fp = doc.footprint;
  const walls = doc.walls.filter((w) => w.level === 0);
  const NS = { vectorEffect: 'non-scaling-stroke' as const };
  const drawing = rect ? rectRing({ x: (rect[0].x + rect[1].x) / 2, y: (rect[0].y + rect[1].y) / 2 }, Math.abs(rect[1].x - rect[0].x), Math.abs(rect[1].y - rect[0].y)) : null;
  const hint =
    ui.tool === 'select' ? 'Click a piece to select it, drag to move, white handles reshape. Drag the empty plan to pan.'
    : ui.tool === 'path' || ui.tool === 'fence' ? 'Click points; double-click or Enter to finish.'
    : ui.tool === 'plant' ? 'Click to plant.'
    : 'Drag a rectangle, or click corners and double-click to close.';
  const near = cursor && site.lot ? distToRing(cursor, site.lot).dist : null;

  return (
    <div
      ref={wrap}
      className={className}
      tabIndex={-1}
      data-site-plan
      style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', outline: 'none', background: look.outside, touchAction: 'none', cursor: ui.tool === 'select' ? 'default' : 'crosshair', ...style }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onClick={onClick}
      onDoubleClick={onDouble}
      onWheel={onWheel}
      onContextMenu={(e) => e.preventDefault()}
    >
      <svg width={size.w} height={size.h} style={{ display: 'block' }} aria-label="Site plan editor">
        <g transform={`translate(${view.tx} ${view.ty}) scale(${view.s})`}>
          <SitePlanLayer doc={doc} s={view.s} mode={mode} selection={ui.selection} hover={ui.hover} handles={ui.tool === 'select'} uid="sitepv" />
          {/* the cottage */}
          <rect x={0} y={0} width={fp.w} height={fp.d} fill={look.paper} stroke="none" />
          {walls.map((w) => (
            <line key={w.id} x1={w.a.x} y1={w.a.y} x2={w.b.x} y2={w.b.y} stroke={look.ink} strokeWidth={w.thickness} strokeLinecap="square" />
          ))}
          {doc.openings.map((o) => {
            const w = walls.find((x) => x.id === o.wallId);
            if (!w) return null;
            const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
            const u = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
            const a = { x: w.a.x + u.x * (o.t - o.width / 2), y: w.a.y + u.y * (o.t - o.width / 2) };
            const b = { x: w.a.x + u.x * (o.t + o.width / 2), y: w.a.y + u.y * (o.t + o.width / 2) };
            return (
              <g key={o.id}>
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={look.paper} strokeWidth={w.thickness * 1.05} />
                {o.kind === 'window' && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={look.ink} strokeWidth={0.8} {...NS} />}
              </g>
            );
          })}
          {view.s > 6 && (
            <text x={fp.w / 2} y={fp.d / 2} fontFamily={FONT} fontSize={11 / view.s} fill={look.ink} textAnchor="middle" dominantBaseline="middle" fontWeight={700} letterSpacing={1.4 / view.s}>
              COTTAGE
            </text>
          )}
          {drawing && <path d={`M${drawing.map((p) => `${p.x} ${p.y}`).join('L')}Z`} fill="rgba(232,89,12,0.08)" stroke="#e8590c" strokeWidth={1.4} strokeDasharray="4 3" {...NS} />}
          {draft.length > 0 && (
            <path
              d={`M${[...draft, ...(cursor ? [cursor] : [])].map((p) => `${p.x} ${p.y}`).join('L')}`}
              fill={AREA_TOOLS.has(ui.tool) ? 'rgba(232,89,12,0.08)' : 'none'}
              stroke="#e8590c"
              strokeWidth={1.4}
              strokeDasharray="4 3"
              {...NS}
            />
          )}
        </g>
        <ScaleBar s={view.s} h={size.h} ink={look.ink} bearing={site.geo?.bearingX ?? null} />
      </svg>
      <div style={{ position: 'absolute', left: 10, top: 8, fontFamily: FONT, fontSize: 11.5, color: look.ink, opacity: 0.75, pointerEvents: 'none' }}>
        {hint}
        {near !== null && ui.tool !== 'select' ? `  ·  ${(near / 0.3048).toFixed(1)} ft to the lot line` : ''}
      </div>
    </div>
  );
}

function ScaleBar({ s, h, ink, bearing }: { s: number; h: number; ink: string; bearing: number | null }) {
  const ftPx = s * 0.3048;
  const steps = [5, 10, 20, 25, 50, 100];
  const ft = steps.find((f) => f * ftPx >= 60) ?? 100;
  const L = ft * ftPx;
  return (
    <g transform={`translate(16 ${h - 22})`} fontFamily={FONT} fontSize={10} fill={ink}>
      <rect x={0} y={0} width={L / 2} height={4} fill={ink} />
      <rect x={L / 2} y={0} width={L / 2} height={4} fill="none" stroke={ink} />
      <text x={0} y={-4}>0</text>
      <text x={L} y={-4} textAnchor="end">{`${ft} ft`}</text>
      {bearing !== null && (
        <g transform={`translate(${L + 30} 0) rotate(${90 - bearing})`}>
          <path d="M-4 6 L0 -7 L4 6 L0 3Z" fill={ink} />
          <text y={-10} textAnchor="middle" fontSize={9} fontWeight={700}>N</text>
        </g>
      )}
    </g>
  );
}

export default SitePlanView;
