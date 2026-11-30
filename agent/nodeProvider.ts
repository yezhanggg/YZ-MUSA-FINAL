// The agent's data in Node (tests and the eval): the same files the tool reads, from app/public/data.
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { BASE, type Adu } from '../app/src/lib/numbers';
import { findFeature, prepare, type CountyProps, type FC, type LngLat, type Lot, type TownProps, type TractProps } from '../app/src/tool/geo';
import type { AddressEntry } from '../app/src/agent/areaTools';
import type { DataProvider, SetMapInput, SiteRecord } from '../app/src/agent/executors';
import type { LotAgentProvider } from '../app/src/lib/lot/agentTools';
import { LOT_PLACE_IDS, placesOfCounty, loadLot, loadTractLots, lotByIdAnywhere, type Fetcher } from '../app/src/lib/lot/load';
import type { Citation, LotRecord, Scenario } from '../app/src/lib/lot/types';
import { lotTownByFile, townsOfPlace } from '../app/src/lib/lot/towns';
import { DEFAULT_MONEY, DEFAULT_UNIT, moneyOptions, tractRents, unitFromInput, type UnitDraft } from '../app/src/tool/testState';
import { SET_UNIT_NO_LOT, aduFromInput, aduText, ruleText, unitText } from '../app/src/agent/mapText';
import { STATE_TEXT, ambiguousText, isState, lotPlaceText, matchLotPlace, notFoundText, outlineOf, outlineText } from '../app/src/tool/placeMatch';
import { zoningTextSource, type ZoningTextSource } from '../app/src/agent/zoningText';
import { memoryPlaces, type PlaceRow, type PlacesSource } from '../app/src/agent/placeAnswer';
import { memoryTractTowns, type TractTowns, type TractTownsSource } from '../app/src/agent/tractTowns';
import { addressIndexSource } from '../app/src/lib/lot/addressIndex';
import { ruleFileByKey } from '../app/src/agent/ruleText';
import { bundledDocs } from '../app/src/agent/docsSearch';
import type { AreaRef } from '../app/src/agent/boundaryTool';

/** The unit drawn on screen in testing mode, as the lot tools take it. */
export type LotUnit = ReturnType<LotAgentProvider['unit']>;

const DATA = resolve(import.meta.dirname, '../app/public/data');

let cache: { tracts: FC<TractProps>; towns: FC<TownProps>; lots: Map<string, Lot[]> } | null = null;

function data() {
  if (cache) return cache;
  const tracts = JSON.parse(readFileSync(resolve(DATA, 'tracts.geojson'), 'utf8')) as FC<TractProps>;
  const towns = JSON.parse(readFileSync(resolve(DATA, 'towns.geojson'), 'utf8')) as FC<TownProps>;
  prepare(tracts, towns);
  const lots = new Map<string, Lot[]>();
  for (const f of readdirSync(resolve(DATA, 'lots'))) if (f.endsWith('.json')) lots.set(f.slice(0, -5), JSON.parse(readFileSync(resolve(DATA, 'lots', f), 'utf8')));
  cache = { tracts, towns, lots };
  return cache;
}

function siteOf(lot: Lot): SiteRecord {
  const d = data();
  const pt: LngLat = [lot.lon, lot.lat];
  return { lot, tract: findFeature(d.tracts, pt)?.properties ?? null, town: findFeature(d.towns, pt)?.properties ?? null };
}

const byId = (id: string) => {
  for (const lots of data().lots.values()) {
    const hit = lots.find((l) => l.lot_id === id);
    if (hit) return hit;
  }
  return null;
};

/** The lot record tree on disk: LOT_DATA_DIR (default ~/musa-drive/lots) with one folder per place, read through the
 * browser loader. LOT_DATA_DIR_<PLACE> (for example LOT_DATA_DIR_PHILADELPHIA) points one place somewhere else, such as a
 * smoke build while the full build runs. */
const LOTS = resolve(process.env.LOT_DATA_DIR ?? resolve(homedir(), 'musa-drive/lots'));
export function lotRoot(place: string): string {
  const own = process.env[`LOT_DATA_DIR_${place.toUpperCase()}`];
  return resolve(own ?? resolve(LOTS, place));
}
const BASE_URL = 'file:///lots/';
const fileFetch: Fetcher = async (url) => {
  const [place, ...rest] = url.slice(BASE_URL.length).split('/');
  const root = lotRoot(place);
  const path = resolve(root, ...rest);
  return path.startsWith(root) && existsSync(path) ? new Response(readFileSync(path)) : new Response('missing', { status: 404 });
};
const LOAD = { baseUrl: BASE_URL, fetch: fileFetch };
/** find_lot's address index on disk (<place>/addresses/, pipeline/address_index.py), read like the browser does. */
const ADDRESS_INDEX = addressIndexSource(LOAD);

