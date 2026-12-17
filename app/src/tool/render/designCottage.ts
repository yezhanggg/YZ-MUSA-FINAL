// The studio's design on the lot: when the user has designed the cottage for this lot (Design Studio, saved in the
// browser by design/persist.ts in slot 'lot:<lotId>', or open in the studio right now), the lot's 3D views (the
// panel's MapLibre layer and the full-screen scene) build THAT cottage: its size, stories, roof, doors and windows
// and outside colours (design/exterior.ts exteriorSpec). Edits in the studio reach the open 3D views live.
//
// Size: the lot result already puts the design's box on the lot (designSite.ts: the design's width x depth at the
// tested box's centre and orientation, fit checked again); a box of another size (mid-drag, the tool draws the
// tested size) is redrawn at the design's size the same way (useSize). A design with no outside doors or windows
// keeps today's openings (cottageMesh) but its roof and colours.
//
// Orientation: the design's front (plan y = d) goes on the box side that faces the camera (view.json "door": the
// full-screen view passes the default camera's plan direction; the panel the map's direction when the lot opened).
import * as THREE from 'three';
import type { Pt } from '../../lib/fitBox';
import { exteriorSpec, SIZE_TOL, sizeMatches, type ExteriorSpec } from '../design/exterior';
import type { DesignDoc } from '../design/model';
import { open4, resizeRing, sidesOf } from './designSite';
import { applyFinish } from '../design/finishes/textures';
import { STANDARD } from '../design/finishes/finishes';
import type { PartName } from './cottageMesh';

const mPerDeg = (lat: number) => [111320 * Math.cos((lat * Math.PI) / 180), 110540] as const;

export { lotDesign, open4, resizeRing, sidesOf, watchLotDesign } from './designSite';

/**
 * Today's door direction for a box with no camera to face: the outward normal of cottageMesh's door wall (b = 0 of
 * the long side, kept right-handed), in plan metres (x east, y north).
 */
export function defaultFacing(ring: Pt[]): [number, number] {
  const [o, p1, , p3] = open4(ring);
  const [mx, my] = mPerDeg(o[1]);
  const U = [(p1[0] - o[0]) * mx, (p1[1] - o[1]) * my], V = [(p3[0] - o[0]) * mx, (p3[1] - o[1]) * my];
  const long = Math.hypot(U[0], U[1]) >= Math.hypot(V[0], V[1]);
  const A = long ? U : V;
  let B = long ? V : U;
  if (A[0] * B[1] - A[1] * B[0] < 0) B = [-B[0], -B[1]];
  const l = Math.hypot(B[0], B[1]) || 1;
  return [-B[0] / l, -B[1] / l];
}

/**
 * The box's corners re-ordered for cottageMesh's `exterior`: ring[0] -> ring[1] the design's front wall, left to right
 * seen from outside (counter-clockwise), ring[0] -> ring[3] to the back. The front is the side as long as the
 * design's width (either, for a square) whose outward normal points most toward `facing` (plan x east, y north).
 */
export function orientRing(ring: Pt[], spec: Pick<ExteriorSpec, 'w' | 'd'>, facing?: [number, number] | null): Pt[] {
  let r = open4(ring);
  const [mx, my] = mPerDeg(r[0][1]);
  const loc = (p: Pt) => [p[0] * mx, p[1] * my];
  const area = r.reduce((s, p, i) => {
    const q = r[(i + 1) % 4], a = loc(p), b = loc(q);
    return s + a[0] * b[1] - b[0] * a[1];
  }, 0);
  if (area < 0) r = [r[0], r[3], r[2], r[1]]; // counter-clockwise
  const face = facing ?? defaultFacing(ring);
  const fl = Math.hypot(face[0], face[1]) || 1;
  let best: { k: number; score: number } | null = null;
  for (let k = 0; k < 4; k++) {
    const a = loc(r[k]), b = loc(r[(k + 1) % 4]), c = loc(r[(k + 3) % 4]);
    const front = Math.hypot(b[0] - a[0], b[1] - a[1]), side = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const fit = Math.abs(front - spec.w) + Math.abs(side - spec.d);
    // Outward normal of a counter-clockwise ring's edge a->b: (dy, -dx).
    const n = [(b[1] - a[1]) / front, -(b[0] - a[0]) / front];
    const toward = (n[0] * face[0] + n[1] * face[1]) / fl;
    // Size first (a clear miss by more than the tolerance loses), then the side toward the camera.
    const score = -Math.max(0, fit - SIZE_TOL / 2) * 10 + toward;
    if (!best || score > best.score + 1e-9) best = { k, score };
  }
  const k = best!.k;
  const out = [0, 1, 2, 3].map((i) => r[(k + i) % 4]);
  return [...out, out[0]];
}

