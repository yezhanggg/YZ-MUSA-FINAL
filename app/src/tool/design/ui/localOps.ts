// The shell's own small, pure document edits: placing a catalog piece where it was dropped or clicked, delete,
// duplicate, nudge, turn, patch a field, resize the footprint. Core (D1) owns the full ops (joins, snapping);
// the shell uses these when that module is not there yet, and for the few things only the shell needs.
// Every function returns a new doc (never mutates), so it can go straight into useDesign.edit().
import type { CatalogItem } from '../contracts';
import { EXT_WALL, newId, type DesignDoc, type Footprint, type Id, type Item, type Opening, type Room, type Vec2, type Wall } from '../model';

export type Kind = 'item' | 'wall' | 'opening' | 'room';

/** What a doc id is. */
export function kindOf(doc: DesignDoc, id: Id): Kind | null {
  if (doc.items.some((i) => i.id === id)) return 'item';
  if (doc.openings.some((o) => o.id === id)) return 'opening';
  if (doc.walls.some((w) => w.id === id)) return 'wall';
  if (doc.rooms.some((r) => r.id === id)) return 'room';
  return null;
}

const len = (a: Vec2, b: Vec2) => Math.hypot(b.x - a.x, b.y - a.y);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The wall on `level` nearest to `p`: the wall, the distance along it from a, and how far p is from it. */
export function nearestWall(doc: DesignDoc, p: Vec2, level: number): { wall: Wall; t: number; dist: number; at: Vec2 } | null {
  let best: { wall: Wall; t: number; dist: number; at: Vec2 } | null = null;
  for (const wall of doc.walls) {
    if (wall.level !== level) continue;
    const L = len(wall.a, wall.b);
    if (L < 1e-6) continue;
    const ux = (wall.b.x - wall.a.x) / L, uy = (wall.b.y - wall.a.y) / L;
    const t = clamp((p.x - wall.a.x) * ux + (p.y - wall.a.y) * uy, 0, L);
    const at = { x: wall.a.x + ux * t, y: wall.a.y + uy * t };
    const dist = len(at, p);
    if (!best || dist < best.dist) best = { wall, t, dist, at };
  }
  return best;
}

/** Left-of-(a→b) unit normal in plan space (y down): walking right, left is up the screen. */
export function leftNormal(w: Pick<Wall, 'a' | 'b'>): Vec2 {
  const L = len(w.a, w.b) || 1;
  return { x: (w.b.y - w.a.y) / L, y: -(w.b.x - w.a.x) / L };
}

/** Plan rotation whose front (+y at rot 0) points along `n`. */
export const rotFacing = (n: Vec2) => Math.atan2(-n.x, n.y);

/** Is this catalog piece a door or window (it goes into a wall, not onto the floor)? */
export const isOpening = (c: Pick<CatalogItem, 'category' | 'opening'>) => !!c.opening || c.category === 'door' || c.category === 'window';

/** A new item from the catalog at `pos`. Wall-mounted pieces near a wall turn to face the room and sit on it. */
export function addItemAt(doc: DesignDoc, cat: Pick<CatalogItem, 'id' | 'size' | 'mount' | 'defaultElev'>, pos: Vec2, level: number): { doc: DesignDoc; id: Id } {
  const size = { ...cat.size };
  let p = { x: clamp(pos.x, 0, doc.footprint.w), y: clamp(pos.y, 0, doc.footprint.d) };
  let rot = 0;
  if (cat.mount === 'wall') {
    const near = nearestWall(doc, p, level);
    if (near && near.dist < 1) {
      let n = { x: p.x - near.at.x, y: p.y - near.at.y };
      const nl = Math.hypot(n.x, n.y);
      if (nl < 1e-6) {
        // Exactly on the line: face the middle of the footprint.
        const ln = leftNormal(near.wall);
        const c = { x: doc.footprint.w / 2 - near.at.x, y: doc.footprint.d / 2 - near.at.y };
        n = ln.x * c.x + ln.y * c.y >= 0 ? ln : { x: -ln.x, y: -ln.y };
      } else n = { x: n.x / nl, y: n.y / nl };
      rot = rotFacing(n);
      const off = near.wall.thickness / 2 + size.d / 2 + 0.005;
      p = { x: near.at.x + n.x * off, y: near.at.y + n.y * off };
    }
  }
  const elev = cat.defaultElev ?? (cat.mount === 'wall' ? 1.4 : cat.mount === 'ceiling' ? Math.max(0, doc.footprint.ceiling - size.h) : cat.mount === 'counter' ? 0.91 : 0);
  const item: Item = { id: newId('i'), type: cat.id, level, pos: p, rot, size, elev };
  return { doc: { ...doc, items: [...doc.items, item] }, id: item.id };
}

