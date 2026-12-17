import { describe, expect, it } from 'vitest';
import { CONTEXT_DEFAULT_FT, contextFootprints, contextHeightFt, readContextIndex, readContextTile, type ContextRec } from './contextBuildings';
import { FT, type Footprint } from './buildings';
import { makeFrame, type P2 } from './ground';

const LON = -80.02132, LAT = 40.4931;
const f = makeFrame(LON, LAT);
const sq = (cx: number, cy: number, d = 0.00005): P2[] => [[cx - d, cy - d], [cx + d, cy - d], [cx + d, cy + d], [cx - d, cy + d]];

describe('context buildings', () => {
  it('reads the index and leaves bad tile keys out', () => {
    expect(readContextIndex({ version: 1, z: 16, tiles: ['18200/24692', 'x/1', 3] })).toEqual({ z: 16, tiles: new Set(['18200/24692']) });
    expect(readContextIndex({ version: 2, z: 16, tiles: [] })).toBeNull();
    expect(readContextIndex({ format: 'BHT1', z: 16, tiles: {} })).toBeNull();
    expect(readContextIndex(null)).toBeNull();
  });

  it('reads a tile: bad rows out, closed rings opened', () => {
    const ring = sq(LON, LAT);
    const recs = readContextTile({
      b: [
        { id: 'A:0', cls: 'C', h: 48, r: [...ring, ring[0]] },
        { id: 'B:0', cls: 'C', h: 20, r: [[LON, LAT], [LON, LAT + 1e-4]] },
        { id: 3, r: ring },
        { id: 'C:0', r: ring },
        null,
      ],
    });
    expect(recs.map((r) => r.id)).toEqual(['A:0', 'C:0']);
    expect(recs[0].r).toHaveLength(4);
    expect(recs[1]).toMatchObject({ cls: '', h: 0 });
    expect(readContextTile({})).toEqual([]);
  });

  it('height on file, else the class default', () => {
    expect(contextHeightFt({ h: 48, cls: 'C' })).toBe(48);
    expect(contextHeightFt({ h: 0, cls: 'C' })).toBe(CONTEXT_DEFAULT_FT.C);
    expect(contextHeightFt({ h: 900, cls: 'Z' })).toBe(20);
  });

  it('keeps those within reach, drops far ones, repeats and those a lot building already draws', () => {
    const near: ContextRec = { id: 'A:0', cls: 'C', h: 48, r: sq(LON + 0.0004, LAT - 0.0003) }; // ~35 m E, ~33 m S
    const house: ContextRec = { id: 'H:0', cls: 'R', h: 0, r: sq(LON - 0.0003, LAT) };
    const far: ContextRec = { id: 'F:0', cls: 'C', h: 20, r: sq(LON + 0.003, LAT) }; // ~250 m E
    const dup: ContextRec = { id: 'D:0', cls: 'C', h: 20, r: sq(LON, LAT + 0.0004) };
    const drawnRing = dup.r.map((p) => f.toLocal(p));
    const drawn: Footprint[] = [{ rings: [drawnRing], lonlat: [dup.r], heightM: 8, key: 'L/0' }];
    const fps = contextFootprints([near, house, far, near, dup], f, 114, drawn);
    expect(fps.map((x) => x.key.split('/')[0])).toEqual(['ctx:A:0', 'ctx:H:0']);
    expect(fps[0]).toMatchObject({ role: 'other', heightKnown: true });
    expect(fps[0].heightM).toBeCloseTo(48 * FT, 6);
    expect(fps[1]).toMatchObject({ role: 'main', heightKnown: false });
    const [cx, cy] = fps[0].rings[0].reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]);
    expect(cx).toBeGreaterThan(30);
    expect(cy).toBeLessThan(-30);
  });
});
