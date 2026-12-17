# Blender tools

Scripts that make the 3D cottage look real. They run Blender with no window ("headless").
Blender 5.3 is at `/Applications/Blender.app/Contents/MacOS/Blender` (called `Blender` below).
Always give absolute paths.

## cottage_kit.py — the kit of house parts, textures and sky

What it makes, in `app/public/render/`:

| File | What it is | Size |
|---|---|---|
| `cottage_kit.glb` | window, door, door light, stoop, fascia and gutter pieces, plus one swatch each of the siding, roof and concrete materials; textures inside as WebP | about 220 KB |
| `cottage_kit.json` | each part: anchor (where its origin is), size, how to place it, materials, texture tile sizes, sun direction | 7 KB |
| `sky_env.hdr` | 512 x 256 sky picture for reflections and soft light (afternoon sun in the south-west, 35° up) | about 130 KB |

Inputs: none. Everything is made from code and fixed random seeds (no downloads, no photos), so a
re-run gives the same result.

```sh
Blender -b --factory-startup -P tools/blender/cottage_kit.py -- \
    --out /Users/ye/Documents/YZ-MUSA-FINAL/app/public/render
tools/blender/pack_kit.sh "${TMPDIR%/}/cottage_kit_raw.glb" \
    /Users/ye/Documents/YZ-MUSA-FINAL/app/public/render/cottage_kit.glb
```

Run time: about 10 s for the script, about 20 s for packing (npx fetches the glTF Transform CLI the
first time). Options: `--tex 1024` texture size, `--quality 80` WebP quality, `--sky-w 512` sky width,
`--work <folder>` where the unpacked GLB goes (default: the system temp folder).

How it works, briefly:
- Parts are boxes and profiles built in metres, bevelled a few millimetres where light catches the edges.
  Wall parts sit fully in front of the wall plane, so the web view needs no holes in its walls.
- Textures: tileable noise (made in the Fourier domain, so it repeats exactly) shapes the boards,
  seams and concrete; Cycles bakes colour, roughness and a normal map from a real-size bump.
- Sky: Blender's physical sky (multiple scattering, sun disc off), resampled into the layout three.js
  expects and scaled so the sky gives one third of the sun's light on the ground.

`pack_kit.sh` runs glTF Transform (MIT, through `npx`, not a project dependency): dedup, weld, prune,
then meshopt compression with 16-bit positions, 10-bit normals, 12-bit UVs.

## kit_preview.py — a check picture

Builds a small test cottage from the packed kit (plinth, siding walls, standing-seam roof, gutter,
door, stoop, light, two windows) on a lawn under the same sky, and renders it in Cycles on the GPU:
64 samples, denoised, Khronos PBR Neutral, 1600 x 1000. Also writes a close-up `_detail.png`.

```sh
Blender -b --factory-startup -P tools/blender/kit_preview.py -- \
    --kit /Users/ye/Documents/YZ-MUSA-FINAL/app/public/render \
    --out /Users/ye/Documents/YZ-MUSA-FINAL/test-results/render-compare/kit_preview.png
```

Run time: about 30 s on an M3 Pro (both pictures). The output folder is not committed.

## Notes for the three.js side

- glTF axes: +Y up, north = -Z, east = +X. Every wall part faces out of the wall along +Z; its anchor
  is the node origin. Each part is an empty node named after the part (`window_1x1`, `door`, ...) with
  one child mesh `<name>_mesh`. Clone the parent and move it; leave the child alone, it carries the
  meshopt dequantization transform. The loader needs `MeshoptDecoder` (`three/examples/jsm/libs/meshopt_decoder.module.js`).
- Material names: `trim_paint`, `glass`, `door_paint`, `metal_dark`, `lamp_glass`, `concrete`,
  `siding`, `roof_seam`. Take `siding` and `roof_seam` from the `swatch_siding` / `swatch_roof` meshes.
  Texture tiles: siding 1.2 m, roof 0.9 m (seams run along v, down the slope), concrete 2.0 m.
- Light to match the stills: DirectionalLight from `sun.direction_to_sun_threejs` at intensity 4,
  `sky_env.hdr` as `scene.environment` at intensity 1, `NeutralToneMapping`.

## render_lot.py — a photoreal still of one lot with its cottage

```sh
Blender -b --factory-startup -P tools/blender/render_lot.py -- --lot 42003-0086N00208000000
# options: --res 2400 1500 (web size; the master is 1.5x)  --samples 128  --out-dir <master folder>
#          --web-dir <folder>  --quick (960 x 600, 32 samples, review folder only)  --top 120 (debug: plan view)
#          --design <file>.design.json (the designed cottage)  --reach 260  --plain-houses
```

