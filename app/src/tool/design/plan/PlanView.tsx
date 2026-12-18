// Design Studio plan view: the cottage as an architectural drawing (blueprint ink on white, or a soft "photo" plan),
// edited directly. Reads and edits the one design store (store.ts): drags call edit(…, { transient: true }) on every
// move and commit() on release, Esc cancels. Registers the 'plan' Picker so the shell can drop catalog items here.
//
// Mouse: click selects (Shift adds/toggles), drag moves with snapping guides, drag empty space for a marquee
// (left→right = inside, right→left = crossing), handles resize/rotate (15° steps, Shift free), wall ends drag,
// walls drag sideways keeping their joins. Pan: Space-drag, middle-drag, two-finger scroll; zoom: wheel/pinch/Cmd.
// Keys (when the plan has focus): arrows nudge 1" (Shift 1 ft), Delete removes, F frames, X flips a door's swing
// (Shift X its hinge), Enter/Esc end a wall run, Esc cancels a drag / placing / clears the selection.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { Picker } from '../contracts';
import * as G from '../geometry';
import * as Ops from '../ops';
import { newId, type DesignDoc, type Id, type Item, type Opening, type OpeningKind, type Size3, type Vec2, type Wall } from '../model';
import { useDesign } from '../store';
import { catalogItem } from './catalogLink';
import { exteriorSides, faceKey, planRooms, planWallData, roomAtPoint } from './core';
import { exteriorDims } from './dims';
import {
  add,
  boxOf,
  boxUnion,
  cross,
  dist,
  dot,
  mul,
  hitTest,
  inMarquee,
  itemCorners,
  visualCentre,
  sub,
  toLocal,
  wallFrame,
  type Box,
} from './geom';
import { DimsLayer, Defs, FloorHatchDefs, GhostWalls, GridLayer, ItemsLayer, OpeningsLayer, OpeningFloors, RoomFills, RoomLabels, WallsLayer, floorIds, type RoomInfo } from './layers';
import { FONT, LOOKS } from './look';
import { Overlay, type PlanUi } from './overlay';
import { wallGaps, type Guide } from './snap';
import { snapshotSvg } from './snapshot';
import { planEscape } from './escape';
import { blocksLabel } from './labels';
import { M_PER_IN, snapIn } from './units';

const MIN_S = 4;
const MAX_S = 2400;
const FT = 0.3048;

interface View { s: number; tx: number; ty: number }
interface Mods { shift: boolean; alt: boolean; meta: boolean; handle?: boolean }

type Drag =
  | { k: 'pan'; x: number; y: number; tx: number; ty: number; tap?: { additive: boolean } }
  | { k: 'move'; sx: number; sy: number; base: DesignDoc; start: Vec2; ids: Id[]; lead: Item | null; box: Box; moved: boolean; toggle: Id | null }
  | { k: 'rotate'; base: DesignDoc; center: Vec2; ids: Id[]; a0: number; rot0: number }
  | { k: 'resize'; base: DesignDoc; it: Item; hx: number; hy: number; min: Partial<Size3>; max: Partial<Size3> }
  | { k: 'wall'; sx: number; sy: number; base: DesignDoc; id: Id; start: Vec2; moved: boolean; toggle: Id | null }
  | { k: 'wallEnd'; base: DesignDoc; id: Id; end: 'a' | 'b' }
  | { k: 'opening'; sx: number; sy: number; base: DesignDoc; id: Id; grab: number; moved: boolean; toggle: Id | null }
  | { k: 'openingEnd'; base: DesignDoc; id: Id; side: -1 | 1 }
  | { k: 'room'; sx: number; sy: number; base: DesignDoc; id: Id; start: Vec2; moved: boolean }
  | { k: 'marquee'; sx: number; sy: number; start: Vec2; additive: boolean; sel0: Id[]; moved: boolean }
  | { k: 'measure'; start: Vec2; sx: number; sy: number };

const OPENING_DEFAULTS: Record<OpeningKind, { type: string; width: number; height: number; sill: number }> = {
  door: { type: 'door.single', width: 0.914, height: 2.032, sill: 0 },
  window: { type: 'window.casement', width: 0.914, height: 1.219, sill: 0.914 },
  opening: { type: 'opening.cased', width: 0.914, height: 2.134, sill: 0 },
};

/** Is this catalog id a wall opening (door/window) rather than a free item? */
export function openingKindOf(id: string): OpeningKind | null {
  const c = catalogItem(id);
  if (c) {
    if (c.mount === 'ceiling') return null; // skylights sit in the roof, not a wall
    if (c.opening) return c.opening.kind;
    if (c.category === 'door') return 'door';
    if (c.category === 'window') return 'window';
    return null;
  }
  if (/^door[._-]/.test(id)) return 'door';
  if (/^window[._-]/.test(id)) return 'window';
  if (/^opening[._-]/.test(id)) return 'opening';
  return null;
}

function openingSpec(kind: OpeningKind, type?: string) {
  const d = OPENING_DEFAULTS[kind];
  const c = type ? catalogItem(type) : undefined;
  return {
    type: type ?? d.type,
    width: c?.size.w ?? d.width,
    height: c?.size.h ?? d.height,
    sill: c?.opening?.defaultSill ?? (kind === 'window' ? (c?.defaultElev ?? d.sill) : 0),
  };
}

const modsOf = (e: { shiftKey: boolean; altKey: boolean; metaKey: boolean; ctrlKey: boolean }): Mods => ({ shift: e.shiftKey, alt: e.altKey, meta: e.metaKey || e.ctrlKey });
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export interface PlanViewProps {
  className?: string;
  style?: CSSProperties;
  /** Register the 'plan' Picker with the store (default true). */
  picker?: boolean;
  /** Show the zoom buttons (default true). */
  controls?: boolean;
}

