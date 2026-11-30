// Counties with more than one lot place. The lot loader (load.ts) sends a tract of such a county to its second place
// when that place's build holds the tract, to both places when both builds hold it (a tract across the city line:
// its lots are the two tract files together), and to the county's first place (PLACE_BY_COUNTY) otherwise. Lot ids
// carry only the county (42003-<parcel id>), so a lot found by id alone is looked up in each place's lot_tract index
// in turn (lotTractOf).
//
// Allegheny County (42003): `pittsburgh` is the city (county wards 101 to 132, its own hand-checked build) and
// `allegheny_county` the suburban towns (pipeline/places/allegheny_county.py). The lists below are the tracts of the
// allegheny_county build (lots/allegheny_county/manifest.json) and those of them the pittsburgh build
// (pittsburgh-20261126-d747c67f1d) holds too. A rebuild of either place that gains a tract must update them
// (tests/test_places_allegheny.py checks them against a build on disk).

export interface CountySplit {
  /** The county's second place. */
  place: string;
  /** Tract GEOIDs (11 digits) the second place's build holds. */
  tracts: ReadonlySet<string>;
  /** Tracts of `tracts` that the first place's build holds too. */
  shared: ReadonlySet<string>;
}

/** Tract codes (the 6 digits after 42003) of the allegheny_county build. */
const ALLEGHENY_COUNTY_TRACTS: readonly string[] = [
  '409001', '409002', '451101', '451102', '451104', '451105', '451300', '472400', '473100', '473200', '473300', '473401', '473402', '473500',
  '473601', '473602', '474101', '474203', '475101', '475102', '475200', '475301', '475303', '475304', '475401', '475402',
  '476100', '479000', '519000', '521100', '521200', '521301', '521302', '521401', '521402', '521500', '523100', '523200',
  '523300', '523400', '523501', '523502', '523600', '523701', '523702', '523800',
];

/** Tract codes of the allegheny_county build that the pittsburgh build holds too. */
const SHARED_WITH_PITTSBURGH: readonly string[] = [
  '473100', '479000', '523100',
];

const geoids = (codes: readonly string[]) => new Set(codes.map((c) => `42003${c}`));

export const COUNTY_SPLITS: Readonly<Record<string, CountySplit>> = {
  '42003': { place: 'allegheny_county', tracts: geoids(ALLEGHENY_COUNTY_TRACTS), shared: geoids(SHARED_WITH_PITTSBURGH) },
};
