// Yard geometry for three.js, plan metres → three axes (X = x, Z = y, Y up). No React, no materials: SiteLayer.tsx
// puts them together. UVs are metres (u = x, v = y) on flat faces, so finishes' textures come out at real size.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pointInPoly, vDist } from '../geometry';
import type { Vec2 } from '../model';
import { boundsOf, centroidOf, groundAt, signedArea } from './geom';
import { GRADE, type SiteBuilding, type SiteDoc, type SiteFence, type SiteSurface } from './model';
import { deckSteps, deckTop, surfaceY, type StepRun } from './ops';

/** Ground Y at a plan point (the cottage's grade + the lot's heights; flattened to a pad under the cottage). */
export function groundY(site: SiteDoc, fp: { w: number; d: number }, x: number, y: number): number {
  const z = groundAt(site.ground, x, y);
  const pad = 0.6;
  if (x > -pad && x < fp.w + pad && y > -pad && y < fp.d + pad) return GRADE + Math.min(0, z);
  return GRADE + z;
}

// ------------------------------------------------------------------ ground

/** The ground mesh over the lot and a margin: group 0 = inside the lot, group 1 = around it. Indexed, metre UVs. */
export function groundGeometry(site: SiteDoc, fp: { w: number; d: number }, margin = 18, step = 1): THREE.BufferGeometry {
  const lot = site.lot ?? [];
  const b = boundsOf(lot.length ? lot : [{ x: -10, y: -10 }, { x: fp.w + 10, y: fp.d + 10 }]);
  const x0 = Math.floor(b.minX - margin), y0 = Math.floor(b.minY - margin);
  let s = step;
  while (((b.maxX - b.minX + 2 * margin) / s) * ((b.maxY - b.minY + 2 * margin) / s) > 40000) s *= 1.25;
  const nx = Math.ceil((b.maxX + margin - x0) / s) + 1, ny = Math.ceil((b.maxY + margin - y0) / s) + 1;
  const pos = new Float32Array(nx * ny * 3), uv = new Float32Array(nx * ny * 2);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * s, y = y0 + j * s, k = j * nx + i;
      pos[k * 3] = x;
      pos[k * 3 + 1] = groundY(site, fp, x, y) - 0.012;
      pos[k * 3 + 2] = y;
      uv[k * 2] = x;
      uv[k * 2 + 1] = y;
    }
  const inside: number[] = [], outside: number[] = [];
  for (let j = 0; j < ny - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b2 = a + 1, c = a + nx, d = c + 1;
      const cx = x0 + (i + 0.5) * s, cy = y0 + (j + 0.5) * s;
      const into = lot.length >= 3 && pointInPoly({ x: cx, y: cy }, lot) ? inside : outside;
      // y down in plan = +Z: counter-clockwise seen from above (+Y) is a → c → b
      into.push(a, c, b2, b2, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex([...inside, ...outside]);
  g.addGroup(0, inside.length, 0);
  g.addGroup(inside.length, outside.length, 1);
  g.computeVertexNormals();
  return g;
}

/** Points along a polyline every `step` metres, lifted onto the ground (for lot and setback lines). */
export function drapeLine(pts: readonly Vec2[], ground: (x: number, y: number) => number, lift = 0.03, step = 0.5, closed = false): THREE.Vector3[] {
  const src = closed && pts.length ? [...pts, pts[0]] : pts;
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < src.length; i++) {
    const a = src[i];
    if (i === 0) out.push(new THREE.Vector3(a.x, ground(a.x, a.y) + lift, a.y));
    if (i === src.length - 1) break;
    const b = src[i + 1];
    const n = Math.max(1, Math.ceil(vDist(a, b) / step));
    for (let k = 1; k <= n; k++) {
      const x = a.x + ((b.x - a.x) * k) / n, y = a.y + ((b.y - a.y) * k) / n;
      out.push(new THREE.Vector3(x, ground(x, y) + lift, y));
    }
  }
  return out;
}

// ------------------------------------------------------------------ surfaces

