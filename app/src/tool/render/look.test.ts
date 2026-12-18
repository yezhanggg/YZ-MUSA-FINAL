import { describe, expect, it } from 'vitest';
import { loadLook, loadLooks, lookOfKey, lotOfKey, readLook, readLookFile } from './look';

// A record as tools/look/build_look.py writes it (42003-0002M00196000000, Pittsburgh, as of 30 Nov 2026).
const REC = {
  basement: true, basement_kind: 'full', bedrooms: 2, class: 'residential', condition: 'average', grade: 'below average',
  living_sqft: 1734, party_walls: 1, roof_mat: 'roll', source: 'wprdc-assessments 2026-11-30', stories: 3.0,
  style: 'semi detached', style_class: 'end_row', use: 'single family', wall: 'brick', year: 1900,
};

const reply = (body: unknown, ok = true, type = 'application/json') =>
  ({ ok, headers: new Headers({ 'content-type': type }), json: async () => body }) as unknown as Response;

describe('look records', () => {
  it('reads a record into the typed look', () => {
    expect(readLook(REC)).toEqual({
      wall: 'brick', roofMat: 'roll', style: 'semi detached', styleClass: 'end_row', partyWalls: 1, stories: 3, year: 1900,
      basement: true, basementKind: 'full', grade: 'below average', condition: 'average', livingSqft: 1734, bedrooms: 2,
      use: 'single family', landClass: 'residential', source: 'wprdc-assessments 2026-11-30',
    });
  });

  it('leaves unknown or bad values out', () => {
    expect(readLook({ wall: 'glass', roof_mat: 'other', roof_raw: 'rubber', stories: -1, year: 1200, party_walls: 3, basement: 'yes' })).toEqual({
      roofMat: 'other', roofRaw: 'rubber',
    });
    expect(readLook(null)).toBeNull();
    expect(readLook([1])).toBeNull();
    expect(readLook({})).toEqual({});
  });

  it('reads a file by lot id, bad records out', () => {
    const m = readLookFile({ 'a': REC, 'b': 'x', 'c': { wall: 'frame' } });
    expect([...m.keys()]).toEqual(['a', 'c']);
    expect(m.get('c')).toEqual({ wall: 'frame' });
    expect(readLookFile(null).size).toBe(0);
    expect(readLookFile([REC]).size).toBe(0);
  });

  it('finds the look of a drawn building by its footprint key', () => {
    const looks = readLookFile({ '42003-0002M00196000000': REC });
    expect(lotOfKey('42003-0002M00196000000/42003-0002M00196000000-b1:0:1.0,2.0')).toBe('42003-0002M00196000000');
    expect(lotOfKey('b1:0:1.0,2.0')).toBeNull();
    expect(lookOfKey(looks, '42003-0002M00196000000/0:0:1.0,2.0')?.wall).toBe('brick');
    expect(lookOfKey(looks, 'other/0:0:0,0')).toBeUndefined();
  });

  it('loads a tract once, quietly empty when there is no file', async () => {
    const asked: string[] = [];
    const f = (async (url: string) => {
      asked.push(url);
      if (url.endsWith('/look/index.json')) return reply({ format: 'look1' });
      if (url.endsWith('/look/t1.json')) return reply({ x: REC });
      if (url.endsWith('/look/t2.json')) return reply('<html>', true, 'text/html');
      return reply(null, false);
    }) as unknown as typeof fetch;
    const a = await loadLook('pittsburgh', 't1', f);
    expect(a.get('x')?.styleClass).toBe('end_row');
    expect(await loadLook('pittsburgh', 't1', f)).toBe(a);
    expect(asked.filter((u) => u.endsWith('t1.json'))).toHaveLength(1);
    expect(asked[0]).toMatch(/\/pittsburgh\/look\/t1\.json$/);
    expect((await loadLook('pittsburgh', 't2', f)).size).toBe(0);
    expect((await loadLook('pittsburgh', 't3', f)).size).toBe(0);
    const both = await loadLooks('pittsburgh', ['t1', 't2', 't1'], f);
    expect([...both.keys()]).toEqual(['x']);
  });

  it('asks for no tract files where the place has no look records', async () => {
    const asked: string[] = [];
    const none = (async (url: string) => (asked.push(url), reply(null, false))) as unknown as typeof fetch;
    expect((await loadLooks('philadelphia', ['t1', 't2'], none)).size).toBe(0);
    expect(asked).toEqual([]);
    expect((await loadLooks('allegheny_county', ['t1', 't2'], none)).size).toBe(0);
    expect((await loadLooks('allegheny_county', ['t3'], none)).size).toBe(0);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/\/allegheny_county\/look\/index\.json$/);
  });
});
