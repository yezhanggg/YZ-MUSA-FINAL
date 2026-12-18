// The cottage of the full-screen 3D view: cottageMesh (the tested rectangle, ridge and stories, exactly) dressed
// with the Blender kit (cottage_kit.json): board-and-batten siding, a standing-seam roof and concrete with their
// textures; kit windows and the door in the openings; the stoop, the door light, fascia boards and gutters placed by
// the kit's anchors. Without the kit (it did not load) the cottage keeps its own plain parts.
// Plan metres (x east, y north, z up), origin at the middle of the rectangle, z = 0 the ground under its highest
// corner, as cottageMesh.
import * as THREE from 'three';
import type { Pt } from '../../lib/fitBox';
import { SITE_FIT, SITE_MISS } from '../siteLayers';
import { cottageMesh, disposeCottage, FT, type CottageKit, type CottageMesh, type PartName } from './cottageMesh';
import { designMaterials, glassGlow, type DesignedBox } from './designCottage';
import type { LoadedKit } from './kit';

/** Texture tile sizes (metres per repeat) from cottage_kit.json. */
export const TILE_M: Partial<Record<PartName, number>> = { wall: 1.2, roof: 0.9, concrete: 2.0 };

/** A kit part made to the "1 m wide, 1 m tall opening" size cottageMesh expects (it scales parts to each opening). */
function unitPart(part: THREE.Object3D, w: number, h: number): THREE.Object3D {
  const g = new THREE.Group();
  const c = part.clone();
  c.scale.set(1 / w, 1 / h, 1);
  g.add(c);
  return g;
}

/** cottageMesh's kit from the loaded Blender kit. */
export function cottageKitOf(kit: LoadedKit): CottageKit {
  const m = kit.materials;
  const materials: CottageKit['materials'] = {};
  if (m.siding) materials.wall = m.siding;
  if (m.roof_seam) materials.roof = materials.seam = m.roof_seam;
  if (m.concrete) materials.concrete = m.concrete;
  if (m.trim_paint) materials.trim = m.trim_paint;
  if (m.glass) materials.glass = m.glass;
  if (m.door_paint) materials.door = m.door_paint;
  return {
    materials,
    window: kit.parts.window_1x1 ? unitPart(kit.parts.window_1x1, 0.9, 1.2) : undefined,
    door: kit.parts.door ? unitPart(kit.parts.door, 0.95, 2.1) : undefined,
  };
}

/**
 * Texture coordinates in metres / tile on a mesh of flat triangles: walls run along the wall and up, sloped faces
 * along their level edge and down the slope, flat faces along the cottage's long side (`along`).
 */