/** Triangles of a ring (plan), each split until no edge is longer than `maxEdge` (so it can follow the ground). */
export function fineTriangles(ring: readonly Vec2[], maxEdge = 1.2): Vec2[][] {
  if (ring.length < 3) return [];
  const pts = signedArea(ring) < 0 ? [...ring].reverse() : [...ring];
  const tris = THREE.ShapeUtils.triangulateShape(pts.map((p) => new THREE.Vector2(p.x, p.y)), []);
  const out: Vec2[][] = [];
  const stack: Vec2[][] = tris.map(([a, b, c]) => [pts[a], pts[b], pts[c]]);
  let guard = 0;
  while (stack.length && guard++ < 200000) {
    const t = stack.pop()!;
    const e = [vDist(t[0], t[1]), vDist(t[1], t[2]), vDist(t[2], t[0])];
    const k = e.indexOf(Math.max(...e));
    if (e[k] <= maxEdge) {
      out.push(t);
      continue;
    }
    const a = t[k], b = t[(k + 1) % 3], c = t[(k + 2) % 3];
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    stack.push([a, m, c], [m, b, c]);
  }
  return out;
}

/** Push a triangle (three Vector3s) with metre UVs from x/z, facing up when `up`. */
function pushTri(pos: number[], uv: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, down = false) {
  // facing +Y (or -Y): the Y of (b - a) x (c - a) is (b.z - a.z)(c.x - a.x) - (b.x - a.x)(c.z - a.z)
  const ny = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
  const [p, q, r] = ny > 0 !== down ? [a, b, c] : [a, c, b];
  for (const v of [p, q, r]) {
    pos.push(v.x, v.y, v.z);
    uv.push(v.x, v.z);
  }
}

/** Side faces from a top outline down to `bottom(x, y)` (a skirt), metre UVs (u along, v down). */
function skirt(pos: number[], uv: number[], top: THREE.Vector3[], bottom: (x: number, z: number) => number) {
  let run = 0;
  for (let i = 0; i < top.length; i++) {
    const a = top[i], b = top[(i + 1) % top.length];
    const ab = Math.hypot(b.x - a.x, b.z - a.z);
    const a2 = new THREE.Vector3(a.x, bottom(a.x, a.z), a.z), b2 = new THREE.Vector3(b.x, bottom(b.x, b.z), b.z);
    // outward for a counter-clockwise (seen from above) outline: a, a2, b2 / a, b2, b
    const quad = [a, a2, b2, a, b2, b];
    const uvs = [[run, a.y], [run, a2.y], [run + ab, b2.y], [run, a.y], [run + ab, b2.y], [run + ab, b.y]];
    quad.forEach((v, k) => {
      pos.push(v.x, v.y, v.z);
      uv.push(uvs[k][0], uvs[k][1]);
    });
    run += ab;
  }
}

function geo(pos: number[], uv: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** Outline in counter-clockwise order seen from above (+Y with Z = plan y): signed area in plan < 0 → reverse. */
const ccwAbove = (ring: readonly Vec2[]) => (signedArea(ring) > 0 ? [...ring].reverse() : [...ring]);

/**
 * A ground surface (patio, path, lawn, gravel, garden bed): the top follows the ground at elev, with an edge down
 * to below the ground. Garden beds get a raised timber edge when elev > 0.05 (drawn as part of the side).
 */
export function surfaceGeometry(s: SiteSurface, groundAtXY: (x: number, y: number) => number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [];
  const topY = (x: number, y: number) => surfaceY(s, groundAtXY(x, y) - GRADE);
  for (const t of fineTriangles(s.ring)) pushTri(pos, uv, ...(t.map((p) => new THREE.Vector3(p.x, topY(p.x, p.y), p.y)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]));
  const edge: THREE.Vector3[] = [];
  const ring = ccwAbove(s.ring);
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.ceil(vDist(a, b) / 1.2));
    for (let k = 0; k < n; k++) {
      const x = a.x + ((b.x - a.x) * k) / n, y = a.y + ((b.y - a.y) * k) / n;
      edge.push(new THREE.Vector3(x, topY(x, y), y));
    }
  }
  skirt(pos, uv, edge, (x, z) => groundAtXY(x, z) - 0.06);
  return geo(pos, uv);
}

/** A flat slab between two heights over a ring (deck boards, posts' caps), metre UVs on top. */
export function slab(ring: readonly Vec2[], y0: number, y1: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [];
  const r = ccwAbove(ring);
  const tris = THREE.ShapeUtils.triangulateShape(r.map((p) => new THREE.Vector2(p.x, p.y)), []);
  for (const [a, b, c] of tris) pushTri(pos, uv, ...([r[a], r[b], r[c]].map((p) => new THREE.Vector3(p.x, y1, p.y)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]));
  // bottom (facing down)
  for (const [a, b, c] of tris) pushTri(pos, uv, ...([r[a], r[b], r[c]].map((p) => new THREE.Vector3(p.x, y0, p.y)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]), true);
  skirt(pos, uv, r.map((p) => new THREE.Vector3(p.x, y1, p.y)), () => y0);
  return geo(pos, uv);
}

