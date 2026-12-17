import { describe, expect, it } from 'vitest';
import { blankDoc, EXT_WALL, INT_WALL, type DesignDoc, type Item, type Opening, type Wall } from './model';
import {
  boundaryEdges, clampOpeningHeight, closestOnSeg, faceAt, fitOpening, itemBounds, itemCorners, itemWallHits, itemsOverlap,
  lineIntersect, maxOpeningWidth, nearestWall, normAngle, openingTarget, overlapDepth, overlappingItems, planFaces, planWalls,
  pointInPoly, pointInRoom, polyArea, polyInteriorPoint, polyPerimeter, roomAt, roomLoop, rotFacing, rotatedExtent, segIntersect,
  snapAngle, snapGrid, snapItem, snapPoint, snapRotation, snapWalls, vDist, vRot, wallFreeSpan, wallJoins, wallNormal,
  wallOutlines, wallSegmentsAround, wallSide, wallSolids, wallStems,
} from './geometry';

const W = 7.3, D = 6.1, T = EXT_WALL, H = T / 2;
const wall = (id: string, a: [number, number], b: [number, number], thickness = INT_WALL, level = 0): Wall => ({
  id, level, a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] }, thickness, kind: thickness >= EXT_WALL ? 'exterior' : 'interior',
});
const item = (id: string, x: number, y: number, w = 1, d = 0.5, rot = 0, extra: Partial<Item> = {}): Item => ({
  id, type: 'test.box', level: 0, pos: { x, y }, rot, size: { w, d, h: 0.8 }, elev: 0, ...extra,
});
const opening = (id: string, wallId: string, t: number, width = 0.9, kind: Opening['kind'] = 'window', sill = 0.9, height = 1.2): Opening => ({
  id, wallId, kind, type: `${kind}.test`, t, width, height, sill: kind === 'door' ? 0 : sill,
});
/** Blank 7.3 x 6.1 m doc with fixed wall ids e0..e3 (top, right, bottom, left). */
function doc(extra: Partial<DesignDoc> = {}): DesignDoc {
  const d = blankDoc({ w: W, d: D });
  d.walls = d.walls.map((w, i) => ({ ...w, id: `e${i}` }));
  return { ...d, ...extra, walls: [...d.walls, ...(extra.walls ?? [])] };
}
const area = (p: { x: number; y: number }[]) => Math.abs(polyArea(p));

describe('vectors and lines', () => {
  it('rotates clockwise on screen (plan y is down)', () => {
    const p = vRot({ x: 1, y: 0 }, Math.PI / 2);
    expect(p.x).toBeCloseTo(0, 12);
    expect(p.y).toBeCloseTo(1, 12); // right → down = clockwise on screen
  });
  it('normalises angles to [-π, π)', () => {
    expect(normAngle(3 * Math.PI)).toBeCloseTo(-Math.PI, 12);
    expect(normAngle(-Math.PI / 2)).toBeCloseTo(-Math.PI / 2, 12);
    expect(normAngle(2 * Math.PI)).toBe(0);
  });
  it('wall left normal is screen-left, so blankDoc exterior walls have the outside on the left', () => {
    const d = doc();
    const top = d.walls[0];
    expect(wallNormal(top)).toEqual({ x: 0, y: -1 });
    expect(wallSide(top, { x: 3, y: -1 })).toBe('left');
    for (const w of d.walls) expect(wallSide(w, { x: W / 2, y: D / 2 })).toBe('right');
  });
  it('intersects lines and segments, rejects parallels', () => {
    expect(lineIntersect({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: -1 }, { x: 0, y: 1 })!.point).toEqual({ x: 2, y: 0 });
    expect(lineIntersect({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 2, y: 0 })).toBeNull();
    expect(segIntersect({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: -1 }, { x: 2, y: 1 })).toBeNull();
    expect(closestOnSeg({ x: 5, y: 1 }, { x: 0, y: 0 }, { x: 2, y: 0 }).point).toEqual({ x: 2, y: 0 });
  });
  it('finds an interior point of a concave polygon', () => {
    const L = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 4 }, { x: 0, y: 4 }];
    const p = polyInteriorPoint(L);
    expect(pointInPoly(p, L)).toBe(true);
  });
});