export interface DesignedBox {
  /** The ring to build (the tested box, or the design-sized one), ordered for cottageMesh's `exterior`. */
  ring: Pt[];
  exterior: ExteriorSpec;
  /** Drawn at the design's own size (the user's choice), not the tested box. */
  ownSize: boolean;
}

/** The design for this box, if it applies (see the file note); null: keep today's cottage. */
export function designForBox(doc: DesignDoc | null, ring: Pt[], opts: { facing?: [number, number] | null; useSize?: boolean } = {}): DesignedBox | null {
  if (!doc || open4(ring).length < 4) return null;
  let spec: ExteriorSpec;
  try {
    spec = exteriorSpec(doc);
  } catch {
    return null;
  }
  if (!(spec.w > 1 && spec.d > 1)) return null;
  const [a, b] = sidesOf(ring);
  const match = sizeMatches(spec, a, b);
  if (!match && !opts.useSize) return null;
  const box = match ? ring : resizeRing(ring, spec);
  return { ring: orientRing(box, spec, opts.facing), exterior: spec, ownSize: !match };
}

// ------------------------------------------------------------------ materials
/**
 * Copies of the cottage's materials wearing the design's outside finishes: siding, roof (and seams), trim. The
 * standard finishes keep the kit's own textured materials (the lot's look); others take the finish lane's procedural
 * texture (metre UVs: build with tile 1, see uvTile) or, on plain materials, just the colour.
 */
export function designMaterials(base: Partial<Record<PartName, THREE.Material>>, spec: ExteriorSpec): { materials: Partial<Record<PartName, THREE.Material>>; uvTile: Partial<Record<PartName, number>>; made: THREE.Material[] } {
  const materials: Partial<Record<PartName, THREE.Material>> = { ...base };
  const uvTile: Partial<Record<PartName, number>> = {};
  const made: THREE.Material[] = [];
  const copy = (part: PartName): THREE.MeshStandardMaterial | null => {
    const m = base[part] as THREE.MeshStandardMaterial | undefined;
    if (!m || !(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) return null;
    const c = m.clone();
    made.push(c);
    materials[part] = c;
    return c;
  };
  const textured = (part: PartName) => !!(base[part] as THREE.MeshStandardMaterial | undefined)?.map;
  const finish = (part: PartName, id: string, standard: string, color: string) => {
    if (id === standard) return;
    const c = copy(part);
    if (!c) return;
    if (textured(part)) {
      try {
        applyFinish(c, id);
        uvTile[part] = 1;
        return;
      } catch {
        // no canvas (tests): fall back to the colour
      }
    }
    c.map = null;
    c.normalMap = null;
    c.color.set(color);
    c.needsUpdate = true;
  };
  const { ids, siding, roof, trim } = spec.colors;
  finish('wall', ids.exterior, STANDARD.exterior, siding);
  const flatStd = spec.roof.form === 'flat' ? STANDARD.flatRoof : STANDARD.roof;
  finish('roof', ids.roof, flatStd, roof);
  if (ids.roof !== flatStd) {
    const s = copy('seam');
    if (s) {
      s.map = null;
      s.color.set(roof).offsetHSL(0, 0, 0.05);
    }
  }
  if (ids.trim !== STANDARD.trim) {
    const t = copy('trim');
    if (t) {
      t.map = null;
      t.color.set(trim);
      t.needsUpdate = true;
    }
  }
  return { materials, uvTile, made };
}

// ------------------------------------------------------------------ dusk
/** Warm light in the windows: 0 by day, 1 at dusk. `light` = the sun's strength against the default view's (1). */
export function duskGlow(light: number, sunUp?: number): number {
  const a = Math.min(1, Math.max(0, (0.55 - light) / 0.4));
  const b = sunUp === undefined ? 0 : Math.min(1, Math.max(0, (0.22 - sunUp) / 0.18));
  return Math.max(a, b);
}

/**
 * Give the glass of a built cottage its own material (so the panel's shared kit glass is never touched) and return a
 * setter for the dusk glow; dispose() frees the copies.
 */
export function glassGlow(group: THREE.Object3D): { set: (glow: number) => void; dispose: () => void } {
  const copies = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const swap = (m: THREE.Material) => {
      const sm = m as THREE.MeshStandardMaterial;
      const isGlass = sm.isMeshStandardMaterial && (mesh.name === 'glass' || /glass/i.test(sm.name ?? '')) && !/lamp/i.test(sm.name ?? '');
      if (!isGlass) return m;
      let c = copies.get(m);
      if (!c) {
        c = sm.clone();
        c.emissive = new THREE.Color('#ffb15e');
        c.emissiveIntensity = 0;
        copies.set(m, c);
      }
      return c;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
  });
  return {
    set: (glow: number) => {
      for (const c of copies.values()) {
        c.emissiveIntensity = glow * 2.2;
        c.envMapIntensity = 1.4 * (1 - 0.7 * glow);
      }
    },
    dispose: () => copies.forEach((c) => c.dispose()),
  };
}
