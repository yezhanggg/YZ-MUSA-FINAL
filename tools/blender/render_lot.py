"""A photoreal still of one lot with its tested backyard cottage, rendered in Cycles.

  Blender -b --factory-startup -P tools/blender/render_lot.py -- --lot 42003-0086N00208000000 \
      [--res 2400 1500] [--samples 128] [--out-dir ~/musa-drive/renders/pittsburgh] [--quick]

What it builds (local metres: x east, y north, z up; origin = the view target):
- Ground: the USGS 3DEP terrain (the place's terrain.pmtiles) as one mesh, fine near the lot and coarser outward,
  with the PEMA aerial photo draped on it (z20 near the lot, z18 and z17 further out).
- Buildings: every lot building within 250 m, extruded from its footprint to its recorded height on the terrain;
  roofs take the photo, walls a plain facade shader (brick or siding colours, windows, a little dirt at the base).
- The cottage: the app's tested rectangle (tools/blender/adu_box.mts runs the app's siteData / unitVerdict),
  built from the Blender kit (app/public/render/cottage_kit.glb): siding walls, gable standing-seam roof with the
  ridge at the tested height, windows, door, lamp, stoop, fascia and gutter, and a concrete plinth down to the
  lowest ground corner. Same rules as app/src/tool/render/cottageMesh.ts.
- The lot line as a thin white line on the ground.
- Light: physical sky (multiple scattering, no sun disc) and a sun from app/public/render/view.json. The photo
  already holds real shadows, so the sun that lights the photo surfaces is cast only by the new 3D pieces, and
  softened (two-sun light linking). Khronos PBR Neutral; exposure so a white surface in full sun sits at 0.92.
- Camera: view.json (azimuth from the lot's long side, elevation, vertical FOV, margin), 16:10.

Outputs: master PNG (1.5 x --res) in --out-dir, a WebP of --res and a JSON sidecar in <lot data>/<place>/renders/,
and a copy of the WebP in test-results/render-compare/stills/.
"""

from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import context_buildings as CB  # noqa: E402
import cottage_kit as K  # noqa: E402
import houses_bpy as HB  # noqa: E402
import lot_data as D  # noqa: E402
import lot_trees  # noqa: E402
import trees_bpy  # noqa: E402
from pmtiles_read import PMTiles  # noqa: E402

REPO = HERE.parent.parent
KIT = REPO / "app" / "public" / "render"
FT = 0.3048
DRIVE = Path(os.path.expanduser("~/musa-drive"))

# cottage rules, as app/src/tool/render/cottageMesh.ts
PLINTH = 0.6 * FT
OVERHANG = 1 * FT
ROOF_T = 0.17
CAP_H = 0.045
FOOTING = 0.25

INNER_HALF, MID_HALF, OUTER_HALF = 130.0, 340.0, 700.0
BUILDING_RADIUS = 260.0


def args():
    p = argparse.ArgumentParser()
    p.add_argument("--lot", required=True)
    p.add_argument("--place", default="pittsburgh")
    p.add_argument("--lots-dir", default=str(DRIVE / "lots"))
    p.add_argument("--res", type=int, nargs=2, default=(2400, 1500), help="web still size; the master is 1.5x")
    p.add_argument("--samples", type=int, default=128)
    p.add_argument("--out-dir", default=None, help="master PNG folder (default ~/musa-drive/renders/<place>)")
    p.add_argument("--web-dir", default=None, help="WebP + JSON folder (default <lots-dir>/<place>/renders)")
    p.add_argument("--review-dir", default=str(REPO / "test-results" / "render-compare" / "stills"))
    p.add_argument("--cache", default=str(DRIVE / "cache" / "render_tiles"))
    p.add_argument("--quick", action="store_true", help="small fast test render into the review folder only")
    p.add_argument("--save-blend", action="store_true")
    p.add_argument(
        "--top", type=float, default=0.0, help="debug: straight-down orthographic view this many metres wide"
    )
    p.add_argument(
        "--design", default=None, help="a Design Studio file (.design.json) for this lot: build the designed cottage"
    )
    p.add_argument("--reach", type=float, default=BUILDING_RADIUS, help="metres around the lot built from house specs")
    p.add_argument("--plain-houses", action="store_true", help="old plain extrusions instead of the house specs")
    p.add_argument("--tag", default="", help="suffix for the output names (e.g. a design still beside the plain one)")
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    return p.parse_args(argv)


# ------------------------------------------------------------------ image decoding through Blender
def decode_file(path) -> np.ndarray:
    img = bpy.data.images.load(str(path), check_existing=False)
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    a = (px.reshape(h, w, 4)[::-1, :, :3] * 255 + 0.5).astype(np.uint8)  # north row first
    return a


def is_esri_placeholder(a: np.ndarray) -> bool:
    """Esri World Imagery answers tiles it has no picture for with a flat grey (204) 'Map data not yet available'
    tile; real photo tiles never have more than ~2 % of their pixels at that grey."""
    return float((np.abs(a[..., :3].astype(np.int16) - 204).max(axis=-1) <= 3).mean()) > 0.6


def decode_tile(path, cache: Path) -> np.ndarray:
    """decode_file for aerial tiles: an Esri placeholder tile is replaced by the matching quarter (or smaller part)
    of a parent tile one to three zoom levels up, upsampled, so the ground never shows the grey 'no data' text."""
    a = decode_file(path)
    p = Path(path)
    if len(p.parts) < 4 or p.parts[-4] != "esri" or not is_esri_placeholder(a):
        return a
    z, x, y = int(p.parts[-3]), int(p.parts[-2]), int(p.stem)
    n = a.shape[0]
    for lev in (1, 2, 3):
        px, py = x >> lev, y >> lev
        q, _src = D.fetch_tiles(z - lev, [(px, py)], cache)[(px, py)]
        if q is None:
            continue
        b = decode_file(q)
        if b.shape[0] != n or is_esri_placeholder(b):
            continue
        s = n >> lev
        oy, ox = (y - (py << lev)) * s, (x - (px << lev)) * s
        part = b[oy : oy + s, ox : ox + s].astype(np.float32)
        t = (np.arange(n) + 0.5) / n * s - 0.5  # bilinear upsample to a full tile
        i0 = np.clip(np.floor(t).astype(int), 0, s - 1)
        i1 = np.clip(i0 + 1, 0, s - 1)
        w = np.clip(t - i0, 0, 1)
        rows = part[i0] * (1 - w)[:, None, None] + part[i1] * w[:, None, None]
        out = rows[:, i0] * (1 - w)[None, :, None] + rows[:, i1] * w[None, :, None]
        return (out + 0.5).astype(np.uint8)
    return a


def decode_bytes(b: bytes) -> np.ndarray:
    fd, p = tempfile.mkstemp(suffix=".png")
    os.write(fd, b)
    os.close(fd)
    try:
        return decode_file(p)
    finally:
        os.unlink(p)


def image_from_array(name: str, a: np.ndarray, path: Path) -> bpy.types.Image:
    """Save an 8-bit RGB array (north row first) as PNG and load it as an sRGB texture."""
    h, w, _ = a.shape
    if not path.exists():
        img = bpy.data.images.new(name + "_tmp", w, h, alpha=False)
        rgba = np.ones((h, w, 4), np.float32)
        rgba[..., :3] = a[::-1] / 255.0
        img.pixels.foreach_set(rgba.ravel())
        img.filepath_raw = str(path)
        img.file_format = "PNG"
        img.save()
        bpy.data.images.remove(img)
    img = bpy.data.images.load(str(path))
    img.name = name
    img.colorspace_settings.name = "sRGB"
    return img


# ------------------------------------------------------------------ shader graph helper
class G:
    def __init__(self, mat):
        mat.use_nodes = True
        self.t = mat.node_tree
        self.N, self.L = self.t.nodes, self.t.links
        self.bsdf = self.N["Principled BSDF"]

    def new(self, kind, **kw):
        n = self.N.new(kind)
        for k, v in kw.items():
            setattr(n, k, v)
        return n

    def put(self, sock, v):
        if hasattr(v, "is_output") or hasattr(v, "links"):
            self.L.new(v, sock)
        elif isinstance(v, (tuple, list)):
            sock.default_value = tuple(v) if len(v) == len(sock.default_value) else (*v, 1.0)
        else:
            sock.default_value = v

    def math(self, op, a, b=0.0, clamp=False):
        n = self.new("ShaderNodeMath", operation=op, use_clamp=clamp)
        self.put(n.inputs[0], a)
        self.put(n.inputs[1], b)
        return n.outputs[0]

    def mix(self, fac, a, b, blend="MIX"):
        n = self.new("ShaderNodeMix", data_type="RGBA", blend_type=blend)
        self.put(n.inputs[0], fac)
        self.put(n.inputs[6], a)
        self.put(n.inputs[7], b)
        return n.outputs[2]

    def vmath(self, op, a, b=(0, 0, 0)):
        n = self.new("ShaderNodeVectorMath", operation=op)
        self.put(n.inputs[0], a)
        self.put(n.inputs[1], b)
        return n.outputs[0] if op not in ("DOT_PRODUCT", "LENGTH") else n.outputs[1]

    def xyz(self, v):
        n = self.new("ShaderNodeSeparateXYZ")
        self.put(n.inputs[0], v)
        return n.outputs

    def comb(self, x, y, z=0.0):
        n = self.new("ShaderNodeCombineXYZ")
        self.put(n.inputs[0], x)
        self.put(n.inputs[1], y)
        self.put(n.inputs[2], z)
        return n.outputs[0]

    def noise(self, vec, scale, detail=2.0, rough=0.5):
        n = self.new("ShaderNodeTexNoise")
        self.put(n.inputs["Vector"], vec)
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = rough
        return n.outputs["Fac"]

    def attr(self, name):
        n = self.new("ShaderNodeAttribute", attribute_name=name)
        return n.outputs["Fac"], n.outputs["Color"]

    def smooth(self, e0, e1, x):
        n = self.new("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP")
        self.put(n.inputs["Value"], x)
        n.inputs["From Min"].default_value = e0
        n.inputs["From Max"].default_value = e1
        return n.outputs["Result"]


def srgb(h):
    return (*K.hexlin(h), 1.0)


# ------------------------------------------------------------------ materials
# How far the photo ground's shading normal is turned toward straight up (photo_material).
FLAT_SHADE = 0.7