/** A box between two plan points (a post, a rail, a tread), `t` wide across, y0..y1. */
export function beam(a: Vec2, b: Vec2, t: number, y0: number, y1: number): THREE.BufferGeometry {
  const L = Math.max(1e-3, vDist(a, b));
  const g = new THREE.BoxGeometry(L, y1 - y0, t);
  g.rotateY(-Math.atan2(b.y - a.y, b.x - a.x));
  g.translate((a.x + b.x) / 2, (y0 + y1) / 2, (a.y + b.y) / 2);
  return g;
}

export function post(p: Vec2, t: number, y0: number, y1: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(t, Math.max(0.01, y1 - y0), t);
  g.translate(p.x, (y0 + y1) / 2, p.y);
  return g;
}

const merge = (gs: THREE.BufferGeometry[]): THREE.BufferGeometry | null => {
  const ok = gs.filter((g) => (g.getAttribute('position')?.count ?? 0) > 0).map((g) => (g.index ? g.toNonIndexed() : g));
  if (!ok.length) return null;
  for (const g of ok) if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
  const keep = ok.map((g) => {
    const n = new THREE.BufferGeometry();
    n.setAttribute('position', g.getAttribute('position'));
    n.setAttribute('normal', g.getAttribute('normal') ?? new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 3), 3));
    n.setAttribute('uv', g.getAttribute('uv'));
    return n;
  });
  const m = mergeGeometries(keep, false);
  gs.forEach((g) => g.dispose());
  return m;
};

export interface DeckParts {
  boards: THREE.BufferGeometry | null;
  frame: THREE.BufferGeometry | null;
  steps: THREE.BufferGeometry | null;
  rail: THREE.BufferGeometry | null;
  run: StepRun | null;
}

/** A deck: boards on top, a rim joist band and posts down to the ground, steps, a guard rail above 30 in. */
export function deckGeometry(s: SiteSurface, groundAtXY: (x: number, y: number) => number): DeckParts {
  const top = deckTop(s);
  const boards = slab(s.ring, top - 0.035, top);
  const frames: THREE.BufferGeometry[] = [];
  const ring = ccwAbove(s.ring);
  const band = 0.24;
  frames.push(slabBand(ring, top - 0.035 - band, top - 0.035));
  // posts at corners and every 1.8 m, down to the ground
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.ceil(vDist(a, b) / 1.8));
    for (let k = 0; k < n; k++) {
      const p = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n };
      const c = centroidOf(ring);
      const inset = { x: p.x + Math.sign(c.x - p.x) * 0.08, y: p.y + Math.sign(c.y - p.y) * 0.08 };
      const g = groundAtXY(inset.x, inset.y) - 0.05;
      if (top - 0.035 - band > g + 0.02) frames.push(post(inset, 0.14, g, top - 0.035 - band));
    }
  }
  const run = deckSteps(s, top, (p) => groundAtXY(p.x, p.y));
  const steps: THREE.BufferGeometry[] = [];
  if (run) {
    for (let i = 1; i <= run.count; i++) {
      // tread i: its top at top - i * rise, out (i - 1) treads .. i treads from the deck edge
      const y1 = top - i * run.rise;
      const near = run.tread * (i - 1), far = run.tread * i;
      const c0 = { x: run.at.x + run.out.x * near, y: run.at.y + run.out.y * near }, c1 = { x: run.at.x + run.out.x * far, y: run.at.y + run.out.y * far };
      const h = run.width / 2;
      const q = [
        { x: c0.x - run.along.x * h, y: c0.y - run.along.y * h }, { x: c0.x + run.along.x * h, y: c0.y + run.along.y * h },
        { x: c1.x + run.along.x * h, y: c1.y + run.along.y * h }, { x: c1.x - run.along.x * h, y: c1.y - run.along.y * h },
      ];
      const g = Math.min(...q.map((p) => groundAtXY(p.x, p.y))) - 0.03;
      steps.push(slab(q, Math.max(g, y1 - 0.05 - (i === run.count ? 0.2 : run.rise)), y1));
    }
    // stringers
    for (const side of [-1, 1]) {
      const off = { x: run.along.x * side * (run.width / 2 - 0.03), y: run.along.y * side * (run.width / 2 - 0.03) };
      const a = { x: run.at.x + off.x, y: run.at.y + off.y };
      const b = { x: a.x + run.out.x * run.tread * run.count, y: a.y + run.out.y * run.tread * run.count };
      steps.push(beam(a, b, 0.05, groundAtXY(b.x, b.y), top - run.rise * 0.5));
    }
  }
  // guard rail when the deck stands 30 in (0.76 m) or more above the ground anywhere along its edge
  const rails: THREE.BufferGeometry[] = [];
  const high = ring.some((p) => top - groundAtXY(p.x, p.y) >= 0.76);
  if (high) {
    const railH = 0.92;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      // leave the wall side (first edge from deckAtDoor) and the step opening alone
      if (s.steps && i === 0 && s.label === 'Deck') continue;
      rails.push(beam(a, b, 0.06, top + railH - 0.05, top + railH));
      rails.push(beam(a, b, 0.04, top + 0.08, top + 0.12));
      const n = Math.max(1, Math.round(vDist(a, b) / 0.12));
      for (let k = 0; k <= n; k++) {
        const p = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n };
        if (run && Math.abs((p.x - run.at.x) * run.along.x + (p.y - run.at.y) * run.along.y) < run.width / 2 && Math.abs((p.x - run.at.x) * run.out.x + (p.y - run.at.y) * run.out.y) < 0.2) continue;
        rails.push(post(p, k % Math.max(1, Math.round(1.8 / 0.12)) === 0 ? 0.09 : 0.035, top, top + railH - 0.05));
      }
    }
  }
  return { boards, frame: merge(frames), steps: merge(steps), rail: merge(rails), run };
}

