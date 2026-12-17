// Prints the tested backyard cottage of one lot as JSON, with the app's own code (siteData / unitVerdict), so the
// Blender still puts the cottage exactly where the tool's site view does. Default unit (DEFAULT_UNIT: detached_new,
// 20 x 30 ft, 1 story, height from the verdict), scenario "today", position "best".
//   node --experimental-transform-types --import ./tools/blender/ts_register.mjs tools/blender/adu_box.mts <lot dir> <lot id> [design.json]
// Optional: a Design Studio file for this lot (the studio's JSON export, or a bare design) adds `exterior` (design/
// exterior.ts exteriorSpec: size, stories, roof, doors and windows per side, outside colours), `exterior_ring` (the
// box to build it on, as the app does: the design's size at the tested box's centre and orientation, ordered front
// wall first), `exterior_own_size` (the ring is not the tested box's size) and `exterior_fits` (the fit checked again
// for the design: render/designSite.ts). Without the file the output is unchanged.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { joinGeometry, unpackCitations, unpackRecords } from '../../app/src/lib/lot/load.ts';
import { attachNearBuildings } from '../../app/src/lib/lot/near.ts';
import { DEFAULT_UNIT, siteData, unitInput } from '../../app/src/tool/testState.ts';
import { unitVerdict } from '../../app/src/lib/lot/verdict.ts';
import { eaveFt } from '../../app/src/tool/cottage.ts';
import { exteriorSpec } from '../../app/src/tool/design/exterior.ts';
import { importJSON } from '../../app/src/tool/design/persist.ts';
import { designForBox } from '../../app/src/tool/render/designCottage.ts';
import { designSite } from '../../app/src/tool/render/designSite.ts';

const args = process.argv.slice(2);
const [placeDir, lotId, designFile] = args.filter((a) => !a.startsWith('--'));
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
// "inline": the lot records carry their own geometry, there is no file to join.
if (head.geometry && head.geometry !== 'inline') joinGeometry(lots, gz(head.geometry).lots);
// The neighbors' buildings, so the cottage keeps clear of them as in the app (load.ts does the same).
attachNearBuildings(lots);
const lot = lots.find((l) => l.lot.id === lotId);
if (!lot) throw new Error(`lot ${lotId} not in ${tract}`);
const scenario = 'today';
const v = unitVerdict(lot, unitInput(DEFAULT_UNIT, scenario));
const sd = siteData(lot, DEFAULT_UNIT, v);
const u = sd.unit;
// The studio's design, if given (optional fields only).
let extra: Record<string, unknown> = {};
if (designFile) {
  const r = importJSON(readFileSync(designFile, 'utf8'));
  if (!r.ok) throw new Error(`design ${designFile}: ${r.error}`);
  const box = u ? designForBox(r.doc, u.ring, { useSize: true }) : null;
  const ds = designSite(lot, DEFAULT_UNIT, v, sd, r.doc).unit;
  extra = { exterior: exteriorSpec(r.doc), exterior_ring: box?.ring ?? null, exterior_own_size: box?.ownSize ?? false, exterior_fits: ds?.design ? ds.fits : null };
}
console.log(JSON.stringify({
  lot_id: lotId, tract, scenario, status: v.status,
  unit: u ? { ring: u.ring, fits: u.fits, height_ft: u.heightFt, stories: u.stories, eave_ft: eaveFt(u.heightFt, u.stories),
    width_ft: v.placed?.width_ft ?? DEFAULT_UNIT.width, depth_ft: v.placed?.depth_ft ?? DEFAULT_UNIT.depth,
    angle_deg: v.placed?.angle_deg ?? null, where: v.placed?.where ?? null } : null,
  best_ring: sd.best,
  ...extra,
}));
