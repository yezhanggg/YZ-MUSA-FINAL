import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { byId, setOpen } from '../catalog/catalog';
import { blankDoc, EXT_WALL, type Opening, type Wall } from '../model';
import { bandsMinus, endsOf, exteriorCentre, frameOf, openingItem, openingSpans, outsideOf, wallColumns, wallEnds, wallFootprints, wallGeometry, wallTris } from './wallMesh';

const h = EXT_WALL / 2;
const doc = blankDoc({ w: 7.3, d: 6.1 });
const [top, right, bottom, left] = doc.walls; // blankDoc order: top (y = h), right, bottom (front), left

const door = (wall: Wall, t: number, extra: Partial<Opening> = {}): Opening => ({
  id: 'o1', wallId: wall.id, kind: 'door', type: 'door.single', t, width: 0.9, height: 2.03, sill: 0, ...extra,
});
const win = (wall: Wall, t: number): Opening => ({ id: 'o2', wallId: wall.id, kind: 'window', type: 'window.casement', t, width: 1.2, height: 1.2, sill: 0.9 });

/** Sum of triangle areas of a group in a geometry. */
function groupArea(geo: ReturnType<typeof wallGeometry>, gi: number) {
  const pos = geo!.getAttribute('position');
  const g = geo!.groups[gi];
  let area = 0;
  for (let i = g.start; i < g.start + g.count; i += 3) {
    const v = [0, 1, 2].map((k) => [pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)]);
    const e1 = v[1].map((x, j) => x - v[0][j]);
    const e2 = v[2].map((x, j) => x - v[0][j]);
    const c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    area += Math.hypot(c[0], c[1], c[2]) / 2;
  }
  return area;
}

describe('bandsMinus', () => {
  it('cuts holes out of a band', () => {
    expect(bandsMinus([[0, 2.74]], [[0.9, 2.1]])).toEqual([[0, 0.9], [2.1, 2.74]]);
    expect(bandsMinus([[0, 1.2]], [[0, 2.03]])).toEqual([]);
    expect(bandsMinus([[0, 2]], [[0.5, 1], [1.5, 3]])).toEqual([[0, 0.5], [1, 1.5]]);
    expect(bandsMinus([[0, 1]], [])).toEqual([[0, 1]]);
  });
});

describe('wallEnds', () => {
  const ends = wallEnds(doc.walls);
  it('mitres the four corners of a blank footprint to the outer corner', () => {
    const e = ends.get(top.id)!;
    const L = frameOf(top).L;
    // Top wall runs left to right; its left face (up the screen) is the outside, so it reaches the outer corners.
    expect(e.aL).toBeCloseTo(-h, 6);
    expect(e.aR).toBeCloseTo(h, 6);
    expect(e.bL).toBeCloseTo(L + h, 6);
    expect(e.bR).toBeCloseTo(L - h, 6);
    for (const w of [right, bottom, left]) {
      const f = ends.get(w.id)!;
      expect(f.aL).toBeCloseTo(-h, 6);
      expect(f.aR).toBeCloseTo(h, 6);
    }
  });
  it('trims a T junction to the face of the through wall', () => {
    const inner: Wall = { id: 'wi', level: 0, a: { x: 3, y: h }, b: { x: 3, y: 6.1 - h }, thickness: 0.1, kind: 'interior' };
    const e = wallEnds([...doc.walls, inner]).get('wi')!;
    expect(e.aL).toBeCloseTo(h, 6);
    expect(e.aR).toBeCloseTo(h, 6);
    expect(e.bL).toBeCloseTo(frameOf(inner).L - h, 6);
  });
  it('leaves a free end square', () => {
    const lone: Wall = { id: 'wl', level: 0, a: { x: 2, y: 2 }, b: { x: 4, y: 2 }, thickness: 0.1, kind: 'interior' };
    expect(wallEnds([lone]).get('wl')).toEqual({ aL: 0, aR: 0, bL: 2, bR: 2 });
  });
  it('keeps a straight run square where two walls continue each other', () => {
    const w1: Wall = { id: 'w1', level: 0, a: { x: 0, y: 0 }, b: { x: 2, y: 0 }, thickness: 0.1, kind: 'interior' };
    const w2: Wall = { id: 'w2', level: 0, a: { x: 2, y: 0 }, b: { x: 4, y: 0 }, thickness: 0.1, kind: 'interior' };
    const e = wallEnds([w1, w2]);
    expect(e.get('w1')!.bL).toBeCloseTo(2, 6);
    expect(e.get('w2')!.aR).toBeCloseTo(0, 6);
  });
});