/** A vertical band under a ring's outline (the deck's rim joists), y0..y1. */
function slabBand(ring: readonly Vec2[], y0: number, y1: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [];
  skirt(pos, uv, ring.map((p) => new THREE.Vector3(p.x, y1, p.y)), () => y0);
  return geo(pos, uv);
}

// ------------------------------------------------------------------ fences

export interface FenceParts {
  posts: THREE.BufferGeometry | null;
  infill: THREE.BufferGeometry | null;
}

/** A fence along its line: posts every 2.4 m (1.83 m for wire), and infill by style, following the ground. */
export function fenceGeometry(f: SiteFence, groundAtXY: (x: number, y: number) => number): FenceParts {
  const posts: THREE.BufferGeometry[] = [], infill: THREE.BufferGeometry[] = [];
  const span = f.style === 'wire' ? 1.83 : 2.4;
  const H = f.height;
  for (let i = 1; i < f.line.length; i++) {
    const a = f.line[i - 1], b = f.line[i];
    const L = vDist(a, b);
    const n = Math.max(1, Math.ceil(L / span));
    for (let k = 0; k <= n; k++) {
      if (k === 0 && i > 1) continue;
      const p = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n };
      const g = groundAtXY(p.x, p.y);
      posts.push(post(p, f.style === 'wire' ? 0.06 : 0.1, g - 0.05, g + H + (f.style === 'picket' ? 0.04 : 0.02)));
    }
    for (let k = 0; k < n; k++) {
      const p = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n };
      const q = { x: a.x + ((b.x - a.x) * (k + 1)) / n, y: a.y + ((b.y - a.y) * (k + 1)) / n };
      const g = Math.max(groundAtXY(p.x, p.y), groundAtXY(q.x, q.y));
      if (f.style === 'privacy') {
        infill.push(beam(p, q, 0.025, g + 0.05, g + H));
        infill.push(beam(p, q, 0.05, g + H - 0.05, g + H + 0.01)); // cap
      } else if (f.style === 'picket') {
        infill.push(beam(p, q, 0.03, g + 0.25, g + 0.3));
        infill.push(beam(p, q, 0.03, g + H - 0.3, g + H - 0.25));
        const m = Math.max(1, Math.round(vDist(p, q) / 0.15));
        for (let j = 0; j < m; j++) {
          const t0 = (j + 0.2) / m, t1 = (j + 0.75) / m;
          const s0 = { x: p.x + (q.x - p.x) * t0, y: p.y + (q.y - p.y) * t0 }, s1 = { x: p.x + (q.x - p.x) * t1, y: p.y + (q.y - p.y) * t1 };
          infill.push(beam(s0, s1, 0.02, g + 0.08, g + H - 0.06));
        }
      } else if (f.style === 'rail') {
        for (const h of [0.35, 0.7, H - 0.08].slice(H > 1 ? 0 : 1)) infill.push(beam(p, q, 0.08, g + h - 0.05, g + h + 0.05));
      } else {
        infill.push(beam(p, q, 0.02, g + H - 0.03, g + H)); // top rail; the wire is a thin panel
        infill.push(beam(p, q, 0.004, g + 0.05, g + H - 0.03));
      }
    }
  }
  return { posts: merge(posts), infill: merge(infill) };
}

