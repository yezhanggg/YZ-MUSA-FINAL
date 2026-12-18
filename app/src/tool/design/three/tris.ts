// A small triangle collector for the building shell (walls, roof, slabs). Faces go into named groups (one material
// each); every face gets flat normals that point to the side the caller says is "out", so winding never has to be
// thought about. UVs are in metres (world scale), which is what the procedural finish textures expect.
// Pure: three.js maths and BufferGeometry only, no WebGL, so it runs in the unit tests.
import * as THREE from 'three';

export type V3 = [number, number, number];
type UV = [number, number];

interface Bucket { pos: number[]; nrm: number[]; uv: number[] }

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export class TriSink<G extends string> {
  private buckets = new Map<G, Bucket>();
  constructor(private order: readonly G[]) {}

  /** One triangle; `out` is any vector on the side the face should face. Degenerate triangles are dropped. */
  tri(g: G, p: [V3, V3, V3], out: V3, uv?: [UV, UV, UV]) {
    let [a, b, c] = p;
    let [ua, ub, uc] = uv ?? [[0, 0], [0, 0], [0, 0]];
    let n = cross(sub(b, a), sub(c, a));
    const l = Math.hypot(n[0], n[1], n[2]);
    if (l < 1e-10) return;
    if (dot(n, out) < 0) {
      [b, c] = [c, b];
      [ub, uc] = [uc, ub];
      n = [-n[0], -n[1], -n[2]];
    }
    n = [n[0] / l, n[1] / l, n[2] / l];
    let bk = this.buckets.get(g);
    if (!bk) this.buckets.set(g, (bk = { pos: [], nrm: [], uv: [] }));
    for (const v of [a, b, c]) bk.pos.push(v[0], v[1], v[2]);
    for (let i = 0; i < 3; i++) bk.nrm.push(n[0], n[1], n[2]);
    for (const t of [ua, ub, uc]) bk.uv.push(t[0], t[1]);
  }

  /** A planar convex polygon (fan triangulated). */
  poly(g: G, pts: V3[], out: V3, uv?: UV[]) {
    for (let i = 1; i + 1 < pts.length; i++) {
      this.tri(g, [pts[0], pts[i], pts[i + 1]], out, uv ? [uv[0], uv[i], uv[i + 1]] : undefined);
    }
  }

  /** Triangle count per group (tests). */
  count(g: G) {
    return (this.buckets.get(g)?.pos.length ?? 0) / 9;
  }

  /**
   * One BufferGeometry with a draw group per named group, in `order` (group index = position in `order`, empty groups
   * are kept as zero-length so material arrays line up). Null when nothing was added.
   */
  geometry(): THREE.BufferGeometry | null {
    const pos: number[] = [], nrm: number[] = [], uv: number[] = [];
    const ranges: [number, number][] = [];
    for (const g of this.order) {
      const bk = this.buckets.get(g);
      const start = pos.length / 3;
      if (bk) {
        for (const v of bk.pos) pos.push(v);
        for (const v of bk.nrm) nrm.push(v);
        for (const v of bk.uv) uv.push(v);
      }
      ranges.push([start, pos.length / 3 - start]);
    }
    if (!pos.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    ranges.forEach(([s, c], i) => geo.addGroup(s, c, i));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }
}