describe('endsOf (core outlines)', () => {
  it('agrees with the local joins on a blank footprint and a T junction', () => {
    const inner: Wall = { id: 'wi', level: 0, a: { x: 3, y: h }, b: { x: 3, y: 6.1 - h }, thickness: 0.1, kind: 'interior' };
    const walls = [...doc.walls, inner];
    const core = endsOf(walls);
    const local = wallEnds(walls);
    for (const w of walls) {
      const c = core.get(w.id)!, l = local.get(w.id)!;
      for (const k of ['aL', 'aR', 'bL', 'bR'] as const) expect(c[k]).toBeCloseTo(l[k], 6);
    }
  });
});

describe('wall columns', () => {
  const ends = wallEnds(doc.walls).get(bottom.id)!;
  it('splits around a door: the door column keeps only the band over the head', () => {
    const cols = wallColumns(ends, openingSpans(ends, [door(bottom, 2)], 2.74), 2.74);
    expect(cols).toHaveLength(3);
    expect(cols[1].solid).toEqual([[2.03, 2.74]]);
    expect(cols[0].solid).toEqual([[0, 2.74]]);
  });
  it('keeps the sill wall and the head over a window', () => {
    const cols = wallColumns(ends, openingSpans(ends, [win(bottom, 3)], 2.74), 2.74);
    expect(cols[1].solid).toEqual([[0, 0.9], [2.1, 2.74]]);
  });
  it('the cut-away turns a door into a gap and keeps a window sill', () => {
    const spans = openingSpans(ends, [door(bottom, 1.5), { ...win(bottom, 4.5) }], 2.74);
    const cols = wallColumns(ends, spans, 1.2);
    expect(cols.map((c) => c.solid)).toEqual([[[0, 1.2]], [], [[0, 1.2]], [[0, 0.9]], [[0, 1.2]]]);
  });
  it('never lets an opening run into a mitre', () => {
    const spans = openingSpans(ends, [door(bottom, 0.1)], 2.74);
    expect(spans[0].u0).toBeCloseTo(Math.max(ends.aL, ends.aR), 6);
  });
});

describe('wall geometry', () => {
  const ends = wallEnds(doc.walls);
  const out = outsideOf(bottom, exteriorCentre(doc, 0));
  it('finds the outside face of an exterior wall', () => {
    expect(out).toBe(1); // bottom wall runs right to left; its left is down the screen = outside
    expect(outsideOf(top, exteriorCentre(doc, 0))).toBe(1);
    expect(outsideOf({ ...top, kind: 'interior' }, exteriorCentre(doc, 0))).toBe(0);
  });
  it('a plain wall is a closed box without a bottom: 10 triangles', () => {
    const s = wallTris({ wall: top, ends: ends.get(top.id)!, openings: [], height: 2.74, top: 2.74, outSide: 1 })!;
    expect(s.count('left') + s.count('right') + s.count('cap') + s.count('reveal')).toBe(10);
    expect(s.count('left')).toBe(2);
    expect(s.count('cap')).toBe(2);
    expect(s.count('reveal')).toBe(4);
  });
  it('outside face area = outer length x height minus the window', () => {
    const geo = wallGeometry({ wall: bottom, ends: ends.get(bottom.id)!, openings: [win(bottom, 3)], height: 2.74, top: 2.74, outSide: out });
    expect(groupArea(geo, 0)).toBeCloseTo(7.3 * 2.74 - 1.2 * 1.2, 4); // left face = outside (outSide 1)
  });
  it('cut tops are caps at the cut height', () => {
    const geo = wallGeometry({ wall: bottom, ends: ends.get(bottom.id)!, openings: [door(bottom, 2)], height: 2.74, top: 1.2, outSide: out })!;
    const pos = geo.getAttribute('position');
    let maxY = 0;
    for (let i = 0; i < pos.count; i++) maxY = Math.max(maxY, pos.getY(i));
    expect(maxY).toBeCloseTo(1.2, 6);
    // Cap = the wall's plan area minus the door gap: outer 7.3 and inner 7.3 - 2t long, t deep.
    expect(groupArea(geo, 2)).toBeCloseTo(((7.3 + 7.3 - 2 * EXT_WALL) / 2) * EXT_WALL - 0.9 * EXT_WALL, 4);
  });
  it('normals of the outside face point out of the footprint', () => {
    const geo = wallGeometry({ wall: bottom, ends: ends.get(bottom.id)!, openings: [], height: 2.74, top: 2.74, outSide: out })!;
    const g = geo.groups[0];
    const nrm = geo.getAttribute('normal');
    expect(nrm.getZ(g.start)).toBeCloseTo(1, 6); // three Z = plan y; the front is y = d
  });
});

