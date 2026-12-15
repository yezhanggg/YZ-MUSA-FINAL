// Prints the tested backyard cottage of one lot as JSON, with the app's own code (siteData / unitVerdict), so the
// Blender still puts the cottage exactly where the tool's site view does. Default unit (DEFAULT_UNIT: detached_new,
// 20 x 30 ft, 1 story, height from the verdict), scenario "today", position "best".
//   node --experimental-transform-types --import ./tools/blender/ts_register.mjs tools/blender/adu_box.mts <lot dir> <lot id>
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { joinGeometry, unpackCitations, unpackRecords } from '../../app/src/lib/lot/load.ts';
import { DEFAULT_UNIT, siteData, unitInput } from '../../app/src/tool/testState.ts';
import { unitVerdict } from '../../app/src/lib/lot/verdict.ts';
import { eaveFt } from '../../app/src/tool/cottage.ts';

const [placeDir, lotId] = process.argv.slice(2);
const tracts = JSON.parse(readFileSync(join(placeDir, 'lot_tract.json'), 'utf8'));
const tract = tracts[lotId];
if (!tract) throw new Error(`no tract for ${lotId}`);
const gz = (f: string) => JSON.parse(gunzipSync(readFileSync(join(placeDir, 'detail', f))).toString('utf8'));
const head = gz(`${tract}.json.gz`);
let lots = unpackCitations(unpackRecords(head), head.citations) as any[];
for (const f of head.more ?? []) {
  const m = gz(f);
  lots = lots.concat(unpackCitations(unpackRecords(m), m.citations) as any[]);
}
if (head.geometry) joinGeometry(lots, gz(head.geometry).lots);
const lot = lots.find((l) => l.lot.id === lotId);
if (!lot) throw new Error(`lot ${lotId} not in ${tract}`);
const scenario = 'today';
const v = unitVerdict(lot, unitInput(DEFAULT_UNIT, scenario));
const sd = siteData(lot, DEFAULT_UNIT, v);
const u = sd.unit;
console.log(JSON.stringify({
  lot_id: lotId, tract, scenario, status: v.status,
  unit: u ? { ring: u.ring, fits: u.fits, height_ft: u.heightFt, stories: u.stories, eave_ft: eaveFt(u.heightFt, u.stories),
    width_ft: v.placed?.width_ft ?? DEFAULT_UNIT.width, depth_ft: v.placed?.depth_ft ?? DEFAULT_UNIT.depth,
    angle_deg: v.placed?.angle_deg ?? null, where: v.placed?.where ?? null } : null,
  best_ring: sd.best,
}));