Showcase lots (Pittsburgh): `42003-0086N00208000000` (5459 Beacon St), `42003-0116K00029000000`
(405 Venture St, steep), `42003-0033F00236000000` (305 Alice St, tour demo).

Inputs, all read from disk except the photo tiles:
- Lot record: `~/musa-drive/lots/<place>/lot_tract.json` gives the tract, then `detail/<tract>.json.gz` (plus its
  `.p2` chunks and `.geom` file), the same files `app/src/lib/lot/load.ts` reads. Neighbour buildings: every lot of
  the place within 300 m (cached in `~/musa-drive/cache/render_buildings/`). Height = `height_ft` (ridge); a
  missing height falls back to 26 / 11 / 8 ft for main / garage / shed.
- The cottage: `adu_box.mts` runs the app's own code (`siteData(lot, DEFAULT_UNIT, unitVerdict(...))`, scenario
  `today`, unit `detached_new` 20 x 30 ft, 1 story, position "best") and prints `unit.ring`, `unit.heightFt`,
  `unit.stories`; the eave comes from `eaveFt` in `app/src/tool/cottage.ts`. Plain Node 22 runs it
  (`--experimental-transform-types` and the small resolver in `ts_hooks.mjs`), so the still always puts the
  cottage where the site view does. Walls, gable roof (ridge = tested height above the highest ground under the
  box), 0.18 m plinth, 1 ft overhang, door and window places follow `app/src/tool/render/cottageMesh.ts`; the
  parts are the kit's (`cottage_kit.glb`). The plinth reaches 0.25 m under the lowest ground corner.
- Terrain: `<place>/tiles/terrain.pmtiles` (Terrarium PNG, read by `pmtiles_read.py`), smoothed one pixel and
  sampled bicubically onto a mesh with 0.5 m squares near the lot.
- Aerial photo: PEMA 2021-2023 tiles from PASDA (z20 within 130 m, z18 to 340 m, z17 to 700 m), Esri World
  Imagery for any tile PEMA does not give. Four requests at a time; tiles and mosaics are cached in
  `~/musa-drive/cache/render_tiles/`. Where neither has a z20 picture, Esri answers with a grey "Map data not yet
  available" tile; `decode_tile` spots it (over 60 % of its pixels at grey 204) and uses the matching part of the
  parent tile one to three zoom levels up instead. Mosaics built before this rule must be deleted from the cache.
- Ground look (16 Dec 2026, for steep wooded lots): every mosaic gets the shade lift (`lot_data.shade_lift`, the same
  numbers as the live view's `aerialPolicy.ts` `shadeLift`: where the photo's 5 m local mean luma is under 100, scale it
  up by (100 / mean)^0.6, at most 1.35; open ground and roofs untouched), cached beside the raw mosaic as `*_lift.png`,
  the finest as `*_lift_sharp2.png` (1 px plus ~3 px unsharp mask). The ground is shaded with its normal turned 70 %
  toward straight up (`FLAT_SHADE`): the photo already holds the slope's light, so a hillside facing away from the sun
  is not darkened twice. The lot band keeps the photo's own detail (photo / local mean, square root, 0.6-1.5), and dark
  unpaved ground gets leaf-litter speckle and a micro bump (Voronoi ~4 cm leaves, fine twigs) with a roughness
  break-up. The roof colours still read the unlifted photo.