def photo_material(name, layers, sat=1.04, gain=1.0, avg=None):
    """The aerial photo straight down: a list of (image, (x0, x1, y0, y1)) from fine to coarse, each faded into the
    next over its outer 12 m. Faces that are not facing up get a plain stone colour (cut slopes, slab edges)."""
    m = bpy.data.materials.new(name)
    g = G(m)
    tc = g.new("ShaderNodeTexCoord")
    X, Y, _ = g.xyz(tc.outputs["Object"])
    col = None
    for img, (x0, x1, y0, y1) in reversed(layers):  # coarse first, finer mixed over it
        u = g.math("DIVIDE", g.math("SUBTRACT", X, x0), x1 - x0)
        v = g.math("DIVIDE", g.math("SUBTRACT", Y, y0), y1 - y0)
        tex = g.new("ShaderNodeTexImage", interpolation="Linear", extension="EXTEND")
        tex.image = img
        g.put(tex.inputs["Vector"], g.comb(u, v))
        c = tex.outputs["Color"]
        if col is None:
            col = c
            continue
        # inside weight: 1 well inside, 0 at the edge
        dx = g.math("MINIMUM", g.math("SUBTRACT", X, x0), g.math("SUBTRACT", x1, X))
        dy = g.math("MINIMUM", g.math("SUBTRACT", Y, y0), g.math("SUBTRACT", y1, Y))
        w = g.smooth(2.0, 14.0, g.math("MINIMUM", dx, dy))
        col = g.mix(w, col, c)
    # detail texture: the photo is 11 cm a pixel and the near ground is seen at about 1.5 cm a pixel, so add fine
    # grain (grass, leaf litter, gravel) that the photo cannot hold, as a small multiplier around 1
    obj = tc.outputs["Object"]
    grain = g.smooth(
        0.3,
        0.7,
        g.math(
            "ADD",
            g.math("MULTIPLY", g.noise(obj, 9.0, 6.0, 0.65), 0.6),
            g.math("MULTIPLY", g.noise(obj, 38.0, 3.0, 0.6), 0.4),
        ),
    )
    col = g.mix(1.0, col, g.mix(grain, (0.86, 0.86, 0.86, 1), (1.12, 1.12, 1.1, 1)), "MULTIPLY")
    # leaf litter at the 3-5 cm scale everywhere (the lot band adds its own, stronger): a colour per Voronoi cell,
    # about +-15 %, on dark unpaved ground only (fades out above luminance 0.12-0.25, paving and roofs)
    lc = g.new("ShaderNodeTexVoronoi")
    g.put(lc.inputs["Vector"], obj)
    lc.inputs["Scale"].default_value = 24.0
    lcs = g.new("ShaderNodeSeparateColor")
    g.put(lcs.inputs[0], lc.outputs["Color"])
    clum = g.new("ShaderNodeRGBToBW")
    g.put(clum.inputs[0], col)
    lw = g.math("SUBTRACT", 1.0, g.smooth(0.12, 0.25, clum.outputs[0]))
    col = g.mix(
        lw, col, g.mix(1.0, col, g.mix(lcs.outputs[0], (0.82, 0.82, 0.85, 1), (1.16, 1.12, 1.02, 1)), "MULTIPLY")
    )
    sep = g.new("ShaderNodeSeparateColor")
    g.put(sep.inputs[0], col)
    green = g.smooth(0.0, 0.04, g.math("SUBTRACT", sep.outputs[1], g.math("MAXIMUM", sep.outputs[0], sep.outputs[2])))
    blades = g.smooth(0.25, 0.75, g.noise(obj, 140.0, 2.0, 0.5))
    lawn = g.mix(blades, (0.9, 0.93, 0.86, 1), (1.1, 1.12, 1.0, 1))
    col = g.mix(g.math("MULTIPLY", green, 0.8), col, g.mix(1.0, col, lawn, "MULTIPLY"))
    # de-purple: the leaf-off PEMA photo has a magenta cast in its shadows; pull it out there only
    sp = g.new("ShaderNodeSeparateColor")
    g.put(sp.inputs[0], col)
    R_, G_, B_ = sp.outputs[0], sp.outputs[1], sp.outputs[2]
    mag = g.math("MAXIMUM", g.math("SUBTRACT", g.math("MULTIPLY", g.math("ADD", R_, B_), 0.5), G_), 0.0)
    lum0 = g.math(
        "ADD",
        g.math("ADD", g.math("MULTIPLY", R_, 0.2126), g.math("MULTIPLY", G_, 0.7152)),
        g.math("MULTIPLY", B_, 0.0722),
    )
    shade = g.math("MULTIPLY", g.math("SUBTRACT", 1.0, g.smooth(0.03, 0.2, lum0)), mag)
    cc = g.new("ShaderNodeCombineColor")
    g.put(cc.inputs[0], g.math("SUBTRACT", R_, g.math("MULTIPLY", shade, 0.35)))
    g.put(cc.inputs[1], g.math("ADD", G_, g.math("MULTIPLY", shade, 0.55)))
    g.put(cc.inputs[2], g.math("SUBTRACT", B_, g.math("MULTIPLY", shade, 0.6)))
    col = cc.outputs[0]
    if avg is not None:
        # winter ground in and around the lot (attribute 'lotband': 1 inside, fading to 0 at 15 m out): matted dry
        # grass and leaf litter whose colour is the photo's own local average, on unpaved ground only
        aimg, (ax0, ax1, ay0, ay1) = avg
        atex = g.new("ShaderNodeTexImage", interpolation="Linear", extension="EXTEND")
        atex.image = aimg
        g.put(
            atex.inputs["Vector"],
            g.comb(
                g.math("DIVIDE", g.math("SUBTRACT", X, ax0), ax1 - ax0),
                g.math("DIVIDE", g.math("SUBTRACT", Y, ay0), ay1 - ay0),
            ),
        )
        acol = atex.outputs["Color"]
        alum = g.new("ShaderNodeRGBToBW")
        g.put(alum.inputs[0], acol)
        paved = g.smooth(0.14, 0.24, alum.outputs[0])
        vor = g.new("ShaderNodeTexVoronoi")
        g.put(vor.inputs["Vector"], obj)
        vor.inputs["Scale"].default_value = 22.0
        ramp = g.new("ShaderNodeValToRGB")
        els = ramp.color_ramp.elements
        els[0].position, els[0].color = 0.0, (0.5, 0.42, 0.34, 1)
        els[1].position, els[1].color = 1.0, (1.45, 1.25, 0.9, 1)
        els.new(0.3).color = (0.85, 0.82, 0.66, 1)
        els.new(0.55).color = (1.15, 1.0, 0.78, 1)
        els.new(0.8).color = (0.95, 0.95, 0.85, 1)
        cellv = g.new("ShaderNodeSeparateColor")
        g.put(cellv.inputs[0], vor.outputs["Color"])
        g.put(ramp.inputs["Fac"], cellv.outputs[0])
        litter = ramp.outputs["Color"]
        mp = g.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (1.0, 7.0, 1.0)
        mp.inputs["Rotation"].default_value = (0, 0, 0.6)
        g.put(mp.inputs["Vector"], obj)
        straw = g.mix(
            g.smooth(0.3, 0.7, g.noise(mp.outputs[0], 28.0, 4.0, 0.6)), (0.7, 0.72, 0.6, 1), (1.35, 1.3, 1.0, 1)
        )
        grassy = g.smooth(0.42, 0.62, g.noise(obj, 0.6, 3.0, 0.5))
        pattern = g.mix(grassy, litter, straw)
        # base: the photo's local average, lifted toward dry winter tones; patches of olive-grey matted grass,
        # tan leaf litter and grey-brown bare soil at the 1-3 m scale
        pn = g.noise(obj, 0.45, 4.0, 0.55)
        tone = g.new("ShaderNodeValToRGB")
        te = tone.color_ramp.elements
        te[0].position, te[0].color = 0.3, srgb("#6c6152")
        te[1].position, te[1].color = 0.7, srgb("#a3916f")
        te.new(0.5).color = srgb("#7c7b62")
        g.put(tone.inputs["Fac"], pn)
        base_w = g.mix(0.55, acol, tone.outputs["Color"])
        winter = g.mix(1.0, base_w, pattern, "MULTIPLY")
        # keep the photo's own detail under the winter tones (trunks, their shadows, paths, edges): the photo over
        # its local average, softened (square root) and held to 0.6-1.5; without it the band is a flat brown mush
        plum = g.new("ShaderNodeRGBToBW")
        g.put(plum.inputs[0], col)
        ratio = g.math("DIVIDE", plum.outputs[0], g.math("MAXIMUM", alum.outputs[0], 0.005))
        detail = g.math("MINIMUM", g.math("MAXIMUM", g.math("POWER", ratio, 0.5), 0.6), 1.5)
        winter = g.vmath("MULTIPLY", winter, g.comb(detail, detail, detail))
        wh = g.new("ShaderNodeHueSaturation")
        wh.inputs["Saturation"].default_value = 0.8
        g.put(wh.inputs["Color"], winter)
        winter = wh.outputs[0]
        band, _ = g.attr("lotband")
        w = g.math("MULTIPLY", g.math("MULTIPLY", band, g.math("SUBTRACT", 1.0, paved)), 0.68)
        col = g.mix(w, col, winter)
    hsv = g.new("ShaderNodeHueSaturation")
    hsv.inputs["Saturation"].default_value = sat
    hsv.inputs["Value"].default_value = gain
    g.put(hsv.inputs["Color"], col)
    col = hsv.outputs[0]
    geo = g.new("ShaderNodeNewGeometry")
    _, _, nz = g.xyz(geo.outputs["Normal"])
    up = g.smooth(0.35, 0.6, nz)
    side = g.mix(g.noise(tc.outputs["Object"], 2.0, 3.0), srgb("#6f6a5f"), srgb("#8a8476"))
    col = g.mix(up, side, col)
    lum = g.new("ShaderNodeRGBToBW")
    g.put(lum.inputs[0], col)
    bump = g.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.25
    bump.inputs["Distance"].default_value = 0.02
    g.put(bump.inputs["Height"], lum.outputs[0])
    # the photo already holds the slope's own light (a hillside facing away from the sun is darker in it): shade the
    # ground with its normal turned FLAT_SHADE of the way to straight up, so a steep slope facing away from the sun
    # is not darkened a second time (a 37 degree north-east slope would get no direct sun at all and read as a
    # dark purple, sky-lit mush); a third of the relief stays so the terrain still reads
    flat_n = g.vmath("NORMALIZE", g.mix(FLAT_SHADE, geo.outputs["Normal"], (0.0, 0.0, 1.0, 1.0)))
    g.put(bump.inputs["Normal"], flat_n)
    # micro relief the 11 cm photo cannot hold, seen at 1-2 cm a pixel near the camera: cupped leaves (Voronoi cells,
    # ~4 cm) and twigs / matted blades (fine noise), on unpaved ground facing up only; it also breaks up the roughness
    vl = g.new("ShaderNodeTexVoronoi")
    g.put(vl.inputs["Vector"], obj)
    vl.inputs["Scale"].default_value = 26.0
    leaf = g.smooth(0.0, 0.45, vl.outputs["Distance"])
    litter_h = g.math("ADD", g.math("MULTIPLY", leaf, 0.6), g.math("MULTIPLY", g.noise(obj, 85.0, 2.0, 0.6), 0.4))
    soft = g.math("MULTIPLY", g.math("SUBTRACT", 1.0, g.smooth(0.16, 0.3, lum.outputs[0])), up)
    bump2 = g.new("ShaderNodeBump")
    bump2.inputs["Distance"].default_value = 0.006
    g.put(bump2.inputs["Strength"], g.math("MULTIPLY", soft, 0.45))
    g.put(bump2.inputs["Height"], litter_h)
    g.put(bump2.inputs["Normal"], bump.outputs[0])
    g.put(g.bsdf.inputs["Base Color"], col)
    rough = g.math("ADD", 0.84, g.math("MULTIPLY", g.noise(tc.outputs["Object"], 0.3), 0.1))
    rough = g.math("ADD", rough, g.math("MULTIPLY", g.math("SUBTRACT", litter_h, 0.5), g.math("MULTIPLY", soft, 0.12)))
    g.put(g.bsdf.inputs["Roughness"], g.math("MINIMUM", rough, 1.0))
    g.bsdf.inputs["Specular IOR Level"].default_value = 0.3
    g.put(g.bsdf.inputs["Normal"], bump2.outputs[0])
    return m


# Pittsburgh walls: worn red and brown brick, buff brick, painted and vinyl siding (sRGB, kept muted)
FACADES = [
    "#7d6355",
    "#86705f",
    "#6e5a4f",
    "#a39a8b",
    "#b8b0a1",
    "#9b9890",
    "#c6c0b2",
    "#8a857c",
    "#a8957a",
    "#726458",
    "#b1aa9c",
    "#857767",
    "#93806b",
    "#c0b9aa",
]