// ------------------------------------------------------------------ buildings (the house, sheds) as simple massing

/** The longest side's direction of a ring (radians, plan). */
function longAngle(ring: readonly Vec2[]): number {
  let best = 0, ang = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const L = vDist(a, b);
    if (L > best) {
      best = L;
      ang = Math.atan2(b.y - a.y, b.x - a.x);
    }
  }
  return ang;
}

export interface MassParts {
  walls: THREE.BufferGeometry;
  roof: THREE.BufferGeometry;
}

/**
 * A building as simple massing: its outline extruded to the eave, a gable roof over its oriented box (along the long
 * side) up to the height. Base at the lowest ground under it.
 */
export function massGeometry(b: SiteBuilding, groundAtXY: (x: number, y: number) => number): MassParts {
  const ring = ccwAbove(b.ring);
  const base = Math.min(...ring.map((p) => groundAtXY(p.x, p.y))) - 0.1;
  const ang = longAngle(ring);
  const u = { x: Math.cos(ang), y: Math.sin(ang) }, v = { x: -u.y, y: u.x };
  const us = ring.map((p) => p.x * u.x + p.y * u.y), vs = ring.map((p) => p.x * v.x + p.y * v.y);
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  const span = v1 - v0;
  const flat = b.role !== 'main' && b.height < 3.6;
  const rise = flat ? 0.15 : Math.min(b.height * 0.4, span * 0.5 * Math.tan((35 * Math.PI) / 180));
  const eave = base + Math.max(2.2, b.height - rise) + 0.1;
  const walls = slab(ring, base, eave);
  const o = 0.35; // overhang
  const P = (uu: number, vv: number, y: number) => new THREE.Vector3(uu * u.x + vv * v.x, y, uu * u.y + vv * v.y);
  const vm = (v0 + v1) / 2;
  const A = P(u0 - o, v0 - o, eave - 0.05), B = P(u1 + o, v0 - o, eave - 0.05), C = P(u1 + o, v1 + o, eave - 0.05), D = P(u0 - o, v1 + o, eave - 0.05);
  const R0 = P(u0 - o, vm, eave + rise), R1 = P(u1 + o, vm, eave + rise);
  const pos: number[] = [], uv: number[] = [];
  const tri = (a: THREE.Vector3, b2: THREE.Vector3, c: THREE.Vector3) => {
    for (const p of [a, b2, c]) {
      pos.push(p.x, p.y, p.z);
      uv.push(p.x, p.z);
    }
  };
  const quad = (a: THREE.Vector3, b2: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    tri(a, b2, c);
    tri(a, c, d);
  };
  // two slopes (both windings so either side shows), gable ends
  quad(A, R0, R1, B);
  quad(A, B, R1, R0);
  quad(D, C, R1, R0);
  quad(D, R0, R1, C);
  if (!flat) {
    const W0 = P(u0, v0, eave - 0.05), W1 = P(u0, v1, eave - 0.05), W2 = P(u0, vm, eave + rise - 0.1);
    const E0 = P(u1, v0, eave - 0.05), E1 = P(u1, v1, eave - 0.05), E2 = P(u1, vm, eave + rise - 0.1);
    tri(W0, W1, W2);
    tri(W0, W2, W1);
    tri(E0, E1, E2);
    tri(E0, E2, E1);
  }
  return { walls, roof: geo(pos, uv) };
}

/** A foundation skirt under the cottage where the ground falls away from its grade (null on flat ground). */
export function foundationGeometry(site: SiteDoc, fp: { w: number; d: number }): THREE.BufferGeometry | null {
  let low = GRADE;
  for (const [x, y] of [[0, 0], [fp.w, 0], [fp.w, fp.d], [0, fp.d], [fp.w / 2, 0], [fp.w / 2, fp.d], [0, fp.d / 2], [fp.w, fp.d / 2]]) low = Math.min(low, GRADE + groundAt(site.ground, x, y));
  if (low > GRADE - 0.05) return null;
  return slab([{ x: 0, y: 0 }, { x: fp.w, y: 0 }, { x: fp.w, y: fp.d }, { x: 0, y: fp.d }], low - 0.1, GRADE + 0.001);
}