- Camera and sun: `app/public/render/view.json` (shared with the live 3D view; its `notes` define the camera).
- Houses (the lot's own and every neighbour within `--reach`, default 260 m): built from the app's house specs, the
  same houses the live 3D view shows (section "House spec" below; `houses_bpy.py`). render_lot.py writes a lon/lat
  height grid of its own terrain (`--ground`), runs `house_specs.mts` with the lot's tract plus every tract that has a
  building within the radius (`--tracts`), fits the specs' local frame to the still's (per-axis affine over every ring
  point, residual under 1 cm) and builds the walls with the openings cut out, reveals, sills, lintels or casings,
  shutters, double-hung and six-over-six sashes, panel doors and garage doors, roofs by form (gable, gambrel, shed,
  hip, flat with coping and bracketed cornices) with fascia, gutters and downspouts, dormers, chimneys, porches
  (brick knee walls or balusters, steps), canted bays and stoops. Houses beyond 110 m skip the small trim.
  Materials are Cycles versions of `houseLook.ts`: running-bond brick (0.215 x 0.0762 m, dark clinkers), lap siding,
  board and batten, stucco, coursed stone, block and a stone foundation below the first floor; shingle, slate,
  standing-seam metal, roll roofing and tile; glass with interiors, blinds and curtains and the sky in it. Roof
  colours are the spec's tinted toward the aerial photo (houseGen.ts `roofTint`). LiDAR roof forms are used where
  `roofs/<tract>.json` has the building (the spec's `source.lidar`). A building no spec covers (outside the reach, or
  a tract that failed to read) keeps the old plain extrusion; `--plain-houses` uses extrusions for all.
- The cottage, three ways (the sidecar's `drawn_as`):
  - kit cottage: the tested box, as above, when the box fits;
  - designed cottage (`--design <file>.design.json`, a Design Studio file): `adu_box.mts` adds `exterior`,
    `exterior_ring`, `exterior_fits`; the cottage is built as `render/cottageMesh.ts` builds a design (size, roof form
    and pitch, overhang, eave, every door and window per side with its type, siding / roof / trim colours and textures,
    stoop and steps at ground doors). Written to `~/musa-drive/renders/<place>/designs/<lot>_<design>.{png,webp,json}`,
    not into the lot's stills or `index.json`;
  - ghost: a unit that does not fit where it stands (`unit.fits` false; the box is the app's honest-miss box) is a
    see-through red massing with solid red edges, no finished cottage, no path or stair, as the live view draws it.
- Old aerial mosaics: delete `~/musa-drive/cache/render_tiles/mosaics/` after a change to the aerial rules or a moved
  box (the mosaic's frame is centred on the lot plus the box). Cleared 16 Dec 2026 (one-source-per-ring rule).
- The cottage door goes on the long wall that faces the camera (`view.json` notes, "door").
- Trees: `lot_trees.py` (system Python: rasterio, pyproj, scipy, geopandas) reads the tree class of the project's own
  land cover model (`~/musa-drive/processed/<place>/cover_work/div7_3m_tta/tiles.vrt`, 0.6 m, NAIP imagery), removes
  buildings, the cottage and a band around it, the lot's buildable area and 3 m either side of every street
  centreline (`streets.parquet`), and places trunks at the deepest canopy points, crowns kept apart (crown radius
  2.5-7 m, height 8-18 m). render_lot.py then drops any tree whose crown would reach within 2.5 m of the cottage or
  stand in the camera's line of sight to it or to the main house. `trees_bpy.py` builds five leaf-off deciduous
  variants (branches down to sixth-order twigs) and places linked copies. Trees are not photo-shadow casters: the
  leaf-off photo already holds their shadows. Positions are approximate (the model maps canopy,
  not stems); the sidecar JSON says so in `credits.trees`. Cached in `~/musa-drive/cache/render_trees/`.
  Where the trees come from, in order: that cache (the showcase lots), else the place's tree tiles (see
  "lot_trees.py --place" below; render_lot.py applies the lot's own rules to them: no trunk in the cottage box grown
  1.6 times or on the buildable area), else a new `lot_trees.py` run for the lot. Delete a lot's cache file to move
  it to the tiles.
- Trees for the live 3D view: after each still, render_lot.py writes `<lots-dir>/<place>/renders/<lot>.trees.json`,
  `{"version": 1, "lot_id", "trees": [{"lon", "lat", "height", "crown_r", "variant", "rot"}]}`: the same trees with
  every rule applied except the camera's sight line (the browser applies it for its own default camera), and lists
  it under `"trees"` in `renders/index.json` beside `"stills"`. To refresh the lists from the cache and the
  sidecar JSON without rendering (system Python, no Blender):
  `python3 tools/blender/lot_trees.py --web ~/musa-drive/lots/pittsburgh/renders <lot id> ...`. The app draws them
  as four instanced leaf-off variants (`app/src/tool/render/trees.ts`, `treeMesh.ts`). Every other lot gets its
  trees from the place's tree tiles (next section).
- A straight 0.9 m concrete path from in front of the cottage stoop to the nearest side of the main house, turning
  once at the cottage's end if it would cross the cottage; left out when any part would leave the lot.
- Walk-out stair: where the ground falls away in front of the door, concrete fills under the kit's two steps and the
  flight carries on (0.18 m risers, 0.28 m treads, at most 16 more) until the next step would meet the ground; the
  path then starts 0.35 m past the foot of the stair.
- The ground photo gets fine procedural grain, a little more on grass, and a de-purple correction in its shadows
  (the leaf-off PEMA cast). Inside the lot and a 15 m band around it (point attribute `lotband`), unpaved ground
  blends to a procedural winter ground: matted dry grass and leaf litter whose colour is the photo's own local
  average (a 1.8 m-pixel copy of the z20 mosaic), fading back to the photo outside. The live 3D view does the same
  in its photo shader (`app/src/tool/render/winterGround.ts`: a band mask texture from the lot polygon, the
  mosaic's 16-pixel box mean).

Light and finish (settings after Pixel Axon's real look): physical sky without the sun disc at the kit's strength;
sun 4 from the south-west at 35 degrees. The photo already shows real shadows, so the ground gets two suns of
its own through light linking: 62 % shadowed only by the cottage and the extruded buildings, 38 % without
shadows, so new shadows read softened. The ground photo uses linear filtering (Cycles' cubic filter is a B-spline
and softens it); no depth of field. Exposure puts a white surface in full sun at 0.92 under Khronos
PBR Neutral. Cycles on the Metal GPU, 128 samples, adaptive 0.01, OIDN (prefilter accurate, quality high), light
tree, 8 bounces. Compositor: haze from the mist pass and a very light vignette, no grade.

Outputs:
- master PNG, 3600 x 2250: `~/musa-drive/renders/<place>/<lot>.png`
- web still, 2400 x 1500 WebP (quality 86): `~/musa-drive/lots/<place>/renders/<lot>.webp`, with
  `<lot>.json` beside it (camera, sun, exposure, render settings and times, the exact ADU box and the credits).
  In dev the app serves it as `/data/lots2/<place>/renders/<lot>.webp`.
- a copy of the WebP and JSON in `test-results/render-compare/stills/` for review.

The stills are data, not code: they are not committed here. To publish them, after `tools/publish_lots.sh` has
built the host folder that holds the place (Pittsburgh is in `~/musa-drive/host_a`, repository
`backyard-homes-lots`, see `docs/HOSTING.md`), copy the folder `~/musa-drive/lots/<place>/renders/` to
`<host folder>/lots/<place>/renders/` and push that repository as usual. `publish_lots.sh` does not copy
`renders/` by itself. The JSON sidecars hold no local paths.

Time on an M3 Pro: about 1 minute to build a scene the first time (neighbour scan and photo tiles), seconds after
that; the render times are in each JSON sidecar.

## lot_trees.py --place — trees for every lot of a place

The live 3D view shows trees around every lot, not only the lots with a still. They come from one run over the
whole place, written as small tiles the browser fetches for the ground it draws.

```sh
python3 tools/blender/lot_trees.py --place pittsburgh            # writes ~/musa-drive/lots/pittsburgh/trees/
python3 tools/blender/lot_trees.py --place philadelphia          # any place with a land cover source and lot records
# options: --workers 8   --lots-dir ~/musa-drive/lots   --out <folder>   --run <cover_work run>
```

The land cover a place reads is the same source as its lot-level cover (`pipeline/vision/cover_lookup.py`), picked by
`cover_source` in lot_trees.py:
- Pittsburgh: the ensemble `cover_work/div7_3m_tta/tiles.vrt` (0.6 m, NAIP 2022).
- Philadelphia: the city's 2018 land cover raster (`raw/landcover/philadelphia/landcover_2018.tif`, 2 ft, from 2018
  lidar and 2017 NAIP, tree canopy = 1). The NAIP model reads tree poorly in Philadelphia (tree IoU about 0.26, see
  docs/MODEL_CARD_landcover.md), so lot cover uses this raster too. The raster is in US feet (EPSG:2272): the builder
  works in metres whatever the raster's unit.
- Every other place: the 5-class model `cover_work/r34_c5_s0/tiles.vrt`. `--run` picks another run.

System Python (rasterio, pyproj, scipy, geopandas, shapely). Run time on an M3 Pro: about 2 minutes (50 s to
read every building of the lot records, 75 s for the trees on 8 cores).

How it works, in plain words:
- Input: the tree class of the place's land cover (above), every building outline in the place's lot records (`detail/*.json.gz`), and the street centrelines
  (`streets.parquet`).
- The model's tiles (1024 pixels, about 610 m; for a single raster, 1024-pixel windows of it) are done one at a time, each with a 64-pixel (38 m) margin. The tree
  pixels are opened by one pixel; pixels on a building or within 3 m of a street centreline are taken out.
- Trunks go at the deepest canopy points (farthest from the canopy edge), deepest first, two trunks never closer
  than 0.75 x the sum of their crowns: crown radius = depth + 1.5 m (2.5 to 7 m), height about 2.2 x the crown
  (8 to 18 m), one of four variants and a random turn. The same rule as the per-lot run (`greedy_trunks`).
- A tile keeps the trunks inside it; where two neighbouring tiles' trunks crowd each other, the deeper one stays.
- Not applied here, because they belong to one lot: the tested cottage (and a band round it) and the lot's
  buildable area. The reader applies them for the lot it shows: the browser in `lotRules`
  (`app/src/tool/render/trees.ts`) for the open lot and its current cottage, render_lot.py in `trees_from_tiles`.
- Positions are approximate: the model maps canopy, not stems. The live view's credits say "Trees from land cover,
  positions approx.".

Output, under `~/musa-drive/lots/<place>/trees/`:
- `16/<x>/<y>.bin`, one file per web-mercator tile at zoom 16 (about 470 m square in Pittsburgh) that holds trees:
  8 bytes of header (`BHT1` and the count), then 8 bytes a tree: position in the tile (two 16-bit numbers, under 1 cm
  steps), height (0.1 m), crown radius (0.05 m), variant and turn.
- `index.json`: the format, the method, the tree count and the list of tiles with their counts. The browser reads
  it first and asks only for listed tiles, so there are no failed requests.

Pittsburgh (15 Dec 2026): 801,959 trees in 879 tiles, 6.4 MB in all (median tile about 970 trees, 8 KB; the
largest 2,033 trees, 16 KB). Every one of the 92,081 lot centroids falls on the cover model, so no lot is without
trees; the model ends at the city's edge, so a scene near the edge has no trees beyond it. A scene's ground (600 m
either side of the lot) holds 5,000 to 9,000 trees; the browser draws those beyond 220 m at a third, cheap level of
detail without shadows.

Other places (15 Dec 2026, 6 workers, while a Blender still was rendering):

| Place | Cover | Trees | Tiles | Size | Time | Lot centroids on the cover |
|---|---|---|---|---|---|---|
| Philadelphia | 2018 city raster | 1,168,976 | 1,774 | 9.4 MB | 9 min (4.7 min reading 544,400 buildings) | 459,979 of 459,998 |
| Allentown | `r34_c5_s0` | 158,213 | 302 | 1.3 MB | 45 s | 29,158 of 29,158 |
| Montgomery County | `r34_c5_s0` | 742,929 | 611 | 5.9 MB | 7 min | 30,006 of 176,161 (17 %) |

Montgomery County's class maps cover only its first towns (the model has not been run on the towns added on 27 and
28 Nov), so most of its lots have no trees until the model is run there and this command is run again.

The browser (`trees.ts` `loadTrees`) fetches the tiles under the scene's ground (about 9 tiles, under 100 KB), keeps
the trees inside it, and where the lot has its own list beside a still (`renders/<lot>.trees.json`), uses that list
inside its square and the tiles outside. Then it applies the lot's rules and the camera's sight line.

Publishing: like the stills, the tiles are data. After `tools/publish_lots.sh`, copy `~/musa-drive/lots/<place>/trees/`
to `<host folder>/lots/<place>/trees/` and push that repository. Without the folder the view simply has no trees
(the index request fails quietly). Another place: run the same command with its name once its land cover model
and lot records exist; nothing in the code is Pittsburgh-only.

## contact_sheet.py — the stills on one sheet

```sh
python3 tools/blender/contact_sheet.py --out ~/musa-drive/qa/b2/contact_sheet.png    # showcase + stills_list.json
```

## batch_stills.py — stills for a list of lots

Runs `render_lot.py` for each lot in turn, one Blender at a time (a still needs several GB; the machine has 18 GB).
System Python, no Blender import of its own.

```sh
python3 tools/blender/batch_stills.py                    # the lots in tools/blender/stills_list.json
python3 tools/blender/batch_stills.py --lots 42003-0123J00083000000 --force
python3 tools/blender/batch_stills.py --dry-run          # list what would render
python3 tools/blender/batch_stills.py -- --samples 64    # anything after -- goes to render_lot.py
```

- Resumable: a lot is skipped when its WebP, JSON sidecar and master PNG all exist and are newer than
  `render_lot.py`, `lot_data.py`, `trees_bpy.py`, `houses_bpy.py`, `house_specs.mts`, `cottage_kit.glb` and `view.json`.
  `--force` renders anyway.
- Each lot's Blender output: `~/musa-drive/renders/<place>/logs/<lot>.log`. One line per lot (ok or failed, total
  seconds, build and render seconds from the sidecar) is appended to `~/musa-drive/renders/<place>/batch.log`.
- A lot that fails is logged and the batch goes on; the exit code is 1 if any failed. At the end
  `renders/index.json` is rewritten from the folder.

`stills_list.json` holds the twelve Pittsburgh lots of the second batch with address, tract, slope, corner, alley,
party walls, verdict and why each was chosen. Left out on purpose: lots whose verdict is `does_not_fit`.
When no spot fits the 20 x 30 ft cottage (`does_not_fit`, and `fits_with_changes` lots whose change is a smaller
footprint), the app has no spot of its own: `adu_box.mts` then prints the honest-miss box (`missRing` in
`app/src/lib/lot/verdict.ts`: red, clear of every building, `unit.fits` = false, `where` null), or `unit` null when
there is no such place. render_lot.py draws such a box (any `unit.fits` = false) as a see-through red ghost, never as a finished
cottage; the two such lots of the list (1316 N Sheridan, 601 Seagirt) stay in it as honest misses. `adu_box.mts` links each lot to its neighbours' buildings (`app/src/lib/lot/near.ts`) as the app
does, so the cottage keeps 5 ft from a neighbour's wall that reaches over the lot line, and it skips the geometry join
when the detail head says `"geometry": "inline"`.

## render_design.py + export_design.mjs — photoreal renders of a Design Studio design

Five architect-style pictures of a design from the Studio (`#/design`): a cut-away axonometric "dollhouse" at
golden hour, eye-level interiors of the living/kitchen, bedroom and bath (daylight through the windows plus warm
lamps), and a three-quarter exterior from the street.

Step 1, the GLB. Either the Studio's "Download for render" button (`app/src/tool/design/render/RenderPanel.tsx`),
or headless with the dev server running on :5400:

```sh
node tools/blender/export_design.mjs --doc my-design.json --out ~/musa-drive/renders/designs/my-design/
node tools/blender/export_design.mjs --template one-bed --w 8.5 --d 6.7 --out ~/musa-drive/renders/designs/one-bed/
# --template studio|one-bed|two-bed|accessible-one-bed|loft  --stories 1|1.5|2  --name "..."
# --finishes '{"exterior":"ext.lap.sage","defaultFloor":"floor.walnut"}'   house-wide finish picks
```

The export builds the design's 3D scene in the browser (three/'s Building + Things, style/'s photo materials at
close-up detail), twice: full walls with the roof, and the 3D view's own cut-away for the axon direction (group
`cutaway`). Everything glTF cannot say travels in `scenes[0].extras.render`: the doc, room polygons, openings,
and per material its Part slot, kind and the metric box projection the web view maps its textures with. About 3 s;
the GLB is 20–30 MB (finish textures as PNG).