/** Every lot record of one tract on disk. */
export const nodeTractLots = (geoid: string) => loadTractLots(geoid, LOAD);

/** Tract GEOIDs with a head file on disk for one place, sorted. */
export function tractsOnDisk(place: string): string[] {
  const dir = resolve(lotRoot(place), 'detail');
  return existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{11}\.json\.gz$/.test(f)).map((f) => f.slice(0, 11)).sort() : [];
}

/** data_version of one place's build, from its manifest. */
export function lotDataVersion(place: string): string | null {
  const f = resolve(lotRoot(place), 'manifest.json');
  return existsSync(f) ? ((JSON.parse(readFileSync(f, 'utf8')) as { data_version?: string }).data_version ?? null) : null;
}

const lotTracts = new Map<string, Record<string, string>>();
/** Tract GEOID of a lot id, from the build's lot_tract.json. null when the place or the lot is not on disk. */
export function tractOfLot(id: string): string | null {
  // A county of two places (42003: pittsburgh, allegheny_county) has an index per place: the first that names the lot.
  for (const place of placesOfCounty(id.slice(0, 5))) {
    let table = lotTracts.get(place);
    if (!table) {
      const f = resolve(lotRoot(place), 'lot_tract.json');
      table = existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, string>) : {};
      lotTracts.set(place, table);
    }
    if (table[id]) return table[id];
  }
  return null;
}

/** A lot record by id: from memory, else from its tract file on disk. */
/** A lot record by id: from memory, else through lot_tract.json and its tract file on disk (same code as the browser). */
const recordById = (id: string): Promise<LotRecord | null> => lotByIdAnywhere(id, LOAD);

let counties: FC<CountyProps> | null | undefined;
function countiesFc(): FC<CountyProps> | null {
  if (counties === undefined) {
    const f = resolve(DATA, 'counties.geojson');
    counties = existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as FC<CountyProps>) : null;
  }
  return counties;
}

/** Addresses of every lot record on disk, per place. Read once from the detail files and kept in a temp cache file
 *  named by the build's data_version (a full city takes some seconds the first time). */
const addressCache = new Map<string, AddressEntry[]>();
function addressesOf(place: string): AddressEntry[] {
  const hit = addressCache.get(place);
  if (hit) return hit;
  const version = lotDataVersion(place) ?? 'none';
  const cacheFile = resolve(tmpdir(), `yz-musa-addresses-${version.replace(/[^\w.-]/g, '_')}.json`);
  let entries: AddressEntry[] = [];
  if (existsSync(cacheFile)) entries = JSON.parse(readFileSync(cacheFile, 'utf8')) as AddressEntry[];
  else {
    const dir = resolve(lotRoot(place), 'detail');
    for (const tract of tractsOnDisk(place)) {
      type Cites = Record<string, Citation | null> | { $cite: number };
      type Part = { lots: { lot: { id: string; address?: string | null }; rules?: { today?: { citations?: Cites } } }[]; citations?: Record<string, Citation | null>[]; more?: string[] };
      const read = (name: string) => JSON.parse(gunzipSync(readFileSync(resolve(dir, name))).toString('utf8')) as Part;
      // The town of a lot in a county place: the town rule file its citations name (a city place's town is added below).
      const townOf = (part: Part, l: Part['lots'][number]): string | undefined => {
        const c = l.rules?.today?.citations;
        const table = c && '$cite' in c ? part.citations?.[c.$cite as number] : (c as Record<string, Citation | null> | undefined);
        for (const x of Object.values(table ?? {})) {
          const t = lotTownByFile(x?.source_file);
          if (t) return t.name;
        }
        return undefined;
      };
      const head = read(`${tract}.json.gz`);
      for (const part of [head, ...(head.more ?? []).map(read)])
        for (const l of part.lots) if (l.lot.address) entries.push({ lot_id: l.lot.id, tract, place, ...(townOf(part, l) ? { town: townOf(part, l) } : {}), address: l.lot.address });
    }
    if (version !== 'none') writeFileSync(cacheFile, JSON.stringify(entries));
  }
  const only = townsOfPlace(place);
  if (only.length === 1) entries = entries.map((e) => ({ ...e, town: only[0].name }));
  addressCache.set(place, entries);
  return entries;
}