describe('wallFootprints', () => {
  it('door columns let you walk through, window columns do not', () => {
    const d2 = { ...doc, openings: [door(bottom, 2), win(bottom, 5)] };
    const cols = wallFootprints(d2, 0).filter((c) => c.wallId === bottom.id);
    expect(cols.map((c) => c.blocks)).toEqual([true, false, true, true, true]);
  });
});

describe('openingItem (the catalog opening frame)', () => {
  const ext = exteriorCentre(doc, 0);
  it('clockwise exterior wall: local x along a->b, +z (right of a->b) is the room side', () => {
    const it = openingItem(door(bottom, 2), bottom, outsideOf(bottom, ext));
    // bottom wall runs right to left: d = (-1, 0); rot = atan2(0, -1) = pi; front (+z local) = (-sin, cos) = (0, -1) = into the house
    expect(Math.abs(it.rot)).toBeCloseTo(Math.PI, 6);
    expect(-Math.sin(it.rot)).toBeCloseTo(0, 6);
    expect(Math.cos(it.rot)).toBeCloseTo(-1, 6);
    expect(it.pos.y).toBeCloseTo(6.1 - h, 6);
    expect(it.size).toEqual({ w: 0.9, d: EXT_WALL, h: 2.03 });
    expect(it.hinge).toBeUndefined();
  });
  it('a wall drawn the other way round is turned so +z is still the room side, swing and hinge swapped', () => {
    const rev: Wall = { ...bottom, id: 'rev', a: bottom.b, b: bottom.a };
    const o = { ...door(rev, 2), swingLeft: true, hinge: 'a' as const };
    const it = openingItem(o, rev, outsideOf(rev, ext));
    expect(outsideOf(rev, ext)).toBe(-1);
    expect(Math.cos(it.rot)).toBeCloseTo(-1, 6); // front still faces -y (into the house)
    expect(it.swingLeft).toBe(false);
    expect(it.hinge).toBe('b');
  });
});

describe('door hinge + swing: plan meaning = 3D model (D9 report)', () => {
  // Plan meaning (model.ts, plan/symbols.ts): hinge 'a' = the leaf turns on the a end of the opening; swingLeft =
  // opens to the left of a->b (geometry wallNormal). Build the real catalog door, place it like Things.tsx does,
  // open it fully, and read where the hinge and the open leaf's tip are in plan space.
  const toPlan = (v: THREE.Vector3) => ({ x: v.x, y: v.z });
  const cases = (['a', 'b'] as const).flatMap((hinge) => [false, true].map((swingLeft) => ({ hinge, swingLeft })));
  const walls: [string, Wall][] = [
    ['clockwise exterior (bottom)', bottom],
    ['reversed exterior', { ...bottom, id: 'rev', a: bottom.b, b: bottom.a }],
    ['interior', { id: 'in', level: 0, a: { x: 3, y: 1 }, b: { x: 3, y: 5 }, thickness: 0.1, kind: 'interior' }],
  ];
  for (const [name, wall] of walls) {
    for (const c of cases) {
      it(`${name}: hinge ${c.hinge}, swingLeft ${c.swingLeft}`, () => {
        const o = door(wall, 1.5, c);
        const it = openingItem(o, wall, outsideOf(wall, exteriorCentre(doc, 0)));
        const ctx = { lod: 1 as const, mat: () => new THREE.MeshBasicMaterial() };
        const g = byId('door.single')!.build(it, ctx);
        const root = new THREE.Group();
        root.position.set(it.pos.x, 0, it.pos.y);
        root.rotation.y = -it.rot;
        root.add(g);
        setOpen(root, 1);
        root.updateMatrixWorld(true);
        const leaf = g.getObjectByName('leafA') ?? g.getObjectByName('leafB');
        expect(leaf).toBeTruthy();
        const hingeAt = toPlan(leaf!.getWorldPosition(new THREE.Vector3()));
        const box = new THREE.Box3().setFromObject(leaf!);
        const tip = toPlan(box.getCenter(new THREE.Vector3()));
        const f = frameOf(wall);
        const u = (p: { x: number; y: number }) => (p.x - wall.a.x) * f.d.x + (p.y - wall.a.y) * f.d.y;
        const side = (p: { x: number; y: number }) => (p.x - wall.a.x) * f.n.x + (p.y - wall.a.y) * f.n.y; // + = left
        // hinge at the named end of the opening
        expect(u(hingeAt) - o.t, 'hinge end').toBeCloseTo((c.hinge === 'a' ? -1 : 1) * (o.width / 2), 1);
        // the open leaf stands on the named side
        expect(Math.sign(side(tip)), 'swing side').toBe(c.swingLeft ? 1 : -1);
      });
    }
  }
});
