import { describe, expect, it } from 'vitest';
import { CROWN_AT, dropInSight, placeTrees, readTreeList, sightTargets, type PlacedTree } from './trees';
import { makeFrame } from './ground';
import { N_VARIANTS, sidesOf, treeGeometry, TreeField, barkMaterial, LOD_NEAR } from './treeMesh';

describe('tree list', () => {
  it('reads good rows, leaves bad ones out and clamps sizes', () => {
    const t = readTreeList({
      version: 1,
      trees: [
        { lon: -79.9, lat: 40.4, height: 14, crown_r: 5, variant: 2, rot: 1.5 },
        { lon: -79.9, lat: 40.4, height: 'x', crown_r: 5 },
        { lon: -79.9, lat: 91, height: 10, crown_r: 4 },
        { lon: -79.9, lat: 40.4, height: 60, crown_r: 0.1 },
        null,
      ],
    });
    expect(t).toHaveLength(2);
    expect(t[0]).toEqual({ lon: -79.9, lat: 40.4, height: 14, crownR: 5, variant: 2, rot: 1.5 });
    expect(t[1].height).toBe(30);
    expect(t[1].crownR).toBe(1);
    expect(t[1].rot).toBe(0);
    expect(readTreeList(null)).toEqual([]);
    expect(readTreeList({ trees: {} })).toEqual([]);
  });

  it('places trees in plan metres on the ground', () => {
    const f = makeFrame(-79.9, 40.4);
    const [p] = placeTrees([{ lon: -79.9, lat: 40.4001, height: 10, crownR: 4, variant: 0, rot: 0 }], f.toLocal, (_x, y) => y * 0.1);
    expect(p.x).toBeCloseTo(0, 6);
    expect(p.y).toBeCloseTo(11.054, 2);
    expect(p.z).toBeCloseTo(1.1054, 3);
  });
});

describe('camera sight line', () => {
  const tree = (x: number, y: number, crownR = 4, height = 12): PlacedTree => ({ x, y, z: 0, height, crownR, variant: 0, rot: 0 });
  const eye = [0, -60, 40] as const;
  const target = [0, 0, 3] as const;

  it('drops a tree whose crown stands between the camera and a target, keeps the others', () => {
    // the line passes (0, -30, 21.5) halfway; a crown centred there (z = 0.62 x height) blocks it
    const h = 21.5 / CROWN_AT;
    const kept = dropInSight([tree(0, -30, 4, h), tree(20, -30, 4, h), tree(0, 10, 4, 12), tree(0, -30, 4, 3)], eye, [target]);
    expect(kept.map((t) => t.x + ',' + t.y + ',' + t.height.toFixed(0))).toEqual(['20,-30,35', '0,10,12', '0,-30,3']);
  });

  it('keeps every tree without targets', () => {
    expect(dropInSight([tree(0, -30)], eye, [])).toHaveLength(1);
  });

  it('aims at the cottage box at eave and ridge and at the main house', () => {
    const t = sightTargets({ corners: [[0, 0], [10, 0], [10, 6], [0, 6]], base: 0, eave: 3, ridge: 5 }, { ring: [[20, 0], [30, 0], [30, 10]], base: -1, height: 8 });
    expect(t).toHaveLength(9 * 2 + 3 * 2);
    expect(t).toContainEqual([5, 3, 5]);
    expect(t).toContainEqual([0, 0, 3]);
    expect(t).toContainEqual([10, 6, 5]);
    expect(t).toContainEqual([30, 10, -1 + 8 * 0.95]);
    expect(sightTargets(null, null)).toEqual([]);
  });
});

describe('tree geometry', () => {
  it('is 12 m tall, about 5 m in crown radius, light enough to instance by the hundred', () => {
    for (let v = 0; v < N_VARIANTS; v++) {
      const g0 = treeGeometry(101 + v, 0), g1 = treeGeometry(101 + v, 1);
      g0.computeBoundingBox();
      const b = g0.boundingBox!;
      expect(b.max.z).toBeGreaterThan(10.5);
      expect(b.max.z).toBeLessThan(12.1);
      expect(Math.max(b.max.x, -b.min.x, b.max.y, -b.min.y)).toBeLessThan(8);
      const t0 = g0.index!.count / 3, t1 = g1.index!.count / 3;
      expect(t0).toBeLessThan(15000);
      expect(t1).toBeLessThan(t0 / 2);
    }
    expect(sidesOf(0, 0)).toBe(6);
    expect(sidesOf(6, 1)).toBe(0);
  });

  it('puts near trees at LOD 0 and far ones at LOD 1', () => {
    const trees = [{ x: 0, y: 0, z: 0, height: 12, crownR: 5, variant: 0, rot: 0 }, { x: LOD_NEAR + 50, y: 0, z: 0, height: 12, crownR: 5, variant: 0, rot: 0 }];
    const f = new TreeField(trees, barkMaterial(), 3);
    expect(f.update([0, 0, 6])).toBe(true);
    expect(f.update([0, 0, 6])).toBe(false);
    const counts = (f.group.children as unknown as { count: number }[]).map((m) => m.count);
    expect(counts.slice(0, 2)).toEqual([1, 1]);
    expect(f.group.children.every((m) => m.layers.mask === 1 << 3)).toBe(true);
    f.dispose();
  });
});
