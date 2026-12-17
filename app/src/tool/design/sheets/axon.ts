// Drawing sheets: a vector axonometric cut-away of one level, for sheet A4 when the 3D view has no picture to give.
// True isometric from the front-left (the viewer stands at -x, +y, above): plan x runs up to the right, plan y down
// to the right, z straight up, all at full length. Walls are cut at `cut` metres; items are boxes with their catalog
// plan symbol on the top face; items with `lift` float above with dashed leaders, like the blueprint 3D look.
// Hidden lines by painter's order: walls are cut into short chunks so the order holds. Pure: no DOM.
import type { DesignDoc, Item, Vec2 } from '../model';
import { boundaryEdges, clipWallStrip, itemCorners, pointInPoly, wallSolids, type Poly } from '../geometry';

export const C30 = Math.cos(Math.PI / 6);
/** Plan point + height → drawing (metres, y down). */
export const iso = (x: number, y: number, z: number): Vec2 => ({ x: (x + y) * C30, y: (y - x) * 0.5 - z });
/** Bigger = farther from the viewer. */
export const isoDepth = (x: number, y: number, z: number) => x - y - z;

export type AxonFill = 'paper' | 'ink' | 'glass' | 'floor' | 'none';
export interface AxonPoly {
  pts: Vec2[];
  fill: AxonFill;
  /** Stroke these edges only (index i = pts[i] → pts[i+1]); undefined = all. */
  edges?: boolean[];
  /** Lines drawn over the fill (in drawing metres): pairs of points. */
  lines?: [Vec2, Vec2][];
  dash?: boolean;
  weight?: 'heavy' | 'line' | 'thin';
}
export interface AxonThing {
  depth: number;
  polys: AxonPoly[];
  /** Item whose plan symbol goes on the top face, with the affine map item-local → drawing. */
  symbol?: { item: Item; matrix: [number, number, number, number, number, number] };
  kind: 'floor' | 'wall' | 'item' | 'lifted' | 'leader';
  id?: string;
}
export interface AxonCallout { id: string; text: string; at: Vec2; top: Vec2 }
export interface AxonScene {
  things: AxonThing[];
  callouts: AxonCallout[];
  bounds: { x0: number; y0: number; x1: number; y1: number };
}

export interface AxonOpts {
  level?: number;
  /** Wall cut height above the floor, metres (default 1.2). */
  cut?: number;
  /** How high lifted items float, metres (default 1.9). */
  lift?: number;
  chunk?: number;
  /** Cut height of the outside walls facing the viewer (default 0.45). */
  nearCut?: number;
  /** Catalog mount per type ('ceiling' items are left out unless lifted). */
  mountOf?: (type: string) => string | undefined;
  nameOf?: (type: string) => string;
}

