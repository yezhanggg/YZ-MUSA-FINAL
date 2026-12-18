// The catalog's modelling kit: small procedural primitives (boxes, rounded boxes, cylinders, lathes, rods, tubes,
// balls, rings, extrusions) collected per material slot (Part) and merged into ONE mesh per part at the end, so a
// sofa is 3-5 draw calls, not 60. Every mesh gets its material from ctx.mat(part, finish).
//
// Item space (every model is built in it): origin = centre of the item's footprint at its bottom; X = item width
// (size.w), Y = up (size.h), Z = item depth (size.d) with +Z = the item's FRONT (plan +y). So the back of the item is
// z = -d/2 and the front z = +d/2. three/ places the group at (pos.x, level + elev, pos.y) with rotation.y = -rot.
//
// UVs are box-projected in metres (like three/tris.ts), so the procedural finish textures keep one scale everywhere.
// Normals: flat on boxes and caps, smooth around cylinders/balls; lathes can be "sharp" (a crease at every profile
// point) so blueprint edge detection draws rims and steps, not facets.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BuildCtx, Part } from '../contracts';
import type { Item } from '../model';

export type V3 = readonly [number, number, number];
export type P2 = readonly [number, number];

/** A local transform: position, rotation (radians, Euler order YXZ) and scale. */
export interface Xf {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  s?: V3;
}

/** Finish kinds (the part of a finish id before the first dot) and the slots they paint. */
const KIND_PARTS: Record<string, readonly Part[]> = {
  fabric: ['fabric'],
  leather: ['leather', 'fabric'],
  wood: ['wood'],
  cabinet: ['body'],
  counter: ['stone'],
  metal: ['metal'],
  tile: ['ceramic'],
  trim: ['body'],
  paint: ['body'],
  wall: ['body'],
  stone: ['stone'],
  exterior: ['body'],
};

/** A plain colour override for a slot's photo material (see Kit.tinted). */
export interface Tint {
  color: string;
  roughness: number;
}

/** One tinted copy per (shared base material, tint): a handful per session, never per item. */
const TINTED = new WeakMap<THREE.Material, Map<string, THREE.Material>>();

/** The slot's photo material in a plain tint colour, no pattern map; any other material (blueprint ink) as is. */
export function tintedMat(base: THREE.Material, t: Tint): THREE.Material {
  const std = base as THREE.MeshStandardMaterial;
  if (!std.isMeshStandardMaterial) return base;
  let per = TINTED.get(base);
  if (!per) TINTED.set(base, (per = new Map()));
  const key = `${t.color}|${t.roughness}`;
  let m = per.get(key);
  if (!m) {
    const c = std.clone();
    c.name = `${base.name || 'mat'}|tint${t.color}`;
    c.color.set(t.color);
    c.roughness = t.roughness;
    c.metalness = 0;
    c.map = null;
    c.bumpMap = null;
    c.normalMap = null;
    c.roughnessMap = null;
    per.set(key, (m = c));
  }
  return m;
}

export const finishKindOf = (finish: string) => finish.split('.')[0];

function matOf(xf: Xf): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(xf.rx ?? 0, xf.ry ?? 0, xf.rz ?? 0, 'YXZ'));
  const s = xf.s ? new THREE.Vector3(xf.s[0], xf.s[1], xf.s[2]) : new THREE.Vector3(1, 1, 1);
  return new THREE.Matrix4().compose(new THREE.Vector3(xf.x ?? 0, xf.y ?? 0, xf.z ?? 0), q, s);
}

/** Box-projected UVs in metres from the (already transformed) positions and normals. */
function metreUVs(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (ay >= ax && ay >= az) (uv[i * 2] = x), (uv[i * 2 + 1] = z);
    else if (ax >= az) (uv[i * 2] = z), (uv[i * 2 + 1] = y);
    else (uv[i * 2] = x), (uv[i * 2 + 1] = y);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** Same attribute set on every piece (non-indexed position + normal + uv), so they merge. */
function normalise(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const flat = g.userData.flat === true;
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  for (const name of Object.keys(out.attributes)) if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  // Non-indexed + recomputed = one normal per face: crisp facets (prisms, umbrella panels).
  if (flat || !out.getAttribute('normal')) out.computeVertexNormals();
  out.clearGroups();
  out.morphAttributes = {};
  metreUVs(out);
  return out;
}

function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (list.length === 1) return list[0];
  const m = mergeGeometries(list, false);
  if (!m) return list[0];
  for (const g of list) g.dispose();
  return m;
}

/** A shape from points (and optional holes) in the extrusion plane. */
export function shapeOf(pts: readonly P2[], holes: readonly (readonly P2[])[] = []): THREE.Shape {
  const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
  return s;
}