export function planarUVs(geo: THREE.BufferGeometry, tile: number, along: [number, number] = [1, 0]) {
  const p = geo.getAttribute('position'), n = geo.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const nx = n.getX(i), ny = n.getY(i), nz = n.getZ(i);
    let u: number, v: number;
    if (Math.abs(nz) > 0.97) {
      u = x * along[0] + y * along[1];
      v = -x * along[1] + y * along[0];
    } else {
      const l = Math.hypot(nx, ny);
      const tx = -ny / l, ty = nx / l;
      u = x * tx + y * ty;
      if (Math.abs(nz) < 0.3) v = z;
      else {
        // Down the slope: n x t.
        const bx = -nz * ty, by = nz * tx, bz = nx * ty - ny * tx;
        v = x * bx + y * by + z * bz;
      }
    }
    uv[i * 2] = u / tile;
    uv[i * 2 + 1] = v / tile;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** Place a kit part: anchor at `at` (plan metres), its x along `x`, y up, z out along `out`; x scaled by `len`. */
function place(part: THREE.Object3D, at: THREE.Vector3, x: THREE.Vector3, out: THREE.Vector3, len = 1): THREE.Object3D {
  const o = part.clone();
  o.matrixAutoUpdate = false;
  o.matrix.makeBasis(x.clone().normalize().multiplyScalar(len), new THREE.Vector3(0, 0, 1), out.clone().normalize()).setPosition(at);
  return o;
}

/**
 * The kit's outside parts: stoop and light at the main door, fascia and gutters along the eaves (cottageMesh says
 * where: `doors` and `eaves`, in frame coordinates).
 */
export function addKitParts(m: CottageMesh, kit: LoadedKit) {
  const f = m.frame;
  const vec = (a: number, b: number) => new THREE.Vector3(a * f.A[0] + b * f.B[0], a * f.A[1] + b * f.B[1], 0);
  const at = (a: number, b: number, z: number) => new THREE.Vector3(f.base[0] + a * f.A[0] + b * f.B[0], f.base[1] + a * f.A[1] + b * f.B[1], z);
  const floor = m.floorM;
  const p = kit.parts;
  const add = (o: THREE.Object3D, name: string) => {
    o.name = name;
    m.group.add(o);
  };
  // The main door: the stoop under it, the light on its right as seen from outside (the handle side).
  const door = m.doors[0];
  if (door) {
    const along = vec(...door.along), out = vec(...door.out);
    const lampAt = Math.max(0.78, door.width / 2 + 0.32);
    if (p.stoop) add(place(p.stoop, at(door.a, door.b, floor), along, out), 'kit-stoop');
    if (p.door_light) add(place(p.door_light, at(door.a + door.along[0] * lampAt, door.b + door.along[1] * lampAt, floor + 1.85), along, out), 'kit-door-light');
  }
  // Eaves: the slab's outer edge, its top at the roof surface there; the fascia covers the slab edge.
  m.eaves.forEach((e, i) => {
    const out = vec(...e.out), x = vec(...e.dir);
    const start = at(...e.from);
    if (p.fascia_profile) add(place(p.fascia_profile, start, x, out, e.len), `kit-fascia-${i}`);
    if (p.gutter_profile) add(place(p.gutter_profile, start.clone().addScaledVector(out, 0.025), x, out, e.len), `kit-gutter-${i}`);
  });
}

export interface BuiltCottage {
  group: THREE.Group;
  /** Lon, lat of the group's origin. */
  origin: Pt;
  mesh: CottageMesh;
  dispose: () => void;
  /** Warm light in the windows, 0 (day) to 1 (dusk). */
  setGlow: (glow: number) => void;
  /** Built from the studio's design. */
  designed: boolean;
}

/** Each corner of `to` takes the value of the nearest corner of `from` (both lon/lat rings, 4 values for `from`). */
export function carryCorners(from: Pt[], values: number[], to: Pt[]): number[] {
  return to.slice(0, 4).map((p) => {
    let best = 0, bd = Infinity;
    from.slice(0, 4).forEach((q, i) => {
      const d = Math.hypot((q[0] - p[0]) * Math.cos((p[1] * Math.PI) / 180), q[1] - p[1]);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return values[best];
  });
}

/**
 * The cottage for the unit, dressed with the kit when there is one. `drop`: metres between the highest and lowest
 * ground corner. `cornerDrop`: metres each corner of the ring (ring order) lies below the highest; with it the
 * cottage is a walk-out on a slope (cottageMesh WALK_OUT_M). `design`: the studio's design for this box
 * (designCottage.designForBox: its ring already turned so the design's front faces the camera).
 */
export function buildCottage({ unit, drop, kit, facing, cornerDrop, design }: { unit: { ring: Pt[]; fits: boolean; heightFt: number; stories?: 1 | 2 }; drop: number; kit: LoadedKit | null; facing?: [number, number] | null; cornerDrop?: number[] | null; design?: DesignedBox | null }): BuiltCottage {
  const ft = (d: number[] | null | undefined) => (d && d.length === 4 ? (d.map((x) => Math.max(0, x) / FT) as [number, number, number, number]) : undefined);
  const baseKit = kit ? cottageKitOf(kit) : undefined;
  const dressed = design ? designMaterials(baseKit?.materials ?? {}, design.exterior) : null;
  const useKit: CottageKit | undefined = baseKit ? { ...baseKit, materials: dressed?.materials ?? baseKit.materials } : undefined;
  const build = (ring: Pt[], cd: number[] | null | undefined) => cottageMesh({ ring, heightFt: unit.heightFt, stories: unit.stories ?? 1, roofColor: unit.fits ? SITE_FIT : SITE_MISS, dropFt: drop / FT, cornerDropFt: ft(cd), kit: useKit, exterior: design?.exterior ?? null });
  let m: CottageMesh;
  if (design) {
    const open = unit.ring.slice(0, 4);
    m = build(design.ring, cornerDrop && cornerDrop.length === 4 ? carryCorners(open, cornerDrop, design.ring) : null);
  } else {
    m = build(unit.ring, cornerDrop);
    // The door goes on the long wall that faces the camera (view.json "door"): the same rectangle started from its
    // opposite corner puts cottageMesh's door side (b = 0, facing -B) on the other long wall.
    if (facing && -(m.frame.B[0] * facing[0] + m.frame.B[1] * facing[1]) < 0) {
      disposeCottage(m.group);
      const open = unit.ring.length > 4 && unit.ring[0][0] === unit.ring[unit.ring.length - 1][0] && unit.ring[0][1] === unit.ring[unit.ring.length - 1][1] ? unit.ring.slice(0, -1) : unit.ring;
      const turned = [open[2], open[3], open[0], open[1]];
      m = build([...turned, turned[0]], cornerDrop && cornerDrop.length === 4 ? [cornerDrop[2], cornerDrop[3], cornerDrop[0], cornerDrop[1]] : null);
    }
  }
  if (kit) {
    for (const c of [...m.group.children]) {
      const mesh = c as THREE.Mesh;
      if (!mesh.isMesh) continue;
      // The roof texture carries the seams and the gutters the drip edge.
      if ((mesh.name === 'seam' && kit.materials.roof_seam) || (mesh.name === 'accent' && kit.parts.gutter_profile)) {
        m.group.remove(mesh);
        mesh.geometry.dispose();
        continue;
      }
      planarUVs(mesh.geometry, dressed?.uvTile[mesh.name as PartName] ?? TILE_M[mesh.name as PartName] ?? 1, m.frame.A);
    }
    addKitParts(m, kit);
    // Kit parts (windows, door frames, fascia) share the kit's trim paint: a design's own trim goes on them too.
    const trim = dressed?.materials.trim;
    if (trim && trim !== kit.materials.trim_paint) {
      m.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && mesh.material === kit.materials.trim_paint) mesh.material = trim;
      });
    }
  }
  m.group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  const glow = glassGlow(m.group);
  // Free the cottage's own geometry; the kit's parts share the kit's geometry and stay.
  const own = new THREE.Group();
  own.add(...m.group.children.filter((c) => (c as THREE.Mesh).isMesh).map((c) => (c as THREE.Mesh).clone(false)));
  return {
    group: m.group, origin: m.origin, mesh: m, designed: !!design, setGlow: glow.set,
    dispose: () => {
      disposeCottage(own);
      glow.dispose();
      dressed?.made.forEach((x) => x.dispose());
    },
  };
}
