import { describe, expect, it } from 'vitest';
import {
  CROWN_AT, decodeTreeTile, dropInSight, lotRules, offStreet, streetSideOf, placeTrees, planPolygons, readTreeList, readTreeTileIndex, sightTargets, tilesInBox, tileXY,
  type PlacedTree,
} from './trees';
import { makeFrame } from './ground';
import { N_VARIANTS, sidesOf, treeGeometry, TreeField, barkMaterial, LOD_FAR, LOD_NEAR } from './treeMesh';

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

describe('place tree tiles', () => {
  // Written by tools/blender/lot_trees.write_tiles for two trees: (-79.95, 40.45) 14.3 m tall, crown 5.25 m, variant 2,
  // turn 64/256; (-79.9501, 40.4502) 8 m, 2.5 m, variant 3, turn 255/256. Tile 16/18213/24703.
  const HEX = '4248543102000000f28b09458f6902404987c938503203ff';
  const buf = () => new Uint8Array(HEX.match(/../g)!.map((h) => parseInt(h, 16))).buffer;

  it('decodes what the Python writer wrote, to within a centimetre', () => {
    const t = decodeTreeTile(buf(), 16, 18213, 24703);
    expect(t).toHaveLength(2);
    expect(t[0].lon).toBeCloseTo(-79.95, 6);
    expect(t[0].lat).toBeCloseTo(40.45, 6);
    expect(t[0]).toMatchObject({ height: 14.3, crownR: 5.25, variant: 2 });
    expect(t[0].rot).toBeCloseTo(Math.PI / 2, 6);
    expect(t[1].lon).toBeCloseTo(-79.9501, 6);
    expect(t[1].lat).toBeCloseTo(40.4502, 6);
    expect(t[1]).toMatchObject({ height: 8, crownR: 2.5, variant: 3 });
  });

  it('gives none for a wrong header or a short file', () => {
    const b = new Uint8Array(buf());
    expect(decodeTreeTile(b.slice(0, 20).buffer, 16, 18213, 24703)).toEqual([]);
    b[0] = 0x58;
    expect(decodeTreeTile(b.buffer, 16, 18213, 24703)).toEqual([]);
    expect(decodeTreeTile(new ArrayBuffer(3), 16, 0, 0)).toEqual([]);
  });

  it('finds the tiles under a box and reads the index', () => {
    const [x, y] = tileXY(-79.95, 40.45, 16);
    expect([Math.floor(x), Math.floor(y)]).toEqual([18213, 24703]);
    const keys = tilesInBox([-79.951, 40.449, -79.949, 40.451], 16);
    expect(keys).toContain('18213/24703');
    expect(keys.length).toBeGreaterThanOrEqual(1);
    expect(keys.length).toBeLessThanOrEqual(4);
    const ix = readTreeTileIndex({ version: 1, format: 'BHT1', z: 16, tiles: { '18213/24703': 2, bad: 1 } });
    expect(ix?.z).toBe(16);
    expect([...ix!.tiles]).toEqual(['18213/24703']);
    expect(readTreeTileIndex({ z: 16, tiles: {} })).toBeNull();
    expect(readTreeTileIndex('<html>')).toBeNull();
  });
});

