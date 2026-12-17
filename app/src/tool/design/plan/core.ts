// Plan view ↔ design/geometry.ts (lane D1). The plan draws walls and rooms from the shared geometry so its poché,
// joins and room areas match the 3D view and the rules checks. If the shared module throws (it is being built in
// parallel), the plan falls back to its own geometry (geom.ts) instead of going blank.
import * as G from '../geometry';
import type { DesignDoc, Id, Opening, Room, Vec2, Wall } from '../model';
import { add, boxOf, dot, faceAt as localFaceAt, labelPoint, netPolygon, pathOf, pointInPoly, polyArea, r4, sub, wallCuts, wallFaces, wallFrame, wallGeoms as localWallGeoms, type WallGeom } from './geom';
import type { RoomInfo } from './layers';

export interface PlanWallData {
  geoms: Map<Id, WallGeom>;
  /** Outline of the poché union as path data (shared join edges removed), or null to stroke each piece. */
  edges: string | null;
  shared: boolean;
}

export function planWallData(doc: Pick<DesignDoc, 'walls' | 'openings'>, level: number, walls: Wall[], openings: Opening[]): PlanWallData {
  try {
    const pw = G.planWalls(doc, level);
    const geoms = new Map<Id, WallGeom>();
    for (const w of walls) {
      const o = pw.outlines.get(w.id);
      if (!o) continue;
      const f = wallFrame(w);
      // geometry.ts: LEFT = (u.y, -u.x) = -n here, so the +n face (P) is its right face.
      geoms.set(w.id, {
        wall: w,
        f,
        aP: o.right[0],
        bP: o.right[1],
        aM: o.left[0],
        bM: o.left[1],
        outline: o.poly,
        pieces: pw.byWall.get(w.id) ?? [],
        cuts: wallCuts(w, f.L, openings),
      });
    }
    const edges = pw.edges.map(([a, b]) => `M${r4(a.x)} ${r4(a.y)}L${r4(b.x)} ${r4(b.y)}`).join('');
    return { geoms, edges, shared: true };
  } catch {
    return { geoms: localWallGeoms(walls, openings), edges: null, shared: false };
  }
}

/** Room fills and labels: the face around each room's seed, inside the wall faces. */
export function planRooms(doc: Pick<DesignDoc, 'walls'>, level: number, rooms: Room[], walls: Wall[]): RoomInfo[] {
  try {
    return rooms.map((r) => {
      const f = G.faceAt(doc, r.seed, level);
      if (!f) return { room: r, net: null, holes: [], area: null, at: r.seed, w: 2 };
      const b = boxOf(f.inner);
      return {
        room: r,
        net: f.inner,
        holes: f.innerHoles,
        area: f.area,
        at: pointInPoly(r.seed, f.inner) ? r.seed : f.label,
        w: Math.min(b.x1 - b.x0, b.y1 - b.y0),
      };
    });
  } catch {
    const faces = wallFaces(walls);
    return rooms.map((r) => {
      const f = localFaceAt(faces, r.seed);
      if (!f) return { room: r, net: null, holes: [], area: null, at: r.seed, w: 2 };
      const net = netPolygon(f, walls);
      const b = boxOf(net);
      return { room: r, net, holes: [], area: Math.abs(polyArea(net)), at: pointInPoly(r.seed, net) ? r.seed : labelPoint(net, r.seed), w: Math.min(b.x1 - b.x0, b.y1 - b.y0) };
    });
  }
}

/** A key for the closed face around p (null outside every loop): rooms sharing a key share a loop. */
export function faceKey(doc: Pick<DesignDoc, 'walls'>, level: number, walls: Wall[], p: Vec2): object | null {
  try {
    return G.faceAt(doc, p, level);
  } catch {
    return localFaceAt(wallFaces(walls), p);
  }
}

/** The room whose loop holds p, or null. */
export function roomAtPoint(doc: Pick<DesignDoc, 'walls' | 'rooms'>, level: number, walls: Wall[], p: Vec2): Room | null {
  try {
    return G.roomAt(doc, p, level);
  } catch {
    const faces = wallFaces(walls);
    const f = localFaceAt(faces, p);
    if (!f) return null;
    return doc.rooms.find((r) => r.level === level && localFaceAt(faces, r.seed) === f) ?? null;
  }
}

export const polyPath = (pts: Vec2[]) => pathOf(pts);

/**
 * Which side of each exterior wall is outdoors: +1 when its +n side (wallFrame) is, -1 when its -n side is, 0 for
 * interior walls. Decided by the closed loops (a point just past each face is inside a room or not), so L- and
 * U-shaped footprints work; walls not on any loop fall back to "away from the middle of the footprint".
 */
export function exteriorSides(doc: Pick<DesignDoc, 'walls'>, level: number, walls: Wall[]): Map<Id, 1 | -1 | 0> {
  let loops: Vec2[][];
  try {
    loops = G.levelFaces(doc, level).map((f) => f.poly);
  } catch {
    loops = wallFaces(walls).map((f) => f.pts);
  }
  const ext = walls.filter((w) => w.kind === 'exterior');
  const b = ext.length ? boxOf(ext.flatMap((w) => [w.a, w.b])) : null;
  const c = b ? { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 } : { x: 0, y: 0 };
  const inside = (p: Vec2) => loops.some((l) => pointInPoly(p, l));
  const out = new Map<Id, 1 | -1 | 0>();
  for (const w of walls) {
    if (w.kind !== 'exterior') {
      out.set(w.id, 0);
      continue;
    }
    const f = wallFrame(w);
    const mid = add(w.a, f.u, f.L / 2);
    const inP = inside(add(mid, f.n, f.h + 0.05));
    const inM = inside(add(mid, f.n, -(f.h + 0.05)));
    if (inP !== inM) out.set(w.id, inP ? -1 : 1);
    else out.set(w.id, dot(sub(c, w.a), f.n) > 0 ? -1 : 1);
  }
  return out;
}
