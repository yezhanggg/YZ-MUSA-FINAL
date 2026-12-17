// Sample designs (lane D17): a small drafting kit over ops.ts, so every sample is built by the same ops the studio's
// tools use (addWall, addOpening, addItem, patchItem, setRoom, setStories, patchWall) and stays valid when the model
// changes. Pieces are placed by the plan box they cover and the way their front faces, never by hand-typed centres
// and rotations, so a plan reads like an architect's: "the sofa fills this strip along the wall, facing the room".
//
// Plan frame (model.ts): metres, x right, y down, front of the cottage at y = d. Exterior walls are 0.15 thick, so
// the inside faces sit at 0.15 and w - 0.15 / d - 0.15.
import { byId } from '../catalog';
import type { CatalogItem } from '../contracts';
import { EXT_WALL, INT_WALL, blankDoc, type DesignDoc, type Footprint, type Id, type Item, type RoomKind, type Vec2, type Wall } from '../model';
import { addItem, addOpening, addWall, patchItem, patchOpening, patchWall, setRoom, setStories } from '../ops';
import { wallParam, wallSide } from '../geometry';

export const FT = 0.3048;
export const IN = 0.0254;
/** Feet and inches to metres. */
export const ft = (f: number, i = 0) => f * FT + i * IN;
export const inch = (i: number) => i * IN;

/** Which way a piece's front faces on the plan: s = toward the cottage front (+y), n = back, e = +x, w = -x. */
export type Face = 's' | 'n' | 'e' | 'w';
const ROT: Record<Face, number> = { s: 0, n: Math.PI, e: -Math.PI / 2, w: Math.PI / 2 };

export interface Box { x0: number; y0: number; x1: number; y1: number }
export const box = (x0: number, y0: number, x1: number, y1: number): Box => ({
  x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1),
});
/** A box of size (along x) × (along y) centred on c. */
export const boxAt = (c: Vec2, sx: number, sy: number): Box => box(c.x - sx / 2, c.y - sy / 2, c.x + sx / 2, c.y + sy / 2);

export interface PieceOpts {
  /** Height (default: the catalog's). */
  h?: number;
  /** Bottom above the floor (default: the catalog's mount rule). */
  elev?: number;
  finish?: string;
  label?: string;
  lift?: boolean;
  accent?: boolean;
}

export interface OpeningOpts {
  width?: number;
  height?: number;
  sill?: number;
  /** Doors: a point in the room the leaf swings into. */
  into?: Vec2;
  /** Doors: the end of the opening the hinge sits at, as a point near it. */
  hingeNear?: Vec2;
}

export type ExtSide = 'top' | 'right' | 'bottom' | 'left';

/** One piece of a run (Plan.run): its width along the wall and depth out from it default to the catalog's. */
export type RunPiece = { type: string; w?: number; d?: number } & PieceOpts;

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

export class Plan {
  doc: DesignDoc;
  /** Exterior walls by level and side (blankDoc's order: top, right, bottom, left). */
  readonly ext: Record<ExtSide, Id>[] = [];
  private n = 0;
  private readonly slug: string;

  constructor(slug: string, name: string, w: number, d: number, fp: Partial<Footprint> = {}) {
    this.slug = slug;
    const stories = fp.stories ?? 1;
    this.doc = blankDoc({ ...fp, w, d, stories: stories === 2 ? 2 : 1 }, name);
    this.doc.rooms = [];
    if (stories === 1.5) this.doc = setStories(this.doc, 1.5);
    this.doc = { ...this.doc, rooms: [] };
    const sides: ExtSide[] = ['top', 'right', 'bottom', 'left'];
    const levels = stories === 1 ? 1 : 2;
    for (let l = 0; l < levels; l++) {
      const list = this.doc.walls.filter((x) => x.level === l && x.kind === 'exterior');
      this.ext.push(Object.fromEntries(sides.map((s, i) => [s, list[i].id])) as Record<ExtSide, Id>);
    }
  }

  get w() { return this.doc.footprint.w; }
  get d() { return this.doc.footprint.d; }
  /** Inside faces of the exterior walls. */
  get X0() { return EXT_WALL; }
  get Y0() { return EXT_WALL; }
  get X1() { return this.doc.footprint.w - EXT_WALL; }
  get Y1() { return this.doc.footprint.d - EXT_WALL; }
  /** Centre lines of the exterior walls. */
  get cx0() { return EXT_WALL / 2; }
  get cy0() { return EXT_WALL / 2; }
  get cx1() { return this.doc.footprint.w - EXT_WALL / 2; }
  get cy1() { return this.doc.footprint.d - EXT_WALL / 2; }