export function PlanView({ className, style, picker = true, controls = true }: PlanViewProps) {
  const uid = 'pv' + useId().replace(/[^a-zA-Z0-9]/g, '');
  const doc = useDesign((s) => s.doc);
  const selectionArr = useDesign((s) => s.selection);
  const hover = useDesign((s) => s.hover);
  const tool = useDesign((s) => s.tool);
  const placing = useDesign((s) => s.placing);
  const styleMode = useDesign((s) => s.style);
  const level = useDesign((s) => s.level);
  const look = LOOKS[styleMode] ?? LOOKS.blueprint;

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const sizeRef = useRef(size);
  const [view, setViewState] = useState<View>({ s: 50, tx: 40, ty: 40 });
  const viewRef = useRef(view);
  const applyView = useCallback((v: View) => {
    viewRef.current = v;
    setViewState(v);
  }, []);
  /** The view follows the pane (fits again on every resize) until the user pans or zooms; Fit (F) hands it back. */
  const autoFit = useRef(true);
  /** First fit done: until then the drawing stays hidden so it never flashes at 100% in a corner. */
  const [framed, setFramed] = useState(false);
  const userView = useCallback(
    (v: View) => {
      autoFit.current = false;
      applyView(v);
    },
    [applyView],
  );
  const [ui, setUi] = useState<PlanUi>({});
  const dragRef = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);
  const draftRef = useRef<Vec2[] | null>(null); // wall tool: points of the current run
  const measureRef = useRef<{ a: Vec2; b: Vec2; done: boolean } | null>(null);
  /** Finished measurements: they stay (across tools) until cleared (Esc, or the Clear chip). */
  const measuresRef = useRef<{ a: Vec2; b: Vec2 }[]>([]);
  const spaceRef = useRef(false);
  const insideRef = useRef(false);
  const lastPtr = useRef<{ x: number; y: number; mods: Mods } | null>(null);
  const [panReady, setPanReady] = useState(false);

  // ---------------------------------------------------------------- derived drawing data (one level)
  const walls = useMemo(() => doc.walls.filter((w) => w.level === level), [doc.walls, level]);
  const wallMap = useMemo(() => new Map(walls.map((w) => [w.id, w])), [walls]);
  const openings = useMemo(() => doc.openings.filter((o) => wallMap.has(o.wallId)), [doc.openings, wallMap]);
  const items = useMemo(() => doc.items.filter((i) => i.level === level), [doc.items, level]);
  const rooms = useMemo(() => doc.rooms.filter((r) => r.level === level), [doc.rooms, level]);
  const wallData = useMemo(() => planWallData(doc, level, walls, openings), [doc.walls, doc.openings, level, walls, openings]);
  const geoms = wallData.geoms;
  const lowerGeoms = useMemo(() => {
    if (level <= 0) return null;
    const lw = doc.walls.filter((w) => w.level === level - 1);
    return planWallData(doc, level - 1, lw, []).geoms;
  }, [doc.walls, level]);
  const outSide = useMemo(() => exteriorSides(doc, level, walls), [doc.walls, level, walls]);
  const roomInfo: RoomInfo[] = useMemo(() => planRooms(doc, level, rooms, walls), [doc.walls, level, rooms, walls]);
  // Room labels sit at each room's visual centre, clear of the furniture where there is room (a label the user
  // dragged stays at its seed). Mid-drag they hold still: the furniture they avoid is the furniture at rest.
  const restItems = useRef(items);
  if (!dragging) restItems.current = items;
  const labelItems = restItems.current;
  const labelRooms: RoomInfo[] = useMemo(() => {
    const obstacles = labelItems.filter(blocksLabel).map((it) => itemCorners(it, 0.04));
    return roomInfo.map((r) => {
      if (!r.net || r.room.labelPinned) return r;
      try {
        const at = visualCentre(r.net, r.holes, obstacles);
        return at ? { ...r, at } : r;
      } catch {
        return r;
      }
    });
  }, [roomInfo, labelItems]);
  const floors = useMemo(() => floorIds(doc, roomInfo, look), [doc.finishes, roomInfo, look]);
  const floorList = useMemo(() => [...new Set(floors.values())], [floors]);
  const chains = useMemo(() => exteriorDims(walls, openings, geoms, outSide), [walls, openings, geoms, outSide]);
  const selection = useMemo(() => new Set(selectionArr), [selectionArr]);

  const data = { doc, walls, wallMap, openings, items, rooms, geoms, outSide, roomInfo, level };
  const dataRef = useRef(data);
  dataRef.current = data;

  // ---------------------------------------------------------------- size + fit
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    let raf = 0;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const prev = sizeRef.current;
      const next = { w: Math.round(r.width), h: Math.round(r.height) };
      if (next.w === prev.w && next.h === prev.h) return;
      sizeRef.current = next;
      setSize(next);
      if (!next.w || !next.h) return;
      if (autoFit.current) {
        // Still following the pane: frame the drawing again once the layout has settled (next frame), so a pane
        // that is still growing (the studio opening, the split being dragged) ends up framed, not at its first size.
        fitRef.current?.();
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => fitRef.current?.());
      } else if (prev.w && prev.h) {
        // keep the middle of the drawing in the middle
        const v = viewRef.current;
        applyView({ ...v, tx: v.tx + (next.w - prev.w) / 2, ty: v.ty + (next.h - prev.h) / 2 });
      }
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [applyView]);

  const fitBox = useCallback(
    (b: Box, pad = 84) => {
      const { w: W, h: H } = sizeRef.current;
      if (!W || !H) return;
      const bw = Math.max(0.5, b.x1 - b.x0);
      const bh = Math.max(0.5, b.y1 - b.y0);
      // A phone-narrow pane: the margin is the dimension strings' (about 2.4 m round the drawing) plus a little, not
      // 84 px a side, and the drawing sits a little above the middle (the scale bar, zoom and Add button take the
      // bottom of the pane; a portrait pane centred left a tall empty band above the plan).
      if (W < 560 && typeof window !== 'undefined' && window.innerWidth < 640) {
        const M = 2.4, e = 12;
        const top = 56, bottom = 96; // the pane's title or Cottage / Yard switch; the scale bar, zoom and Add
        const s = Math.max(MIN_S, Math.min(MAX_S, Math.min((W - 2 * e) / (bw + 2 * M), (H - top - bottom) / (bh + 2 * M))));
        const cy = Math.min(H / 2, Math.max((bh / 2 + M) * s + top, H * 0.42));
        applyView({ s, tx: W / 2 - ((b.x0 + b.x1) / 2) * s, ty: cy - ((b.y0 + b.y1) / 2) * s });
        return;
      }
      const p = Math.min(pad, W / 4, H / 4);
      const s = Math.max(MIN_S, Math.min(MAX_S, Math.min((W - 2 * p) / bw, (H - 2 * p) / bh)));
      applyView({ s, tx: W / 2 - ((b.x0 + b.x1) / 2) * s, ty: H / 2 - ((b.y0 + b.y1) / 2) * s });
    },
    [applyView],
  );

  const drawingBox = useCallback((): Box => {
    const d = dataRef.current;
    let b: Box | null = { x0: 0, y0: 0, x1: d.doc.footprint.w, y1: d.doc.footprint.d };
    for (const g of d.geoms.values()) b = boxUnion(b, boxOf(g.outline));
    for (const it of d.items) b = boxUnion(b, boxOf(itemCorners(it)));
    return b;
  }, []);

  const idsBox = useCallback((ids: Id[]): Box | null => {
    const d = dataRef.current;
    const set = new Set(ids);
    let b: Box | null = null;
    for (const it of d.doc.items) if (set.has(it.id)) b = boxUnion(b, boxOf(itemCorners(it)));
    for (const w of d.doc.walls) if (set.has(w.id)) b = boxUnion(b, boxOf([w.a, w.b]));
    for (const o of d.doc.openings)
      if (set.has(o.id)) {
        const w = d.doc.walls.find((x) => x.id === o.wallId);
        if (w) {
          const f = wallFrame(w);
          b = boxUnion(b, boxOf([add(w.a, f.u, o.t - o.width / 2), add(w.a, f.u, o.t + o.width / 2)]));
        }
      }
    for (const r of d.doc.rooms) if (set.has(r.id)) b = boxUnion(b, { x0: r.seed.x - 1, y0: r.seed.y - 1, x1: r.seed.x + 1, y1: r.seed.y + 1 });
    return b;
  }, []);

  /** Fit the whole drawing and follow the pane again (the Fit button, F, a new design or level). */
  const fitAll = useCallback(() => {
    autoFit.current = true;
    fitBox(drawingBox());
    if (sizeRef.current.w && sizeRef.current.h) setFramed(true);
  }, [fitBox, drawingBox]);
  const fitRef = useRef<(() => void) | null>(null);
  fitRef.current = () => {
    if (!autoFit.current) return;
    fitBox(drawingBox());
    setFramed(true);
  };
  const fittedFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!size.w || !size.h) return;
    const key = `${doc.id}:${level}`;
    if (fittedFor.current === key) return;
    fittedFor.current = key;
    fitAll();
  }, [size.w, size.h, doc.id, level, fitAll]);
  // While following the pane, a change that grows the drawing (a template, an import) is framed too.
  const docBoxKey = useMemo(() => {
    let b: Box = { x0: 0, y0: 0, x1: doc.footprint.w, y1: doc.footprint.d };
    for (const g of geoms.values()) b = boxUnion(b, boxOf(g.outline));
    return `${b.x0.toFixed(2)},${b.y0.toFixed(2)},${b.x1.toFixed(2)},${b.y1.toFixed(2)}`;
  }, [doc.footprint, geoms]);
  useEffect(() => {
    if (autoFit.current && !dragRef.current) fitRef.current?.();
  }, [docBoxKey]);

  // ---------------------------------------------------------------- coordinates
  const toPlan = useCallback((cx: number, cy: number): Vec2 => {
    const r = svgRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (cx - r.left - v.tx) / v.s, y: (cy - r.top - v.ty) / v.s };
  }, []);

  const zoomAt = useCallback(
    (mx: number, my: number, k: number) => {
      const v = viewRef.current;
      const s = Math.max(MIN_S, Math.min(MAX_S, v.s * k));
      const f = s / v.s;
      userView({ s, tx: mx - (mx - v.tx) * f, ty: my - (my - v.ty) * f });
    },
    [userView],
  );

  // ---------------------------------------------------------------- picker
  useEffect(() => {
    if (!picker) return;
    const pk: Picker = {
      screenToPlan(cx, cy) {
        const svg = svgRef.current;
        if (!svg) return null;
        const r = svg.getBoundingClientRect();
        if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null;
        return toPlan(cx, cy);
      },
      frame(ids) {
        if (!ids.length) return fitAll();
        const b = idsBox(ids);
        if (b) {
          autoFit.current = false;
          fitBox(b, 120);
        }
      },
      snapshot(opts) {
        const svg = svgRef.current;
        if (!svg) return Promise.reject(new Error('Plan view is not mounted'));
        return snapshotSvg(svg, opts);
      },
    };
    useDesign.getState().registerPicker('plan', pk);
    return () => {
      if (useDesign.getState().pickers.plan === pk) useDesign.getState().registerPicker('plan', null);
    };
  }, [picker, toPlan, idsBox, fitAll, fitBox]);

  // ---------------------------------------------------------------- wheel (non-passive), space-to-pan
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;
      const wheelMouse = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(dy) >= 40 && Number.isInteger(dy));
      if (e.ctrlKey || e.metaKey || wheelMouse) zoomAt(mx, my, Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0016)));
      else {
        const v = viewRef.current;
        userView({ ...v, tx: v.tx - dx, ty: v.ty - dy });
      }
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    const down = (e: globalThis.KeyboardEvent) => {
      if (e.code === 'Space' && insideRef.current && !typing(e.target)) {
        e.preventDefault();
        if (!spaceRef.current) {
          spaceRef.current = true;
          setPanReady(true);
        }
      }
    };
    const up = (e: globalThis.KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceRef.current = false;
        setPanReady(false);
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      svg.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [userView, zoomAt]);

  // A drag cancelled from outside (the shell's Esc calls store.cancel()) ends the drag here too.
  useEffect(
    () =>
      useDesign.subscribe((st, prev) => {
        if (prev.pending && !st.pending && st.doc === prev.pending && dragRef.current && dragRef.current.k !== 'pan') {
          dragRef.current = null;
          setDragging(false);
          setUi((u) => ({ ...u, guides: undefined, gaps: undefined, angle: undefined, marquee: undefined }));
        }
      }),
    [],
  );

  // clear tool state when the tool or placing changes
  useEffect(() => {
    draftRef.current = null;
    if (tool !== 'measure') measureRef.current = null;
    setUi((u) => ({ ...u, draft: undefined, opGhost: undefined, ghost: undefined, guides: undefined, measure: tool === 'measure' ? u.measure : undefined }));
  }, [tool, placing]);

  // ---------------------------------------------------------------- tool actions (edits go through design/ops.ts)
  const store = useDesign.getState;
  /** Snap tolerance in metres for `px` screen pixels. */
  const tolM = (px = 8) => px / viewRef.current.s;
  /** Wall tool grid: 6" zoomed out, 1" zoomed in. */
  const wallGrid = () => (viewRef.current.s < 120 ? 0.1524 : M_PER_IN);

  /** Where an opening of this kind would go near p: the wall, its centre t and the door's swing side. */
  const openingAt = (p: Vec2, kind: OpeningKind, type: string | undefined, reachPx: number) => {
    const d = dataRef.current;
    const spec = openingSpec(kind, type);
    const reach = Math.max(0.25, tolM(reachPx));
    const hit = G.openingTarget(store().doc, p, spec.width, { level: d.level, maxDist: reach });
    if (!hit) {
      const near = G.nearestWall(d.walls, p, { maxDist: reach });
      return near ? { spec, wall: near.wall, t: near.t, fits: false, swingLeft: undefined as boolean | undefined } : null;
    }
    // doors into the cottage on outside walls (ops default), toward the pointer's room on inside walls
    const swingLeft = kind === 'window' ? undefined : hit.wall.kind === 'exterior' ? undefined : G.wallSide(hit.wall, p) === 'left';
    return { spec, wall: hit.wall, t: hit.t, fits: true, swingLeft };
  };

  const ghostOpening = (p: Vec2, kind: OpeningKind, type?: string): PlanUi['opGhost'] | undefined => {
    const a = openingAt(p, kind, type, 30);
    if (!a) return undefined;
    const centre = { x: store().doc.footprint.w / 2, y: store().doc.footprint.d / 2 };
    const swingLeft = kind === 'window' ? undefined : (a.swingLeft ?? G.wallSide(a.wall, centre) === 'left');
    const o: Opening = { id: '__ghost', wallId: a.wall.id, kind, type: a.spec.type, t: a.t, width: a.spec.width, height: a.spec.height, sill: a.spec.sill, swingLeft, hinge: 'a' };
    return { wall: a.wall, o, out: dataRef.current.outSide.get(a.wall.id) ?? 0, fits: a.fits };
  };

  const placeOpeningAt = (p: Vec2, kind: OpeningKind, type?: string): boolean => {
    const a = openingAt(p, kind, type, 18);
    if (!a || !a.fits) return false;
    const st = store();
    const c = catalogItem(a.spec.type);
    const defs: Ops.OpeningDefaults | Ops.CatalogDefaults = c?.opening ? c : { kind, width: a.spec.width, height: a.spec.height, sill: a.spec.sill };
    const id = newId('o');
    const next = Ops.addOpening(st.doc, a.wall.id, a.spec.type, snapIn(a.t), defs, { id, swingLeft: a.swingLeft, hinge: kind === 'window' ? undefined : 'a' });
    if (next === st.doc) return false;
    st.edit(() => next);
    st.select([id]);
    return true;
  };

  /** Ghost item for placing: backed onto a wall when it is near one (front into the room), lined up, on the 1" grid. */
  const ghostItem = (type: string, p: Vec2, free: boolean): { item: Item; guides: Guide[] } => {
    const d = dataRef.current;
    const doc = store().doc;
    const c = catalogItem(type);
    const size = c ? { ...c.size } : { w: 0.6, d: 0.6, h: 0.75 };
    let item: Item = { id: '__ghost', type, level: d.level, pos: p, rot: 0, size, elev: Ops.defaultElev(c ?? { size }, doc.footprint.ceiling) };
    if (free) return { item, guides: [] };
    let guides: Guide[] = [];
    if (c?.mount !== 'ceiling') {
      const reach = c?.mount === 'wall' ? 0.6 : 0.3;
      const r = G.snapItem(doc, item, p, { level: d.level, tol: reach, orient: true, items: false, grid: 0 });
      if (r.rot !== undefined) item = { ...item, pos: r.p, rot: r.rot };
    }
    const r2 = G.snapItem(doc, item, item.pos, { level: d.level, tol: tolM(), grid: M_PER_IN });
    item = { ...item, pos: r2.p };
    guides = r2.guides;
    return { item, guides };
  };

  const placeAt = (p: Vec2, mods: Mods) => {
    const st = store();
    const type = st.placing;
    if (!type) return;
    const kind = openingKindOf(type);
    if (kind) {
      if (placeOpeningAt(p, kind, type) && !mods.shift) st.setPlacing(null);
      return;
    }
    const g = ghostItem(type, p, mods.alt).item;
    const id = newId('i');
    const next = Ops.addItem(st.doc, type, g.pos, catalogItem(type) ?? { size: g.size }, { id, level: g.level, rot: g.rot, toWall: false });
    if (next === st.doc) return;
    st.edit(() => next);
    st.select([id]);
    if (!mods.shift) st.setPlacing(null);
    setUi((u) => ({ ...u, ghost: undefined, guides: undefined }));
  };

  /** Wall tool point: wall ends, wall lines, 15° rays from the last point (Shift: no angle), alignments, grid. */
  const wallToolPoint = (p: Vec2, mods: Mods): { p: Vec2; guides: Guide[]; label: string; strong: boolean; onWall: boolean } => {
    const d = dataRef.current;
    const chain = draftRef.current;
    const from = chain?.length ? chain[chain.length - 1] : undefined;
    if (mods.alt) return { p, guides: [], label: '', strong: false, onWall: false };
    const r = G.snapPoint(store().doc, p, { level: d.level, tol: tolM(10), grid: wallGrid(), angleStep: mods.shift ? 0 : 15, from, items: false });
    const k = r.kinds;
    let label = '';
    if (k.includes('endpoint')) label = 'END';
    else if (k.includes('midpoint')) label = 'MIDPOINT';
    else if (k.includes('wall')) label = 'ON WALL';
    else if (k.includes('align')) label = 'ALIGN';
    if (from && k.includes('angle')) {
      const a = Math.round((((Math.atan2(r.p.y - from.y, r.p.x - from.x) * 180) / Math.PI) % 360 + 360) % 360);
      label = label ? `${label} · ${a}°` : `${a}°`;
    }
    const onWall = k.includes('endpoint') || k.includes('midpoint') || k.includes('wall');
    return { p: r.p, guides: r.guides, label, strong: onWall, onWall };
  };

  const endWallRun = () => {
    draftRef.current = null;
    setUi((u) => ({ ...u, draft: undefined }));
  };

  const wallClick = (p: Vec2, mods: Mods) => {
    const sn = wallToolPoint(p, mods);
    const q = sn.p;
    const chain = draftRef.current;
    if (!chain || !chain.length) {
      draftRef.current = [q];
      setUi((u) => ({ ...u, draft: { from: q, to: q, guides: [], label: sn.label, strong: sn.strong, chain: [q] } }));
      return;
    }
    const last = chain[chain.length - 1];
    if (dist(last, q) < 0.05) return; // the second press of a double click; dblclick ends the run
    const st = store();
    const next = Ops.addWall(st.doc, last, q, { level: dataRef.current.level });
    if (next === st.doc) return; // too short or a duplicate
    st.edit(() => next);
    // a run ends when it lands on another wall (an end or its body), which also closes loops
    if (sn.onWall) {
      endWallRun();
      return;
    }
    draftRef.current = [...chain, q];
    setUi((u) => ({ ...u, draft: { from: q, to: q, guides: [], label: sn.label, strong: sn.strong, chain: draftRef.current! } }));
  };

  const roomClick = (p: Vec2) => {
    const d = dataRef.current;
    const st = store();
    if (!faceKey(st.doc, d.level, d.walls, p)) return;
    const out: Id[] = [];
    const next = Ops.setRoom(st.doc, { seed: p, level: d.level }, { out });
    if (next !== st.doc) st.edit(() => next);
    if (out[0]) st.select([out[0]]);
  };

  /** A finished measurement joins the kept ones. */
  const keepMeasure = (m: { a: Vec2; b: Vec2 }) => {
    measureRef.current = null;
    if (dist(m.a, m.b) > 0.005) measuresRef.current = [...measuresRef.current, { a: m.a, b: m.b }].slice(-24);
    setUi((u) => ({ ...u, measure: undefined, measures: measuresRef.current }));
  };
  const clearMeasures = useCallback(() => {
    measureRef.current = null;
    measuresRef.current = [];
    setUi((u) => ({ ...u, measure: undefined, measures: undefined }));
  }, []);
  /** Esc: drop the measurement in progress, else clear the kept ones. False when there was nothing to drop. */
  const escMeasures = (): boolean => {
    if (measureRef.current) {
      measureRef.current = null;
      setUi((u) => ({ ...u, measure: undefined }));
      return true;
    }
    if (measuresRef.current.length) {
      clearMeasures();
      return true;
    }
    return false;
  };
  const escRef = useRef(escMeasures);
  escRef.current = escMeasures;
  // The studio takes Esc before the plan sees it (ui/keys.ts): it asks here first.
  useEffect(() => {
    const h = () => escRef.current();
    planEscape.add(h);
    return () => void planEscape.delete(h);
  }, []);

  const measurePoint = (p: Vec2, mods: Mods) => {
    const d = dataRef.current;
    if (mods.alt) return p;
    // wall corners, then wall faces, then the 1" grid
    const tol = tolM(9);
    let best: Vec2 | null = null;
    let bd = tol;
    for (const g of d.geoms.values())
      for (const c of g.outline) {
        const dd = dist(c, p);
        if (dd < bd) {
          bd = dd;
          best = c;
        }
      }
    if (best) return best;
    for (const g of d.geoms.values()) {
      for (let i = 0; i < g.outline.length; i++) {
        const a = g.outline[i];
        const b = g.outline[(i + 1) % g.outline.length];
        const ab = sub(b, a);
        const L = Math.hypot(ab.x, ab.y);
        if (L < 1e-6) continue;
        const u = { x: ab.x / L, y: ab.y / L };
        const s = Math.max(0, Math.min(L, dot(sub(p, a), u)));
        const at = add(a, u, s);
        const dd = dist(at, p);
        if (dd < bd) {
          bd = dd;
          best = at;
        }
      }
    }
    return best ?? { x: snapIn(p.x), y: snapIn(p.y) };
  };

  // ---------------------------------------------------------------- touch: two fingers pinch-zoom and pan
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d0: number; s0: number; wx: number; wy: number } | null>(null);
  const touchDown = (e: PointerEvent<SVGSVGElement>): boolean => {
    if (e.pointerType !== 'touch') return false;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.current.size < 2) return false;
    // a second finger: drop what the first one started and pinch instead
    const dr = dragRef.current;
    if (dr && dr.k !== 'pan' && dr.k !== 'marquee' && dr.k !== 'measure') store().cancel();
    dragRef.current = null;
    setDragging(false);
    const [a, b] = [...touches.current.values()];
    const r = svgRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    const mx = (a.x + b.x) / 2 - r.left;
    const my = (a.y + b.y) / 2 - r.top;
    pinch.current = { d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), s0: v.s, wx: (mx - v.tx) / v.s, wy: (my - v.ty) / v.s };
    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* gone */
    }
    return true;
  };
  const pinchMove = (): boolean => {
    const pc = pinch.current;
    if (!pc || touches.current.size < 2) return false;
    const [a, b] = [...touches.current.values()];
    const r = svgRef.current!.getBoundingClientRect();
    const s = Math.max(MIN_S, Math.min(MAX_S, (pc.s0 * Math.hypot(a.x - b.x, a.y - b.y)) / pc.d0));
    const mx = (a.x + b.x) / 2 - r.left;
    const my = (a.y + b.y) / 2 - r.top;
    userView({ s, tx: mx - pc.wx * s, ty: my - pc.wy * s });
    return true;
  };
  const touchUp = (e: PointerEvent<SVGSVGElement>): boolean => {
    if (e.pointerType !== 'touch') return false;
    touches.current.delete(e.pointerId);
    if (pinch.current) {
      if (touches.current.size < 2) pinch.current = null;
      return true;
    }
    return false;
  };

  // ---------------------------------------------------------------- pointer handling
  const startDrag = (dr: Drag, e: PointerEvent<SVGSVGElement>) => {
    dragRef.current = dr;
    setDragging(true);
    if (dr.k !== 'pan' && dr.k !== 'marquee' && useDesign.getState().hover) useDesign.getState().setHover(null);
    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
  };

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    svgRef.current?.focus({ preventScroll: true });
    const st = store();
    const d = dataRef.current;
    const p = toPlan(e.clientX, e.clientY);
    const mods = modsOf(e);
    const v = viewRef.current;
    if (touchDown(e)) return;
    if (e.button === 1 || (e.button === 0 && (spaceRef.current || st.tool === 'pan'))) {
      e.preventDefault();
      startDrag({ k: 'pan', x: e.clientX, y: e.clientY, tx: v.tx, ty: v.ty }, e);
      return;
    }
    if (e.button === 2) {
      if (draftRef.current) endWallRun();
      return;
    }
    if (e.button !== 0) return;

    // handles first
    const hEl = (e.target as Element).closest?.('[data-h]') as SVGElement | null;
    const h = hEl?.getAttribute('data-h');
    if (h && !st.placing && (st.tool === 'select' || h.startsWith('room:'))) {
      const [kind, id, x, y] = h.split(':');
      const base = st.doc;
      if (kind === 'rot') {
        const ids = id === 'group' ? d.items.filter((i) => st.selection.includes(i.id) && !i.locked).map((i) => i.id) : [id];
        const its = base.items.filter((i) => ids.includes(i.id));
        if (!its.length) return;
        const b = boxOf(its.flatMap((i) => itemCorners(i)));
        const center = id === 'group' ? { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 } : its[0].pos;
        startDrag({ k: 'rotate', base, center, ids, a0: Math.atan2(p.y - center.y, p.x - center.x), rot0: id === 'group' ? 0 : its[0].rot }, e);
        return;
      }
      if (kind === 'rs') {
        const it = base.items.find((i) => i.id === id);
        if (!it) return;
        const c = catalogItem(it.type);
        startDrag({ k: 'resize', base, it, hx: Number(x), hy: Number(y), min: c?.min ?? {}, max: c?.max ?? {} }, e);
        return;
      }
      if (kind === 'we') {
        startDrag({ k: 'wallEnd', base, id, end: x === 'b' ? 'b' : 'a' }, e);
        return;
      }
      if (kind === 'ow') {
        startDrag({ k: 'openingEnd', base, id, side: x === '1' ? 1 : -1 }, e);
        return;
      }
      if (kind === 'flip' || kind === 'hinge') {
        const o = base.openings.find((q) => q.id === id);
        if (o) st.edit((doc) => Ops.patchOpening(doc, id, kind === 'flip' ? { swingLeft: !o.swingLeft } : { hinge: o.hinge === 'b' ? 'a' : 'b' }));
        return;
      }
      if (kind === 'room' && st.tool === 'select' && base.rooms.some((q) => q.id === id)) {
        if (mods.shift) st.select([id], true);
        else if (!st.selection.includes(id)) st.select([id]);
        startDrag({ k: 'room', sx: e.clientX, sy: e.clientY, base, id, start: p, moved: false }, e);
        return;
      }
    }

    if (st.placing) {
      placeAt(p, mods);
      return;
    }
    switch (st.tool) {
      case 'wall':
        wallClick(p, mods);
        return;
      case 'door':
      case 'window':
        placeOpeningAt(p, st.tool);
        return;
      case 'room':
        roomClick(p);
        return;
      case 'measure': {
        const q = measurePoint(p, mods);
        const m = measureRef.current;
        if (m && !m.done) {
          keepMeasure({ a: m.a, b: q });
          return;
        }
        measureRef.current = { a: q, b: q, done: false };
        setUi((u) => ({ ...u, measure: measureRef.current! }));
        startDrag({ k: 'measure', start: q, sx: e.clientX, sy: e.clientY }, e);
        return;
      }
    }

    // select tool
    const hit = hitTest(p, d.items, d.walls, d.openings, tolM(7));
    const base = st.doc;
    if (hit) {
      const id = hit.id;
      const had = st.selection.includes(id);
      if (mods.shift || mods.meta) {
        if (!had) st.select([id], true);
      } else if (!had) st.select([id]);
      const toggle = (mods.shift || mods.meta) && had ? id : null;
      if (hit.kind === 'item') {
        // the whole selection moves (items, and any walls/openings/rooms in it); the grabbed item leads the snapping
        const ids = [...store().selection];
        const sel = new Set(ids);
        const moving = d.items.filter((i) => sel.has(i.id));
        const lead = moving.find((i) => i.id === id) ?? null;
        const box = boxOf(moving.flatMap((i) => itemCorners(i)));
        startDrag({ k: 'move', sx: e.clientX, sy: e.clientY, base, start: p, ids, lead, box, moved: false, toggle }, e);
      } else if (hit.kind === 'wall') {
        startDrag({ k: 'wall', sx: e.clientX, sy: e.clientY, base, id, start: p, moved: false, toggle }, e);
      } else {
        const o = d.openings.find((q) => q.id === id)!;
        const w = d.wallMap.get(o.wallId)!;
        const f = wallFrame(w);
        startDrag({ k: 'opening', sx: e.clientX, sy: e.clientY, base, id, grab: o.t - dot(sub(p, w.a), f.u), moved: false, toggle }, e);
      }
      return;
    }
    if (e.pointerType === 'touch') {
      startDrag({ k: 'pan', x: e.clientX, y: e.clientY, tx: v.tx, ty: v.ty, tap: { additive: false } }, e);
      return;
    }
    startDrag({ k: 'marquee', sx: e.clientX, sy: e.clientY, start: p, additive: mods.shift || mods.meta, sel0: st.selection, moved: false }, e);
  };

  const idleMove = (p: Vec2, mods: Mods) => {
    const st = store();
    const d = dataRef.current;
    if (st.placing) {
      const kind = openingKindOf(st.placing);
      if (kind) {
        const g = ghostOpening(p, kind, st.placing);
        setUi((u) => (g || u.opGhost || u.ghost ? { ...u, opGhost: g, ghost: undefined } : u));
        return;
      }
      const g = ghostItem(st.placing, p, mods.alt);
      setUi((u) => ({ ...u, ghost: g.item, guides: g.guides, opGhost: undefined }));
      return;
    }
    switch (st.tool) {
      case 'wall': {
        const sn = wallToolPoint(p, mods);
        const chain = draftRef.current;
        setUi((u) => ({ ...u, draft: { from: chain?.length ? chain[chain.length - 1] : null, to: sn.p, guides: sn.guides, label: sn.label, strong: sn.strong, chain: chain ?? [] } }));
        return;
      }
      case 'door':
      case 'window': {
        const g = ghostOpening(p, st.tool);
        setUi((u) => (g || u.opGhost ? { ...u, opGhost: g } : u));
        return;
      }
      case 'measure': {
        const m = measureRef.current;
        if (m && !m.done) {
          measureRef.current = { ...m, b: measurePoint(p, mods) };
          setUi((u) => ({ ...u, measure: measureRef.current! }));
        }
        return;
      }
      case 'select': {
        if (mods.handle) {
          if (st.hover) st.setHover(null);
          return;
        }
        const hit = hitTest(p, d.items, d.walls, d.openings, tolM(7));
        const id = hit?.id ?? roomAtPoint(st.doc, d.level, d.walls, p)?.id ?? null;
        if (id !== st.hover) st.setHover(id);
        return;
      }
    }
  };

  const handleMove = (cx: number, cy: number, mods: Mods) => {
    lastPtr.current = { x: cx, y: cy, mods };
    if (pinchMove()) return;
    const p = toPlan(cx, cy);
    const dr = dragRef.current;
    if (!dr) {
      idleMove(p, mods);
      return;
    }
    const st = store();
    const d = dataRef.current;
    const v = viewRef.current;
    const tol = tolM();
    const far = (sx: number, sy: number) => Math.hypot(cx - sx, cy - sy) >= 3;
    switch (dr.k) {
      case 'pan':
        userView({ ...v, tx: dr.tx + (cx - dr.x), ty: dr.ty + (cy - dr.y) });
        return;
      case 'move': {
        if (!dr.moved && !far(dr.sx, dr.sy)) return;
        dr.moved = true;
        let delta = sub(p, dr.start);
        let guides: Guide[] = [];
        if (!mods.alt && dr.lead) {
          const r = G.snapItem(dr.base, dr.lead, add(dr.lead.pos, delta), { level: d.level, tol, grid: M_PER_IN, exclude: dr.ids });
          delta = sub(r.p, dr.lead.pos);
          guides = r.guides;
        }
        // Pieces stop at the inside face of the outer walls; Alt lets them through (and skips snapping).
        st.edit(() => Ops.moveItems(dr.base, dr.ids, delta, { free: mods.alt }), { transient: true });
        const moved = { x0: dr.box.x0 + delta.x, y0: dr.box.y0 + delta.y, x1: dr.box.x1 + delta.x, y1: dr.box.y1 + delta.y };
        setUi((u) => ({ ...u, guides, gaps: Number.isFinite(moved.x0) ? wallGaps(moved, d.walls) : undefined }));
        return;
      }
      case 'rotate': {
        const a = Math.atan2(p.y - dr.center.y, p.x - dr.center.x);
        const target = dr.rot0 + (a - dr.a0);
        const snapped = mods.shift ? target : G.snapAngle(target, 15);
        const delta = snapped - dr.rot0;
        st.edit(() => Ops.rotateItems(dr.base, dr.ids, delta, { pivot: dr.center }), { transient: true });
        const deg = ((((snapped * 180) / Math.PI) % 360) + 360) % 360;
        setUi((u) => ({ ...u, angle: { at: p, deg } }));
        return;
      }
      case 'resize': {
        // the dragged edge follows the pointer, the opposite edge stays (Alt: about the centre, Shift: keep proportions)
        const it = dr.it;
        const l = toLocal(it, p);
        const snapSz = (n: number) => (mods.alt ? n : snapIn(n));
        let w = it.size.w;
        let dd = it.size.d;
        if (dr.hx) w = snapSz(mods.alt ? Math.abs(l.x) * 2 : (l.x + (dr.hx * it.size.w) / 2) * dr.hx);
        if (dr.hy) dd = snapSz(mods.alt ? Math.abs(l.y) * 2 : (l.y + (dr.hy * it.size.d) / 2) * dr.hy);
        if (mods.shift && dr.hx && dr.hy) {
          const k = Math.max(w / it.size.w, dd / it.size.d);
          w = it.size.w * k;
          dd = it.size.d * k;
        }
        const handle = mods.alt ? undefined : { x: dr.hx as -1 | 0 | 1, y: dr.hy as -1 | 0 | 1 };
        st.edit(() => Ops.resizeItem(dr.base, it.id, { w: Math.max(0.05, w), d: Math.max(0.05, dd) }, { handle, min: dr.min, max: dr.max }), { transient: true });
        return;
      }
      case 'wall': {
        if (!dr.moved && !far(dr.sx, dr.sy)) return;
        dr.moved = true;
        const w0 = dr.base.walls.find((w) => w.id === dr.id);
        if (!w0) return;
        const f = wallFrame(w0);
        let off = dot(sub(p, dr.start), f.n);
        const guides: Guide[] = [];
        if (!mods.alt) {
          off = snapIn(off);
          // line up with a parallel wall's centre line
          let best: { c: number; w: Wall } | null = null;
          for (const o of dr.base.walls) {
            if (o.id === w0.id || o.level !== w0.level) continue;
            if (Math.abs(cross(f.u, wallFrame(o).u)) > 0.02) continue;
            const c = dot(sub(o.a, w0.a), f.n);
            if (Math.abs(c - off) <= tol && (!best || Math.abs(c - off) < Math.abs(best.c - off))) best = { c, w: o };
          }
          if (best) {
            off = best.c;
            guides.push({ a: best.w.a, b: add(w0.b, f.n, off), kind: 'align' }, { a: best.w.b, b: add(w0.a, f.n, off), kind: 'align' });
          }
        }
        const next = Ops.moveWall(dr.base, dr.id, mul(f.n, off));
        st.edit(() => next, { transient: true });
        const moved = next.walls.find((w) => w.id === dr.id) ?? w0;
        const fm = wallFrame(moved);
        const others = next.walls.filter((w) => w.level === moved.level && w.id !== moved.id && Math.abs(cross(fm.u, wallFrame(w).u)) < 0.02);
        const bx = boxOf([add(moved.a, fm.n, fm.h), add(moved.a, fm.n, -fm.h), add(moved.b, fm.n, fm.h), add(moved.b, fm.n, -fm.h)]);
        setUi((u) => ({ ...u, guides, gaps: wallGaps(bx, others) }));
        return;
      }
      case 'wallEnd': {
        const w0 = dr.base.walls.find((w) => w.id === dr.id);
        if (!w0) return;
        const fixed = dr.end === 'a' ? w0.b : w0.a;
        const joined = G.wallNeighbours(dr.base.walls, dr.id)[dr.end].map((e) => e.wallId);
        const r = mods.alt
          ? { p, guides: [] as Guide[] }
          : G.snapPoint(dr.base, p, { level: w0.level, tol: tolM(10), grid: wallGrid(), from: fixed, angleStep: mods.shift ? 0 : 15, exclude: [dr.id, ...joined], items: false });
        st.edit(() => Ops.moveWallEndpoint(dr.base, dr.id, dr.end, r.p), { transient: true });
        setUi((u) => ({ ...u, guides: r.guides }));
        return;
      }
      case 'opening': {
        if (!dr.moved && !far(dr.sx, dr.sy)) return;
        dr.moved = true;
        const o = dr.base.openings.find((q) => q.id === dr.id);
        const w0 = o && dr.base.walls.find((w) => w.id === o.wallId);
        if (!o || !w0) return;
        const f0 = wallFrame(w0);
        // aim the centre where the grabbed point would be, on the inch along this wall; it may hop to a nearer wall
        let target = add(p, f0.u, dr.grab);
        if (!mods.alt) {
          const t = dot(sub(target, w0.a), f0.u);
          target = add(target, f0.u, snapIn(t) - t);
        }
        st.edit(() => Ops.moveOpening(dr.base, dr.id, target, { reach: Math.max(0.3, tolM(24)) }), { transient: true });
        return;
      }
      case 'openingEnd': {
        const o = dr.base.openings.find((q) => q.id === dr.id);
        const w0 = o && dr.base.walls.find((w) => w.id === o.wallId);
        if (!o || !w0) return;
        const f0 = wallFrame(w0);
        const s = dot(sub(p, w0.a), f0.u);
        const fixed = o.t - (dr.side * o.width) / 2;
        let width = Math.abs(s - fixed);
        if (!mods.alt) width = snapIn(width);
        width = Math.max(Ops.MIN_OPENING, width);
        st.edit(() => Ops.patchOpening(dr.base, dr.id, { width, t: fixed + (dr.side * width) / 2 }), { transient: true });
        return;
      }
      case 'room': {
        if (!dr.moved && !far(dr.sx, dr.sy)) return;
        dr.moved = true;
        st.edit(() => {
          const moved = Ops.moveItems(dr.base, [dr.id], sub(p, dr.start));
          return { ...moved, rooms: moved.rooms.map((r) => (r.id === dr.id ? { ...r, labelPinned: true } : r)) };
        }, { transient: true });
        return;
      }
      case 'marquee': {
        if (!dr.moved && !far(dr.sx, dr.sy)) return;
        dr.moved = true;
        const box = { x0: Math.min(dr.start.x, p.x), y0: Math.min(dr.start.y, p.y), x1: Math.max(dr.start.x, p.x), y1: Math.max(dr.start.y, p.y) };
        const crossing = p.x < dr.start.x;
        const ids: Id[] = [];
        for (const it of d.items) if (inMarquee(box, itemCorners(it), crossing)) ids.push(it.id);
        for (const g of d.geoms.values()) if (inMarquee(box, g.outline, crossing)) ids.push(g.wall.id);
        for (const o of d.openings) {
          const w = d.wallMap.get(o.wallId);
          if (!w) continue;
          const f = wallFrame(w);
          if (inMarquee(box, [add(w.a, f.u, o.t - o.width / 2), add(w.a, f.u, o.t + o.width / 2)], crossing)) ids.push(o.id);
        }
        const next = dr.additive ? [...new Set([...dr.sel0, ...ids])] : ids;
        const cur = st.selection;
        if (next.length !== cur.length || next.some((x, i) => x !== cur[i])) st.select(next);
        setUi((u) => ({ ...u, marquee: { box, crossing } }));
        return;
      }
      case 'measure': {
        const q = measurePoint(p, mods);
        measureRef.current = { a: dr.start, b: q, done: false };
        setUi((u) => ({ ...u, measure: measureRef.current! }));
        return;
      }
    }
  };

  // batch pointer moves to one per frame
  const raf = useRef(0);
  const pending = useRef<{ x: number; y: number; mods: Mods } | null>(null);
  const handleMoveRef = useRef(handleMove);
  handleMoveRef.current = handleMove;
  const flushMove = () => {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
    const m = pending.current;
    pending.current = null;
    if (m) handleMoveRef.current(m.x, m.y, m.mods);
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const handle = !!(e.target as Element).closest?.('[data-h]');
    pending.current = { x: e.clientX, y: e.clientY, mods: { ...modsOf(e), handle } };
    if (!raf.current) raf.current = requestAnimationFrame(flushMove);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const finishDrag = (e: PointerEvent<SVGSVGElement>, cancelled = false) => {
    if (touchUp(e)) return;
    flushMove();
    const dr = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    try {
      svgRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* not captured */
    }
    if (!dr) return;
    const st = store();
    setUi((u) => ({ ...u, guides: undefined, gaps: undefined, angle: undefined, marquee: undefined }));
    if (cancelled) {
      st.cancel();
      return;
    }
    const pickRoom = (additive: boolean) => {
      // a plain click on the floor picks the room there; outside the walls it clears the selection
      const d = dataRef.current;
      const r = roomAtPoint(st.doc, d.level, d.walls, toPlan(e.clientX, e.clientY));
      if (r) st.select([r.id], additive);
      else if (!additive) st.select([]);
    };
    switch (dr.k) {
      case 'pan':
        if (dr.tap && Math.hypot(e.clientX - dr.x, e.clientY - dr.y) < 6) pickRoom(dr.tap.additive);
        return;
      case 'move':
      case 'wall':
      case 'opening':
        if (dr.moved) st.commit();
        else if (dr.toggle) st.toggleSelect(dr.toggle);
        return;
      case 'room':
        if (dr.moved) st.commit();
        return;
      case 'rotate':
      case 'resize':
      case 'wallEnd':
      case 'openingEnd':
        st.commit();
        return;
      case 'marquee':
        if (!dr.moved) pickRoom(dr.additive);
        return;
      case 'measure': {
        const m = measureRef.current;
        if (m && dist(m.a, m.b) > 0.02 && Math.hypot(e.clientX - dr.sx, e.clientY - dr.sy) > 4) keepMeasure(m);
        return;
      }
    }
  };

  // ---------------------------------------------------------------- keys
  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (typing(e.target)) return;
    const st = store();
    const d = dataRef.current;
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === 'Escape') {
      if (dragRef.current) {
        const dr = dragRef.current;
        dragRef.current = null;
        setDragging(false);
        if (dr.k !== 'pan' && dr.k !== 'marquee' && dr.k !== 'measure') st.cancel();
        if (dr.k === 'marquee') st.select(dr.sel0);
        setUi((u) => ({ ...u, guides: undefined, gaps: undefined, angle: undefined, marquee: undefined }));
      } else if (draftRef.current) endWallRun();
      else if (st.placing) st.setPlacing(null);
      else if (escMeasures()) {
        /* dropped the measurement in progress, or cleared the kept ones */
      } else if (st.tool !== 'select') st.setTool('select');
      else st.select([]);
      handled();
      return;
    }
    if (e.key === 'Enter' && draftRef.current) {
      endWallRun();
      handled();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (!st.selection.length) return;
      const ids = st.selection;
      st.edit((doc) => Ops.deleteIds(doc, ids));
      st.select([]);
      handled();
      return;
    }
    if (e.key.startsWith('Arrow')) {
      const ids = st.selection;
      if (!ids.length) return;
      const step = e.shiftKey ? FT : M_PER_IN;
      const dv = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } }[e.key];
      if (!dv) return;
      st.edit((doc) => Ops.moveItems(doc, ids, dv));
      handled();
      return;
    }
    if (e.key === 'f' || e.key === 'F') {
      const b = st.selection.length ? idsBox(st.selection) : null;
      if (b) {
        autoFit.current = false;
        fitBox(b, 120);
      } else fitAll();
      handled();
      return;
    }
    if (e.key === 'x' || e.key === 'X') {
      const ids = d.openings.filter((o) => st.selection.includes(o.id) && o.kind !== 'window').map((o) => o.id);
      if (!ids.length) return;
      st.edit((doc) =>
        ids.reduce((acc, id) => {
          const o = acc.openings.find((q) => q.id === id)!;
          return Ops.patchOpening(acc, id, e.shiftKey ? { hinge: o.hinge === 'b' ? 'a' : 'b' } : { swingLeft: !o.swingLeft });
        }, doc),
      );
      handled();
    }
  };

  // ---------------------------------------------------------------- render
  const { s, tx, ty } = view;
  const vis = useMemo(() => ({ x0: -tx / s, y0: -ty / s, x1: (size.w - tx) / s, y1: (size.h - ty) / s }), [s, tx, ty, size.w, size.h]);
  const cursor = dragging && dragRef.current?.k === 'pan' ? 'grabbing' : panReady || tool === 'pan' ? 'grab' : placing || tool === 'wall' || tool === 'measure' || tool === 'door' || tool === 'window' || tool === 'room' ? 'crosshair' : 'default';

  return (
    <div ref={wrapRef} className={className} style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: look.paper, ...style }}>
      <svg
        ref={svgRef}
        width={size.w || '100%'}
        height={size.h || '100%'}
        tabIndex={0}
        role="application"
        aria-label="Floor plan editor"
        style={{ display: 'block', outline: 'none', touchAction: 'none', userSelect: 'none', cursor }}
        fontFamily={FONT}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finishDrag(e)}
        onPointerCancel={(e) => finishDrag(e, true)}
        onPointerEnter={() => (insideRef.current = true)}
        onPointerLeave={() => {
          insideRef.current = false;
          if (!dragRef.current) {
            if (store().hover) store().setHover(null);
            setUi((u) => (u.ghost || u.opGhost || u.guides ? { ...u, ghost: undefined, opGhost: undefined, guides: undefined } : u));
          }
        }}
        onDoubleClick={() => {
          if (draftRef.current) endWallRun();
        }}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={onKeyDown}
      >
        <Defs uid={uid} s={s} look={look} />
        <FloorHatchDefs ids={floorList} s={s} look={look} uid={uid} />
        <rect data-paper="" x={0} y={0} width={size.w} height={size.h} fill={look.paper} />
        <g transform={`translate(${tx} ${ty}) scale(${s})`} opacity={framed ? 1 : 0}>
          <GridLayer vis={vis} s={s} look={look} />
          <RoomFills rooms={roomInfo} floors={floors} doc={doc} look={look} uid={uid} />
          <OpeningFloors rooms={roomInfo} walls={wallMap} openings={openings} floors={floors} doc={doc} look={look} uid={uid} />
          <GhostWalls geoms={lowerGeoms} look={look} />
          <ItemsLayer items={items} look={look} uid={uid} />
          <WallsLayer geoms={geoms} edges={wallData.edges} uid={uid} look={look} />
          <OpeningsLayer walls={wallMap} openings={openings} outSide={outSide} look={look} />
          <DimsLayer chains={chains} s={s} look={look} />
          <RoomLabels rooms={labelRooms} s={s} look={look} />
          <Overlay
            s={s}
            look={look}
            items={items}
            walls={walls}
            wallMap={wallMap}
            geoms={geoms}
            openings={openings}
            outSide={outSide}
            rooms={roomInfo}
            selection={selection}
            hover={hover}
            ui={ui}
            dragging={dragging}
          />
        </g>
        <PlanChrome w={size.w} h={size.h} s={s} ink={look.ink} paper={look.paper} level={level} stories={doc.footprint.stories} />
      </svg>
      {!!ui.measures?.length && (
        <div data-export="skip" style={{ position: 'absolute', left: '50%', top: 12, transform: 'translateX(-50%)', zIndex: 2 }}>
          <button type="button" onClick={clearMeasures} data-measures={ui.measures.length} title="Clear the measurements (Esc)" style={chip}>
            <span style={{ width: 8, height: 8, borderRadius: 4, background: look.guide }} aria-hidden />
            {ui.measures.length === 1 ? '1 measurement' : `${ui.measures.length} measurements`}
            <span style={{ color: '#2b3a9e' }}>Clear</span>
          </button>
        </div>
      )}
      {controls && (
        <div data-export="skip" data-zoom-controls="" style={{ position: 'absolute', right: 12, bottom: 12, display: 'flex', gap: 2, padding: 3, borderRadius: 12, background: 'rgba(255,255,255,0.86)', backdropFilter: 'blur(8px)', boxShadow: '0 4px 14px -6px rgba(15,23,42,0.35), 0 0 0 1px rgba(15,23,42,0.08)', fontFamily: FONT }}>
          <ZoomButton label="Zoom out" onClick={() => zoomAt(size.w / 2, size.h / 2, 1 / 1.25)}>−</ZoomButton>
          <button type="button" title="Fit drawing (F)" onClick={fitAll} style={zoomBtn(56)}>
            {Math.round((s / 50) * 100)}%
          </button>
          <ZoomButton label="Zoom in" onClick={() => zoomAt(size.w / 2, size.h / 2, 1.25)}>+</ZoomButton>
        </div>
      )}
    </div>
  );
}

