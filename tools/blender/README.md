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