  private id(p: string) { return `${this.slug}-${p}${(this.n++).toString(36)}`; }

  /** An interior wall (centre line a → b). Ends snap onto walls they touch (T and L joins). */
  wall(a: Vec2, b: Vec2, opts: { level?: number; thickness?: number; height?: number } = {}): Id {
    const id = this.id('w');
    const next = addWall(this.doc, a, b, { id, level: opts.level ?? 0, thickness: opts.thickness ?? INT_WALL, kind: 'interior', height: opts.height });
    if (next === this.doc) throw new Error(`${this.slug}: wall ${JSON.stringify(a)} → ${JSON.stringify(b)} was refused`);
    this.doc = next;
    return id;
  }

  /** Change a wall (height of a knee wall, paint on one side). */
  patchWall(id: Id, patch: Partial<Omit<Wall, 'id'>>) {
    this.doc = patchWall(this.doc, id, patch);
  }

  /** The wall whose centre line runs through p on a level. */
  wallAt(p: Vec2, level = 0): Wall {
    let best: Wall | null = null, bd = Infinity;
    for (const w of this.doc.walls) {
      if (w.level !== level) continue;
      const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      const t = wallParam(w, p);
      if (t < -0.01 || t > L + 0.01) continue;
      const q = { x: w.a.x + ((w.b.x - w.a.x) * t) / L, y: w.a.y + ((w.b.y - w.a.y) * t) / L };
      const dd = Math.hypot(q.x - p.x, q.y - p.y);
      if (dd < bd) { bd = dd; best = w; }
    }
    if (!best || bd > 0.02) throw new Error(`${this.slug}: no wall through ${JSON.stringify(p)} on level ${level}`);
    return best;
  }

  /** A door, window or cased opening centred on plan point `at` (on a wall's centre line). */
  open(type: string, at: Vec2, opts: OpeningOpts & { level?: number } = {}): Id {
    const cat = byId(type);
    if (!cat?.opening) throw new Error(`${this.slug}: ${type} is not a door or window`);
    const w = this.wallAt(at, opts.level ?? 0);
    const id = this.id('o');
    const width = opts.width ?? cat.size.w;
    const kind = cat.opening.kind;
    const next = addOpening(this.doc, w.id, type, wallParam(w, at), { kind, width, height: opts.height ?? cat.size.h, sill: opts.sill ?? cat.opening.defaultSill }, {
      id,
      swingLeft: opts.into ? wallSide(w, opts.into) === 'left' : undefined,
      hinge: opts.hingeNear ? (wallParam(w, opts.hingeNear) < wallParam(w, at) ? 'a' : 'b') : undefined,
    });
    if (next === this.doc) throw new Error(`${this.slug}: ${type} does not fit at ${JSON.stringify(at)}`);
    const o = next.openings.find((x) => x.id === id)!;
    if (Math.abs(o.t - wallParam(w, at)) > 0.01) throw new Error(`${this.slug}: ${type} slid from where it was put (${JSON.stringify(at)})`);
    this.doc = next;
    if (opts.sill !== undefined && Math.abs(o.sill - opts.sill) > 1e-6) this.doc = patchOpening(this.doc, id, { sill: opts.sill });
    return id;
  }

  /**
   * A piece filling plan box `b`, its front facing `face`. Its width runs across the facing direction and its depth
   * along it (so a sofa facing 'e' fills a box tall in y and shallow in x).
   */
  put(type: string, b: Box, face: Face, opts: PieceOpts & { level?: number } = {}): Id {
    const cat = byId(type) as CatalogItem | undefined;
    if (!cat || cat.opening) throw new Error(`${this.slug}: ${type} is not a catalog piece`);
    const sx = b.x1 - b.x0, sy = b.y1 - b.y0;
    const along = face === 's' || face === 'n';
    const size = { w: r4(along ? sx : sy), d: r4(along ? sy : sx), h: opts.h ?? cat.size.h };
    const pos = { x: r4((b.x0 + b.x1) / 2), y: r4((b.y0 + b.y1) / 2) };
    const id = this.id('i');
    const level = opts.level ?? 0;
    let next = addItem(this.doc, type, pos, { ...cat, size, min: undefined, max: undefined }, { id, level, rot: ROT[face] });
    const it = next.items.find((x) => x.id === id);
    if (!it) throw new Error(`${this.slug}: ${type} was refused`);
    if (Math.hypot(it.pos.x - pos.x, it.pos.y - pos.y) > 0.01) {
      throw new Error(`${this.slug}: ${type} moved from ${JSON.stringify(pos)} to ${JSON.stringify(it.pos)} (into a wall?)`);
    }
    const patch: Partial<Item> = {};
    if (opts.elev !== undefined) patch.elev = opts.elev;
    if (opts.finish) patch.finish = opts.finish;
    if (opts.label) patch.label = opts.label;
    if (opts.lift) patch.lift = true;
    if (opts.accent) patch.accent = true;
    if (Object.keys(patch).length) next = patchItem(next, id, patch);
    this.doc = next;
    return id;
  }