/** A new door or window in the wall nearest `pos`, centred where the point projects onto it. */
export function addOpeningAt(
  doc: DesignDoc,
  cat: Pick<CatalogItem, 'id' | 'size' | 'category' | 'opening'>,
  pos: Vec2,
  level: number,
): { doc: DesignDoc; id: Id } | null {
  const near = nearestWall(doc, pos, level);
  if (!near) return null;
  const L = len(near.wall.a, near.wall.b);
  const margin = near.wall.kind === 'exterior' ? EXT_WALL : 0.05;
  const width = Math.min(cat.size.w, L - 2 * margin);
  if (width < 0.3) return null;
  const t = clamp(near.t, width / 2 + margin, L - width / 2 - margin);
  const kind: Opening['kind'] = cat.opening?.kind ?? (cat.category === 'door' ? 'door' : 'window');
  const sill = cat.opening?.defaultSill ?? (kind === 'window' ? 0.9 : 0);
  // Doors open into the room: toward the middle for outside walls, toward the drop point for inside walls.
  const ln = leftNormal(near.wall);
  const toward = near.wall.kind === 'exterior' ? { x: doc.footprint.w / 2 - near.at.x, y: doc.footprint.d / 2 - near.at.y } : { x: pos.x - near.at.x, y: pos.y - near.at.y };
  const o: Opening = {
    id: newId('o'),
    wallId: near.wall.id,
    kind,
    type: cat.id,
    t,
    width,
    height: Math.min(cat.size.h, (near.wall.height ?? doc.footprint.ceiling) - sill - 0.05),
    sill,
    ...(kind === 'door' ? { swingLeft: ln.x * toward.x + ln.y * toward.y >= 0, hinge: 'a' as const } : {}),
  };
  return { doc: { ...doc, openings: [...doc.openings, o] }, id: o.id };
}

/** Remove items, openings, rooms and walls (with the openings in removed walls). Locked items stay. */
export function removeIds(doc: DesignDoc, ids: Id[]): DesignDoc {
  const gone = new Set(ids);
  const walls = doc.walls.filter((w) => !gone.has(w.id));
  const wallIds = new Set(walls.map((w) => w.id));
  return {
    ...doc,
    items: doc.items.filter((i) => !gone.has(i.id) || i.locked),
    openings: doc.openings.filter((o) => !gone.has(o.id) && wallIds.has(o.wallId)),
    rooms: doc.rooms.filter((r) => !gone.has(r.id)),
    walls,
  };
}

/** Copies of the selected items (offset down-right) and openings (moved along their wall). Returns the new ids. */
export function duplicateIds(doc: DesignDoc, ids: Id[], offset = 0.3): { doc: DesignDoc; ids: Id[] } {
  const pick = new Set(ids);
  const items: Item[] = doc.items.filter((i) => pick.has(i.id)).map((i) => ({ ...i, id: newId('i'), pos: { x: i.pos.x + offset, y: i.pos.y + offset }, locked: false }));
  const openings: Opening[] = [];
  for (const o of doc.openings.filter((x) => pick.has(x.id))) {
    const w = doc.walls.find((x) => x.id === o.wallId);
    if (!w) continue;
    const L = len(w.a, w.b);
    const t = o.t + o.width + 0.2 <= L - o.width / 2 ? o.t + o.width + 0.2 : o.t - o.width - 0.2;
    if (t - o.width / 2 < 0) continue;
    openings.push({ ...o, id: newId('o'), t });
  }
  return { doc: { ...doc, items: [...doc.items, ...items], openings: [...doc.openings, ...openings] }, ids: [...items.map((i) => i.id), ...openings.map((o) => o.id)] };
}

/** Move items by (dx, dy); openings slide along their wall by the part of the move along it. Locked items stay. */
export function nudgeIds(doc: DesignDoc, ids: Id[], dx: number, dy: number): DesignDoc {
  const pick = new Set(ids);
  return {
    ...doc,
    items: doc.items.map((i) => (pick.has(i.id) && !i.locked ? { ...i, pos: { x: i.pos.x + dx, y: i.pos.y + dy } } : i)),
    openings: doc.openings.map((o) => {
      if (!pick.has(o.id)) return o;
      const w = doc.walls.find((x) => x.id === o.wallId);
      if (!w) return o;
      const L = len(w.a, w.b);
      const along = ((w.b.x - w.a.x) * dx + (w.b.y - w.a.y) * dy) / (L || 1);
      return { ...o, t: clamp(o.t + along, o.width / 2, L - o.width / 2) };
    }),
  };
}