describe('lot rules', () => {
  const t = (x: number, y: number, crownR = 3) => ({ x, y, crownR });
  // a 9 x 6 m cottage box centred on (0, 0), long side along x
  const box: [number, number][] = [[-4.5, -3], [4.5, -3], [4.5, 3], [-4.5, 3]];

  it('keeps crowns 2.5 m off the cottage box and trunks out of its band', () => {
    const kept = lotRules([t(0, 0), t(9, 0), t(10.1, 0), t(0, 8.4), t(0, 8.6), t(20, 20, 6)], box, []);
    expect(kept.map((k) => `${k.x},${k.y}`)).toEqual(['10.1,0', '0,8.6', '20,20']);
  });

  it('drops trunks on the buildable area but not in its holes', () => {
    const keep = planPolygons(
      { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]] },
      (p) => [p[0], p[1]],
    );
    const kept = lotRules([t(2, 2), t(5, 5), t(12, 5)], [], keep);
    expect(kept.map((k) => `${k.x},${k.y}`)).toEqual(['5,5', '12,5']);
    expect(planPolygons(null, (p) => [p[0], p[1]])).toEqual([]);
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

  it('has a distant level of a few hundred triangles that casts no shadow', () => {
    for (let v = 0; v < N_VARIANTS; v++) expect(treeGeometry(101 + v, 2).index!.count / 3).toBeLessThan(400);
    expect(sidesOf(1, 2)).toBe(3);
    expect(sidesOf(4, 2)).toBe(0);
    expect(sidesOf(5, 2)).toBe(-1);
    const f = new TreeField([{ x: LOD_FAR + 50, y: 0, z: 0, height: 12, crownR: 5, variant: 0, rot: 0 }], barkMaterial(), 3);
    f.update([0, 0, 6]);
    const m = f.group.children as unknown as { count: number; castShadow: boolean }[];
    expect(m.slice(0, 3).map((x) => x.count)).toEqual([0, 0, 1]);
    expect(m[2].castShadow).toBe(false);
    f.dispose();
  });

  it('puts near trees at LOD 0 and far ones at LOD 1', () => {
    const trees = [{ x: 0, y: 0, z: 0, height: 12, crownR: 5, variant: 0, rot: 0 }, { x: LOD_NEAR + 50, y: 0, z: 0, height: 12, crownR: 5, variant: 0, rot: 0 }];
    const f = new TreeField(trees, barkMaterial(), 3);
    expect(f.update([0, 0, 6])).toBe(true);
    expect(f.update([0, 0, 6])).toBe(false);
    const counts = (f.group.children as unknown as { count: number }[]).map((m) => m.count);
    expect(counts.slice(0, 3)).toEqual([1, 1, 0]);
    expect(f.group.children.every((m) => m.layers.mask === 1 << 3)).toBe(true);
    f.dispose();
  });
});

describe('off the street', () => {
  // Two lots facing a street along y = 0 (lots at y 0..30 north, y -30..-12 south of a 12 m right of way).
  const id = (p: readonly number[]): [number, number] => [p[0], p[1]];
  const lot = (lid: string, ring: number[][], front: number[][]) =>
    ({ lot: { id: lid, polygon: { type: 'Polygon', coordinates: [ring] }, edges: [{ role: 'front', line: { type: 'LineString', coordinates: front } }] } }) as never;
  const north = lot('n', [[0, 0], [20, 0], [20, 30], [0, 30], [0, 0]], [[0, 0], [20, 0]]);
  const south = lot('s', [[0, -12], [20, -12], [20, -40], [0, -40], [0, -12]], [[0, -12], [20, -12]]);
  const side = streetSideOf([north, south], id, [-50, -50, 50, 50]);
  const at = (t: { x: number; y: number }): [number, number] => [t.x, t.y];
  it('finds the front lines, normals out of the lots', () => {
    expect(side.fronts).toHaveLength(2);
    expect(side.fronts[0].n[1]).toBeLessThan(0);
    expect(side.fronts[1].n[1]).toBeGreaterThan(0);
  });
  it('drops trunks in the roadway and on the sidewalk, keeps yards, the far parcels and trees past the line ends', () => {
    const trees = [
      { k: 'sidewalk', x: 10, y: -1.5 },
      { k: 'road', x: 10, y: -6 },
      { k: 'front yard', x: 10, y: 3 },
      { k: 'back yard', x: 10, y: 28 },
      { k: 'across, in the yard', x: 10, y: -15 },
      { k: 'past the ends, beside one block only', x: 60, y: 10 },
      { k: 'far away', x: 200, y: 200 },
    ];
    expect(offStreet(trees, side, at).map((t) => t.k)).toEqual(['front yard', 'back yard', 'across, in the yard', 'past the ends, beside one block only', 'far away']);
  });
  it('drops a trunk between two blocks even with no front line there (a side street, an alley)', () => {
    const west = lot('w', [[-30, 0], [-6, 0], [-6, 30], [-30, 30], [-30, 0]], [[-30, 0], [-30, 1]]);
    const s2 = streetSideOf([north, west], id, [-50, -50, 50, 50]);
    expect(offStreet([{ k: 'side street', x: -3, y: 15 }, { k: 'yard', x: 5, y: 15 }], s2, at).map((t) => t.k)).toEqual(['yard']);
  });
  it('no front lines: keeps everything', () => {
    expect(offStreet([{ x: 0, y: -5 }], { grid: null, fronts: [] }, at)).toHaveLength(1);
  });
});
