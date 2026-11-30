// A county with two lot places (Allegheny: pittsburgh, the city, and allegheny_county, its suburbs): routing by tract,
// by lot id and by county name.
import { describe, expect, it } from 'vitest';
import { COUNTY_SPLITS } from './countySplits';
import { LOT_PLACE_IDS, PLACE_BY_COUNTY, TractCache, countyFipsOfPlace, loadTractLots, lotTractOf, placeOfGeoid, placeOfLotId, placesOfCounty, placesOfGeoid, type Fetcher } from './load';
import { countyOfPlace, placeOfCounty, placesOfCountyName } from './placeNames';
import { SCHEMA_VERSION } from './types';
import { fixture } from './__fixtures__';

const CITY = '42003141300'; // a Pittsburgh tract
const SUBURB = '42003523200'; // Penn Hills
const ACROSS = '42003523100'; // across the city line: lots of Pittsburgh and of Penn Hills

describe('Allegheny County has two lot places', () => {
  it('lists both, the city first', () => {
    expect(PLACE_BY_COUNTY['42003']).toBe('pittsburgh');
    expect(placesOfCounty('42003')).toEqual(['pittsburgh', 'allegheny_county']);
    expect(placesOfCounty('42091')).toEqual(['montgomery_county']);
    expect(placesOfCounty('42069')).toEqual([]);
    expect(LOT_PLACE_IDS.indexOf('allegheny_county')).toBe(LOT_PLACE_IDS.indexOf('pittsburgh') + 1);
    expect(new Set(LOT_PLACE_IDS).size).toBe(LOT_PLACE_IDS.length);
    expect(countyFipsOfPlace('allegheny_county')).toBe('42003');
    expect(countyFipsOfPlace('pittsburgh')).toBe('42003');
    expect(countyFipsOfPlace('nowhere')).toBeNull();
  });

  it('sends a tract to the place whose build holds it, both for a tract across the city line', () => {
    expect(placesOfGeoid(CITY)).toEqual(['pittsburgh']);
    expect(placesOfGeoid(SUBURB)).toEqual(['allegheny_county']);
    expect(placesOfGeoid(ACROSS)).toEqual(['pittsburgh', 'allegheny_county']);
    expect(placeOfGeoid(SUBURB)).toBe('allegheny_county');
    expect(placeOfGeoid(ACROSS)).toBe('pittsburgh');
    expect(placeOfGeoid('42003999999')).toBe('pittsburgh'); // a tract no suburb build holds stays with the county's first place
    expect(placesOfGeoid('42091205600')).toEqual(['montgomery_county']);
    expect(placesOfGeoid('bad')).toEqual([]);
  });

  it('keeps the split lists consistent', () => {
    const s = COUNTY_SPLITS['42003'];
    expect(s.place).toBe('allegheny_county');
    expect(s.tracts.size).toBeGreaterThan(10);
    for (const g of s.tracts) expect(g).toMatch(/^42003\d{6}$/);
    for (const g of s.shared) expect(s.tracts.has(g), g).toBe(true);
    expect(s.shared.has(ACROSS)).toBe(true);
    expect(s.tracts.has(CITY)).toBe(false);
  });

  it('a lot id alone names the county, so 42003 reads as its first place', () => {
    expect(placeOfLotId('42003-0116K00029000000')).toBe('pittsburgh');
    expect(placeOfLotId('42091-1')).toBe('montgomery_county');
    expect(placeOfLotId(null)).toBeNull();
  });

  it('county names reach both places, and "Allegheny County" means the suburbs place', () => {
    expect(countyOfPlace('allegheny_county')).toBe('Allegheny');
    expect(countyOfPlace('pittsburgh')).toBe('Allegheny');
    expect(placesOfCountyName('Allegheny County')).toEqual(['pittsburgh', 'allegheny_county']);
    expect(placeOfCounty('allegheny')).toBe('allegheny_county');
    expect(placeOfCounty('Chester County')).toBe('chester_county');
    expect(placeOfCounty('Philadelphia')).toBe('philadelphia');
    expect(placeOfCounty('Lackawanna')).toBeNull();
  });
});