/** Points on an ellipse (counter-clockwise), for plan-extruded round things. */
export function ellipsePts(rx: number, rz: number, n = 32, cx = 0, cz = 0): P2[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [cx + Math.cos(a) * rx, cz + Math.sin(a) * rz] as const;
  });
}

/** Points of a rounded rectangle centred at (cx, cy), corner radius r, `n` points per corner. */
export function rrectPts(w: number, h: number, r: number, n = 4, cx = 0, cy = 0): P2[] {
  r = Math.max(0, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4));
  if (r <= 1e-4) return [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
  const out: P2[] = [];
  const corners: [number, number, number][] = [
    [cx + w / 2 - r, cy - h / 2 + r, -Math.PI / 2],
    [cx + w / 2 - r, cy + h / 2 - r, 0],
    [cx - w / 2 + r, cy + h / 2 - r, Math.PI / 2],
    [cx - w / 2 + r, cy - h / 2 + r, Math.PI],
  ];
  for (const [x, y, a0] of corners) for (let i = 0; i <= n; i++) {
    const a = a0 + (i / n) * (Math.PI / 2);
    out.push([x + Math.cos(a) * r, y + Math.sin(a) * r]);
  }
  return out;
}

/** Small deterministic random numbers (mulberry32). */
export function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export class Kit {
  readonly w: number;
  readonly d: number;
  readonly h: number;
  readonly lod: 0 | 1 | 2;
  /** Seeded by the catalog id and size, so every copy of a piece looks the same. */
  readonly rand: () => number;
  private readonly buckets = new Map<string, { part: Part; tint?: Tint; list: THREE.BufferGeometry[] }>();
  private tintNow: Tint | undefined;
  private readonly stack: THREE.Matrix4[] = [new THREE.Matrix4()];
  private readonly kids: { kit: Kit; xf: Xf; name: string; data: Record<string, unknown> }[] = [];

  constructor(
    readonly item: Item,
    readonly ctx: BuildCtx,
    /** Slots that take the item's finish when its kind is not one KIND_PARTS knows. */
    readonly follows: readonly Part[] = [],
    readonly tagKind: 'item' | 'opening' = 'item',
  ) {
    this.w = item.size.w;
    this.d = item.size.d;
    this.h = item.size.h;
    this.lod = ctx.lod;
    this.rand = rng(hashStr(`${item.type}:${item.size.w.toFixed(2)}:${item.size.d.toFixed(2)}:${item.size.h.toFixed(2)}`));
  }

  /** Segments for round things at this detail level. */
  seg(n: number): number {
    return Math.max(4, Math.round(n * (this.lod === 0 ? 0.5 : this.lod === 2 ? 1.5 : 1)));
  }

  /** The finish to hand ctx.mat for a slot: the item's finish when it applies to that slot. */
  finishFor(part: Part): string | undefined {
    const f = this.item.finish;
    if (!f) return undefined;
    const parts = KIND_PARTS[finishKindOf(f)];
    if (parts) return parts.includes(part) ? f : undefined;
    return this.follows.includes(part) ? f : undefined;
  }

  /** Run `fn` with an extra local transform (nested calls compose). */
  at(xf: Xf, fn: () => void): this {
    this.stack.push(this.stack[this.stack.length - 1].clone().multiply(matOf(xf)));
    try {
      fn();
    } finally {
      this.stack.pop();
    }
    return this;
  }

  /**
   * Run `fn` with every piece it adds re-coloured (photo mode only; blueprint ink is unchanged): same slot and tag,
   * so contracts and plan styling see the slot, but its own plain colour (pot soil in the 'pot' slot, not wood).
   */
  tinted(color: string, roughness: number, fn: () => void): this {
    const was = this.tintNow;
    this.tintNow = { color, roughness };
    try {
      fn();
    } finally {
      this.tintNow = was;
    }
    return this;
  }

  /** Add a geometry (in the current local frame) to a slot. */
  add(part: Part, geo: THREE.BufferGeometry, xf?: Xf): this {
    if (xf) geo.applyMatrix4(matOf(xf));
    geo.applyMatrix4(this.stack[this.stack.length - 1]);
    const t = this.tintNow;
    const key = t ? `${part}|${t.color}|${t.roughness}` : part;
    const b = this.buckets.get(key);
    if (b) b.list.push(geo);
    else this.buckets.set(key, { part, tint: t, list: [geo] });
    return this;
  }

  /** A box, bottom at y, centred on x/z. */
  box(part: Part, w: number, h: number, d: number, x = 0, y = 0, z = 0): this {
    if (w <= 0 || h <= 0 || d <= 0) return this;
    return this.add(part, new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z));
  }

  /** A box with rounded edges (radius r), bottom at y. */
  rbox(part: Part, w: number, h: number, d: number, x = 0, y = 0, z = 0, r = 0.02): this {
    if (w <= 0 || h <= 0 || d <= 0) return this;
    const rr = Math.min(r, w / 2, h / 2, d / 2) * 0.98;
    if (rr < 0.0015) return this.box(part, w, h, d, x, y, z);
    const segs = this.lod === 0 ? 1 : this.lod === 2 ? 4 : 2;
    return this.add(part, new RoundedBoxGeometry(w, h, d, segs, rr).translate(x, y + h / 2, z));
  }

  /** A vertical cylinder or cone, bottom at y. */
  cyl(part: Part, rTop: number, rBot: number, h: number, x = 0, y = 0, z = 0, seg = 24): this {
    if (h <= 0) return this;
    return this.add(part, new THREE.CylinderGeometry(Math.max(rTop, 1e-4), Math.max(rBot, 1e-4), h, this.seg(seg)).translate(x, y + h / 2, z));
  }

  /** A flat-faced prism / pyramid with exactly `sides` faces (tapered square legs, umbrella canopies), bottom at y. */
  prism(part: Part, sides: number, rTop: number, rBot: number, h: number, x = 0, y = 0, z = 0, rot = Math.PI / sides): this {
    if (h <= 0) return this;
    const g = new THREE.CylinderGeometry(Math.max(rTop, 1e-4), Math.max(rBot, 1e-4), h, sides, 1, false, rot);
    g.userData.flat = true;
    return this.add(part, g.translate(x, y + h / 2, z));
  }

  /** A body of revolution around a vertical axis at (x, z); pts = [radius, height] from the bottom up. */
  lathe(part: Part, pts: readonly P2[], x = 0, y = 0, z = 0, seg = 32, sharp = false): this {
    const n = this.seg(seg);
    const v = pts.map(([r, h]) => new THREE.Vector2(Math.max(r, 1e-4), h));
    if (!sharp) return this.add(part, new THREE.LatheGeometry(v, n).translate(x, y, z));
    for (let i = 0; i < v.length - 1; i++) {
      if (v[i].distanceTo(v[i + 1]) < 1e-5) continue;
      this.add(part, new THREE.LatheGeometry([v[i], v[i + 1]], n).translate(x, y, z));
    }
    return this;
  }

  /** A round rod from a to b, radius r0 at a and r1 at b (tapered legs, struts). */
  rod(part: Part, a: V3, b: V3, r0: number, r1 = r0, seg = 10): this {
    const A = new THREE.Vector3(a[0], a[1], a[2]);
    const B = new THREE.Vector3(b[0], b[1], b[2]);
    const len = A.distanceTo(B);
    if (len < 1e-5) return this;
    const g = new THREE.CylinderGeometry(Math.max(r1, 1e-4), Math.max(r0, 1e-4), len, this.seg(seg));
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
    g.applyMatrix4(new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
    return this.add(part, g);
  }

  /** A square-section bar from a to b (frames, slats seen end-on), side t. */
  bar(part: Part, a: V3, b: V3, t: number, t2 = t): this {
    const A = new THREE.Vector3(a[0], a[1], a[2]);
    const B = new THREE.Vector3(b[0], b[1], b[2]);
    const len = A.distanceTo(B);
    if (len < 1e-5) return this;
    const g = new THREE.BoxGeometry(t, len, t2);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
    g.applyMatrix4(new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
    return this.add(part, g);
  }

  /** A tube along a smooth curve through pts (faucets, lamp arms, rails). */
  tube(part: Part, pts: readonly V3[], r: number, seg = 24, radial = 8): this {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])), false, 'centripetal');
    return this.add(part, new THREE.TubeGeometry(curve, this.seg(seg), r, Math.max(4, this.seg(radial)), false));
  }

  /** An ellipsoid centred at (x, y, z). */
  ball(part: Part, rx: number, ry: number, rz: number, x = 0, y = 0, z = 0, seg = 20): this {
    const n = this.seg(seg);
    return this.add(part, new THREE.SphereGeometry(1, n, Math.max(4, Math.round(n * 0.7))).scale(rx, ry, rz).translate(x, y, z));
  }

  /** A ring (torus) centred at (x, y, z); axis 'y' lies flat, 'z' faces the front, 'x' faces the side. */
  ring(part: Part, R: number, r: number, x = 0, y = 0, z = 0, axis: 'x' | 'y' | 'z' = 'y', seg = 32): this {
    const g = new THREE.TorusGeometry(R, r, Math.max(4, this.seg(6)), this.seg(seg));
    if (axis === 'y') g.rotateX(Math.PI / 2);
    else if (axis === 'x') g.rotateY(Math.PI / 2);
    return this.add(part, g.translate(x, y, z));
  }

  /** A flat disc (both faces not needed: it faces +y for 'y', +z for 'z'). */
  disc(part: Part, r: number, x = 0, y = 0, z = 0, axis: 'y' | 'z' | '-y' = 'y', seg = 32): this {
    const g = new THREE.CircleGeometry(r, this.seg(seg));
    if (axis === 'y') g.rotateX(-Math.PI / 2);
    else if (axis === '-y') g.rotateX(Math.PI / 2);
    return this.add(part, g.translate(x, y, z));
  }

  /**
   * A profile extruded straight. plane 'xy': a front profile (x right, y up), extruded `depth` along z, centred on z.
   * plane 'zy': a side profile (z front, y up), extruded `depth` along x, centred on x.
   */
  extrude(part: Part, shape: THREE.Shape, depth: number, plane: 'xy' | 'zy', x = 0, y = 0, z = 0, curveSeg = 12): this {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: this.seg(curveSeg) });
    if (plane === 'xy') g.translate(0, 0, -depth / 2);
    else {
      // shape x -> +z, shape y -> +y, extrusion -> -x (a proper rotation, so faces stay outward)
      g.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0)));
      g.translate(depth / 2, 0, 0);
    }
    return this.add(part, g.translate(x, y, z));
  }

  /**
   * A raised panel: a w x h rectangle (centre x, bottom y) on a face at z, with 45-degree chamfered edges, standing
   * `t` proud toward +z (or -z when face = -1). The chamfer reads as a clean outline at any zoom.
   */
  raisedPanel(part: Part, w: number, h: number, x: number, y: number, z: number, face: 1 | -1 = 1, t = 0.012): this {
    const b = Math.min(t, w / 4, h / 4);
    if (w <= 2 * b || h <= 2 * b) return this;
    const s = shapeOf([[-w / 2 + b, b], [w / 2 - b, b], [w / 2 - b, h - b], [-w / 2 + b, h - b]]);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.002, bevelEnabled: true, bevelThickness: t, bevelSize: b, bevelSegments: 1, curveSegments: 1 });
    g.translate(0, 0, -0.001); // centred: half embedded in the leaf, t proud of the face
    g.userData.flat = true;
    if (face < 0) g.rotateY(Math.PI);
    return this.add(part, g.translate(x, y, z));
  }

  /** A plan outline (points [x, z], +z = front) with optional holes, extruded up `h` from y. */
  slab(part: Part, outline: readonly P2[], h: number, y = 0, holes: readonly (readonly P2[])[] = []): this {
    if (h <= 0 || outline.length < 3) return this;
    const flip = (pts: readonly P2[]) => pts.map(([x, z]) => [x, -z] as const);
    const g = new THREE.ExtrudeGeometry(shapeOf(flip(outline), holes.map(flip)), { depth: h, bevelEnabled: false, curveSegments: 1 });
    // shape x -> x, shape y -> -z, extrusion -> +y (det +1)
    g.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0)));
    return this.add(part, g.translate(0, y, 0));
  }

  /**
   * A separate sub-group (a door leaf, a sliding panel) positioned by `xf` in item space. Its geometry is built in
   * its own frame. `data` lands on the group's userData (setOpen() reads `leaf`).
   */
  child(name: string, xf: Xf, data: Record<string, unknown>, fn: (k: Kit) => void): this {
    const kit = new Kit(this.item, this.ctx, this.follows, this.tagKind);
    fn(kit);
    this.kids.push({ kit, xf, name, data });
    return this;
  }

  /** One mesh per slot, plus the sub-groups. */
  done(): THREE.Group {
    const g = new THREE.Group();
    for (const { part, tint, list } of this.buckets.values()) {
      const geo = merge(list.map(normalise));
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      const base = this.ctx.mat(part, this.finishFor(part));
      const mesh = new THREE.Mesh(geo, tint ? tintedMat(base, tint) : base);
      mesh.name = part;
      mesh.userData.tag = { kind: this.tagKind, part };
      mesh.castShadow = part !== 'glass' && part !== 'water';
      mesh.receiveShadow = true;
      g.add(mesh);
    }
    for (const { kit, xf, name, data } of this.kids) {
      const c = kit.done();
      c.name = name;
      c.position.set(xf.x ?? 0, xf.y ?? 0, xf.z ?? 0);
      c.rotation.set(xf.rx ?? 0, xf.ry ?? 0, xf.rz ?? 0, 'YXZ');
      c.userData.rest = { position: c.position.clone(), rotation: c.rotation.clone() };
      Object.assign(c.userData, data);
      g.add(c);
    }
    return g;
  }
}