describe('wall joints', () => {
  it('blank doc: four L corners, no T joins', () => {
    const j = wallJoins(doc().walls);
    expect(j).toHaveLength(4);
    for (const x of j) {
      expect(x.ends).toHaveLength(2);
      expect(x.through).toHaveLength(0);
    }
  });
  it('merges endpoints within tolerance, not beyond', () => {
    const near = [wall('a', [0, 0], [2, 0]), wall('b', [2.01, 0.005], [2, 2])];
    expect(wallJoins(near).filter((j) => j.ends.length === 2)).toHaveLength(1);
    const far = [wall('a', [0, 0], [2, 0]), wall('b', [2.05, 0], [2, 2])];
    expect(wallJoins(far).filter((j) => j.ends.length === 2)).toHaveLength(0);
  });
  it('detects T joins and never joins across levels', () => {
    const d = doc({ walls: [wall('s', [3, H], [3, D - H])] });
    expect(wallStems(d.walls, 'e0').map((s) => s.stem.wallId)).toEqual(['s']);
    expect(wallStems(d.walls, 'e2')).toHaveLength(1);
    const lv = [wall('a', [0, 0], [2, 0]), { ...wall('b', [2, 0], [2, 2]), level: 1 }];
    expect(wallJoins(lv).every((j) => j.ends.length === 1)).toBe(true);
  });
  it('snapWalls merges near endpoints and projects T stems onto the through wall', () => {
    const ws = [wall('a', [0, 0], [4, 0]), wall('b', [4.01, 0.01], [4, 3]), wall('c', [2, 0.015], [2, 3])];
    const s = snapWalls(ws);
    expect(vDist(s[0].b, s[1].a)).toBe(0);
    expect(s[2].a.y).toBeCloseTo(0, 12);
    expect(s[2].b).toBe(ws[2].b);
  });
});

describe('wall outlines (mitred joins)', () => {
  it('blank doc: outer corners land on the footprint corners and outlines tile the ring', () => {
    const d = doc();
    const o = wallOutlines(d.walls);
    const top = o.get('e0')!;
    expect(top.left[0].x).toBeCloseTo(0, 9);
    expect(top.left[0].y).toBeCloseTo(0, 9);
    expect(top.left[1].x).toBeCloseTo(W, 9);
    expect(top.right[0].x).toBeCloseTo(T, 9); // inner face starts at the other wall's inner face
    const sum = [...o.values()].reduce((s, x) => s + area(x.poly), 0);
    expect(sum).toBeCloseTo(W * D - (W - 2 * T) * (D - 2 * T), 9);
    // Union boundary = outer rectangle + inner rectangle.
    const edges = boundaryEdges([...o.values()].map((x) => x.poly));
    const len = edges.reduce((s, [a, b]) => s + vDist(a, b), 0);
    expect(len).toBeCloseTo(2 * (W + D) + 2 * (W - 2 * T + D - 2 * T), 6);
  });
  it('caches on the walls array', () => {
    const d = doc();
    expect(wallOutlines(d.walls)).toBe(wallOutlines(d.walls));
  });
  it('T stem stops at the faces of the walls it meets, and the union has no seam', () => {
    const d = doc({ walls: [wall('s', [3, H], [3, D - H])] });
    const o = wallOutlines(d.walls);
    const s = o.get('s')!;
    expect(area(s.poly)).toBeCloseTo((D - 2 * T) * INT_WALL, 9);
    const edges = boundaryEdges([...o.values()].map((x) => x.poly));
    const len = edges.reduce((sum, [a, b]) => sum + vDist(a, b), 0);
    // Outer rect + two inner room rectangles.
    const inner = 2 * ((3 - INT_WALL / 2 - T) + (D - 2 * T)) + 2 * ((W - T - 3 - INT_WALL / 2) + (D - 2 * T));
    expect(len).toBeCloseTo(2 * (W + D) + inner, 6);
  });
  it('L join of different thicknesses still tiles exactly (shared corners)', () => {
    const ws = [wall('a', [0, 0], [4, 0], 0.2), wall('b', [4, 0], [4, 3], 0.1)];
    const o = wallOutlines(ws);
    const pa = o.get('a')!.poly, pb = o.get('b')!.poly;
    expect(overlapDepth(pa, pb)).toBeLessThan(1e-9);
    // The union of the two is an L whose outer corner is (4.05, -0.1).
    const pts = [...pa, ...pb];
    expect(pts.some((p) => Math.abs(p.x - 4.05) < 1e-9 && Math.abs(p.y + 0.1) < 1e-9)).toBe(true);
  });
  it('star joint (3 walls at one point) tiles with wedge ends', () => {
    const ws = [wall('a', [0, 0], [2, 0]), wall('b', [0, 0], [-1, 1.7]), wall('c', [0, 0], [-1, -1.7])];
    const o = wallOutlines(ws);
    const polys = ws.map((w) => o.get(w.id)!.poly);
    const sum = polys.reduce((s, p) => s + area(p), 0);
    // Total = three rectangles minus nothing overlapping; compare with the union boundary closing up.
    expect(boundaryEdges(polys).length).toBeGreaterThan(6);
    expect(sum).toBeGreaterThan(0.1 * (2 + 2 * Math.hypot(1, 1.7)) - 0.05);
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) expect(overlapDepth(polys[i], polys[j])).toBeLessThan(1e-6);
  });
  it('very sharp joints fall back to square ends (no spikes)', () => {
    const ws = [wall('a', [0, 0], [3, 0]), wall('b', [3, 0], [0, 0.1])];
    const o = wallOutlines(ws);
    for (const x of o.values()) for (const p of x.poly) expect(Math.abs(p.x - 1.5)).toBeLessThan(2);
  });
  it('free-standing wall is a rectangle', () => {
    const o = wallOutlines([wall('a', [1, 1], [3, 1])]).get('a')!;
    expect(area(o.poly)).toBeCloseTo(2 * INT_WALL, 12);
    expect(o.leftSpan).toEqual([0, 2]);
  });
});