/** The public zoning text files (tier B) on disk: ZONING_TEXT_DIR, default ~/musa-drive/corpus/tierb (made by
 *  pipeline/corpus/tierb.py). Read through the same loader as the browser. */
export function zoningTextDir(): string {
  return resolve(process.env.ZONING_TEXT_DIR ?? resolve(homedir(), 'musa-drive/corpus/tierb'));
}
const TEXT_URL = 'file:///zoning_text/';
let textSource: { dir: string; src: ZoningTextSource } | null = null;
export function nodeZoningText(): ZoningTextSource {
  const dir = zoningTextDir();
  if (textSource?.dir === dir) return textSource.src;
  const src = zoningTextSource({
    baseUrl: TEXT_URL,
    fetch: async (url) => {
      const path = resolve(dir, url.slice(TEXT_URL.length));
      return path.startsWith(dir) && existsSync(path) ? new Response(readFileSync(path)) : new Response('missing', { status: 404 });
    },
  });
  textSource = { dir, src };
  return src;
}

/** The statewide place table (app/public/data/pa_places.json), read once. Empty source when the file is missing. */
let placeRows: PlacesSource | null = null;
export function nodePlaces(): PlacesSource {
  if (placeRows) return placeRows;
  const f = resolve(DATA, 'pa_places.json');
  placeRows = existsSync(f) ? memoryPlaces(JSON.parse(readFileSync(f, 'utf8')) as PlaceRow[]) : { rows: async () => null };
  return placeRows;
}

/** The tract to town split (app/public/data/tract_towns.json), read once. Empty source when the file is missing. */
let tractTownRows: TractTownsSource | null = null;
export function nodeTractTowns(): TractTownsSource {
  if (tractTownRows) return tractTownRows;
  const f = resolve(DATA, 'tract_towns.json');
  tractTownRows = existsSync(f) ? memoryTractTowns(JSON.parse(readFileSync(f, 'utf8')) as TractTowns) : { get: async () => null };
  return tractTownRows;
}

/** The ZIP code to town split (app/public/data/zip_towns.json), read once. Empty source when the file is missing. */
let zipTownRows: TractTownsSource | null = null;
export function nodeZipTowns(): TractTownsSource {
  if (zipTownRows) return zipTownRows;
  const f = resolve(DATA, 'zip_towns.json');
  zipTownRows = existsSync(f) ? memoryTractTowns(JSON.parse(readFileSync(f, 'utf8')) as TractTowns) : { get: async () => null };
  return zipTownRows;
}

/** Mean of the outer ring of a lot polygon, lon / lat. */
function lotPoint(rec: LotRecord): LngLat | null {
  const g = rec.lot.polygon;
  const ring = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0]?.[0];
  if (!ring?.length) return null;
  return [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length];
}

/** Lot tools in Node: one selected record (lot id, tract optional), a scenario, the unit on screen (testing mode) and
 * the default money settings, as the browser has them. */
function nodeLots(lot: { id: string; tract?: string } | undefined, scenario: Scenario, unit: () => LotUnit | null): LotAgentProvider {
  const tractProps = (rec: LotRecord) => data().tracts.features.find((f) => f.properties.GEOID === rec.lot.tract)?.properties;
  return {
    lotById: recordById,
    selectedLot: async () => {
      if (!lot) return null;
      const tract = lot.tract ?? tractOfLot(lot.id);
      return tract ? loadLot(lot.id, tract, LOAD) : null;
    },
    scenario: () => scenario,
    unit,
    rents: (rec) => tractRents(tractProps(rec)),
    money: (rec) => moneyOptions(rec, DEFAULT_MONEY, tractProps(rec)),
    ruleFile: (key) => ruleFileByKey(key) as Promise<Record<string, unknown> | null>,
  };
}