def facade_material():
    """Neighbour walls: a colour per building (attribute 'rnd'), a darker stone foundation band, punched windows
    from the wall UV (u along the wall from its middle, v up from the ground, metres) with light frames and glass
    that varies window by window, dirt and splash at the foot, faint streaks, mild large-scale variation."""
    m = bpy.data.materials.new("facade")
    g = G(m)
    rnd, _ = g.attr("rnd")
    ramp = g.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "CONSTANT"
    els = ramp.color_ramp.elements
    els[0].position, els[0].color = 0.0, srgb(FACADES[0])
    els[1].position, els[1].color = 0.999, srgb(FACADES[-1])
    for i, h in enumerate(FACADES[1:-1], 1):
        els.new(i / len(FACADES)).color = srgb(h)
    g.put(ramp.inputs["Fac"], rnd)
    base = ramp.outputs["Color"]
    tc = g.new("ShaderNodeTexCoord")
    obj = tc.outputs["Object"]
    var = g.noise(obj, 0.25, 3.0)
    base = g.mix(g.math("MULTIPLY", var, 0.4), base, g.mix(0.5, base, srgb("#4f4740"), "MULTIPLY"))
    fine = g.noise(obj, 6.0, 4.0)
    base = g.mix(g.math("MULTIPLY", fine, 0.12), base, srgb("#5b544c"))
    uvn = g.new("ShaderNodeUVMap", uv_map="wall")
    U, V, _ = g.xyz(uvn.outputs["UV"])
    hgt, _ = g.attr("hgt")  # wall height above ground (to the eave), m
    wl, _ = g.attr("wlen")
    # foundation band
    found = g.math("LESS_THAN", V, g.math("ADD", 0.45, g.math("MULTIPLY", rnd, 0.35)))
    base = g.mix(g.math("MULTIPLY", found, 0.6), base, srgb("#6f6a62"))
    # windows: bays 2.6-3.2 m, floors 3.0 m, from 1.0 m above ground to 0.6 m under the eave
    bayw = g.math("ADD", 2.6, g.math("MULTIPLY", rnd, 0.6))
    uu = g.math("DIVIDE", U, bayw)
    bay = g.math("FRACT", g.math("ADD", uu, 0.5))
    vv = g.math("DIVIDE", g.math("SUBTRACT", V, 0.35), 3.0)
    flo = g.math("FRACT", vv)
    cell = g.comb(g.math("FLOOR", g.math("ADD", uu, 0.5)), g.math("FLOOR", vv), g.math("MULTIPLY", rnd, 97.0))
    wn = g.new("ShaderNodeTexWhiteNoise", noise_dimensions="3D")
    g.put(wn.inputs["Vector"], cell)
    cellr = wn.outputs["Value"]
    hw = 0.17
    inx = g.math("MULTIPLY", g.math("GREATER_THAN", bay, 0.5 - hw), g.math("LESS_THAN", bay, 0.5 + hw))
    iny = g.math("MULTIPLY", g.math("GREATER_THAN", flo, 0.30), g.math("LESS_THAN", flo, 0.78))
    # whole windows only: test the window's own centre (bay centre along the wall, floor centre up), never the
    # shading point, so a window is either drawn complete or not at all (no frame slivers at wall ends or eaves)
    uc = g.math("ABSOLUTE", g.math("MULTIPLY", g.math("FLOOR", g.math("ADD", uu, 0.5)), bayw))
    vc = g.math("ADD", g.math("MULTIPLY", g.math("ADD", g.math("FLOOR", vv), 0.54), 3.0), 0.35)
    band = g.math(
        "MULTIPLY",
        g.math("GREATER_THAN", vc, 1.8),
        g.math("LESS_THAN", g.math("ADD", vc, 0.9), g.math("SUBTRACT", hgt, 0.4)),
    )
    edge_ok = g.math("LESS_THAN", g.math("ADD", uc, 0.75), g.math("DIVIDE", wl, 2.0))
    ok = g.math("MULTIPLY", g.math("MULTIPLY", band, edge_ok), g.math("GREATER_THAN", wl, 2.4))
    win = g.math("MULTIPLY", g.math("MULTIPLY", inx, iny), ok)
    inx2 = g.math("MULTIPLY", g.math("GREATER_THAN", bay, 0.5 - hw - 0.025), g.math("LESS_THAN", bay, 0.5 + hw + 0.025))
    iny2 = g.math("MULTIPLY", g.math("GREATER_THAN", flo, 0.28), g.math("LESS_THAN", flo, 0.80))
    frame = g.math("MAXIMUM", g.math("SUBTRACT", g.math("MULTIPLY", g.math("MULTIPLY", inx2, iny2), ok), win), 0.0)
    # glass: dark interior with blinds / curtains in some windows, lighter toward the top (sky reflection)
    blind = g.math(
        "MULTIPLY",
        g.math("GREATER_THAN", cellr, 0.62),
        g.math("GREATER_THAN", flo, g.math("SUBTRACT", 0.78, g.math("MULTIPLY", cellr, 0.35))),
    )
    glass = g.mix(cellr, srgb("#2a3035"), srgb("#454c50"))
    glass = g.mix(blind, glass, srgb("#b9b2a4"))
    # recess: the head of each window in shadow, a light sill under it
    head = g.math("MULTIPLY", win, g.math("GREATER_THAN", flo, 0.71))
    glass = g.mix(head, glass, srgb("#15191c"))
    sill = g.math(
        "MULTIPLY",
        g.math("MULTIPLY", inx2, ok),
        g.math("MULTIPLY", g.math("GREATER_THAN", flo, 0.255), g.math("LESS_THAN", flo, 0.30)),
    )
    col = g.mix(frame, base, srgb("#d8d2c6"))
    col = g.mix(sill, col, srgb("#cfc9bc"))
    col = g.mix(win, col, glass)
    # a thin dark band where the wall meets the ground
    col = g.mix(g.math("LESS_THAN", V, 0.22), col, srgb("#4a453e"))
    # dirt at the foot (splash zone) and faint run-off streaks
    foot = g.smooth(0.0, 1.2, V)
    mp = g.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1.4, 1.4, 0.07)
    g.put(mp.inputs["Vector"], obj)
    streak = g.smooth(0.45, 0.75, g.noise(mp.outputs[0], 1.0, 3.0))
    dark = g.math(
        "MULTIPLY",
        g.math("ADD", g.math("MULTIPLY", g.math("SUBTRACT", 1.0, foot), 0.3), g.math("MULTIPLY", streak, 0.08)),
        g.math("SUBTRACT", 1.0, win),
    )
    col = g.mix(dark, col, srgb("#3b342c"))
    g.put(g.bsdf.inputs["Base Color"], col)
    g.put(g.bsdf.inputs["Roughness"], g.math("ADD", g.math("MULTIPLY", win, -0.75), 0.86))
    g.put(g.bsdf.inputs["Specular IOR Level"], g.math("ADD", 0.3, g.math("MULTIPLY", win, 0.5)))
    # a slight relief: the windows sit back from the wall
    bump = g.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.6
    bump.inputs["Distance"].default_value = 0.05
    g.put(bump.inputs["Height"], g.math("SUBTRACT", 1.0, g.math("MAXIMUM", win, g.math("MULTIPLY", frame, 0.0))))
    g.put(g.bsdf.inputs["Normal"], bump.outputs[0])
    return m


def line_material():
    m = bpy.data.materials.new("lot_line")
    g = G(m)
    g.bsdf.inputs["Base Color"].default_value = (0.92, 0.92, 0.9, 1)
    g.bsdf.inputs["Roughness"].default_value = 0.6
    g.bsdf.inputs["Emission Color"].default_value = (1, 1, 1, 1)
    g.bsdf.inputs["Emission Strength"].default_value = 0.12
    g.bsdf.inputs["Alpha"].default_value = 0.6
    return m