describe('openings on walls', () => {
  it('free span stops at the inner faces of the corner walls', () => {
    const d = doc();
    const [s0, s1] = wallFreeSpan(d, d.walls[0]);
    expect(s0).toBeCloseTo(H + 0.05, 9); // inner face of left wall at x = T → t = T - H
    expect(s1).toBeCloseTo(W - 2 * T + H - 0.05, 9);
  });
  it('fits openings clear of the ends, other openings and T stems', () => {
    const d = doc({ walls: [wall('s', [3, H], [3, D - H])], openings: [opening('o1', 'e0', 1.5, 1)] });
    const top = d.walls[0];
    expect(fitOpening(d, top, 0, 0.6)).toBeCloseTo(H + 0.05 + 0.3, 9); // pushed off the corner
    // 0.9 m does not fit before o1 (0.825 m free) nor between o1 and the stem → lands after the stem.
    expect(fitOpening(d, top, 0, 0.9)).toBeCloseTo(3 - H + INT_WALL / 2 + 0.05 + 0.45, 9);
    // Right on top of o1 → pushed to whichever side is closer, keeping the gap.
    const t = fitOpening(d, top, 1.5, 0.9)!;
    expect(Math.abs(t - 1.5)).toBeGreaterThanOrEqual(0.5 + 0.45 + 0.05 - 1e-9);
    // Over the T stem at t = 3 - H: pushed clear of it.
    const ts = fitOpening(d, top, 3 - H, 0.8)!;
    expect(Math.abs(ts - (3 - H))).toBeGreaterThanOrEqual(0.4 + INT_WALL / 2 + 0.05 - 1e-9);
    // Too wide for any gap.
    expect(fitOpening(d, top, 3, 20)).toBeNull();
    expect(maxOpeningWidth(d, top)).toBeLessThan(W);
  });
  it('picks the nearest wall that has room (openingTarget)', () => {
    const d = doc();
    const hit = openingTarget(d, { x: 2, y: 0.3 }, 0.9)!;
    expect(hit.wall.id).toBe('e0');
    expect(hit.t).toBeCloseTo(2 - H, 9);
    expect(openingTarget(d, { x: 3.6, y: 3 }, 0.9)).toBeNull(); // middle of the room: too far
  });
  it('clamps sill and height under the header; doors keep sill 0', () => {
    expect(clampOpeningHeight({ kind: 'window', sill: 2.5, height: 2 }, 2.74)).toEqual({ sill: 2.49, height: 0.2 });
    expect(clampOpeningHeight({ kind: 'door', sill: 0.5, height: 3 }, 2.74)).toEqual({ sill: 0, height: 2.69 });
  });
});