/** Turn items by `d` radians (clockwise on screen). */
export function rotateIds(doc: DesignDoc, ids: Id[], d: number): DesignDoc {
  const pick = new Set(ids);
  const wrap = (r: number) => ((r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return { ...doc, items: doc.items.map((i) => (pick.has(i.id) && !i.locked ? { ...i, rot: wrap(i.rot + d) } : i)) };
}

export const patchItem = (doc: DesignDoc, id: Id, p: Partial<Item>): DesignDoc => ({ ...doc, items: doc.items.map((i) => (i.id === id ? { ...i, ...p } : i)) });
export const patchWall = (doc: DesignDoc, id: Id, p: Partial<Wall>): DesignDoc => ({ ...doc, walls: doc.walls.map((w) => (w.id === id ? { ...w, ...p } : w)) });
export const patchOpening = (doc: DesignDoc, id: Id, p: Partial<Opening>): DesignDoc => ({ ...doc, openings: doc.openings.map((o) => (o.id === id ? { ...o, ...p } : o)) });
export const patchRoom = (doc: DesignDoc, id: Id, p: Partial<Room>): DesignDoc => ({ ...doc, rooms: doc.rooms.map((r) => (r.id === id ? { ...r, ...p } : r)) });

/**
 * New outer size. Wall ends on the right and bottom outside faces move with them (so the outside walls stay a
 * closed box and keep their joins); everything else stays where it is. Room seeds are pulled inside.
 */
export function resizeFootprint(doc: DesignDoc, w: number, d: number): DesignDoc {
  const { w: ow, d: od } = doc.footprint;
  const eps = 0.02;
  const move = (p: Vec2, half: number): Vec2 => ({
    x: Math.abs(p.x - (ow - half)) < eps ? w - half : p.x > ow - half ? w - (ow - p.x) : p.x,
    y: Math.abs(p.y - (od - half)) < eps ? d - half : p.y > od - half ? d - (od - p.y) : p.y,
  });
  const walls = doc.walls.map((wl) => (wl.kind === 'exterior' ? { ...wl, a: move(wl.a, wl.thickness / 2), b: move(wl.b, wl.thickness / 2) } : wl));
  // Openings keep their distance from a, clamped into the (maybe shorter) wall.
  const openings = doc.openings.map((o) => {
    const wl = walls.find((x) => x.id === o.wallId);
    if (!wl) return o;
    const L = len(wl.a, wl.b);
    return { ...o, t: clamp(o.t, o.width / 2, Math.max(o.width / 2, L - o.width / 2)) };
  });
  const rooms = doc.rooms.map((r) => ({ ...r, seed: { x: clamp(r.seed.x, 0.3, w - 0.3), y: clamp(r.seed.y, 0.3, d - 0.3) } }));
  return { ...doc, footprint: { ...doc.footprint, w, d, roof: { ...doc.footprint.roof } }, walls, openings, rooms };
}

/** Change the number of stories. Going to 2 copies the outside walls up and adds a room; going down drops level 1. */
export function setStories(doc: DesignDoc, stories: Footprint['stories']): DesignDoc {
  const fp = { ...doc.footprint, stories };
  if (stories === 2) {
    if (doc.walls.some((w) => w.level === 1)) return { ...doc, footprint: fp };
    const up = doc.walls.filter((w) => w.level === 0 && w.kind === 'exterior').map((w) => ({ ...w, id: newId('w'), level: 1 }));
    const room: Room = { id: newId('r'), level: 1, name: 'Upstairs', kind: 'bedroom', seed: { x: fp.w / 2, y: fp.d / 2 } };
    return { ...doc, footprint: fp, walls: [...doc.walls, ...up], rooms: [...doc.rooms, room] };
  }
  const keep = <T extends { level: number }>(xs: T[]) => xs.filter((x) => x.level === 0);
  const walls = keep(doc.walls);
  const wallIds = new Set(walls.map((w) => w.id));
  return { ...doc, footprint: fp, walls, items: keep(doc.items), rooms: keep(doc.rooms), openings: doc.openings.filter((o) => wallIds.has(o.wallId)) };
}

/** Gross floor area (outside faces), square metres: a loft counts half. */
export const grossArea = (doc: DesignDoc) => doc.footprint.w * doc.footprint.d * (doc.footprint.stories === 2 ? 2 : doc.footprint.stories === 1.5 ? 1.5 : 1);