const chip: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 8,
  height: 30,
  padding: '0 12px',
  borderRadius: 999,
  border: 0,
  background: 'rgba(255,255,255,0.92)',
  boxShadow: '0 4px 14px -6px rgba(15,23,42,0.35), 0 0 0 1px rgba(15,23,42,0.08)',
  font: `600 12px ${FONT}`,
  color: '#334155',
  cursor: 'pointer',
};

const zoomBtn = (w: number): CSSProperties => ({
  width: w,
  height: 30,
  border: 0,
  borderRadius: 9,
  background: 'transparent',
  color: '#334155',
  fontSize: w > 40 ? 12 : 17,
  fontWeight: 600,
  cursor: 'pointer',
  fontVariantNumeric: 'tabular-nums',
});

function ZoomButton({ label, onClick, children }: { label: string; onClick: () => void; children: string }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} style={zoomBtn(30)}>
      {children}
    </button>
  );
}

const NICE_FT = [1, 2, 4, 5, 8, 10, 16, 20, 25, 40, 50, 80, 100];

/** North arrow, scale bar (feet) and the sheet title, in screen space. */
function PlanChrome({ w, h, s, ink, paper, level, stories }: { w: number; h: number; s: number; ink: string; paper: string; level: number; stories: number }) {
  if (!w || !h) return null;
  const ftPx = FT * s;
  const L = NICE_FT.find((n) => n * ftPx >= 90) ?? 100;
  const len = L * ftPx;
  const parts = L % 4 === 0 ? 4 : L % 5 === 0 ? 5 : 2;
  const x0 = 22;
  const y0 = h - 30;
  const title = stories > 1 ? (level === 0 ? 'GROUND FLOOR PLAN' : level === 1 ? (stories === 1.5 ? 'LOFT PLAN' : 'SECOND FLOOR PLAN') : `LEVEL ${level + 1} PLAN`) : 'FLOOR PLAN';
  return (
    <g pointerEvents="none" fontFamily={FONT}>
      {/* paper behind the sheet marks so the drawing never runs through them */}
      <rect x={12} y={14} width={title.length * 9.2 + 22} height={32} rx={6} fill={paper} fillOpacity={0.88} />
      <rect x={10} y={y0 - 24} width={len + 66} height={40} rx={6} fill={paper} fillOpacity={0.88} />
      <text x={22} y={30} fontSize={11} fontWeight={700} letterSpacing="0.18em" fill={ink}>
        {title}
      </text>
      <line x1={22} y1={37} x2={58} y2={37} stroke={ink} strokeWidth={1.5} />
      <g transform={`translate(${x0} ${y0})`}>
        {Array.from({ length: parts }, (_, i) => (
          <rect key={i} x={(i * len) / parts} y={0} width={len / parts} height={5} fill={i % 2 ? paper : ink} stroke={ink} strokeWidth={1} />
        ))}
        <text x={0} y={-6} fontSize={9.5} fill={ink} textAnchor="middle">
          0
        </text>
        <text x={len} y={-6} fontSize={9.5} fill={ink} textAnchor="middle">
          {`${L}'`}
        </text>
      </g>
      <g transform={`translate(${x0 + len + 30} ${y0 - 4})`}>
        <circle r={12} fill={paper} stroke={ink} strokeWidth={1} />
        <path d="M0 -10 L5 6 L0 3 Z" fill={ink} />
        <path d="M0 -10 L-5 6 L0 3 Z" fill={paper} stroke={ink} strokeWidth={0.8} />
        <text y={-15} fontSize={9} fontWeight={700} textAnchor="middle" fill={ink}>
          N
        </text>
      </g>
    </g>
  );
}

export default PlanView;