// A tiny file server: path under the base -> JSON body (gzip not needed, the loader reads plain JSON too).
const BASE = 'https://lots.test/';
function server(files: Record<string, unknown>): { f: Fetcher; calls: string[] } {
  const calls: string[] = [];
  const f: Fetcher = async (url) => {
    calls.push(url);
    const path = url.slice(BASE.length);
    if (!(path in files)) return new Response('missing', { status: 404 });
    return new Response(JSON.stringify(files[path]), { status: 200 });
  };
  return { f, calls };
}
const manifest = (place: string, tracts: string[]) => ({ place, data_version: `${place}-1`, schema_version: SCHEMA_VERSION, tracts: Object.fromEntries(tracts.map((t) => [t, {}])) });
const headOf = (place: string, tract: string, id: string) => {
  const rec = structuredClone(fixture('easy_fit'));
  rec.lot.id = id;
  rec.lot.place = place;
  return { place, tract, schema_version: SCHEMA_VERSION, data_version: `${place}-1`, lots: [rec] };
};

describe('loading a split county', () => {
  it('reads a suburban tract from allegheny_county and joins the two files of a tract across the line', async () => {
    const files = {
      'pittsburgh/manifest.json': manifest('pittsburgh', [CITY, ACROSS]),
      [`pittsburgh/detail/${ACROSS}.json.gz`]: headOf('pittsburgh', ACROSS, '42003-CITY1'),
      'allegheny_county/manifest.json': manifest('allegheny_county', [SUBURB, ACROSS]),
      [`allegheny_county/detail/${SUBURB}.json.gz`]: headOf('allegheny_county', SUBURB, '42003-SUB1'),
      [`allegheny_county/detail/${ACROSS}.json.gz`]: headOf('allegheny_county', ACROSS, '42003-SUB2'),
      'pittsburgh/lot_tract.json': { '42003-CITY1': ACROSS },
      'allegheny_county/lot_tract.json': { '42003-SUB1': SUBURB, '42003-SUB2': ACROSS },
    };
    const { f, calls } = server(files);
    const opts = { baseUrl: BASE, fetch: f, cache: new TractCache() };
    const sub = await loadTractLots(SUBURB, opts);
    expect(sub.place).toBe('allegheny_county');
    expect(sub.lots.map((l) => l.lot.id)).toEqual(['42003-SUB1']);
    expect(calls.some((c) => c.includes(`pittsburgh/detail/${SUBURB}`))).toBe(false);
    const across = await loadTractLots(ACROSS, opts);
    expect(across.lots.map((l) => l.lot.id).sort()).toEqual(['42003-CITY1', '42003-SUB2']);
    expect(across.byId.get('42003-SUB2')?.lot.place).toBe('allegheny_county');
    expect(await lotTractOf('42003-SUB1', opts)).toBe(SUBURB);
    expect(await lotTractOf('42003-CITY1', opts)).toBe(ACROSS);
    expect(await lotTractOf('42003-NONE', opts)).toBeNull();
  });

  it('a tract across the line with a file in one place only still loads', async () => {
    const files = {
      'pittsburgh/manifest.json': manifest('pittsburgh', [ACROSS]),
      [`pittsburgh/detail/${ACROSS}.json.gz`]: headOf('pittsburgh', ACROSS, '42003-CITY1'),
      'allegheny_county/manifest.json': manifest('allegheny_county', [SUBURB]),
    };
    const { f } = server(files);
    const t = await loadTractLots(ACROSS, { baseUrl: BASE, fetch: f, cache: new TractCache() });
    expect(t.lots.map((l) => l.lot.id)).toEqual(['42003-CITY1']);
  });
});
