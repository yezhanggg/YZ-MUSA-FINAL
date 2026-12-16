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
  `~/musa-drive/cache/render_tiles/`.
- Camera and sun: `app/public/render/view.json` (shared with the live 3D view; its `notes` define the camera).
- Neighbour buildings: walls to the eave with a plain facade shader (muted brick and siding colours, a dark band at
  the ground, recessed windows with frames and sills, dirt at the foot). Roof form from the footprint: a house that
  fills at least 85 % of its minimum rectangle gets a gable along the long side (30 degrees), other houses a low hip
  (22 degrees), garages and sheds a low gable (14 degrees, at most 0.6 m rise) or flat, large or non-residential
  footprints flat. Roofs are not the projected photo (it smears on slopes): each takes the median photo colour
  inside its footprint, held to roofing greys and browns, under a fine procedural shingle pattern.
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
- Trees for the live 3D view: after each still, render_lot.py writes `<lots-dir>/<place>/renders/<lot>.trees.json`,
  `{"version": 1, "lot_id", "trees": [{"lon", "lat", "height", "crown_r", "variant", "rot"}]}`: the same trees with
  every rule applied except the camera's sight line (the browser applies it for its own default camera), and lists
  it under `"trees"` in `renders/index.json` beside `"stills"`. To refresh the lists from the cache and the
  sidecar JSON without rendering (system Python, no Blender):
  `python3 tools/blender/lot_trees.py --web ~/musa-drive/lots/pittsburgh/renders <lot id> ...`. The app draws them
  as four instanced leaf-off variants (`app/src/tool/render/trees.ts`, `treeMesh.ts`); no list, no trees.
- A straight 0.9 m concrete path from in front of the cottage stoop to the nearest side of the main house, turning
  once at the cottage's end if it would cross the cottage; left out when any part would leave the lot.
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