describe('wall pieces around openings', () => {
  const d = doc({ openings: [opening('win', 'e0', 2, 1, 'window', 0.9, 1.2), opening('door', 'e0', 4, 0.9, 'door', 0, 2.1)] });
  const top = d.walls[0];
  const o = wallOutlines(d.walls).get('e0')!;
  const pieces = wallSegmentsAround(top, d.openings, { height: 2.74, outline: o });
  it('makes solids between openings, a sill under the window and headers over both', () => {
    expect(pieces.filter((p) => p.kind === 'solid')).toHaveLength(3);
    expect(pieces.filter((p) => p.kind === 'sill')).toHaveLength(1);
    expect(pieces.filter((p) => p.kind === 'header')).toHaveLength(2);
    const sill = pieces.find((p) => p.kind === 'sill')!;
    expect([sill.z0, sill.z1]).toEqual([0, 0.9]);
    const head = pieces.find((p) => p.kind === 'header' && p.openingId === 'win')!;
    expect(head.z0).toBeCloseTo(2.1, 12);
    expect(head.z1).toBe(2.74);
  });
  it('pieces cover the outline exactly (volume check)', () => {
    const vol = pieces.reduce((s, p) => s + area(p.poly) * (p.z1 - p.z0), 0);
    const holes = (1 * 1.2 + 0.9 * 2.1) * T; // window 1.0 x 1.2, door 0.9 x 2.1
    expect(vol).toBeCloseTo(area(o.poly) * 2.74 - holes, 6);
  });
  it('end pieces keep the mitre', () => {
    const first = pieces[0];
    expect(first.poly.some((p) => Math.abs(p.x) < 1e-9 && Math.abs(p.y) < 1e-9)).toBe(true);
  });
  it('overlapping openings are merged, not doubled', () => {
    const ps = wallSegmentsAround(top, [opening('a', 'e0', 2, 1), opening('b', 'e0', 2.3, 1)], { height: 2.74 });
    expect(ps.filter((p) => p.kind === 'solid')).toHaveLength(2);
  });
  it('a wall without openings is one solid piece', () => {
    const ps = wallSegmentsAround(d.walls[1], d.openings, { height: 2.74, outline: wallOutlines(d.walls).get('e1') });
    expect(ps).toHaveLength(1);
    expect(ps[0].kind).toBe('solid');
  });
  it('wallSolids covers every wall; planWalls cuts gaps and is cached', () => {
    expect(wallSolids(d, 0)).toHaveLength(4);
    const pw = planWalls(d, 0);
    expect(pw.byWall.get('e0')).toHaveLength(3);
    expect(planWalls(d, 0)).toBe(pw);
    const total = pw.pieces.reduce((s, p) => s + area(p), 0);
    expect(total).toBeCloseTo(W * D - (W - 2 * T) * (D - 2 * T) - (1 + 0.9) * T, 6);
  });
});

describe('rooms (planar faces)', () => {
  it('blank doc: one room, net area inside the wall faces', () => {
    const d = doc();
    const f = planFaces(d.walls);
    expect(f).toHaveLength(1);
    expect(f[0].area).toBeCloseTo((W - 2 * T) * (D - 2 * T), 9);
    expect(f[0].grossArea).toBeCloseTo((W - T) * (D - T), 9);
    expect(f[0].perimeter).toBeCloseTo(2 * (W - 2 * T + D - 2 * T), 9);
    const r = roomLoop(d, d.rooms[0])!;
    expect(r).toBe(f.length ? roomLoop(d, d.rooms[0]) : null);
    expect(roomAt(d, { x: 1, y: 1 }, 0)?.id).toBe(d.rooms[0].id);
    expect(roomAt(d, { x: -1, y: 1 }, 0)).toBeNull();
  });
  it('an interior wall splits the room; areas add up to the net floor minus the wall', () => {
    const d = doc({ walls: [wall('s', [3, H], [3, D - H])] });
    const f = planFaces(d.walls);
    expect(f).toHaveLength(2);
    const sum = f.reduce((s, x) => s + x.area, 0);
    expect(sum).toBeCloseTo((W - 2 * T) * (D - 2 * T) - INT_WALL * (D - 2 * T), 9);
    const left = faceAt(d, { x: 1, y: 3 }, 0)!;
    expect(left.area).toBeCloseTo((3 - INT_WALL / 2 - T) * (D - 2 * T), 9);
  });
  it('a dangling partial wall does not split the room', () => {
    const d = doc({ walls: [wall('s', [3, H], [3, 3])] });
    expect(planFaces(d.walls)).toHaveLength(1);
  });
  it('crossing walls make four rooms', () => {
    const d = doc({ walls: [wall('v', [3, H], [3, D - H]), wall('h', [H, 3], [W - H, 3])] });
    expect(planFaces(d.walls)).toHaveLength(4);
  });
  it('a free-standing closed box is a hole in the room around it', () => {
    const box = [wall('b0', [2, 2], [4, 2]), wall('b1', [4, 2], [4, 4]), wall('b2', [4, 4], [2, 4]), wall('b3', [2, 4], [2, 2])];
    const d = doc({ walls: box });
    const f = planFaces(d.walls);
    expect(f).toHaveLength(2);
    const outer = faceAt(d, { x: 1, y: 1 }, 0)!;
    expect(outer.holes).toHaveLength(1);
    const boxOuter = (2 + INT_WALL) ** 2;
    expect(outer.area).toBeCloseTo((W - 2 * T) * (D - 2 * T) - boxOuter, 9);
    expect(faceAt(d, { x: 3, y: 3 }, 0)!.area).toBeCloseTo((2 - INT_WALL) ** 2, 9);
    expect(pointInRoom(d, { level: 0, seed: { x: 1, y: 1 } }, { x: 3, y: 3 })).toBe(false);
    expect(pointInPoly(outer.label, outer.inner)).toBe(true);
  });
  it('seed outside any closed loop → null; walls on other levels are ignored', () => {
    const d = doc();
    expect(roomLoop(d, { level: 0, seed: { x: 50, y: 50 } })).toBeNull();
    expect(roomLoop(d, { level: 1, seed: { x: 1, y: 1 } })).toBeNull();
  });
  it('an open shell (missing wall) has no room', () => {
    const d = doc();
    d.walls = d.walls.slice(0, 3);
    expect(planFaces(d.walls)).toHaveLength(0);
  });
});