Step 2, the pictures (one Blender at a time on this machine: check `pgrep -f Blender.app` first):

```sh
Blender -b --factory-startup -P tools/blender/render_design.py -- \
    --glb ~/musa-drive/renders/designs/one-bed/1-bedroom-cottage.glb --out ~/musa-drive/renders/designs/one-bed/
# --shots dollhouse,living,bedroom,bath,exterior (default all)  --res 2400 1600  --samples 192
# --quick (1200 x 800, 96 samples)  --lens 24  --eye 1.5  --doc x.json (override the doc in the GLB)  --no-web
```

Writes `<shot>.png` (master) and `<shot>.webp` per shot and `render.json` (timings, exposure, sun, camera).
A studio (no bedroom) gets `lounge.png` instead of `bedroom.png`: the reverse angle of its main room.

The eight curated samples (`app/src/tool/design/samples/*.design.json`) are ready inputs:

```sh
for s in garden-studio two-bed-rental pittsburgh-brick; do
  node tools/blender/export_design.mjs --doc app/src/tool/design/samples/$s.design.json --out ~/musa-drive/renders/designs/$s/
done
Blender -b --factory-startup -P tools/blender/render_design.py -- \
    --glb ~/musa-drive/renders/designs/garden-studio/garden-studio.glb --out ~/musa-drive/renders/designs/garden-studio/ --samples 128
```

