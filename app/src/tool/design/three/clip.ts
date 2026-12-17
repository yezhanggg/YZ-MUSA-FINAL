// Cut geometry with a plane on the CPU (doors and windows in a cut-away wall). A real cut, not a material clipping
// plane, so every render pass (the blueprint line pass, shadows, picking) sees the same shape and shared materials
// stay shared. Triangles are clipped one by one (Sutherland-Hodgman); every vertex attribute is interpolated.
import * as THREE from 'three';

/** The part of `geo` on the side of `plane` where distanceToPoint >= 0, or null when nothing is left. */
export function clipGeometry(geo: THREE.BufferGeometry, plane: THREE.Plane): THREE.BufferGeometry | null {
  const src = geo.index ? geo.toNonIndexed() : geo;
  const pos = src.getAttribute('position');
  if (!pos) return null;
  const names = Object.keys(src.attributes);
  const attrs = names.map((n) => src.getAttribute(n) as THREE.BufferAttribute);
  const out: number[][] = names.map(() => []);
  const p = new THREE.Vector3();
  let kept = 0, all = true;

  const read = (i: number) => attrs.map((a) => {
    const v: number[] = [];
    for (let k = 0; k < a.itemSize; k++) v.push(a.getComponent(i, k));
    return v;
  });
  const mix = (a: number[][], b: number[][], t: number) => a.map((x, j) => x.map((v, k) => v + (b[j][k] - v) * t));

  for (let i = 0; i + 2 < pos.count; i += 3) {
    const vs = [read(i), read(i + 1), read(i + 2)];
    const ds = [i, i + 1, i + 2].map((k) => plane.distanceToPoint(p.fromBufferAttribute(pos, k)));
    if (ds.every((d) => d >= 0)) {
      for (const v of vs) v.forEach((x, j) => out[j].push(...x));
      kept++;
      continue;
    }
    all = false;
    if (ds.every((d) => d < 0)) continue;
    const poly: number[][][] = [];
    for (let k = 0; k < 3; k++) {
      const a = vs[k], b = vs[(k + 1) % 3], da = ds[k], db = ds[(k + 1) % 3];
      if (da >= 0) poly.push(a);
      if ((da >= 0) !== (db >= 0)) poly.push(mix(a, b, da / (da - db)));
    }
    for (let k = 1; k + 1 < poly.length; k++) {
      for (const v of [poly[0], poly[k], poly[k + 1]]) v.forEach((x, j) => out[j].push(...x));
      kept++;
    }
  }
  if (src !== geo) src.dispose();
  if (!kept) return null;
  if (all) return geo.clone();
  const g = new THREE.BufferGeometry();
  names.forEach((n, j) => g.setAttribute(n, new THREE.Float32BufferAttribute(out[j], attrs[j].itemSize, attrs[j].normalized)));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/**
 * Cut every mesh under `root` at a height (in root space: keep y <= maxY). Meshes are given new geometries (the old
 * ones are disposed when `disposeOld`, else left to the caller); meshes left with nothing are hidden. Returns the
 * new geometries.
 */
export function clipObjectBelow(root: THREE.Object3D, maxY: number, disposeOld = false): THREE.BufferGeometry[] {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const made: THREE.BufferGeometry[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    const toRoot = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
    // Plane y = maxY in root space, keeping the side below: normal (0, -1, 0), constant maxY.
    const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), maxY).applyMatrix4(new THREE.Matrix4().copy(toRoot).invert());
    const old = m.geometry;
    const g = clipGeometry(old, plane);
    if (!g) {
      m.visible = false;
      return;
    }
    m.geometry = g;
    made.push(g);
    if (disposeOld) old.dispose();
  });
  return made;
}
