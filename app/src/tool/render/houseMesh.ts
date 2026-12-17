// Geometry of the houses (houseGen.ts specs) for the live 3D views, merged into four meshes for the whole scene:
//   walls   facades with the openings cut out, reveals, chimneys, dormer walls, bay windows, brick porch knee walls. Attributes
//           for the wall shader (houseLook.ts): color / wallCol2 (lower and upper material colour, linear),
//           wallUv (metres along the wall, metres above the local ground), wallMat (lower id, upper id, z where the
//           upper material starts, first floor z), wallRnd (per house).
//   roofs   roof planes (gable, gambrel, shed, hip, flat), dormer roofs and porch roofs: color, uv (metres along the
//           eave, down the slope), roofMat (0 shingle, 1 slate, 2 metal, 3 roll, 4 tile).
//   trim    sills, lintels, casings, fascia, cornices, coping, porches, steps, chimney caps: plain vertex colours.
//   glass   the windows and doors themselves, set in the reveal: color (sash or door colour), opening (x, y metres
//           in the opening, its width and height), opInfo (kind: 0 window, 1 door, 2 garage, 3 basement, 4 six-over-six
//           window; random per opening).
// Houses farther than `lodFar` metres from the frame's origin skip reveals, sills, lintels and casings.
// Plan metres (x east, y north), z up, as ground.ts. Pure (three.js geometry only), so it runs in the unit tests.
import * as THREE from 'three';
import { SINK, type Extruded } from './buildings';
import type { P2 } from './ground';
import { profileBreaks, profileZ, wallTop, type HouseSpec, type WallMat } from './houseGen';

export const WALL_IDS: Record<WallMat, number> = { brick: 0, siding: 1, stucco: 2, stone: 3, concrete: 4, log: 5 };
export const ROOF_IDS = { shingle: 0, slate: 1, metal: 2, roll: 3, tile: 4 } as const;
const KIND_IDS = { window: 0, door: 1, garage: 2, basement: 3, attic: 0 } as const;

type V3 = [number, number, number];

const lin = (hex: string): V3 => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};