Timing on this Mac (M-series, Metal), 2400 x 1600, 128 samples: about 1–4 min a shot, 10–15 min for all five
(`--quick`: 15–50 s a shot). Scene setup (grass, trees) adds about 5 s.

How it works, briefly:
- Materials are rebuilt from their Part: thin-wall glass and lamp shades let shadow rays through (sun and bulbs
  light the rooms), emissive shades at 2700 K with a point lamp inside each, fabric sheen, satin coat on floors,
  glazed ceramics, a light coat on stone; colour + normal maps keep the web view's metric box projection
  (node group `BoxUV`), and pattern maps without a normal map get a bump.
- Added: a lawn (world-space pattern: dry/lush patches, mower clumps) with real grass tufts (geometry-nodes
  instances, ~260 per m2, 18 m around the house), foundation shrubs along the front and street-side walls (clear of
  doors and the walk), leafy trees (three procedural variants: trunk, limbs, ~35k leaf quads each, translucent
  leaves) near the house and in a loose ring 38–62 m out, a far tree line, a paved walk out of the front door, white
  ceilings, recessed downlights (one per ~5 m2, 3200 K), Cycles portals on every exterior window.
- Per shot, trees that would block the camera's view of the house, stand right by the lens or shade the house are
  hidden; inside, trees and shrubs cast no shadow (the sun patches on the floor stay). Loose furniture within about
  1 m in front of an interior camera (plants, chairs, side tables) and a pendant right over the lens are hidden for
  that shot, as a photographer clears the foreground (built-ins stay). Paper parts of non-lamp items (art prints)
  are matte; only light.* items glow.
