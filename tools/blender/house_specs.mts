// Prints the house specs of a lot's 3D scene as JSON, with the app's own generator (app/src/tool/render/houseGen.ts),
// so the Blender stills build the same houses as the live view: the lot's own buildings and its neighbours' within
// the live scene's reach (114 m of the lot's middle), each with its assessor look record and LiDAR roof when there is
// one. See "House spec" in README.md.
//   node --experimental-transform-types --import ./tools/blender/ts_register.mjs tools/blender/house_specs.mts <lot dir> <lot id> [--ground grid.json] [--reach 114] [--tracts a,b]
// <lot dir> is the place's folder (~/musa-drive/lots/pittsburgh). Without --ground the ground is flat (0): heights in
// the spec are above each house's own ground anyway, only the slope-driven parts (floor height on a hill, stoop
// steps, basement windows) need it. grid.json: { "lon0", "lat0", "dlon", "dlat", "nx", "ny", "z": [row-major, ny rows
// of nx, metres] } with (lon0, lat0) the south-west sample.
// --tracts a,b,...: also read these tracts' lot records (and look / roof records), so neighbours across a tract line are
// built too (render_lot.py passes the tracts of every building within its radius).
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { joinGeometry, unpackCitations, unpackRecords } from '../../app/src/lib/lot/load.ts';
import { footprintsOf, neighbourBuildings } from '../../app/src/tool/render/buildings.ts';
import { makeFrame } from '../../app/src/tool/render/ground.ts';
import { houseInputs, lotContexts } from '../../app/src/tool/render/houseData.ts';
import { houseSpecs, specJson } from '../../app/src/tool/render/houseGen.ts';
import { readLookFile } from '../../app/src/tool/render/look.ts';
import { readRoofFile } from '../../app/src/tool/render/roofs.ts';

const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const pos = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
const [placeDir, lotId] = pos;
if (!placeDir || !lotId) throw new Error('usage: house_specs.mts <lot dir> <lot id> [--ground grid.json] [--reach 114]');
const reach = Number(opt('--reach') ?? 114);
const tracts = JSON.parse(readFileSync(join(placeDir, 'lot_tract.json'), 'utf8')) as Record<string, string>;
const tract = tracts[lotId];
if (!tract) throw new Error(`no tract for ${lotId}`);
const gz = (f: string) => JSON.parse(gunzipSync(readFileSync(join(placeDir, 'detail', f))).toString('utf8'));
const tractLots = (t: string) => {
  const head = gz(`${t}.json.gz`);
  let ls = unpackCitations(unpackRecords(head), head.citations) as any[];
  for (const f of head.more ?? []) {
    const m = gz(f);
    ls = ls.concat(unpackCitations(unpackRecords(m), m.citations) as any[]);
  }
  if (head.geometry && head.geometry !== 'inline') joinGeometry(ls, gz(head.geometry).lots);
  return ls;
};
const allTracts = [tract, ...(opt('--tracts') ?? '').split(',').filter((t) => t && t !== tract)];
let lots: any[] = [];
for (const t of allTracts) {
  try {
    lots = lots.concat(tractLots(t));
  } catch (e) {
    console.error(`skip tract ${t}: ${e}`);
  }
}
const rec = lots.find((l) => l.lot.id === lotId);
if (!rec) throw new Error(`lot ${lotId} not in ${tract}`);

// The live scene's frame: the middle of the lot's box (sceneData.ts originOf).
const g = rec.lot.polygon;
const pts = (g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p: number[][][]) => p[0])).flat() as number[][];
const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
const origin: [number, number] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
const frame = makeFrame(origin[0], origin[1]);

let groundAt = (_x: number, _y: number) => 0;
const gridFile = opt('--ground');
if (gridFile) {
  const gr = JSON.parse(readFileSync(gridFile, 'utf8')) as { lon0: number; lat0: number; dlon: number; dlat: number; nx: number; ny: number; z: number[] };
  const at = (i: number, j: number) => gr.z[Math.max(0, Math.min(gr.ny - 1, j)) * gr.nx + Math.max(0, Math.min(gr.nx - 1, i))];
  groundAt = (x, y) => {
    const [lon, lat] = frame.toLonLat([x, y]);
    const fi = (lon - gr.lon0) / gr.dlon, fj = (lat - gr.lat0) / gr.dlat;
    const i = Math.floor(fi), j = Math.floor(fj), u = fi - i, v = fj - j;
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  };
}

const own = footprintsOf(rec.buildings ?? [], frame, Infinity, `${lotId}/`);
const neighbours = neighbourBuildings(lots, lotId, frame, reach);
const fps = [...own, ...neighbours];
const read = (dir: string, parse: (raw: unknown) => Map<string, any>) => {
  const out = new Map<string, any>();
  for (const t of allTracts) {
    const f = join(placeDir, dir, `${t}.json`);
    if (existsSync(f)) for (const [k, v] of parse(JSON.parse(readFileSync(f, 'utf8')))) out.set(k, v);
  }
  return out;
};
const data = {
  looks: read('look', readLookFile),
  roofs: read('roofs', readRoofFile),
  lots: lotContexts(lots, frame, new Set(fps.map((f) => f.key.slice(0, f.key.indexOf('/'))))),
};
const specs = houseSpecs(houseInputs(fps, data, null), { groundAt });
console.log(JSON.stringify({ lot_id: lotId, tract, origin, frame: 'plan metres, x east, y north, from origin (equirectangular)', specs: specs.map(specJson) }));