describe('items', () => {
  it('footprint corners rotate with the item', () => {
    const it = item('a', 0, 0, 2, 1, Math.PI / 2);
    const b = itemBounds(it);
    expect(b.maxX - b.minX).toBeCloseTo(1, 12);
    expect(b.maxY - b.minY).toBeCloseTo(2, 12);
    expect(rotatedExtent({ w: 2, d: 1 }, Math.PI / 2).w).toBeCloseTo(1, 12);
    // Back-left corner of an unrotated item is at (-w/2, -d/2).
    expect(itemCorners(item('b', 0, 0, 2, 1))[0]).toEqual({ x: -1, y: -0.5 });
  });
  it('overlap: touching is fine, overlapping is not, different heights pass', () => {
    expect(itemsOverlap(item('a', 0, 0), item('b', 1, 0))).toBe(false);
    expect(itemsOverlap(item('a', 0, 0), item('b', 0.9, 0))).toBe(true);
    expect(itemsOverlap(item('a', 0, 0), item('b', 0.5, 0, 1, 0.5, 0, { elev: 1.5 }))).toBe(false);
    expect(itemsOverlap(item('a', 0, 0), item('b', 0.5, 0, 1, 0.5, 0, { level: 1 }))).toBe(false);
    expect(itemsOverlap(item('a', 0, 0, 1, 1, Math.PI / 4), item('b', 1.2, 0, 1, 1))).toBe(true);
    const d = doc({ items: [item('a', 2, 2), item('b', 2.5, 2), item('c', 5, 5)] });
    expect(overlappingItems(d)).toEqual([['a', 'b']]);
  });
  it('items hitting walls (but not standing in door gaps)', () => {
    const d = doc({ openings: [opening('door', 'e0', 2, 1, 'door', 0, 2.1)] });
    expect(itemWallHits(d, item('x', 4, 0.2, 1, 0.5))).toEqual(['e0']);
    expect(itemWallHits(d, item('x', 4, 0.4, 1, 0.5))).toEqual([]);
    expect(itemWallHits(d, item('x', 2 + H, 0.1, 0.6, 0.2))).toEqual([]);
  });
  it('nearest wall reports side, normal toward the point and face distance', () => {
    const d = doc();
    const h = nearestWall(d.walls, { x: 2, y: 0.5 })!;
    expect(h.wall.id).toBe('e0');
    expect(h.side).toBe('right');
    expect(h.normal).toEqual({ x: -0, y: 1 });
    expect(h.faceDist).toBeCloseTo(0.5 - H - H, 12);
    expect(nearestWall(d.walls, { x: 3, y: 3 }, { maxDist: 0.5 })).toBeNull();
  });
});