- Cameras come from the doc: interiors stand 1.5 m up at the corner or wall spot of the room polygon that sees
  the most room, furniture and window, level (two-point perspective); doorway spots stand just inside the room so
  the jambs stay out of frame; bedroom views are scored to feature the bed; small rooms (baths) are shot through their door with the leaf hidden (18 mm). The
  dollhouse is orthographic along the Studio's axon direction; the exterior is 35 mm from the front-left at eye
  height with verticals straight. All framed by fitting the geometry.
- Light: Blender's physical sky (multiple scattering) + a sun lamp; golden hour (sun 19° up from the left, 3800 K)
  for the dollhouse, 22° for the exterior, 30° for interiors with the sun aimed in through the room's biggest
  window. Exposure is set from a 200 px preview: the dollhouse keys on its white cut walls (95th percentile, just
  under clipping), the exterior on the median of the house (sky ignored), interiors on the room's median; interiors
  get a 5000 K white balance so the warm lamps (2700–3200 K) read warm, not orange.
- Cycles on Metal, adaptive sampling, OpenImageDenoise, light tree, Khronos PBR Neutral.

## House spec — the neighbours' and the lot's houses as the live view builds them

The live 3D views (full-screen `LiveScene` and the site view panel) build every house from a JSON *house spec*,
a pure function of the footprint, the assessor look record (`<lot dir>/look/<tract>.json`), the LiDAR roof record
when there is one (`<lot dir>/roofs/<tract>.json`) and the lot's street side
(`app/src/tool/render/houseGen.ts`; geometry in `houseMesh.ts`, materials in `houseLook.ts`). Build the same
houses in Blender from the same specs:

```sh
node --experimental-transform-types --import ./tools/blender/ts_register.mjs tools/blender/house_specs.mts \
    ~/musa-drive/lots/pittsburgh 42003-0086N00208000000 [--ground grid.json] [--reach 114] [--tracts t1,t2] > specs.json
```
`--tracts` adds more tracts' lot, look and roof records, so neighbours across a tract line are built too.

Prints `{ lot_id, tract, origin: [lon, lat], frame, specs: [HouseSpec, ...] }`: the lot's own buildings first,
then its neighbours within `--reach` metres (the live scene's 114 m). Plan coordinates are metres from `origin`
(the middle of the lot's box, the live scene's frame), x east, y north (equirectangular, as `ground.ts`
`makeFrame`); every ring also comes as lon/lat. Heights are metres above the house's own `ground` (the median ground
along its outline), so a still can stand them on its own terrain. Without `--ground` (a lon/lat height grid, see
the script's header) the ground is flat, which only changes the slope-driven parts (floor height on a hill, stoop
steps, basement windows). In the browser the live view's specs are in `window.__bhHouseSpecs` (same format).
Deterministic: the same lot gives the same houses every time (seeded by the building key).

A spec (numbers rounded to the millimetre, lon/lat to 1e-7):

| field | meaning |
|---|---|
| `v` | 1 |
| `key`, `lot`, `building` | footprint key `<lot id>/<building id>:<part>:<x>,<y>`; a rear ell's key ends in `#ell` |
| `role`, `part` | `main` / `garage` / `shed` / `other`; `whole`, or the `main` block / rear `ell` of a house split in two |
| `seed` | 0..1, from the key (materials and choices) |
| `ring`, `lonlat` | outer ring, counter-clockwise, open; edge `i` runs `ring[i] -> ring[i+1]` |
| `ground`, `groundLow`, `groundHigh` | scene heights of the ground along the outline (median, lowest, highest) |
| `floor` | first floor above `ground` (foundation showing below it; walls go down to `groundLow - 0.6`) |
| `storeys`, `half`, `storeyH` | full storeys, a half storey under the roof (knee wall 1.1 m + dormers), storey height |
| `eave`, `ridge` | wall top / eave and ridge above `ground` (flat roofs: both the roof surface) |
| `style`, `year` | assessor style class and year built (or null) |
| `roof.form` | `gable`, `hip`, `flat`, `shed`, `gambrel` |
| `roof.axis`, `center`, `length`, `width` | ridge direction (unit, plan) and the outline's rectangle along it |
| `roof.pitchDeg`, `overhang` | slope (from eave and ridge) and eave overhang in metres |
| `roof.parapet`, `cornice`, `corniceColor` | flat roofs: parapet above the roof surface; a bracketed cornice on the `front` edge |
| `roof.mat`, `color` | `shingle`, `slate`, `metal`, `roll`, `tile`; sRGB hex (the live view tints it toward the aerial photo; the export does not) |
| `wall.mat`, `upper` | `brick`, `siding`, `stucco`, `stone`, `concrete`, `log`; `upper` = siding above the first floor (masonry_frame) |
| `wall.color`, `upperColor`, `trim`, `sash`, `door`, `foundation`, `lintel`, `shutters` | sRGB hex; `lintel` (stone heads and sills) on masonry only; `shutters` (boards beside each window over 1 m tall) or null |
| `front` | ring edge facing the street (door, porch, stoop), or null |
| `party` | ring edges against the next building: no windows |
| `openings[]` | `{ edge, kind: window/door/garage/basement/attic, u (centre, m from ring[edge]), w, z (sill above ground), h, lites: 1 or 6 }` |
| `dormers[]` | `{ s (along roof.axis from roof.center), side (+1: the +perp(axis) slope), w, h (window) }`, gable roofs |
| `porch` | `{ edge, u0, u1, depth, deck, roof (above ground at the wall), columns, stepsU }` or null |
| `stoop` | `{ edge, u, w, top, steps }` or null |
| `bay` | canted bay window on the front: `{ edge, u (centre), w (width at the wall), depth (out; sides at 45 degrees), z0, z1 (bottom, top above ground), windows: [{ z, h }] (one per storey, in each of its three faces) }` or null |
| `roof.closed` | optional `(-1\|1)[]`: hip ends that are closed because a party wall meets the ridge end there (-1 = start, 1 = end of the ridge). The party wall runs up as a gable to the ridge and only the free ends are hipped; a row middle with both ends closed is a plain gable. Built by `hip_closed_at` in `houses_bpy.py` |
| `chimney` | `{ at: [x, y], w, d (along roof.axis), top }` or null |
| `source` | `{ look: bool, lidar: bool, height: lidar / record / stories / default }` |