const key = (p: Vec2) => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)}`;

function orient(poly: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s;
}

/** Side faces seen from the viewer: outward normal n is visible when n · (-1, +1) > 0. */
const facesViewer = (n: Vec2) => -n.x + n.y > 1e-6;

interface Block { poly: Poly; z0: number; z1: number; top: AxonFill; id?: string }

/**
 * Faces of a set of prisms that share a top height group: tops stroked only on the outline of their union, sides
 * only where they are the outline, verticals only at real corners.
 */
function blocksToThings(blocks: Block[], kind: AxonThing['kind']): AxonThing[] {
  const things: AxonThing[] = blocks.map((b) => {
    const c = b.poly.reduce((s, p) => ({ x: s.x + p.x / b.poly.length, y: s.y + p.y / b.poly.length }), { x: 0, y: 0 });
    return { depth: isoDepth(c.x, c.y, (b.z0 + b.z1) / 2), polys: [], kind, id: b.id };
  });
  // Group by (z0, z1) so joints between chunks of the same height cancel.
  const groups = new Map<string, number[]>();
  blocks.forEach((b, i) => {
    const k = `${b.z0.toFixed(3)}|${b.z1.toFixed(3)}`;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  });
  for (const idx of groups.values()) {
    const polys = idx.map((i) => blocks[i].poly);
    const segs = boundaryEdges(polys, 1e-4);
    // Endpoint → directions of the boundary segments there (for corner tests).
    const at = new Map<string, Vec2[]>();
    for (const [a, b] of segs) {
      const d = { x: b.x - a.x, y: b.y - a.y };
      const l = Math.hypot(d.x, d.y) || 1;
      const u = { x: d.x / l, y: d.y / l };
      at.set(key(a), [...(at.get(key(a)) ?? []), u]);
      at.set(key(b), [...(at.get(key(b)) ?? []), { x: -u.x, y: -u.y }]);
    }
    const corner = (p: Vec2, u: Vec2) => {
      // u = direction of this segment away from p; a joint is a collinear continuation (direction -u) at p.
      const ds = at.get(key(p)) ?? [];
      return !ds.some((d) => Math.abs(d.x + u.x) < 1e-3 && Math.abs(d.y + u.y) < 1e-3);
    };
    for (const i of idx) {
      const b = blocks[i];
      const th = things[i];
      // Tops: whole poly filled, stroke only the boundary edges.
      const top = b.poly.map((p) => iso(p.x, p.y, b.z1));
      const sides: AxonPoly[] = [];
      const outline: [Vec2, Vec2][] = [];
      for (const [s0, s1] of segs) {
        // The segment belongs to this block if its midpoint lies on one of the block's edges.
        const m = { x: (s0.x + s1.x) / 2, y: (s0.y + s1.y) / 2 };
        if (!onPolyEdge(m, b.poly)) continue;
        const d = { x: s1.x - s0.x, y: s1.y - s0.y };
        const l = Math.hypot(d.x, d.y);
        if (l < 1e-6) continue;
        outline.push([iso(s0.x, s0.y, b.z1), iso(s1.x, s1.y, b.z1)]);
        let n = { x: d.y / l, y: -d.x / l };
        const probe = { x: m.x + n.x * 1e-3, y: m.y + n.y * 1e-3 };
        if (pointInPoly(probe, b.poly)) n = { x: -n.x, y: -n.y };
        if (!facesViewer(n)) continue;
        const u = { x: d.x / l, y: d.y / l };
        const quad = [iso(s0.x, s0.y, b.z0), iso(s1.x, s1.y, b.z0), iso(s1.x, s1.y, b.z1), iso(s0.x, s0.y, b.z1)];
        sides.push({ pts: quad, fill: 'paper', edges: [true, corner(s1, { x: -u.x, y: -u.y }), true, corner(s0, u)] });
      }
      th.polys.push(...sides, { pts: top, fill: b.top, edges: top.map(() => false), lines: outline, weight: 'line' });
    }
  }
  return things;
}

function onPolyEdge(p: Vec2, poly: Vec2[], eps = 1e-4): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if (distSeg(p, a, b) < eps) return true;
  }
  return false;
}
function distSeg(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L2 = dx * dx + dy * dy;
  const u = L2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
  return Math.hypot(p.x - (a.x + dx * u), p.y - (a.y + dy * u));
}

/** A single prism (an item box): visible sides then the top. */
function prism(poly: Vec2[], z0: number, z1: number, fill: AxonFill, dash = false): AxonPoly[] {
  const out: AxonPoly[] = [];
  const ccw = orient(poly) > 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const d = { x: b.x - a.x, y: b.y - a.y };
    const l = Math.hypot(d.x, d.y) || 1;
    // Outward normal: right of a→b for a ccw (y-down screen: positive orient) polygon.
    const n = ccw ? { x: d.y / l, y: -d.x / l } : { x: -d.y / l, y: d.x / l };
    if (z1 - z0 < 1e-3 || !facesViewer(n)) continue;
    out.push({ pts: [iso(a.x, a.y, z0), iso(b.x, b.y, z0), iso(b.x, b.y, z1), iso(a.x, a.y, z1)], fill, dash });
  }
  out.push({ pts: poly.map((p) => iso(p.x, p.y, z1)), fill, dash });
  return out;
}

/** Affine map item-local (x, y) at height z → drawing. */
export function itemMatrix(it: Pick<Item, 'pos' | 'rot'>, z: number): [number, number, number, number, number, number] {
  const c = Math.cos(it.rot), s = Math.sin(it.rot);
  // plan = pos + (c lx - s ly, s lx + c ly); drawing x = C30 (px + py), y = (py - px) / 2 - z
  return [C30 * (c + s), 0.5 * (s - c), C30 * (c - s), 0.5 * (c + s), C30 * (it.pos.x + it.pos.y), 0.5 * (it.pos.y - it.pos.x) - z];
}

export function axonScene(doc: DesignDoc, opts: AxonOpts = {}): AxonScene {
  const level = opts.level ?? 0;
  const cut = opts.cut ?? 1.2;
  const liftH = opts.lift ?? 1.9;
  const chunk = opts.chunk ?? 0.5;
  const nearCut = opts.nearCut ?? 0.45;
  const things: AxonThing[] = [];
  const { w, d } = doc.footprint;

  // Floor slab under the level.
  const slab: Vec2[] = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }];
  things.push({ depth: Infinity, kind: 'floor', polys: prism(slab, -0.25, 0, 'paper') });

  // Walls: pieces around openings, clipped to the cut, chunked along the wall.
  const blocks: Block[] = [];
  const glass: AxonThing[] = [];
  const mid0 = { x: w / 2, y: d / 2 };
  for (const sol of wallSolids(doc, level)) {
    const wall = sol.wall;
    const L = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    // Outside walls that face the viewer are cut low so the rooms show (the classic cut-away).
    let wcut = cut;
    if (wall.kind === 'exterior' && L > 1e-6) {
      const m = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 };
      let n = { x: (wall.b.y - wall.a.y) / L, y: -(wall.b.x - wall.a.x) / L };
      if (n.x * (m.x - mid0.x) + n.y * (m.y - mid0.y) < 0) n = { x: -n.x, y: -n.y };
      if (facesViewer(n)) wcut = Math.min(cut, nearCut);
    }
    for (const pc of sol.pieces) {
      const z0 = pc.z0, z1 = Math.min(pc.z1, wcut);
      if (z1 - z0 < 1e-3) continue;
      const t0 = pc.t0, t1 = pc.t1;
      const n = Math.max(1, Math.ceil((t1 - t0) / chunk));
      for (let k = 0; k < n; k++) {
        const a = k === 0 ? (pc.t0 <= 1e-6 ? null : t0) : t0 + ((t1 - t0) * k) / n;
        const b = k === n - 1 ? (pc.t1 >= L - 1e-6 ? null : t1) : t0 + ((t1 - t0) * (k + 1)) / n;
        const poly = clipWallStrip(wall, pc.poly, a, b);
        if (poly.length >= 3) blocks.push({ poly, z0, z1, top: z1 >= wcut - 1e-6 ? 'ink' : 'paper', id: wall.id });
      }
    }
    // Glass in windows the cut passes through.
    for (const o of doc.openings) {
      if (o.wallId !== wall.id || o.kind !== 'window') continue;
      const z0 = o.sill, z1 = Math.min(o.sill + o.height, wcut);
      if (z1 - z0 < 0.02) continue;
      const ux = (wall.b.x - wall.a.x) / L, uy = (wall.b.y - wall.a.y) / L;
      const p0 = { x: wall.a.x + ux * (o.t - o.width / 2), y: wall.a.y + uy * (o.t - o.width / 2) };
      const p1 = { x: wall.a.x + ux * (o.t + o.width / 2), y: wall.a.y + uy * (o.t + o.width / 2) };
      const nx = -uy * 0.015, ny = ux * 0.015;
      const poly = [{ x: p0.x - nx, y: p0.y - ny }, { x: p1.x - nx, y: p1.y - ny }, { x: p1.x + nx, y: p1.y + ny }, { x: p0.x + nx, y: p0.y + ny }];
      const m = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
      glass.push({ depth: isoDepth(m.x, m.y, (z0 + z1) / 2), kind: 'wall', polys: prism(poly, z0, z1, 'glass'), id: o.id });
    }
  }
  things.push(...blocksToThings(blocks, 'wall'), ...glass);

  // Items.
  const callouts: AxonCallout[] = [];
  const lifted: AxonThing[] = [];
  for (const it of doc.items) {
    if (it.level !== level) continue;
    const mount = opts.mountOf?.(it.type);
    if (mount === 'ceiling' && !it.lift) continue;
    // Things hung on the part of the walls the cut took away.
    if (mount === 'wall' && it.elev >= cut && !it.lift) continue;
    const poly = itemCorners(it);
    const h = Math.max(0.01, it.size.h);
    const z0 = it.elev, z1 = it.elev + h;
    const fill: AxonFill = it.accent ? 'ink' : 'paper';
    if (it.lift) {
      const dz = liftH;
      // Dashed footprint where it sits, dashed leaders from the visible corners up to the lifted piece.
      const foot = poly.map((p) => iso(p.x, p.y, z0));
      const leaders: [Vec2, Vec2][] = poly.map((p) => [iso(p.x, p.y, z0), iso(p.x, p.y, z0 + dz)]);
      things.push({ depth: isoDepth(it.pos.x, it.pos.y, z0) - 1e-3, kind: 'leader', polys: [{ pts: foot, fill: 'none', dash: true, weight: 'thin' }], id: it.id });
      const lp = prism(poly, z0 + dz, z1 + dz, fill);
      lifted.push({ depth: isoDepth(it.pos.x, it.pos.y, z0 + dz), kind: 'lifted', polys: lp, symbol: { item: it, matrix: itemMatrix(it, z1 + dz) }, id: it.id });
      lifted.push({ depth: Infinity, kind: 'leader', polys: [{ pts: [], fill: 'none', lines: leaders, dash: true, weight: 'thin' }], id: it.id });
      const topPts = poly.map((p) => iso(p.x, p.y, z1 + dz));
      const tTop = topPts.reduce((a, b) => (b.y < a.y ? b : a));
      const c = iso(it.pos.x, it.pos.y, z1 + dz);
      callouts.push({ id: it.id, text: (it.label || opts.nameOf?.(it.type) || it.type).toUpperCase(), at: c, top: { x: c.x, y: tTop.y } });
      continue;
    }
    things.push({
      depth: isoDepth(it.pos.x, it.pos.y, (z0 + z1) / 2),
      kind: 'item',
      polys: prism(poly, z0, z1, fill),
      symbol: { item: it, matrix: itemMatrix(it, z1) },
      id: it.id,
    });
  }
  // Painter's order: far first; lifted pieces over everything (leaders under the pieces).
  things.sort((a, b) => b.depth - a.depth);
  lifted.sort((a, b) => b.depth - a.depth);
  const all = [...things, ...lifted.filter((t) => t.kind === 'leader'), ...lifted.filter((t) => t.kind !== 'leader')];
  const pts = all.flatMap((t) => t.polys.flatMap((p) => [...p.pts, ...(p.lines?.flat() ?? [])]));
  for (const c of callouts) pts.push({ x: c.top.x, y: c.top.y - 0.6 });
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return {
    things: all,
    callouts,
    bounds: xs.length ? { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) } : { x0: 0, y0: 0, x1: 1, y1: 1 },
  };
}