describe('snapping', () => {
  const d = doc({ items: [item('sofa', 3, 3, 2, 0.9)] });
  it('grid and angle helpers', () => {
    expect(snapGrid(1.234, 0.1)).toBe(1.2);
    expect(snapGrid(1.234, 0.05)).toBe(1.25);
    expect(snapAngle((17 * Math.PI) / 180)).toBeCloseTo(Math.PI / 12, 12);
    expect(snapRotation((47 * Math.PI) / 180)).toBeCloseTo(Math.PI / 4, 12);
    expect(snapRotation((52 * Math.PI) / 180)).toBeCloseTo((52 * Math.PI) / 180, 12);
    expect(rotFacing({ x: 0, y: 1 })).toBe(0);
    expect(rotFacing({ x: 1, y: 0 })).toBeCloseTo(-Math.PI / 2, 12);
  });
  it('snaps to wall endpoints first', () => {
    const r = snapPoint(d, { x: H + 0.05, y: H - 0.04 });
    expect(r.kinds).toEqual(['endpoint']);
    expect(r.p).toEqual({ x: H, y: H });
  });
  it('snaps onto a wall centre line (T join) and lines up with references along it', () => {
    const r = snapPoint(d, { x: 2.03, y: 0.12 }, { items: false });
    expect(r.kinds[0]).toBe('wall');
    expect(r.wallId).toBe('e0');
    expect(r.p.y).toBeCloseTo(H, 12);
    expect(r.p.x).toBeCloseTo(2.075, 9); // grid along the wall from a (t = 2.0)
  });
  it('angle snap from an anchor with grid length, then wall hit along the ray', () => {
    const r = snapPoint(d, { x: 2.53, y: 2.2 + 0.03 }, { from: { x: 1.03, y: 2.2 }, items: false, align: false });
    expect(r.kinds).toContain('angle');
    expect(r.p.y).toBeCloseTo(2.2, 9);
    expect(r.p.x).toBeCloseTo(2.53, 9); // length 1.5 on the grid
    const hitWall = snapPoint(d, { x: W - H - 0.05, y: 2.2 }, { from: { x: 1, y: 2.2 }, items: false, align: false });
    expect(hitWall.kinds).toContain('wall');
    expect(hitWall.p.x).toBeCloseTo(W - H, 9);
    expect(hitWall.guides[0].kind).toBe('angle');
  });
  it('free point aligns with references (guides) or falls to the grid', () => {
    const r = snapPoint(d, { x: 3.04, y: 1.43 });
    expect(r.p.x).toBe(3); // sofa centre x
    expect(r.kinds).toContain('align');
    expect(r.guides.length).toBeGreaterThan(0);
    expect(r.p.y).toBeCloseTo(1.4, 12);
  });
  it('items snap flush to wall faces and align with other items', () => {
    const bed = item('bed', 0, 0, 1.6, 2);
    const r = snapItem(d, bed, { x: 1.02, y: H + H + 1.05 }, { grid: 0 });
    expect(r.kinds).toContain('face');
    expect(r.p.y).toBeCloseTo(T + 1, 9); // back flush on the inner face of the top wall
    const near = snapItem(d, item('tbl', 0, 0, 1, 0.6), { x: 3.04, y: 4.5 }, { grid: 0 });
    expect(near.p.x).toBeCloseTo(3, 9); // centre aligned with the sofa
    expect(near.guides.some((g) => g.kind === 'center')).toBe(true);
  });
  it('orient turns the item to face away from the wall', () => {
    const tv = item('tv', 0, 0, 1.2, 0.4);
    const r = snapItem(d, tv, { x: W - T - 0.3, y: 3 }, { orient: true, grid: 0 });
    expect(r.rot).toBeCloseTo(Math.PI / 2, 9); // faces -x (into the room) from the right wall
    expect(r.p.x).toBeCloseTo(W - T - 0.2, 9);
    expect(r.wallId).toBe('e1');
  });
  it('grid snap puts the item edges on grid lines', () => {
    const r = snapItem(d, item('x', 0, 0, 0.95, 0.5), { x: 3.03, y: 4.66 }, { walls: false, items: false, grid: 0.1 });
    expect(r.p.x - 0.475).toBeCloseTo(Math.round((r.p.x - 0.475) * 10) / 10, 9);
  });
});

describe('area helpers', () => {
  it('perimeter and area of a square', () => {
    const sq = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }];
    expect(polyArea(sq)).toBe(4);
    expect(polyPerimeter(sq)).toBe(8);
  });
});
