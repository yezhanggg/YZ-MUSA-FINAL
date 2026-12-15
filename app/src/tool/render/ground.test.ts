import { describe, expect, it } from 'vitest';
import { boxOf, decodeTerrarium, gridMesh, HeightField, makeFrame, mosaicUV, terrarium, tileRange, tileXY } from './ground';

describe('terrarium heights', () => {
  it('decodes R x 256 + G + B / 256 - 32768', () => {
    expect(terrarium(128, 0, 0)).toBe(0);
    // 300.5 m: 33068.5 = 129 x 256 + 44 + 128 / 256
    expect(terrarium(129, 44, 128)).toBeCloseTo(300.5, 6);
    expect(terrarium(127, 255, 0)).toBe(-1);
    const px = new Uint8ClampedArray([129, 44, 128, 255, 128, 0, 0, 255, 128, 1, 64, 255, 0, 0, 0, 255]);
    expect(Array.from(decodeTerrarium(px, 2))).toEqual([300.5, 0, 1.25, -32768]);
  });

  it('samples bilinearly between pixel centres, across a tile edge', () => {
    const z = 15;
    // Two tiles side by side, west at 100 m and east at 200 m.
    const mk = (x: number, v: number) => ({ x, y: 1000, size: 256, h: new Float32Array(256 * 256).fill(v) });
    const hf = new HeightField(z, [mk(9000, 100), mk(9001, 200)]);
    const lonAt = (tx: number) => (tx / 2 ** z) * 360 - 180;
    const latAt = (ty: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / 2 ** z))) * 180) / Math.PI;
    const lat = latAt(1000.5);
    expect(hf.at(lonAt(9000.5), lat)).toBeCloseTo(100, 6);
    // Exactly on the tile edge: halfway between the two pixel centres either side.
    expect(hf.at(lonAt(9001), lat)).toBeCloseTo(150, 3);
    expect(hf.at(lonAt(9001.5), lat)).toBeCloseTo(200, 6);
    // Off the loaded tiles.
    expect(hf.at(lonAt(8000), lat)).toBeNull();
  });
});

describe('tiles and photo coordinates', () => {
  const f = makeFrame(-79.93, 40.46);

  it('covers the box with whole tiles', () => {
    const box = boxOf(f, 80);
    const r = tileRange(box, 20);
    const [x0] = tileXY(box[0], box[3], 20);
    expect(r.x0).toBe(Math.floor(x0));
    // About 29 m tiles at this latitude: 160 m takes 6 or 7.
    expect(r.x1 - r.x0 + 1).toBeGreaterThanOrEqual(6);
    expect(r.x1 - r.x0 + 1).toBeLessThanOrEqual(7);
  });

  it('maps the mosaic corners to 0 and 1', () => {
    const m = { z: 20, x0: 100, y0: 200, nx: 4, ny: 3 };
    const lon = (100 / 2 ** 20) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * 200) / 2 ** 20))) * 180) / Math.PI;
    const [u, v] = mosaicUV(m, lon, lat);
    expect(u).toBeCloseTo(0, 9);
    expect(v).toBeCloseTo(1, 9);
  });
});

describe('ground grids', () => {
  const f = makeFrame(-79.93, 40.46);

  it('inner grid with a skirt hangs below its edge', () => {
    const g = gridMesh(f, 10, 2, (x, y) => x + y, 0, 3);
    const n = 11 * 11;
    expect(g.positions.length / 3).toBe(n + 40);
    // Skirt vertices sit 3 m under their edge vertex.
    expect(g.positions[n * 3 + 2]).toBeCloseTo(g.positions[2] - 3);
    expect(g.indices.length).toBe(10 * 10 * 6 + 40 * 6);
  });

  it('outer grid leaves the inner square open', () => {
    const g = gridMesh(f, 100, 20, () => 0, 40);
    // 10 x 10 cells, the middle 4 x 4 left out.
    expect(g.indices.length / 6).toBe(100 - 16);
  });
});