# ------------------------------------------------------------------ mesh helpers
def new_obj(name, verts, faces, mats, coll=None, validate=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    for m in mats:
        me.materials.append(m)
    if validate:
        me.validate()
    ob = bpy.data.objects.new(name, me)
    (coll or bpy.context.scene.collection).objects.link(ob)
    return ob


def ground_mesh(H: D.Heights, mat):
    """One terrain mesh: 0.5 m squares within 60 m of the target, growing 4 % per step out to OUTER_HALF."""
    ax = [0.0]
    step, x = 0.5, 0.0
    while x < OUTER_HALF:
        if x > 60:
            step *= 1.04
        x += step
        ax.append(x)
    ax = np.array(sorted({-a for a in ax} | set(ax)))
    n = len(ax)
    xx, yy = np.meshgrid(ax, ax)
    zz = H(xx.ravel(), yy.ravel())
    verts = np.column_stack([xx.ravel(), yy.ravel(), zz])
    i = np.arange(n - 1)
    a = (i[None, :] + i[:, None] * n).ravel()
    faces = np.column_stack([a, a + 1, a + n + 1, a + n])
    me = bpy.data.meshes.new("ground")
    me.vertices.add(len(verts))
    me.vertices.foreach_set("co", verts.astype(np.float32).ravel())
    me.loops.add(faces.size)
    me.loops.foreach_set("vertex_index", faces.astype(np.int32).ravel())
    me.polygons.add(len(faces))
    me.polygons.foreach_set("loop_start", (np.arange(len(faces)) * 4).astype(np.int32))
    me.update(calc_edges=True)
    me.polygons.foreach_set("use_smooth", np.ones(len(faces), bool))
    me.materials.append(mat)
    ob = bpy.data.objects.new("ground", me)
    bpy.context.scene.collection.objects.link(ob)
    print(f"  ground: {n} x {n} vertices")
    return ob


def lot_band(ob, ring, width):
    """Point attribute 'lotband' on the ground: 1 inside the lot, falling smoothly to 0 at `width` metres out."""
    me = ob.data
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    p = co.reshape(-1, 3)[:, :2].astype(np.float64)
    r = np.array(ring, np.float64)
    q = np.roll(r, -1, axis=0)
    dmin = np.full(len(p), np.inf)
    inside = np.zeros(len(p), bool)
    for a_, b_ in zip(r, q, strict=False):
        d = b_ - a_
        t = np.clip(((p - a_) @ d) / max(d @ d, 1e-9), 0, 1)
        dmin = np.minimum(dmin, np.hypot(*(p - (a_ + t[:, None] * d)).T))
        cond = (a_[1] > p[:, 1]) != (b_[1] > p[:, 1])
        xint = (b_[0] - a_[0]) * (p[:, 1] - a_[1]) / np.where(b_[1] - a_[1] == 0, 1e-12, b_[1] - a_[1]) + a_[0]
        inside ^= cond & (p[:, 0] < xint)
    s = np.clip(1 - dmin / width, 0, 1)
    val = np.where(inside, 1.0, s * s * (3 - 2 * s)).astype(np.float32)
    at = me.attributes.new("lotband", "FLOAT", "POINT")
    at.data.foreach_set("value", val)


def signed_area(r):
    return 0.5 * sum(r[i][0] * r[(i + 1) % len(r)][1] - r[(i + 1) % len(r)][0] * r[i][1] for i in range(len(r)))


def roof_colour(sample, ring):
    """Median colour of the aerial photo inside a footprint (shrunk 30 % toward its centre, away from the
    misregistered edges), held to plausible roofing: grey, charcoal, brown, dull red-brown. Linear RGB."""
    if sample is None:
        return K.hexlin("#5d5a56")
    xs = np.array([p[0] for p in ring])
    ys = np.array([p[1] for p in ring])
    cx, cy = xs.mean(), ys.mean()
    gx, gy = np.meshgrid(np.linspace(xs.min(), xs.max(), 14), np.linspace(ys.min(), ys.max(), 14))
    gx, gy = gx.ravel(), gy.ravel()
    inside = np.array([point_in(x, y, ring) for x, y in zip(gx, gy, strict=False)])
    if inside.sum() < 4:
        return K.hexlin("#5d5a56")
    px = sample(cx + (gx[inside] - cx) * 0.7, cy + (gy[inside] - cy) * 0.7)  # sRGB 0..1
    c = np.median(px, axis=0)
    import colorsys

    h, s, v = colorsys.rgb_to_hsv(*c)
    s = min(s, 0.16) if not (0.0 <= h <= 0.11 or h >= 0.95) else min(s, 0.28)  # only red-browns keep some colour
    v = float(np.clip(v * 0.9, 0.17, 0.52))
    r, g, b = colorsys.hsv_to_rgb(h, s, v)
    return tuple(K.srgb_to_lin(np.array([r, g, b])))


def point_in(x, y, ring):
    ins = False
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            ins = not ins
    return ins


def clip_half(poly, keep_pos):
    """Clip a polygon given in (s, t) to t >= 0 (keep_pos) or t <= 0."""
    out = []
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        ina = a[1] >= -1e-9 if keep_pos else a[1] <= 1e-9
        inb = b[1] >= -1e-9 if keep_pos else b[1] <= 1e-9
        if ina:
            out.append(a)
        if ina != inb:
            k = a[1] / (a[1] - b[1])
            out.append((a[0] + (b[0] - a[0]) * k, 0.0))
    return out


def roof_material():
    """Neighbour roofs: the building's own roof colour (attribute 'roofcol', from the photo) under a fine shingle
    pattern (courses along the slope UV 'roof', metres) with a little weathering. Flat roofs ('flat' = 1) get only
    the weathering."""
    m = bpy.data.materials.new("roofing")
    g = G(m)
    flat, _ = g.attr("flat")
    _, col = g.attr("roofcol")
    uvn = g.new("ShaderNodeUVMap", uv_map="roof")
    br = g.new("ShaderNodeTexBrick", offset=0.5, offset_frequency=2)
    g.put(br.inputs["Vector"], uvn.outputs["UV"])
    br.inputs["Scale"].default_value = 1.0
    br.inputs["Brick Width"].default_value = 0.34
    br.inputs["Row Height"].default_value = 0.145
    br.inputs["Mortar Size"].default_value = 0.012
    br.inputs["Mortar Smooth"].default_value = 0.4
    br.inputs["Color1"].default_value = (1.0, 1.0, 1.0, 1)
    br.inputs["Color2"].default_value = (0.86, 0.86, 0.86, 1)
    br.inputs["Mortar"].default_value = (0.62, 0.62, 0.62, 1)
    shingle = g.mix(flat, br.outputs["Color"], (1, 1, 1, 1))
    tc = g.new("ShaderNodeTexCoord")
    patch = g.noise(tc.outputs["Object"], 0.35, 4.0, 0.6)
    weather = g.mix(g.math("MULTIPLY", patch, 0.5), (1.06, 1.06, 1.06, 1), (0.8, 0.79, 0.77, 1))
    c = g.mix(1.0, col, shingle, "MULTIPLY")
    c = g.mix(1.0, c, weather, "MULTIPLY")
    g.put(g.bsdf.inputs["Base Color"], c)
    g.bsdf.inputs["Roughness"].default_value = 0.78
    g.bsdf.inputs["Specular IOR Level"].default_value = 0.35
    bump = g.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.35
    bump.inputs["Distance"].default_value = 0.01
    g.put(bump.inputs["Height"], br.outputs["Fac"])
    g.put(g.bsdf.inputs["Normal"], bump.outputs[0])
    return m


def buildings(blds, frame, H, roof_mat, wall_mat, sample=None, skip_inside=None):
    """Extruded buildings: one wall object (facade shader, per-face rnd/hgt/wlen and a 'wall' UV) and one roof object
    (roofing shader, per-face roofcol/flat and a 'roof' UV). Walls reach 0.6 m under the lowest ground point; the
    ridge (or flat roof) is at the median ground along the outline plus the recorded height. Roof form from the
    footprint: houses that fill their minimum rectangle (>= 85 %) get a gable along the long side (30 deg), other
    houses a low hip (22 deg); garages and sheds a low gable (14 deg) or flat; large or non-residential footprints
    are flat."""
    wv, wf, wrnd, whgt, wlen, wuv = [], [], [], [], [], []
    rv, rf, ruv, rcol, rflat = [], [], [], [], []
    rng = np.random.default_rng(7)
    kept = 0
    forms = {"gable": 0, "hip": 0, "flat": 0}
    for b in blds:
        ring = frame.ring(b["ring"])
        clean = []
        for p in ring:
            if not clean or math.hypot(p[0] - clean[-1][0], p[1] - clean[-1][1]) > 0.05:
                clean.append(p)
        if len(clean) >= 2 and math.hypot(clean[0][0] - clean[-1][0], clean[0][1] - clean[-1][1]) < 0.05:
            clean.pop()
        if len(clean) < 3 or abs(signed_area(clean)) < 4:
            continue
        if max(abs(p[0]) for p in clean) > BUILDING_RADIUS or max(abs(p[1]) for p in clean) > BUILDING_RADIUS:
            continue
        if skip_inside and skip_inside(clean):
            continue
        if signed_area(clean) < 0:
            clean.reverse()
        gs = []
        for i in range(len(clean)):
            p, q = clean[i], clean[(i + 1) % len(clean)]
            k = max(1, int(math.hypot(q[0] - p[0], q[1] - p[1]) / 1.0))
            t = np.linspace(0, 1, k, endpoint=False)
            gs.append(H(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t))
        gs = np.concatenate(gs)
        g_lo, g_mean = float(gs.min()), float(np.median(gs))
        h = b["height_ft"] * FT
        top = g_mean + h
        bot = g_lo - 0.6
        r = float(rng.random()) * 0.999
        area = abs(signed_area(clean))
        (cx, cy), (ux, uy), hl, hw = D.min_area_rect(clean)
        rectness = area / max(4 * hl * hw, 1e-6)
        role = b.get("role") or "main"
        small = role in ("garage", "shed")
        if area >= 420 or hw < 1.2 or (role not in ("main", "garage", "shed") and area >= 250):
            form = "flat"
        elif small:
            form = "gable" if rectness >= 0.8 else "flat"
        else:
            form = "gable" if rectness >= 0.85 else "hip"
        pitch = {"gable": 14 if small else 30, "hip": 22, "flat": 0}[form]
        slope = math.tan(math.radians(pitch))
        if form != "flat":
            slope = min(slope, 0.45 * h / hw, (0.6 / hw) if small else 9.0)
        col = roof_colour(sample, clean)
        forms[form] += 1

        def st(p):
            dx, dy = p[0] - cx, p[1] - cy
            return (dx * ux + dy * uy, -dx * uy + dy * ux)

        def xy(s, t):
            return (cx + ux * s - uy * t, cy + uy * s + ux * t)

        # the outline with points added where it crosses the ridge line (gable ends)
        pts = clean
        if form == "gable":
            pts = []
            for i in range(len(clean)):
                p, q = clean[i], clean[(i + 1) % len(clean)]
                pts.append(p)
                tp, tq = st(p)[1], st(q)[1]
                if tp * tq < 0:
                    k = tp / (tp - tq)
                    pts.append((p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k))
        if form == "gable":

            def ztop(p):
                return top - abs(st(p)[1]) * slope
        elif form == "hip":
            eave = top - hw * slope

            def ztop(p):
                return eave
        else:

            def ztop(p):
                return top

        # walls
        for i in range(len(pts)):
            p, q = pts[i], pts[(i + 1) % len(pts)]
            L = math.hypot(q[0] - p[0], q[1] - p[1])
            if L < 0.02:
                continue
            base = len(wv)
            gp, gq = float(H(p[0], p[1])), float(H(q[0], q[1]))
            zp, zq = ztop(p), ztop(q)
            wv += [(p[0], p[1], bot), (q[0], q[1], bot), (q[0], q[1], zq), (p[0], p[1], zp)]
            wf.append((base, base + 1, base + 2, base + 3))
            wrnd.append(r)
            gm = (gp + gq) / 2
            whgt.append(min(zp, zq) - gm)
            wlen.append(L)
            wuv.append([(-L / 2, bot - gm), (L / 2, bot - gm), (L / 2, zq - gm), (-L / 2, zp - gm)])
        oh = 0.3 if form != "flat" else 0.0

        def add_face(vs, uvs, flat=0.0):
            base = len(rv)
            rv.extend(vs)
            rf.append(tuple(range(base, base + len(vs))))
            ruv.append(uvs)
            rcol.append(col)
            rflat.append(flat)

        if form == "flat":
            add_face([(x, y, top) for x, y in clean], [(x, y) for x, y in clean], 1.0)
        elif form == "gable":
            sts = [st(p) for p in pts]
            ks, kt = (hl + oh) / hl, (hw + oh) / hw
            cosp = math.cos(math.atan(slope))
            for keep in (True, False):
                half = clip_half(sts, keep)
                if len(half) < 3:
                    continue
                vs, uvs = [], []
                for s, t in half:
                    s2, t2 = s * ks, t * kt
                    x, y = xy(s2, t2)
                    vs.append((x, y, top - abs(t2) * slope))
                    uvs.append((s2, abs(t2) / cosp))
                if keep is False:
                    pass
                add_face(vs, uvs)
        else:  # hip over the minimum rectangle's ridge
            ext = max(0.0, hl - hw)

            def ridge_pt(x, y):
                s_ = (x - cx) * ux + (y - cy) * uy
                s_ = max(-ext, min(ext, s_))
                return (cx + ux * s_, cy + uy * s_)

            rp = [ridge_pt(x, y) for x, y in clean]
            outer = []
            for (x, y), (rx, ry) in zip(clean, rp, strict=False):
                dx, dy = x - rx, y - ry
                n_ = math.hypot(dx, dy) or 1.0
                outer.append((x + dx / n_ * oh, y + dy / n_ * oh))
            ze = eave - oh * slope
            sl = (hw + oh) * math.sqrt(1 + slope * slope)
            for i in range(len(clean)):
                j = (i + 1) % len(clean)
                a_, b_ = outer[i], outer[j]
                ri, rj = rp[i], rp[j]
                ea = math.hypot(b_[0] - a_[0], b_[1] - a_[1])
                if math.hypot(ri[0] - rj[0], ri[1] - rj[1]) < 0.02:
                    add_face(
                        [(a_[0], a_[1], ze), (b_[0], b_[1], ze), (ri[0], ri[1], top)], [(0, sl), (ea, sl), (ea / 2, 0)]
                    )
                else:
                    add_face(
                        [(a_[0], a_[1], ze), (b_[0], b_[1], ze), (rj[0], rj[1], top), (ri[0], ri[1], top)],
                        [(0, sl), (ea, sl), (ea, 0), (0, 0)],
                    )
        kept += 1
    coll = bpy.data.collections.new("buildings")
    bpy.context.scene.collection.children.link(coll)
    walls = new_obj("building_walls", wv, wf, [wall_mat], coll)
    me = walls.data
    for name, vals in (("rnd", wrnd), ("hgt", whgt), ("wlen", wlen)):
        at = me.attributes.new(name, "FLOAT", "FACE")
        at.data.foreach_set("value", np.array(vals, np.float32))
    uv = me.uv_layers.new(name="wall")
    uv.data.foreach_set("uv", np.array([c for quad in wuv for c in quad], np.float32).ravel())
    roofs = new_obj("building_roofs", rv, rf, [roof_mat], coll, validate=False)
    me = roofs.data
    if len(me.polygons) != len(rf):
        raise RuntimeError("roof faces were dropped by validate(); attribute arrays would not line up")
    at = me.attributes.new("roofcol", "FLOAT_COLOR", "FACE")
    at.data.foreach_set("color", np.array([(*c, 1.0) for c in rcol], np.float32).ravel())
    at = me.attributes.new("flat", "FLOAT", "FACE")
    at.data.foreach_set("value", np.array(rflat, np.float32))
    uv = me.uv_layers.new(name="roof")
    uv.data.foreach_set("uv", np.array([c for f in ruv for c in f], np.float32).ravel())
    print(f"  buildings: {kept} ({forms})")
    return walls, roofs


def lot_line(ring, H, mat, width=0.09, lift=0.035):
    """A thin ribbon along the lot line, following the ground."""
    pts = []
    n = len(ring)
    for i in range(n):
        p, q = ring[i], ring[(i + 1) % n]
        L = math.hypot(q[0] - p[0], q[1] - p[1])
        k = max(1, int(L / 0.4))
        for j in range(k):
            t = j / k
            pts.append((p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t))
    if signed_area(ring) < 0:
        pts.reverse()
    verts, faces = [], []
    m = len(pts)
    for i in range(m):
        a, b, c = pts[i - 1], pts[i], pts[(i + 1) % m]
        d1 = Vector((b[0] - a[0], b[1] - a[1])).normalized()
        d2 = Vector((c[0] - b[0], c[1] - b[1])).normalized()
        t = d1 + d2
        t = t.normalized() if t.length > 1e-6 else d1
        nrm = Vector((t.y, -t.x))  # outward for a counter-clockwise ring
        cos = max(0.35, nrm.dot(Vector((d1.y, -d1.x))))
        off = width / 2 / cos
        for s in (-1, 1):
            x, y = b[0] + nrm.x * off * s, b[1] + nrm.y * off * s
            verts.append((x, y, float(H(x, y)) + lift))
    for i in range(m):
        j = (i + 1) % m
        faces.append((2 * i, 2 * j, 2 * j + 1, 2 * i + 1))
    ob = new_obj("lot_line", verts, faces, [mat])
    ob.visible_shadow = False
    return ob


# ------------------------------------------------------------------ cottage
def import_kit():
    bpy.ops.import_scene.gltf(filepath=str(KIT / "cottage_kit.glb"))
    info = json.loads((KIT / "cottage_kit.json").read_text())
    parts = {n: bpy.data.objects[n] for n in info["parts"]}
    for p in parts.values():
        for ch in p.children:
            ch.hide_render = ch.hide_viewport = True
    mats = {m.name: m for m in bpy.data.materials}
    return parts, mats, info


def place_part(src, name, M, coll):
    """Copy a kit part with world matrix M @ (its own child matrix)."""
    out = []
    for ch in src.children:
        ob = ch.copy()
        ob.parent = None
        ob.name = name
        ob.matrix_world = M @ ch.matrix_world
        ob.hide_render = ob.hide_viewport = False
        coll.objects.link(ob)
        out.append(ob)
    return out


def cottage(unit, frame, H, parts, mats, door_toward=None):
    """Build the cottage on the tested rectangle. Returns (collection, facts)."""
    coll = bpy.data.collections.new("cottage")
    bpy.context.scene.collection.children.link(coll)
    ring = frame.ring(unit["ring"])[:4]
    O, P1, P3 = Vector(ring[0]), Vector(ring[1]), Vector(ring[3])  # noqa: E741 (O: the origin corner)
    U, V = P1 - O, P3 - O
    long_ = U.length >= V.length
    A, B = (U, V) if long_ else (V, U)
    L, W = A.length, B.length
    base = O.copy()
    if A.x * B.y - A.y * B.x < 0:  # keep (a, b, up) right-handed
        base = O + B
        B = -B
    A, B = A.normalized(), B.normalized()
    if door_toward is not None and (-B.x * door_toward[0] - B.y * door_toward[1]) < 0:
        # the door wall (b = 0, facing -B) should face the camera: turn the frame half a turn
        base = base + A * L + B * W
        A, B = -A, -B
    # grade: highest ground under the rectangle (5 x 5 samples), lowest corner for the plinth
    ss = np.linspace(0, 1, 5)
    samp = [base + A * (s * L) + B * (t * W) for s in ss for t in ss]
    gvals = H([p.x for p in samp], [p.y for p in samp])
    corners = [base, base + A * L, base + A * L + B * W, base + B * W]
    gc = H([p.x for p in corners], [p.y for p in corners])
    grade = float(max(gvals.max(), gc.max()))
    low = float(min(gvals.min(), gc.min()))
    ridge = unit["height_ft"] * FT
    stories = unit["stories"]
    want = 18 if stories == 2 else 9
    eave = max(min(want, unit["height_ft"] - 4), unit["height_ft"] * 0.6) * FT
    floor = PLINTH
    bottom = (low - grade) - FOOTING
    top_mid = ridge - CAP_H
    k = (top_mid - ROOF_T - eave) / (W / 2)

    def under(d):
        return eave + k * d

    def top(d):
        return under(d) + ROOF_T

    gable_top = under(W / 2)
    # local (a, b, z) -> world
    Mw = Matrix(((A.x, B.x, 0, base.x), (A.y, B.y, 0, base.y), (0, 0, 1, grade), (0, 0, 0, 1)))

    def W3(a, b, z):
        return Mw @ Vector((a, b, z))

    def mesh(name, verts_abz, faces, mat_list, uvf=None, mat_idx=None):
        vw = [W3(*v) for v in verts_abz]
        ob = new_obj(name, vw, faces, mat_list, coll)
        if uvf:
            me = ob.data
            uv = me.uv_layers.new(name="UVMap")
            for poly in me.polygons:
                for li in poly.loop_indices:
                    vi = me.loops[li].vertex_index
                    uv.data[li].uv = uvf(verts_abz[vi], poly.index)
        if mat_idx:
            for poly, i in zip(ob.data.polygons, mat_idx, strict=False):
                poly.material_index = i
        return ob

    def boxv(a0, a1, b0, b1, z0, z1):
        v = [
            (a0, b0, z0),
            (a1, b0, z0),
            (a1, b1, z0),
            (a0, b1, z0),
            (a0, b0, z1),
            (a1, b0, z1),
            (a1, b1, z1),
            (a0, b1, z1),
        ]
        f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        return v, f

    def box_uv(tile):
        def f(v, pi):
            return (v[0] / tile + v[1] / tile * 0.37, v[2] / tile + v[1] / tile * 0.61)

        return f

    def side_uv(tile, faces_axis):
        def f(v, pi):
            ax = faces_axis[pi]
            if ax == "z":
                return (v[0] / tile, v[1] / tile)
            along = v[0] if ax == "b" else v[1]
            return (along / tile, v[2] / tile)

        return f

    # walk-out rule, as cottageMesh.ts (WALK_OUT_M): on each wall the siding runs down to 0.3 m above the ground at
    # that wall's corners (straight between them, never above the floor); concrete set 2 cm inside the walls runs
    # from FOOTING below the lowest corner up to the floor
    walk_out = 0.3
    side_z = [max(bottom, min(floor, float(g_) - grade + walk_out)) for g_ in gc]  # corners (0,0) (L,0) (L,W) (0,W)
    v, f = boxv(0.02, L - 0.02, 0.02, W - 0.02, bottom, floor)
    mesh("plinth", v, f, [mats["concrete"]], box_uv(K.TILE["concrete"]))
    # walls with gable ends
    v = [
        (0, 0, side_z[0]),
        (L, 0, side_z[1]),
        (L, W, side_z[2]),
        (0, W, side_z[3]),
        (0, 0, eave),
        (L, 0, eave),
        (L, W, eave),
        (0, W, eave),
        (0, W / 2, gable_top),
        (L, W / 2, gable_top),
    ]
    f = [(0, 1, 5, 4), (1, 2, 6, 9, 5), (2, 3, 7, 6), (3, 0, 4, 8, 7)]
    axis = ["b", "a", "b", "a"]
    mesh("walls", v, f, [mats["siding"]], side_uv(K.TILE["siding"], axis))
    # corner boards, down to the siding bottom at that corner
    cb, cp = 0.11, 0.035
    for k_, (a, b, sa, sb) in enumerate(((0, 0, 1, 1), (L, 0, -1, 1), (L, W, -1, -1), (0, W, 1, -1))):
        v, f = boxv(
            min(a - sa * cp, a + sa * cb),
            max(a - sa * cp, a + sa * cb),
            min(b - sb * cp, b + sb * cb),
            max(b - sb * cp, b + sb * cb),
            side_z[k_],
            eave,
        )
        mesh("corner_board", v, f, [mats["trim_paint"]])
    # roof: two slabs, top = roof_seam (u along the eave, v down the slope from the ridge), other faces trim
    a0, a1 = -OVERHANG, L + OVERHANG
    for side in (0, 1):

        def bat(d, side=side):
            return d if side == 0 else W - d

        d0, d1 = -OVERHANG, W / 2
        v = [
            (a0, bat(d0), under(d0)),
            (a1, bat(d0), under(d0)),
            (a1, bat(d1), under(d1)),
            (a0, bat(d1), under(d1)),
            (a0, bat(d0), top(d0)),
            (a1, bat(d0), top(d0)),
            (a1, bat(d1), top(d1)),
            (a0, bat(d1), top(d1)),
        ]
        f = [(4, 5, 6, 7), (0, 3, 2, 1), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        if side == 1:
            f = [tuple(reversed(x)) for x in f]
        slope = math.hypot(d1 - d0, under(d1) - under(d0))

        def ruv(vv, pi, side=side, slope=slope):
            if pi == 0:
                d = vv[1] if side == 0 else W - vv[1]
                s = (W / 2 - d) / (W / 2 - d0) * slope
                return (vv[0] / K.TILE["roof_seam"], s / K.TILE["roof_seam"])
            return (vv[0], vv[2])

        mesh(f"roof_{side}", v, f, [mats["roof_seam"], mats["trim_paint"]], ruv, [0, 1, 1, 1, 1, 1])
    # ridge cap
    v, f = boxv(a0, a1, W / 2 - 0.09, W / 2 + 0.09, top(W / 2) - 0.02, ridge)
    mesh("ridge_cap", v, f, [mats["metal_dark"]])
    # soffit board under each overhang
    for side in (0, 1):
        b0, b1 = (-OVERHANG, 0) if side == 0 else (W, W + OVERHANG)
        v, f = boxv(a0, a1, b0, b1, under(-OVERHANG) - 0.02, under(-OVERHANG))
        mesh("soffit", v, f, [mats["trim_paint"]])

    # kit parts. In Blender the kit part faces out along -Y, runs along +X, up +Z.
    def wall_M(wall, s, t):
        """Matrix putting a kit anchor at (s along the wall, t up) on the wall's outer face."""
        if wall == "front":
            a, b, xa = s, 0.0, (A, B)
        elif wall == "back":
            a, b, xa = L - s, W, (-A, -B)
        elif wall == "left":
            a, b, xa = 0.0, W - s, (-B, A)
        else:
            a, b, xa = L, s, (B, -A)
        X, Y = xa
        p = W3(a, b, t)
        return Matrix(((X.x, Y.x, 0, p.x), (X.y, Y.y, 0, p.y), (0, 0, 1, p.z), (0, 0, 0, 1)))

    win_bot = floor + 3 * FT
    placed = []
    door_s = L / 2
    placed += place_part(parts["door"], "door", wall_M("front", door_s, floor), coll)
    placed += place_part(parts["door_light"], "door_light", wall_M("front", door_s + 0.78, floor + 1.85), coll)
    place_part(parts["stoop"], "stoop", wall_M("front", door_s, floor), coll)
    # concrete under the stoop down to the ground in front of the door, if the kit stoop does not reach it
    out = -B
    front_pts = [W3(door_s + dx, 0, 0) + out.to_3d() * dd for dx in (-0.7, 0, 0.7) for dd in (0.2, 0.8, 1.5)]
    g_front = float(min(H([p.x for p in front_pts], [p.y for p in front_pts]))) - grade
    if g_front < floor - 0.9:
        v, f = boxv(door_s - 0.7, door_s + 0.7, -1.0, 0.0, g_front - 0.2, floor - 0.85)
        mesh("stoop_base", v, f, [mats["concrete"]], box_uv(K.TILE["concrete"]))

    # walk-out stair: on falling ground the kit's two steps (to 0.36 m below the floor, ending 1.56 m out) would end
    # in the air. Fill under them and carry the flight on in concrete (same 0.18 m risers, 0.28 m treads) until the
    # next step would meet the ground; at most 16 more steps.
    def g_under(b0, b1):
        pts = [W3(door_s + dx, bb, 0) for dx in (-0.7, 0, 0.7) for bb in (b0, (b0 + b1) / 2, b1)]
        return float(min(H([p.x for p in pts], [p.y for p in pts]))) - grade

    stair_reach = 1.56
    g_steps = g_under(-1.56, -1.0)
    if g_steps < floor - 0.9:
        v, f = boxv(door_s - 0.7, door_s + 0.7, -1.56, -1.0, g_steps - 0.2, floor - 0.85)
        mesh("stoop_base", v, f, [mats["concrete"]], box_uv(K.TILE["concrete"]))
    top_z, b_at = floor - 0.36, -1.56
    for _ in range(16):
        g = g_under(b_at - 0.28, b_at)
        if top_z - 0.18 <= g + 0.06:
            break
        top_z -= 0.18
        v, f = boxv(door_s - 0.7, door_s + 0.7, b_at - 0.28, b_at, g - 0.2, top_z)
        mesh("stair_step", v, f, [mats["concrete"]], box_uv(K.TILE["concrete"]))
        b_at -= 0.28
        stair_reach = -b_at
    for c in (0.2, 0.8):
        placed += place_part(parts["window_1x1"], "window", wall_M("front", c * L, win_bot), coll)
    for c in (0.25, 0.75):
        placed += place_part(parts["window_1x1"], "window", wall_M("back", c * L, win_bot), coll)
    if W >= 14 * FT:
        for wall in ("left", "right"):
            placed += place_part(parts["window_1x1"], "window", wall_M(wall, W / 2, win_bot), coll)
    # fascia and gutter on both eaves (the kit fascia hangs from its anchor at the roof edge, top of the slab)
    eave_len = a1 - a0
    for side in (0, 1):
        if side == 0:
            p, X, Y = W3(a0, -OVERHANG, top(-OVERHANG)), A, B
        else:
            p, X, Y = W3(a1, W + OVERHANG, top(-OVERHANG)), -A, -B
        Mf = Matrix(((X.x, Y.x, 0, p.x), (X.y, Y.y, 0, p.y), (0, 0, 1, p.z), (0, 0, 0, 1))) @ Matrix.Diagonal(
            (eave_len, 1, 1, 1)
        )
        place_part(parts["fascia_profile"], "fascia", Mf, coll)
        Mg = Matrix.Translation(-Y.to_3d() * 0.025) @ Mf
        place_part(parts["gutter_profile"], "gutter", Mg, coll)
    facts = {
        "length_m": L,
        "width_m": W,
        "grade_m": grade,
        "low_m": low,
        "drop_m": grade - low,
        "eave_m": eave,
        "ridge_m": ridge,
        "floor_m": floor,
        "corners": [list(c) for c in corners],
        "centre": list(base + A * (L / 2) + B * (W / 2)),
        "door_xy": list(W3(door_s, 0, 0))[:2],
        "out": [out.x, out.y],
        "A": [A.x, A.y],
        "stair_reach_m": stair_reach,
    }
    return coll, facts


# ------------------------------------------------------------------ light, camera, render
def sky_world(info):
    w = K.sky_world(info["sky_env"].get("strength_applied", 0.05))
    return w


def calibrate_world(sc) -> float:
    """Radiance of a white floor under the world alone (E / pi), from a tiny render (as Pixel Axon)."""
    keep = (
        sc.camera,
        sc.render.resolution_x,
        sc.render.resolution_y,
        sc.cycles.samples,
        sc.view_settings.view_transform,
        sc.view_settings.exposure,
        sc.render.use_compositing,
    )
    me = bpy.data.meshes.new("calib")
    me.from_pydata([(-1, -1, 0), (1, -1, 0), (1, 1, 0), (-1, 1, 0)], [], [(0, 1, 2, 3)])
    fl = bpy.data.objects.new("calib", me)
    fl.location = (0, 0, 50000)
    mat = bpy.data.materials.new("calib_white")
    g = G(mat)
    g.bsdf.inputs["Base Color"].default_value = (1, 1, 1, 1)
    g.bsdf.inputs["Roughness"].default_value = 1.0
    g.bsdf.inputs["Specular IOR Level"].default_value = 0.0
    me.materials.append(mat)
    sc.collection.objects.link(fl)
    hidden = [o for o in sc.objects if o is not fl and not o.hide_render]
    for o in hidden:
        o.hide_render = True
    cd = bpy.data.cameras.new("calib_cam")
    cd.type = "ORTHO"
    cd.ortho_scale = 0.5
    cam = bpy.data.objects.new("calib_cam", cd)
    cam.location = (0, 0, 50010)
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.resolution_x = sc.render.resolution_y = 16
    sc.cycles.samples = 64
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.exposure = 0.0
    sc.render.use_compositing = False
    p = Path(tempfile.gettempdir()) / "lot_render_calib.exr"
    sc.render.image_settings.file_format = "OPEN_EXR"
    sc.render.filepath = str(p)
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(str(p))
    px = np.empty(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(px)
    val = float(np.mean(px.reshape(-1, 4)[:, :3] @ np.array([0.2126, 0.7152, 0.0722])))
    bpy.data.images.remove(img)
    p.unlink(missing_ok=True)
    for o in hidden:
        o.hide_render = False
    bpy.data.objects.remove(fl)
    bpy.data.objects.remove(cam)
    (
        sc.camera,
        sc.render.resolution_x,
        sc.render.resolution_y,
        sc.cycles.samples,
        sc.view_settings.view_transform,
        sc.view_settings.exposure,
        sc.render.use_compositing,
    ) = keep
    sc.render.image_settings.file_format = "PNG"
    return val


def sun_lamp(sc, name, d_blender: Vector, energy, angle_deg, shadow=True):
    s = bpy.data.lights.new(name, "SUN")
    s.energy = energy
    s.angle = math.radians(angle_deg)
    s.color = (1.0, 0.97, 0.92)
    s.use_shadow = shadow
    ob = bpy.data.objects.new(name, s)
    ob.rotation_euler = (-d_blender).to_track_quat("-Z", "Y").to_euler()
    sc.collection.objects.link(ob)
    return ob


def light(sc, view, photo_obs, casters):
    """Main sun for everything but the photo; for the photo surfaces two suns: one shadowed by the new 3D pieces
    only, one without shadows, so those shadows come out softened (the photo has its own)."""
    sx, sy, sz = view["sun"]["dir"]  # three.js: x east, y up, z south
    d = Vector((sx, -sz, sy)).normalized()
    E = view["sun"]["intensity"]
    main = sun_lamp(sc, "sun", d, E, 1.0)
    photo = bpy.data.collections.new("photo surfaces")
    for o in photo_obs:
        photo.objects.link(o)
    main.light_linking.receiver_collection = photo
    for item in photo.collection_objects:
        item.light_linking.link_state = "EXCLUDE"
    sh = sun_lamp(sc, "sun (photo, shadowed)", d, E * 0.62, 2.5)
    rec = bpy.data.collections.new("photo surfaces (lit)")
    for o in photo_obs:
        rec.objects.link(o)
    sh.light_linking.receiver_collection = rec
    blk = bpy.data.collections.new("photo shadow casters")
    for o in casters:
        blk.objects.link(o)
    sh.light_linking.blocker_collection = blk
    free = sun_lamp(sc, "sun (photo, open)", d, E * 0.38, 2.5, shadow=False)
    free.light_linking.receiver_collection = rec
    return d, E


def camera(sc, view, T: Vector, long_dir, rect_corners, sun_plan):
    c = view["camera"]
    el = math.radians(c["elevationDeg"])
    vf = math.radians(c["vFovDeg"])
    aspect = c.get("aspect", 1.6)
    lx, ly = long_dir
    # camera plan direction (from T): the long side direction turned by the azimuth, to the side nearer the sun
    best = None
    for az in (math.radians(c["azimuthFromLongSideDeg"]), -math.radians(c["azimuthFromLongSideDeg"])):
        ddx, ddy = lx * math.cos(az) - ly * math.sin(az), lx * math.sin(az) + ly * math.cos(az)
        score = ddx * sun_plan[0] + ddy * sun_plan[1]
        if best is None or score > best[0] + 1e-9:
            best = (score, ddx, ddy)
    _, dx, dy = best
    D3 = Vector((dx * math.cos(el), dy * math.cos(el), math.sin(el))).normalized()
    fwd = -D3
    right = fwd.cross(Vector((0, 0, 1))).normalized()
    up = right.cross(fwd)
    tv = math.tan(vf / 2)
    th = tv * aspect
    dist = 0.0
    for p in rect_corners:
        v = Vector(p) - T
        need = max(abs(v.dot(right)) / th, abs(v.dot(up)) / tv) - v.dot(fwd)
        dist = max(dist, need)

    # Re-aim: keep the camera on that ray but tighten the frame. Find the smallest distance at which the corners,
    # centred by turning the view (yaw and pitch only), fit the FOV with 3 % to spare.
    def aim(d):
        P = T + D3 * d
        f = (T - P).normalized()
        for _ in range(8):
            r_ = f.cross(Vector((0, 0, 1))).normalized()
            u_ = r_.cross(f)
            xs, ys = [], []
            for q in rect_corners:
                v = Vector(q) - P
                z = v.dot(f)
                if z <= 0.1:
                    return None
                xs.append(v.dot(r_) / z)
                ys.append(v.dot(u_) / z)
            # centred across; vertically the lowest corner sits at the bottom edge, so spare height goes to the top
            # (more of the street and houses behind, less empty foreground)
            mx, my = (max(xs) + min(xs)) / 2, min(ys) + tv * 0.97
            if abs(mx) < 1e-4 and abs(my) < 1e-4:
                break
            f = (f + r_ * mx + u_ * my).normalized()
        ok = (max(xs) - min(xs)) <= 2 * th * 0.97 and (max(ys) - min(ys)) <= 2 * tv * 0.97
        return f if ok else None

    lo, hi = 1.0, dist * 1.05
    while aim(hi) is None:
        hi *= 1.2
    for _ in range(40):
        mid = (lo + hi) / 2
        if aim(mid) is None:
            lo = mid
        else:
            hi = mid
    dist = hi
    fwd = aim(dist)
    if os.environ.get("LOT_RENDER_DEBUG"):
        P = T + D3 * dist
        r_ = fwd.cross(Vector((0, 0, 1))).normalized()
        u_ = r_.cross(fwd)
        for q in rect_corners:
            v = Vector(q) - P
            print(
                "  corner",
                tuple(round(c, 1) for c in q),
                round(v.dot(r_) / v.dot(fwd) / th, 2),
                round(v.dot(u_) / v.dot(fwd) / tv, 2),
            )
    loc = T + D3 * dist
    cd = bpy.data.cameras.new("cam")
    cd.sensor_fit = "VERTICAL"
    cd.sensor_height = 24.0
    cd.lens = 12.0 / tv
    cd.clip_start = 0.5
    cd.clip_end = 5000
    cam = bpy.data.objects.new("cam", cd)
    cam.location = loc
    cam.rotation_euler = fwd.to_track_quat("-Z", "Y").to_euler()
    sc.collection.objects.link(cam)
    sc.camera = cam
    return cam, dist, (dx, dy)


def compositor(sc, haze_rgb, haze_amount=0.3, vignette=0.07):
    """Mist-pass haze toward the distance and a very light vignette. No grade."""
    bpy.context.view_layer.use_pass_mist = True
    ng = bpy.data.node_groups.new("finish", "CompositorNodeTree")
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    N, Lk = ng.nodes.new, ng.links.new
    rl = N("CompositorNodeRLayers")
    out = N("NodeGroupOutput")

    def pick(socks, name, typ=None):
        return next(s for s in socks if s.name == name and (typ is None or s.type == typ))

    fac = N("ShaderNodeMath")
    fac.operation = "MULTIPLY"
    Lk(rl.outputs["Mist"], fac.inputs[0])
    fac.inputs[1].default_value = haze_amount
    hz = N("ShaderNodeMix")
    hz.data_type = "RGBA"
    Lk(fac.outputs[0], pick(hz.inputs, "Factor", "VALUE"))
    Lk(rl.outputs["Image"], pick(hz.inputs, "A", "RGBA"))
    pick(hz.inputs, "B", "RGBA").default_value = (*haze_rgb, 1.0)
    img = pick(hz.outputs, "Result", "RGBA")
    em = N("CompositorNodeEllipseMask")
    with contextlib.suppress(Exception):
        em.inputs["Size"].default_value = (1.15, 1.15)
    bl = N("CompositorNodeBlur")
    with contextlib.suppress(Exception):
        bl.inputs["Size"].default_value = (400, 400)
    Lk(em.outputs["Mask"], bl.inputs["Image"])
    vf = N("ShaderNodeMath")
    vf.operation = "MULTIPLY_ADD"
    Lk(bl.outputs["Image"], vf.inputs[0])
    vf.inputs[1].default_value = vignette
    vf.inputs[2].default_value = 1.0 - vignette
    vg = N("ShaderNodeMix")
    vg.data_type = "RGBA"
    vg.blend_type = "MULTIPLY"
    pick(vg.inputs, "Factor", "VALUE").default_value = 1.0
    Lk(img, pick(vg.inputs, "A", "RGBA"))
    Lk(vf.outputs[0], pick(vg.inputs, "B", "RGBA"))
    Lk(pick(vg.outputs, "Result", "RGBA"), out.inputs[0])
    sc.compositing_node_group = ng
    sc.render.use_compositing = True


def render_settings(sc, samples, res):
    c = sc.cycles
    c.samples = samples
    c.use_adaptive_sampling = True
    c.adaptive_threshold = 0.01
    c.use_denoising = not os.environ.get("LOT_RENDER_NODENOISE")
    c.denoiser = "OPENIMAGEDENOISE"
    c.denoising_use_gpu = True
    c.denoising_prefilter = "ACCURATE"
    c.denoising_quality = "HIGH"
    c.max_bounces = 8
    c.diffuse_bounces = 3
    c.glossy_bounces = 4
    c.transmission_bounces = 4
    c.transparent_max_bounces = 24
    c.sample_clamp_indirect = 6.0
    c.use_light_tree = True
    c.filter_width = 1.5
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.view_settings.view_transform = "Khronos PBR Neutral"
    sc.view_settings.look = "None"
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGB"
    sc.render.image_settings.color_depth = "8"


def write_web(master: Path, web: Path, size):
    """WebP for the app: Pillow if this machine has it, else cwebp, else Blender."""
    web.parent.mkdir(parents=True, exist_ok=True)
    py = shutil.which("python3")
    code = (
        "import sys;from PIL import Image;im=Image.open(sys.argv[1]).convert('RGB');"
        "im=im.resize((int(sys.argv[3]),int(sys.argv[4])),Image.LANCZOS);im.save(sys.argv[2],'WEBP',quality=86,method=6)"
    )
    if py and subprocess.run([py, "-c", code, str(master), str(web), str(size[0]), str(size[1])]).returncode == 0:
        return
    cw = shutil.which("cwebp") or "/usr/local/bin/cwebp"
    if os.path.exists(cw):
        subprocess.run(
            [cw, "-q", "86", "-m", "6", "-resize", str(size[0]), str(size[1]), str(master), "-o", str(web)], check=True
        )
        return
    raise RuntimeError("no WebP writer (install Pillow or cwebp)")


# ------------------------------------------------------------------ path and trees
COVER_VRT = DRIVE / "processed" / "{place}" / "cover_work" / "div7_3m_tta" / "tiles.vrt"
STREETS = DRIVE / "processed" / "{place}" / "streets.parquet"


def _in_ring(x, y, ring):
    ins = False
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            ins = not ins
    return ins


def garden_path(facts, house, lot_ring, H, mat, width=0.9):
    """A straight concrete path, 0.9 m wide, from in front of the cottage stoop to the nearest point of the main
    house. If the straight line would cross the cottage it turns once at the cottage's nearer end. Dropped when
    any part would leave the lot."""
    if not house:
        return None
    door = Vector(facts["door_xy"])
    out = Vector(facts["out"])
    A = Vector(facts["A"])
    p0 = door + out * max(1.9, facts.get("stair_reach_m", 0.0) + 0.35)  # past the foot of a walk-out stair
    best = None
    for i in range(len(house)):
        a_, b_ = Vector(house[i]), Vector(house[(i + 1) % len(house)])
        d = b_ - a_
        t = max(0.0, min(1.0, (p0 - a_).dot(d) / max(d.length_squared, 1e-9)))
        q = a_ + d * t
        if best is None or (q - p0).length < (best - p0).length:
            best = q
    ph = best
    cx, cy = facts["centre"][:2]
    cc = Vector((cx, cy))
    half_l = facts["length_m"] / 2 + 0.5
    half_w = facts["width_m"] / 2 + 0.5
    B = Vector((-A.y, A.x))

    def hits_cottage(p, q):
        for k in range(41):
            r = p + (q - p) * (k / 40)
            v = r - cc
            if abs(v.dot(A)) < half_l and abs(v.dot(B)) < half_w:
                return True
        return False

    pts = [p0, ph]
    if hits_cottage(p0, ph):
        side = 1 if (ph - cc).dot(A) > 0 else -1
        w = p0 + A * side * (facts["length_m"] / 2 + 1.0)
        pts = [p0, w, ph]
        if hits_cottage(w, ph):
            return None
    for p, q in zip(pts[:-1], pts[1:], strict=False):
        for k in range(21):
            r = p + (q - p) * (k / 20)
            if not _in_ring(r.x, r.y, lot_ring):
                return None
    verts, faces = [], []
    for p, q in zip(pts[:-1], pts[1:], strict=False):
        d = q - p
        Ls = d.length
        if Ls < 0.3:
            continue
        d.normalize()
        n = Vector((-d.y, d.x)) * (width / 2)
        p_ext, q_ext = p - d * (width / 2), q
        steps = max(2, int(Ls / 0.25))
        base = len(verts)
        for k in range(steps + 1):
            c = p_ext + (q_ext - p_ext) * (k / steps)
            for sgn in (-1, 1):
                x, y = c.x + n.x * sgn, c.y + n.y * sgn
                verts.append((x, y, float(H(x, y)) + 0.035))
        for k in range(steps):
            i0 = base + 2 * k
            faces.append((i0, i0 + 2, i0 + 3, i0 + 1))
    if not faces:
        return None
    ob = new_obj("garden_path", verts, faces, [mat])
    uv = ob.data.uv_layers.new(name="UVMap")
    for poly in ob.data.polygons:
        for li in poly.loop_indices:
            co = ob.data.vertices[ob.data.loops[li].vertex_index].co
            uv.data[li].uv = (co.x / 2.0, co.y / 2.0)
    print(f"  path: {len(pts) - 1} segment(s)")
    return ob


def _in_rings(x, y, rings):
    """Inside a polygon given as rings (outline first, then holes)."""
    return sum(_in_ring(x, y, r) for r in rings if len(r) >= 3) % 2 == 1


def trees_from_tiles(tiles_dir, rec, facts, frame):
    """The place's tree tiles over the scene's square, with the lot's own rules (the tiles hold the place-wide
    ones): no trunk in the cottage box grown 1.6 times or on the buildable area (outside its holes). The same
    rules as the live view (app/src/tool/render/trees.ts lotRules); the 2.5 m crown margin comes after, as for
    every source."""
    lon_a, lat_a = frame.lon0, frame.lat0
    dlat = (INNER_HALF + 10) / 110540.0
    dlon = (INNER_HALF + 10) / (111320.0 * math.cos(math.radians(lat_a)))
    raw = lot_trees.read_tiles(tiles_dir, lon_a - dlon, lat_a - dlat, lon_a + dlon, lat_a + dlat)
    cc = Vector(facts["centre"][:2])
    A_ = Vector(facts["A"])
    B_ = Vector((-A_.y, A_.x))
    hl_, hw_ = facts["length_m"] / 2 * 1.6, facts["width_m"] / 2 * 1.6
    bg = rec.get("buildable_geom") or {}
    keep = (bg.get("today") or {}).get("keep") or ((rec.get("buildable") or {}).get("today") or {}).get("keep")
    polys = []
    if isinstance(keep, dict) and keep.get("type") in ("Polygon", "MultiPolygon"):
        for poly in [keep["coordinates"]] if keep["type"] == "Polygon" else keep["coordinates"]:
            polys.append([frame.ring(r) for r in poly])
    trees = []
    for t in raw:
        x, y = frame.xy(t["lon"], t["lat"])
        if abs(x) > INNER_HALF or abs(y) > INNER_HALF:
            continue
        v = Vector((x, y)) - cc
        if abs(v.dot(A_)) < hl_ and abs(v.dot(B_)) < hw_:
            continue
        if any(_in_rings(x, y, rings) for rings in polys):
            continue
        trees.append({"x": round(x, 2), "y": round(y, 2), "crown_r": t["crown_r"], "height": t["height"]})
    method = json.loads((tiles_dir / "index.json").read_text()).get("method", "")
    return {"trees": trees, "method": method, "source": "place tree tiles"}


def trees_for(lot_id, rec, nb, facts, frame, lon0, lat0, H, cam_xyz, lots_dir=DRIVE / "lots"):
    """Trees from the land cover model, placed with trees_bpy. In order: the lot's cached list (lot_trees.py run for
    this lot), else the place's tree tiles (lot_trees.py --place) with the lot's own rules applied here, else a new
    run of lot_trees.py for this lot (system Python, cached)."""
    place = rec["lot"].get("place", "pittsburgh")
    vrt = Path(str(COVER_VRT).format(place=place))
    streets = Path(str(STREETS).format(place=place))
    py = shutil.which("python3")
    cache = DRIVE / "cache" / "render_trees"
    out = cache / f"{lot_id}.json"
    tiles_dir = Path(lots_dir) / place / "trees"
    info = None
    if not out.exists() and (tiles_dir / "index.json").exists():
        info = trees_from_tiles(tiles_dir, rec, facts, frame)
        print(f"  trees: {len(info['trees'])} from the place's tree tiles")
    elif not (vrt.exists() and streets.exists() and py):
        print("  trees: no land cover model here, skipped")
        return None, None
    cache.mkdir(parents=True, exist_ok=True)
    if info is None and not out.exists():
        excl = [frame.ring(b["ring"]) for b in nb]
        cor = facts["corners"]
        cc = Vector(facts["centre"][:2])
        excl.append([tuple(cc + (Vector(c[:2]) - cc) * 1.6) for c in cor])  # the cottage and a band around it
        bg = rec.get("buildable_geom") or {}
        keep = (bg.get("today") or {}).get("keep") or ((rec.get("buildable") or {}).get("today") or {}).get("keep")
        if isinstance(keep, dict) and keep.get("type") in ("Polygon", "MultiPolygon"):
            polys = [keep["coordinates"]] if keep["type"] == "Polygon" else keep["coordinates"]
            for poly in polys:
                excl.append(frame.ring(poly[0]))
        inp = cache / f"{lot_id}_in.json"
        inp.write_text(
            json.dumps(
                {
                    "lon0": lon0,
                    "lat0": lat0,
                    "half_m": INNER_HALF,
                    "cover": str(vrt),
                    "streets": str(streets),
                    "exclude": [[list(p) for p in e] for e in excl],
                }
            )
        )
        r = subprocess.run([py, str(HERE / "lot_trees.py"), str(inp), str(out)], capture_output=True, text=True)
        if r.returncode != 0:
            print("  trees failed:", r.stderr[-1500:])
            return None, None
    if info is None:
        info = json.loads(out.read_text())
    info["all_trees"] = list(info["trees"])  # before the cottage and camera rules (the web list applies its own)
    # keep crowns off the cottage (trunk at least a crown radius + 2.5 m from its box) and out of the camera's
    # line of sight to the cottage, so no tree stands on or in front of the subject
    cc = Vector(facts["centre"][:2])
    A_ = Vector(facts["A"])
    B_ = Vector((-A_.y, A_.x))
    hl_, hw_ = facts["length_m"] / 2, facts["width_m"] / 2
    cam = cam_xyz
    targets = [
        Vector((*(cc + A_ * sa * hl_ + B_ * sb * hw_), facts["grade_m"] + zz))
        for sa in (-1, 0, 1)
        for sb in (-1, 0, 1)
        for zz in (facts["eave_m"], facts["ridge_m"])
    ]
    mains_ = [b for b in rec["buildings"] if b.get("polygon") and b.get("role") == "main"]
    if mains_:
        mb = max(mains_, key=lambda b: abs(signed_area(frame.ring(D._outer(b["polygon"])))))
        ring_ = frame.ring(D._outer(mb["polygon"]))
        gz = float(np.median(H([p[0] for p in ring_], [p[1] for p in ring_])))
        hz = D.building_height_ft(mb) * FT
        targets += [Vector((p[0], p[1], gz + hz * f)) for p in ring_ for f in (0.5, 0.95)]
    keep = []
    for t in info["trees"]:
        p = Vector((t["x"], t["y"]))
        v = p - cc
        dx = max(abs(v.dot(A_)) - hl_, 0.0)
        dy = max(abs(v.dot(B_)) - hw_, 0.0)
        if math.hypot(dx, dy) < t["crown_r"] + 2.5:
            continue
        z0 = float(H(t["x"], t["y"]))
        centre = Vector((t["x"], t["y"], z0 + t["height"] * 0.62))
        rad = t["crown_r"]
        blocked = False
        for q in targets:
            d = q - cam
            s_ = max(0.0, min(1.0, (centre - cam).dot(d) / d.length_squared))
            if (cam + d * s_ - centre).length < rad:
                blocked = True
                break
        if not blocked:
            keep.append(t)
    print(f"  trees: {len(keep)} of {len(info['trees'])} kept (off the cottage and its sight line)")
    info["trees"] = keep
    coll = trees_bpy.place_trees(keep, H)
    print(f"  trees: {len(info['trees'])}")
    return coll, info


# ------------------------------------------------------------------ main
def main():
    a = args()
    t0 = time.time()
    view = json.loads((KIT / "view.json").read_text())
    place_dir = Path(a.lots_dir) / a.place
    cache = Path(a.cache)
    cache.mkdir(parents=True, exist_ok=True)

    print("lot", a.lot)
    rec = D.lot_record(place_dir, a.lot)
    adu = D.adu_box(place_dir, a.lot, a.design)
    unit = adu["unit"]
    if not unit:
        raise SystemExit(f"no backyard cottage to show on {a.lot} ({adu.get('status')})")
    lot_ring_ll = D._outer(rec["lot"]["polygon"])
    # target (plan): centroid of the lot vertices plus the cottage corners
    ext = adu.get("exterior") if a.design else None
    ext_ring = adu.get("exterior_ring") if ext else None
    # a unit that does not fit where it stands is drawn as a see-through red ghost (the live view does the same)
    miss = not unit["fits"] and not ext
    if ext and adu.get("exterior_fits") is False:
        miss = True
    box_ll = ext_ring if ext_ring else unit["ring"]
    pts_ll = [tuple(c[:2]) for c in lot_ring_ll[:-1]] + [tuple(c) for c in box_ll[:4]]
    lon0 = sum(p[0] for p in pts_ll) / len(pts_ll)
    lat0 = sum(p[1] for p in pts_ll) / len(pts_ll)
    frame = D.Frame(lon0, lat0)

    # terrain
    pm = PMTiles(place_dir / "tiles" / "terrain.pmtiles")
    grid, gb = D.terrain_grid(pm, frame, OUTER_HALF + 60, pm.h["maxz"], decode_bytes)
    H_abs = D.Heights(grid, gb)
    z0 = float(H_abs(0.0, 0.0))

    def H(x, y):
        return H_abs(x, y) - z0

    print(f"  terrain z{pm.h['maxz']}: {grid.shape}, target ground {z0:.1f} m")

    sc = K.reset()
    bpy.context.view_layer.name = "ViewLayer"

    # aerial mosaics (cached as PNG on the drive)
    layers, sources, ntiles = [], set(), 0
    fine, fine_z = None, 20  # (array, bounds) of the finest mosaic (unlifted), for roof colours
    for z, half in ((20, INNER_HALF), (18, MID_HALF), (17, OUTER_HALF)):
        if a.quick and z == 20:
            z = 19
        key = cache / "mosaics" / f"{a.lot}_z{z}_{int(half)}.png"
        key.parent.mkdir(parents=True, exist_ok=True)
        meta = key.with_suffix(".json")
        if key.exists() and meta.exists():
            mm = json.loads(meta.read_text())
            img = bpy.data.images.load(str(key))
            img.colorspace_settings.name = "sRGB"
            bounds, srcs, n = tuple(mm["bounds"]), mm["sources"], mm["tiles"]
        else:
            arr, bounds, srcs, n = D.mosaic(frame, half, z, cache, lambda p: decode_tile(p, cache))
            img = image_from_array(f"aerial_z{z}", arr, key)
            meta.write_text(json.dumps({"bounds": bounds, "sources": srcs, "tiles": n}))
        # shade lift (lot_data.shade_lift): wooded ground no darker than open ground, the photo's detail kept
        # (cached beside the mosaic; the raw mosaic stays as fetched)
        lifted = key.with_name(key.stem + "_lift.png")
        if not lifted.exists():
            bpy.data.images.remove(
                image_from_array("lift_tmp", D.shade_lift(decode_file(key), D.tile_px_m(frame, z)), lifted)
            )
        if fine is None:
            fine = (decode_file(key), bounds)  # unlifted, for the roof colours
            fine_z = z
            # the finest photo is seen magnified up to ~8x near the camera: a mild unsharp mask keeps twigs,
            # kerbs and joints crisp (cached beside the mosaic)
            sharp = key.with_name(key.stem + "_lift_sharp2.png")
            if not sharp.exists():
                a0 = decode_file(lifted).astype(np.float32)
                k = np.array([1, 4, 6, 4, 1], np.float32) / 16
                bl = a0
                for ax in (0, 1):
                    bl = np.apply_along_axis(lambda r: np.convolve(np.pad(r, 2, mode="edge"), k, mode="valid"), ax, bl)
                # and a wider one (about 3 px): the PEMA photo is softer than its z20 grid (neighbour-pixel contrast
                # a third of the 4-pixel contrast), so the single-pixel mask alone leaves it soft at 8x
                bw = D._box1d(D._box1d(a0, 2, 0), 2, 1)
                bw = D._box1d(D._box1d(bw, 2, 0), 2, 1)
                out = a0 + 0.7 * (a0 - bl) + 0.45 * (bl - bw)
                bpy.data.images.remove(
                    image_from_array("sharp_tmp", np.clip(out + 0.5, 0, 255).astype(np.uint8), sharp)
                )
            bpy.data.images.remove(img)
            img = bpy.data.images.load(str(sharp))
            img.colorspace_settings.name = "sRGB"
        else:
            bpy.data.images.remove(img)
            img = bpy.data.images.load(str(lifted))
            img.colorspace_settings.name = "sRGB"
        layers.append((img, bounds))
        sources |= set(srcs)
        ntiles += n
        print(f"  aerial z{z}: {img.size[0]} x {img.size[1]} px, {n} tiles, {srcs}")

    avg_png = cache / "mosaics" / f"{a.lot}_z{fine_z}_avg_lift.png"
    if not avg_png.exists():
        fa = D.shade_lift(fine[0], D.tile_px_m(frame, fine_z)).astype(np.float32)
        k = 16
        hh, ww = fa.shape[0] // k * k, fa.shape[1] // k * k
        small = fa[:hh, :ww].reshape(hh // k, k, ww // k, k, 3).mean(axis=(1, 3))
        bpy.data.images.remove(image_from_array("avg_tmp", small.astype(np.uint8), avg_png))
    avg_img = bpy.data.images.load(str(avg_png))
    avg_img.colorspace_settings.name = "sRGB"
    photo = photo_material("photo", layers, sat=1.08, gain=1.07, avg=(avg_img, fine[1]))

    def sample(x, y):
        arr, (x0, x1, y0, y1) = fine
        hh, ww, _ = arr.shape
        c = np.clip(((np.asarray(x) - x0) / (x1 - x0) * ww).astype(int), 0, ww - 1)
        r = np.clip(((y1 - np.asarray(y)) / (y1 - y0) * hh).astype(int), 0, hh - 1)
        return arr[r, c].astype(np.float64) / 255.0

    ground = ground_mesh(H, photo)
    lot_band(ground, frame.ring(lot_ring_ll), 15.0)

    # buildings: the lot's own and its neighbours'
    nb = D.neighbour_buildings(place_dir, lon0, lat0, BUILDING_RADIUS + 40, DRIVE / "cache" / "render_buildings")
    house_objs, house_info = [], None
    if a.plain_houses:
        walls, roofs = buildings(nb, frame, H, roof_material(), facade_material(), sample)
    else:
        t_h = time.time()
        tract_of = json.loads((place_dir / "lot_tract.json").read_text())
        tracts = CB.scene_tracts(nb, tract_of, tract_of[a.lot])
        grid_file = Path(tempfile.gettempdir()) / f"house_ground_{a.lot}.json"
        HB.write_ground_grid(grid_file, frame, H_abs, a.reach + 40)
        sp = HB.spec_json(place_dir, a.lot, grid_file, a.reach, tracts)
        specs = HB.to_frame(sp["specs"], frame)
        hs = HB.Houses()
        spec_rings = []
        for s_ in specs:
            r_ = s_["ring"]
            if max(abs(p[0]) for p in r_) > BUILDING_RADIUS or max(abs(p[1]) for p in r_) > BUILDING_RADIUS:
                continue
            hs.add(s_, z0, H, 110.0, sample)
            spec_rings.append(r_)
        hcoll = bpy.data.collections.new("houses")
        sc.collection.children.link(hcoll)
        hobjs = hs.objects(hcoll, HB.materials(G))
        house_objs = list(hobjs.values())
        # buildings the specs do not cover (beyond the reach, or a tract that failed): the old plain extrusions
        cents = (
            np.array([[sum(p[0] for p in r_) / len(r_), sum(p[1] for p in r_) / len(r_)] for r_ in spec_rings])
            if spec_rings
            else np.zeros((0, 2))
        )

        def covered(clean):
            cx_ = sum(p[0] for p in clean) / len(clean)
            cy_ = sum(p[1] for p in clean) / len(clean)
            if any(
                point_in(cx_, cy_, r_) for r_ in spec_rings if abs(r_[0][0] - cx_) < 60 and abs(r_[0][1] - cy_) < 60
            ):
                return True
            return bool(len(cents)) and float(np.min(np.hypot(cents[:, 0] - cx_, cents[:, 1] - cy_))) < 1.5

        walls, roofs = buildings(nb, frame, H, roof_material(), facade_material(), sample, skip_inside=covered)
        house_info = {
            **hs.counts,
            "specs": len(specs),
            "tracts": [tract_of[a.lot]] + tracts,
            "build_s": round(time.time() - t_h, 1),
        }
        print(f"  houses from specs: {house_info}")

    lot_ring = frame.ring(lot_ring_ll)
    # camera: target at ground height; long side of the lot's minimum-area rectangle, pointing from the main house
    # toward the cottage (the camera stands at the backyard end, so the house does not hide the cottage)
    centre, ld, hl, hs = D.min_area_rect(lot_ring)
    mains = [
        frame.ring(D._outer(b["polygon"])) for b in rec["buildings"] if b.get("polygon") and b.get("role") == "main"
    ]
    if mains:
        hp = max(mains, key=lambda r: abs(signed_area(r)))
        hx, hy = sum(p[0] for p in hp) / len(hp), sum(p[1] for p in hp) / len(hp)
    else:
        hx, hy = centre
    uc = frame.ring(box_ll)[:4]
    ccx, ccy = sum(p[0] for p in uc) / 4, sum(p[1] for p in uc) / 4
    to_cottage = (ccx - hx, ccy - hy)
    if ld[0] * to_cottage[0] + ld[1] * to_cottage[1] < 0:
        ld = (-ld[0], -ld[1])
    T = Vector((0.0, 0.0, 0.0))
    mrg = view["camera"]["marginM"]
    cx, cy = centre
    ux, uy = ld
    vx, vy = -uy, ux
    rc = []
    for s in (-1, 1):
        for t in (-1, 1):
            ms = mrg / 3 if s > 0 else mrg  # the camera's end (ld points to it) gets a third of the margin
            x = cx + ux * (hl + ms) * s + vx * (hs + mrg) * t
            y = cy + uy * (hl + ms) * s + vy * (hs + mrg) * t
            rc.append((x, y, max(float(H(x, y)), 0.0)))  # no lower than the ground at T (downhill margins)
    # the main house, roof included, stays in frame too
    if mains:
        hh = max(
            (b for b in rec["buildings"] if b.get("polygon") and b.get("role") == "main"),
            key=lambda b: abs(signed_area(frame.ring(D._outer(b["polygon"])))),
        )
        ztop = float(np.median(H([p[0] for p in hp], [p[1] for p in hp]))) + D.building_height_ft(hh) * FT
        rc += [(p[0], p[1], ztop) for p in hp]
    res = (int(a.res[0] * 1.5), int(a.res[1] * 1.5))
    if a.quick:
        res = (960, 600)
    sx_, sy_, sz_ = view["sun"]["dir"]
    sun_plan = Vector((sx_, -sz_)).normalized()
    cam, dist, cam_dir = camera(sc, view, T, ld, rc, sun_plan)
    print(
        f"  camera {tuple(round(v, 1) for v in cam.location)}, distance {dist:.1f} m, lot {2 * hl:.1f} x {2 * hs:.1f} m"
    )

    # cottage (door on the long wall that faces the camera)
    parts, kmats, info = import_kit()
    if miss:
        ccoll, facts = HB.ghost_cottage(frame.ring(box_ll)[:4], H, unit["height_ft"], unit["eave_ft"])
    elif ext:
        ccoll, facts, _ = HB.designed_cottage(ext, frame.ring(ext_ring)[:4], H, HB.materials(G))
    else:
        ccoll, facts = cottage(unit, frame, H, parts, kmats, door_toward=cam_dir)
    for p_ in parts.values():
        for ch in p_.children:
            ch.hide_render = True

    # path from the house to the stoop (not to a ghost), then trees from the land cover model
    path = None if miss else garden_path(facts, hp if mains else None, lot_ring, H, kmats["concrete"])
    tree_coll, tree_info = trees_for(a.lot, rec, nb, facts, frame, lon0, lat0, H, cam.location.copy(), a.lots_dir)

    # lot line
    lot_line(lot_ring, H, line_material())

    # light
    sc.world = sky_world(info)
    cott_obs = [o for o in ccoll.objects]
    # trees stay out of the photo-sun blockers: the leaf-off photo already shows their shadows on the ground
    d_sun, E = light(
        sc,
        view,
        [ground],
        [o for o in cott_obs if o.visible_shadow] + [walls, roofs] + house_objs + ([path] if path else []),
    )
    sky_rad = calibrate_world(sc)
    full = E * max(d_sun.z, 0) / math.pi + sky_rad
    ev = math.log2(0.92 / full) + view.get("exposure", {}).get("ev", 0.0)
    sc.view_settings.exposure = ev
    print(f"  sky radiance {sky_rad:.3f}, white in full sun {full:.3f}, exposure {ev:+.2f} EV")

    if a.top:
        cam.data.type = "ORTHO"
        cam.data.ortho_scale = a.top
        cam.location = (0, 0, 300)
        cam.rotation_euler = (0, 0, 0)
    sc.world.mist_settings.start = dist * 0.55
    sc.world.mist_settings.depth = 300
    sc.world.mist_settings.falloff = "QUADRATIC"
    haze = np.array(K.hexlin("#c9d3dc")) * full * 0.95
    compositor(sc, tuple(haze))
    render_settings(sc, 32 if a.quick else a.samples, res)

    # outputs
    out_dir = Path(a.out_dir) if a.out_dir else DRIVE / "renders" / a.place
    web_dir = Path(a.web_dir) if a.web_dir else place_dir / "renders"
    name = a.lot
    if a.design:
        # a designed cottage is a picture of one design, not the lot's still: its own folder, not in the index
        out_dir = web_dir = (Path(a.out_dir) if a.out_dir else DRIVE / "renders" / a.place) / "designs"
        name = f"{a.lot}_{a.tag or Path(a.design).name.split('.')[0]}"
        web_dir.mkdir(parents=True, exist_ok=True)
    review = Path(a.review_dir)
    review.mkdir(parents=True, exist_ok=True)
    if a.quick or a.top:
        master = review / f"{a.lot}_{'top' if a.top else 'quick'}.png"
    else:
        out_dir.mkdir(parents=True, exist_ok=True)
        master = out_dir / f"{name}.png"
    if a.save_blend:
        bpy.ops.wm.save_as_mainfile(filepath=str(DRIVE / "cache" / f"{a.lot}.blend"))
    sc.render.filepath = str(master)
    t_build = time.time() - t0
    print(f"  scene built in {t_build:.0f} s; rendering {res[0]} x {res[1]}, {sc.cycles.samples} samples")
    t1 = time.time()
    bpy.ops.render.render(write_still=True)
    t_render = time.time() - t1
    print(f"  rendered in {t_render:.0f} s -> {master}")
    if a.quick or a.top:
        return

    web = web_dir / f"{name}.webp"
    write_web(master, web, tuple(a.res))
    review.mkdir(parents=True, exist_ok=True)  # test-results/ is cleared by test runs
    shutil.copy2(web, review / web.name)
    ccen = facts["centre"]
    side = {
        "lot_id": a.lot,
        "address": rec["lot"].get("address"),
        "place": a.place,
        "rendered": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
        "image": {"web": f"{a.place}/renders/{a.lot}.webp", "size": list(a.res), "master_size": list(res)},
        "frame": {
            "origin_lonlat": [lon0, lat0],
            "axes": "local metres, x east, y north, z up; z = 0 at the ground under the origin",
            "ground_m_above_sea": round(z0, 2),
            "projection": "web mercator scaled by cos(origin latitude)",
        },
        "camera": {
            "target": [0, 0, 0],
            "location": [round(v, 3) for v in cam.location],
            "distance_m": round(dist, 2),
            "plan_direction_from_target": [round(cam_dir[0], 4), round(cam_dir[1], 4)],
            "long_side_dir": [round(ld[0], 4), round(ld[1], 4)],
            **view["camera"],
        },
        "sun": {**view["sun"], "blender_dir_to_sun": [round(v, 4) for v in d_sun]},
        "exposure_ev": round(ev, 3),
        "render": {
            "engine": "Cycles (Metal GPU)",
            "samples": sc.cycles.samples,
            "adaptive_threshold": 0.01,
            "denoiser": "OpenImageDenoise, prefilter accurate, quality high",
            "view_transform": "Khronos PBR Neutral",
            "build_s": round(t_build, 1),
            "render_s": round(t_render, 1),
        },
        "adu": {
            "type": "detached_new",
            "scenario": adu["scenario"],
            "status": adu["status"],
            "fits": unit["fits"],
            "where": unit["where"],
            "ring_lonlat": unit["ring"],
            "width_ft": unit["width_ft"],
            "depth_ft": unit["depth_ft"],
            "angle_deg": unit["angle_deg"],
            "stories": unit["stories"],
            "height_ft": unit["height_ft"],
            "eave_ft": unit["eave_ft"],
            "footprint_m": [round(facts["length_m"], 3), round(facts["width_m"], 3)],
            "plinth_drop_m": round(facts["drop_m"], 2),
            "centre_local_m": [round(ccen[0], 2), round(ccen[1], 2)],
            "fields": "app siteData(lot, DEFAULT_UNIT, unitVerdict(lot, unitInput(DEFAULT_UNIT, 'today'))).unit "
            "(tools/blender/adu_box.mts); eave from cottage.ts eaveFt",
        },
        "buildings": len(nb),
        "houses": house_info,
        "design": (
            {
                "file": Path(a.design).name,
                "exterior": ext,
                "ring_lonlat": ext_ring,
                "own_size": adu.get("exterior_own_size"),
                "fits": adu.get("exterior_fits"),
            }
            if ext
            else None
        ),
        "drawn_as": "ghost (does not fit: see-through red box, no finished cottage)"
        if miss
        else "designed cottage"
        if ext
        else "kit cottage",
        "credits": {
            "aerial": "PEMA 2021-2023 orthoimagery via PASDA (Pennsylvania Spatial Data Access)"
            if "pema" in sources
            else None,
            "aerial_fallback": "Esri World Imagery" if "esri" in sources else None,
            "terrain": "USGS 3D Elevation Program (3DEP) 1 m DEM, public domain",
            "buildings": "City of Pittsburgh / Allegheny County building footprints, Microsoft building footprints (ODbL) where the city has none",
            "houses": (
                "houses from the app's house generator (houseGen.ts): wall and roof materials, style, storeys and year from "
                "Allegheny County property assessments (WPRDC); roof form from USGS 3DEP lidar where measured; windows, "
                "porches and details are generated, not surveyed"
            )
            if house_info
            else None,
            "cottage": "procedural kit (tools/blender/cottage_kit.py)",
            "trees": (
                f"{len(tree_info.get('trees', []))} procedural leaf-off trees placed from the tree class of the project's "
                "land cover model (0.6 m, NAIP imagery); positions and sizes are approximate. "
                + tree_info.get("method", "")
            )
            if tree_info
            else None,
        },
        "aerial_tiles": ntiles,
    }
    side["credits"] = {k: v for k, v in side["credits"].items() if v}
    if not miss:
        side["adu"].pop("miss", None)
    side["adu"]["miss"] = bool(miss)
    (web_dir / f"{name}.json").write_text(json.dumps(side, indent=2))
    if a.design:
        print(f"  wrote {web} and {name}.json; total {time.time() - t0:.0f} s")
        return
    if tree_info:
        # the live 3D view's tree list: the same trees, the cottage rule applied, the camera's sight line left to it
        n = lot_trees.export_web(
            tree_info["all_trees"], lon0, lat0, unit["ring"], a.lot, web_dir / f"{a.lot}.trees.json"
        )
        print(f"  web trees: {n} -> {a.lot}.trees.json")
    write_index(web_dir)
    review.mkdir(parents=True, exist_ok=True)
    shutil.copy2(web_dir / f"{a.lot}.json", review / f"{a.lot}.json")
    print(f"  wrote {web} and {a.lot}.json; total {time.time() - t0:.0f} s")


def write_index(web_dir: Path):
    """renders/index.json: the lots with a still (and a tree list) in this folder (lot_data.write_render_index)."""
    D.write_render_index(web_dir)


if __name__ == "__main__":
    main()
