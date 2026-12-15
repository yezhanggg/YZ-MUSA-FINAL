#!/usr/bin/env bash
# Packs the raw cottage kit GLB for the web: dedup, weld, meshopt (EXT_meshopt_compression with
# KHR_mesh_quantization: positions 16 bit, normals 10 bit, UVs 12 bit) as the last step, because any
# later glTF Transform step would decode it again. Textures stay as the
# WebP files Blender embedded.
#
#   tools/blender/pack_kit.sh app/public/render/cottage_kit_raw.glb app/public/render/cottage_kit.glb
#
# Uses the glTF Transform CLI (MIT) through npx, so nothing is added to package.json.
# Set GLTF_TRANSFORM to a local gltf-transform binary to skip npx.
set -euo pipefail
in="$1"
out="$2"
gt=${GLTF_TRANSFORM:-"npx --yes @gltf-transform/cli@4.5.1"}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
$gt dedup "$in" "$tmp/a.glb"
$gt weld "$tmp/a.glb" "$tmp/b.glb"
$gt prune "$tmp/b.glb" "$tmp/c.glb"
$gt meshopt "$tmp/c.glb" "$out" --level medium \
  --quantize-position 16 --quantize-normal 10 --quantize-texcoord 12
ls -l "$in" "$out"