/** A provider with a fixed selection and ADU, as the browser would send. `lot` selects a lot record for the lot tools. */
export function nodeProvider(
  opts: {
    selectedLotId?: string | null; adu?: Adu; rule?: 'current' | 'hb2186'; lot?: { id: string; tract?: string }; scenario?: Scenario; unit?: LotUnit | null;
    /** The town selected on the map (get_rules and get_area_stats without a geoid). */
    townGeoid?: string | null;
    /** An area picked on a boundary in Test Site (get_boundary_answer without a geoid). */
    area?: AreaRef | null;
  } = {},
): DataProvider {
  const townBy = (geoid: string) => data().towns.features.find((f) => f.properties.GEOID === geoid)?.properties ?? null;
  // What set_map changes, as the browser's store would: later tool calls see the new ADU, rules and unit.
  let adu = opts.adu ?? BASE;
  let rule = opts.rule ?? 'current';
  let unit = opts.unit ?? null;
  return {
    lots: nodeLots(opts.lot, opts.scenario ?? 'today', () => unit),
    zoningText: nodeZoningText(),
    // search_tool_docs: the committed app/src/agent/docsIndex.json, read as a JSON import.
    docs: bundledDocs,
    places: nodePlaces(),
    tractTowns: nodeTractTowns(),
    zipTowns: nodeZipTowns(),
    area: () => opts.area ?? null,
    addressIndex: ADDRESS_INDEX,
    async lotById(id) {
      const lot = byId(id);
      return lot ? siteOf(lot) : null;
    },
    async selected() {
      const lot = opts.selectedLotId ? byId(opts.selectedLotId) : null;
      if (lot) return siteOf(lot);
      // A lot record selected (testing mode): its tract and town, as the browser's spot has them.
      const rec = opts.lot ? await recordById(opts.lot.id) : null;
      if (!rec) return opts.townGeoid ? { lot: null, tract: null, town: townBy(opts.townGeoid) } : null;
      const pt = lotPoint(rec);
      const tract = data().tracts.features.find((f) => f.properties.GEOID === rec.lot.tract)?.properties ?? null;
      const town = opts.townGeoid ? townBy(opts.townGeoid) : pt ? (findFeature(data().towns, pt)?.properties ?? null) : null;
      return { lot: null, tract, town };
    },
    async town(geoid) {
      if (!geoid) return (await this.selected())?.town ?? null;
      return townBy(geoid);
    },
    async addressBook() {
      const places = LOT_PLACE_IDS.filter((pl) => existsSync(resolve(lotRoot(pl), 'detail')));
      return { entries: places.flatMap(addressesOf), scope: `all lot records on disk (${places.join(', ')})` };
    },
    async areas() {
      return { tracts: data().tracts, towns: data().towns, counties: countiesFc() };
    },
    async searchLots() {
      // Around the selected lot: its tract's lots (like the map zoomed in on it).
      const sel = opts.selectedLotId ? byId(opts.selectedLotId) : null;
      if (!sel) return { lots: [], center: null, scope: 'nothing selected' };
      const tract = findFeature(data().tracts, [sel.lon, sel.lat])?.properties.GEOID;
      const lots = (tract ? (data().lots.get(tract) ?? []) : []).map((l) => siteOf(l) as SiteRecord & { lot: Lot });
      return { lots, center: [sel.lon, sel.lat], scope: `tract ${tract}` };
    },
    adu: () => adu,
    rule: () => rule,
    /** set_map with no map: the same changes and the same words as the browser (mapText.ts, placeMatch.ts). */
    async setMap(input: SetMapInput) {
      switch (input.action) {
        case 'fly_to_lot': {
          const id = input.lot_id ?? '';
          const found = byId(id) ?? (id ? await recordById(id) : null);
          return found ? `Selected lot ${id}` : `Lot ${input.lot_id} not found in the loaded data`;
        }
        case 'fly_to_place': {
          if (!input.place) return 'No place was given.';
          if (isState(input.place)) return STATE_TEXT;
          const m = matchLotPlace(input.place, data().towns.features);
          if (m.kind === 'ambiguous') return ambiguousText(m);
          if (m.kind === 'lot') return lotPlaceText(m.place);
          const f = outlineOf(input.place, countiesFc()?.features) ?? outlineOf(input.place, data().towns.features);
          return f ? outlineText(String(f.properties.NAMELSAD ?? f.properties.NAME)) : notFoundText(input.place);
        }
        case 'highlight':
          return `Highlighted ${(input.lot_ids ?? []).length} lots`;
        case 'set_adu':
          adu = aduFromInput(adu, input);
          return aduText(adu);
        case 'set_rule':
          rule = input.rule === 'hb2186' ? 'hb2186' : 'current';
          return ruleText(input.rule);
        case 'set_unit': {
          if (!opts.lot) return SET_UNIT_NO_LOT;
          const cur: UnitDraft = unit
            ? { ...DEFAULT_UNIT, type: unit.type, width: unit.width_ft, depth: unit.depth_ft, stories: unit.stories ?? 1, height: unit.height_ft ?? null, units: unit.units === 2 ? 2 : 1 }
            : DEFAULT_UNIT;
          const u = { ...cur, ...unitFromInput(cur, input) };
          unit = { type: u.type, width_ft: u.width, depth_ft: u.depth, stories: u.stories, height_ft: u.height, units: u.units };
          return unitText(u);
        }
      }
    },
  };
}