How the live view builds it (match it in Blender):
- Walls: each ring edge is one planar facade from `groundLow - 0.6` up to the roof (`houseGen.ts wallTop`: gable
  and gambrel ends follow the roof profile across the ridge, hip and flat walls stop at the eave, flat roofs carry the
  parapet), the openings cut out and set back in a reveal (13 cm masonry, 8 cm otherwise). Brick: running bond
  0.215 x 0.0762 m courses; siding: 0.178 m laps; stone: coursed, 0.28 m. Foundation (stone) below `floor`.
- Windows: double-hung, frame 6 cm, meeting rail at half height, six-over-six muntins when `lites` is 6; stone sill
  and lintel on masonry, 10 cm casing boards on siding and stucco.
- Roofs: gable / gambrel / shed are bands across the ridge (`profileZ`), the overhang scales the outline out from
  `roof.center`; hips run from each outline edge to the ridge segment `center +- axis * max(0, length/2 - width/2)`.
  Fascia 18-20 cm under every eave and rake, a 13 cm gutter on level eaves with a downspout at its end (dark on
  brick houses with dark trim, else off-white). Dormers: a gabled box whose face stands where the roof is 0.45 m above
  the eave.
- Bay: plan `(u - w/2, 0) -> (u - w/2 + depth, depth) -> (u + w/2 - depth, depth) -> (u + w/2, 0)` in the front
  edge's frame (u along the edge, out along its outward normal); three wall faces from `z0` to `z1` in the house's wall
  material, a window centred in each face per `windows` entry (0.9 m wide in the front face, 0.6 m in the sides), a
  28 cm frieze board under the top, a flat soffit when `z0` is above the ground (an oriel over the porch roof), and a
  hipped cap: the three top edges pushed out 12 cm, rising 0.55 m to the wall. Front windows behind the bay are left
  out of `openings` already.
- Porch: deck at `deck`, square columns (brick knee walls between them on brick houses, balusters otherwise), a low
  shed roof off the wall at `roof`, steps down to the ground at `stepsU`.