  /** A piece of its catalog size centred at c (lamps, plants, chairs), front facing `face`. */
  at(type: string, c: Vec2, face: Face = 's', opts: PieceOpts & { level?: number; w?: number; d?: number } = {}): Id {
    const cat = byId(type);
    if (!cat) throw new Error(`${this.slug}: unknown piece ${type}`);
    const w = opts.w ?? cat.size.w, d = opts.d ?? cat.size.d;
    const along = face === 's' || face === 'n';
    return this.put(type, boxAt(c, along ? w : d, along ? d : w), face, opts);
  }

  /**
   * A piece of size w (along the wall) × d (out from it) backed onto a wall face. `side` is where the wall is
   * relative to the piece; `faceAt` is the wall face coordinate (x for 'left'/'right', y for 'top'/'bottom'); `along`
   * is the centre along the wall.
   */
  against(type: string, side: ExtSide, faceAt: number, along: number, w: number, d: number, opts: PieceOpts & { level?: number; gap?: number } = {}): Id {
    const g = opts.gap ?? 0;
    switch (side) {
      case 'top': return this.put(type, box(along - w / 2, faceAt + g, along + w / 2, faceAt + g + d), 's', opts);
      case 'bottom': return this.put(type, box(along - w / 2, faceAt - g - d, along + w / 2, faceAt - g), 'n', opts);
      case 'left': return this.put(type, box(faceAt + g, along - w / 2, faceAt + g + d, along + w / 2), 'e', opts);
      default: return this.put(type, box(faceAt - g - d, along - w / 2, faceAt - g, along + w / 2), 'w', opts);
    }
  }

  /**
   * A run of pieces backed onto one wall face, side by side from `start` (increasing x or y), e.g. a kitchen line.
   * Each piece takes its catalog width and depth unless given; type 'gap' leaves space. Returns each piece's centre.
   */
  run(side: ExtSide, faceAt: number, start: number, pieces: RunPiece[], opts: { level?: number } = {}): number[] {
    let s = start;
    const out: number[] = [];
    for (const pc of pieces) {
      const cat = pc.type === 'gap' ? undefined : byId(pc.type);
      if (pc.type !== 'gap' && !cat) throw new Error(`${this.slug}: unknown piece ${pc.type}`);
      const w = pc.w ?? cat?.size.w ?? 0;
      const c = s + w / 2;
      if (cat) this.against(pc.type, side, faceAt, c, w, pc.d ?? cat.size.d, { ...opts, ...pc });
      out.push(c);
      s += w;
    }
    return out;
  }

  room(name: string, kind: RoomKind, seed: Vec2, opts: { level?: number; floor?: string } = {}): Id {
    const out: Id[] = [];
    this.doc = setRoom(this.doc, { id: this.id('r'), name, kind, seed, level: opts.level ?? 0, floor: opts.floor }, { out });
    return out[0];
  }

  finishes(f: DesignDoc['finishes']) {
    this.doc = { ...this.doc, finishes: { ...this.doc.finishes, ...f } };
  }

  /** The finished doc: stable ids and dates so the JSON only changes when the design does. */
  done(): DesignDoc {
    const d = this.doc;
    const wallIds = new Map<Id, Id>();
    const walls = d.walls.map((w, i) => {
      const id = `${this.slug}-w${i}`;
      wallIds.set(w.id, id);
      return { ...w, id };
    });
    const at = '2026-12-16T00:00:00.000Z';
    return {
      ...d,
      id: `sample-${this.slug}`,
      walls,
      openings: d.openings.map((o, i) => ({ ...o, id: `${this.slug}-o${i}`, wallId: wallIds.get(o.wallId) ?? o.wallId })),
      items: d.items.map((it, i) => ({ ...it, id: `${this.slug}-i${i}` })),
      rooms: d.rooms.map((r, i) => ({ ...r, id: `${this.slug}-r${i}` })),
      meta: { source: 'template', createdAt: at, updatedAt: at },
    };
  }
}
