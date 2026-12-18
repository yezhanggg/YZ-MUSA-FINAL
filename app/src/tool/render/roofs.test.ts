import { describe, expect, it } from 'vitest';
import { buildingOfKey, loadRoof, loadRoofs, planeSlopeDeg, planeZ, readRoof, readRoofFile, readRoofIndex, roofOfKey } from './roofs';

// A record as tools/lidar/roofs.py writes it (a hip roof, Pittsburgh, PA_17County_D24).
const REC = {
  form: 'hip', ridge_az_deg: 81.0, eave_m: 3.47, ridge_m: 8.4, ground_m: 287.31,
  planes: [[0.03, 0.5, 0.866, -7.2, 61.5], [-0.02, -0.5, 0.866, -7.0, 40.1], [0.5, 0, 0.866, -6.9, 12]],
  pts: 977, source: 'usgs-3dep PA_17County_D24', origin: [-79.9327, 40.4361], ridge: [[-1.2, -2.0], [1.0, -1.7]],
  slope_deg: 32.2, fit: 0.96, top_m: 8.9,
};

const reply = (body: unknown, ok = true, type = 'application/json') =>
  ({ ok, headers: new Headers({ 'content-type': type }), json: async () => body }) as unknown as Response;

describe('roof records', () => {
  it('reads a record into the typed roof', () => {
    const r = readRoof(REC)!;
    expect(r).toMatchObject({
      form: 'hip', ridgeAzDeg: 81, eaveM: 3.47, ridgeM: 8.4, groundM: 287.31, pts: 977, source: 'usgs-3dep PA_17County_D24',
      origin: [-79.9327, 40.4361], ridge: [[-1.2, -2], [1, -1.7]], slopeDeg: 32.2, fit: 0.96, topM: 8.9,
    });
    expect(r.planes).toHaveLength(3);
    expect(r.planes[0]).toEqual({ a: 0.03, b: 0.5, c: 0.866, d: -7.2, areaM2: 61.5 });
  });

  it('turns down records without a form or heights, and drops bad planes and extras', () => {
    expect(readRoof({ ...REC, form: 'dome' })).toBeNull();
    expect(readRoof({ ...REC, ridge_m: undefined })).toBeNull();
    expect(readRoof({ ...REC, eave_m: 12 })).toBeNull();
    expect(readRoof(null)).toBeNull();
    expect(readRoof([REC])).toBeNull();
    const r = readRoof({ ...REC, planes: [[1, 2, 3], [0, 0, -1, 0, 4], 'x', [0, 0, 1, -3, 20]], ridge: [[1, 2]], origin: 'x', fit: 3, ridge_az_deg: 190 })!;
    expect(r.planes).toEqual([{ a: 0, b: 0, c: 1, d: -3, areaM2: 20 }]);
    expect(r.ridge).toBeUndefined();
    expect(r.origin).toBeUndefined();
    expect(r.fit).toBeUndefined();
    expect(r.ridgeAzDeg).toBe(10);
  });

  it('reads a file by building key, bad records out', () => {
    const m = readRoofFile({ a: REC, b: 'x', 'c:1': { ...REC, form: 'flat' } });
    expect([...m.keys()]).toEqual(['a', 'c:1']);
    expect(readRoofFile(null).size).toBe(0);
    expect(readRoofFile([REC]).size).toBe(0);
  });

  it('finds the roof of a drawn building by its footprint key', () => {
    const roofs = readRoofFile({ '42003-0086N00208000000-b1': REC, '42003-0086N00208000000-b2:1': { ...REC, form: 'flat' } });
    expect(buildingOfKey('42003-0086N00208000000/42003-0086N00208000000-b1:0:1.0,-2.5')).toBe('42003-0086N00208000000-b1');
    expect(buildingOfKey('42003-0086N00208000000/42003-0086N00208000000-b2:1:-0.3,4.0')).toBe('42003-0086N00208000000-b2:1');
    expect(buildingOfKey('nonsense')).toBeNull();
    expect(roofOfKey(roofs, '42003-0086N00208000000/42003-0086N00208000000-b1:0:3.1,2.0')?.form).toBe('hip');
    expect(roofOfKey(roofs, 'x/42003-0086N00208000000-b2:1:0.0,0.0')?.form).toBe('flat');
    expect(roofOfKey(roofs, 'x/42003-0086N00208000000-b2:0:0.0,0.0')).toBeUndefined();
  });

  it('gives plane heights and pitch', () => {
    const p = { a: 0, b: 0.5, c: Math.sqrt(3) / 2, d: -6, areaM2: 1 };
    expect(planeZ(p, 0, 0)).toBeCloseTo(6.928, 3);
    expect(planeZ(p, 0, 2)).toBeLessThan(planeZ(p, 0, 0));
    expect(planeSlopeDeg(p)).toBeCloseTo(30, 5);
  });

  it('loads a tract once, quietly empty when there is no file', async () => {
    const asked: string[] = [];
    const f = (async (url: string) => {
      asked.push(url);
      if (url.endsWith('/roofs/index.json')) return reply({ tracts: 2 });
      if (url.endsWith('/roofs/t1.json')) return reply({ x: REC });
      if (url.endsWith('/roofs/t2.json')) return reply('<html>', true, 'text/html');
      return reply(null, false);
    }) as unknown as typeof fetch;
    const a = await loadRoof('pittsburgh', 't1', f);
    expect(a.get('x')?.form).toBe('hip');
    expect(await loadRoof('pittsburgh', 't1', f)).toBe(a);
    expect(asked.filter((u) => u.endsWith('t1.json'))).toHaveLength(1);
    expect(asked[0]).toMatch(/\/pittsburgh\/roofs\/t1\.json$/);
    expect((await loadRoof('pittsburgh', 't2', f)).size).toBe(0);
    expect((await loadRoof('pittsburgh', 't3', f)).size).toBe(0);
    const both = await loadRoofs('pittsburgh', ['t1', 't2', 't1'], f);
    expect([...both.keys()]).toEqual(['x']);
  });

  it('reads the index: a tract list, a count, or nothing', () => {
    expect(readRoofIndex({ tract_files: ['42003141300', '42003260700.json', 3] })).toEqual(new Set(['42003141300', '42003260700']));
    expect(readRoofIndex({ tracts: 2, buildings: 10 })).toBe('all');
    expect(readRoofIndex({ tracts: 0 })).toEqual(new Set());
    expect(readRoofIndex(null)).toBeNull();
    expect(readRoofIndex([1])).toBeNull();
  });

  it('asks only for the tracts the index lists, and nothing without an index or LiDAR', async () => {
    const asked: string[] = [];
    const listed = (async (url: string) => {
      asked.push(url);
      if (url.endsWith('/allegheny_county/roofs/index.json')) return reply({ tract_files: ['a1'] });
      if (url.endsWith('/roofs/a1.json')) return reply({ y: REC });
      return reply(null, false);
    }) as unknown as typeof fetch;
    const m = await loadRoofs('allegheny_county', ['a1', 'a2', 'a3'], listed);
    expect([...m.keys()]).toEqual(['y']);
    expect(asked.filter((u) => /a[23]\.json$/.test(u))).toEqual([]);
    asked.length = 0;
    expect((await loadRoofs('philadelphia', ['p1'], listed)).size).toBe(0);
    expect(asked).toEqual([]);
  });
});