class Buf {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  extra: Record<string, { size: number; data: number[] }> = {};
  constructor(spec: Record<string, number> = {}) {
    for (const [k, size] of Object.entries(spec)) this.extra[k] = { size, data: [] };
  }
  /** A triangle, wound counter-clockwise when seen from the side `n` points to. */
  tri(p: V3[], n: V3, col: V3, ex: Record<string, number[][]> = {}) {
    const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const e2 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const d = c[0] * n[0] + c[1] * n[1] + c[2] * n[2];
    if (Math.abs(d) < 1e-12 && c[0] * c[0] + c[1] * c[1] + c[2] * c[2] < 1e-14) return;
    const order = d >= 0 ? [0, 1, 2] : [0, 2, 1];
    for (const k of order) {
      this.pos.push(p[k][0], p[k][1], p[k][2]);
      this.nor.push(n[0], n[1], n[2]);
      this.col.push(col[0], col[1], col[2]);
      for (const [name, vals] of Object.entries(ex)) this.extra[name].data.push(...vals[k]);
    }
  }
  quad(p: V3[], n: V3, col: V3, ex: Record<string, number[][]> = {}) {
    const pick = (ids: number[]) => Object.fromEntries(Object.entries(ex).map(([k, v]) => [k, ids.map((i) => v[i])]));
    this.tri([p[0], p[1], p[2]], n, col, pick([0, 1, 2]));
    this.tri([p[0], p[2], p[3]], n, col, pick([0, 2, 3]));
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    for (const [k, v] of Object.entries(this.extra)) g.setAttribute(k, new THREE.Float32BufferAttribute(v.data, v.size));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/** A frame on a wall: origin (plan), along d, out n (both unit, plan). */
interface WallFrame {
  o: P2;
  d: P2;
  n: P2;
}
const at = (f: WallFrame, u: number, w: number, z: number): V3 => [f.o[0] + f.d[0] * u + f.n[0] * w, f.o[1] + f.d[1] * u + f.n[1] * w, z];
const n3 = (p: P2, z = 0): V3 => [p[0], p[1], z];

export interface HouseMeshOptions {
  /** Houses farther than this from the origin get the plain detail level. */
  lodFar?: number;
}

export interface HouseGeometry {
  walls: THREE.BufferGeometry;
  roofs: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  bounds: Extruded[];
}

/** Box faces (no bottom) in a wall frame: u0..u1 along, w0..w1 out, z0..z1. */
function box(b: Buf, f: WallFrame, u0: number, u1: number, w0: number, w1: number, z0: number, z1: number, col: V3, ex?: (p: V3[], n: V3, uz: number[][]) => Record<string, number[][]>) {
  const c = (u: number, w: number, z: number) => at(f, u, w, z);
  const faces: { p: V3[]; n: V3; uz: number[][] }[] = [
    { p: [c(u0, w1, z0), c(u1, w1, z0), c(u1, w1, z1), c(u0, w1, z1)], n: n3(f.n), uz: [[u0, z0], [u1, z0], [u1, z1], [u0, z1]] },
    { p: [c(u1, w0, z0), c(u0, w0, z0), c(u0, w0, z1), c(u1, w0, z1)], n: n3([-f.n[0], -f.n[1]]), uz: [[u1, z0], [u0, z0], [u0, z1], [u1, z1]] },
    { p: [c(u1, w1, z0), c(u1, w0, z0), c(u1, w0, z1), c(u1, w1, z1)], n: n3(f.d), uz: [[w1, z0], [w0, z0], [w0, z1], [w1, z1]] },
    { p: [c(u0, w0, z0), c(u0, w1, z0), c(u0, w1, z1), c(u0, w0, z1)], n: n3([-f.d[0], -f.d[1]]), uz: [[w0, z0], [w1, z0], [w1, z1], [w0, z1]] },
    { p: [c(u0, w0, z1), c(u0, w1, z1), c(u1, w1, z1), c(u1, w0, z1)], n: [0, 0, 1], uz: [[u0, w0], [u0, w1], [u1, w1], [u1, w0]] },
  ];
  for (const fc of faces) b.quad(fc.p, fc.n, col, ex ? ex(fc.p, fc.n, fc.uz) : {});
}

/** Clip a polygon in (s, t) to lo <= t <= hi; edges made by the cut are flagged. */
function clipBand(poly: P2[], lo: number, hi: number): { pts: P2[]; cut: boolean[] } {
  const clip = (pts: P2[], cutIn: boolean[], keep: (t: number) => boolean, at_: number) => {
    const out: P2[] = [], cut: boolean[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ia = keep(a[1]), ib = keep(b[1]);
      if (ia) {
        out.push(a);
        cut.push(ib ? cutIn[i] : false);
      }
      if (ia !== ib) {
        const k = (at_ - a[1]) / (b[1] - a[1]);
        out.push([a[0] + (b[0] - a[0]) * k, at_]);
        // the new point starts a cut edge when leaving the kept side
        cut.push(ia ? true : cutIn[i]);
      }
    }
    return { pts: out, cut };
  };
  let r = { pts: poly, cut: poly.map(() => false) };
  if (Number.isFinite(lo)) r = clip(r.pts, r.cut, (t) => t >= lo - 1e-9, lo);
  if (Number.isFinite(hi)) r = clip(r.pts, r.cut, (t) => t <= hi + 1e-9, hi);
  return r;
}

/** Signed area in 2D. */
const area2 = (r: P2[]) => r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2;

/**
 * Houses as merged geometry. `groundAt` gives scene z at a plan point (the same as the specs were made with).
 */
export function houseGeometry(specs: HouseSpec[], groundAt: (x: number, y: number) => number, opts: HouseMeshOptions = {}): HouseGeometry {
  const lodFar = opts.lodFar ?? 80;
  const walls = new Buf({ wallCol2: 3, wallUv: 2, wallMat: 4, wallRnd: 1 });
  const roofs = new Buf({ roofUv: 2, roofMat: 1 });
  const trim = new Buf();
  const glass = new Buf({ opening: 4, opInfo: 2 });
  const bounds: Extruded[] = [];

  for (const s of specs) {
    const G = s.ground;
    const base = s.groundLow - SINK;
    const ring = s.ring;
    const n = ring.length;
    const cx = ring.reduce((a, p) => a + p[0], 0) / n, cy = ring.reduce((a, p) => a + p[1], 0) / n;
    const near = Math.hypot(cx, cy) < lodFar;
    bounds.push({ key: s.key, baseZ: base, topZ: G + s.ridge, groundLow: s.groundLow, groundHigh: s.groundHigh });
    const lower = WALL_IDS[s.wall.mat];
    const upper = s.wall.upper ? WALL_IDS[s.wall.upper] : lower;
    const splitZ = s.wall.upper ? G + s.floor + s.storeyH - 0.05 : 1e6;
    const floorZ = G + s.floor;
    const cLow = lin(s.wall.color), cUp = lin(s.wall.upperColor ?? s.wall.color);
    const trimC = lin(s.wall.trim), sashC = lin(s.wall.sash), doorC = lin(s.wall.door);
    const lintelC = s.wall.lintel ? lin(s.wall.lintel) : null;
    const shutC = s.wall.shutters ? lin(s.wall.shutters) : null;
    const masonry = s.wall.mat === 'brick' || s.wall.mat === 'stone' || s.wall.mat === 'concrete';
    const depth = !near ? 0.02 : masonry ? 0.13 : 0.08;
    /** Wall attributes for points (u along, z absolute) of a wall frame. */
    const wallEx = (pts: V3[], uz: number[][], matLo = lower, matUp = upper, split = splitZ, fl = floorZ) => ({
      wallCol2: pts.map(() => cUp),
      wallUv: pts.map((p, i) => [uz[i][0], p[2] - groundAt(p[0], p[1])]),
      wallMat: pts.map(() => [matLo, matUp, split, fl]),
      wallRnd: pts.map(() => [s.seed]),
    });
    const brickEx = (p: V3[], _n: V3, uz: number[][]) => ({ ...wallEx(p, uz, 0, 0, 1e6, -1e6), wallCol2: p.map(() => lin(s.wall.mat === 'brick' ? s.wall.color : '#86483a')) });
    const chimneyCol = lin(s.wall.mat === 'brick' ? s.wall.color : '#86483a');

    /** A planar wall polygon (u, z) with rectangular holes, in a wall frame. */
    const facade = (f: WallFrame, contour: P2[], holes: P2[][], colour = cLow, ex = wallEx) => {
      const c2 = contour.map((p) => new THREE.Vector2(p[0], p[1]));
      const h2 = holes.map((h) => h.map((p) => new THREE.Vector2(p[0], p[1])));
      const all = [...contour, ...holes.flat()];
      let tris: number[][];
      try {
        tris = THREE.ShapeUtils.triangulateShape(c2, h2);
      } catch {
        tris = THREE.ShapeUtils.triangulateShape(c2, []);
      }
      const nn = n3(f.n);
      for (const t of tris) {
        const p = t.map((i) => at(f, all[i][0], 0, all[i][1]));
        const uz = t.map((i) => all[i]);
        const e = ex(p, uz);
        walls.tri(p, nn, colour, e as Record<string, number[][]>);
      }
    };

    /** An opening set into a wall: reveals, the sash/door, sill and head. */
    const opening = (f: WallFrame, u: number, w: number, z0: number, h: number, kind: number, rnd: number, sill: boolean) => {
      const u0 = u - w / 2, u1 = u + w / 2, z1 = z0 + h;
      if (near) {
        // reveals (wall material), facing into the opening
        const rv = (p: V3[], nrm: V3, uz: number[][]) => walls.quad(p, nrm, cLow, wallEx(p, uz) as Record<string, number[][]>);
        rv([at(f, u0, 0, z0), at(f, u0, -depth, z0), at(f, u0, -depth, z1), at(f, u0, 0, z1)], n3(f.d), [[u0, z0], [u0 + depth, z0], [u0 + depth, z1], [u0, z1]]);
        rv([at(f, u1, -depth, z0), at(f, u1, 0, z0), at(f, u1, 0, z1), at(f, u1, -depth, z1)], n3([-f.d[0], -f.d[1]]), [[u1 - depth, z0], [u1, z0], [u1, z1], [u1 - depth, z1]]);
        rv([at(f, u0, 0, z1), at(f, u0, -depth, z1), at(f, u1, -depth, z1), at(f, u1, 0, z1)], [0, 0, -1], [[u0, z1], [u0, z1 + depth], [u1, z1 + depth], [u1, z1]]);
        if (kind === 1 || kind === 2) rv([at(f, u0, -depth, z0), at(f, u0, 0, z0), at(f, u1, 0, z0), at(f, u1, -depth, z0)], [0, 0, 1], [[u0, z0 - depth], [u0, z0], [u1, z0], [u1, z0 - depth]]);
        else trim.quad([at(f, u0, -depth, z0), at(f, u0, 0, z0), at(f, u1, 0, z0), at(f, u1, -depth, z0)], [0, 0, 1], lintelC ?? trimC);
        if (sill) box(trim, f, u0 - 0.06, u1 + 0.06, -0.01, 0.06, z0 - 0.07, z0, lintelC ?? trimC);
        if (lintelC && kind !== 2) box(trim, f, u0 - 0.1, u1 + 0.1, -0.01, 0.015, z1, z1 + (kind === 1 ? 0.22 : 0.17), lintelC);
        else if (!lintelC && kind !== 3) {
          // casing boards round the opening on siding and stucco
          box(trim, f, u0 - 0.1, u0, -0.01, 0.025, z0, z1 + 0.1, trimC);
          box(trim, f, u1, u1 + 0.1, -0.01, 0.025, z0, z1 + 0.1, trimC);
          box(trim, f, u0 - 0.12, u1 + 0.12, -0.01, 0.035, z1, z1 + 0.14, trimC);
        }
      }
      if (near && shutC && (kind === 0 || kind === 4) && h > 1.0) {
        const sw = Math.min(0.45, w * 0.5);
        box(trim, f, u0 - 0.06 - sw, u0 - 0.06, 0, 0.03, z0, z1, shutC);
        box(trim, f, u1 + 0.06, u1 + 0.06 + sw, 0, 0.03, z0, z1, shutC);
      }
      const d = near ? -depth : 0.015;
      const nn = n3(f.n);
      const col = kind === 1 || kind === 2 ? doorC : sashC;
      const ex = {
        opening: [[0, 0, w, h], [w, 0, w, h], [w, h, w, h], [0, h, w, h]],
        opInfo: [[kind, rnd], [kind, rnd], [kind, rnd], [kind, rnd]],
      };
      glass.quad([at(f, u0, d, z0), at(f, u1, d, z0), at(f, u1, d, z1), at(f, u0, d, z1)], nn, col, ex);
    };

    // ---- facades
    const rnd = (i: number) => ((Math.sin((s.seed * 1000 + i) * 12.9898) * 43758.5453) % 1 + 1) % 1;
    let opi = 0;
    for (let e = 0; e < n; e++) {
      const a = ring[e], b = ring[(e + 1) % n];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 0.02) continue;
      const d: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const f: WallFrame = { o: a, d, n: [d[1], -d[0]] };
      // the top along the edge, with the roof profile's bends
      const tops: P2[] = [[0, G + wallTop(s, a)], [L, G + wallTop(s, b)]];
      // (a hip's closed end, roof.closed, runs up to the ridge like a gable; its hipped ends stay at the eave)
      if (s.roof.form === 'gable' || s.roof.form === 'gambrel' || (s.roof.form === 'hip' && s.roof.closed?.length)) {
        const v: P2 = [-s.roof.axis[1], s.roof.axis[0]];
        const ta = (a[0] - s.roof.center[0]) * v[0] + (a[1] - s.roof.center[1]) * v[1];
        const tb = (b[0] - s.roof.center[0]) * v[0] + (b[1] - s.roof.center[1]) * v[1];
        for (const br of profileBreaks(s)) {
          if ((ta - br) * (tb - br) < 0) {
            const k = (br - ta) / (tb - ta);
            const p: P2 = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
            tops.push([L * k, G + (s.roof.form === 'hip' ? wallTop(s, p) : profileZ(s, br))]);
          }
        }
      }
      tops.sort((x, y) => x[0] - y[0]);
      const contour: P2[] = [[0, base], [L, base], ...[...tops].reverse()];
      const ops = s.openings.filter((o) => o.edge === e);
      const holes: P2[][] = [];
      const keep: typeof ops = [];
      for (const o of ops) {
        const z0 = G + o.z, z1 = z0 + o.h;
        if (o.u - o.w / 2 < 0.05 || o.u + o.w / 2 > L - 0.05 || z0 < base + 0.05) continue;
        if (keep.some((k) => Math.abs(k.u - o.u) < (k.w + o.w) / 2 + 0.05 && G + k.z < z1 && G + k.z + k.h > z0)) continue;
        keep.push(o);
        holes.push([[o.u - o.w / 2, z0], [o.u + o.w / 2, z0], [o.u + o.w / 2, z1], [o.u - o.w / 2, z1]]);
      }
      facade(f, contour, holes);
      for (const o of keep) opening(f, o.u, o.w, G + o.z, o.h, o.kind === 'window' && o.lites === 6 ? 4 : KIND_IDS[o.kind], rnd(opi++), o.kind === 'window' || o.kind === 'attic' || o.kind === 'basement');
      // coping on flat roofs; cornice on the front
      if (s.roof.form === 'flat') {
        const top = G + s.eave + s.roof.parapet;
        box(trim, f, 0, L, -0.25, 0.04, top - 0.02, top + 0.06, s.wall.mat === 'brick' ? lin('#8f877b') : trimC);
        if (s.roof.cornice && e === s.front) {
          const cc = lin(s.roof.corniceColor);
          box(trim, f, -0.12, L + 0.12, -0.02, 0.42, top - 0.05, top + 0.24, cc);
          box(trim, f, 0, L, -0.02, 0.06, top - 0.75, top - 0.05, cc);
          if (near) for (let u = 0.25; u < L - 0.1; u += 0.85) box(trim, f, u - 0.06, u + 0.06, 0.06, 0.36, top - 0.45, top - 0.05, cc);
        }
      }
    }

    // ---- roofs
    const roofCol = lin(s.roof.color);
    const rid = ROOF_IDS[s.roof.mat];
    const { axis, center, form } = s.roof;
    const v: P2 = [-axis[1], axis[0]];
    const toST = (p: P2): P2 => [(p[0] - center[0]) * axis[0] + (p[1] - center[1]) * axis[1], (p[0] - center[0]) * v[0] + (p[1] - center[1]) * v[1]];
    const fromST = (st: P2): P2 => [center[0] + axis[0] * st[0] + v[0] * st[1], center[1] + axis[1] * st[0] + v[1] * st[1]];
    const hl = Math.max(0.5, s.roof.length / 2), hw = Math.max(0.5, s.roof.width / 2);
    const oh = s.roof.overhang;
    const gutterC = s.wall.mat === 'brick' && s.wall.trim !== s.wall.sash ? lin('#3b3530') : lin('#e6e3db');
    const fascia = (p: V3, q: V3, out: P2, hgt = 0.2) => {
      trim.quad([p, q, [q[0], q[1], q[2] - hgt], [p[0], p[1], p[2] - hgt]], n3(out), trimC);
      // a gutter along level eaves, and a downspout at its end
      const el = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (Math.abs(p[2] - q[2]) < 0.03 && el > 1.5 && hgt >= 0.18) {
        const d: P2 = [(q[0] - p[0]) / el, (q[1] - p[1]) / el];
        const fr: WallFrame = { o: [p[0], p[1]], d, n: out };
        box(trim, fr, 0, el, 0, 0.13, p[2] - 0.17, p[2] - 0.03, gutterC);
        if (near && el > 3) {
          const x = q[0] - d[0] * 0.12 + out[0] * 0.07, y = q[1] - d[1] * 0.12 + out[1] * 0.07;
          // back to the wall line (the overhang)
          const back = oh;
          const wx = x - out[0] * back, wy = y - out[1] * back;
          const fr2: WallFrame = { o: [wx, wy], d, n: out };
          box(trim, fr2, -0.045, 0.045, -0.02, 0.07, groundAt(wx, wy) - 0.05, p[2] - 0.15, gutterC);
          box(trim, { o: [x, y], d, n: out }, -0.045, 0.045, -back - 0.02, 0.02, p[2] - 0.2, p[2] - 0.12, gutterC);
        }
      }
    };
    if (form === 'flat') {
      const z = G + s.eave;
      const tris = THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(p[0], p[1])), []);
      for (const t of tris) roofs.tri(t.map((i) => [ring[i][0], ring[i][1], z] as V3), [0, 0, 1], roofCol, { roofUv: t.map((i) => [ring[i][0], ring[i][1]]), roofMat: t.map(() => [rid]) });
    } else if (form === 'hip') {
      const slope = (s.ridge - s.eave) / hw;
      const ext = Math.max(0, hl - hw);
      // a closed end (party wall) carries the ridge right to its wall: no hip there, and no overhang past it
      const lo = s.roof.closed?.includes(-1) ? -hl - 0.01 : -ext, hi = s.roof.closed?.includes(1) ? hl + 0.01 : ext;
      const rp = ring.map((p) => {
        const st = toST(p);
        return fromST([Math.max(lo, Math.min(hi, st[0])), 0]);
      });
      const out = ring.map((p, i) => {
        const dx = p[0] - rp[i][0], dy = p[1] - rp[i][1];
        const l = Math.hypot(dx, dy) || 1;
        return [p[0] + (dx / l) * oh, p[1] + (dy / l) * oh] as P2;
      });
      const ze = G + s.eave - oh * slope, zr = G + s.ridge;
      const sl = (hw + oh) * Math.sqrt(1 + slope * slope);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const A: V3 = [out[i][0], out[i][1], ze], B: V3 = [out[j][0], out[j][1], ze];
        const RI: V3 = [rp[i][0], rp[i][1], zr], RJ: V3 = [rp[j][0], rp[j][1], zr];
        const ea = Math.hypot(B[0] - A[0], B[1] - A[1]);
        if (ea < 0.01) continue;
        const nrm = new THREE.Vector3().crossVectors(new THREE.Vector3(B[0] - A[0], B[1] - A[1], 0), new THREE.Vector3(RJ[0] - A[0], RJ[1] - A[1], RJ[2] - A[2]));
        if (nrm.z < 0) nrm.negate();
        nrm.normalize();
        // the closed end's face stands upright: the wall's gable fills it, no roofing and no gutter there
        if (nrm.z < 0.05 && s.roof.closed?.length) continue;
        const N: V3 = [nrm.x, nrm.y, nrm.z];
        const ex = (uvs: number[][]) => ({ roofUv: uvs, roofMat: uvs.map(() => [rid]) });
        if (Math.hypot(RI[0] - RJ[0], RI[1] - RJ[1]) < 0.02) roofs.tri([A, B, RI], N, roofCol, ex([[0, sl], [ea, sl], [ea / 2, 0]]));
        else {
          roofs.tri([A, B, RJ], N, roofCol, ex([[0, sl], [ea, sl], [ea, 0]]));
          roofs.tri([A, RJ, RI], N, roofCol, ex([[0, sl], [ea, 0], [0, 0]]));
        }
        const od: P2 = [(B[1] - A[1]) / ea, -(B[0] - A[0]) / ea];
        const outw: P2 = (od[0] * (A[0] - cx) + od[1] * (A[1] - cy)) >= 0 ? od : [-od[0], -od[1]];
        fascia(A, B, outw);
      }
    } else {
      // gable, gambrel, shed: bands across the ridge between the profile's bends
      const ks = (hl + oh) / hl, kt = (hw + oh) / hw;
      let st = ring.map(toST).map(([a_, b_]) => [a_ * ks, b_ * kt] as P2);
      if (area2(st) < 0) st = [...st].reverse();
      const brs = profileBreaks(s);
      const edges = [-Infinity, ...brs, Infinity];
      for (let k = 0; k < edges.length - 1; k++) {
        const band = clipBand(st, edges[k], edges[k + 1]);
        if (band.pts.length < 3) continue;
        const pts = band.pts;
        const z3 = pts.map(([a_, b_]) => {
          const p = fromST([a_, b_]);
          return [p[0], p[1], G + profileZ(s, b_)] as V3;
        });
        // the band is planar: one normal from its plane
        const tA = edges[k] === -Infinity ? -hw : edges[k], tB = edges[k + 1] === Infinity ? hw : edges[k + 1];
        const tm = (Math.max(tA, -hw - oh) + Math.min(tB, hw + oh)) / 2;
        const dzdt = (profileZ(s, tm + 0.01) - profileZ(s, tm - 0.01)) / 0.02;
        const nv = new THREE.Vector3(-v[0] * dzdt, -v[1] * dzdt, 1).normalize();
        const N: V3 = [nv.x, nv.y, nv.z];
        const cosp = 1 / Math.sqrt(1 + dzdt * dzdt);
        const tris = THREE.ShapeUtils.triangulateShape(pts.map((p) => new THREE.Vector2(p[0], p[1])), []);
        for (const t of tris) roofs.tri(t.map((i) => z3[i]), N, roofCol, { roofUv: t.map((i) => [pts[i][0], Math.abs(pts[i][1]) / cosp]), roofMat: t.map(() => [rid]) });
        // fascia under the band's outline edges (not under the cuts)
        for (let i = 0; i < pts.length; i++) {
          if (band.cut[i]) continue;
          const j = (i + 1) % pts.length;
          const A = z3[i], B = z3[j];
          const el = Math.hypot(B[0] - A[0], B[1] - A[1]);
          if (el < 0.05) continue;
          const od: P2 = [(B[1] - A[1]) / el, -(B[0] - A[0]) / el];
          fascia(A, B, od, 0.18);
        }
      }
    }

    // ---- dormers
    if ((form === 'gable') && s.dormers.length) {
      const rise = s.ridge - s.eave;
      const tAt = (z: number) => ((s.ridge - z) / rise) * hw; // |t| where the roof is at height z (above ground)
      for (const dm of s.dormers) {
        const zbRel = s.eave + 0.45;
        let ztRel = zbRel + dm.h + 0.55;
        if (ztRel > s.ridge - 0.35) ztRel = s.ridge - 0.35;
        const tf = tAt(zbRel), tt = tAt(ztRel);
        if (tf - tt < 0.4) continue;
        let zrRel = ztRel + (dm.w / 2) * Math.tan((38 * Math.PI) / 180);
        if (zrRel > s.ridge - 0.08) zrRel = s.ridge - 0.08;
        const tr = tAt(zrRel);
        const sg = dm.side;
        const P = (sv: number, tv: number, z: number): V3 => {
          const p = fromST([sv, sg * tv]);
          return [p[0], p[1], G + z];
        };
        const out: P2 = [v[0] * sg, v[1] * sg];
        // front face: frame with d along +s or -s so that n = out
        const dd: P2 = [out[1] * -1, out[0]]; // d such that [d1, -d0] = out
        const o0 = fromST([dm.s, sg * tf]);
        const fr: WallFrame = { o: [o0[0] - dd[0] * (dm.w / 2), o0[1] - dd[1] * (dm.w / 2)], d: dd, n: out };
        const wh = Math.min(dm.h, ztRel - zbRel - 0.4);
        const hz0 = G + zbRel + 0.25;
        const winW = Math.min(0.9, dm.w - 0.5);
        facade(fr, [[0, G + zbRel], [dm.w, G + zbRel], [dm.w, G + ztRel], [dm.w / 2, G + zrRel], [0, G + ztRel]], wh > 0.4 ? [[[dm.w / 2 - winW / 2, hz0], [dm.w / 2 + winW / 2, hz0], [dm.w / 2 + winW / 2, hz0 + wh], [dm.w / 2 - winW / 2, hz0 + wh]]] : [], s.wall.upper ? cUp : s.wall.mat === 'siding' ? cLow : lin('#d9d4c8'), (p, uz) => ({ ...wallEx(p, uz, 1, 1, 1e6, -1e6), wallCol2: p.map(() => (s.wall.upper ? cUp : cLow)) }));
        if (wh > 0.4) opening(fr, dm.w / 2, winW, hz0, wh, 0, rnd(opi++), true);
        // side cheeks
        for (const e of [-1, 1]) {
          const sv = dm.s + (e * dm.w) / 2;
          const nrm: V3 = [axis[0] * e, axis[1] * e, 0];
          const tri: V3[] = [P(sv, tf, zbRel), P(sv, tf, ztRel), P(sv, tt, ztRel)];
          walls.tri(tri, nrm, s.wall.upper ? cUp : s.wall.mat === 'siding' ? cLow : lin('#d9d4c8'), { ...wallEx(tri, [[tf, 0], [tf, 0], [tt, 0]], 1, 1, 1e6, -1e6), wallCol2: tri.map(() => cUp) } as Record<string, number[][]>);
          // roof plane
          const ov = 0.12;
          const q: V3[] = [P(sv + e * ov, tf + 0.15, ztRel - 0.06), P(dm.s, tf + 0.15, zrRel), P(dm.s, tr, zrRel), P(sv + e * ov, tt - 0.05, ztRel - 0.06)];
          const nv = new THREE.Vector3().crossVectors(
            new THREE.Vector3(q[1][0] - q[0][0], q[1][1] - q[0][1], q[1][2] - q[0][2]),
            new THREE.Vector3(q[3][0] - q[0][0], q[3][1] - q[0][1], q[3][2] - q[0][2]),
          );
          if (nv.z < 0) nv.negate();
          nv.normalize();
          roofs.quad(q, [nv.x, nv.y, nv.z], roofCol, { roofUv: [[0, 0], [dm.w / 2, 0], [dm.w / 2, tf - tr], [0, tf - tt]], roofMat: q.map(() => [rid]) });
          fascia(q[0], q[1], out, 0.12);
        }
      }
    }

    // ---- chimney
    if (s.chimney) {
      const c = s.chimney;
      const f: WallFrame = { o: [c.at[0] - axis[0] * (c.d / 2), c.at[1] - axis[1] * (c.d / 2)], d: axis, n: v };
      const zLow = G + (form === 'flat' ? s.eave : Math.max(s.eave, wallTop(s, c.at) - 0.6)) - 0.2;
      const zTop = G + c.top;
      box(walls, f, 0, c.d, -c.w / 2, c.w / 2, zLow, zTop, chimneyCol, brickEx);
      box(trim, f, -0.05, c.d + 0.05, -c.w / 2 - 0.05, c.w / 2 + 0.05, zTop, zTop + 0.08, lin('#6a655e'));
      if (near) box(trim, f, c.d / 2 - 0.1, c.d / 2 + 0.1, -0.1, 0.1, zTop + 0.08, zTop + 0.3, lin('#4a3e36'));
    }

    // ---- porch
    if (s.porch) {
      const p = s.porch;
      const a = ring[p.edge], b = ring[(p.edge + 1) % n];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const d: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const f: WallFrame = { o: a, d, n: [d[1], -d[0]] };
      const deck = G + p.deck, roofZ = G + p.roof;
      const gpts = [p.u0, (p.u0 + p.u1) / 2, p.u1].map((u) => {
        const q = at(f, u, p.depth, 0);
        return groundAt(q[0], q[1]);
      });
      const gLow = Math.min(...gpts, s.groundLow) - 0.3;
      const floorC = lin('#8b857a'), lattice = lin('#575148'), colC = s.wall.trim ? trimC : lin('#ece9e1');
      box(trim, f, p.u0, p.u1, 0, p.depth, deck - 0.14, deck, floorC);
      box(trim, f, p.u0 + 0.05, p.u1 - 0.05, 0.02, p.depth - 0.06, gLow, deck - 0.14, masonry ? cLow : lattice);
      // columns, beam, railing
      const cols = Math.max(2, p.columns);
      const us = Array.from({ length: cols }, (_, k) => p.u0 + 0.16 + ((p.u1 - p.u0 - 0.32) * k) / (cols - 1));
      const thick = masonry && s.style !== 'bungalow' ? 0.2 : s.style === 'bungalow' ? 0.34 : 0.2;
      for (const u of us) box(trim, f, u - thick / 2, u + thick / 2, p.depth - 0.16 - thick / 2, p.depth - 0.16 + thick / 2, deck, roofZ - 0.25, colC);
      box(trim, f, p.u0, p.u1, p.depth - 0.32, p.depth - 0.02, roofZ - 0.3, roofZ - 0.05, colC);
      const gap = (u: number) => Math.abs(u - p.stepsU) < 0.7;
      for (let k = 0; k < cols - 1; k++) {
        const ua = us[k] + thick / 2, ub = us[k + 1] - thick / 2;
        const segs: [number, number][] = gap((ua + ub) / 2) || (p.stepsU > ua && p.stepsU < ub) ? [[ua, p.stepsU - 0.7], [p.stepsU + 0.7, ub]] : [[ua, ub]];
        for (const [x0, x1] of segs) {
          if (x1 - x0 < 0.1) continue;
          if (masonry && s.wall.mat === 'brick' && s.style !== 'bungalow') {
            box(walls, f, x0, x1, p.depth - 0.28, p.depth - 0.04, deck, deck + 0.85, cLow, (pp, _nn, uz) => wallEx(pp, uz.map((q) => [q[0], q[1]])) as Record<string, number[][]>);
            box(trim, f, x0 - 0.02, x1 + 0.02, p.depth - 0.3, p.depth - 0.02, deck + 0.85, deck + 0.92, lin('#b0a898'));
          } else {
            box(trim, f, x0, x1, p.depth - 0.2, p.depth - 0.12, deck + 0.84, deck + 0.92, colC);
            box(trim, f, x0, x1, p.depth - 0.19, p.depth - 0.13, deck + 0.08, deck + 0.14, colC);
            if (near) for (let u = x0 + 0.12; u < x1 - 0.05; u += 0.14) box(trim, f, u - 0.02, u + 0.02, p.depth - 0.18, p.depth - 0.14, deck + 0.14, deck + 0.84, colC);
          }
        }
      }
      // roof: a low shed off the wall, its ceiling and fascia
      const r0 = roofZ + 0.3, r1 = roofZ - 0.02;
      const D = p.depth + 0.3;
      const q: V3[] = [at(f, p.u0 - 0.15, 0, r0), at(f, p.u0 - 0.15, D, r1), at(f, p.u1 + 0.15, D, r1), at(f, p.u1 + 0.15, 0, r0)];
      const nv = new THREE.Vector3(f.n[0] * (r0 - r1), f.n[1] * (r0 - r1), D).normalize();
      const pm = s.roof.mat === 'slate' || s.roof.mat === 'tile' ? ROOF_IDS.shingle : rid;
      roofs.quad(q, [nv.x, nv.y, nv.z], roofCol, { roofUv: [[p.u0, 0], [p.u0, D], [p.u1, D], [p.u1, 0]], roofMat: q.map(() => [pm]) });
      trim.quad([at(f, p.u0 - 0.15, 0, r0 - 0.03), at(f, p.u1 + 0.15, 0, r0 - 0.03), at(f, p.u1 + 0.15, D, r1 - 0.03), at(f, p.u0 - 0.15, D, r1 - 0.03)], [0, 0, -1], colC);
      box(trim, f, p.u0 - 0.15, p.u1 + 0.15, D - 0.04, D, r1 - 0.22, r1 + 0.02, trimC);
      // steps
      const gd = (() => {
        const q2 = at(f, p.stepsU, p.depth + 0.6, 0);
        return groundAt(q2[0], q2[1]);
      })();
      const rise = deck - gd;
      const nSteps = Math.max(1, Math.min(14, Math.round(rise / 0.18)));
      const stepC = lin('#a39e95');
      for (let k = 0; k < nSteps - 1; k++) box(trim, f, p.stepsU - 0.6, p.stepsU + 0.6, p.depth + k * 0.28, p.depth + (k + 1) * 0.28, gd - 0.2, deck - (rise * (k + 1)) / nSteps, stepC);
    }

    // ---- bay window: three faces (45 degree sides) with a window per storey, a soffit, and a small hipped roof
    if (s.bay) {
      const by = s.bay;
      const a = ring[by.edge], b = ring[(by.edge + 1) % n];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const d: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const f: WallFrame = { o: a, d, n: [d[1], -d[0]] };
      const uA = by.u - by.w / 2, uD = by.u + by.w / 2;
      const plan: P2[] = [[uA, 0], [uA + by.depth, by.depth], [uD - by.depth, by.depth], [uD, 0]]; // (u, out)
      const P = (q: P2): P2 => [f.o[0] + f.d[0] * q[0] + f.n[0] * q[1], f.o[1] + f.d[1] * q[0] + f.n[1] * q[1]];
      const z0 = G + by.z0, z1 = G + by.z1;
      let uRun = 0;
      for (let k = 0; k < 3; k++) {
        const p0 = P(plan[k]), p1 = P(plan[k + 1]);
        const fl = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        const fd: P2 = [(p1[0] - p0[0]) / fl, (p1[1] - p0[1]) / fl];
        const ff: WallFrame = { o: p0, d: fd, n: [fd[1], -fd[0]] };
        const ww = Math.min(k === 1 ? 0.9 : 0.6, fl - 0.3);
        const wins = ww > 0.3 ? by.windows : [];
        const holes = wins.map((wv) => [[fl / 2 - ww / 2, G + wv.z], [fl / 2 + ww / 2, G + wv.z], [fl / 2 + ww / 2, G + wv.z + wv.h], [fl / 2 - ww / 2, G + wv.z + wv.h]] as P2[]);
        facade(ff, [[0, z0], [fl, z0], [fl, z1], [0, z1]], holes, cLow, (pp, uz) => wallEx(pp, uz.map((q) => [q[0] + uRun, q[1]])));
        for (const wv of wins) opening(ff, fl / 2, ww, G + wv.z, wv.h, 0, rnd(opi++), true);
        // a frieze board under the roof
        box(trim, ff, -0.02, fl + 0.02, -0.01, 0.05, z1 - 0.28, z1, trimC);
        uRun += fl;
      }
      // soffit under an oriel
      if (by.z0 > 0.2) {
        const q = plan.map((pp) => n3(P(pp), z0));
        const tris = THREE.ShapeUtils.triangulateShape(plan.map((pp) => new THREE.Vector2(pp[0], pp[1])), []);
        for (const t of tris) trim.tri(t.map((i) => q[i]), [0, 0, -1], trimC);
        box(trim, f, uA + 0.15, uD - 0.15, 0, by.depth - 0.05, z0 - 0.2, z0, trimC);
      }
      // roof: from the eave of the three faces (0.12 out) up to the wall
      const oh2 = 0.12, rise = 0.55;
      const out: P2[] = [[uA - oh2, 0], [uA + by.depth - oh2 * 0.41, by.depth + oh2], [uD - by.depth + oh2 * 0.41, by.depth + oh2], [uD + oh2, 0]];
      const E = out.map((pp) => n3(P(pp), z1 + 0.02));
      const W = [out[1], out[2]].map((pp) => n3(P([pp[0], 0]), z1 + 0.02 + rise));
      const rc = lin(s.roof.color);
      const pm = s.roof.mat === 'slate' || s.roof.mat === 'tile' || s.roof.mat === 'metal' ? rid : ROOF_IDS.shingle;
      const face = (pts: V3[]) => {
        const nv = new THREE.Vector3().crossVectors(new THREE.Vector3(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]), new THREE.Vector3(pts[2][0] - pts[0][0], pts[2][1] - pts[0][1], pts[2][2] - pts[0][2]));
        if (nv.z < 0) nv.negate();
        nv.normalize();
        const uv = pts.map((pp) => [pp[0] - f.o[0], pp[1] - f.o[1]]);
        if (pts.length === 3) roofs.tri(pts, [nv.x, nv.y, nv.z], rc, { roofUv: uv, roofMat: pts.map(() => [pm]) });
        else roofs.quad(pts, [nv.x, nv.y, nv.z], rc, { roofUv: uv, roofMat: pts.map(() => [pm]) });
      };
      face([E[0], E[1], W[0]]);
      face([E[1], E[2], W[1], W[0]]);
      face([E[2], E[3], W[1]]);
      for (let k = 0; k < 3; k++) {
        const A = E[k], B = E[k + 1];
        const el = Math.hypot(B[0] - A[0], B[1] - A[1]);
        fascia(A, B, [(B[1] - A[1]) / el, -(B[0] - A[0]) / el], 0.14);
      }
    }

    // ---- stoop
    if (s.stoop) {
      const st = s.stoop;
      const a = ring[st.edge], b = ring[(st.edge + 1) % n];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const d: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const f: WallFrame = { o: a, d, n: [d[1], -d[0]] };
      const top = G + st.top;
      const q = at(f, st.u, 1.0 + st.steps * 0.28 * 0.5, 0);
      const gd = Math.min(groundAt(q[0], q[1]), top - 0.1);
      const stepC = lin('#a7a29a');
      box(trim, f, st.u - st.w / 2, st.u + st.w / 2, 0, 1.0, gd - 0.2, top - 0.02, stepC);
      const riseEach = (top - gd) / Math.max(1, st.steps);
      for (let k = 0; k < st.steps - 1; k++) box(trim, f, st.u - st.w / 2, st.u + st.w / 2, 1.0 + k * 0.28, 1.0 + (k + 1) * 0.28, gd - 0.2, top - 0.02 - (k + 1) * riseEach, stepC);
    }
  }
  return { walls: walls.geometry(), roofs: roofs.geometry(), trim: trim.geometry(), glass: glass.geometry(), bounds };
}
